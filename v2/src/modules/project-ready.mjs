import {activeProject} from './project-state.mjs'
import {randomUUID} from 'node:crypto'
import {hash} from './chapters.mjs'
import {course,rank} from './course.mjs'
import {preparedExercise,prepLimit,digest} from './prep.mjs'
import {taskKey} from './project-practice.mjs'
import {teachingAction} from './understanding.mjs'
import {containsSecret,likelySensitive,recordingIntent} from '../core/privacy.mjs'
import {prepCommand,tryPrepared} from '../core/prep-command.mjs'
import {preparationPriority} from './coordination.mjs'

const hour=3600000,day=24*hour
const safe=s=>s&&recordingIntent(s)==='normal'&&!likelySensitive(s)&&!containsSecret(s)
// Never interpolate the project title, private goals or material text into a search.
export function examSubject(name,year,degree){
  if(!/(国家电网|国网)/u.test(name)||!/(二|2)批/u.test(name)||!/电工/u.test(name))return
  if(year&&!/^20\d\d$/.test(year)||degree&&!['本科','硕士','博士','专科','研究生'].includes(degree))return
  return (year?year+'年':'')+'国家电网二批电工类考试'+(degree??'')
}
export function auditExam(subject,sources,now){
  if(!subject)return
  const year=subject.match(/^20\d\d/)?.[0],degree=subject.split('考试')[1]
  const clarify=[!year&&'年份',!degree&&'学历'].filter(Boolean)
  const valid=course.safeParse({scope:subject,sources,nodes:[{name:'范围'}]})
  const refs=(valid.success?valid.data.sources:[]).slice(0,2).map(s=>{
    const r=rank(s,subject,now,true)
    const evidence=s.title+' '+s.finding+' '+(s.locator??'')
    const matched=year&&degree&&evidence.includes(year)&&evidence.includes(degree)&&
      /(?:二|2)批/.test(evidence)&&/电工/.test(evidence)&&
      !/不适用|待核实|未确认|不含|仅供参考|不明确|未注明|未标明/u.test(evidence)
    return {...r,usable:!!(matched&&r.usable&&r.tier==='primary'&&s.opened)}
  })
  const missing=['notice','syllabus'].filter(doc=>!refs.some(r=>r.document===doc&&r.usable)||
    refs.some(r=>r.document===doc&&r.issue==='conflict'))
  for(const r of refs)if(missing.includes(r.document))r.usable=false
  const finding=refs.find(r=>r.usable&&r.document==='syllabus')?.finding
  const topics=finding?.match(/考点[：:]([^。；;\n]+)/u)?.[1].split('、')
    .map(x=>x.trim()).filter(x=>/^[\p{L}\d（）()·-]{2,32}$/u.test(x))??[]
  return {subject,clarify,missing,sources:refs,topics:[...new Set(topics)].slice(0,6)}
}
export function validReady(row){
  if(row.subject!==null&&!/^(?:20\d\d年)?国家电网二批电工类考试(?:本科|硕士|博士|专科|研究生)?$/u.test(row.subject))return false
  if(row.exercise!==null&&!validExercise(JSON.parse(row.exercise)))return false
  if(row.sources===null)return true
  const sources=JSON.parse(row.sources)
  return !!row.subject&&Array.isArray(sources)&&sources.length<=2&&
    auditExam(row.subject,sources,Date.now()).sources.length===sources.length
}
const exerciseSchema=preparedExercise.extend({primer:preparedExercise.shape.hint.optional()})
export function validExercise(value){
  const r=exerciseSchema.safeParse(value)
  if(!r.success)return false
  const {question,hint,secondHint,solution,change,primer}=r.data
  if(primer&&(primer.length>240||primer.includes(solution)||primer.includes(question)))return false
  return change.length<=180&&new Set([question,hint,secondHint,solution].map(digest)).size===4&&
    ![question,hint,secondHint].some(s=>s.includes(solution))&&
    !/^(?:接着原题|沿用上题|根据上图|同上题)|(?:答案|解析|解答)\s*(?:为|是|[:：])/u.test(question)&&
    (question.match(/[?？]+/gu)?.length??0)<=1
}

export function projectReady({sql,transaction,view},policy,study,directory){
  const get=uid=>sql('SELECT r.*,p.uid,p.revision FROM project_ready r JOIN project_nodes p ON p.id=r.project WHERE p.uid=?').get(uid)
  function enable({project,revision,enabled,year,degree}){
    return transaction(()=>{
      const p=sql('SELECT id,name,revision FROM project_nodes WHERE uid=?').get(project)
      if(policy.guard.paused()||!p||p.revision!==revision)return {status:'conflict'}
      if(!enabled){
        sql('DELETE FROM project_ready WHERE project=?').run(p.id)
        return {status:'saved'}
      }
      if(!study.outline(project)||!policy.canStore('learning',project))return {status:'skipped'}
      const subject=examSubject(p.name,year,degree)
      if((year||degree)&&!subject)return {status:'skipped'}
      sql('INSERT OR REPLACE INTO project_ready(project,subject) VALUES(?,?)').run(p.id,subject??null)
      return {status:'saved'}
    })
  }
  function context(row,now){
    if(!row||!policy.canStore('learning',row.uid))return
    const outline=study.outline(row.uid)
    if(!outline||row.subject&&!examSubject(outline.name))return
    const plan=study.forProject(row.uid,now,false)
    if(!plan||plan.stale)return
    const previous=sql('SELECT id,practice FROM project_log WHERE project=? AND epoch=? AND practice IS NOT NULL ORDER BY id DESC LIMIT 1')
      .get(row.project,policy.guard.epoch())
    const decision=sql("SELECT id FROM project_log WHERE project=? AND kind='decision' ORDER BY id DESC LIMIT 1").get(row.project)
    // A shorter window can still use the same five-minute exercise.
    const {schedule,...content}=plan
    const key=hash(JSON.stringify([policy.guard.epoch(),row.revision,content,previous?.id,decision?.id]))
    return {key,plan,outline,last:previous&&JSON.parse(previous.practice).exercise}
  }
  function summary(project,now=Date.now()){
    return view(()=>{
      const row=get(project),c=context(row,now)
      if(!c)return {enabled:!!row,state:row?'blocked':'off',subject:examSubject(study.outline(project)?.name??'')}
      const exam=auditExam(row.subject,row.checked>now-7*day&&row.sources?JSON.parse(row.sources):[],now)
      const ready=row.signature===c.key&&row.exercise&&row.expires>now
      return {enabled:true,subject:row.subject,exam,checked:row.checked,state:ready?(row.served?'started':'ready'):row.state==='ready'?'waiting':row.state}
    })
  }
  function audit(project,exam,external=false){
    return view(()=>{
      const outline=study.outline(project)
      if(!outline)return
      const local=external?directory.forAssistant(project):directory.local(project)
      const books=(external?local.list({limit:12}):directory.materials({project,limit:12})).items??[]
      const plan=study.forProject(project,Date.now(),false)
      const extra=(exam?.topics??[]).filter(x=>!outline.nodes.some(n=>n.includes(x)||x.includes(n)))
      const names=[...new Set([plan?.node,plan?.reviewNode,...extra,...outline.nodes].filter(Boolean))].slice(0,8)
      const topics=[...new Set(books.filter(b=>external?b.current:b.latest===b.version).map(b=>b.topic))].slice(0,3)
      const hits=[],gaps=[]
      for(const name of names){
        let hit
        for(const topic of topics){
          hit=local.find({topic,text:name,limit:1}).items?.[0]
          if(hit)break
        }
        if(hit)hits.push({name,title:hit.title,section:hit.section,uid:hit.uid,offset:hit.offset})
        else gaps.push(name)
      }
      if(external)return {gaps,extra}
      return {hits,gaps,extra,outdated:books.filter(b=>b.latest!==b.version).map(b=>b.title)}
    })
  }
  function claim(now=Date.now()){
    return transaction(()=>{
      if(policy.guard.paused())return
      const pool=sql(`SELECT p.uid,p.priority FROM project_ready r JOIN project_nodes p ON p.id=r.project
        LEFT JOIN project_nodes w ON w.id=p.parent WHERE r.retry<=? AND ${activeProject()} ORDER BY r.retry LIMIT 8`).all(now)
      let winner
      for(const {uid,priority} of pool){
        const row=get(uid),c=context(row,now)
        if(row.subject&&!validReady(row)){
          sql('DELETE FROM project_ready WHERE project=?').run(row.project)
          continue
        }
        const research=c&&row.subject&&!['ended','exam'].includes(c.plan.schedule.phase)&&(!row.checked||row.checked<=now-(row.sources?7:1)*day)
        const current=c&&row.signature===c.key&&row.exercise&&row.expires>now
        if(!c||!research&&(current||!safe(c.plan.node))){
          sql('UPDATE project_ready SET retry=? WHERE project=?').run(now+hour,row.project)
          continue
        }
        const score=preparationPriority(c.plan,priority,row.retry?(now-row.retry)/hour:0)
        if(!winner||score>winner.score)winner={row,c,score,research}
      }
      if(!winner)return
      const {row,c,research}=winner
      const token=randomUUID()
      sql("UPDATE project_ready SET state='running',token=?,retry=? WHERE project=?").run(token,now+4*60000,row.project)
      const {node,state,prompt}=c.plan
      return {token,uid:row.uid,key:c.key,subject:research?row.subject:undefined,packet:research?undefined:{
        node,primer:true,action:c.plan.schedule.mode==='isolate'?'contrast':teachingAction(state),goal:prompt,probe:state==='checkTransfer'?'transfer':state==='demonstrated'||state==='retained'?'recall':'explain'}}
    })
  }
  function check(job,now){
    const row=get(job.uid)
    if(row?.token!==job.token||row.retry<=now)return
    const c=context(row,now)
    if(c?.key===job.key)return c
  }
  function spend(job,rate,now=Date.now()){
    return transaction(()=>{
      if(!check(job,now))return false
      sql('DELETE FROM lesson_spend WHERE started<=?').run(now-5*hour)
      if(sql('SELECT count(*) n FROM lesson_spend').get().n>=prepLimit(rate))return false
      return !!sql('INSERT OR IGNORE INTO lesson_spend VALUES(?,?)').run(job.token,now).changes
    })
  }
  function finish(job,output,reason='failed',now=Date.now()){
    return transaction(()=>{
      const c=check(job,now)
      if(!c)return 'stale'
      const paid=sql('SELECT 1 FROM lesson_spend WHERE token=?').get(job.token)
      if(paid&&job.subject&&Array.isArray(output)){
        const refs=auditExam(job.subject,output,now).sources.map(({tier,host,reason,usable,...r})=>r)
        sql("UPDATE project_ready SET sources=?,checked=?,token=NULL,retry=0,state='waiting' WHERE token=?")
          .run(JSON.stringify(refs),now,job.token)
        return 'researched'
      }
      if(paid&&job.subject&&!output){
        // A failed search must not starve the course of exercises.
        sql("UPDATE project_ready SET sources=NULL,checked=?,token=NULL,retry=0,state='waiting' WHERE token=?")
          .run(now,job.token)
        return 'failed'
      }
      if(paid&&!job.subject&&validExercise(output)&&taskKey(output.question)!==c.last){
        sql("UPDATE project_ready SET signature=?,exercise=?,expires=?,served=NULL,help=NULL,token=NULL,retry=?,state='ready' WHERE token=?")
          .run(c.key,JSON.stringify(output),now+day,now+day,job.token)
        return 'ready'
      }
      const state=reason==='quota'?'quota':output?'invalid':'failed'
      sql('UPDATE project_ready SET state=?,token=NULL,retry=? WHERE token=?').run(state,now+hour,job.token)
      return state
    })
  }
  function wake(uid){
    if(!policy.guard.paused())sql("UPDATE project_ready SET retry=0 WHERE project=(SELECT id FROM project_nodes WHERE uid=?) AND token IS NULL AND state='ready'").run(uid)
  }
  function delay(){
    if(policy.guard.paused())return
    const row=sql('SELECT retry FROM project_ready ORDER BY retry LIMIT 1').get()
    if(row)return Math.max(0,row.retry-Date.now())
  }
  function answer(q){
    if(q.fresh||q.citation)return
    const row=get(q.project)
    if(!row?.exercise||row.expires<=Date.now())return
    const active=!!row.served&&row.served===q.head&&q.since<row.served
    const preview=/^(先讲一下|先讲讲思路|先讲思路|先看讲解)[。！!]?$/u.test(q.text.trim())
    const part=preview?'primer':prepCommand(q.text,active)??((!row.served||active&&row.help==='primer')&&tryPrepared(q.text)?'question':undefined)
    if(!part||!['primer','question','repeat','hint','secondHint','solution'].includes(part)||!['question','primer'].includes(part)&&(!active||row.help==='primer'))return
    if(preview&&row.served)return
    if(row.signature!==context(row,Date.now())?.key)return
    const text=JSON.parse(row.exercise)[part==='repeat'?'question':part]
    if(!text)return
    return {part,text,key:row.signature}
  }
  function mark(project,prepared,id){
    const row=get(project)
    if(!row||row.signature!==prepared.key||context(row,Date.now())?.key!==prepared.key)throw Error('STALE_PREP')
    const help=prepared.part==='primer'?'primer':prepared.part==='solution'?'solution':['hint','secondHint'].includes(prepared.part)||row.help==='primer'?'hint':null
    sql("UPDATE project_ready SET served=?,help=CASE WHEN help='solution' THEN help ELSE coalesce(?,help) END WHERE project=?").run(id,help,row.project)
  }
  function assistance(project,head){
    const row=get(project)
    if(row?.served===head)return row.help==='primer'?'hint':row.help
  }
  return {enable,summary,audit,claim,spend,finish,wake,delay,answer,mark,assistance}
}
