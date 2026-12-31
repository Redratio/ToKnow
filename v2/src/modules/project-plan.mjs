import {z} from 'zod'
import {teaching,teachingAction} from './understanding.mjs'

const minutes=z.number().int().min(0).max(1440)
export const limitsSchema=z.object({exam:z.string().date().optional(),daily:minutes.optional(),
  today:z.object({day:z.string().date(),minutes}).strict().optional()}).strict()
const dayMs=86400000
export function localDay(now){
  const d=new Date(now)
  return new Date(now-d.getTimezoneOffset()*60000).toISOString().slice(0,10)
}
// Only direct declarations, never a model prediction or an extracted example.
export function changeLimits(text,previous,now){
  let s=text.trim().replace(/[。！!]$/u,'')
  // A direct interruption can include a request to replan. Keep hypothetical
  // questions and an unspecific "有事" out of persistent constraints.
  const interruption=/^(?:我)?今天(?:临时|突然)?(?:有事|要出门|要加班|要开会)[，, ]*(?:我)?(只剩下?|只有|还有|没空|没时间|不学了|学不了)(\s*\d{1,4}\s*(?:分钟|小时)|半小时)?(?:[，, ]*(?:怎么学|怎么安排|还能学什么|先暂停|帮我调整一下)[？?]?)?$/u.exec(s)
  if(interruption){
    const [,kind,span]=interruption
    if(/^(?:只剩下?|只有|还有)$/u.test(kind)){
      if(!span)return
      s='今天只有'+span
    }else if(!span)s='今天没空'
    else return
  }
  const next={...previous}
  if(s==='清除考试日期')delete next.exam
  else if(s==='恢复今天的学习安排')delete next.today
  else if(s==='清除学习时长') {delete next.today;delete next.daily}
  else if(/^(?:我)?今天(?:没空|不学了|休息|没时间|没有时间|学不了)$/u.test(s))next.today={day:localDay(now),minutes:0}
  else{
    const parts=s.split(/[，,]/u).map(x=>x.trim())
    const seen=new Set()
    for(const part of parts){
      const date=/^(?:我的)?考试(?:日期|时间)?(?:是|定在|改到|改为|：|:)\s*(20\d\d)[年/-](\d{1,2})[月/-](\d{1,2})日?$/u.exec(part)
      const time=/^(?:我)?(今天|每天)(?:只有|有|能学|可以学|可用|学|安排|剩下|只剩下?)?\s*(\d{1,4})\s*(分钟|小时)$/u.exec(part.replace(/半小时$/u,'30分钟'))
      const key=date?'exam':time?.[1]
      if(!key||seen.has(key))return
      seen.add(key)
      if(date)next.exam=[date[1],...date.slice(2).map(x=>x.padStart(2,'0'))].join('-')
      else{
        const n=Number(time[2])*(time[3]==='小时'?60:1)
        if(key==='每天')next.daily=n
        else next.today={day:localDay(now),minutes:n}
      }
    }
  }
  return limitsSchema.safeParse(next).success?{next}:{error:'日期或时长无效，原安排已保留。'}
}
export const planQuery=text=>/^(?:今天学点什么|今天学什么|接下来学什么|接下来怎么学|看看学习计划|这几天怎么安排|今天怎么复习|查看学习安排)[？?。]?$/u.test(text.trim())

function capacity(date,now,daily,limits){
  const today=date===localDay(now)
  const given=limits.today?.day===date?limits.today.minutes:limits.daily
  const tasks=daily.find({day:date,category:'task',limit:20}).items??[]
  let cap=Math.min(given??25,tasks.length>=3?12:25)
  if(today){
    for(const t of tasks){
      for(const at of [t.due,t.remindAt]){
        if(!at||at.length<=10)continue
        const left=(Date.parse(at)-now)/60000
        if(left>=0)cap=Math.min(cap,Math.max(0,Math.floor(left)-3))
      }
    }
  }
  return {minutes:cap<3?0:cap,shortened:cap<Math.min(given??25,25)}
}
function activity(node,short){
  if(!node)return 'rest'
  if(node.setbacks>=2)return 'isolate'
  if(['demonstrated','retained'].includes(node.state))return 'review'
  if(node.state==='guided')return 'fade'
  if(node.state==='checkTransfer')return 'transfer'
  if(node.state!=='unknown')return 'repair'
  return short?'probe':'learn'
}
const duration=(mode,cap)=>Math.min(cap,({isolate:5,probe:5,review:10,fade:8,repair:10,transfer:10})[mode]??25)
export function arrange(report,limits,now,daily,locate,text,forecast=true){
  const day=localDay(now),start=Date.parse(day)
  const left=limits.exam?(Date.parse(limits.exam)-start)/dayMs:undefined
  const window=capacity(day,now,daily,limits)
  const close=left!=null&&left<=3
  const explicit=report.nodes.find(n=>text.includes(n.name)&&n.canStart&&!n.reviewFirst)
  const queue=report.queue.map(q=>report.nodes.find(n=>n.name===q.node))
  const hit=new Map()
  function material(n){
    if(!hit.has(n.name))hit.set(n.name,locate(n.name))
    return hit.get(n.name)
  }
  // Stay inside the prerequisite-safe queue. Break ties on weak skills and
  // usable references, never displace a due review for a better indexed book.
  const weak=queue.find(n=>n.state!=='unknown'&&!n.due)
  const first=queue[0]
  let focus=explicit??first
  if(!explicit&&!first?.due&&first){
    if(weak&&(close||window.minutes<=10))focus=weak
    else if(first.state==='unknown'&&first.source===undefined&&first.scopeEvidence!=='located')
      focus=queue.find(n=>n.state==='unknown'&&material(n))??first
  }
  const phase=left<0?'ended':left===0?'exam':close?'final':'normal'
  const stop=!explicit&&(left<=0||!window.minutes)
  if(stop)focus=undefined
  const mode=activity(focus,close||window.minutes<=10)
  const minutes=focus?duration(mode,window.minutes||5):0
  const action=focus&&teachingAction(focus.state)
  const prompt=mode==='isolate'?(focus.setbacks>=3?
    '暂停计算。用一个生活类比或极简示意换种表示，只请本人指出一个关键区别，等回答。':
    '连续两次卡住。换一种表示，先问一个不需要计算的对比判断，定位最早的误解。不要先给公式、示范答案或追加整题。'):
    mode==='review'?focus.review?.instruction??teaching(action,minutes)?.prompt:
    mode==='fade'?'撤掉提示，换一个简单情境让本人独立解释理由。不要展示示范或提前说解法。':
    focus&&teaching(action,minutes)?.prompt
  const reason=mode==='isolate'?'前两次都卡在这里，这次换个角度。':report.queue.find(q=>q.node===focus?.name)?.reason
  const schedule={phase,left,mode,minutes,shortened:window.shortened}
  if(!window.minutes)schedule.paused=true
  if(limits.exam)schedule.exam=limits.exam
  if(focus&&!material(focus))schedule.noReference=true
  if(focus&&focus!==first&&!explicit&&first?.state==='unknown'&&focus.state==='unknown')schedule.deferred=first.name
  const upcoming=[]
  const used=new Set(focus?[focus.name]:[])
  for(let i=1;forecast&&i<=3&&!(left<=i);i++){
    const date=new Date(start+i*dayMs).toISOString().slice(0,10)
    const review=report.nodes.filter(n=>n.canStart&&!n.reviewFirst&&n.reviewAt&&!used.has(n.name)&&
      localDay(Date.parse(n.reviewAt))<=date).sort((a,b)=>a.reviewAt.localeCompare(b.reviewAt))[0]
    const next=review??queue.find(x=>!used.has(x.name))
    const n=next??(focus&&mode!=='isolate'&&report.nodes.find(x=>x.waitingFor?.length===1&&x.waitingFor[0]===focus.name&&!used.has(x.name)))
    if(!n)continue
    const slot=capacity(date,now,daily,limits)
    if(!slot.minutes)continue
    used.add(n.name)
    const later=activity(n,true)
    upcoming.push({date,node:n.name,...(!next?{requires:focus.name}:{}),mode:later,minutes:duration(later,slot.minutes)})
  }
  return {focus,reason,prompt,schedule,upcoming,material:focus&&material(focus)}
}

const labels={review:'独立回忆',repair:'复核薄弱点',probe:'做一道诊断题',learn:'学习',isolate:'只辨别一个关键条件',fade:'撤掉提示再试',transfer:'换个情境独立应用'}
export function studyStep(mode,minutes){
  return '用 '+minutes+' 分钟'+(labels[mode]??'复习一个知识点')+'。'
}
export function describePlan(lesson){
  const {schedule:s,upcoming}=lesson
  if(s.phase==='ended')return '已过约定考试日，暂停备考安排。可说“清除考试日期”或告诉我新的考试日期。'
  if(s.phase==='exam')return '今天是约定考试日，暂停自动安排。需要回顾时直接点名知识点。'
  const lines=[]
  if(s.left!=null)lines.push('距约定考试还有 '+s.left+' 天。')
  if(!lesson.node)lines.push(s.shortened?'当前时间紧，先不排练习。':s.mode==='rest'&&s.paused?'今天先休息。':'当前没有待学内容。')
  else{
    lines.push('现在用 '+s.minutes+' 分钟'+labels[s.mode]+' · '+lesson.node+'。'+(lesson.reason??''))
    if(s.shortened)lines.push('已按当前时间和日程缩短。')
    if(s.deferred)lines.push(s.deferred+' 暂未定位到可引用资料，先做有依据的同级内容。')
    if(s.noReference&&s.mode!=='isolate')lines.push('暂未定位到可引用章节，可用自拟题练习。')
  }
  if(upcoming?.length)lines.push('暂排 '+upcoming.map(x=>x.date.slice(5)+' '+(x.requires?'若已通过'+x.requires+'，再':'')+labels[x.mode]+' · '+x.node+'（'+x.minutes+' 分钟）').join('，')+'。作答后重排。')
  else if(lesson.reviewAt&&!lesson.due&&(!s.exam||localDay(Date.parse(lesson.reviewAt))<s.exam))lines.push('下次复核 '+localDay(Date.parse(lesson.reviewAt))+' · '+lesson.reviewNode+'。')
  if(lesson.node)lines.push('说“继续练习”就能开始。')
  return lines.join('\n')
}
