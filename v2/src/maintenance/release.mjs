import {mkdtempSync,rmSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {assistantProject} from './assistant-project.mjs'
import {tmpdir} from 'node:os'
import {root} from '../paths.mjs'
import {merge} from './merge.mjs'
import {configureTier,rebalance} from './tiering.mjs'
import {recordBuild,olderCopies} from './releases.mjs'
import {enableAutomatic,disableAutomatic,automaticStatus,runAutomatic} from './automatic.mjs'
import {prepareUpgrade,exportMove,inspectMove,importMove,reviewCopy,switchLibrary,recoverSwitch} from './transfer.mjs'

// Exercise the packaged native binaries, browser resources and an empty
// workspace before accessing the user's data directory.
async function verifyRuntime(){
  const {desk}=await import('../desk/service.mjs')
  const {serve}=await import('../desk/http.mjs')
  const sharp=(await import('sharp')).default
  await sharp({create:{width:1,height:1,channels:3,background:'white'}}).png().toBuffer()
  const folder=mkdtempSync(join(tmpdir(),'toknow-check-'))
  let http,app
  try{
    app=desk(folder,{demo:true})
    http=await serve(app)
    await app.handle('home',{day:'2030-01-01'})
  }finally{
    if(http)await http.close()
    else await app?.close()
    rmSync(folder,{recursive:true,force:true,maxRetries:4})
  }
}
const [action,vault,key,expected]=process.argv.slice(2)
try{
  let result
  if(action==='install'){
    await verifyRuntime()
    result=await prepareUpgrade(root)
  }else if(action==='export'||action==='light')result=await exportMove(root,vault,key,{light:action==='light'})
  else if(action==='preview')result=inspectMove(root,vault,key)
  else if(action==='import')result=await importMove(root,vault,key,expected)
  else if(action==='review')result=reviewCopy(root,vault)
  else if(action==='merge-preview')result=merge(root,vault)
  else if(action==='merge')result=merge(root,vault,{token:key,choices:expected??''})
  else if(action==='tier-start')result=configureTier(join(root,'learning'),vault)
  else if(action==='tier-run'||action==='tier-restore')result=rebalance(join(root,'learning'),{restore:action==='tier-restore'})
  else if(action==='idle'){
    try{rebalance(join(root,'learning'))}catch{/* A disconnected tier cannot block a separate backup attempt. */}
    result=await runAutomatic(root)
  }
  else if(action==='backup-start')result=await enableAutomatic(root,vault,key)
  else if(action==='backup-stop')result=disableAutomatic(root)
  else if(action==='backup-status')result=automaticStatus(root)
  else if(action==='backup-run')result=await runAutomatic(root)
  else if(action==='installed')result={...recordBuild(dirname(process.execPath)),older:olderCopies(root).length}
  else if(action==='switch')result=switchLibrary(root,vault)
  else if(action==='recover-switch')result=recoverSwitch(root)
  else if(action==='assistant'||action==='refresh')
    result=assistantProject(dirname(process.execPath),{create:action==='assistant'})
  else throw Error('INVALID_COMMAND')
  console.log(result.status)
  if(action==='merge-preview'){
    const {turn,daily,learning,claim,held}=result.stats
    const total=turn+daily+learning+claim
    console.log(total?result.token:'-')
    const h=result.heldByKind
    const items=[turn&&'对话 '+turn+' 轮',daily&&'日常 '+daily+' 条',learning&&'学习 '+learning+' 个主题',claim&&'偏好 '+claim+' 项']
    console.log((total?'可核对合并 · '+items.filter(Boolean).join('，')+'。':'没有可合并的新记录。教材和草稿仍由各自的库保留。')+
      (held?'暂缓 '+held+' 项，其中学习 '+h.learning+' 项，权限或身份限制 '+h.restricted+' 项。':''))
    for(const q of result.questions)console.log(Buffer.from(q.label+'\n本机　'+q.local+'\n副本　'+q.incoming).toString('base64'))
  }
  if(action==='merge')console.log('已写入 '+result.saved+' 项。暂缓或需单独核对 '+result.held+' 项。原副本仍保留。')
  if(action==='tier-run'||action==='tier-restore')console.log('移至外接盘 '+(result.moved??0)+' 份，回到本机 '+(result.promoted??0)+' 份。')
  if(result.older)console.log('有 '+result.older+' 份超过 30 天且不在最近三份内的旧库副本。已保留，请核对后再决定是否删除。')
  if(result.last)console.log('最近备份 '+new Date(result.last).toLocaleString('zh-CN')+
    (result.verified?'，最近恢复演练 '+new Date(result.verified).toLocaleDateString('zh-CN'):'，尚未通过恢复演练'))
  if(action==='preview'){
    console.log(result.id)
    if(result.bytes){
      console.log('恢复后约 '+Math.ceil(result.bytes/1048576)+' MiB'+
        (result.free===undefined?'':'，本机可用 '+Math.floor(result.free/1048576)+' MiB'))
    }
    if(!result.inventory)console.log('导出时间 '+new Date(result.stamp).toLocaleString('zh-CN',{hour12:false}))
  }
  if(result.path||result.folder)console.log(result.path??result.folder)
  if(result.inventory){
    const {turns,progress,editions,daily,attachments}=result.inventory
    console.log('对话 '+turns+' 轮，学习记录 '+progress+' 条，教材 '+editions+' 个版本，日常条目 '+daily+' 条，草稿附件 '+attachments+' 张，教材原件 '+(result.inventory.originals??0)+' 份。')
    if(result.stamp!==undefined)console.log('导出时间 '+new Date(result.stamp).toLocaleString('zh-CN',{hour12:false}))
    if(result.status==='installed'&&result.inventory.reminders)
      console.log('待触发提醒 '+result.inventory.reminders+' 条。请核对旧电脑的提醒设置，在本机「换机与提醒」中启用登录提醒。')
  }
}catch(e){
  console.error(/^[A-Z_]+$/.test(e.message)?e.message:e.code??'OPERATION_FAILED')
  process.exitCode=1
}
