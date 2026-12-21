// A process-local rolling budget for optional classification. No polling,
// timers, transcripts, account identifiers or persisted rate-limit snapshots.
const minute=60_000
const windowMs=15*minute
export function semanticBudget(now=()=>performance.now()) {
  const attempts=[]
  const windows=new Map()
  let busy=false,failures=0,pauseUntil=0,slowUntil=0,blocked=false
  function update(snapshot) {
    if(!snapshot || snapshot.limitId!=='codex') return
    // Updates may omit fields. Missing data never clears a spending block.
    if(snapshot.spendControlReached===true || snapshot.rateLimitReachedType) blocked=true
    else if(snapshot.spendControlReached===false && snapshot.rateLimitReachedType===null &&
        [snapshot.primary,snapshot.secondary].every(w=>Number.isFinite(w?.usedPercent) &&
          w.usedPercent>=0 && w.usedPercent<100)) blocked=false
    for(const key of ['primary','secondary']) {
      const used=snapshot[key]?.usedPercent
      if(Number.isFinite(used) && used>=0 && used<=100) windows.set(key,{used,at:now()})
    }
  }
  function begin(hasTargets) {
    const time=now()
    while(attempts.length && attempts[0]<=time-windowMs) attempts.shift()
    const samples=[...windows.values()]
    const used=Math.max(0,...samples.map(x=>x.used))
    const fresh=samples.length===2 && samples.every(x=>time-x.at<5*minute)
    const limit=blocked || used>=98?0:used>=90?1:fresh && used<80?5:3
    if(!limit) return {reason:'quota'}
    if(busy) return {reason:'busy'}
    if(time<pauseUntil || (!hasTargets && time<slowUntil)) return {reason:'cooldown'}
    if(attempts.length>=limit) return {reason:'limit'}
    if(!hasTargets && attempts.length===limit-1) return {reason:'reserved'}
    attempts.push(time)
    busy=true
    const attempt=attempts.length
    return {finish(success) {
      busy=false
      const end=now(),elapsedMs=Math.round(end-time)
      if(elapsedMs>=15000) slowUntil=end+minute
      if(success) failures=0
      else if(++failures>=2) {
        pauseUntil=end+2*minute
        failures=0
      }
      return {attempt,limit,elapsedMs}
    }}
  }
  return {begin,update}
}
