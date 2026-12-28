import {backup,DatabaseSync} from 'node:sqlite'
import {checkSchema} from './schema.mjs'
import {constants,copyFileSync,existsSync,linkSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,statfsSync,writeFileSync} from 'node:fs'
import {join,dirname,resolve,isAbsolute,basename} from 'node:path'
import {randomUUID} from 'node:crypto'
import {databaseName,schemaVersion,workspaceDirectory} from '../db/database.mjs'
import {openStore} from '../store.mjs'
import {checkConnection,readDatabase,checkDatabase} from './check.mjs'
import {backupDue,inspectPoint,recoverPoint,recoveryKey,verifyTransfer} from './vault.mjs'

const name='learning'
const target=root=>workspaceDirectory(root,name)

// Counts only. Keep names, screenshots and even snippets out of process
// output. The directory and the database must both be regular local entries.
export function inventory(folder){
  if(!lstatSync(folder).isDirectory())throw Error('INVALID_REVIEW')
  const db=readDatabase(join(folder,databaseName))
  try{
    return {...db.prepare('SELECT (SELECT count(*) FROM transcripts) turns,'+
      '(SELECT count(*) FROM revisions) progress,(SELECT count(*) FROM books) editions,'+
      '(SELECT count(*) FROM daily_entries WHERE current=1) daily,(SELECT count(*) FROM desk_images) attachments,'+
      '(SELECT count(*) FROM reminders WHERE wake IS NOT NULL) reminders,(SELECT count(*) FROM originals) originals').get()}
  }finally{db.close()}
}
export function reviewCopy(root,path){
  if(!isAbsolute(path)||resolve(dirname(path))!==resolve(root)||
    !/^review-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(basename(path)))
    throw Error('INVALID_REVIEW')
  return {status:'review',path,inventory:inventory(path)}
}

// Offline only. The Windows host serializes this with installation and checks
// for live handles. An interrupted exchange must never create an empty library.
const journal=root=>join(root,'.switch.json')
export function recoverSwitch(root){
  if(!existsSync(journal(root)))return {status:'clean'}
  const {old,selected}=JSON.parse(readFileSync(journal(root),'utf8'))
  if(![old,selected].every(id=>typeof id==='string'&&/^review-[a-f0-9-]{36}$/.test(id))||old===selected)
    throw Error('SWITCH_PENDING')
  const previous=join(root,old),candidate=join(root,selected),live=target(root)
  const present=path=>existsSync(path)&&lstatSync(path).isDirectory()&&lstatSync(join(path,databaseName)).isFile()
  if(!existsSync(live)&&present(previous)&&present(candidate))renameSync(previous,live)
  if(!present(live)||present(previous)===present(candidate))throw Error('SWITCH_PENDING')
  rmSync(journal(root))
  return {status:'recovered'}
}
export function switchLibrary(root,path){
  if(existsSync(journal(root)))throw Error('SWITCH_PENDING')
  const {inventory:counts}=reviewCopy(root,path)
  const live=target(root)
  inventory(live)
  for(const folder of [live,path])checkDatabase(join(folder,databaseName))
  const old='review-'+randomUUID()
  const previous=join(root,old)
  writeFileSync(journal(root),JSON.stringify({old,selected:basename(path)}),{flag:'wx',flush:true})
  try{
    renameSync(live,previous)
    renameSync(path,live)
  }finally{recoverSwitch(root)}
  return {status:'switched',path:previous,inventory:counts}
}

// Preserve the original schema, including committed WAL frames. Older
// versions cannot be checked with today's set of required tables.
export async function prepareUpgrade(root,validate=checkConnection){
  if(existsSync(journal(root)))throw Error('SWITCH_PENDING')
  const file=join(target(root),databaseName)
  if(!existsSync(file)){
    if(existsSync(target(root)))throw Error('INCOMPLETE_WORKSPACE')
    return {status:'new'}
  }
  const source=readDatabase(file,{allowOlder:true})
  let folder
  try{
    const version=source.prepare('PRAGMA user_version').get().user_version
    // Don't spend time on a large backup if an earlier writer is active.
    // Acquire no long-lived lock. The generation check below still guards
    // against a writer arriving after this preflight.
    const writer=new DatabaseSync(file)
    try{writer.exec('PRAGMA busy_timeout=250; BEGIN IMMEDIATE; ROLLBACK')}
    catch(error){
      if((error.errcode&255)===5)throw Error('WORKSPACE_BUSY')
      throw error
    }finally{writer.close()}
    if(version===schemaVersion){
      checkSchema(source)
      return {status:'current'}
    }
    const generation=()=>source.prepare('PRAGMA data_version').get().data_version
    const before=generation()
    folder=mkdtempSync(join(root,'before-v'+version+'-'))
    const copy=join(folder,databaseName)
    await backup(source,copy,{rate:256})
    const old=readDatabase(copy,{allowOlder:true})
    try{
      if(old.prepare('PRAGMA user_version').get().user_version!==version||
        old.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||
        old.prepare('PRAGMA foreign_key_check').get())throw Error('BAD_ROLLBACK_COPY')
    }finally{old.close()}
    const store=openStore(root,name,{
      beforeUpgrade(){
        // BEGIN IMMEDIATE excludes other writers. Check now, before a
        // rollback-journal cache spill locks out even our own reader.
        if(generation()!==before)throw Error('WORKSPACE_CHANGED')
      },
      validateUpgrade:validate
    })
    store.close()
  }finally{source.close()}
  return {status:'upgraded',folder}
}

function paths(vault,keyFile){
  if(![vault,keyFile].every(isAbsolute)||resolve(dirname(vault)).toLowerCase()===resolve(dirname(keyFile)).toLowerCase())
    throw Error('SEPARATE_KEY_REQUIRED')
}
export async function exportMove(root,vault,keyFile,{light=false}={}){
  paths(vault,keyFile)
  if(existsSync(vault)||existsSync(keyFile))throw Error('DESTINATION_EXISTS')
  if(!existsSync(join(target(root),databaseName)))throw Error('NO_WORKSPACE')
  const key=recoveryKey()
  const stage=mkdtempSync(join(dirname(vault),'.toknow-move-'))
  try{
    const temp=join(stage,'transfer')
    const point=await backupDue(root,name,temp,key,{describe:inventory,light})
    writeFileSync(keyFile,key,{flag:'wx',mode:0o600,flush:true})
    const saved=readFileSync(keyFile)
    try{
      verifyTransfer(temp,saved,name,point)
      // A plain rename can replace an unrelated file created during backup.
      // Prefer atomic, no-replace publication on the destination volume.
      try{linkSync(temp,vault)}
      catch(e){
        if(e.code==='EEXIST')throw Error('DESTINATION_EXISTS')
        if(!['EPERM','ENOTSUP','ENOSYS','EINVAL','EACCES','UNKNOWN'].includes(e.code))throw e
        // Some removable drives cannot hard-link files. Verify the copy too.
        copyFileSync(temp,vault,constants.COPYFILE_EXCL)
        verifyTransfer(vault,saved,name,point)
      }
    }finally{saved.fill(0)}
    return {status:'exported'}
  }finally{key.fill(0);rmSync(stage,{recursive:true,force:true,maxRetries:4})}
}

function openTransfer(vault,keyFile){
  if(![vault,keyFile].every(isAbsolute)||!lstatSync(keyFile).isFile()||lstatSync(keyFile).size!==32||
    !lstatSync(vault).isFile())throw Error('INVALID_TRANSFER')
  return readFileSync(keyFile)
}
function available(path){
  try{
    let dir=resolve(path)
    while(!existsSync(dir)&&dirname(dir)!==dir)dir=dirname(dir)
    const {bavail,bsize}=statfsSync(dir)
    return bavail*bsize
  }catch{return undefined}
}
// Authenticate the header without restoring plaintext or creating a library.
// Legacy points have neither counts nor size and can still be imported.
export function inspectMove(root,vault,keyFile){
  const key=openTransfer(vault,keyFile)
  try{
    const {id,stamp,bytes,summary}=inspectPoint(vault,key,name,{latest:true})
    const fields=['turns','progress','editions','daily','attachments','reminders']
    if(summary?.originals!==undefined)fields.push('originals')
    if((bytes!==undefined&&(!Number.isSafeInteger(bytes)||bytes<=0))||
      (summary!==undefined&&fields.some(k=>!Number.isSafeInteger(summary?.[k])||summary[k]<0)))throw Error('INVALID_TRANSFER')
    return {status:existsSync(target(root))?'separate':'fresh',id,stamp,bytes,inventory:summary,free:available(root)}
  }finally{key.fill(0)}
}
// Decrypt, migrate and check outside the active workspace. A concurrent
// first launch wins over the import. Never merge or replace a live database.
export async function importMove(root,vault,keyFile,expected){
  if(existsSync(journal(root)))throw Error('SWITCH_PENDING')
  const info=inspectMove(root,vault,keyFile)
  if(expected!==undefined&&expected!==info.id)throw Error('TRANSFER_CHANGED')
  if(info.free<info.bytes)throw Error('ENOSPC')
  const dest=target(root)
  mkdirSync(root,{recursive:true,mode:0o700})
  const stage=mkdtempSync(join(root,'.move-'))
  let key
  try{
    key=openTransfer(vault,keyFile)
    const {path,stats}=await recoverPoint(vault,key,name,info.id,stage,name,{move:true})
    const details={stats,inventory:inventory(path),stamp:info.stamp}
    if(info.inventory&&Object.keys(details.inventory).some(field=>info.inventory[field]!==undefined&&details.inventory[field]!==info.inventory[field]))
      throw Error('TRANSFER_COUNT_MISMATCH')
    const copy=join(root,'review-'+randomUUID())
    if(!existsSync(dest)){
      try{renameSync(path,dest);return {status:'installed',path:dest,...details}}
      catch(error){if(!existsSync(dest))throw error}
    }
    renameSync(path,copy)
    return {status:'separate',path:copy,...details}
  }finally{key?.fill(0);rmSync(stage,{recursive:true,force:true,maxRetries:4})}
}
