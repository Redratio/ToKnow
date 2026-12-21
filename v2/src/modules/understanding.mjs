// A reasoning sample can come from ordinary dialogue. Transfer additionally
// needs a new task and an explicit description of what changed.
const day=86400000
export const task=s=>s.normalize('NFKC').toLowerCase().replace(/\d+(?:\.\d+)?/g,'#')
  .replace(/[\s。？！.,，、：:；;!?*_]/gu,'')

export function understanding(rows,now) {
  const excluded=new Set(),events=[]
  for(const r of rows) {
    const p=JSON.parse(r.payload),a=r.part??p.assessment
    if(p.basis==='inference' || a.blockedBy) continue
    if(a.replaces) excluded.add(a.replaces)
    if(excluded.has(r.version)) continue
    const help=a.assistance??p.assistance
    const independent=p.basis==='observed' && help==='none' && a.result==='correct' && r.combined!==false
    // SQLite and Date.now() can disagree slightly at the instant of insertion.
    events.push({version:r.version,at:Math.min(now,r.happened??Date.parse(r.created_at)),independent,
      task:task(p.exercise??''),help,...a})
  }
  events.sort((a,b)=>b.at-a.at || b.version-a.version)
  const last=events[0]
  if(!last) return {state:'unknown',missing:['explain','transfer']}
  const mistakes=events.filter(e=>e.error && e.error!=='slip')
  const lastMistake=mistakes[0]
  const priorError=lastMistake && {error:lastMistake.error,version:lastMistake.version,
    occurrences:mistakes.filter(e=>e.error===lastMistake.error).length}
  const proof=[],missing=[]
  let explanation,transfer,retention
  const seen=new Set()
  for(const e of events.toReversed()) {
    const novel=e.task && !seen.has(e.task)
    if(e.task) seen.add(e.task)
    if(e.error==='concept' || e.error==='boundary' || (e.result==='incorrect' && e.error!=='slip')) {
      explanation=transfer=retention=undefined
      continue
    }
    if(e.help==='solution' || e.help==='hint') {
      transfer=retention=undefined
      if(e.help==='solution') explanation=undefined
    }
    if(!e.independent || !e.support) continue
    if(e.probe==='explain' && !explanation) explanation=e
    if(e.probe==='transfer' && e.change && novel && explanation && !transfer)
      transfer=e
    if(e.probe==='recall' && novel && transfer && e.at-(retention??transfer).at>=day) retention=e
  }
  for(const [key,e] of Object.entries({explain:explanation,transfer,recall:retention})) {
    if(e) proof.push({probe:key,version:e.version,...(e.combines?{combines:e.combines}:{})})
    else missing.push(key)
  }
  let state
  if(last.error==='slip') state='checkStep'
  else if(last.error==='boundary') state='checkBoundary'
  else if(last.result==='incorrect'||last.help==='solution'||last.error==='concept') state='rebuild'
  else if(!last.independent) state='guided'
  else if(!explanation) state='checkReason'
  else if(!transfer) state='checkTransfer'
  else state=retention?'retained':'demonstrated'
  const anchor=state==='retained'?retention:state==='demonstrated'?transfer:last
  const due=anchor.at+day*(state==='retained'?4:1)
  return {state,proof,missing,lastHelp:last.help,...(priorError?{priorError}:{}),evidence:[...new Set([last.version,...proof.map(p=>p.version)])],
    reviewAt:new Date(due).toISOString(),due:now>=due}
}

const prompts={
  diagnose:'只问一个能看出起点的问题，等待回答。',
  explain:'请对方用自己的话解释关键一步为何成立，先不透露理由。',
  variation:'改变适用条件或表示方式，请对方先判断原方法是否可用，再解题。不能只换数字。',
  boundary:'只改变一个前提，请对方指出原推理从哪一步开始失效。',
  selfCheck:'先让对方检查疑似出错的那一步，保留已经成立的推理。',
  workedExample:'用不同例子示范关键一步，再把原问题留给对方独立完成。',
  fadeHints:'减少一层提示，让对方独立补出下一步。',
  recall:'不展示旧答案或提示，换情境请对方脱稿重建理由和解法。'
}
export function teaching(action,minutes) {
  if(!prompts[action]) return
  return {prompt:prompts[action],format:minutes<=10?'oneQuestion':'shortPractice',waitForAnswer:true}
}
