import {z} from 'zod'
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
  document:z.enum(['notice','syllabus','other']).optional(),opened:z.boolean().optional()}).strict()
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
export const course=z.object({scope:line,sources:z.array(source).max(12),nodes:z.array(node).min(1).max(64)})
  .strict().refine(c=>!!ordered(c.nodes) && c.nodes.every(n=>n.source===undefined || n.source<c.sources.length) &&
    new Set(c.sources.map(s=>s.url)).size===c.sources.length,'Invalid prerequisites or sources')
export const assessment=z.object({node:name,result:z.enum(['correct','partial','incorrect','uncertain']),
  replaces:z.number().int().positive().safe().optional()}).strict()
export const guideInput=z.object({topic:line.refine(s=>s.length<=120),draft:course.optional(),
  minutes:z.number().int().min(1).max(720).optional(),energy:z.enum(['low','normal','high']).optional(),
  today:z.boolean().default(false),exam:z.boolean().default(false)}).strict()

export function latestCourse(sql,topic) {
  return sql("SELECT version,json_extract(payload,'$.course') data FROM revisions WHERE topic=? AND json_type(payload,'$.course')='object' ORDER BY version DESC LIMIT 1").get(topic)
}
export function acceptable(sql,item,allowed) {
  const a=item.assessment
  if(!a) return true
  const current=latestCourse(sql,item.topic)
  const c=item.course??(current && allowed(current.version) && JSON.parse(current.data))
  if(!c || !c.nodes.some(n=>n.name===a.node)) return false
  if(a.replaces) {
    const row=sql("SELECT json_extract(payload,'$.assessment.node') node FROM revisions WHERE topic=? AND version=?").get(item.topic,a.replaces)
    if(item.basis!=='correction' || row?.node!==a.node || !allowed(a.replaces)) return false
  }
  return true
}

const day=86400000
function rank(s,scope,now) {
  const host=new URL(s.url).hostname
  const age=now-Date.parse(s.checked)
  const fresh=age>=-day && age<=30*day && s.scope===scope
  const grid=/国家电网|国网/.test(scope)
  const primary=s.kind==='official' && (grid?/(^|\.)sgcc\.com\.cn$/.test(host):/\.(gov\.cn|edu\.cn|gov|edu)$/.test(host))
  const tier=!fresh?'recheck':primary?'primary':s.kind==='academic'?'reference':'lead'
  return {...s,host,tier}
}

function mastery(rows,now) {
  const excluded=new Set(),events=[]
  for(const r of rows) {
    const p=JSON.parse(r.payload)
    if(p.assessment.replaces) excluded.add(p.assessment.replaces)
    if(excluded.has(r.version) || p.basis==='inference') continue
    const independent=p.basis==='observed' && p.assistance==='none' && p.assessment.result==='correct' && !!p.exercise
    events.push({version:r.version,at:Date.parse(r.created_at),independent,exercise:p.exercise,
      result:p.assessment.result,help:p.assistance})
  }
  const last=events[0]
  if(!last) return {state:'unknown'}
  const confirmed=last.independent && events[1]?.independent && events[1].exercise!==last.exercise
  const state=confirmed?'demonstrated':last.independent?'checkTransfer':
    last.result==='incorrect'||last.help==='solution'?'rebuild':'guided'
  const days=confirmed?4:1
  const due=last.at+days*day
  return {state,evidence:events.slice(0,2).map(e=>e.version),reviewAt:new Date(due).toISOString(),due:now>=due}
}

export function guidance(sql,q,allowed,services,now=Date.now()) {
  const current=latestCourse(sql,q.topic)
  if(current && !allowed(current.version)) return {status:'skipped'}
  const c=q.draft??(current && JSON.parse(current.data))
  const scope=c?.scope??q.topic
  const sources=(c?.sources??[]).map((s,index)=>({...rank(s,scope,now),index}))
  const required=/国家电网|国网/.test(scope)?['notice','syllabus']:['syllabus']
  const missing=required.filter(doc=>!sources.some(s=>s.tier==='primary' && s.opened && s.document===doc &&
    new URL(s.url).pathname!=='/'))
  const research=q.exam && (missing.length || !/20\d\d/.test(scope))?
    {queries:[scope+' 招聘公告 官网',scope+' 考试大纲 官方 附件'],missing,
      fallback:scope+' site:edu.cn 公告 原文 来源',requirements:'unverified'}:undefined
  if(!c) return {research,action:'prepare',courseVersion:0}
  const history=sql("SELECT version,payload,created_at FROM revisions WHERE topic=? AND json_type(payload,'$.assessment')='object' AND json_extract(payload,'$.assessment.node')=? ORDER BY version DESC LIMIT 12")
  const nodes=ordered(c.nodes).map(n=>({...n,...mastery(history.all(q.topic,n.name).filter(r=>allowed(r.version)),now)}))
  const ready=new Set(),choices=[]
  for(const n of nodes) {
    if(!n.requires.every(k=>ready.has(k))) continue
    if(n.state==='demonstrated' && !n.due) ready.add(n.name)
    else choices.push(n)
  }
  const next=choices.find(n=>n.due)??choices[0]
  const dayKey=new Date(now-new Date(now).getTimezoneOffset()*60000).toISOString().slice(0,10)
  const tasks=q.today && services?services.daily.find({category:'task',day:dayKey,limit:20}).items??[]:[]
  const hints=q.today && services?services.profile.forQuestion('安排今天的学习',q.topic)
    .filter(x=>!x.verify && (x.scope!=='日程' || ['可用时间','精力'].includes(x.facet))):[]
  const time=hints.find(x=>x.facet==='可用时间')?.statement??''
  const span=/(半|\d{1,3})\s*(小时|分钟)/.exec(time)
  const available=span?(span[1]==='半'?0.5:Number(span[1]))*(span[2]==='小时'?60:1):25
  const minutes=q.minutes??(/没空|没时间/.test(time)?0:Math.floor(available))
  const low=q.energy?q.energy==='low':hints.some(x=>x.facet==='精力' && /很累|有点累|疲惫|没什么精神/.test(x.statement))
  const budget=Math.min(minutes,low?8:tasks.length>=3?12:25)
  const action=!next?'rest':!budget?'rest':next.due && next.state==='demonstrated'?'recall':
    ({unknown:'diagnose',guided:'fadeHints',rebuild:'workedExample',checkTransfer:'variation'})[next.state]
  const due=nodes.filter(n=>n.reviewAt).map(n=>n.reviewAt).sort()[0]
  return {courseVersion:q.draft?null:current.version,scope,research,
    sources:sources.sort((a,b)=>['primary','reference','lead','recheck'].indexOf(a.tier)-['primary','reference','lead','recheck'].indexOf(b.tier)),
    nodes,action,next:next?.name,minutes:action==='rest'?0:budget,nextReview:due,
    ...(q.today && services?{dueTasks:tasks.length,hints}:{}),
    route:nodes.map(n=>n.name),intervalDays:due?Math.max(1,Math.ceil((Date.parse(due)-now)/day)):1}
}
