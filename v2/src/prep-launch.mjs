import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'

export async function launchPrep(store,root,workspace,topic,onStage) {
  const job=store.prep.enqueue(topic)
  if(!job.token) return job.status
  try {
    const child=spawn(process.execPath,[fileURLToPath(new URL('./prep-worker.mjs',import.meta.url)),
      root,workspace,job.token],{detached:true,windowsHide:true,stdio:onStage?['ignore','ignore','ignore','ipc']:'ignore'})
    if(onStage) child.on('message',onStage)
    return await new Promise(resolve=>{
      child.once('error',()=>resolve(store.prep.finish(job.token,null)))
      child.once('spawn',()=>{child.unref();resolve('queued')})
    })
  } catch {return store.prep.finish(job.token,null)}
}
