import {z} from 'zod'
import {understanding,teaching} from './understanding.mjs'
import {assessments,validSteps,historyReader} from './steps.mjs'
import {lessonInput} from './lesson.mjs'
import {coverage,priorities} from './coverage.mjs'
import {recordingIntent,likelySensitive} from '../core/privacy.mjs'

const line=z.string().trim().min(1).max(180).refine(s=>recordingIntent(s)==='normal' && !likelySensitive(s))
const name=line.refine(s=>s.length<=80)
const source=z.object({title:line,url:z.string().url().max(600).refine(s=>{
  try {
    const u=new URL(s)
    return u.protocol==='https:' && !u.username && !u.password && !u.port &&
      /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) && !u.hostname.endsWith('.local') &&
      !/[?&](token|key|password|auth|signature)=/i.test(s) && recordingIntent(s)==='normal' && !likelySensitive(s)
  } catch {return false}
}),kind:z.enum(['official','academic','other']),scope:line,checked:z.string().date(),finding:line,
  document:z.enum(['notice','syllabus','other']).optional(),opened:z.boolean().optional(),
  locator:line.optional(),issue:z.enum(['unreachable','conflict','superseded','excerpt']).optional()}).strict()
const node=z.object({name,requires:z.array(name).max(12).default([]),source:z.number().int().min(0).optional()}).strict()
export function ordered(nodes) {
  const byName=new Map(nodes.map(n=>[n.name,n]))
  if(byName.size!==nodes.length) return
  const path=new Set(),out=new Map()
  function visit(key) {
    if(out.has(key)) return true
    const n=byName.get(key)
    if(!n || path.has(key)) return false
    path.add(key)
    if(!n.requires.every(visit)) return false
    path.delete(key)
    out.set(key,n)
    return true
  }
  if(nodes.every(n=>visit(n.name))) return [...out.values()]
}
const requirement=z.object({name:line,locator:line,source:z.number().int().nonnegative(),
  nodes:z.array(name).max(16)}).strict()
export const course=z.object({scope:line,sources:z.array(source).max(12),nodes:z.array(node).min(1).max(64),
  requirements:z.array(requirement).min(1).max(256).optional()})
  .strict().refine(c=>!!ordered(c.nodes) && c.nodes.every(n=>n.source===undefined || n.source<c.sources.length) &&
    (!c.requirements || (new Set(c.requirements.map(r=>r.name)).size===c.requirements.length &&
      c.requirements.every(r=>c.sources[r.source]?.document==='syllabus' && new Set(r.nodes).size===r.nodes.length &&
        r.nodes.every(k=>c.nodes.some(n=>n.name===k))))) &&
    new Set(c.sources.map(s=>s.url)).size===c.sources.length,'Invalid prerequisites or sources')
export const assessment=z.object({node:name,result:z.enum(['correct','partial','incorrect','uncertain']),
  difficulty:z.enum(['polarity','direction','units','reference','condition','balance','sign','knownUnknown']).optional(),
  component:name.optional(),
  assistedAt:line.optional(),explanation:z.string().trim().min(1).max(600)
    .refine(s=>recordingIntent(s)==='normal' && !likelySensitive(s)).optional(),
  assistance:z.enum(['none','hint','solution','unknown']).optional(),blockedBy:name.optional(),
  combines:z.array(name).min(1).max(3).optional(),
  probe:z.enum(['routine','explain','transfer','recall','explore']).optional(),
  support:line.optional(),change:line.optional(),error:z.enum(['slip','concept','boundary']).optional(),
  replaces:z.number().int().positive().safe().optional()}).strict()
const sample=z.string().trim().min(1).max(2000).refine(s=>recordingIntent(s)==='normal' && !likelySensitive(s))
export const guideInput=z.object({topic:line.refine(s=>s.length<=120),draft:course.optional(),
  preview:z.object({expectedVersion:z.number().int().positive().safe(),exercise:sample.optional(),attempt:sample,
    basis:z.enum(['observed','self_report']),assistance:z.enum(['none','hint','solution','unknown']),
    assessment,steps:z.array(assessment).min(1).max(3).optional()}).strict().optional(),
  lesson:lessonInput.optional(),
  minutes:z.number().int().min(1).max(720).optional(),energy:z.enum(['low','normal','high']).optional(),
  today:z.boolean().default(false),exam:z.boolean().default(false)}).strict()

export function latestCourse(sql,topic) {
  return sql("SELECT version,json_extract(payload,'$.course') data FROM revisions WHERE topic=? AND json_type(payload,'$.course')='object' ORDER BY version DESC LIMIT 1").get(topic)
}
export function selectedFocus(sql,topic,allowed,current) {
  const pick=sql("SELECT version,json_extract(payload,'$.continueWith') node FROM revisions WHERE topic=? AND json_type(payload,'$.continueWith') IS NOT NULL ORDER BY version DESC LIMIT 1").get(topic)
  if(!pick?.node || !allowed(pick.version)) return
  const course=current??sql("SELECT version FROM revisions WHERE topic=? AND json_type(payload,'$.course')='object' ORDER BY version DESC LIMIT 1").get(topic)
  if(course && pick.version>=course.version && allowed(course.version)) return {node:pick.node,version:pick.version}
}
export function acceptable(sql,item,allowed) {
  if(!item.assessment && item.continueWith===undefined) return !item.steps
  const current=latestCourse(sql,item.topic)
  const c=item.course??(current && allowed(current.version) && JSON.parse(current.data))
  if(item.continueWith!==undefined && (!c || item.basis==='inference' || item.inProgress || item.returnToDraft ||
      (item.continueWith!==false && !c.nodes.some(n=>n.name===item.continueWith)))) return false
  if(!item.assessment) return !item.steps
  if(!c || !validSteps(item,c.nodes)) return false
  for(const a of assessments(item)) if(a.replaces) {
    const row=sql("SELECT payload FROM revisions WHERE topic=? AND version=?").get(item.topic,a.replaces)
    if(item.basis!=='correction' || !row || !allowed(a.replaces) ||
      !assessments(JSON.parse(row.payload)).some(x=>x.node===a.node)) return false
  }
  return true
}

const day=86400000
function rank(s,scope,now,grid) {
  const url=new URL(s.url)
  const host=url.hostname
  const age=now-Date.parse(s.checked)
  const fresh=age>=-day && age<=30*day && s.scope===scope
  const primary=s.kind==='official' && (grid?/(^|\.)sgcc\.com\.cn$/.test(host):/\.(gov\.cn|edu\.cn|gov|edu)$/.test(host))
  const tier=!fresh || s.issue?'recheck':primary?'primary':s.kind==='academic'?'reference':'lead'
  const reason=s.issue??(!fresh?'scopeOrDate':!primary?'secondary':!s.opened?'unopened':
    !s.locator?'noLocator':url.pathname==='/' && !/^#\/.+/.test(url.hash)?'landingPage':undefined)
  return {...s,host,tier,reason,usable:!reason}
}

// Keep one topic's derived judgments per connection, never raw submissions.
// total_changes sees local writes, data_version sees commits by other clients.
const summaries=new WeakMap()
function judgments(sql,q,nodes,now,history,reuse) {
  const compute=()=>nodes.map(n=>understanding(history(n.name),now))
  if(!reuse || q.preview || q.draft) return compute()
  const generation=sql('PRAGMA data_version').get().data_version
  const writes=sql('SELECT total_changes() AS n').get().n
  const saved=summaries.get(sql)
  if(saved?.topic===q.topic && saved.generation===generation && saved.writes===writes && now>=saved.at) {
    const states=structuredClone(saved.states)
    for(const s of states) if(s.reviewAt) s.due=now>=Date.parse(s.reviewAt)
    return states
  }
  summaries.delete(sql)
  const states=compute()
  if(history.reusable()) summaries.set(sql,{topic:q.topic,generation,writes,at:now,states:structuredClone(states)})
  return states
}
// Share only the derived duration with optional review offers. No task names or profile excerpts.
export function studyWindow(q,services,now){
  const date=new Date(now-new Date(now).getTimezoneOffset()*60000).toISOString().slice(0,10)
  const tasks=q.today&&services?services.daily.find({category:'task',day:date,limit:20}).items??[]:[]
  const hints=q.today&&services?services.profile.forQuestion('安排今天的学习',q.topic)
    .filter(x=>!x.verify && (x.scope!=='日程'||['可用时间','精力'].includes(x.facet))):[]
  const time=hints.find(x=>x.facet==='可用时间')?.statement??''
  const span=/(半|\d{1,3})\s*(小时|分钟)/.exec(time)
  const available=span?(span[1]==='半'?0.5:Number(span[1]))*(span[2]==='小时'?60:1):25
  const minutes=q.minutes??(/没空|没时间/.test(time)?0:Math.floor(available))
  const low=q.energy?q.energy==='low':hints.some(x=>x.facet==='精力' && /很累|有点累|疲惫|没什么精神/.test(x.statement))
  return {budget:Math.min(minutes,low?8:tasks.length>=3?12:25),dueTasks:tasks.length,hints}
}
export function guidance(sql,q,allowed,services,now=Date.now(),history=historyReader(sql,q.topic,now,allowed,q.preview),reuse=false) {
  const current=latestCourse(sql,q.topic)
  if(current && !allowed(current.version)) return {status:'skipped'}
  const c=q.draft??(current && JSON.parse(current.data))
  const scope=c?.scope??q.topic
  const grid=/国家电网|国网/.test(q.topic+scope)
  const sources=(c?.sources??[]).map((s,index)=>({...rank(s,scope,now,grid),index}))
  const required=grid?['notice','syllabus']:['syllabus']
  const conflicts=required.filter(doc=>sources.some(s=>s.document===doc && s.scope===scope && s.issue==='conflict'))
  const missing=required.filter(doc=>conflicts.includes(doc) || !sources.some(s=>s.usable && s.document===doc))
  const clarify=[]
  if(!/20\d\d/.test(scope)) clarify.push('year')
  if(grid && !/批/.test(scope)) clarify.push('batch')
  if(grid && !/本科|硕士|研究生|博士|专科/.test(scope)) clarify.push('degree')
  const publicName=grid?['国家电网',...scope.match(/20\d\d年?|第?[一二三123]批|电工类|本科|硕士|研究生|博士|专科/g)??[]].join(' '):scope
  const research=q.exam && (missing.length || clarify.length)?
    {queries:missing.map(doc=>publicName+(grid?' site:sgcc.com.cn':'')+(doc==='notice'?' 招聘公告':' 考试大纲 附件')),
      missing,clarify,conflicts,fallback:publicName+' site:edu.cn 公告 原文 来源',requirements:'unverified'}:undefined
  if(!c) return {research,action:'prepare',courseVersion:0}
  const sorted=ordered(c.nodes)
  const states=judgments(sql,q,sorted,now,history,reuse)
  const nodes=sorted.map((n,i)=>({...n,...states[i],
    ...(q.exam?{scopeEvidence:!research && sources[n.source]?.usable && sources[n.source].document==='syllabus'?'located':'provisional'}:{})}))
  const established=new Set(),ready=new Set(),choices=[]
  for(const n of nodes) {
    const waiting=n.requires.filter(k=>!established.has(k))
    n.canStart=!waiting.length
    if(waiting.length) {
      n.waitingFor=waiting
      continue
    }
    // Due dates affect priority, not the evidence already earned.
    const applied=['demonstrated','retained'].includes(n.state)
    if(applied) established.add(n.name)
    if(n.requires.some(k=>!ready.has(k))) {
      n.reviewFirst=true
      continue
    }
    if(applied && !n.due) ready.add(n.name)
    else choices.push(n)
  }
  const report=coverage(c,sources,nodes,!missing.length && !clarify.length,established)
  if(q.exam && report) for(const r of report.items) if(r.located)
    for(const part of r.parts) nodes.find(n=>n.name===part.node).scopeEvidence='located'
  const queue=priorities(choices,report)
  // Keep tomorrow's exercise out of today's teaching queue.
  const upcoming=nodes.filter(n=>n.reviewAt && n.canStart && !n.reviewFirst)
    .sort((a,b)=>a.reviewAt.localeCompare(b.reviewAt))[0]
  const due=upcoming?.reviewAt
  // A selection only applies to the course revision where it was made. Do not
  // fall back to an older preference when the latest decision is inaccessible.
  const pick=!q.draft && current && selectedFocus(sql,q.topic,allowed,current)
  const selected=pick && nodes.find(n=>n.name===pick.node)
  const continuing=selected && !['demonstrated','retained'].includes(selected.state)?selected:undefined
  const requested=q.lesson?.mode==='review'?undefined:q.lesson?.focus?nodes.find(n=>n.name===q.lesson.focus):continuing
  const next=requested ?? choices.find(n=>n.name===queue[0]?.node) ??
    (services?.prepareAhead && Date.parse(due)<=now+day?upcoming:undefined)
  const {budget,dueTasks,hints}=studyWindow(q,services,now)
  const action=!next?'rest':!budget?'rest':['demonstrated','retained'].includes(next.state)?'recall':
    ({unknown:'diagnose',checkReason:'explain',checkStep:'selfCheck',checkBoundary:'boundary',guided:'fadeHints',rebuild:'workedExample',checkTransfer:'variation'})[next.state]
  const lesson=teaching(action,budget)
  if(action==='variation' && budget>10 && next.requires.length)
    lesson.combineWith=next.requires.slice(0,3)
  return {courseVersion:q.draft?null:current.version,scope,research,
    ...(continuing?{continuation:{node:continuing.name,version:pick.version}}:{}),
    ...(report?{coverage:report}:{}),queue,
    sources:sources.sort((a,b)=>Number(b.usable)-Number(a.usable) ||
      ['primary','reference','lead','recheck'].indexOf(a.tier)-['primary','reference','lead','recheck'].indexOf(b.tier)),
    nodes,action,teaching:lesson,next:next?.name,minutes:action==='rest'?0:budget,nextReview:due,reviewNode:upcoming?.name,
    ...(q.today && services?{dueTasks,hints}:{}),
    route:nodes.map(n=>n.name),intervalDays:upcoming?.review.days??1}
}
