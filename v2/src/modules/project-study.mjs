import {activeProject} from './project-state.mjs'
import {guidance,latestCourse} from './course.mjs'
import {historyReader} from './steps.mjs'
import {taskKey} from './project-practice.mjs'
import {arrange,changeLimits,describePlan,planQuery,localDay} from './project-plan.mjs'

const skipped={status:'skipped'}
export function projectStudy({sql,view,transaction},policy,directory,progress,daily){
  const active=uid=>!policy.guard.paused()&&sql(`SELECT p.id,p.name,p.uid,p.revision FROM project_nodes p
    LEFT JOIN project_nodes w ON w.id=p.parent WHERE p.uid=? AND ${activeProject()}`).get(uid)
  function candidate(topic){
    const obj=sql("SELECT id,uid,version FROM available WHERE kind='learning' AND origin=?").get(topic)
    if(!obj||!policy.guard.permitted(obj.id,undefined,'reference')||!progress.accessible(topic,'external',undefined,obj.version))return
    const c=latestCourse(sql,topic)
    if(!c||!progress.accessible(topic,'external',undefined,c.version))return
    return {id:obj.id,uid:obj.uid,edition:c.version,version:obj.version,topic,course:JSON.parse(c.data)}
  }
  function selected(id){
    const row=sql(`SELECT c.source,c.edition,l.route,o.origin FROM project_courses c
      LEFT JOIN project_log l ON l.id=c.proposal AND l.project=c.project
      LEFT JOIN available o ON o.id=c.source WHERE c.project=?`).get(id)
    if(!row)return
    if(row.route)return {course:JSON.parse(row.route)}
    const current=row.origin&&candidate(row.origin)
    return current&&current.id===row.source&&current.edition===row.edition?current:{stale:true}
  }
  function select({project,revision,proposal,source,topic,edition}){
    return transaction(()=>{
      const p=active(project)
      if(!p||!policy.canStore('learning',project))return skipped
      if(p.revision!==revision)return {status:'conflict'}
      const draft=proposal&&sql('SELECT id FROM project_log WHERE project=? AND uid=? AND route IS NOT NULL').get(p.id,proposal)
      const c=source&&candidate(topic)
      if(proposal&&!draft||source&&(!c||source!==c.uid||edition!==c.edition))return skipped
      sql('DELETE FROM project_ready WHERE project=?').run(p.id)
      sql('DELETE FROM project_kits WHERE project=?').run(p.id)
      if(!proposal&&!source)sql('DELETE FROM project_courses WHERE project=?').run(p.id)
      else sql(`INSERT INTO project_courses(project,proposal,source,edition) VALUES(?,?,?,?)
        ON CONFLICT(project) DO UPDATE SET proposal=excluded.proposal,source=excluded.source,edition=excluded.edition,limits=NULL`)
        .run(p.id,draft?.id??null,c?.id??null,c?.edition??null)
      sql('UPDATE project_nodes SET revision=revision+1 WHERE id=?').run(p.id)
      return {status:'saved',revision:revision+1}
    })
  }
  function shelf({project,topic},now=Date.now()){
    return view(()=>{
      const p=active(project)
      if(!p)return skipped
      const current=selected(p.id)
      const key=topic||current?.topic||p.name
      const match=candidate(key)
      const books=directory.materials({project,limit:12}).items
      const loose=directory.unassigned({topic:key,limit:8}).items
      const detached=directory.materials({project,detached:true,topic:key,limit:40}).items
      const lesson=current&&forProject(project,now)
      return {topic:key,revision:p.revision,lesson,books,loose:loose.map(b=>({...b,revision:detached.find(d=>d.uid===b.uid)?.revision??0})),
        candidate:match&&match.uid!==current?.uid?{source:match.uid,edition:match.edition,scope:match.course.scope}:undefined,
        selected:current?.course?.scope,stale:current?.stale}
    })
  }
  function forProject(uid,now=Date.now(),withMaterial=true){
    return view(()=>{
      const p=active(uid)
      if(!p||!policy.receiptAllowed(uid,'external'))return
      const after=sql("SELECT id FROM project_log WHERE project=? AND kind='decision' ORDER BY id DESC LIMIT 1").get(p.id)?.id??0
      return plan(p,policy.guard.epoch(),after,'',now,withMaterial)
    })
  }
  function limits(id){
    return JSON.parse(sql('SELECT limits FROM project_courses WHERE project=?').get(id)?.limits??'{}')
  }
  function reply(q,lesson,now=Date.now()){
    if(q.fresh||q.citation||!lesson?.schedule)return
    const p=active(q.project)
    if(!p)return
    if(planQuery(q.text))return {text:describePlan(lesson)}
    if(lesson.node&&/^(?:这部分|这个知识点|这里|这块|这题)(?:我)?(?:已经)?(?:会了|懂了|学会了|掌握了)[。！!]?$/u.test(q.text.trim()))
      return {text:'那就跳过重复讲解。关于「'+lesson.node+'」，你能用自己的话说说关键一步为什么成立，以及换什么条件就不适用吗？'}
    const change=changeLimits(q.text,limits(p.id),now)
    if(!change)return
    if(change.error)return {text:change.error}
    if(!policy.canStore('learning',p.uid))return {text:'当前权限无法保存学习安排。'}
    const after=sql("SELECT id FROM project_log WHERE project=? AND kind='decision' ORDER BY id DESC LIMIT 1").get(p.id)?.id??0
    const preview=plan(p,policy.guard.epoch(),after,'',now,true,change.next)
    if(!preview?.schedule)return
    const {exam,daily:budget}=change.next
    const status=[exam&&'考试日 '+exam,budget!=null&&'每天 '+budget+' 分钟'].filter(Boolean)
    return {text:['已更新本课程安排，未设置提醒。',status.join(' · '),describePlan(preview)].filter(Boolean).join('\n'),limits:change.next}
  }
  function saveLimits(p,next){
    if(!policy.canStore('learning',p.uid))throw Error('PROJECT_CHANGED')
    if(!sql('UPDATE project_courses SET limits=? WHERE project=?').run(JSON.stringify(next),p.id).changes)throw Error('PROJECT_CHANGED')
  }
  function plan(p,epoch,after,text,now=Date.now(),withMaterial=true,settings=limits(p.id),sessionUntil){
    if(!policy.canUse('learning',p.uid,'external'))return
    const choice=selected(p.id)
    if(!choice)return
    if(choice.stale)return {stale:true}
    const {course,topic,version}=choice
    const allowed=topic?progress.historyAccess(topic,'external'):()=>false
    const base=topic&&historyReader(sql,topic,now,allowed)
    const bySkill=sql(`SELECT id,created,practice FROM project_log WHERE project=? AND epoch=?
      AND json_extract(practice,'$.part.node')=? AND id>? AND practice IS NOT NULL ORDER BY id DESC LIMIT 128`)
    function history(node){
      const own=bySkill.all(p.id,epoch,node,after).map(row=>({...JSON.parse(row.practice),
        version:(version??0)+row.id,happened:row.created,basis:'observed'}))
      return base?own.concat(base(node).map(r=>({...r,exercise:taskKey(r.exercise)}))):own
    }
    // Never let a project draft resolve a global course by its name.
    const report=guidance(sql,{topic:topic??p.name,draft:course,exam:true},allowed,undefined,now,history,false,null)
    const reader=directory.forAssistant(p.uid)
    let topics
    function locate(name){
      topics??=[...new Set(reader.list({limit:8}).items?.filter(b=>b.current).map(b=>b.topic))].slice(0,3)
      for(const topic of topics){
        const hit=reader.find({topic,text:name,limit:1}).items?.[0]
        if(!hit)continue
        const {uid,version,section,offset}=hit
        const ref={topic,uid,version,section,offset}
        if(reader.read(ref).quote)return ref
      }
    }
    // The accepted slot is local to this visit. Never write it back as today's limit.
    const left=Math.ceil((sessionUntil-now)/60000)
    if(left>0&&left<=10){
      const day=localDay(now)
      const normal=settings.today?.day===day?settings.today.minutes:settings.daily
      settings={...settings,today:{day,minutes:Math.min(normal??25,left)}}
    }
    const {focus,prompt,reason,schedule,upcoming,material}=arrange(report,settings,now,daily,locate,text,withMaterial)
    const showReview=!settings.exam||report.nextReview&&localDay(Date.parse(report.nextReview))<settings.exam&&schedule.left>0
    const lesson={scope:course.scope,node:focus?.name,state:focus?.state,due:focus?.due,
      prompt,reason,schedule,...(withMaterial?{upcoming}:{}),
      ...(showReview?{reviewAt:report.nextReview,reviewNode:report.reviewNode}:{}),verified:!report.research,
      ...(topic?{edition:choice.edition,version}:{})}
    if(!focus)return lesson
    lesson.notYet=report.nodes.filter(n=>n.waitingFor?.includes(focus.name)).slice(0,5).map(n=>n.name)
    if(focus.state==='checkTransfer'&&schedule.mode==='transfer'){
      lesson.prompt='优先把上次要求的量变成已知，反求原来的一个输入；无法反求时改变一个适用前提让学生辨析。只换数值、增加同类量或重复追问理由都不算变式。'
    }
    if(withMaterial&&material)lesson.material=material
    return lesson
  }
  function valid(p,lesson){
    if(!lesson)return true
    if(!policy.canUse('learning',p.uid,'external'))return false
    const c=selected(p.id)
    if(!c||c.stale!==lesson.stale||c.version!==lesson.version||c.edition!==lesson.edition)return false
    return !lesson.material||!!directory.forAssistant(p.uid).read(lesson.material).quote
  }
  function outline(uid){
    return view(()=>{
      const p=active(uid)
      if(!p||!policy.canUse('learning',uid,'external')||!policy.receiptAllowed(uid,'external'))return
      const c=selected(p.id)
      if(c?.course)return {name:p.name,revision:p.revision,nodes:c.course.nodes.map(n=>n.name),scope:c.course.scope}
    })
  }
  return {shelf,select,plan,valid,forProject,outline,reply,saveLimits}
}
