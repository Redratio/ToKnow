import {existsSync,lstatSync,readFileSync,writeFileSync,renameSync,rmSync,mkdtempSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {databaseName} from '../db/database.mjs'
import {exportMove,inventory} from './transfer.mjs'
import {backupDue,inspectPoint,recoverPoint} from './vault.mjs'

const config=root=>join(root,'automatic.json')
const owner=root=>join(root,'learning','.backup-owner')
const day=86400000
function signature(root){
  const file=join(root,'learning',databaseName)
  return [file,file+'-wal'].map(path=>{
    const stat=lstatSync(path,{bigint:true,throwIfNoEntry:false})
    return stat?.size?[stat.ino,stat.size,stat.mtimeNs].join(':'):''
  }).join('/')
}
function save(root,state){
  const temp=config(root)+'.'+randomUUID()
  try{
    writeFileSync(temp,JSON.stringify(state),{flag:'wx',flush:true,mode:0o600})
    renameSync(temp,config(root))
  }finally{rmSync(temp,{force:true})}
}
export function automaticStatus(root){
  if(!existsSync(config(root)))return {status:'disabled'}
  const s=JSON.parse(readFileSync(config(root),'utf8'))
  const active=existsSync(owner(root))&&readFileSync(owner(root),'utf8')===s.owner
  return {status:active?s.status:'other_library',last:s.last,verified:s.verified,since:s.since}
}
// Read only local metadata. Never open a potentially absent drive on the UI thread.
export function backupNotice(root,now=Date.now()){
  try{
    const {status,last,since}=automaticStatus(root)
    if(status==='other_library')return '切换主库后自动备份已暂停。可在「换机与提醒」中为当前库重新设置。'
    if(!['deferred','failed'].includes(status)||!Number.isFinite(since)||now-since<7*day)return
    const date=Number.isFinite(last)?new Date(last).toLocaleDateString('zh-CN'):null
    return (date?'最近一次备份在 '+date+'。':'')+(status==='deferred'?
      '请接回备份盘并确认密钥可用，工作区会自动重试。':
      '自动备份检查连续失败，请在「换机与提醒」中检查备份。')
  }catch{return '无法读取自动备份设置，请在「换机与提醒」中核对。'}
}
export async function enableAutomatic(root,vault,keyFile){
  if(existsSync(config(root)))throw Error('DESTINATION_EXISTS')
  const before=signature(root)
  await exportMove(root,vault,keyFile)
  const id=randomUUID()
  writeFileSync(owner(root),id,{flush:true,mode:0o600})
  const s={owner:id,vault,keyFile,signature:before,status:'saved',last:Date.now(),verified:0}
  save(root,s)
  return runAutomatic(root)
}
export function disableAutomatic(root){
  rmSync(config(root),{force:true})
  return {status:'disabled'}
}
export async function runAutomatic(root,now=Date.now()){
  const initial=automaticStatus(root)
  if(['disabled','other_library'].includes(initial.status)||existsSync(join(root,'.switch.json')))return initial
  const raw=readFileSync(config(root),'utf8')
  const s=JSON.parse(raw)
  const {vault,keyFile}=s
  let key
  try{
    if(!existsSync(vault)||!existsSync(keyFile))s.status='deferred'
    else{
      if(!lstatSync(vault).isFile()||!lstatSync(keyFile).isFile()||lstatSync(keyFile).size!==32)throw Error('INVALID_TRANSFER')
      const before=signature(root)
      if(before===s.signature&&now-s.verified<30*day&&s.status==='current')return initial
      key=readFileSync(keyFile)
      // Authenticate the existing archive before opening a writer. Missing
      // disks and reused drive letters must not create replacement archives.
      let point=inspectPoint(vault,key,'learning',{latest:true})
      if(before!==s.signature){
        if(now<=point.stamp)throw Error('INVALID_TIME')
        point=await backupDue(root,'learning',vault,key,{now,changed:true,describe:inventory})
        s.signature=before
        s.last=now
      }
      if(!s.verified||now-s.verified>=30*day){
        const stage=mkdtempSync(join(root,'.rehearsal-'))
        try{
          await recoverPoint(vault,key,'learning',point.id,stage,'sample',{move:true})
          s.verified=now
        }finally{rmSync(stage,{recursive:true,force:true,maxRetries:4})}
      }
      s.status='current'
    }
  }catch{s.status='failed'}
  finally{key?.fill(0)}
  if(s.status==='current')delete s.since
  else if(!Number.isFinite(s.since))s.since=now
  if(existsSync(config(root))&&readFileSync(config(root),'utf8')===raw&&JSON.stringify(s)!==raw)save(root,s)
  return automaticStatus(root)
}
