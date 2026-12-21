import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {connect} from 'node:net'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

export function pipeName(root,workspace) {
  const path=resolve(root,workspace).toLowerCase()
  return '\\\\.\\pipe\\toknow-'+createHash('sha256').update(path).digest('hex').slice(0,32)
}
function wake(pipe) {
  return new Promise(ok=>{
    const socket=connect(pipe)
    socket.setTimeout(1200)
    const finish=result=>{socket.destroy();ok(result)}
    socket.once('timeout',()=>finish(false))
    socket.once('error',()=>finish(false))
    socket.once('end',()=>finish(false))
    socket.once('data',b=>finish(b.toString()==='awake'))
  })
}
export async function startWorker(root,workspace,{probe=false}={}) {
  if(process.platform!=='win32') return false
  const pipe=pipeName(root,workspace)
  if(await wake(pipe)) return true
  const child=spawn(process.execPath,[fileURLToPath(new URL('./worker.mjs',import.meta.url)),root,workspace,...(probe?['--probe']:[])],
    {detached:true,windowsHide:true,stdio:['ignore','ignore','ignore','ipc']})
  const started=await new Promise(ok=>{
    const timer=setTimeout(()=>finish(false),5000)
    function finish(result){clearTimeout(timer);ok(result)}
    child.once('message',msg=>finish(msg==='ready'))
    child.once('exit',()=>finish(false))
    child.once('error',()=>finish(false))
  })
  if(child.connected) child.disconnect()
  child.unref()
  return started || await wake(pipe)
}

// Persistence and availability are separate results. Never retry a saved mutation on spawn failure.
export async function withWorker(db,result,root,workspace) {
  if(!['saved','duplicate','unchanged',undefined].includes(result.status)) return result
  if(db.attention.next()===undefined) {
    if(process.platform==='win32' && result.status==='saved') await wake(pipeName(root,workspace))
    return result
  }
  let running=false
  try {running=await startWorker(root,workspace)} catch {}
  return {...result,background:running?'running':'unavailable'}
}
