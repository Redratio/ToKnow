// The archived table is the replay format. Only numeric limits travel back from the panel.
const header='| 方案 | 报价（元） | 附加（元） | 合计（元） | 交期（天） |'
const validCash=n=>Number.isFinite(n)&&n>=0&&n<=1e8&&Math.round(n*100)/100===n
const validDays=n=>Number.isInteger(n)&&n>=1&&n<=3650
const cents=n=>Math.round(n*100)
export const validLimits=(budget,days)=>validCash(budget)&&budget>0&&validDays(days)
export function evaluate(offers,budget,days){
  if(!offers||!validLimits(budget,days))return
  const rows=offers.rows.map(([name,price,extra,lead])=>{
    const cost=cents(price)+cents(extra)
    return {name,price,extra,lead,total:cost/100,margin:(cents(budget)-cost)/100,slack:days-lead}
  })
  // Compare shortfalls only within each unit. Never invent an exchange rate for a day.
  const gaps=rows.map(r=>({name:r.name,extraBudget:Math.max(0,-r.margin),extraDays:Math.max(0,-r.slack)}))
  const tradeoffs=gaps.some(g=>!g.extraBudget&&!g.extraDays)?undefined:gaps.filter(g=>!gaps.some(other=>
    other.extraBudget<=g.extraBudget&&other.extraDays<=g.extraDays&&
    (other.extraBudget<g.extraBudget||other.extraDays<g.extraDays)))
  return {view:'offers',original:[offers.budget,offers.days],budget,days,rows,tradeoffs}
}
function check(source,budget,days,rows){
  if(!validLimits(budget,days)||!Array.isArray(rows)||rows.length<2||rows.length>8)return
  const names=new Set()
  const blocks=source.split(/[；;。\n]/)
  for(const row of rows){
    if(!Array.isArray(row)||row.length!==4)return
    const [name,price,extra,lead]=row
    if(typeof name!=='string'||!/^[\p{L}\d_-]{1,18}$/u.test(name)||names.has(name)||
      !validCash(price)||!validCash(extra)||!validDays(lead))return
    names.add(name)
    const hits=blocks.filter(s=>s.includes(name))
    if(hits.length!==1||/折扣|优惠|减免|返现|每台|单价|起步|另议|待定|约\s*\d|[~～至]\s*\d|\d[-–,]\d/.test(hits[0]))return
    const values=unit=>Array.from(hits[0].matchAll(new RegExp('(?<![.\\d+\\-])(\\d+(?:\\.\\d+)?)\\s*'+unit,'gu')),m=>Number(m[1]))
    const money=values('元'),time=values('天')
    if(time.length!==1||time[0]!==lead||money[0]!==price||(money[1]??0)!==extra||money.length>2||
      (extra&&!/(?:另[加收付计]|加收|外加|另需|另有|[+＋])/.test(hits[0])))return
  }
  const quoted=blocks.filter(s=>/\d\s*元/.test(s)&&/\d\s*天/.test(s)&&!/(?:预算|上限)/.test(s))
  if(quoted.some(s=>![...names].some(n=>s.includes(n)))||quoted.length!==rows.length)return
  return {budget,days,rows}
}
export function renderOffers(source,data,limits){
  const o=check(source,data?.budget,data?.days,data?.rows)
  if(!o)return
  const context=limits.split(/[；;。\n]/).filter(s=>!o.rows.some(([name])=>s.includes(name))).join('\n')
  const supports=(value,unit)=>Array.from(context.matchAll(new RegExp('(?<![.\\d,])(\\d+(?:\\.\\d+)?)\\s*'+unit,'gu')),m=>Number(m[1])).includes(value)
  if(!supports(o.budget,'元')||!supports(o.days,'天'))return
  const rows=evaluate(o,o.budget,o.days).rows
  return ['试算上限 · '+o.budget+' 元 / '+o.days+' 天',header,'|---|---:|---:|---:|---:|',
    ...rows.map(r=>'| '+[r.name,r.price,r.extra,r.total,r.lead].join(' | ')+' |')].join('\n')
}
export function offersFrom(prompt,answer){
  if(!answer?.includes(header))return
  const lines=answer.slice(answer.lastIndexOf('试算上限 · ')).trim().split('\n')
  const m=/^试算上限 · ([\d.]+) 元 \/ (\d+) 天$/.exec(lines[0])
  if(!m||lines[1]!==header||lines.length>11)return
  const rows=lines.slice(3).map(s=>{
    const [,name,p,x,total,d]=s.split('|').map(t=>t.trim())
    if(!p||!x||!total||!d||(cents(+p)+cents(+x))/100!==+total)return null
    return [name,+p,+x,+d]
  })
  return check(prompt,+m[1],+m[2],rows)
}
