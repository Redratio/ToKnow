import {DatabaseSync} from 'node:sqlite'
import {join,dirname,isAbsolute} from 'node:path'
import {existsSync,lstatSync,readFileSync,writeFileSync,mkdtempSync,unlinkSync} from 'node:fs'
import {createHash,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto'
import {databaseName,schemaVersion,applicationId} from '../db/database.mjs'

const day=86400000
const config=folder=>join(folder,'.tier.json')
const sha=data=>createHash('sha256').update(data).digest('hex')
export const configured=folder=>existsSync(config(folder))
export function configureTier(folder,parent){
  if(!isAbsolute(parent)||!lstatSync(parent).isDirectory()||configured(folder)||
     !lstatSync(join(folder,databaseName)).isFile())throw Error('INVALID_TIER')
  const path=mkdtempSync(join(parent,'ToKnow-originals-'))
  const key=randomBytes(32)
  writeFileSync(join(path,'.volume'),sha(key),{flag:'wx',flush:true})
  writeFileSync(config(folder),JSON.stringify({path,key:key.toString('base64')}),{flag:'wx',flush:true,mode:0o600})
  return {status:'configured'}
}
function volume(folder){
  try{
    const cfg=JSON.parse(readFileSync(config(folder),'utf8'))
    const key=Buffer.from(cfg.key,'base64')
    if(key.length===32&&lstatSync(cfg.path).isDirectory()&&
       readFileSync(join(cfg.path,'.volume'),'utf8')===sha(key))return {path:cfg.path,key}
  }catch{}
  throw Error('TIER_OFFLINE')
}
function asset(path,digest){
  if(!/^[0-9a-f]{64}$/.test(digest))throw Error('INVALID_TIER')
  return join(path,digest+'.bin')
}
export function coldBytes(folder,digest){
  const {path,key}=volume(folder)
  const file=asset(path,digest)
  try{
    const stat=lstatSync(file)
    if(!stat.isFile()||stat.size>134217728+28)throw Error()
    const data=readFileSync(file)
    const cipher=createDecipheriv('aes-256-gcm',key,data.subarray(0,12))
    cipher.setAAD(Buffer.from(digest))
    cipher.setAuthTag(data.subarray(12,28))
    const raw=Buffer.concat([cipher.update(data.subarray(28)),cipher.final()])
    if(sha(raw)!==digest)throw Error()
    return raw
  }catch{throw Error('TIER_DAMAGED')}
}
function storeCold(folder,digest,bytes){
  const {path,key}=volume(folder)
  const file=asset(path,digest)
  if(sha(bytes)!==digest)throw Error('INVALID_ORIGINAL_DIGEST')
  if(!existsSync(file)){
    const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv)
    cipher.setAAD(Buffer.from(digest))
    const payload=cipher.update(bytes)
    cipher.final()
    writeFileSync(file,Buffer.concat([iv,cipher.getAuthTag(),payload]),{flag:'wx',flush:true,mode:0o600})
  }
  coldBytes(folder,digest)
}
function warm(db,digest,bytes){
  db.prepare('INSERT OR IGNORE INTO originals VALUES(?,?)').run(digest,bytes)
  db.prepare('INSERT INTO book_originals SELECT book,edition,digest FROM cold_refs WHERE digest=?').run(digest)
  db.prepare('DELETE FROM cold_refs WHERE digest=?').run(digest)
}
// Only invoked on an isolated snapshot. No device-specific key or path is
// included. Never silently publish an incomplete full backup.
export function prepareOriginals(file,folder,light){
  const db=new DatabaseSync(file)
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON')
    if(light){db.exec('DELETE FROM cold_refs; DELETE FROM book_originals; VACUUM');return}
    for(const {digest} of db.prepare('SELECT DISTINCT digest FROM cold_refs').all())
      warm(db,digest,coldBytes(folder,digest))
  }finally{db.close()}
}
export function rebalance(folder,{now=Date.now(),restore=false}={}){
  if(!configured(folder))return {status:'disabled'}
  volume(folder)
  const file=join(folder,databaseName)
  if(!lstatSync(file).isFile())throw Error('INVALID_TIER')
  const db=new DatabaseSync(file)
  let moved=0,promoted=0
  const atomic=fn=>{
    db.exec('BEGIN IMMEDIATE')
    try{
      if(db.prepare('SELECT 1 FROM recording_pause').get())throw Error('MERGE_PAUSED')
      fn()
      db.exec('COMMIT')
    }finally{if(db.isTransaction)db.exec('ROLLBACK')}
  }
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000')
    if(db.prepare('PRAGMA user_version').get().user_version!==schemaVersion||
       db.prepare('PRAGMA application_id').get().application_id!==applicationId)throw Error('UNSUPPORTED_DATABASE')
    if(db.prepare('SELECT 1 FROM recording_pause').get())throw Error('MERGE_PAUSED')
    const candidates=db.prepare('SELECT DISTINCT c.digest FROM cold_refs c LEFT JOIN original_usage u USING(digest) WHERE ? OR u.seen>? LIMIT ?')
      .all(+restore,now-7*day,restore?-1:8)
    for(const {digest} of candidates){
      const bytes=coldBytes(folder,digest)
      atomic(()=>{
        if(!db.prepare('SELECT 1 FROM cold_refs WHERE digest=?').get(digest))return
        warm(db,digest,bytes)
        promoted++
      })
    }
    if(restore){
      if(db.prepare('SELECT 1 FROM cold_refs').get())throw Error('WORKSPACE_CHANGED')
      unlinkSync(config(folder))
      return {status:'restored',promoted}
    }
    const eligible=db.prepare("SELECT f.digest FROM originals f JOIN book_originals a USING(digest) "+
      "JOIN changes c ON c.object_id=a.book AND c.version=a.edition LEFT JOIN original_usage u ON u.digest=f.digest "+
      "WHERE length(f.bytes)>=1048576 GROUP BY f.digest HAVING max(max(coalesce(u.seen,0),unixepoch(c.occurred)*1000))<? "+
      "AND NOT EXISTS(SELECT 1 FROM book_originals r LEFT JOIN privacy_labels l ON l.object_id=r.book "+
      "LEFT JOIN hidden h ON h.object_id=r.book WHERE r.digest=f.digest AND (h.object_id IS NOT NULL OR l.level IN ('sensitive','private'))) LIMIT 8")
    for(const {digest} of eligible.all(now-30*day)){
      const bytes=db.prepare('SELECT bytes FROM originals WHERE digest=?').get(digest)?.bytes
      if(!bytes)continue
      storeCold(folder,digest,bytes)
      atomic(()=>{
        if(!eligible.all(now-30*day).some(row=>row.digest===digest))return
        db.prepare('INSERT INTO cold_refs SELECT book,edition,digest,? FROM book_originals WHERE digest=?').run(bytes.length,digest)
        db.prepare('DELETE FROM book_originals WHERE digest=?').run(digest)
        moved++
      })
    }
    return {status:'balanced',moved,promoted}
  }finally{db.close()}
}
