import {DatabaseSync} from 'node:sqlite'
import {createCipheriv,createDecipheriv,createHmac,randomBytes,randomUUID} from 'node:crypto'
import {gzipSync,gunzipSync} from 'node:zlib'
import {createReadStream,openSync,closeSync,writeSync,rmSync,lstatSync,mkdtempSync} from 'node:fs'
import {isAbsolute,join} from 'node:path'
import {tmpdir} from 'node:os'
import {openStore} from '../store.mjs'
import {readDatabase,checkDatabase} from './check.mjs'
import {databaseName,workspaceDirectory} from '../db/database.mjs'
import {saveSnapshot,installCopy} from './snapshots.mjs'

const day=86400000,block=256*1024
export const recoveryKey=()=>randomBytes(32)
function validate(path,key) {
  if(!isAbsolute(path) || !Buffer.isBuffer(key) || key.length!==32) throw Error('INVALID_VAULT_SETTINGS')
}
const tag=(key,bytes)=>createHmac('sha256',key).update(bytes).digest('hex')
function seal(key,label,bytes) {
  const iv=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',key,iv)
  cipher.setAAD(Buffer.from(label))
  const body=Buffer.concat([cipher.update(bytes),cipher.final()])
  return Buffer.concat([iv,cipher.getAuthTag(),body])
}
function unseal(key,label,bytes) {
  if(!bytes || bytes.length<28) throw Error('DAMAGED_VAULT')
  const decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12))
  decipher.setAuthTag(bytes.subarray(12,28))
  decipher.setAAD(Buffer.from(label))
  return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()])
}

function connect(path,key,workspace,create=false) {
  validate(path,key)
  const db=new DatabaseSync(path,{readOnly:!create})
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000')
    if(create) {
      db.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE')
      if(!db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
        db.exec(`CREATE TABLE vault(identity TEXT PRIMARY KEY);
          CREATE TABLE chunks(id TEXT PRIMARY KEY,body BLOB NOT NULL);
          CREATE TABLE points(id TEXT PRIMARY KEY,stamp INTEGER NOT NULL,pinned INTEGER NOT NULL,manifest BLOB NOT NULL);
          CREATE TABLE refs(point TEXT REFERENCES points ON DELETE CASCADE,chunk TEXT REFERENCES chunks,
            PRIMARY KEY(point,chunk)) WITHOUT ROWID;
          CREATE INDEX referenced ON refs(chunk);`)
        db.prepare('INSERT INTO vault VALUES(?)').run(tag(key,'toknow-v1:'+workspace))
      }
    } else db.exec('BEGIN')
    if(db.prepare('SELECT identity FROM vault').get()?.identity!==tag(key,'toknow-v1:'+workspace))
      throw Error('VAULT_KEY_OR_WORKSPACE_MISMATCH')
    return db
  } catch(error) {db.close();throw error}
}
const points=db=>db.prepare('SELECT id,stamp,pinned FROM points ORDER BY stamp DESC,rowid DESC').all()
function prune(db,now) {
  const seen=new Set()
  const remove=db.prepare('DELETE FROM points WHERE id=?')
  for(const p of points(db)) {
    if(p.pinned || p.stamp>now) continue
    const buckets=[]
    const calendarDay=stamp=>Math.floor(stamp/day)
    const week=stamp=>Math.floor((stamp+3*day)/(7*day))
    if(calendarDay(now)-calendarDay(p.stamp)<7) buckets.push('day'+calendarDay(p.stamp))
    if(week(now)-week(p.stamp)<4) buckets.push('week'+week(p.stamp))
    const date=new Date(p.stamp),today=new Date(now)
    const month=d=>d.getUTCFullYear()*12+d.getUTCMonth()
    if(month(today)-month(date)<12) buckets.push('month'+month(date))
    if(buckets.every(b=>seen.has(b))) remove.run(p.id)
    else buckets.forEach(b=>seen.add(b))
  }
  db.exec('DELETE FROM chunks WHERE NOT EXISTS(SELECT 1 FROM refs WHERE refs.chunk=chunks.id)')
}

export function listPoints(path,key,workspace) {
  const db=connect(path,key,workspace)
  try {return points(db)} finally {db.close()}
}

// Run on a maintenance worker when idle. The host supplies an independent 32-byte
// recovery key, never an account token or a password passed on the command line.
export async function backupDue(root,workspace,path,key,{now=Date.now(),upgrade=false,describe,light=false,changed=false}={}) {
  workspaceDirectory(root,workspace)
  if(!Number.isSafeInteger(now) || now<0 || now>8640000000000000) throw Error('INVALID_TIME')
  const db=connect(path,key,workspace,true)
  let staged
  try {
    if(!upgrade && !changed && db.prepare('SELECT 1 FROM points WHERE pinned=0 AND stamp>=?').get(Math.floor(now/day)*day))
      return {status:'current'}
    staged=await saveSnapshot(root,workspace,tmpdir())
    if(light){
      const file=join(staged.path,databaseName)
      const copy=new DatabaseSync(file)
      try{copy.exec('PRAGMA trusted_schema=OFF; DELETE FROM book_originals; VACUUM')}
      finally{copy.close()}
      checkDatabase(file)
    }
    const saved=await putPoint(db,key,workspace,join(staged.path,databaseName),randomUUID(),now,Number(upgrade),describe?.(staged.path))
    if(changed)for(const raw of readBlocks(db,key,workspace,saved.id)){
      if(!raw.length)throw Error('DAMAGED_VAULT')
    }
    prune(db,now)
    db.exec('COMMIT')
    return {status:'saved',...saved}
  } finally {
    db.close()
    if(staged) rmSync(staged.path,{recursive:true,force:true,maxRetries:4})
  }
}

export async function recoverPoint(path,key,workspace,id,root,destination,{move=false}={}) {
  if(!lstatSync(path).isFile()) throw Error('INVALID_VAULT')
  const db=connect(path,key,workspace)
  try {return await recoverFrom(db,key,workspace,id,root,destination,move)} finally {db.close()}
}
function header(db,key,workspace,id){
  const point=db.prepare('SELECT * FROM points WHERE id=?').get(id)
  if(!point)throw Error('UNKNOWN_POINT')
  try{
    const meta=JSON.parse(unseal(key,id,point.manifest))
    if(meta.workspace!==workspace || point.stamp!==meta.stamp || point.pinned!==meta.pinned ||
      !Array.isArray(meta.ids)||!meta.ids.length)throw Error('DAMAGED_VAULT')
    return meta
  }catch{throw Error('DAMAGED_VAULT')}
}
export function inspectPoint(path,key,workspace,{latest=false}={}){
  const db=connect(path,key,workspace)
  try{
    const list=points(db)
    if(!list.length||(!latest&&list.length!==1))throw Error('NOT_A_TRANSFER')
    const {id}=list[0]
    const {stamp,bytes,summary}=header(db,key,workspace,id)
    if(!/^[a-f0-9-]{36}$/.test(id)||!Number.isSafeInteger(stamp))throw Error('INVALID_TRANSFER')
    return {id,stamp,bytes,summary}
  }finally{db.close()}
}
function* readBlocks(db,key,workspace,id){
  const meta=header(db,key,workspace,id)
  try{
    let length=0
    const chunk=db.prepare('SELECT body FROM chunks WHERE id=?')
    for(const hash of meta.ids){
      const raw=gunzipSync(unseal(key,hash,chunk.get(hash)?.body),{maxOutputLength:block})
      if(tag(key,raw)!==hash)throw Error('DAMAGED_VAULT')
      length+=raw.length
      yield raw
    }
    if(meta.bytes!==undefined&&length!==meta.bytes)throw Error('DAMAGED_VAULT')
  }catch{throw Error('DAMAGED_VAULT')}
}

// Use the same reader as recovery, without materializing a second plaintext
// database. The caller reopens the newly written key from its own destination.
export function verifyTransfer(path,key,workspace,point){
  const db=connect(path,key,workspace)
  try{
    if(db.prepare('SELECT count(*) n FROM points').get().n!==1)throw Error('NOT_A_TRANSFER')
    let count=0
    for(const bytes of readBlocks(db,key,workspace,point.id)){
      if(!bytes.length)throw Error('DAMAGED_VAULT')
      count++
    }
    if(count!==point.blocks)throw Error('DAMAGED_VAULT')
  }finally{db.close()}
}
async function recoverFrom(db,key,workspace,id,root,destination,move=false) {
    return await installCopy(root,destination,file=>{
      const fd=openSync(file,'wx',0o600)
      try {
        for(const raw of readBlocks(db,key,workspace,id)) {
          let offset=0
          while(offset<raw.length) offset+=writeSync(fd,raw,offset,raw.length-offset)
        }
      } finally {closeSync(fd)}
      const copy=new DatabaseSync(file)
      try {
        // Do not reactivate historical model-specific grants on a recovered device.
        if(copy.prepare("SELECT 1 FROM sqlite_schema WHERE name='consents'").get())
          copy.exec('DELETE FROM consents')
      } finally {copy.close()}
    },{move})
}

// JPEG/PNG payload pages rarely shrink a second time. Sample distant spans
// so a single image header cannot disable compression for a whole text block.
// Gzip level 0 retains the original file format and decoder.
function compressBlock(raw){
  if(raw.length>=65536){
    const middle=raw.length>>>1
    const sample=Buffer.concat([raw.subarray(0,4096),raw.subarray(middle,middle+4096),raw.subarray(-4096)])
    if(gzipSync(sample,{level:1}).length>=sample.length)
      return gzipSync(raw,{level:0})
  }
  return gzipSync(raw,{level:3})
}
async function putPoint(db,key,workspace,file,id,now,pinned,summary) {
  const ids=[]
  const put=db.prepare('INSERT INTO chunks VALUES(?,?)')
  const old=db.prepare('SELECT body FROM chunks WHERE id=?')
  let added=0
  for await(const raw of createReadStream(file,{highWaterMark:block})) {
    const hash=tag(key,raw)
    const found=old.get(hash)
    if(!found) {
      put.run(hash,seal(key,hash,compressBlock(raw)))
      added++
    } else if(tag(key,gunzipSync(unseal(key,hash,found.body),{maxOutputLength:block}))!==hash)
      throw Error('DAMAGED_VAULT')
    ids.push(hash)
  }
  const data=Buffer.from(JSON.stringify({ids,workspace,stamp:now,pinned,bytes:lstatSync(file).size,summary}))
  db.prepare('INSERT INTO points VALUES(?,?,?,?)').run(id,now,pinned,seal(key,id,data))
  const ref=db.prepare('INSERT OR IGNORE INTO refs VALUES(?,?)')
  for(const hash of ids) ref.run(id,hash)
  return {id,added,blocks:ids.length}
}

// Rewrite only managed recovery points. The archive commits before live removal:
// an interruption can leave a still-hidden live object, never a successful purge
// followed by a restorable old copy. Keep the authoritative key outside the vault.
export async function forgetManaged(root,workspace,path,key,uid,confirmation) {
  const file=join(workspaceDirectory(root,workspace),databaseName)
  readDatabase(file).close()
  if(!lstatSync(path).isFile()) throw Error('INVALID_VAULT')
  const db=connect(path,key,workspace,true)
  let live
  try {
    live=openStore(root,workspace)
    const valid=()=>{
      const info=live.retention.inspect(uid)
      return info?.mode==='trash' && info.confirmation===confirmation
    }
    if(!valid()) return {status:'review_required'}
    let rewritten=0
    for(const point of points(db)) {
      const stage=mkdtempSync(join(tmpdir(),'toknow-redact-'))
      try {
        await recoverFrom(db,key,workspace,point.id,stage,'candidate')
        const copy=openStore(stage,'candidate')
        try {
          if(!copy.retention.inspect(uid)) continue
          copy.retention.change({uid,mode:'trash',expectedEpoch:copy.access.epoch()})
          const preview=copy.retention.inspect(uid)
          if(preview.mode!=='trash') continue
          const result=copy.retention.forget(uid,preview.confirmation)
          if(result.status!=='removed_from_live_store') throw Error('ARCHIVE_PURGE_FAILED')
          copy.documents.rebuild()
        } finally {copy.close()}
        const candidate=join(stage,'candidate',databaseName)
        const raw=new DatabaseSync(candidate)
        try {raw.exec('PRAGMA journal_mode=DELETE; VACUUM')} finally {raw.close()}
        checkDatabase(candidate)
        db.prepare('DELETE FROM points WHERE id=?').run(point.id)
        await putPoint(db,key,workspace,candidate,point.id,point.stamp,point.pinned)
        rewritten++
      } finally {rmSync(stage,{recursive:true,force:true,maxRetries:4})}
    }
    if(!valid()) return {status:'review_required'}
    db.exec('DELETE FROM chunks WHERE NOT EXISTS(SELECT 1 FROM refs WHERE refs.chunk=chunks.id); COMMIT')
    const result=live.retention.forget(uid,confirmation)
    return {...result,backups:'managed_vault_only',rewritten}
  } finally {live?.close();db.close()}
}
