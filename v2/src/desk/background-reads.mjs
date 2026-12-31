import {Worker} from 'node:worker_threads'

// Keep a single lazy reader. Coalesce identical shelf requests but never
// share a conversation snapshot, or keep a read transaction across awaits.
export function backgroundReads(file,stamp){
  let worker,idle,active,closed=false
  const queue=[],pending=new Map()
  const stops=new Set()
  function stop(w){
    if(worker!==w)return
    worker=undefined
    const exit=w.terminate()
    stops.add(exit)
    exit.finally(()=>stops.delete(exit))
  }
  function finish(message){
    const job=active
    active=undefined
    clearTimeout(job.timeout)
    try{
      if(closed||message.failed)throw Error('READ_UNAVAILABLE')
      if(job.stamp!==stamp()){
        // A commit on either connection may revoke access or supersede the
        // result. Never deliver the old payload, even on a retry limit.
        if(++job.attempt<3){queue.push(job);return}
        job.resolve({status:'changed'})
      }else job.resolve(message.result)
    }catch(error){job.reject(error)}
    finally{pump()}
  }
  function pump(){
    if(active||closed)return
    clearTimeout(idle)
    if(!queue.length){
      if(worker)idle=setTimeout(()=>stop(worker),15000).unref()
      return
    }
    active=queue.shift()
    try{
      if(!worker){
        const w=new Worker(new URL('./read-worker.mjs',import.meta.url),{workerData:file,execArgv:[]})
        worker=w
        const fail=()=>{
          if(worker!==w)return
          stop(w)
          if(active)finish({failed:true})
        }
        w.once('error',fail)
        w.once('exit',fail)
        w.on('message',m=>{if(w===worker&&active)finish(m)})
      }
      const w=worker
      active.stamp=stamp()
      active.timeout=setTimeout(()=>{stop(w);finish({failed:true})},30000)
      w.postMessage({action:active.action,q:active.q,now:Date.now()})
    }catch{finish({failed:true})}
  }
  function run(action,q){
    if(closed)return Promise.reject(Error('READ_UNAVAILABLE'))
    const key=action==='projectShelf'&&JSON.stringify(q)
    if(key&&pending.has(key))return pending.get(key)
    if(queue.length>=32)return Promise.resolve({status:'busy'})
    const result=new Promise((resolve,reject)=>{
      const job={action,q,attempt:0,resolve,reject}
      if(action==='projectShelf')queue.push(job)
      else queue.unshift(job)
      pump()
    })
    if(!key)return result
    const joined=result.finally(()=>pending.delete(key))
    pending.set(key,joined)
    return joined
  }
  async function close(){
    closed=true
    clearTimeout(idle)
    for(const job of queue.splice(0))job.resolve({status:'closed'})
    if(worker)stop(worker)
    if(active){
      clearTimeout(active.timeout)
      active.resolve({status:'closed'})
      active=undefined
    }
    await Promise.all(stops)
  }
  return {run,close}
}
