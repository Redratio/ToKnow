import { Worker } from 'node:worker_threads'
import { workspaceDirectory } from '../db/database.mjs'

const failure=code=>Object.assign(new Error(code),{code})

// A bounded FIFO keeps pending requests cancellable. Only one query is inside SQLite.
export async function openReader(root,workspace,{capacity=16}={}) {
  workspaceDirectory(root,workspace)
  if(!Number.isInteger(capacity) || capacity<1 || capacity>128) throw failure('INVALID_CAPACITY')
  const worker=new Worker(new URL('./reader-worker.mjs',import.meta.url),{workerData:{root,workspace}})
  const ready=Promise.withResolvers(),exited=Promise.withResolvers()
  const queue=[]
  let active,closed=false
  function settle(job,code,result) {
    if(!job || job.finished) return
    job.finished=true
    job.signal?.removeEventListener('abort',job.abort)
    if(code) job.reject(failure(code))
    else job.resolve(result)
  }
  function stop(code) {
    closed=true
    ready.reject(failure(code))
    settle(active,code)
    for(const item of queue.splice(0)) settle(item,code)
  }
  function pump() {
    if(closed || active || !queue.length) return
    active=queue.shift()
    worker.postMessage({operation:active.operation,input:active.input})
  }
  worker.on('message',message=>{
    if(message.ready) return ready.resolve()
    settle(active,message.code,message.result)
    active=undefined
    pump()
  })
  worker.once('messageerror',()=>{
    stop('READER_FAILED')
    void worker.terminate()
  })
  worker.once('error',()=>stop('READER_FAILED'))
  worker.once('exit',()=>{
    stop('READER_CLOSED')
    exited.resolve()
  })
  await ready.promise

  function method(operation) {
    return async(input,{signal}={})=>{
      if(closed) throw failure('READER_CLOSED')
      if(signal?.aborted) throw failure('ABORTED')
      if(queue.length+Number(!!active)>=capacity) throw failure('READER_BUSY')
      let copy
      try {copy=structuredClone(input)} catch {throw failure('INVALID_QUERY')}
      const job={operation,input:copy,signal,...Promise.withResolvers()}
      job.abort=()=>{
        const index=queue.indexOf(job)
        if(index>=0) queue.splice(index,1)
        settle(job,'ABORTED')
      }
      signal?.addEventListener('abort',job.abort,{once:true})
      queue.push(job)
      pump()
      return job.promise
    }
  }
  const browse=method('browse')
  // Resume past empty candidate windows without an unbounded scan.
  function collect(read,defaultLimit) {
    return async(input,{signal,pages=8}={})=>{
      if(!Number.isInteger(pages) || pages<1 || pages>64) throw failure('INVALID_BUDGET')
      const q={...input}
      const items=[]
      const limit=q.limit??defaultLimit
      for(let page=1;page<=pages;page++) {
        const result=await read(q,{signal})
        items.push(...result.items)
        if(!result.partial || page===pages || items.length===limit)
          return {items,cursor:result.cursor,partial:result.partial,pages:page}
        q.cursor=result.cursor
        q.limit=limit-items.length
      }
    }
  }
  function close() {
    if(!closed) {
      stop('READER_CLOSED')
      worker.postMessage({operation:'close'})
    }
    return exited.promise
  }
  return Object.freeze({
    recent:method('recent'),search:method('search'),browse,find:collect(browse,20),
    passages:collect(method('passages'),10),quote:method('quote'),recall:method('recall'),
    resolveAlias:method('resolveAlias'),neighbors:method('neighbors'),
    provenance:method('provenance'),document:method('document'),history:method('history'),close
  })
}
