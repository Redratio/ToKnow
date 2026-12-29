import { backup,DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { closeSync,constants,copyFileSync,createReadStream,existsSync,fsyncSync,lstatSync,
  mkdirSync,mkdtempSync,openSync,readFileSync,renameSync,rmSync,writeFileSync } from 'node:fs'
import { dirname,isAbsolute,join } from 'node:path'
import { z } from 'zod'
import { databaseName,schemaVersion,workspaceDirectory } from '../db/database.mjs'
import { checkDatabase,readDatabase } from './check.mjs'
import { openStore } from '../store.mjs'
import { compactCandidate } from './compact.mjs'
import { repairSchemaCandidate } from './schema.mjs'
import {prepareOriginals} from './tiering.mjs'

const format=z.object({
  format:z.literal('toknow-snapshot-v1'),schema:z.number().int().min(5).max(schemaVersion),
  createdAt:z.string().datetime(),bytes:z.number().int().positive().safe(),
  sha256:z.string().regex(/^[a-f0-9]{64}$/)
}).strict()
const manifestName='manifest.json'
function directory(path) {
  if (!isAbsolute(path)) throw Error('ABSOLUTE_PATH_REQUIRED')
  return path
}
async function hash(file) {
  const h=createHash('sha256')
  for await (const bytes of createReadStream(file)) h.update(bytes)
  return h.digest('hex')
}
function sync(file) {
  const fd=openSync(file,'r+')
  try {fsyncSync(fd)} finally {closeSync(fd)}
}

function standalone(file,installing=false,move=false) {
  const copy=new DatabaseSync(file)
  try {
    // An in-flight worker from the source may never acknowledge a restored copy.
    if (installing) copy.exec('DELETE FROM delivery_leases; DELETE FROM consents')
    // Keep local evidence, rejected labels and existing topic restrictions.
    // A new machine may be signed into a different subscription.
    if(move)copy.exec('UPDATE visual_settings SET enabled=0,next_at=0; UPDATE desk_recall SET semantic=0')
    if (copy.prepare('PRAGMA journal_mode=DELETE').get().journal_mode!=='delete')
      throw Error('SNAPSHOT_NOT_STANDALONE')
  } finally {copy.close()}
}

export async function saveSnapshot(root,workspace,parent,{light=false}={}) {
  const file=join(workspaceDirectory(root,workspace),databaseName)
  directory(parent)
  const source=readDatabase(file)
  let stage
  try {
    mkdirSync(parent,{recursive:true,mode:0o700})
    stage=mkdtempSync(join(parent,'.incomplete-'))
    const target=join(stage,databaseName)
    await backup(source,target,{rate:256})
    // Ship a single, checkpointed database. The live connection remains in WAL mode.
    standalone(target)
    prepareOriginals(target,dirname(file),light)
    const stats=checkDatabase(target)
    sync(target)
    const metadata={format:'toknow-snapshot-v1',createdAt:new Date().toISOString(),
      schema:schemaVersion,bytes:lstatSync(target).size,sha256:await hash(target)}
    writeFileSync(join(stage,manifestName),JSON.stringify(metadata,null,2)+'\n',
      {flag:'wx',mode:0o600,flush:true})
    const path=join(parent,'snapshot-'+metadata.createdAt.replaceAll(':','-')+'-'+stage.slice(-6))
    renameSync(stage,path)
    stage=undefined
    return {path,stats}
  } finally {
    source.close()
    if (stage) rmSync(stage,{recursive:true,force:true,maxRetries:4})
  }
}

// The candidate is the only database ever opened for migration.
export async function installCopy(root,workspace,populate,{repair=false,compact=false,expectedSchema,move=false}={}) {
  const dest=workspaceDirectory(root,workspace)
  if (existsSync(dest)) throw Error('DESTINATION_EXISTS')
  mkdirSync(dirname(dest),{recursive:true,mode:0o700})
  const stage=mkdtempSync(join(dirname(dest),'.restore-'))
  try {
    const target=workspaceDirectory(stage,'candidate')
    mkdirSync(target,{mode:0o700})
    const local=join(target,databaseName)
    await populate(local)
    const probe=readDatabase(local,{allowOlder:true})
    try {
      if(expectedSchema!==undefined && probe.prepare('PRAGMA user_version').get().user_version!==expectedSchema)
        throw Error('SNAPSHOT_SCHEMA_MISMATCH')
    } finally {probe.close()}
    const store=openStore(stage,'candidate')
    try {
      if(repair) {
        repairSchemaCandidate(local)
        store.documents.rebuild()
        store.timeline.rebuildTopics()
        store.projectBridge.rebuild()
        store.time.rebuild()
      }
    } finally {store.close()}
    const extra=compact?{repacked:compactCandidate(local)}:{}
    standalone(local,true,move)
    const stats=checkDatabase(local)
    sync(local)
    // Exclusive directory creation also prevents two restores racing for the same name.
    mkdirSync(dest,{mode:0o700})
    renameSync(local,join(dest,databaseName))
    return {path:dest,stats,...extra}
  } finally {rmSync(stage,{recursive:true,force:true,maxRetries:4})}
}

async function copyDatabase(sourceFile,root,workspace,options) {
  workspaceDirectory(root,workspace)
  const source=readDatabase(directory(sourceFile),{allowOlder:true})
  try {
    return await installCopy(root,workspace,local=>backup(source,local,{rate:256}),options)
  } finally {source.close()}
}

export const upgradeCopy=(sourceFile,root,workspace)=>copyDatabase(sourceFile,root,workspace)
export const repairCopy=(sourceFile,root,workspace)=>copyDatabase(sourceFile,root,workspace,{repair:true})
export const compactCopy=(sourceFile,root,workspace)=>copyDatabase(sourceFile,root,workspace,{compact:true})

// Restore is a copy into a NEW workspace, never an in-place operation or automatic switch.
export async function restoreSnapshot(path,root,workspace) {
  workspaceDirectory(root,workspace)
  directory(path)
  const manifest=join(path,manifestName)
  const stat=lstatSync(manifest)
  if (!stat.isFile() || stat.size>4096) throw Error('INVALID_MANIFEST')
  const metadata=format.parse(JSON.parse(readFileSync(manifest,'utf8')))
  const source=join(path,databaseName)
  const info=lstatSync(source)
  if (!info.isFile() || info.size!==metadata.bytes) throw Error('INVALID_SNAPSHOT_SIZE')
  return installCopy(root,workspace,async local=>{
    copyFileSync(source,local,constants.COPYFILE_EXCL)
    if (await hash(local)!==metadata.sha256) throw Error('SNAPSHOT_HASH_MISMATCH')
  },{expectedSchema:metadata.schema})
}
