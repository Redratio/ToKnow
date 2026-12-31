import {randomUUID} from 'node:crypto'
import {z} from 'zod'
import {recordingIntent,likelySensitive} from '../core/privacy.mjs'
import {phraseMatch} from '../core/index.mjs'

// Calendar day as entered, timed deadlines first. Matches daily_priority.
export const deadlineOrder='substr(d.due,1,10),length(d.due)=10,julianday(d.due)'

const safe=s=>recordingIntent(s)==='normal' && !likelySensitive(s)
const line=z.string().trim().min(1).max(180).refine(safe)
const category=z.enum(['note','task'])
const day=z.string().date()
const instant=z.string().datetime({offset:true}).refine(s=>Number.isFinite(Date.parse(s)))
const due=z.union([day,instant]).nullable()
const number=z.number().int().safe().positive()
export const dailyInput=z.object({category,title:line,detail:z.string().trim().max(1500).refine(safe).default(''),
  due:due.default(null),remindAt:instant.nullable().default(null),adaptive:z.boolean().optional()}).strict()
export const editInput=z.object({uid:z.string().uuid(),expectedVersion:number,title:line.optional(),adaptive:z.boolean().optional(),
  detail:dailyInput.shape.detail.removeDefault().optional(),due:due.optional(),remindAt:instant.nullable().optional(),done:z.boolean().optional()}).strict()
export const findInput=z.object({category,day:day.optional(),text:line.optional(),
  state:z.enum(['open','done','all']).optional(),before:number.optional(),limit:number.max(20).default(8)}).strict()
export const dailyText=q=>q.title+'\n'+q.detail

export function daily({sql,transaction,view,agendaChanged},catalog,policy,channel='external') {
  const blocked={status:'skipped'}
  const readable=origin=>policy.canUse('daily',origin,channel)
  const project=r=>({uid:r.uid,version:r.version,category:r.category,title:r.title,detail:r.detail,
    ...(r.category==='task'?{due:r.due,done:!!r.done,remindAt:r.remindAt,
      ...(r.adaptive?{adaptive:true}:{}),
      reminder:r.remindAt?sql('SELECT sent,failures,delivery FROM reminders WHERE object_id=?').get(r.object_id):undefined}:{})})
  function publish(origin,version,r) {
    if(!policy.canStore('daily',origin) || !readable(origin)) return blocked
    const obj=catalog.publish({kind:'daily',origin,version,action:'daily.'+r.category,source:origin,text:dailyText(r)})
    sql('UPDATE daily_entries SET current=0 WHERE object_id=? AND current=1').run(obj.id)
    sql('INSERT INTO daily_entries VALUES(?,?,?,?,?,?,?,1,?,?)')
      .run(obj.id,version,r.category,r.title,r.detail,r.due,Number(r.done),r.remindAt,Number(!!r.adaptive))
    if(!r.remindAt) sql('DELETE FROM reminders WHERE object_id=?').run(obj.id)
    else {
      const at=Date.parse(r.remindAt)
      sql(`INSERT INTO reminders(object_id,at_ms,wake) VALUES(?,?,?)
        ON CONFLICT(object_id) DO UPDATE SET at_ms=excluded.at_ms,wake=excluded.wake,
        sent=NULL,delivery=NULL,failures=0,ticket=NULL WHERE at_ms<>excluded.at_ms`).run(obj.id,at,at)
    }
    return {status:'saved',uid:obj.uid,version,remindAt:r.remindAt??undefined}
  }
  function create(input) {
    const q=dailyInput.parse(input)
    if((q.category==='note' && (q.due || q.remindAt)) || (q.adaptive&&!q.remindAt)) return {status:'invalid_request'}
    return transaction(()=>{
      if(policy.guard.paused()) return blocked
      const match=sql(`SELECT o.uid,o.origin,o.version,d.adaptive FROM daily_entries d JOIN available o ON o.id=d.object_id
        WHERE current=1 AND done=0 AND category=? AND title=? AND due IS ? AND detail=? AND remindAt IS ? LIMIT 1`)
        .get(q.category,q.title,q.due,q.detail,q.remindAt)
      if(match) return readable(match.origin)?{status:!!match.adaptive===!!q.adaptive?'duplicate':'clarify_reminder',uid:match.uid,version:match.version}:blocked
      return publish(randomUUID(),1,{...q,done:false})
    })
  }
  function edit(input) {
    const {uid,expectedVersion,...patch}=editInput.parse(input)
    return transaction(()=>{
      const obj=catalog.byId(uid)
      if(obj?.kind!=='daily' || !readable(obj.origin)) return blocked
      if(obj.version!==expectedVersion) return {status:'conflict'}
      const prev=sql('SELECT * FROM daily_entries WHERE object_id=? AND current=1').get(obj.id)
      if(!Object.keys(patch).length || (prev.category==='note' && ('done' in patch || 'due' in patch || 'remindAt' in patch)))
        return {status:'invalid_request'}
      const next={...prev,...patch}
      if(next.done) {
        if(patch.remindAt) return {status:'invalid_request'}
        next.remindAt=null
      } else if(prev.remindAt && next.due!==prev.due && !('remindAt' in patch)) {
        if(prev.remindAt!==prev.due || !instant.safeParse(next.due).success) return {status:'clarify_reminder'}
        next.remindAt=next.due
      }
      if(!next.remindAt && patch.adaptive)return {status:'invalid_request'}
      if(!next.remindAt)next.adaptive=false
      if(!safe(next.title)||!safe(next.detail)) return blocked
      if(+next.adaptive===prev.adaptive && next.title===prev.title && next.detail===prev.detail && next.due===prev.due && next.remindAt===prev.remindAt && +next.done===prev.done)
        return {status:'unchanged'}
      return publish(obj.origin,obj.version+1,next)
    })
  }
  function search(input,calendar=false,backlogDay) {
    const q=findInput.parse(input)
    return view(()=>{
      if(policy.guard.paused()) return blocked
      const state=q.state??(q.category==='task'?'open':'all')
      if(q.category==='note' && (q.day || state!=='all')) return {status:'invalid_request'}
      // Day means the calendar date written by the user, including date-only tasks.
      const filter=["o.kind='daily'",'d.current=1','d.category=?','o.head<?']
      const args=[q.category,q.before??Number.MAX_SAFE_INTEGER]
      if(state!=='all') {filter.push('d.done=?');args.push(Number(state==='done'))}
      if(backlogDay){
        filter.push('(d.due<? OR d.due IS NULL) AND (d.remindAt IS NULL OR d.remindAt<?)')
        args.push(backlogDay,backlogDay)
      }
      if(q.day) {
        // Two bounded index ranges. IN collapses a same-day deadline and reminder.
        filter.push(`d.object_id IN (
          SELECT object_id FROM daily_entries WHERE current=1 AND due>=? AND due<?
          UNION ALL
          SELECT object_id FROM daily_entries WHERE current=1 AND remindAt>=? AND remindAt<?)`)
        args.push(q.day,q.day+'T~',q.day,q.day+'T~')
      }
      if(q.text) {
        filter.push('terms MATCH ?','terms.rowid<?')
        args.push(phraseMatch('daily',q.text),q.before??Number.MAX_SAFE_INTEGER)
      }
      const source=q.text?
        'terms CROSS JOIN changes c ON c.seq=terms.rowid CROSS JOIN available o ON o.id=c.object_id AND o.head=c.seq CROSS JOIN daily_entries d ON d.object_id=o.id AND d.version=o.version':
        q.day?'daily_entries d CROSS JOIN available o ON o.id=d.object_id AND d.version=o.version':
          'available o CROSS JOIN daily_entries d ON d.object_id=o.id AND d.version=o.version'
      const rows=sql(`SELECT d.*,o.uid,o.origin,o.head FROM ${source}
        WHERE ${filter.join(' AND ')} ORDER BY ${q.text?'terms.rowid':'o.head'} DESC LIMIT ?`).all(...args,calendar?-1:q.limit+1)
      if(calendar) return {items:rows.filter(r=>readable(r.origin)&&safe(r.title)&&safe(r.detail)).map(project)}
      const items=rows.slice(0,q.limit).filter(r=>readable(r.origin)&&safe(r.title)&&safe(r.detail)).map(project)
      return {items,before:rows.length>q.limit?rows[q.limit-1].head:null}
    })
  }
  function lookup(uid) {
    return view(()=>{
      const obj=catalog.byId(uid)
      if(obj?.kind!=='daily' || !readable(obj.origin)) return
      const row=sql('SELECT * FROM daily_entries WHERE object_id=? AND current=1').get(obj.id)
      if(row && safe(row.title) && safe(row.detail)) return project({...row,uid})
    })
  }
  function reusableNote(uid){
    return view(()=>{
      if(policy.guard.paused())return
      const obj=catalog.byId(uid)
      if(obj?.kind!=='daily'||(policy.guard.level(obj.id)??'ordinary')!=='ordinary')return
      const row=lookup(uid)
      if(row?.category==='note'&&safe(row.title+'\n'+row.detail))return row
    })
  }
  function dueOptions(date,limit=16){
    day.parse(date)
    return view(()=>{
      if(policy.guard.paused())return []
      const items=[]
      const rows=sql(`SELECT o.uid,o.origin,d.version,d.title,d.detail,d.due FROM daily_entries d
        CROSS JOIN available o ON o.id=d.object_id AND o.version=d.version
        WHERE d.category='task' AND d.current=1 AND d.done=0 AND d.due IS NOT NULL
        AND substr(d.due,1,10)<=? AND o.kind='daily'
        ORDER BY ${deadlineOrder},d.object_id`).iterate(date)
      for(const r of rows)if(readable(r.origin)&&safe(r.title)&&safe(r.detail)){
        items.push({uid:r.uid,title:r.title,due:r.due,version:r.version})
        if(items.length>=limit)break
      }
      return items
    })
  }
  // Signal only after commit.
  function notify(write){
    return input=>{
      const result=write(input)
      if(result.status==='saved'&&input.category!=='note')agendaChanged?.()
      return result
    }
  }
  return {find:input=>search(input),agenda:value=>search({category:'task',day:day.parse(value)},true),
    create:notify(create),edit:notify(edit),lookup,reusableNote,dueOptions,firstDue:date=>dueOptions(date,1)[0],
    backlog:(date,before)=>search({category:'task',before,limit:12},false,day.parse(date))}
}
