import {randomUUID} from 'node:crypto'
import {z} from 'zod'
import {hash} from './chapters.mjs'
import {task} from './understanding.mjs'
import {likelySensitive,recordingIntent} from '../core/privacy.mjs'

const minute=60000,hour=60*minute
const text=z.string().trim().min(1).max(1000).refine(s=>s.isWellFormed() &&
  recordingIntent(s)==='normal' && !likelySensitive(s) && !/\p{Cc}/u.test(s.replaceAll('\n','')))
export const preparedExercise=z.object({question:text,hint:text,secondHint:text,solution:text,change:text}).strict()
export const digest=s=>hash(s.normalize('NFKC').replace(/\s+/gu,''))
export function prepLimit(rate) {
  if(rate?.limitId!=='codex' || rate.spendControlReached || rate.rateLimitReachedType) return 0
  const windows=[rate.primary,rate.secondary].map(w=>w?.usedPercent)
  if(!windows.every(n=>Number.isFinite(n) && n>=0 && n<=100)) return 0
  const used=Math.max(...windows)
  return used>=90?0:used>=75?1:2
}

export function preparation({sql,transaction,view},catalog,policy,api) {
  const get=topic=>sql('SELECT * FROM lesson_jobs WHERE topic=?').get(topic)
  function context(topic) {
    const obj=catalog.find('learning',topic)
    if(!obj || !policy.canStore('learning',topic) || !policy.canUse('learning',topic,'external') ||
        ![undefined,'ordinary'].includes(policy.guard.level(obj.id))) return
    const progress=api.resume({topic})
    if(!progress.version || progress.inProgress || progress.needsCheck || progress.schedule?.pending) return
    const lesson=api.guide({topic,minutes:8,lesson:{mode:'practice'}})
    if(lesson.status!=='ready' || lesson.materials?.length || lesson.preparation?.unfamiliar ||
      progress.sources?.length || lesson.action==='rest') return
    // No answers, raw history, references or schedule leave the workspace.
    const skill=lesson.preparation.bridge && lesson.preparation.component?.name
    const packet={node:lesson.node,action:lesson.action,goal:lesson.goal,probe:lesson.targetProbe,
      bridge:lesson.preparation.bridge,
      prerequisite:lesson.preparation.integrate?.node,
      difficulty:({polarity:'改变正负端，检验极性与电位差',direction:'换参考方向核对实际方向',
        units:'变换量纲相同的单位',reference:'更换参考点，区分绝对量与差值',
        condition:'改变一个适用前提',balance:'检查流入、流出和积累的关系',
        sign:'核对代数符号',knownUnknown:'交换已知量和待求量'})[lesson.difficulty??lesson.preparation.integrate?.difficulty],
      component:skill && skill.length<=40 && !progress.attempt.includes(skill) && !progress.exercise?.includes(skill)
        && !/[\p{Cc}@=：:]/u.test(skill)?skill:undefined,
      error:lesson.evidence?.error??lesson.preparation.prior?.kind,help:lesson.evidence?.assistance,
      review:lesson.review?.instruction??lesson.preparation.check,combineWith:lesson.combineWith}
    const key=hash(JSON.stringify([packet,lesson.version,lesson.evidence,lesson.missing,
      lesson.preparation.requirements,lesson.preparation.prior,lesson.reviewAt]))
    return {version:progress.version,key,packet,next:progress.nextExercise,release:Date.parse(lesson.reviewAt)||0}
  }
  function valid(row) {
    if(!row || row.epoch!==policy.guard.epoch() || row.expires<=Date.now()) return
    const c=context(row.topic)
    if(c && c.version===row.version && c.key===row.signature) return c
  }
  function enqueue(topic) {
    return transaction(()=>{
      const now=Date.now()
      sql('DELETE FROM lesson_jobs WHERE expires<=?').run(now)
      const c=context(topic)
      if(!c) return {status:'skip'}
      const old=get(topic)
      if(old?.signature===c.key && old.epoch===policy.guard.epoch())
        return {status:old.state==='ready' && c.release>now?'waiting':old.state}
      if(sql("SELECT 1 FROM lesson_jobs WHERE state IN ('queued','running') LIMIT 1").get()) return {status:'busy'}
      const token=randomUUID()
      sql("INSERT OR REPLACE INTO lesson_jobs VALUES(?,?,?,?,?,?,'queued',NULL)")
        .run(topic,c.version,token,policy.guard.epoch(),c.key,now+5*minute)
      return {status:'queued',token}
    })
  }
  function claim(token) {
    return transaction(()=>{
      const row=sql("SELECT * FROM lesson_jobs WHERE token=? AND state='queued'").get(token)
      const c=valid(row)
      if(!c) return
      sql("UPDATE lesson_jobs SET state='running' WHERE token=?").run(token)
      return c.packet
    })
  }
  function spend(token,rate) {
    return transaction(()=>{
      const row=sql("SELECT * FROM lesson_jobs WHERE token=? AND state='running'").get(token)
      if(!valid(row)) return false
      const now=Date.now()
      sql('DELETE FROM lesson_spend WHERE started<=?').run(now-5*hour)
      if(sql('SELECT count(*) n FROM lesson_spend').get().n>=prepLimit(rate)) return false
      return !!sql('INSERT OR IGNORE INTO lesson_spend VALUES(?,?)').run(token,now).changes
    })
  }
  function finish(token,output,reason='failed') {
    return transaction(()=>{
      const row=sql("SELECT * FROM lesson_jobs WHERE token=? AND state IN ('queued','running')").get(token)
      const c=valid(row)
      if(!c) {
        if(row) sql('DELETE FROM lesson_jobs WHERE token=?').run(token)
        return 'stale'
      }
      let state=reason==='quota'?'quota':'failed',body=null
      if(output && sql('SELECT 1 FROM lesson_spend WHERE token=?').get(token)){
        state='invalid'
        const parsed=preparedExercise.safeParse(output)
        if(parsed.success) {
          const {question,hint,secondHint,solution,change}=parsed.data
          const candidate={node:c.packet.node,action:c.packet.action,version:c.version,question,change}
          if(change.length<=180 && new Set([question,hint,secondHint,solution].map(digest)).size===4 &&
            ![question,hint,secondHint].some(s=>s.includes(solution)) && task(question) && task(question)!==task(c.next) &&
            api.guide({topic:row.topic,minutes:8,lesson:{mode:'practice',candidate}}).status==='checked') {
            body=JSON.stringify(parsed.data)
            state='ready'
          }
        }
      }
      sql('UPDATE lesson_jobs SET state=?,result=?,expires=? WHERE token=?')
        .run(state,body,body?Math.max(Date.now(),c.release)+24*hour:Date.now()+5*minute,token)
      return state
    })
  }
  function read(topic,part='question',expected) {
    if(!['question','hint','secondHint','solution'].includes(part)) return {status:'skip'}
    return (part==='question'?view:transaction)(()=>{
      const row=get(topic)
      const c=valid(row)
      if(!c) return {status:'empty'}
      if(row.state!=='ready') return {status:row.state}
      if(c.release>Date.now()) return {status:'waiting',reviewAt:new Date(c.release).toISOString()}
      const material=JSON.parse(row.result)
      if(expected && (expected.version!==row.version || expected.question!==material.question)) return {status:'empty'}
      const key=digest(material.question)
      if(part!=='question') sql(`INSERT INTO lesson_help VALUES(?,?,?,?)
        ON CONFLICT(topic,digest) DO UPDATE SET help=excluded.help WHERE lesson_help.help!='solution'`)
        .run(topic,row.version,key,part==='solution'?'solution':'hint')
      const assistance=sql('SELECT help FROM lesson_help WHERE topic=? AND digest=?').get(topic,key)?.help??'none'
      return {status:'ready',node:c.packet.node,version:c.version,assistance,text:material[part],
        ...(c.packet.probe?{targetProbe:c.packet.probe}:{})}
    })
  }
  return {enqueue,claim,spend,finish,read,cancel:topic=>transaction(()=>sql('DELETE FROM lesson_jobs WHERE topic=?').run(topic).changes)}
}
