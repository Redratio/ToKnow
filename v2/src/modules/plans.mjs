import {z} from 'zod'
import {containsSecret} from '../core/privacy.mjs'
import {currentProof} from '../core/eligibility.mjs'
const id=z.string().uuid()
const n=z.number().int().nonnegative().safe()
const plan=z.object({
  route:z.array(z.string().trim().min(1).max(256).refine(s=>!containsSecret(s))).min(1).max(100),
  resources:z.array(id).max(40),intervalDays:n.min(1).max(365)
}).strict()
const input=z.object({topic:id,expectedVersion:n,sourceVersion:n.positive(),plan}).strict()
const day=86400000
// A draft advances the topic version without invalidating the last plan.
export function planCurrent(sql,obj,version) {
  if(version===obj.version) return true
  return version<obj.version && !sql(`SELECT 1 FROM revisions WHERE topic=? AND version>? AND version<=?
    AND json_type(payload,'$.inProgress') IS NOT 'true'
    AND (json_type(payload,'$.continueWith') IS NULL OR json_type(payload,'$.assessment') IS NOT NULL
         OR json_type(payload,'$.course') IS NOT NULL) LIMIT 1`).get(obj.origin,version,obj.version)
}
function reasons(base,next) {
  const out=[]
  if(base.route.at(-1)!==next.route.at(-1)) out.push('goal')
  const kept=base.route.filter(item=>next.route.includes(item))
  if(kept.length<base.route.length*0.75 || next.route.length>base.route.length*1.5) out.push('route')
  if(next.intervalDays>base.intervalDays*2 || next.intervalDays*2<base.intervalDays) out.push('frequency')
  if(base.resources.length && !base.resources.some(x=>next.resources.includes(x))) out.push('materials')
  return out
}
export function plans({sql,transaction,view},catalog,policy) {
  const row=topic=>sql('SELECT * FROM study_plans WHERE topic=?').get(topic)
  function eligible(uid,kind) {
    const obj=catalog.byId(uid)
    return obj?.kind===kind && policy.guard.visible(obj.id)?obj:undefined
  }
  const unpack=r=>({route:JSON.parse(r.route),resources:JSON.parse(r.resources),intervalDays:r.interval_days})
  function usable(obj,uid) {
    const resource=eligible(uid,'resource')
    if(!resource) return false
    const link=sql(`SELECT l.state='active' AND edge.id IS NOT NULL AND ${currentProof}
      AND (l.valid_until IS NULL OR l.valid_until>?) AS valid FROM links l
      LEFT JOIN available p ON p.id=l.proof LEFT JOIN available edge ON edge.id=l.object_id
      WHERE l.subject=? AND l.target=? AND l.predicate='uses' AND l.current=1`)
      .get(new Date().toISOString(),obj.id,resource.id)
    return !link || !!link.valid
  }
  function read(topic) {
    return view(()=>{
      const obj=eligible(topic,'learning')
      if(!obj) return
      const r=row(obj.id)
      if(!r) return
      const safe=p=>({...p,resources:p.resources.filter(uid=>usable(obj,uid))})
      const pending=r.pending?JSON.parse(r.pending):null
      return {revision:r.revision,sourceVersion:r.source_version,stale:!planCurrent(sql,obj,r.source_version),
        plan:safe(unpack(r)),due:r.due,pending:pending?{...pending,plan:safe(pending.plan)}:null}
    })
  }
  function commit(obj,old,next,confirmed,reviewAt) {
    const revision=(old?.revision??0)+1
    const baseline=confirmed?JSON.stringify(next):old.baseline
    const due=reviewAt??Date.now()+next.intervalDays*day
    sql('INSERT OR REPLACE INTO study_plans VALUES(?,?,?,?,?,?,?,?,NULL)').run(obj.id,revision,obj.version,
      JSON.stringify(next.route),JSON.stringify(next.resources),next.intervalDays,due,baseline)
    sql('INSERT INTO plan_history VALUES(?,?,?)').run(obj.id,revision,JSON.stringify({plan:next,confirmed,sourceVersion:obj.version,due,reviewAt}))
    return {status:'saved',revision}
  }
  function propose(inputData,allowed=()=>true) {
    return transaction(()=>allowed()?applyProposal(inputData):{status:'skipped'})
  }
  function applyProposal(inputData,reviewAt) {
    const q=input.parse(inputData)
      const obj=eligible(q.topic,'learning')
      if(!obj || obj.version!==q.sourceVersion || q.plan.resources.some(x=>!usable(obj,x))) return {status:'stale_evidence'}
      if(!policy.canStore('learning',obj.origin)) return {status:'skipped'}
      const old=row(obj.id)
      if((old?.revision??0)!==q.expectedVersion) return {status:'conflict'}
      if(!old) return commit(obj,null,q.plan,true,reviewAt)
      if(old.pending) return {status:'review_required',revision:old.revision}
      const why=reasons(JSON.parse(old.baseline),q.plan)
      if(!why.length) return commit(obj,old,q.plan,false,reviewAt)
      const versions=q.plan.resources.map(x=>catalog.byId(x).version)
      sql('UPDATE study_plans SET pending=?,revision=revision+1 WHERE topic=?')
        .run(JSON.stringify({plan:q.plan,reasons:why,version:obj.version,versions,reviewAt}),obj.id)
      return {status:'review_required',reasons:why,revision:old.revision+1}
  }
  function decide(topic,revision,accept,allowed=()=>true) {
    z.boolean().parse(accept)
    return transaction(()=>{
      if(!allowed()) return {status:'skipped'}
      const obj=eligible(topic,'learning')
      const old=obj && row(obj.id)
      if(!old?.pending || old.revision!==n.parse(revision)) return {status:'conflict'}
      if(!accept) {
        sql('UPDATE study_plans SET pending=NULL,revision=revision+1 WHERE topic=?').run(obj.id)
        return {status:'declined',revision:revision+1}
      }
      const p=JSON.parse(old.pending)
      if(!planCurrent(sql,obj,p.version) || !policy.canStore('learning',obj.origin) ||
          p.plan.resources.some((x,i)=>!usable(obj,x) || eligible(x,'resource')?.version!==p.versions[i])) return {status:'stale_evidence'}
      return commit(obj,old,p.plan,true,p.reviewAt)
    })
  }
  // Evidence of needing help shortens the next interval. No automatic mastery
  // judgement from reading time or an unverified inference.
  function onProgress(item,adaptive) {
    const obj=catalog.find('learning',item.topic)
    const old=row(obj.id)
    // Refresh only automatic frequency proposals when new evidence arrives.
    if(adaptive?.route && old?.pending) {
      const p=JSON.parse(old.pending)
      if((p.reviewAt!==undefined || item.basis==='correction') &&
        p.reasons.length===1 && p.reasons[0]==='frequency' && JSON.stringify(p.plan.route)===old.route &&
        JSON.stringify(p.plan.resources)===old.resources) {
        sql('UPDATE study_plans SET pending=NULL WHERE topic=?').run(obj.id)
        old.pending=null
      }
    }
    if(adaptive?.route && !old?.pending) {
      const prior=old?unpack(old):null
      const resources=prior?.resources.filter(uid=>usable(obj,uid))??[]
      return applyProposal({topic:obj.uid,expectedVersion:old?.revision??0,sourceVersion:obj.version,
        plan:{route:item.course || !prior?adaptive.route:prior.route,resources,intervalDays:adaptive.intervalDays}},
        adaptive.nextReview?Date.parse(adaptive.nextReview):undefined)
    }
    if(item.assessment || item.course) return
    if(!old || old.pending || item.basis==='inference') return
    const p=unpack(old)
    p.resources=p.resources.filter(x=>usable(obj,x))
    if(item.assistance==='solution' || item.assistance==='hint') {
      const suggestions=sql(`SELECT o.uid FROM links l JOIN available o ON o.id=l.target
        WHERE l.subject=? AND l.predicate='uses' AND l.state='active' AND l.current=1
        ORDER BY l.object_id LIMIT 12`).all(obj.id)
      const next=suggestions.find(x=>!p.resources.includes(x.uid) && usable(obj,x.uid))
      if(next && p.resources.length<40) p.resources.push(next.uid)
    }
    if(item.assistance==='solution') p.intervalDays=Math.max(1,Math.ceil(p.intervalDays/2))
    else if(item.assistance==='hint') p.intervalDays=Math.max(1,p.intervalDays-1)
    else if(item.assistance==='none') p.intervalDays=Math.min(365,p.intervalDays+1)
    const first=p.route.indexOf(item.nextExercise)
    if(first>0 && first<p.route.length-1) p.route.unshift(...p.route.splice(first,1))
    applyProposal({topic:obj.uid,expectedVersion:old.revision,sourceVersion:obj.version,plan:p})
  }
  function onDate(obj,recompute) {
    if(obj.kind!=='learning') return
    const old=row(obj.id)
    if(!old || !policy.canStore('learning',obj.origin)) return
    const source=old.pending?JSON.parse(old.pending):sql(
      "SELECT json_extract(snapshot,'$.reviewAt') AS reviewAt,source_version AS version FROM plan_history h JOIN study_plans p USING(topic,revision) WHERE topic=?"
    ).get(obj.id)
    if(source?.reviewAt==null || !planCurrent(sql,obj,source.version)) return
    const plan=recompute()
    if(!plan.nextReview || Date.parse(plan.nextReview)===source.reviewAt && plan.intervalDays===old.interval_days) return
    onProgress({topic:obj.origin},plan)
  }
  return {onProgress,onDate,public:{read,propose,decide}}
}
