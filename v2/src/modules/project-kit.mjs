import {activeProject,projectTasks} from './project-state.mjs'
import {randomUUID} from 'node:crypto'
import {z} from 'zod'
import {containsSecret,likelySensitive,recordingIntent} from '../core/privacy.mjs'
import {publicSubject} from '../core/public-subject.mjs'
import {hash} from './chapters.mjs'
import {course} from './course.mjs'
import {prepLimit} from './prep.mjs'

const hour=3600000
const safe=s=>!!s&&recordingIntent(s)==='normal'&&!likelySensitive(s)&&!containsSecret(s)
const line=max=>z.string().trim().min(1).max(max).refine(safe)
const draft=z.object({
  next:line(180),gap:line(180),starter:line(1200),terms:z.array(line(30)).max(4)
}).strict()
function sources(topic,refs){
  const parsed=course.safeParse({scope:topic,sources:refs,nodes:[{name:'项目'}]})
  return parsed.success&&refs.length<=2&&parsed.data.sources.every(r=>r.scope===topic)?parsed.data.sources:undefined
}
export function validKit(r){
  return (r.topic===null||publicSubject(r.topic)===r.topic)&&
    (r.refs===null||!!r.topic&&!!sources(r.topic,JSON.parse(r.refs)))&&
    (r.body===null||draft.safeParse(JSON.parse(r.body)).success)
}
const terms=s=>s.split(/[，,、。；;：:\s《》「」（）()]+/u)
  .map(x=>x.replace(/^(?:准备|核对|整理|完成|提交|收集|确认|查找|制作|编写|检查|需要)/u,''))
  .filter(x=>x.length>=2&&x.length<=30&&!/^\d+分钟$/u.test(x)&&safe(x))

export function projectKit({sql,view,transaction},policy,directory,localDaily,externalDaily,feedback){
  const row=uid=>sql('SELECT k.* FROM project_kits k JOIN project_nodes p ON p.id=k.project WHERE p.uid=?').get(uid)
  function active(uid){
    if(policy.guard.paused())return
    return sql("SELECT p.id,p.uid,p.name,p.purpose,p.revision,p.priority FROM project_nodes p LEFT JOIN project_nodes w ON w.id=p.parent "+
      "WHERE p.uid=? AND "+activeProject()+" "+
      "AND NOT EXISTS(SELECT 1 FROM project_courses c WHERE c.project=p.id)").get(uid)
  }
  function allowed(p){
    return policy.receiptAllowed(p.uid,'external')&&policy.kindRules().some(r=>r.kind==='turn'&&r.allow.store)
  }
  function enable({project,revision,enabled,topic,grant}){
    return transaction(()=>{
      const p=active(project),old=row(project)
      if(!p||p.revision!==revision||old?.grant_id!==grant)return {status:'conflict'}
      if(!enabled)sql('DELETE FROM project_kits WHERE project=?').run(p.id)
      else{
        if(!allowed(p)||topic!==undefined&&publicSubject(topic)!==topic)return {status:'skipped'}
        sql('INSERT OR REPLACE INTO project_kits(project,grant_id,topic) VALUES(?,?,?)').run(p.id,randomUUID(),topic??null)
      }
      return {status:'saved'}
    })
  }
  function progress(p,external){
    const decision=sql("SELECT prompt FROM project_log WHERE project=? AND kind='decision' ORDER BY id DESC LIMIT 1").get(p.id)?.prompt
    const daily=external?externalDaily:localDaily
    const open=[],deferred=[],done=[]
    for(const t of projectTasks(sql,policy,daily,p.id)){
      if(!safe(t.title))continue
      const status=feedback.read(p.uid,t,external?'external':'local')
      const list=status?.deferred?deferred:open
      if(list.length<4)list.push({uid:t.uid,title:t.title,done:false,due:t.due,
        ...(status?.remaining?{remaining:status.remaining}:{}),...(status?.deferred?{deferred:true}:{})})
      if(open.length===4)break
    }
    for(const t of projectTasks(sql,policy,daily,p.id,'done')){
      if(safe(t.title))done.push(t.title)
      if(done.length===3)break
    }
    const handoff=feedback.checkpoint(p,external?'external':'local')
    return {...(handoff&&!handoff.unverified?{handoff}:{}),goal:safe(p.purpose)?p.purpose.slice(0,400):'',decision:safe(decision)?decision.slice(0,400):'',
      open:open.concat(deferred).slice(0,4),done}
  }
  function snapshot(p,r){
    if(!p||!r||!allowed(p)||!safe(p.name)||!validKit(r))return
    const data=progress(p,true)
    const books=directory.forAssistant(p.uid).list({limit:8}).items??[]
    const current=books.filter(b=>b.current&&safe(b.title))
    const refs=r.refs?JSON.parse(r.refs):[]
    const packet={project:p.name,...data,subject:r.topic??undefined,open:data.open.map(({uid,...task})=>task),titles:current.map(b=>b.title),
      leads:refs.filter(s=>s.opened&&!s.issue&&s.locator).map(({title,locator,finding,checked})=>({title,locator,finding,checked}))}
    const key=hash(JSON.stringify([r.grant_id,policy.guard.epoch(),packet,data.open.map(t=>t.uid),current.map(b=>[b.uid,b.version])]))
    return {packet,key,first:data.open[0]?.uid,complete:!data.handoff&&!data.open.length&&!!data.done.length,
      grounded:!!(data.handoff||data.goal||data.decision||data.open.length||r.topic)}
  }
  function summary(uid){
    return view(()=>{
      const p=active(uid)
      if(!p)return
      const r=row(uid),c=snapshot(p,r)
      const data=progress(p,false)
      const current=c&&r.signature===c.key&&r.body?JSON.parse(r.body):undefined
      const books=directory.materials({project:uid,limit:12}).items??[]
      const reader=directory.local(uid)
      const topics=[...new Set(books.filter(b=>b.version===b.latest).map(b=>b.topic))].slice(0,3)
      const queries=[...new Set([...terms(data.open[0]?.remaining??data.handoff?.remaining??''),...terms(data.open[0]?.title??'').slice(0,1),...(current?.terms??[]),...terms([data.decision,data.goal].join(' '))])].slice(0,5)
      const hits=[],missing=[]
      for(const text of queries){
        let hit
        for(const topic of topics){
          const entry=reader.find({topic,text,limit:1}).items?.[0]
          if(entry){hit={text,topic,uid:entry.uid,section:entry.section,offset:entry.offset,title:entry.title};break}
        }
        if(hit)hits.push(hit)
        else missing.push(text)
      }
      // Owner-only suggestions never revive previously detached material,
      // even when a book has another topic matching this project.
      const candidates=[]
      for(const topic of missing.slice(0,3)){
        for(const b of directory.unassigned({topic,limit:3}).items??[]){
          if(candidates.length>=3||candidates.some(x=>x.uid===b.uid))continue
          if(!sql('SELECT 1 FROM project_books WHERE book=(SELECT id FROM objects WHERE uid=?) LIMIT 1').get(b.uid))
            candidates.push({...b,revision:0})
        }
      }
      const next=data.open[0]??(data.handoff&&{...data.handoff,title:data.handoff.subject})
      return {grant:r?.grant_id,topic:r?.topic,goal:data.decision||data.goal,next:next&&next.title+(next.remaining?' · 还差'+next.remaining:'')+(next.deferred?' · 今天暂缓':''),candidates,
        done:data.done[0],hits,missing,outdated:books.filter(b=>b.version!==b.latest).map(b=>b.title),
        draft:current,refs:c&&r.refs?JSON.parse(r.refs).map(s=>({...s,host:new URL(s.url).hostname})):[],
        state:!r?'off':!c?'blocked':c.complete?(next?'blocked':'complete'):!c.grounded?'goal':current?'ready':r.state==='ready'?'waiting':r.state}
    })
  }
  function context(uid,task){
    return view(()=>{
      const r=row(uid)
      if(!r?.body)return
      const c=snapshot(active(uid),r)
      if(c&&c.key===r.signature&&(!task||task===c.first))return {key:c.key,body:JSON.parse(r.body)}
    })
  }
  function claim(now=Date.now()){
    return transaction(()=>{
      if(policy.guard.paused())return
      const pool=sql(`SELECT p.uid FROM project_kits k JOIN project_nodes p ON p.id=k.project
        LEFT JOIN project_nodes w ON w.id=p.parent WHERE k.retry<=? AND ${activeProject()} ORDER BY k.retry LIMIT 8`).all(now)
      let selected
      for(const {uid} of pool){
        const p=active(uid),r=row(uid),c=snapshot(p,r)
        if(!c||c.complete||!c.grounded||r.signature===c.key&&r.body){
          sql('UPDATE project_kits SET retry=?,token=NULL WHERE project=?').run(now+hour,r.project)
          continue
        }
        const score=p.priority*2+Number(!!c.packet.open[0]?.due)
        if(!selected||score>selected.score)selected={uid,r,c,score}
      }
      if(!selected)return
      const {uid,r,c}=selected,token=randomUUID()
      sql("UPDATE project_kits SET state='running',retry=?,token=? WHERE project=?").run(now+4*60000,token,r.project)
      const subject=r.topic&&!r.refs?r.topic:undefined
      return {kit:true,uid,token,key:c.key,subject,packet:subject?undefined:c.packet}
    })
  }
  function check(job,now){
    const r=row(job.uid)
    return r?.token===job.token&&r.retry>now&&snapshot(active(job.uid),r)?.key===job.key
  }
  function spend(job,rate,now=Date.now()){
    return transaction(()=>{
      if(!check(job,now))return false
      sql('DELETE FROM lesson_spend WHERE started<=?').run(now-5*hour)
      if(sql('SELECT count(*) n FROM lesson_spend').get().n>=prepLimit(rate))return false
      return !!sql('INSERT OR IGNORE INTO lesson_spend VALUES(?,?)').run(job.token,now).changes
    })
  }
  function finish(job,output,reason,now=Date.now()){
    return transaction(()=>{
      if(!check(job,now))return 'stale'
      const paid=sql('SELECT 1 FROM lesson_spend WHERE token=?').get(job.token)
      if(paid&&job.subject){
        const refs=sources(job.subject,output??[])??[]
        sql("UPDATE project_kits SET refs=?,state='waiting',retry=0,token=NULL WHERE token=?").run(JSON.stringify(refs),job.token)
        return output?'researched':'failed'
      }
      const parsed=draft.safeParse(output)
      if(paid&&parsed.success){
        sql("UPDATE project_kits SET signature=?,body=?,state='ready',retry=?,token=NULL WHERE token=?")
          .run(job.key,JSON.stringify(parsed.data),now+hour,job.token)
        return 'ready'
      }
      const state=reason==='quota'?'quota':'failed'
      sql('UPDATE project_kits SET state=?,retry=?,token=NULL WHERE token=?').run(state,now+hour,job.token)
      return state
    })
  }
  function delay(){
    if(policy.guard.paused())return
    const r=sql('SELECT retry FROM project_kits ORDER BY retry LIMIT 1').get()
    if(r)return Math.max(0,r.retry-Date.now())
  }
  return {enable,summary,context,claim,spend,finish,delay}
}
