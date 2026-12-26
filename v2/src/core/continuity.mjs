import { z } from 'zod'

const name=z.string().trim().min(1).max(120)

// Narrow hints for routing only. Free-form requests stay with the assistant.
export function learningOpening(text) {
  const s=text.trim()
  if(/^(?:继续|接着)(?:学习|学)(?:吧)?(?=[，,。！!？?]|$)/u.test(s)) return {resume:true,exercise:true}
  if(/^(?:继续|接着)(?:吧|学习|学)?[。！!？?]?$/u.test(s)) return {resume:true}
  if(/^(?:(?:继续|接着|回到)(?:做|练)?)?(?:上一题|下一题|上次那题|上次的练习|上次的进度)(?:吧|[。！!？?，,]|$)/u.test(s))
    return {resume:true,exercise:true}
  const named=/^(继续学习|继续学|接着学|继续|我想学习?|想学习?|复习|学习|练习)\s*([\p{L}\p{N}_+#.\- ]{1,120}?)(?:[。！!？?，,]|$)/u.exec(s)
  const topic=named?.[2].trim()
  if(!topic || ['吧','上次','聊','之前的','一下'].includes(topic)) return {}
  return {resume:true,topic,explicit:named[1]!=='继续'||/^继续\s/u.test(s)}
}
// Match only a foreground change delivered by an authorized host. No OS access,
// background timer, fuzzy inference from the user's raw title or durable telemetry.
export function matchEnvironment(event,rules) {
  if(!event || event.authorized!==true) return []
  const matches=new Set()
  for(const rule of z.array(z.object({
    app:name,topic:name,field:z.enum(['file','title']),contains:name
  }).strict()).max(64).parse(rules)) {
    if(event.app!==rule.app) continue
    const value=event[rule.field]
    if(typeof value==='string' && value.slice(0,512).normalize('NFKC').toLowerCase()
        .includes(rule.contains.normalize('NFKC').toLowerCase())) matches.add(rule.topic)
    if(matches.size===8) break
  }
  return [...matches]
}
// The host supplies already-authorized signals. No window polling, raw title
// persistence, or implicit permission to read files.
export function chooseTopic(input={}) {
  const q=z.object({explicit:name.optional(),active:name.optional(),interrupted:name.optional(),
    recent:name.optional(),goal:name.optional(),environment:z.array(name).max(8).default([]),
    consequential:z.boolean().default(false)}).strict().parse(input)
  for(const via of ['explicit','active']) if(q[via]) return {via,topic:q[via]}
  const unique=[...new Set(q.environment)]
  if(unique.length===1) return {via:'environment',topic:unique[0]}
  if(unique.length>1 && q.consequential) return {via:'clarify',choices:unique.slice(0,3)}
  for(const via of ['interrupted','recent','goal']) if(q[via]) return {via,topic:q[via]}
  return {via:'empty'}
}
