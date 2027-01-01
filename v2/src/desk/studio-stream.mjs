import {z} from 'zod'
import {projectRequest} from './project-protocol.mjs'

const id=z.string().uuid()
const envelope=z.object({id,action:z.enum(['ask','projectAsk','resume','stop','decision']),
  data:z.record(z.string(),z.unknown()).optional(),project:id.optional()}).strict()

// One producer per turn, one replaceable viewer. Disconnecting never resubmits the prompt.
export function studioStreams(service){
  const jobs=new Map()
  function remove(job){
    clearTimeout(job.timer);clearTimeout(job.flush);jobs.delete(job.id)
    job.controller.abort()
    job.viewer?.end()
  }
  function finish(job,result){
    clearTimeout(job.flush)
    if(!jobs.has(job.id))return
    job.result=result
    job.viewer?.end(JSON.stringify({result})+'\n')
    job.viewer=null
    job.partial=''
    if(!result.text||result.privateMode||result.once||!job.valid()||!['saved','duplicate'].includes(result.archive))return remove(job)
    job.timer=setTimeout(()=>remove(job),120000)
    job.timer.unref()
  }
  async function execute(job,action,data){
    const io={signal:job.controller.signal,emit:event=>{
      if(job.controller.signal.aborted)return
      if(event.reset){job.partial='';job.offset=0;job.reset=true}
      if(job.partial.length>=128000)return
      job.partial+=(event.delta??'').slice(0,128000-job.partial.length)
      if(job.flush||!job.viewer)return
      job.flush=setTimeout(()=>{
        job.flush=undefined
        if(!job.valid()||job.controller.signal.aborted||!job.viewer||job.viewer.writableNeedDrain)return
        job.viewer.write(JSON.stringify({reset:job.reset,delta:job.partial.slice(job.offset)})+'\n')
        job.offset=job.partial.length
        job.reset=false
      },40)
    }}
    try{
      let r=action==='ask'?await service.handle('ask',{...data,requestId:job.id},io):
        (await projectRequest(service,{id:job.id,project:job.project,action,data},io)).result
      while(r.approval){
        const {id,message}=r.approval
        job.approval={id,message}
        const yes=await new Promise(resolve=>{
          const timer=setTimeout(()=>resolve(false),110000)
          job.decide=value=>{clearTimeout(timer);resolve(value)}
          if(io.signal.aborted)job.decide(false)
          else job.viewer?.write(JSON.stringify({approval:job.approval})+'\n')
        })
        job.decide=job.approval=undefined
        r=await service.handle('answer',{id,yes})
      }
      if(io.signal.aborted&&!r.text)r={error:'已停止。输入已保留，已确认的操作请先核对。'}
      finish(job,r)
    }catch{finish(job,{error:'本次请求未完成，请核对输入和权限。'})}
  }
  function handle(input,res){
    const {id,action,data,project}=envelope.parse(input)
    const send=value=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(value)+'\n')}
    let job=jobs.get(id)
    if(action==='ask'||action==='projectAsk'){
      if(job||!data||(action==='projectAsk')!==!!project)return send({result:{error:'请求编号或范围无效。'}})
      if(jobs.size>=12){
        const old=[...jobs.values()].find(j=>j.result)
        if(old)remove(old)
        else return send({result:{error:'请稍后再发送。'}})
      }
      job={id,project,partial:'',controller:new AbortController(),valid:service.streamGuard()}
      jobs.set(id,job)
    }else if(!job||job.project!==project||!job.valid()){
      return send({result:{error:'连接已结束，请核对已有记录。未自动重发。'}})
    }
    if(action==='stop'){
      if(!job.result){job.controller.abort();job.decide?.(false)}
      return send({ok:true})
    }
    if(action==='decision'){
      if(!job.decide||data?.id!==job.approval.id||typeof data.yes!=='boolean')return send({error:'确认已过期。'})
      job.decide(data.yes)
      return send({ok:true})
    }
    if(job.result)return send({result:job.result})
    job.viewer?.end()
    job.viewer=res
    job.offset=job.partial.length
    job.reset=false
    res.on('close',()=>{if(job.viewer===res)job.viewer=null})
    res.writeHead(200,{'Content-Type':'application/x-ndjson; charset=utf-8'})
    res.write(JSON.stringify({reset:true,delta:job.partial,approval:job.approval})+'\n')
    if(action!=='resume')void execute(job,action,data)
  }
  return {handle,close(){for(const job of jobs.values()){job.decide?.(false);remove(job)}}}
}
