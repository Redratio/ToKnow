import {operation} from './modules/approval.mjs'

const localTime=new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
export function reviewSummary(current,plan) {
  const focus=plan.nodes?.find(n=>n.name===plan.reviewNode)
  if(!focus) return '还没有可安排复习的作答依据。'
  const label=focus.review.kind==='recall'?'复习':focus.review.kind==='transfer'?'换题验证':'复练'
  const lines=[(focus.due?'现在可以'+label:'下次建议'+label+' · '+localTime.format(new Date(focus.reviewAt)))+' · '+focus.name]
  const review=focus.review
  if(review.instruction) {
    lines.push(review.recovering?'上次复习需要回补，先用较短间隔再核对。':
      review.streak?'已连续独立完成 '+review.streak+' 次到期回忆，这次间隔 '+review.days+' 天。':
      '已经独立换条件应用，隔天再试一次。')
    lines.push(review.instruction)
  } else lines.push(review.nextCheck??plan.queue?.find(x=>x.node===focus.name)?.reason??'先核对上一次的推理。')
  const pending=current.schedule?.pending
  if(pending) lines.push(pending.stale?'旧调整已过期，以上是按作答推算的建议。':
    '计划调整还在等你确认，以上是按作答推算的建议。')
  return lines.join('\n')
}

// The saved route can be a small trial. Never convert it into an exam coverage percentage.
export function studySummary(current,plan) {
  const lines=[current.topic]
  if(plan.continuation) lines.push('接着学「'+plan.continuation.node+'」。想按原顺序学，可以说“回到原路线”。')
  if(current.inProgress) lines.push('有一道题没做完，想从断点继续可以说“接着上次那题”。')
  const nodes=plan.nodes??[]
  const groups=[
    ['隔天还能独立应用',['retained']],
    ['已独立迁移，待隔天复核',['demonstrated']],
    ['能讲清原理，待换条件验证',['checkTransfer']],
    ['需要再核对',['rebuild','checkBoundary','checkStep','guided','checkReason'],true]
  ]
  for(const [label,states,skipNext] of groups) {
    const matches=nodes.filter(n=>states.includes(n.state) && (!skipNext || n.name!==plan.next))
    if(matches.length) lines.push(label+' · '+matches.slice(0,2).map(n=>n.name).join('、')+
      (matches.length>2?'等 '+matches.length+' 项':''))
  }
  const next=nodes.find(n=>n.name===plan.next)
  if(plan.coverage?.unmapped.length) lines.push('考纲中尚未纳入路线 · '+plan.coverage.unmapped.slice(0,2).join('、'))
  if(plan.coverage?.untested.length) lines.push('已纳入但尚未验证 · '+plan.coverage.untested.slice(0,2).join('、'))
  if(plan.coverage?.provisional.length) lines.push('有 '+plan.coverage.provisional.length+' 条范围依据待核对。')
  if(next) {
    if(next.unfamiliar) lines.push('上次遇到还没学过的「'+next.unfamiliar.name+'」，先在已学范围内验证。')
    if(next.component?.independent) lines.push('已独立完成局部步骤 · '+next.component.name)
    const why=next.state==='guided' && next.lastHelp==='hint'?
      '上次用过提示。'+(next.review?.nextCheck??'这次先独立试。'):
      next.review?.nextCheck??plan.queue?.find(x=>x.node===next.name)?.reason??
        (next.waitingFor?.length?'在同一道题里核对「'+next.waitingFor[0]+'」。':undefined)
    lines.push((next.due?'到期复习':'下一步')+' · '+next.name+(why?'。'+why:''))
  }
  if(!nodes.length && !current.inProgress) lines.push('有练习记录，尚无分知识点的判断。')
  if(plan.research?.missing?.length) lines.push(plan.research.missing.map(doc=>doc==='notice'?'公告':'考纲').join('和')+
    '待核实，当前路线不能用来估算整场考试的覆盖率。')
  return lines.join('\n')
}

// The caller must resolve a single saved node. Do not infer prerequisites from a title.
export function readinessSummary(plan,name) {
  const nodes=plan.nodes??[]
  const target=nodes.find(n=>n.name===name)
  if(!target) return
  const ancestors=new Set(target.requires)
  for(const n of nodes.toReversed()) if(ancestors.has(n.name))
    for(const k of n.requires) ancestors.add(k)
  const prior=nodes.filter(n=>ancestors.has(n.name))
  const waiting=prior.filter(n=>n.canStart && !['demonstrated','retained'].includes(n.state))
  if(waiting.length) {
    const n=waiting[0]
    const reason=n.review?.nextCheck??({
      unknown:'先做一道小题确认起点。',
      checkStep:'先自查上次出错的步骤，不必整节重学。',
      checkBoundary:'先判断原方法在什么条件下失效。',
      rebuild:'先重新讲清关键关系，再独立应用。',
      checkReason:'需要独立解释理由，只有结果还不够。',
      checkTransfer:'已能独立解释，还要换个情境独立应用一次。',
    })[n.state]??'还需要独立作答。'
    return '可以边学「'+target.name+'」边核对「'+n.name+'」。'+reason+
      (waiting.length>1?'另有 '+(waiting.length-1)+' 项先修待核对。':'')
  }
  if(!target.canStart) return
  const due=prior.find(n=>n.due)
  if(due) return '可以开始「'+target.name+'」。先修「'+due.name+'」到了复核时间，建议先用一道新题确认。'
  const provisional=prior.filter(n=>n.state==='demonstrated').sort((a,b)=>a.reviewAt.localeCompare(b.reviewAt))[0]
  const result='可以开始「'+target.name+'」。'
  if(provisional) return result+'「'+provisional.name+'」已独立解释并完成变式，'+
    localTime.format(new Date(provisional.reviewAt))+' 再复核能否保持。'
  return result+(prior.length?'已完成先修知识的隔天复核。':'课程里没有列出先修要求。')
}

// Only explicit, verbatim requests belong here. Leave interpretation to the conversation.
function lastAssessment(entry) {
  if(!entry) return '最近十条进度中没有可查看的作答判断。'
  const lines=['最近可查看的作答判断 · 第 '+entry.version+' 条']
  for(const step of [entry.assessment,...entry.steps??[]]) {
    if(step.blockedBy) {
      lines.push(step.node+' · 受「'+step.blockedBy+'」影响，本次不另判对错。')
      continue
    }
    const result=step.probe==='explore'?'尚未学过，本次不计对错':
      ({correct:'正确',partial:'部分正确',incorrect:'错误',uncertain:'待核实'})[step.result]
    const help=({none:'无提示',hint:'用过提示',solution:'看过解析',unknown:'帮助情况未知'})[step.assistance??entry.assistance]
    lines.push(step.node+(step.component?'（'+step.component+'）':'')+' · '+result+'，'+help+
      (step.replaces?'，更正第 '+step.replaces+' 条':''))
    if(step.support) lines.push('依据 · “'+step.support+'”')
  }
  return lines.join('\n')
}

export async function practiceShortcut(store,text,topic,confirm,active,prepared) {
  const input=text.trim()
  const save=/^保存草稿[：:]\s*([\s\S]+)$/u.exec(input)
  const audit=/^(?:上次怎么判的|上次怎么判断的|核对上次作答|查看上次判断)[?？。]?$/u.test(input)
  const review=/^(?:我该复习什么|今天复习什么|下次什么时候复习|为什么现在复习)[?？。]?$/u.test(input)
  const gate=/^(?:我)?(?:现在)?(?:能不能|能|可以)(?:开始|接着)?(?:学习|学)([^，。！？?,!]{1,80}?)了?吗[?？。]?$/u.exec(input)
  const overview=/^(?:(?:我)?(?:复习|学)到哪(?:里|儿)?了|我还有哪些盲区|还有哪些没练过)[?？。]?$/u.test(input)
  if(!audit && !save && !overview && !review && !gate && !/^(?:只看题目|只看题面|接着上次那题|继续上次那题)[。！!]?$/u.test(input)) return
  if(save && !topic) return {text:'请先打开要接着做的题目。'}
  const api=store.conversation()
  const current=api.resume(topic?{topic}:{})
  if(!current.version) return gate?undefined:{text:'没有可接续的题目。'}
  if(audit) {
    const recent=api.review({topic:current.topic,limit:10}).entries?.find(r=>r.assessment)
    return {topic:current.topic,text:lastAssessment(recent)}
  }
  if(overview || review || gate) {
    const plan=api.guide({topic:current.topic,exam:/国家电网|国网/.test(current.topic)})
    if(plan.status==='skipped') return {text:'没有可接续的题目。'}
    if(gate) {
      const name=gate[1].trim()
      const exact=plan.nodes?.find(n=>n.name===name)
      const matches=exact?[exact]:plan.nodes?.filter(n=>name.length>=2 && n.name.includes(name))
      if(matches?.length!==1) return
      const text=readinessSummary(plan,matches[0].name)
      if(text) return {topic:current.topic,text}
      return
    }
    const ready=store.prep.read(current.topic).status==='ready'
    if(review) return {topic:current.topic,text:reviewSummary(current,plan)+
      (ready && plan.reviewNode===plan.next?'\n已备好，说“做备好的题”开始。':'')}
    return {topic:current.topic,text:studySummary(current,plan)+(ready?'\n已准备一道练习，说“做备好的题”就能开始。':'')}
  }
  if(!current.nextExercise && !prepared) return {topic:current.topic,text:save?
    '当前没有题面，未保存草稿。':'上次只保存了作答，还没出下一题。可以说“继续学习”。'}
  const refs=current.sources?.filter(s=>s.role==='nextExercise')??[]
  const changed=refs.some(s=>s.needsCheck || s.review?.decision==='superseded' || s.replacement)
  const lines=[current.topic,current.nextExercise]
  if(changed) lines.push('教材依据有变化，请先核对题目版本。')
  else if(save) {
    const attempt=save[1].trim()
    if(!attempt || attempt.length>2000) return {text:'草稿需在 1 到 2000 个字符之间，未保存。'}
    const item=prepared && store.prep.read(current.topic,'question',prepared)
    if(prepared && (prepared.topic!==current.topic || item.status!=='ready')) return {text:'预备题已失效，未保存草稿。'}
    const q={topic:current.topic,expectedVersion:current.version,inProgress:true,attempt,
      assistance:item?.assistance??(current.inProgress?current.assistance:'unknown'),basis:'observed',nextExercise:item?.text??current.nextExercise}
    const epoch=store.access.epoch()
    if(!confirm || await confirm(q)!==true) return {text:'未保存草稿。'}
    if(!active() || epoch!==store.access.epoch()) return {text:'权限或会话已改变，未保存草稿。'}
    const result=api.save(operation(q))
    if(result.status!=='saved') return {text:'题目或权限可能已变化，未保存。请重新查看题目。'}
    return {topic:q.topic,text:'草稿已保存。下次说“接着上次那题”就能继续。'}
  } else if(current.inProgress && !input.startsWith('只看')) lines.push('上次写到这里（未批改）',current.attempt)
  return {topic:current.topic,text:lines.join('\n')}
}
