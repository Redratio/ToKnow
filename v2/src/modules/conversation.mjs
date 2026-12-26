import {z} from 'zod'
import {guideInput,guidance,acceptable} from './course.mjs'
import {historyReader} from './steps.mjs'
import {prepareLesson,material} from './lesson.mjs'
import {query} from './contracts.mjs'
import {planCurrent} from './plans.mjs'
import {pendingSQL,studySources,reviewSelection,editExercise} from './citations.mjs'
import {recordingIntent,likelySensitive} from '../core/privacy.mjs'

const safe=s=>recordingIntent(s)==='normal' && !likelySensitive(s)
const field=z.string().trim().min(1).max(256).refine(safe)
const topic=z.string().trim().min(1).max(120).refine(safe)
const version=z.number().int().positive().safe()
const revision=z.number().int().nonnegative().safe()
const stamp=z.string().datetime({offset:true})
const target=z.object({progress:version,position:revision,token:z.string().regex(/^[a-f0-9]{64}$/)}).strict()
export const editExerciseInput=z.object({topic,target,exercise:z.string().trim().min(1).max(2000).refine(safe),reason:field,
  material,additional:z.array(z.object({target,material}).strict()).max(3).optional()
}).strict()
export const citationInput=z.object({topic,decision:z.enum(['valid','superseded','reopen']),
  targets:z.array(target).min(1).max(40)
}).strict()
export const reviewInput=z.object({topic,limit:version.max(10).default(5),needsCheck:z.boolean().optional(),
  matchLatest:z.boolean().optional(),
  material:z.object({uid:z.string().uuid(),version,section:version}).strict().optional(),
  before:version.optional(),facet:z.string().trim().min(1).max(128).refine(safe).optional()}).strict()
export const planInput=z.object({topic,version,expectedRevision:revision,
  route:z.array(field).min(1).max(16),intervalDays:version.max(365)}).strict()
export const dateInput=z.object({topic,version,expectedRevision:revision,
  happened:stamp,ends:stamp.optional(),basis:z.enum(['estimated','explicit']),description:field}).strict()
export const decisionInput=z.object({topic,version,expectedRevision:version,decision:z.enum(['accept','decline'])}).strict()
const blocked={status:'skipped'}
const iso=ms=>ms==null?null:new Date(ms).toISOString()
const clean=p=>p && [p.topic,p.attempt,p.nextExercise].every(safe)

// All calls resolve a topic through the same scoped assistant. No object identifiers,
// attachment bytes, paths, raw turns, consent management or SQL cross the bridge.
export function conversation({sql,view,transaction},catalog,policy,progress,plans,time,context,{topicUid}={},services) {
  const assistant=progress.public.forAssistant('external',{topicUid})
  const allowed=(name,v)=>progress.accessible(name,'external',undefined,v)
  function guide(input) {
    const q=guideInput.parse(input)
    return view(()=>{
      if(policy.guard.paused() || !allowed(q.topic) ||
        (topicUid!==undefined && (!state(q) || catalog.find('learning',q.topic)?.uid!==topicUid))) return blocked
      if(q.lesson?.mode==='prepared') return services.prep.read(q.topic)
      const permitted=progress.historyAccess(q.topic,'external')
      if(q.preview) {
        if(q.draft || q.lesson?.mode!=='practice' ||
          sql('SELECT max(version) v FROM revisions WHERE topic=?').get(q.topic).v!==q.preview.expectedVersion)
          return {status:'refresh'}
        if(!acceptable(sql,{...q.preview,topic:q.topic},permitted)) return {status:'verify_course'}
      }
      const now=Date.now()
      const history=historyReader(sql,q.topic,now,permitted,q.preview)
      const plan=guidance(sql,q,permitted,topicUid===undefined?services:undefined,now,history,!services.prepareAhead)
      if(!q.lesson || plan.status || !plan.nodes) return plan
      const current=!q.preview && q.lesson.mode!=='explain' && resume({topic:q.topic})
      const due=plan.nodes.find(n=>n.name===plan.next && n.due)
      if(current?.inProgress && q.lesson.mode==='practice' && !q.draft)
        return {status:'resume_draft',version:current.version,exercise:current.nextExercise,
          needsCheck:current.needsCheck,due:due?.name,minutes:plan.minutes}
      if(q.lesson.mode==='review' && !due) return {status:'rest',nextReview:plan.nextReview}
      const lesson=prepareLesson(sql,catalog,policy,q,plan,permitted,history)
      if(current?.inProgress && lesson.status==='ready') lesson.returnToDraft=current.draftVersion??current.version
      return lesson
    })
  }
  function state(q) {
    const current=assistant.resume(query.parse({topic:q.topic}))
    if(!current.version || !clean(current)) return
    const obj={...catalog.find('learning',current.topic),origin:current.topic}
    return {current,obj}
  }
  function writable(q,obj) {
    const fresh=state(q)
    return fresh?.obj.uid===obj.uid && fresh.current.version===q.version &&
      policy.canStore('learning',q.topic)
  }
  function event(obj,v) {
    const t=sql(`SELECT revision,happened,ends,basis,description FROM event_times
      WHERE object_id=? AND version=? AND current=1`).get(obj.id,v)
    if(!t || !safe(t.description)) return {revision:0}
    return {...t,happened:iso(t.happened),ends:iso(t.ends)}
  }
  function project(p) {
    if(!p || p.route.length>64 || !p.route.every(safe)) return
    return {route:p.route,intervalDays:p.intervalDays}
  }
  function schedule(obj) {
    const record=plans.read(obj.uid)
    if(!record) return {revision:0}
    const {revision,sourceVersion,pending}=record
    const visible=allowed(obj.origin,sourceVersion) && project(record.plan)
    if(!visible) return {revision,unavailable:true}
    const proposal=pending && allowed(obj.origin,pending.version) && project(pending.plan)
    return {revision,sourceVersion,plan:visible,due:iso(record.due),stale:record.stale,
      pending:proposal?{...proposal,reasons:pending.reasons,stale:!planCurrent(sql,obj,pending.version)}:null}
  }
  function resume(input) {
    return view(()=>{
      const found=state(query.parse(input))
      if(!found) return {version:0}
      const {current,obj}=found
      // Advance only for a single source or a fully validated bundle.
      // Historical review and stored progress keep the original question.
      const next=current.sources?.find(s=>s.role==='nextExercise' && s.replacement)
      const single=next && sql("SELECT count(*) AS n FROM study_refs WHERE topic=? AND progress=? AND role='nextExercise'")
        .get(current.topic,current.version).n===1
      return {...current,...(single || next?.replacement.joint?{nextExercise:next.replacement.exercise}:{}),
        schedule:schedule(obj),event:event(obj,current.version)}
    })
  }
  function review(input) {
    const q=reviewInput.parse(input)
    return view(()=>{
      const found=state(q)
      if(!found) return {version:0}
      const {current,obj}=found
      const target=q.material && catalog.byId(q.material.uid)
      if(q.material && (target?.kind!=='resource' || !policy.guard.permitted(target.id,undefined,'reference') ||
          !policy.projectBook(target.uid) || ![target.version,q.material.version].every(v=>
            sql('SELECT shared FROM books JOIN book_topics USING(object_id,version) WHERE object_id=? AND version=? AND topic=?')
              .get(target.id,v,q.topic)?.shared))) return {version:current.version,entries:[],before:null}
      const filtered=q.needsCheck || q.material
      const page=filtered?sql(`SELECT r.version,r.created_at,r.payload FROM
        (SELECT DISTINCT progress FROM study_refs WHERE topic=? AND progress<?
          ${q.needsCheck?'AND '+pendingSQL:''}
          ${q.material?'AND book=? AND edition=? AND section=?':''}
          ORDER BY progress DESC LIMIT ?) p JOIN revisions r ON r.topic=? AND r.version=p.progress
        ORDER BY r.version DESC`).all(q.topic,q.before??Number.MAX_SAFE_INTEGER,
          ...(q.material?[target.id,q.material.version,q.material.section]:[]),q.limit+1,q.topic)
        :sql(`SELECT version,created_at,payload FROM revisions WHERE topic=? AND version<?
          ORDER BY version DESC LIMIT ?`).all(q.topic,q.before??Number.MAX_SAFE_INTEGER,q.limit+1)
      const entries=[]
      const matches=(q.matchLatest??q.needsCheck)?new Map():undefined
      for(const row of page.slice(0,q.limit)) {
        if(!allowed(q.topic,row.version)) continue
        const item=JSON.parse(row.payload)
        if(!clean(item)) continue
        const evidence=studySources(sql,policy,q.topic,row.version,true,true,q.material,matches)
        if((q.material && !evidence.sources) || (q.needsCheck && !evidence.needsCheck)) continue
        entries.push({version:row.version,historical:row.version!==obj.version,
          ...(item.continueWith!==undefined?{continueWith:item.continueWith}:{}),
          ...(item.inProgress?{inProgress:true,nextExercise:item.nextExercise}:{}),
          ...(item.returnToDraft && allowed(q.topic,item.returnToDraft)?{returnToDraft:item.returnToDraft}:{}),
          ...(item.assessment?{assessment:item.assessment}:{}),
          ...(item.steps?{steps:item.steps}:{}),
          ...(item.exercise?{exercise:item.exercise}:{}),...(evidence.sources?{nextExercise:item.nextExercise,...evidence}:{}),
          recordedAt:row.created_at,event:event(obj,row.version),basis:item.basis,
          assistance:item.assistance,attempt:item.attempt.slice(0,500)})
      }
      if(filtered) return {version:current.version,entries,before:page.length>q.limit?page[q.limit-1].version:null}
      const guess=context.explore(obj.uid,v=>allowed(q.topic,v))
      const preferences=q.facet?context.forRecipient().preferences({scope:q.topic,facet:q.facet})
        .filter(item=>safe(item.statement)):undefined
      return {version:current.version,entries,before:page.length>q.limit?page[q.limit-1].version:null,
        hypothesis:guess?{statement:guess.statement,alternative:guess.alternative,question:guess.question,
          supporting:guess.supports.length,opposing:guess.opposes.length,verify:true}:undefined,preferences}
    })
  }
  function propose(input) {
    const q=planInput.parse(input)
    const found=state(q)
    if(!found) return blocked
    const {obj}=found
    const prior=plans.read(obj.uid)
    if(prior && schedule(obj).unavailable) return blocked
    return plans.propose({topic:obj.uid,expectedVersion:q.expectedRevision,sourceVersion:q.version,
      plan:{route:q.route,intervalDays:q.intervalDays,resources:prior?.plan.resources??[]}},
      ()=>writable(q,obj) && (!prior || !schedule(obj).unavailable))
  }
  function annotate(input) {
    const {topic,...q}=dateInput.parse(input)
    const found=state({topic})
    if(!found) return blocked
    return time.annotate({...q,uid:found.obj.uid},()=>writable({...q,topic},found.obj))
  }
  async function decide(input,confirm) {
    const q=decisionInput.parse(input)
    const preview=view(()=>{
      const found=state(q)
      if(!found || !writable(q,found.obj)) return
      const scheduleNow=schedule(found.obj)
      if(scheduleNow.revision!==q.expectedRevision || !scheduleNow.pending ||
        (q.decision==='accept' && scheduleNow.pending.stale)) return
      return {obj:found.obj,epoch:policy.guard.epoch(),scheduleNow}
    })
    if(!preview || !confirm) return {status:'review_required'}
    const {obj,epoch,scheduleNow}=preview
    if(await confirm({topic:q.topic,decision:q.decision,current:scheduleNow.plan,next:scheduleNow.pending})!==true)
      return {status:'not_confirmed'}
    return plans.decide(obj.uid,q.expectedRevision,q.decision==='accept',
      ()=>epoch===policy.guard.epoch() && writable(q,obj))
  }
  function resolve(input,save) {
    const q=citationInput.parse(input)
    return (save?transaction:view)(()=>{
      const found=state(q)
      if(!found || !policy.canStore('learning',q.topic)) return blocked
      return reviewSelection(sql,policy,q,allowed,save)
    })
  }
  function edit(input,save) {
    const q=editExerciseInput.parse(input)
    return (save?transaction:view)(()=>{
      if(!state(q) || !policy.canStore('learning',q.topic)) return blocked
      return editExercise(sql,catalog,policy,q,allowed,save)
    })
  }
  return Object.freeze({resume,review,guide,propose,annotate,decide,save:assistant.save,
    previewExercise:q=>edit(q,false),reviseExercise:q=>edit(q,true),
    previewReview:q=>resolve(q,false),resolveReview:q=>resolve(q,true)})
}
