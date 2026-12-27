import {displayDate} from './agenda.mjs'

// Quote user/model text so it cannot add prompts or terminal controls.
const quote=value=>JSON.stringify(value).replace(/[\u007f-\u009f\u2028-\u202e\u2066-\u2069]/gu,
  c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))
const plan=p=>p.route.map(quote).join(' → ')+'，每 '+p.intervalDays+' 天复习'
const basis={correction:'纠正',self_report:'自述',observed:'观察',inference:'推测'}
const help={none:'独立完成',hint:'用过提示',solution:'看过解析',unknown:'帮助程度未知'}

export function describeUpdate(q) {
  if(q.action==='profile_proposal') {
    const operation={report:'新增偏好',past:'标为过去状态',reject:'标为记错',narrow:'限定适用范围'}
    return [operation[q.operation],quote(q.scope),quote(q.facet),quote(q.layer),
      q.previous && '原记录 '+quote(q.previous),q.subject && '仅限 '+quote(q.subject),
      '本次原话 '+quote(q.text)].filter(Boolean).join(' · ')
  }
  if(q.action==='quiet_suggestions') return q.minutes?'普通建议暂停 '+q.minutes+' 分钟，约定提醒照常。':'恢复普通建议'
  if(q.action==='add_daily'||q.action==='edit_daily') {
    const show=item=>[quote(item.title),item.detail&&quote(item.detail),
      item.category==='task' && (item.done?'已完成':'待办')+' · '+(item.due?'截止 '+displayDate(item.due):'未定截止日期'),
      item.category==='task' && (!item.done && item.remindAt?'提醒 '+displayDate(item.remindAt)+(item.adaptive?'（确认有空才弹窗，否则只进通知中心）':''):'无提醒')].filter(Boolean).join('  ')
    if(q.previous) {
      const next={...q.previous,...q}
      if(q.previous.remindAt && q.previous.remindAt===q.previous.due && !('remindAt' in q)) next.remindAt=next.due
      return '原记录  '+show(q.previous)+'\n改为  '+show(next)
    }
    return '新增'+(q.category==='task'?'待办':'笔记')+'  '+show(q)
  }
  if(q.action==='decide_learning_plan') {
    const d=q.details
    return [quote(d.topic)+(d.decision==='accept'?' 采纳新方案':' 拒绝新方案'),
      '当前  '+plan(d.current),'拟议  '+plan(d.next)].join('\n')
  }
  const title=quote(q.topic)+'  '
  if(q.action==='revise_exercise') {
    const p=q.preview
    return [title+'采用修订题，变化的原依据标为不再适用',
      '原题  '+quote(p.questions[0].text),...p.parts.map(x=>quote(x.title)+' 原依据  版本 '+x.edition+' 第 '+x.section+' 段  '+quote(x.quote)),
      '新题  '+quote(q.exercise),...p.parts.map(x=>quote(x.title)+(x.affected?' 新依据':' 沿用')+'  版本 '+x.checked+' 第 '+x.sectionNew+' 段  '+quote(x.newQuote)),
      '原因  '+quote(q.reason),'保留原作答，不计为新练习'].join('\n')
  }
  if(q.action==='resolve_citations') {
    const p=q.preview
    const roles={exercise:'本题',nextExercise:'下一题',concept:'知识点'}
    return [title+quote(p.title)+' 版本 '+p.edition+' 第 '+p.section+' 段 → 版本 '+p.checked,
      '原文  '+quote(p.quote),...p.questions.map(x=>'进度 '+x.progress+' · '+roles[x.role]+'  '+quote(x.text)),
      ({valid:'仍适用',superseded:'已不适用',reopen:'重新核对'})[q.decision]+' · '+q.targets.length+' 处引用'].join('\n')
  }
  if(q.action==='plan_learning') return title+'提交路线\n'+plan(q)
  if(q.action==='date_learning') return title+'补记 '+quote(q.description)+'\n'+
    (q.basis==='estimated'?'估计范围  ':'发生时间  ')+q.happened+(q.ends?' 至 '+q.ends+'（不含）':'')
  if(q.inProgress) return [title+'保存未完成的练习，不评分，不改复习时间',
    '题目  '+quote(q.nextExercise),'停在这里  '+quote(q.attempt),
    q.assistance==='none'?'此前未用提示':help[q.assistance]].join('\n')
  const lines=[title+'保存进度（'+basis[q.basis]+'，'+help[q.assistance]+'）']
  if(q.continueWith!==undefined) lines.push(q.continueWith?'下次接着学  '+quote(q.continueWith):'下次按原路线学习')
  if(q.returnToDraft) lines.push('复习后回到原草稿 · 版本 '+q.returnToDraft)
  if(q.course) {
    lines.push('学习范围  '+quote(q.course.scope))
    for(const r of q.course.requirements??[]) lines.push('考纲  '+quote(r.name)+' · '+quote(r.locator)+
      ' · '+(r.nodes.map(quote).join('、')||'尚未纳入路线'))
    for(const s of q.course.sources) lines.push(quote(s.title)+' '+quote(s.url)+' '+quote(s.finding)+
      (s.locator?' · '+quote(s.locator):' · 缺少原文定位')+(s.opened?' · 已打开':' · 未打开')+
      (s.issue?' · 需复核':''))
    for(const n of q.course.nodes) lines.push(quote(n.name)+(n.requires.length?'  先学 '+n.requires.map(quote).join('、'):''))
  }
  for(const a of q.assessment?[q.assessment,...q.steps??[]]:[]) {
    lines.push('本次判断  '+quote(a.node)+' '+({correct:'正确',partial:'部分正确',incorrect:'错误',uncertain:'待核实'})[a.result]+
      (a.replaces?'，更正记录 '+a.replaces:''))
    if(a.component) lines.push((a.probe==='explore'?'新方法  ':'只检验局部步骤  ')+quote(a.component))
    if(a.probe) lines.push('核查  '+({routine:'常规作答',explain:'原理解释',transfer:'迁移应用',recall:'延迟回忆',
      explore:a.replaces?'未学过的新方法，撤回该次判定，按其余证据重新判断':'未学过的新方法，本次不改变已有判断'})[a.probe])
    if(a.support) lines.push('作答依据  '+quote(a.support))
    if(a.change) lines.push('变化条件  '+quote(a.change))
    if(a.error) lines.push('待核查错因  '+({slip:'步骤失误',concept:'概念理解',boundary:'适用条件'})[a.error])
    if(a.assistance) lines.push('本步帮助  '+help[a.assistance])
    if(a.assistedAt) lines.push('具体帮助  '+quote(a.assistedAt))
    if(a.difficulty) lines.push('备课可用错因  '+({polarity:'极性',direction:'方向',units:'单位',reference:'参考点',condition:'适用条件',balance:'守恒',sign:'符号',knownUnknown:'已知与未知'})[a.difficulty])
    if(a.explanation) lines.push('为这次作答准备的讲解  '+quote(a.explanation))
    if(a.blockedBy) lines.push('受前一步影响  '+quote(a.blockedBy))
    if(a.combines) lines.push('联合应用  '+a.combines.map(quote).join('、'))
  }
  if(q.exercise) lines.push('本次练习  '+quote(q.exercise))
  lines.push(quote(q.attempt),q.nextExercise?'下一题  '+quote(q.nextExercise):'只保存这次判断，下次再安排练习。')
  for(const ref of q.citations??[]) lines.push(({exercise:'本题',nextExercise:'下一题',concept:'知识点'})[ref.role]+
    ' · '+({original:'教材原题',adapted:'改编',reference:'参考'})[ref.kind]+
    ' · 版本 '+ref.version+' 第 '+ref.section+' 段  '+quote(ref.quote))
  return lines.join('\n')
}
