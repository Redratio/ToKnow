// Source order is the order in the saved course, before ranking for presentation.
export function coverage(course,sources,nodes,verified,ready) {
  if(!course.requirements?.length) return
  const byName=new Map(nodes.map(n=>[n.name,n]))
  const targets=new Set()
  const items=course.requirements.map(r=>{
    const located=verified && sources[r.source]?.usable
    const parts=r.nodes.map(name=>{
      const n=byName.get(name)
      if(located) targets.add(name)
      return {node:name,state:n.state,versions:n.evidence??[],due:!!n.due}
    })
    return {name:r.name,locator:r.locator,source:r.source,located:!!located,parts}
  })
  // Include dependencies even if the syllabus names only the advanced skill.
  const relevant=new Set(targets)
  for(const n of nodes.toReversed()) if(relevant.has(n.name))
    for(const k of n.requires) relevant.add(k)
  const unmapped=items.filter(r=>r.located && !r.parts.length).map(r=>r.name)
  return {items,unmapped,provisional:items.filter(r=>!r.located).map(r=>r.name),
    blocked:nodes.filter(n=>relevant.has(n.name)).flatMap(n=>{
      const requires=n.requires.filter(k=>!ready.has(k))
      return requires.length?[{node:n.name,requires}]:[]
    }),
    relevant:[...relevant],untested:nodes.filter(n=>targets.has(n.name) && n.state==='unknown').map(n=>n.name)}
}

const reasons={
  unknown:'尚无可核验作答，先定位起点。',
  guided:'上次还缺独立证据，先撤掉提示再判断。',
  checkStep:'先核对具体步骤，避免把失误当成概念缺陷。',
  checkBoundary:'曾忽略适用条件，先找出结论失效的边界。',
  rebuild:'上次出现错误或看过解析，换例子重建推理。',
  checkReason:'只凭结果还不能确认理由。',
  checkTransfer:'已有原理解释，还缺换情境独立应用。',
  demonstrated:'到期后需要脱稿复现。',
  retained:'复核较长间隔后的保持情况。'
}
export function priorities(choices,report) {
  const relevant=new Set(report?.relevant)
  const rank=n=>n.due?0:['rebuild','checkBoundary','checkStep'].includes(n.state)?1:
    relevant.has(n.name)?n.state==='unknown'?3:2:4
  return choices.toSorted((a,b)=>rank(a)-rank(b) ||
    (a.due?a.reviewAt.localeCompare(b.reviewAt):0) ||
    Number(relevant.has(b.name))-Number(relevant.has(a.name)))
    .slice(0,3).map(n=>({node:n.name,reason:reasons[n.state],due:!!n.due}))
}

export function preparationPlan(focus,report,recent,action) {
  const requirements=report?.items.filter(r=>r.located && r.parts.some(p=>p.node===focus.name))
    .map(({name,locator,source})=>({name,locator,source})).slice(0,3)
  const mistake=recent?.part.error
  const explain=mistake==='boundary'?'对照一个成立和一个失效的条件，只改一个前提。':
    mistake==='slip'?'保留已成立部分，请本人先验算最早可疑的一步。':
    mistake==='concept'?'沿用本人的推理，用反例指出第一处矛盾，再解释原因。':
    recent?.help==='hint' || recent?.help==='solution'?'先撤掉已有帮助，卡住时只解释缺失的一步。':
    '根据本人的解释决定是否需要示范，不预先透露答案。'
  return {why:reasons[focus.state],requirements,explain,
    check:focus.review?.nextCheck??(action==='recall'?'独立回忆并应用，不重做熟题。':'检查理由和适用条件，答对后再换情境。'),
    ifStuck:'只给一层帮助，记录具体帮在哪一步，再用新任务复核。'}
}
