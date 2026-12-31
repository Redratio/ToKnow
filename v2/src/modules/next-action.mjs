import {activeProject,projectTasks} from './project-state.mjs'
import {z} from 'zod'
import {hash} from './chapters.mjs'
import {reserve,tradeoffs} from './coordination.mjs'
import {studyStep} from './project-plan.mjs'

export const nextInput=z.object({
  minutes:z.number().int().min(0).max(1440).optional(),
  energy:z.enum(['rest','low','normal','high']).optional(),
  skip:z.array(z.string().uuid()).max(8).default([]),
  fresh:z.boolean().default(false),
  overview:z.boolean().optional()
}).strict()
export const suggestion=nextInput.omit({fresh:true}).extend({
  ignoreHistory:z.literal(true).optional().describe('仅本人明确要求不参考档案或历史时传 true。换建议、提供时间或精力都省略。')
})
export const resumeInput=z.object({ticket:z.string().regex(/^[a-f0-9]{64}$/),constraints:nextInput,
  project:z.string().uuid().optional(),issued:z.number().int().nonnegative().safe()}).strict()
const dayOf=now=>new Date(now-new Date(now).getTimezoneOffset()*60000).toISOString().slice(0,10)
const plus=(now,days)=>{const d=new Date(now);d.setDate(d.getDate()+days);return dayOf(d)}
const effort=title=>{
  const m=/[（(【[]\s*(?:预计|约|需)?\s*(\d{1,3})\s*(分钟|小时|min)\s*[）)】\]]/i.exec(title)
  return m?Number(m[1])*(m[2]==='小时'?60:1):undefined
}
function windowNow(profile,q,now){
  const current=facet=>q.fresh?null:profile.recall({scope:'日程',facet,limit:4}).items?.find(r=>
    r.current&&r.layer==='当前'&&!r.verify&&r.expires>now)
  let {minutes,energy}=q
  if(minutes===undefined){
    const r=current('可用时间')
    if(r&&/没空|没时间/.test(r.statement))minutes=0
    else if(r&&/(现在|此刻|这会儿|目前)(只剩下?|只有|还有|有)\s*(半|\d{1,3})\s*(小时|分钟)/.test(r.statement))
      minutes=Math.max(0,Math.ceil((r.expires-now)/60000))
  }
  if(!energy){
    const s=current('精力')?.statement??''
    if(/不累|状态不错|精力充沛/.test(s))energy='high'
    else if(/累|疲惫|没什么精神|精力不足/.test(s))energy='low'
  }
  const low=energy==='low'
  const budget=low?Math.min(minutes??8,8):(minutes??(energy==='high'?45:25))
  const evidence=[]
  if(minutes!==undefined)evidence.push((q.minutes===undefined?'按近期自述剩余约 ':'本次可用 ')+minutes+' 分钟')
  if(energy)evidence.push((q.energy?'本次':'近期自述')+({rest:'想休息',low:'精力偏低',normal:'精力一般',high:'状态不错'})[energy])
  return {budget,low,energy,evidence}
}

// Collect only verified, actionable signals. No dialogue excerpts or inferred
// importance from usage frequency. Each call rechecks visibility and revisions.
export function nextActions({sql,view},policy,{daily,profile,directory,progress,bridge,study,ready,kits,feedback,external=false}){
  const channel=external?'external':'local'
  const readerFor=id=>external?directory.forAssistant(id):directory.local(id)
  const refOf=({uid,topic,version,section,offset})=>({uid,topic,version,section,offset})
  function choose(input,now=Date.now(),request){
    const q=nextInput.parse(input)
    return view(()=>{
      if(policy.guard.paused())return {status:'skipped'}
      const {budget:available,low,energy,evidence}=windowNow(profile,q,now)
      if(energy==='rest'||available<2)return {tasks:[],message:energy==='rest'?'先休息，不加新任务。':'现在先不安排任务。',evidence}
      const today=dayOf(now),tomorrow=plus(now,1),options=new Map(),ignored=new Set(q.skip)
      const visible=projects=>!external||projects.every(p=>policy.receiptAllowed(p.uid,'external'))
      const timed=sql(`SELECT o.uid FROM daily_entries d CROSS JOIN available o ON o.id=d.object_id
        WHERE d.category='task' AND d.current=1 AND d.done=0 AND length(d.due)>10
        AND julianday(d.due) BETWEEN julianday(?) AND julianday(?)
        ORDER BY julianday(d.due),d.object_id LIMIT 12`).all(new Date(now).toISOString(),new Date(now+Math.max(180,available)*60000).toISOString())
        .map(row=>daily.lookup(row.uid)).filter(t=>t&&visible(bridge.labels(t.uid)))
        .map(t=>({...t,estimate:effort(t.title)}))
      const window={...reserve(timed,now,available),budget:available,low}
      const budget=window.free
      const compact=p=>({uid:p.uid,name:p.name,workspace:p.workspace})
      const add=(uid,title,projects,base,why,minutes,step,target,meta={})=>{
        if(ignored.has(uid)||!visible(projects))return
        const focus=projects.some(p=>p.priority)
        const score=base+(focus?26:0)
        if((options.get(uid)?.score??-Infinity)>=score)return
        const reason=[why,focus?'你设为重点的项目':'',...evidence].filter(Boolean).join(' · ')
        options.set(uid,{uid,title,score,target,step,projects:projects.map(compact),minutes,...meta,
          description:reason+'。'+step})
      }
      const seen=new Set()
      function task(t){
        if(!t||t.category==='note'||t.done||seen.has(t.uid))return
        seen.add(t.uid)
        const projects=bridge.labels(t.uid)
        const day=t.due?.slice(0,10)
        const at=t.due?.includes('T')?Date.parse(t.due):null
        const imminent=at!==null&&at>=now&&at-now<=3600000
        const first=window.first?.uid===t.uid
        const urgent=first&&window.urgent
        const update=!q.fresh&&projects.length===1&&feedback.read(projects[0].uid,t,channel,now)
        if(update?.deferred&&!urgent&&!imminent)return
        const estimate=effort(t.title)
        const cap=first?Math.min(available,Math.max(1,window.first.left)):budget
        const fit=estimate&&estimate<=cap
        const urgency=urgent?210:first&&imminent&&(!estimate||fit)?145:imminent?98:day<today?86:day===today?80:day===tomorrow?56:day?29:21
        // A short gap can fit a whole review. Avoid repeatedly recommending
        // the opening minutes of a long task unless the deadline is close.
        const overload=estimate&&!fit&&!urgent?(low?35:!imminent&&cap<=10&&estimate>=cap*2?12:0):0
        const when=t.due?'截止 '+t.due.replace('T',' '):'尚未定日期'
        const span=Math.min(cap,estimate||10)
        const step=urgent&&window.conflict?'截止前余量不足，先确认能否按时完成，必要时缩小范围或协调延期。':
          update?.deferred?'今天原本暂缓，但已临近截止，请先核对时间。':
          update?.remaining?'上次还差'+update.remaining+'，先从这里继续。':
          fit?'留出 '+estimate+' 分钟处理这件事。':
          estimate?'预计需要 '+estimate+' 分钟，先用 '+Math.min(span,5)+' 分钟核对要交付的内容和缺少的材料。':
          '先用 '+span+' 分钟推进一步，不预设能做完。'
        add(t.uid,t.title,projects,urgency+(fit?20:estimate?-17:0)-overload,
          when,fit?estimate:estimate?Math.min(span,5):span,step,{kind:'task',version:t.version,...(update?{update}:{})},{estimate,urgent})
      }
      // A large overdue backlog must not crowd the next hour out of the pool.
      for(const t of timed)task(t)
      for(const t of daily.dueOptions(plus(now,7),24))task(t)
      // No background timer or task creation. Only evaluate a small set when asked.
      if(!q.fresh&&study){
        const courses=sql(`WITH candidates AS (
          SELECT project FROM (SELECT project FROM project_courses WHERE limits IS NOT NULL
            AND json_extract(limits,'$.exam')>? AND json_extract(limits,'$.exam')<=?
            ORDER BY json_extract(limits,'$.exam'),project LIMIT 8)
          UNION SELECT project FROM (SELECT project FROM project_courses ORDER BY project DESC LIMIT 8)
        ) SELECT p.uid,p.name,p.priority,p.revision,w.name AS workspace FROM candidates c
          CROSS JOIN project_nodes p ON p.id=c.project LEFT JOIN project_nodes w ON w.id=p.parent
          WHERE ${activeProject()}`).all(today,plus(now,3))
        for(const p of courses){
          const lesson=study.forProject(p.uid,now,false)
          if(!lesson?.node||!lesson.due&&lesson.schedule.phase!=='final')continue
          const minutes=budget<3?0:Math.min(budget,lesson.schedule.minutes,low?5:10)
          const reason=lesson.due?'项目课程已到复核时间':'距约定考试还有 '+lesson.schedule.left+' 天'
          add(p.uid,(lesson.due?'复习 · ':'考前练习 · ')+lesson.node,[p],lesson.due?68:61,reason,minutes,
            external&&lesson.prompt?lesson.prompt:studyStep(lesson.schedule.mode,minutes),{kind:'course',revision:p.revision,lesson})
        }
      }
      const candidates=sql(`WITH pool(id) AS (
          SELECT project FROM (SELECT project FROM project_log WHERE progress_subject IS NOT NULL ORDER BY id DESC LIMIT 16)
          UNION
          SELECT id FROM (SELECT p.id FROM project_nodes p LEFT JOIN project_nodes w ON w.id=p.parent
            WHERE p.priority=1 AND ${activeProject()} ORDER BY p.id DESC LIMIT 12)
          UNION SELECT project FROM (SELECT project FROM project_reading ORDER BY touched DESC LIMIT 24)
          UNION SELECT project FROM (SELECT project FROM project_items WHERE enabled=1 ORDER BY id DESC LIMIT 32)
          UNION SELECT project FROM (SELECT i.project FROM (SELECT topic FROM study_plans WHERE due<=? AND pending IS NULL ORDER BY due LIMIT 12) s
            CROSS JOIN project_items i ON i.object_id=s.topic AND i.enabled=1 LIMIT 12)
          LIMIT 80)
        SELECT p.id,p.uid,p.name,p.priority,w.name AS workspace FROM pool
        CROSS JOIN project_nodes p ON p.id=pool.id LEFT JOIN project_nodes w ON w.id=p.parent
        WHERE ${activeProject()}`).all(now)
      for(const p of candidates){
        let count=0
        for(const t of projectTasks(sql,policy,daily,p.id)){
          task(t)
          if(++count===16)break
        }
        if(q.fresh)continue
        const links=sql(`SELECT o.id,o.uid,o.origin,o.kind,o.version,i.version AS linked FROM project_items i
          CROSS JOIN available o ON o.id=i.object_id WHERE i.project=? AND i.enabled=1 AND o.kind='learning' ORDER BY i.id DESC LIMIT 16`).all(p.id)
        for(const link of links){
          if(!policy.guard.permitted(link.id,undefined,'reference'))continue
          if(link.version!==link.linked||
              !progress.accessible(link.origin,channel,undefined,link.version))continue
          const study=sql(`SELECT coalesce(json_extract(r.payload,'$.inProgress'),json_extract(r.payload,'$.returnToDraft')) AS draft,
            (s.due<=? AND s.pending IS NULL AND s.source_version=r.version) AS review
            FROM revisions r LEFT JOIN study_plans s ON s.topic=? WHERE r.topic=? AND r.version=?`)
            .get(now,link.id,link.origin,link.version)
          if(study?.draft||study?.review){
            const m=Math.min(budget,study.review?8:20)
            add(link.uid,study.review?'复习一个到期知识点':'接着做未完成的练习',[p],
              study.review?68:budget>=15?62:39,study.review?'复习已到期':'有未提交的解题进度',m,
              study.review?'用 '+m+' 分钟独立回忆，再核对一处不确定的地方。':
              '用 '+m+' 分钟'+(budget<15?'理清卡住的那一步。':'从已有思路继续推，先不看提示。'),
              {kind:study.review?'review':'draft',version:link.version})
          }
        }
        const handoff=feedback.checkpoint(p,channel,now)
        if(handoff&&!handoff.unverified&&!handoff.deferred){
          const m=Math.min(budget,low?5:12)
          add(p.uid,'继续 · '+handoff.subject,[p],42,'有未完成的部分',m,
            '上次进度 · '+handoff.remaining+'。先从这里继续。',{kind:'progress',handoff})
        }
        const last=sql('SELECT touched FROM project_reading WHERE project=? ORDER BY touched DESC LIMIT 1').get(p.id)
        if(!last||!p.priority&&now-last.touched>14*86400000)continue
        const r=directory.open({uid:p.uid}).resume
        if(!r||!r.current)continue
        if(external&&!readerFor(p.uid).read(refOf(r)).quote)continue
        const m=Math.min(budget,low?5:12)
        add(p.uid,'从第 '+r.section+' 节接着读',[p],low||budget<10?55:32,
          '有已保存的阅读位置',m,'用 '+m+' 分钟回看这一段，标出一个疑问。',
          {kind:'reading',uid:r.uid,version:r.version,revision:r.revision,link:r.linkRevision,topic:r.topic})
      }
      for(const row of sql(`SELECT o.uid FROM daily_entries d CROSS JOIN available o ON o.id=d.object_id
        WHERE d.category='task' AND d.current=1 AND d.done=0 AND d.due IS NULL ORDER BY d.object_id DESC LIMIT 8`).all())
        task(daily.lookup(row.uid))
      const ranked=[...options.values()].sort((a,b)=>b.score-a.score)
      const actionable=ranked.filter(r=>r.urgent||r.minutes>=2)
      if(!actionable.length)return {tasks:[],evidence,message:budget<2?'临近截止，先不给你加别的事。':ignored.size?'没有其他合适的候选。':'暂时没有明确要推进的事，可以留白。'}
      const chosen=actionable[0]
      const {score,target,step,estimate,urgent,...pick}=chosen
      const coordination=!request&&!q.fresh&&(!external||q.overview)?
        tradeoffs([chosen,...ranked.filter(r=>r!==chosen)],window,uid=>ready.summary(uid,now).state):[]
      const issued=external?(request?.issued??now):undefined
      const ticket=hash(JSON.stringify([channel,issued,policy.guard.epoch(),q,pick.uid,pick.projects,target,pick.minutes,step]))
      if(request){
        if(ticket!==request.ticket)return {status:'changed'}
        const project=pick.projects.find(p=>p.uid===request.project)
        if(pick.projects.length&&!project||!pick.projects.length&&request.project)return {status:'changed'}
        return restore({...pick,step,fresh:q.fresh},target,project,now)
      }
      return {tasks:[pick],ticket,...(coordination.length?{coordination}:{}),...(external?{issued,constraints:q}:{}),more:actionable.length>1&&ignored.size<8}
    })
  }
  function restore(pick,target,project,now){
    const changed={status:'changed'}
    const result={status:'ready',project,title:pick.title,step:pick.step,kind:target.kind}
    if(target.kind==='task'){
      const item=daily.lookup(pick.uid)
      if(!item||item.done||item.version!==target.version)return changed
      if(!external)result.task=item
      if(!project)return result
    }
    if(external&&!policy.receiptAllowed(project.uid,'external'))return changed
    if(pick.fresh)return result
    if(target.kind==='task'){
      const proposal=kits.context(project.uid,pick.uid)?.body
      if(proposal){
        if(external)result.proposal=proposal
        else result.showKit=true
      }
    }
    if(external){
      const row=sql("SELECT p.purpose,(SELECT prompt FROM project_log WHERE project=p.id AND kind='decision' ORDER BY id DESC LIMIT 1) AS decision FROM project_nodes p WHERE p.uid=?").get(project.uid)
      if(row?.purpose)result.goal=row.purpose.slice(0,480)
      if(row?.decision)result.decision=row.decision
    }
    if(target.kind==='progress')return result
    const reader=readerFor(project.uid)
    function passage({uid,topic,version,section,offset,note,revision,linkRevision}){
      const r=reader.read({uid,topic,version,section,offset})
      if(!r.current||!r.quote)return
      if(external)return {ref:{uid,topic,version,section,offset:r.offset},title:r.title,heading:r.heading}
      return {title:r.title,section,quote:r.quote,note,page:r.page,
        cursor:revision?{project:project.uid,uid,topic,version,section,offset:r.offset,revision,linkRevision}:undefined,
        more:!!(revision&&(r.nextOffset!=null||r.nextSection))}
    }
    if(target.kind==='course'){
      const lesson=study.forProject(project.uid)
      if(!lesson?.node||!lesson.due&&lesson.schedule.phase!=='final'||lesson.node!==target.lesson.node)return changed
      result.minutes=pick.minutes
      if(!external)result.sessionUntil=now+pick.minutes*60000
      if(lesson.material)result.passage=passage(lesson.material)
    }else if(target.kind==='reading'||target.kind==='task'){
      const r=directory.open({uid:project.uid}).resume
      if(r?.current)result.passage=passage(r)
      if(target.kind==='reading'&&!result.passage)return changed
    }else{
      const study=progress.public.forAssistant(channel,{topicUid:pick.uid}).resume({})
      if(study.version!==target.version||target.kind==='draft'&&!study.inProgress)return changed
      const draft=target.kind==='draft'
      result.study={topic:study.topic,question:draft?study.nextExercise:study.exercise,attempt:draft?study.attempt:undefined}
      const refs=study.sources?.filter(s=>s.role===(draft?'nextExercise':'exercise'))??[]
      if(refs.some(s=>s.needsCheck||s.replacement||s.review?.decision==='superseded'))return changed
      for(const ref of refs){
        result.passage=passage({...ref.original,topic:study.topic})
        if(result.passage)break
      }
    }
    return result
  }
  function start(request){
    const now=Date.now()
    if(external){
      request=resumeInput.parse(request)
      if(request.issued>now||now-request.issued>900000)return {status:'changed'}
    }
    const result=choose(request.constraints,now,request)
    return result.status==='ready'?result:{status:'changed'}
  }
  function suggest(input){
    const {ignoreHistory,...q}=suggestion.parse(input)
    return choose({...q,fresh:ignoreHistory===true})
  }
  return external?{choose,start,suggest}:{choose,start}
}
