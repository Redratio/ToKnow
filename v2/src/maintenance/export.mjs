import { createHash,randomUUID } from 'node:crypto'
import { createReadStream,createWriteStream,lstatSync,mkdirSync,mkdtempSync,readFileSync,
  renameSync,rmSync,writeFileSync } from 'node:fs'
import { isAbsolute,join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import { createInterface } from 'node:readline'
import { z } from 'zod'
import { databaseName,workspaceDirectory,wrapDatabase } from '../db/database.mjs'
import { access } from '../core/access.mjs'
import { catalog } from '../core/catalog.mjs'
import { checkConnection,readDatabase } from './check.mjs'
import { objects,versions,aliases,permissions,annotations } from './records.mjs'

const digest=z.string().regex(/^[a-f0-9]{64}$/)
const integer=z.number().int().nonnegative().safe()
const entry=z.object({sha256:digest,bytes:integer,rows:integer,encoding:z.enum(['plain','gzip'])}).strict()
const manifest=z.object({
  format:z.literal('toknow-records-v1'),createdAt:z.string().datetime(),
  schema:integer,objects:integer,changes:integer,images:integer,lastEvent:integer,
  files:z.object({objects:entry,versions:entry,aliases:entry,permissions:entry,images:entry,annotations:entry.optional()}).strict()
}).strict()

function* images(db,stage) {
  for(const {digest:id,mime,bytes} of db.prepare(`SELECT digest,mime,bytes FROM images
    UNION ALL SELECT digest,'image/png',bytes FROM page_images p WHERE NOT EXISTS(
      SELECT 1 FROM images i WHERE i.digest=p.digest) ORDER BY digest`).iterate()) {
    writeFileSync(join(stage,'images',digest.parse(id)),bytes,{flag:'wx',mode:0o600})
    yield {digest:id,mime,bytes:bytes.length}
  }
}

const filename=(name,encoding)=>name+'.jsonl'+(encoding==='gzip'?'.gz':'')
async function writeRows(file,source,signal,encoding) {
  const hash=createHash('sha256')
  let rows=0,bytes=0
  function* chunks() {
    let buffer=''
    for(const value of source) {
      buffer+=JSON.stringify(value)+'\n'
      rows++
      if(buffer.length>=65536) {
        yield buffer
        buffer=''
      }
    }
    if(buffer) yield buffer
  }
  const output=createWriteStream(file,{flags:'wx',mode:0o600,flush:true})
  const stages=encoding==='gzip'?[createGzip({level:3})]:[]
  await pipeline(chunks(),...stages,async function* (input) {
    for await(const chunk of input) {
      hash.update(chunk)
      bytes+=Buffer.byteLength(chunk)
      yield chunk
    }
  },output,{signal})
  return {sha256:hash.digest('hex'),bytes,rows,encoding}
}

// One consistent read transaction, no temporary second database. Intended for an
// explicit offline export. Long readers can delay WAL reclamation on active systems.
export async function exportRecords(root,workspace,parent,{signal,gzip=false}={}) {
  if(!isAbsolute(parent)) throw Error('ABSOLUTE_PATH_REQUIRED')
  signal?.throwIfAborted()
  const db=readDatabase(join(workspaceDirectory(root,workspace),databaseName))
  let stage
  try {
    db.exec('BEGIN')
    const stats=checkConnection(db)
    const createdAt=new Date().toISOString()
    const connection=wrapDatabase(db)
    const policy=access(connection,catalog(connection))
    mkdirSync(parent,{recursive:true,mode:0o700})
    stage=mkdtempSync(join(parent,'.incomplete-'))
    mkdirSync(join(stage,'images'),{mode:0o700})
    const sources={objects:objects(db),versions:versions(db),aliases:aliases(db),
      permissions:permissions(db,policy),annotations:annotations(db),images:images(db,stage)}
    const files={}
    for(const [name,source] of Object.entries(sources)) {
      const encoding=gzip && name!=='images'?'gzip':'plain'
      files[name]=await writeRows(join(stage,filename(name,encoding)),source,signal,encoding)
    }
    db.exec('COMMIT')
    const info=manifest.parse({format:'toknow-records-v1',createdAt,...stats,files})
    writeFileSync(join(stage,'manifest.json'),JSON.stringify(info,null,2)+'\n',{flag:'wx',mode:0o600,flush:true})
    signal?.throwIfAborted()
    const path=join(parent,'toknow-export-'+randomUUID())
    renameSync(stage,path)
    stage=undefined
    return {path,stats}
  } finally {
    db.close()
    if(stage) rmSync(stage,{recursive:true,force:true,maxRetries:4})
  }
}

async function verifyFile(path,size,sha256) {
  const stat=lstatSync(path)
  if(!stat.isFile() || stat.size!==size) throw Error('EXPORT_SIZE_MISMATCH')
  const hash=createHash('sha256')
  for await(const chunk of createReadStream(path)) hash.update(chunk)
  if(hash.digest('hex')!==sha256) throw Error('EXPORT_HASH_MISMATCH')
}

// No paths in the manifest are followed. Only exact, fixed file names and digests.
export async function verifyRecords(path) {
  if(!isAbsolute(path)) throw Error('ABSOLUTE_PATH_REQUIRED')
  const index=join(path,'manifest.json')
  const stat=lstatSync(index)
  if(!stat.isFile() || stat.size>8192 || !lstatSync(join(path,'images')).isDirectory())
    throw Error('INVALID_MANIFEST')
  const {files,objects,changes,images,schema,lastEvent}=manifest.parse(JSON.parse(readFileSync(index,'utf8')))
  if((schema>=11 && !files.annotations) || files.objects.rows!==objects || files.versions.rows!==changes || files.images.rows!==images ||
     files.images.encoding!=='plain')
    throw Error('INVALID_MANIFEST')
  for(const [name,entry] of Object.entries(files))
    await verifyFile(join(path,filename(name,entry.encoding)),entry.bytes,entry.sha256)
  const input=createReadStream(join(path,'images.jsonl'))
  let count=0
  try {
    for await(const line of createInterface({input,crlfDelay:Infinity})) {
      const row=JSON.parse(line)
      const id=digest.parse(row.digest)
      await verifyFile(join(path,'images',id),integer.parse(row.bytes),id)
      count++
    }
  } finally {input.destroy()}
  if(count!==images) throw Error('INVALID_MANIFEST')
  return {objects,changes,images,schema,lastEvent}
}
