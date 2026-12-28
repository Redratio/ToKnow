import {randomUUID} from 'node:crypto'
import {z} from 'zod'
import {likelySensitive,recordingIntent} from '../core/privacy.mjs'
import {guidance,studyWindow} from './course.mjs'

const minute=60000
const day=1440*minute
const quiet=ms=>new Date(ms).getHours()<8 || new Date(ms).getHours()>=22
const safe=s=>recordingIntent(s)==='normal' && !likelySensitive(s)
export const opening=z.object({moment:z.enum(['planning','break','focused'])}).strict()
export const setting=z.object({minutes:z.number().int().min(0).max(525600)}).strict()

// Explicit reminders and optional suggestions never spend each other's budgets.
export function attention({sql,transaction,view},policy,progress,services) {
  const next=()=>sql('SELECT wake FROM reminders WHERE wake IS NOT NULL ORDER BY wake LIMIT 1').get()?.wake
  const permitted=id=>{
    const item=sql(`SELECT o.origin FROM available o JOIN daily_entries d ON d.object_id=o.id
      JOIN reminders r ON r.object_id=o.id WHERE o.id=? AND d.current=1 AND d.done=0
      AND d.version=o.version AND d.remindAt IS NOT NULL`).get(id)
    return !!item && policy.canUse('daily',item.origin,'local')
  }
  function take(now) {
    const wake=next()
    if(wake===undefined || wake>now) return
    return transaction(()=>{
      const due=sql(`SELECT object_id FROM reminders WHERE wake<=? ORDER BY wake LIMIT 64`).all(now)
      const ticket=randomUUID()
      let count=0
      for(const row of due) {
        const ok=permitted(row.object_id)
        sql('UPDATE reminders SET ticket=?,wake=? WHERE object_id=?')
          .run(ok?ticket:null,now+(ok?minute:5*minute),row.object_id)
        if(ok) count++
      }
      if(count) return ticket
    })
  }
  function ready(ticket,now) {
    return view(()=>sql('SELECT object_id FROM reminders WHERE ticket=? AND wake>? AND at_ms<=?')
      .all(ticket,now,now).filter(r=>permitted(r.object_id)).map(r=>r.object_id))
  }
  // Only explicitly flexible reminders can be demoted. A single ordinary
  // reminder in the batch preserves the normal generic banner.
  function delivery(ids,now) {
    return view(()=>{
      const get=sql('SELECT adaptive FROM daily_entries WHERE object_id=? AND current=1')
      if(ids.some(id=>!get.get(id)?.adaptive))return 'standard'
      if(quiet(now)||policy.guard.paused()||
        sql('SELECT quiet_until FROM attention_settings WHERE id=1').get().quiet_until>now)return 'center'
      const due=sql('SELECT at_ms FROM reminders WHERE object_id=?')
      if(ids.every(id=>now-due.get(id).at_ms>=15*minute))return 'center'
      // Long-term routines say nothing about availability at this instant.
      let hints
      try {hints=services.profile.forQuestion('安排今天')}
      catch {return 'center'}
      const time=hints.find(x=>x.facet==='可用时间')
      const energy=hints.find(x=>x.facet==='精力')
      if(energy&&(energy.verify||/累|疲惫|没什么精神/.test(energy.statement)))return 'center'
      if(!time||time.verify||time.qualifier||time.layer!=='当前')return 'center'
      return /^(?:我)?(?:现在|此刻|这会儿|目前)(?:我)?(?:有空|有时间|(?:只剩下?|只有|还有|有)\s*(?:半|[1-9]\d{0,2})\s*(?:小时|分钟)(?:空闲|时间|空闲时间)?)$/.test(time.statement)?'standard':'center'
    })
  }
  function finish(ticket,ids,ok,now,mode='standard') {
    transaction(()=>{
      for(const id of ids) {
        if(ok) sql('UPDATE reminders SET sent=?,delivery=?,wake=NULL,ticket=NULL WHERE object_id=? AND ticket=?')
          .run(now,mode,id,ticket)
        else sql(`UPDATE reminders SET failures=failures+1,ticket=NULL,wake=?+min(60,1<<min(6,failures))*60000
          WHERE object_id=? AND ticket=?`).run(now,id,ticket)
      }
    })
  }
  function silence(input,now=Date.now()) {
    const {minutes}=setting.parse(input)
    return transaction(()=>{
      if(policy.guard.paused()) return {status:'skipped'}
      const until=minutes?now+minutes*minute:0
      sql('UPDATE attention_settings SET quiet_until=? WHERE id=1').run(until)
      return {status:'saved',until}
    })
  }
  // Look back only in a planning window. Explicit alarms have a separate delivery path.
  function carry(today,now,loose){
    const hints=services.profile.forQuestion('安排今天')
    if(hints.some(x=>x.layer==='当前'&&['可用时间','精力'].includes(x.facet)&&
      (x.verify||/没空|没时间|忙|累|疲惫|没什么精神|休息/.test(x.statement))))return []
    const start=new Date(today+'T12:00:00Z')
    start.setUTCDate(start.getUTCDate()-7)
    const overdue=sql(`SELECT o.id,o.uid,o.origin,d.version,d.title,d.detail,d.due
      FROM daily_entries d INDEXED BY daily_date CROSS JOIN available o ON o.id=d.object_id
      WHERE d.current=1 AND d.category='task' AND d.done=0 AND d.remindAt IS NULL
      AND d.due>=? AND d.due<? ORDER BY d.due DESC LIMIT 24`).all(start.toISOString().slice(0,10),today)
    if(!loose)return overdue
    // Cap work even if years of notes outnumber tasks. Use last edit, not creation.
    const untimed=sql(`WITH recent AS MATERIALIZED (
      SELECT object_id,seq FROM changes WHERE domain='daily' AND instant BETWEEN ? AND ?
      ORDER BY instant DESC,seq DESC LIMIT 128)
      SELECT o.id,o.uid,o.origin,d.version,d.title,d.detail,d.due FROM recent r
      CROSS JOIN available o ON o.id=r.object_id AND o.head=r.seq
      CROSS JOIN daily_entries d ON d.object_id=o.id AND d.version=o.version
      WHERE d.current=1 AND d.category='task' AND d.done=0 AND d.due IS NULL AND d.remindAt IS NULL
      ORDER BY r.seq DESC LIMIT 12`).all(now-30*day,now-2*day)
    return [...overdue,...untimed]
  }
  function offer(input,now=Date.now(),desk=false) {
    const {moment}=opening.parse(input)
    if(moment==='focused' || quiet(now)) return {}
    return transaction(()=>{
      if(policy.guard.paused()) return {}
      const {quiet_until,last_offer}=sql('SELECT * FROM attention_settings WHERE id=1').get()
      if(quiet_until>now || last_offer>now-day) return {}
      const date=new Date(now)
      const today=new Date(now-date.getTimezoneOffset()*minute).toISOString().slice(0,10)
      const tasks=desk?[]:sql(`SELECT d.object_id AS id,d.version,d.title,d.due,o.origin FROM daily_entries d
        CROSS JOIN available o ON o.id=d.object_id WHERE d.current=1 AND d.done=0 AND d.remindAt IS NULL
        AND d.due>=? AND d.due<? ORDER BY d.due LIMIT 24`).all(today,today+'T~')
      const reviews=desk?[]:sql(`SELECT o.id,o.version,o.origin,p.source_version FROM study_plans p CROSS JOIN available o ON o.id=p.topic
        WHERE p.due<=? AND p.pending IS NULL AND (o.version=p.source_version OR NOT EXISTS(
          SELECT 1 FROM revisions WHERE topic=o.origin AND version>p.source_version AND version<=o.version
          AND json_type(payload,'$.inProgress') IS NOT 'true')) ORDER BY p.due LIMIT 12`).all(now)
        .filter(o=>o.version===o.source_version || progress.accessible(o.origin,'external',undefined,o.version))
        .map(o=>({...o,version:o.source_version}))
      function* candidates(){
        if(!desk)yield* tasks
        if(!desk)yield* reviews
        const load=sql(`SELECT count(DISTINCT object_id) n FROM (
          SELECT object_id FROM (SELECT object_id FROM daily_entries WHERE current=1 AND done=0 AND category='task'
            AND due>=? AND due<? LIMIT 3)
          UNION ALL SELECT object_id FROM (SELECT object_id FROM daily_entries WHERE current=1 AND done=0
            AND remindAt>=? AND remindAt<? LIMIT 3))`).get(today,today+'T~',today,today+'T~').n
        if(load<3)yield* carry(today,now,moment==='break'||desk&&load===0)
      }
      for(const item of candidates()) {
        const level=policy.guard.level(item.id)
        if(level && level!=='ordinary') continue
        const seen=sql('SELECT version,shown FROM attention WHERE object_id=?').get(item.id)
        if(seen && (seen.version===item.version || seen.shown>now-3*day)) continue
        let suggestion
        if(item.uid){
          if(!safe(item.title)||!safe(item.detail)||!policy.canUse('daily',item.origin,desk?'local':'external'))continue
          const reason=item.due?'原定 '+item.due.slice(0,10)+'，还没标记完成':'未定日期，已至少两天没修改'
          suggestion={kind:'task',title:item.title,due:item.due,reason,
            ...(desk?{uid:item.uid,version:item.version}:{})}
        } else if(item.due) {
          if(!safe(item.title) || !policy.canUse('daily',item.origin,'external')) continue
          suggestion={kind:'task',title:item.title,due:item.due,reason:'今天到期且尚未标记完成，可核对进展'}
        } else {
          if(!safe(item.origin) || !progress.accessible(item.origin,'external',undefined,item.version)) continue
          const plan=guidance(sql,{topic:item.origin},progress.historyAccess(item.origin,'external'),undefined,now)
          if(plan.status==='skipped' || (plan.nodes && !plan.queue[0]?.due)) continue
          const target=plan.queue?.[0]
          const {budget,hints}=studyWindow({today:true,topic:item.origin},services,now)
          if(!budget)return {}
          const reason=target?target.node+' · '+target.reason:'到了原定复习时间'
          const timed=budget<25||hints.some(x=>x.facet==='可用时间'&&/分钟|小时/.test(x.statement))
          suggestion=timed?{kind:'review',topic:item.origin,minutes:budget,
            reason:reason+'。最多 '+budget+' 分钟，'+(budget<=10?'只回忆一个关键点，不加新题。':'先独立回忆，再核对一处易错点。')}:
            {kind:'review',topic:item.origin,reason:target?reason:reason+'，可以做一道短练习'}
        }
        sql('INSERT OR REPLACE INTO attention VALUES(?,?,?)').run(item.id,item.version,now)
        sql('UPDATE attention_settings SET last_offer=? WHERE id=1').run(now)
        return {suggestion}
      }
      return {}
    })
  }
  return {next,take,ready,delivery,finish,offer,silence,agendaOffer:()=>offer({moment:'planning'},Date.now(),true)}
}
