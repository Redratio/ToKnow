import {account,runPrep} from '../prep-worker.mjs'
import {investigate} from './research.mjs'
import {contentTurn} from '../content-model.mjs'
import {prepLimit} from '../modules/prep.mjs'

// The search provider sees only the canonical public subject. The exercise
// generator receives a skill and teaching action, never the search results.
export async function prepareProject(cache,{inspect=account,research=investigate,generate,closed=()=>false,busy=()=>false}={}){
  if(closed()||busy())return
  const job=cache.claim()
  if(!job)return
  const finish=(body,reason)=>closed()?'stale':cache.finish(job,body,reason)
  const spend=rate=>!closed()&&!busy()&&cache.spend(job,rate)
  if(!job.subject)return runPrep({
    claim:()=>job.packet,spend:(_,rate)=>spend(rate),finish:(_,body,reason)=>finish(body,reason)
  },job.token,inspect,generate)
  try{
    const {rate,available}=await inspect(()=>{})
    if(!prepLimit(rate))return finish(null,'quota')
    const {model}=contentTurn('考纲',available)
    if(!spend(rate))return finish(null,'quota')
    return finish(await research(job.subject,undefined,model))
  }catch{return finish(null)}
}

export function projectIdle(cache,busy,options={}){
  let timer,running=false,closed=false,last=0
  const quiet=options.quiet??45000
  function schedule(){
    clearTimeout(timer)
    if(closed||running)return
    const delay=cache.delay()
    if(delay==null)return
    timer=setTimeout(run,Math.max(quiet,delay)).unref()
  }
  function touch(){last++;schedule()}
  async function run(){
    if(closed)return
    if(busy())return schedule()
    const start=last
    running=true
    try{await prepareProject(cache,{...options,busy:()=>start!==last||busy(),closed:()=>closed})}
    catch{ /* The lease expires even if an external process is interrupted. */ }
    finally{running=false;schedule()}
  }
  schedule()
  return {touch,close(){closed=true;clearTimeout(timer)}}
}
