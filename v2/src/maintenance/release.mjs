import {mkdtempSync,rmSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {assistantProject} from './assistant-project.mjs'
import {tmpdir} from 'node:os'
import {root} from '../paths.mjs'
import {prepareUpgrade,exportMove,inspectMove,importMove,reviewCopy} from './transfer.mjs'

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
  }else if(action==='export')result=await exportMove(root,vault,key)
  else if(action==='preview')result=inspectMove(root,vault,key)
  else if(action==='import')result=await importMove(root,vault,key,expected)
  else if(action==='review')result=reviewCopy(root,vault)
  else if(action==='assistant'||action==='refresh')
    result=assistantProject(dirname(process.execPath),{create:action==='assistant'})
  else throw Error('INVALID_COMMAND')
  console.log(result.status)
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
    console.log('对话 '+turns+' 轮，学习记录 '+progress+' 条，教材 '+editions+' 个版本，日常条目 '+daily+' 条，草稿附件 '+attachments+' 张。')
    if(result.stamp!==undefined)console.log('导出时间 '+new Date(result.stamp).toLocaleString('zh-CN',{hour12:false}))
    if(result.status==='installed'&&result.inventory.reminders)
      console.log('待触发提醒 '+result.inventory.reminders+' 条。请核对旧电脑的提醒设置，在本机「换机与提醒」中启用登录提醒。')
  }
}catch(e){
  console.error(/^[A-Z_]+$/.test(e.message)?e.message:e.code??'OPERATION_FAILED')
  process.exitCode=1
}
