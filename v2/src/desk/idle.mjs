// One item per quiet interval. No transaction or write lock held by OCR.
export function idleIndex(visual,busy,delay=12000,processImage=async bytes=>(await import('./pixels.mjs')).analyze(bytes),ai){
  let timer,running,closed=false,lastTouch=0
  function schedule(wait){
    if(closed||running)return
    const next=ai&&visual.concepts.delay()
    if(visual.pending())timer=setTimeout(run,wait).unref()
    else if(next!=null)timer=setTimeout(run,Math.max(wait,next)).unref()
  }
  function touch(){
    clearTimeout(timer)
    lastTouch=Date.now()
    schedule(delay)
  }
  async function run(){
    if(busy())return touch()
    const started=lastTouch
    running=ai&&visual.concepts.delay()===0
      ?visual.concepts.prepare(ai.infer,ai.budget,Date.now,()=>closed||lastTouch!==started||busy())
      :visual.prepare(processImage)
    try{await running}catch{return}finally{running=null}
    const wait=Math.max(Math.min(delay,2000),lastTouch+delay-Date.now())
    schedule(wait)
  }
  touch()
  return {touch,async close(){closed=true;clearTimeout(timer);await running?.catch(()=>{})}}
}
