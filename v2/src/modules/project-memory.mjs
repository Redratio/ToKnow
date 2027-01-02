import {activeProject,projectTasks} from './project-state.mjs'
import {instrument,instrumentData,sheetData} from './instrument.mjs'
import {acData} from '../core/ac.mjs'
import {detect,tableText} from '../core/passage-tools.mjs'
import {materialRef} from './library.mjs'
import {randomUUID} from 'node:crypto'
import {projectOutputs,titleOK} from './project-outputs.mjs'
import {projectImpact} from './project-impact.mjs'
import {parseFeedback,progressCandidate} from './project-feedback.mjs'
import {practiceGuide,checkedSample,taskKey,proposedCourse,reviewRequest} from './project-practice.mjs'
import {z} from 'zod'
import {containsSecret,likelySensitive,recordingIntent} from '../core/privacy.mjs'

const skipped={status:'skipped'},conflict={status:'conflict'}
const progressQuery=/^(?:我们|我)?(?:上次|现在|目前)?(?:做到哪了|做到哪一步了|还差什么|项目进度怎么样|查看项目进度)[？?。]?$/u
const uid=z.string().uuid()
const safe=s=>typeof s==='string'&&s.isWellFormed()&&!likelySensitive(s)&&recordingIntent(s)==='normal'
const clip=(s,n)=>s.length<=n?s:s.slice(0,n).replace(/[\uD800-\uDBFF]$/,'')+'…'
const scope=z.object({project:uid,head:z.number().int().nonnegative().safe()}).strict()
const counter=z.number().int().nonnegative().safe()
export const projectDraft=z.object({project:uid,scene:uid.optional(),revision:counter,epoch:counter,value:z.string().max(16000),
  start:counter,end:counter}).strict().refine(q=>q.start<=q.end&&q.end<=q.value.length)
export const projectAsk=scope.extend({text:z.string().trim().min(1).max(16000),
  scene:uid.optional(),
  passage:materialRef.required().extend({length:counter.min(1).max(800),linkRevision:counter.min(1),figure:z.boolean().optional()}).optional(),
  skipReading:z.boolean().optional(),
  instrument:instrument.optional(),
  canView:z.boolean().optional(),
  sessionUntil:counter.optional(),
  focusTask:z.object({uid,version:counter}).strict().optional(),
  draftRevision:counter.optional(),
  citation:uid.optional(),
  since:z.number().int().nonnegative().safe(),fresh:z.boolean().default(false)})
export const projectDecision=scope.extend({text:z.string().trim().max(600).refine(safe)})
export const projectHistory=z.object({project:uid,scene:uid.optional(),before:z.number().int().positive().safe().optional()}).strict()
export const projectNote=z.object({project:uid,revision:z.number().int().positive().safe(),
  text:z.string().trim().min(1).max(2000).refine(safe),requestId:uid}).strict()
export const withdrawNote=z.object({project:uid,requestId:uid}).strict()

export function projectMemory({sql,view,transaction},policy,directory,bridge,study,ready,kits,feedback,localDaily){
  const outputs=projectOutputs(sql)
  const inspect=projectImpact(sql,outputs)
  function active(id){
    if(policy.guard.paused())return
    return sql("SELECT p.id,p.uid,p.name,p.purpose,p.revision,p.priority,w.name AS workspace,w.revision AS parentRevision "+
      "FROM project_nodes p LEFT JOIN project_nodes w ON w.id=p.parent WHERE p.uid=? AND "+activeProject()).get(id)
  }
  const latest=id=>sql('SELECT id FROM project_log WHERE project=? ORDER BY id DESC LIMIT 1').get(id)?.id??0
  const canStore=()=>policy.kindRules().find(r=>r.kind==='turn').allow.store
  const draftRow=(id,scene='')=>sql('SELECT revision,body AS value,caret AS start,tail AS end FROM project_drafts WHERE project=? AND scene=?').get(id,scene)
  function draft(id,scene){
    const row=draftRow(id,scene)
    const state={revision:row?.revision??0,epoch:policy.guard.epoch()}
    return canStore()&&row&&safe(row.value)?{...state,...row}:state
  }
  function saveDraft(input){
    const q=projectDraft.parse(input)
    return transaction(()=>{
      const p=active(q.project)
      if(!p||!canStore())return skipped
      const old=draftRow(p.id,q.scene)
      if(q.epoch!==policy.guard.epoch()||q.revision!==(old?.revision??0))return conflict
      const blocked=!safe(q.value)
      const {value,start,end}=blocked?{value:'',start:0,end:0}:q
      if((old?.value??'')===value&&(old?.start??0)===start&&(old?.end??0)===end)
        return {status:blocked?'blocked':'unchanged',revision:q.revision}
      sql('INSERT INTO project_drafts VALUES(?,?,?,?,?,?,?) ON CONFLICT(project,scene) DO UPDATE SET '+
        'revision=excluded.revision,body=excluded.body,caret=excluded.caret,tail=excluded.tail,touched=excluded.touched')
        .run(p.id,q.revision+1,value,start,end,Date.now(),q.scene??'')
      return {status:blocked?'blocked':'saved',revision:q.revision+1}
    })
  }
  const decision=id=>sql("SELECT id,uid,prompt,epoch FROM project_log WHERE project=? AND kind='decision' ORDER BY id DESC LIMIT 1").get(id)
  const impacts=(id,epoch,rule)=>inspect(id,epoch,rule?.epoch===epoch&&!containsSecret(rule.prompt)?rule:null)
  function reviews(project){
    return view(()=>{
      const p=active(project)
      if(!p||!policy.receiptAllowed(p.uid,'local'))return []
      return impacts(p.id,policy.guard.epoch(),decision(p.id)).slice(0,5)
        .map(({ref,hint,wait})=>({title:ref.title,hint,wait:!!wait}))
    })
  }
  function results(project,title){
    return view(()=>{
      const p=active(project)
      if(!p||!policy.receiptAllowed(p.uid,'local'))return []
      const epoch=policy.guard.epoch(),after=decision(p.id)?.id??0
      return title?outputs.versions(p.id,epoch,after,title):outputs.list(p.id,epoch,after)
    })
  }
  function tabs(ids){
    return view(()=>({items:ids.flatMap(id=>{
      const p=active(id)
      return p?[{uid:p.uid,name:p.name,workspace:p.workspace,state:'active'}]:[]
    })}))
  }
  function scenePage(id,before=Number.MAX_SAFE_INTEGER){
    const rows=sql("SELECT d.rowid AS id,d.scene,d.touched,(SELECT substr(l.prompt,1,28) FROM project_log l WHERE l.project=d.project AND l.scene=d.scene ORDER BY l.id LIMIT 1) AS label FROM project_drafts d WHERE d.project=? AND d.scene<>'' AND d.rowid<? ORDER BY d.rowid DESC LIMIT 21").all(id,before)
    return {items:rows.slice(0,20),before:rows.length>20?rows[19].id:undefined}
  }
  function scenes({project,before}){
    return view(()=>{
      const p=active(project)
      return p?scenePage(p.id,before):skipped
    })
  }
  function history(input){
    const q=projectHistory.parse(input)
    return view(()=>{
      const p=active(q.project)
      if(!p)return skipped
      const rows=sql("SELECT id,uid,created,kind,prompt,answer,route,output_title AS outputTitle,output_state AS outputState,CASE WHEN progress_guess=1 THEN progress_left END AS proposed,json_extract(practice,'$.part.node') AS skill FROM project_log WHERE project=? AND scene=? AND id<? ORDER BY id DESC LIMIT 9")
        .all(p.id,q.scene??'',q.before??Number.MAX_SAFE_INTEGER)
      for(const row of rows)if(row.route)row.route=JSON.parse(row.route)
      const book=!q.before&&sql('WITH recent AS (SELECT * FROM project_reading WHERE project=? ORDER BY touched DESC LIMIT 16) '+
        'SELECT o.id,o.uid FROM recent r JOIN project_books b ON b.project=r.project AND b.book=r.book AND b.topic=r.topic AND b.edition=r.edition '+
        'JOIN available o ON o.id=r.book WHERE b.enabled=1 ORDER BY r.touched DESC').all(p.id)
        .find(o=>policy.guard.permitted(o.id,undefined,'reference'))
      const scenes=!q.before&&sql("SELECT d.scene,d.touched,(SELECT substr(l.prompt,1,28) FROM project_log l WHERE l.project=d.project AND l.scene=d.scene ORDER BY l.id LIMIT 1) AS label FROM project_drafts d WHERE d.project=? AND d.scene<>'' ORDER BY d.touched DESC LIMIT 4").all(p.id)
      return {head:latest(p.id),revision:p.revision,priority:!!p.priority,...(!q.before?{draft:draft(p.id,q.scene),...(scenes.length?{scenes}:{}),name:p.name,workspace:p.workspace,...(p.purpose&&safe(p.purpose)?{goal:clip(p.purpose,480)}:{}),...(book&&!q.scene?{lastBook:book.uid}:{})}:{}),
        exploration:q.before?undefined:directory.explorationFor(p.id),
        course:q.before?undefined:sql('SELECT l.uid AS proposal FROM project_courses c LEFT JOIN project_log l ON l.id=c.proposal AND l.project=c.project WHERE c.project=?').get(p.id),
        decision:decision(p.id)?.prompt??'',items:rows.slice(0,8),before:rows.length>8?rows[7].id:null}
    })
  }
  function prioritize({project,revision,priority}){
    return transaction(()=>{
      const p=active(uid.parse(project))
      if(!p||typeof priority!=='boolean')return skipped
      if(p.revision!==revision)return conflict
      if(!!p.priority===priority)return {status:'unchanged',revision,priority}
      sql('UPDATE project_nodes SET priority=?,revision=revision+1 WHERE id=?').run(+priority,p.id)
      return {status:'saved',priority,revision:revision+1}
    })
  }
  function snapshot(input,deferImpact=false){
    const q=projectAsk.parse(input)
    return view(()=>{
      const p=active(q.project)
      if(!p||!safe(q.text)||q.since>q.head)return skipped
      if(latest(p.id)!==q.head)return conflict
      const epoch=policy.guard.epoch(),rule=decision(p.id)
      const allowed=policy.receiptAllowed(p.uid,'external')
      const data={project:p.name,workspace:p.workspace,goal:clip(p.purpose,480)}
      let source,kitKey,event,collect=false,reference,instrumentTurn,reviewSkill
      const keep=/^(?:本次保留原样|这次不用改)「([^」]+)」[。！!]?$/u.exec(q.text)
      if(keep){
        if(deferImpact)return {deferred:true}
        const hit=!q.fresh&&!q.citation&&policy.receiptAllowed(p.uid,'local')&&
          impacts(p.id,epoch,rule).find(r=>!r.wait&&r.ref.title===keep[1])
        event=hit?{checked:hit.ref.id,title:keep[1]}:{error:'未找到可核对的成果，请重新查看项目成果。'}
        return {project:p.uid,scene:q.scene,head:q.head,epoch,revision:p.revision,parentRevision:p.parentRevision,data,event,draftRevision:q.draftRevision}
      }
      const revise=/^按新要求修订「([^」]+)」[。！!]?$/u.exec(q.text)
      if(revise)event={error:'当前无法修订，请在项目成果中核对待核对项和资料权限。'}
      if(!q.fresh&&allowed){
        const exploration=!rule&&directory.explorationFor(p.id)
        if(exploration){
          source=exploration.uid
          data.exploration={question:exploration.question,reply:exploration.reply}
        }
        const practice=policy.canUse('learning',p.uid,'external')&&practiceGuide(sql,p.id,epoch,Math.max(q.since,rule?.id??0),q.text,q.scene)
        // Chat carry-over is optional. Adopted course evidence survives reopening.
        const lesson=study.plan(p,epoch,rule?.id??0,q.text,Date.now(),true,undefined,q.sessionUntil)
        if(lesson)data.lesson=lesson
        if(!lesson&&!q.citation){
          const after=rule?.id??0
          // Project head guards concurrent writes. "This version" only addresses the active scene.
          const localHead=sql('SELECT id FROM project_log WHERE project=? AND scene=? ORDER BY id DESC LIMIT 1').get(p.id,q.scene??'')?.id??0
          const local={...q,head:localHead}
          let ref=outputs.select(p.id,epoch,after,local)
          if(!revise)event=outputs.command(p.id,epoch,after,local,ref)
          if(revise||ref&&!event){
            if(deferImpact)return {deferred:true}
            const hit=impacts(p.id,epoch,rule).find(r=>r.ref.title===(revise?.[1]??ref?.title))
            if(revise&&hit&&!hit.wait){
              ref=outputs.read(p.id,epoch,0,hit.ref)
              if(ref)event=undefined
            }
            if(hit&&ref&&!event){
              data.review={hint:hit.upstream?'依据「'+hit.upstream.title+'」已换版，请核对沿用内容。':hit.hint}
              const base=outputs.read(p.id,epoch,after,hit.upstream)
              if(base&&revise){
                data.review.updated={title:base.title,body:base.answer}
                ref.base=base.id
              }
              if(hit.upstream===null&&revise)ref.base=null
            }
          }
          collect=!event&&!/不保留|别保留|不要保存|仅这次|不用保存|不留存|临时回答|假设|举例/.test(q.text)
          if(ref&&!event){
            reference={id:ref.id,title:ref.title,base:ref.base}
            data.output={title:ref.title,state:ref.state,body:ref.answer}
          }
        }
        if(!lesson&&!data.output&&!event&&!q.citation&&/下一步|准备好|准备的|继续推进|还缺|接着做|用草稿|按草稿|用这份|从哪开始/.test(q.text)){
          const kit=kits.context(p.uid)
          if(kit){kitKey=kit.key;data.proposal=kit.body}
        }
        if(!lesson&&!event&&!q.citation&&/下一步|进度|继续|还缺|还差|接着|从哪开始|做到哪|剩下/.test(q.text)){
          const updates=feedback.summary(p.uid,'external')
          if(updates.length)data.progress=updates
        }
        if(lesson&&!lesson.stale&&/考纲|大纲|考试要求|考试范围|资料缺|缺什么资料|资料够|教材够|学习路线|备考规划/.test(q.text)){
          const {exam}=ready.summary(p.uid)
          if(exam)data.exam=exam
          data.materialCheck=ready.audit(p.uid,exam,true)
        }
        if(practice&&(!lesson||lesson.node===practice.node))data.practice=practice
        if(rule?.prompt&&safe(rule.prompt))data.decision=rule.prompt
        // Previous exchanges are hints, never confirmed decisions. Never
        // revive evidence from before a correction or a permission change.
        const rows=sql("SELECT id,uid,created,prompt,answer,epoch,practice,output_title,output_checked,progress_subject FROM project_log WHERE project=? AND scene=? AND id>? ORDER BY id DESC LIMIT ?")
          .all(p.id,q.scene??'',Math.max(q.since,rule?.id??0),q.instrument?8:3)
        const recent=[]
        for(const [index,row] of rows.entries()){
          if(row.practice==='{}'||row.output_checked||row.progress_subject||progressQuery.test(row.prompt)||sql('SELECT 1 FROM project_feedback WHERE turn=?').get(row.id))continue
          if(row.output_title||sql('SELECT 1 FROM project_log WHERE output_source=? LIMIT 1').get(row.id))continue
          if(row.epoch!==epoch||!safe(row.prompt)||!safe(row.answer))break
          if(index===0&&!q.passage&&!q.citation&&!q.instrument&&row.prompt===reviewRequest(lesson)&&
            row.created>=Date.parse(lesson.reviewAt))reviewSkill=lesson.node
          if(!q.passage&&!q.citation&&(q.instrument?row.uid===q.instrument.turn:q.canView&&index===0)){
            const info=instrumentData(row.answer,q.instrument,row.prompt)??(!q.instrument?acData(row.prompt):undefined)
            if(info){data.experiment=info;instrumentTurn=row.uid}
          }
          if(index<3)recent.unshift({question:clip(row.prompt,240),reply:clip(row.answer,400)})
        }
        if(recent.length)data.recent=recent
        if(!q.passage&&!q.citation&&(q.canView||q.instrument)){
          const current=sheetData(q.text)??acData(q.text)
          if(current){data.experiment=current;instrumentTurn=undefined}
        }
      }
      if(q.passage&&!q.fresh){
        if(!allowed||q.citation||q.skipReading)return skipped
        const {length,linkRevision,figure,...ref}=q.passage
        const link=directory.materials({project:p.uid,book:ref.uid,topic:ref.topic,limit:1}).items?.[0]
        if(!link?.excerpts||link.revision!==linkRevision||link.version!==ref.version||figure&&!link.figures)return skipped
        const hit=directory.forAssistant(p.uid).read(ref)
        if(!hit.quote||hit.quote.length<length||figure&&!hit.page)return skipped
        const text=hit.quote.slice(0,length)
        if(!safe(text)||containsSecret(text))return skipped
        data.reading=ref
        data.selection={text,page:hit.page,figure:!!figure}
        const {kind}=detect(text)
        const state=q.instrument
        if(state&&(state.turn!==ref.uid||state.kind!==kind))return skipped
        if(kind==='ac')data.experiment=acData(text,state)
        if(kind==='sheet')data.experiment=sheetData(tableText(text),state)
        if(kind==='balance')data.experiment=instrumentData(text,state)
        if(state&&!data.experiment)return skipped
        instrumentTurn=ref.uid
      }else if(q.citation){
        const ref=bridge.read({project:p.uid,uid:q.citation},'assistant').ref
        if(!ref||q.fresh)return skipped
        data.reading=ref
      }else if(!q.fresh&&!q.skipReading&&!q.scene){
        const r=directory.open({uid:p.uid}).resume
        if(r){
          const {topic,uid,version,section,offset}=r
          const ref={topic,uid,version,section,offset}
          if(directory.forAssistant(p.uid).read(ref).quote)data.reading=ref
        }
      }
      const inferProgress=collect&&!q.focusTask&&progressCandidate(q.text)&&!feedback.summary(p.uid,'local').length
      return {project:p.uid,scene:q.scene,head:q.head,epoch,revision:p.revision,parentRevision:p.parentRevision,data,source,kitKey,event,collect,reference,inferProgress,citation:q.citation,draftRevision:q.draftRevision,instrumentTurn,reviewSkill}
    })
  }
  function valid(ticket){
    return view(()=>{
      const p=active(ticket.project)
      return !!p&&ticket.epoch===policy.guard.epoch()&&p.revision===ticket.revision&&
        (!ticket.source||directory.explorationFor(p.id)?.uid===ticket.source)&&
        (!ticket.kitKey||kits.context(p.uid)?.key===ticket.kitKey)&&
        (!ticket.data.practice||policy.canUse('learning',p.uid,'external'))&&
        study.valid(p,ticket.data.lesson)&&
        (!ticket.citation||!!bridge.read({project:p.uid,uid:ticket.citation},'assistant').ref)&&
        p.parentRevision===ticket.parentRevision&&latest(p.id)===ticket.head
    })
  }
  function append(p,kind,prompt,answer,scene=''){
    if(!policy.kindRules().find(r=>r.kind==='turn').allow.store)return skipped
    const row=sql('INSERT INTO project_log(project,uid,created,epoch,kind,prompt,answer,scene) VALUES(?,?,?,?,?,?,?,?)')
      .run(p.id,randomUUID(),Date.now(),policy.guard.epoch(),kind,prompt,answer,scene)
    if(scene)sql("INSERT INTO project_drafts VALUES(?,1,'',0,0,?,?) ON CONFLICT(project,scene) DO UPDATE SET touched=excluded.touched").run(p.id,Date.now(),scene)
    return {status:'saved',head:row.lastInsertRowid}
  }
  function report(q){
    if(q.fresh||q.citation||q.passage||policy.guard.paused())return
    if(q.project&&progressQuery.test(q.text)){
      return transaction(()=>{
        const p=active(q.project)
        if(!p||!canStore()||!policy.receiptAllowed(p.uid,'local'))return
        if(q.head!==latest(p.id))return conflict
        const updates=feedback.summary(p.uid,'local')
        if(!updates.length)return
        const text=updates.map(r=>r.subject+' · '+[r.remaining&&(r.unverified?'待核实 · ':'待处理 · ')+r.remaining,r.deferred&&'今天暂缓'].filter(Boolean).join('，')).join('\n')
        const saved=append(p,'dialogue',q.text,text,q.scene)
        clearDraft(p,q,q.text,saved)
        return {...saved,archive:saved.status,text}
      })
    }
    const event=parseFeedback(q.text)
    if(!event)return
    return transaction(()=>{
      if(!canStore()||policy.guard.paused())return
      const hit=feedback.resolve(q,event)
      if(!hit||hit.error)return hit
      const p=active(hit.p.uid)
      if(!p)return skipped
      if(q.project&&(q.since>q.head||latest(p.id)!==q.head))return conflict
      const saved=append(p,'dialogue',q.text,hit.text,q.scene)
      if(saved.status!=='saved')return saved
      const task=feedback.record(hit,saved.head)
      clearDraft(p,q,q.text,saved)
      return {...saved,archive:'saved',text:hit.text,feedback:task}
    })
  }
  function clearDraft(p,ticket,prompt,result){
    if(result.status!=='saved'||!ticket.draftRevision)return
    const row=draftRow(p.id,ticket.scene)
    if(row?.revision===ticket.draftRevision&&row.value.trim()===prompt){
      sql("UPDATE project_drafts SET body='',caret=0,tail=0,revision=revision+1 WHERE project=? AND scene=?").run(p.id,ticket.scene??'')
      result.draftRevision=row.revision+1
    }
  }
  function commit(ticket,prompt,answer,evidence,route,prepared,limits,title,pending){
    return transaction(()=>{
      if(!valid(ticket))return conflict
      if(!safe(prompt)||!safe(answer)||!answer.trim())return skipped
      const p=active(ticket.project),result=append(p,'dialogue',prompt,answer,ticket.scene)
      if(result.status==='saved'&&['sheet','ac'].includes(ticket.data.experiment?.view)&&!ticket.instrumentTurn)
        result.uid=sql('SELECT uid FROM project_log WHERE id=?').get(result.head).uid
      if(result.status==='saved'&&!evidence&&!route&&!prepared&&!limits){
        let event=ticket.event
        if(ticket.inferProgress&&pending)result.feedback=feedback.propose(p,result.head,pending)
        if(event?.checked)sql('UPDATE project_log SET output_checked=? WHERE id=?').run(event.checked,result.head)
        if(ticket.collect&&titleOK(title)&&!containsSecret(prompt)&&!containsSecret(answer)&&answer.length<=12000){
          const prior=outputs.current(p.id,ticket.epoch,decision(p.id)?.id??0,title)
          if(!prior||ticket.data.output?.title===title)event={title,state:'draft'}
        }
        if(event?.state){
          const ref=ticket.reference
          if(ref)event.base=ref.title===event.title?ref.base:ref.id
          outputs.record(result.head,event)
          result.outputTitle=event.title
          result.outputState=event.state
        }
      }
      if(limits&&result.status==='saved'){
        study.saveLimits(p,limits)
        ready.wake(p.uid)
      }
      if(prepared&&result.status==='saved')ready.mark(p.uid,prepared,result.head)
      if(route&&result.status==='saved'&&policy.canStore('learning',p.uid)&&proposedCourse(route)){
        sql('UPDATE project_log SET route=? WHERE id=?').run(JSON.stringify(route),result.head)
        result.route=route
        result.uid=sql('SELECT uid FROM project_log WHERE id=?').get(result.head).uid
      }
      if(evidence&&result.status==='saved'&&policy.canStore('learning',p.uid)){
        const exercise=taskKey(ticket.data.recent?.at(-1)?.reply)
        const part=checkedSample(evidence,prompt,exercise)
        if(part){
          const help=ready.assistance(p.uid,ticket.head)
          if(help&&part.assistance!=='solution')part.assistance=help
          // An independent recall may also explain the reasoning. Preserve
          // the classifier's label and leave spacing and novelty to understanding().
          const practice={part,exercise}
          if(ticket.reviewSkill===part.node&&part.probe==='explain'&&part.result==='correct'&&part.assistance==='none'){
            practice.originalProbe=part.probe
            part.probe='recall'
          }
          sql('UPDATE project_log SET practice=? WHERE id=?').run(JSON.stringify(practice),result.head)
          ready.wake(p.uid)
          result.skill=part.node
          result.uid=sql('SELECT uid FROM project_log WHERE id=?').get(result.head).uid
        }
      }
      clearDraft(p,ticket,prompt,result)
      return result
    })
  }
  function ignorePractice({project,uid}){
    return transaction(()=>{
      const p=active(project)
      if(!p)return skipped
      const r=sql("UPDATE project_log SET practice='{}' WHERE project=? AND uid=? AND practice IS NOT NULL").run(p.id,uid)
      if(!r.changes)return skipped
      sql('UPDATE project_nodes SET revision=revision+1 WHERE id=?').run(p.id)
      ready.wake(p.uid)
      return {status:'saved',revision:p.revision+1}
    })
  }
  function decide(input){
    const q=projectDecision.parse(input)
    return transaction(()=>{
      const p=active(q.project)
      if(!p)return skipped
      if(latest(p.id)!==q.head)return conflict
      if((decision(p.id)?.prompt??'')===q.text)return {status:'unchanged',head:q.head}
      const result=append(p,'decision',q.text,null)
      if(result.status==='saved')ready.wake(p.uid)
      return result
    })
  }
  function note(input){
    const q=projectNote.parse(input)
    return transaction(()=>{
      const p=active(q.project)
      if(!p||!policy.kindRules().find(r=>r.kind==='turn').allow.store)return skipped
      if(p.revision!==q.revision)return conflict
      const prev=sql('SELECT project,body,withdrawn FROM project_notes WHERE uid=?').get(q.requestId)
      if(prev&&(prev.project!==p.id||prev.body!==q.text||prev.withdrawn))return conflict
      if(!prev)sql('INSERT INTO project_notes(project,uid,created,body) VALUES(?,?,?,?)')
        .run(p.id,q.requestId,Date.now(),q.text)
      return {status:'saved',requestId:q.requestId}
    })
  }
  function withdraw(input){
    const q=withdrawNote.parse(input)
    return transaction(()=>{
      const p=active(q.project)
      if(!p)return skipped
      const r=sql('UPDATE project_notes SET withdrawn=1 WHERE project=? AND uid=? AND withdrawn=0').run(p.id,q.requestId)
      return r.changes?{status:'withdrawn'}:conflict
    })
  }
  function notes(input){
    const q=projectHistory.parse(input)
    return view(()=>{
      const p=active(q.project)
      if(!p)return skipped
      const rows=sql('SELECT id,uid,body,created FROM project_notes WHERE project=? AND withdrawn=0 AND id<? ORDER BY id DESC LIMIT 9')
        .all(p.id,q.before??Number.MAX_SAFE_INTEGER)
      return {items:rows.slice(0,8),before:rows.length>8?rows[7].id:null}
    })
  }
  // Never skip over a paused latest project to silently resume another.
  function lastProject(){
    return view(()=>{
      if(policy.guard.paused())return skipped
      const last=sql("SELECT p.uid,l.created FROM project_log l JOIN project_nodes p ON p.id=l.project "+
        "WHERE l.kind='dialogue' ORDER BY l.id DESC LIMIT 1").get()
      const recent=canStore()&&sql("SELECT p.uid,d.touched FROM project_drafts d JOIN project_nodes p ON p.id=d.project "+
        "WHERE d.body<>'' ORDER BY d.touched DESC LIMIT 1").get()
      const p=recent&&recent.touched>=(last?.created??0)?active(recent.uid):last&&active(last.uid)
      if(!p)return {items:[]}
      return {items:[{uid:p.uid,name:p.name,workspace:p.workspace,revision:p.revision,state:'active'}]}
    })
  }
  // Local navigation receives a time constraint, never the title, body or
  // a model-written project summary. Do not infer deadlines from dialogue.
  function overview(q){
    return view(()=>{
      const result=directory.list({...q,kind:'project',limit:12})
      for(const item of result.items??[]){
        const p=active(item.uid)
        if(!p)continue
        for(const task of projectTasks(sql,policy,localDaily,p.id,'dated')){
          item.linkedDue=task.due
          break
        }
      }
      return result
    })
  }
  return {snapshot,valid,commit,report,ignorePractice,history,scenes,results,reviews,saveDraft,decide,overview,lastProject,tabs,note,notes,withdraw,prioritize,
    exists:()=>!policy.guard.paused()&&!!sql("SELECT 1 FROM project_nodes WHERE kind='project' LIMIT 1").get()}
}
