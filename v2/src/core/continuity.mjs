import { z } from 'zod'

const name=z.string().trim().min(1).max(120)

// A visible lesson is only a fallback. General planning may span both domains.
export function dailyTurn(text,following=false){
  const s=text.trim()
  if(/(?:一起|结合|兼顾|统筹|综合).*(学习|复习|生活|待办)|(?:学习|复习).*(?:一起|结合|兼顾|统筹|综合)/.test(s))return false
  if(/^(?:先|暂时)?(?:不聊学习|说点生活上的事|切到生活|生活方面|生活区|只看生活)/.test(s))return true
  if(/这道题|错题|解题思路|教材|学习进度|学习笔记/.test(s)&&!/提醒我|待办|日程/.test(s))return false
  if(/提醒我|(?:添加|新建|新增|取消|删除|修改|查看|查一下|看看|列出|还有哪些|有什么|还有什么|我的|今天的?|明天的?)(?:一下|我的|今天的?|明天的?)?(?:生活)?(?:待办|日程|闹钟|提醒)|(?:帮我|给我)(?:记下|记一下|记个|记一笔)|(?:待办|日程|提醒).{0,10}(?:改到|改成|取消|完成|推迟)/.test(s))return true
  if(/学习|练习|教材|习题|这道题|题图|刚才那题|复习|讲解|继续学|备考/.test(s))return false
  if(/快递|取件单|购物小票|外卖订单/.test(s))return true
  if(following&&/^(?:那|那么|所以|等等|刚才说的)?(?:它|这张|这个|上面那个|另一个|那个|那张|左边的|右边的)/.test(s))return true
  if(/(?:上次|之前|刚才|昨天|前天|当时).*(?:快递|买菜|房租|账单|订票|酒店|待办|日程|提醒)/.test(s))return true
  return /^(?:我想|我得|我准备|我要|帮我|今天|明天|晚上|中午|今晚|周末|下班后|早上|去|要|先)*(?:买菜|取快递|拿快递|寄快递|交房租|交水费|交电费|买东西|做饭|吃什么|吃点什么|订票|订酒店|安排旅行)/.test(s)||
    (following&&/^(?:那就|那|还是|把它|帮我)?(?:改到|改成|换成|推迟|提前|取消|再加|再记|标记完成|也提醒|不用提醒|就这个|第二个|第一个|还有别的)/.test(s))
}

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
