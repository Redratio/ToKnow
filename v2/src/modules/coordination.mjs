// Only explicitly timed, visible tasks reserve time. Date-only items and
// reminders have no inferred duration. Keep a small handoff margin.
export function reserve(tasks,now,budget){
  const timed=tasks.map(t=>({...t,left:Math.floor((Date.parse(t.due)-now)/60000)}))
    .filter(t=>t.left>=0).sort((a,b)=>a.left-b.left)
  // Work backwards so a short first task cannot consume the last safe
  // starting window of a larger one immediately behind it.
  const starts=new Map()
  let slack=Infinity
  for(const t of timed.toReversed()){
    slack=Math.min(slack,t.left-3)-(t.estimate??0)
    if(t.estimate)starts.set(t.uid,slack)
  }
  const first=timed[0]
  return {first,starts,free:Math.max(0,Math.min(budget,slack)),conflict:slack<0,
    urgent:!!first&&(slack<10||first.left<=15)}
}

// Foreground ranking never mutates project priority. Background work is
// selected separately from the already authorised preparation queue.
export function preparationPriority(plan,priority,waitHours){
  const near=plan.schedule.left
  const exam=near>0&&near<=3?(4-near)*12:0
  return (plan.due?40:0)+exam+(priority?16:0)+
    (plan.schedule.mode==='isolate'?8:0)+Math.min(80,Math.floor(waitHours))
}

export function tradeoffs(ranked,window,state){
  const [first,...others]=ranked
  const result=[]
  if(window.conflict)result.push('按现有估时，截止前余量不足。先核对最小交付范围或调整时间。')
  else if(window.first&&window.free<window.budget)result.push('为定时事项预留时间，其他事情当前最多可用 '+window.free+' 分钟。')
  const different=r=>!r.projects.some(p=>first.projects.some(x=>x.uid===p.uid))
  const prep=others.find(r=>different(r)&&r.target.kind==='course')
  // A saved reading position is useful on acceptance, but should not hide a
  // concrete commitment in the short explanation of what can wait.
  const later=others.find(r=>different(r)&&r.target.kind==='task')??
    others.find(r=>different(r)&&r!==prep)
  if(later){
    const start=window.starts.get(later.uid)
    if(start!=null){
      const risk=start<first.minutes
      const why=risk?'按估时可能赶不及，先核对能否缩小范围或改期':'按估时建议在 '+start+' 分钟内开始，提前备齐所需材料'
      result.push((risk?'时间冲突 · ':'稍后开始 · ')+later.title+'，'+why+'。')
    }else{
      const why=later.estimate>window.free?'当前时间不够完整做完':
        window.urgent?'先保住更近的截止时间':window.low?'等精力恢复后再比较':'先完成眼前这一步再评估'
      result.push('暂缓 · '+later.title+'，'+why+'。')
    }
  }
  if(prep){
    const status=state(prep.uid)
    const info={ready:'练习已备好，回来可直接做',started:'已有练习，稍后接着做',running:'正在准备',waiting:'等待空闲和可用额度',quota:'额度保留，稍后再试'}[status]
    result.push((info?'提前准备 · ':'稍后复核 · ')+prep.projects[0].name+'，'+(info??'下次先看'+prep.target.lesson.node)+'。')
  }
  return result
}
