// One item per quiet interval. No transaction or write lock held by OCR.
export function idleIndex(visual,busy,delay=12000,processImage=async bytes=>(await import('./pixels.mjs')).analyze(bytes)){
  let timer,running,closed=false,lastTouch=0
  function touch(){
    clearTimeout(timer)
    lastTouch=Date.now()
    if(!closed&&!running&&visual.pending())timer=setTimeout(run,delay).unref()
  }
  async function run(){
    if(busy())return touch()
    running=visual.prepare(processImage)
    try{await running}catch{return}finally{running=null}
    const wait=Math.max(Math.min(delay,2000),lastTouch+delay-Date.now())
    if(!closed&&visual.pending())timer=setTimeout(run,wait).unref()
  }
  touch()
  return {touch,async close(){closed=true;clearTimeout(timer);await running?.catch(()=>{})}}
}
