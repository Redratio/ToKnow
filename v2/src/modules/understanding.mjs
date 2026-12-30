// A reasoning sample can come from ordinary dialogue. Transfer additionally
// needs a new task and an explicit description of what changed.
const day=86400000
// A step is earned only at the scheduled delay. Early drills cannot move the anchor.
const intervals=[1,2,4,8,16,32,60]
const recallStyles=[
  ['reconstruct','不提示方法，换情境让本人重建关键关系并说明理由。'],
  ['contrast','只改一个适用前提，先判断原方法是否仍成立，再解释。'],
  ['select','混入一个看似可用的条件，让本人选择方法并排除干扰。'],
  ['reverse','交换已知量与目标，要求独立求解并用另一种方式自检。']
]
export const task=s=>s.normalize('NFKC').toLowerCase().replace(/\d+(?:\.\d+)?/g,'#')
  .replace(/[\s。？！.,，、：:；;!?*_]/gu,'')

export function understanding(rows,now) {
  const excluded=new Set(),events=[]
  for(const r of rows) {
    const p=r.part?r:JSON.parse(r.payload),a=r.part??p.assessment
    if(p.basis==='inference' || a.blockedBy) continue
    if(a.replaces) excluded.add(a.replaces)
    if(excluded.has(r.version)) continue
    const help=a.assistance??p.assistance??r.help
    const independent=p.basis==='observed' && help==='none' && a.result==='correct' && r.combined!==false
    // SQLite and Date.now() can disagree slightly at the instant of insertion.
    events.push({version:r.version,at:Math.min(now,r.happened??Date.parse(r.created_at)),independent,
      task:task(p.exercise??''),help,...a})
  }
  events.sort((a,b)=>b.at-a.at || b.version-a.version)
  // A new method outside what was taught is a coverage gap, not a failed recall.
  const last=events.find(e=>e.probe!=='explore')
  const latest=events[0]
  const gap=latest?.probe==='explore'?{unfamiliar:{name:latest.component,version:latest.version}}:{}
  if(!last) return {state:'unknown',missing:['explain','transfer'],...gap}
  // Consecutive observed attempts only. A withdrawn grade, an exploration
  // or a historical mistake must not turn into a permanent remedial track.
  let setbacks=0
  for(const e of events){
    if(e.probe==='explore')continue
    if(!['incorrect','partial'].includes(e.result)||e.error==='slip')break
    if(++setbacks===3)break
  }
  const mistakes=events.filter(e=>e.error && e.error!=='slip')
  const lastMistake=mistakes[0]
  const priorError=lastMistake && {error:lastMistake.error,version:lastMistake.version,
    occurrences:mistakes.filter(e=>e.error===lastMistake.error).length}
  const proof=[],missing=[]
  let explanation,transfer,retention,followUp,recheck,streak=0,recovering=false
  const interval=()=>intervals[Math.min(intervals.length-1,Math.max(0,streak-Number(recovering)))]
  const seen=new Set(),assisted=new Set()
  for(const e of events.toReversed()) {
    const novel=e.task && !seen.has(e.task)
    if(e.task) seen.add(e.task)
    if(e.task && ['hint','solution'].includes(e.help)) assisted.add(e.task)
    if(e.probe==='explore') continue
    // Repeated successes on isolated drills must not keep moving a pending
    // whole-task check into tomorrow. A new difficulty still merits follow-up.
    if(!followUp || !e.component || !e.independent) followUp=e
    if(!e.component && !e.independent && e.probe==='transfer' &&
        (e.result==='partial' || e.result==='incorrect' || ['hint','solution'].includes(e.help))) recheck=e.version
    if(e.error==='concept' || e.error==='boundary' || (e.result==='incorrect' && e.error!=='slip')) {
      recovering ||= !!transfer
      streak=0
      explanation=transfer=retention=undefined
      continue
    }
    if(e.help==='solution' || e.help==='hint') {
      recovering ||= !!transfer
      streak=0
      transfer=retention=undefined
      if(e.help==='solution') explanation=undefined
    }
    if(!e.independent || !e.support || e.component) continue
    if(e.probe==='explain' && !explanation && !assisted.has(e.task)) {
      explanation=e
      recheck=undefined
    }
    if(e.probe==='transfer' && e.change && novel && explanation && !transfer) {
      transfer=e
      recheck=undefined
    }
    if(e.probe==='recall' && novel && transfer && e.at-(retention??transfer).at>=interval()*day) {
      retention=e
      streak++
    }
  }
  for(const [key,e] of Object.entries({explain:explanation,transfer,recall:retention})) {
    if(e) proof.push({probe:key,version:e.version,...(e.combines?{combines:e.combines}:{})})
    else missing.push(key)
  }
  let state
  if(last.error==='slip') state='checkStep'
  else if(last.error==='boundary') state='checkBoundary'
  else if(last.result==='incorrect'||last.help==='solution'||last.error==='concept') state='rebuild'
  else if(last.result==='partial' && last.help==='none') state='checkStep'
  else if(!last.independent) state='guided'
  else if(!explanation) state='checkReason'
  else if(!transfer) state='checkTransfer'
  else state=retention?'retained':'demonstrated'
  const anchor=state==='retained'?retention:state==='demonstrated'?transfer:followUp
  const established=state==='retained'||state==='demonstrated'
  const days=established?interval():1
  const due=anchor.at+day*days
  // Use past mistakes as a hypothesis for the next check, never as a new failure.
  const [strategy,instruction]=recovering && streak===0 && priorError?.error==='boundary'?recallStyles[1]:
    recovering && streak===0 && priorError?.error==='concept'?
      ['counterexample','换情境，让本人先作预测，再解释能区分两种理解的现象。']:
      recallStyles[streak%recallStyles.length]
  const review={days,anchor:anchor.version,streak,recovering:recovering && streak<2,
    kind:established?'recall':state==='checkTransfer'?'transfer':'followUp',
    ...(state==='checkTransfer'?{nextCheck:'先换个情境独立应用，通过后再安排隔天复核。'}:{}),
    ...(last.component && last.independent && !established?
      {nextCheck:explanation?'这次只验证了局部步骤。把它放回一道完整变式，独立应用。':
        '这次只验证了局部步骤。回到完整任务，独立解释各步如何衔接。'}:{}),
    ...(state==='checkReason' && assisted.has(last.task)?
      {nextCheck:'这道题用过帮助。换一题独立解释理由，再判断能否迁移。'}:{}),
    ...(state==='guided' && missing.includes('transfer')?{nextCheck:missing.includes('explain')?
      '先不用提示独立说明理由，再换情境检验能否应用。':'先撤掉提示，换情境独立应用已说明的原理。'}:{}),
    ...(established?{strategy,instruction}:{})}
  const component=last.component && {name:last.component,version:last.version,result:last.result,
    independent:last.independent && !!last.support}
  return {state,proof,missing,...gap,...(setbacks>=2?{setbacks}:{}),lastHelp:last.help,...(component?{component}:{}),...(priorError?{priorError}:{}),evidence:[...new Set([last.version,...proof.map(p=>p.version)])],
    ...(explanation && !transfer && recheck?{recheck}:{}),
    difficulty:last.difficulty??(!transfer && recheck?events.find(e=>e.version===recheck)?.difficulty:undefined),
    review,reviewAt:new Date(due).toISOString(),due:now>=due}
}

export function teachingAction(state){
  return ['demonstrated','retained'].includes(state)?'recall':
    ({unknown:'diagnose',checkReason:'explain',checkStep:'selfCheck',checkBoundary:'boundary',guided:'fadeHints',rebuild:'workedExample',checkTransfer:'variation'})[state]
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
