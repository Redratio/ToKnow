import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStore} from '../src/store.mjs'
import {dispatch} from '../src/notifications.mjs'
import {agendaLine} from '../src/agenda.mjs'
import {first} from './fixture.mjs'
import {checkDatabase} from '../src/maintenance/check.mjs'
import {databaseName} from '../src/db/database.mjs'

const now=new Date(2030,3,4,12).getTime()
const min=60000
const iso=ms=>new Date(ms).toISOString()
const task={category:'task',title:'寄资料',due:iso(now),remindAt:iso(now)}
const planning={moment:'planning'}
function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'toknow-queue-'))
  const stores=[]
  function open() {
    const db=openStore(root,'test')
    stores.push(db)
    return db
  }
  t.after(()=>{
    for(const s of stores) s.close()
    rmSync(root,{recursive:true,force:true,maxRetries:5})
  })
  const db=open()
  return {db,q:db.attention,d:db.daily,open,file:join(root,'test',databaseName)}
}
test('adaptive banners require current availability and recheck corrections, fatigue and silence at dispatch',async t=>{
  const {db,d,q}=fixture(t)
  let clock=now
  const {uid}=d.create({...task,adaptive:true})
  const line=()=>agendaLine(d.lookup(uid),task.due.slice(0,10)).text
  assert.match(line(),/有空才弹窗/)
  const ticket=q.take(now)
  const mode=()=>q.delivery(q.ready(ticket,now),clock)
  const record=(id,user)=>{
    db.archive({sourceId:id,conversationId:'fixture',policy:'record',user,assistant:'知道了'})
    return db.profile.fromTurn(id,user).changes[0]
  }
  assert.equal(mode(),'center')
  record('habit','我每天有20分钟学习时间')
  assert.equal(mode(),'center')
  const ref=record('window','我现在有5分钟')
  assert.equal(mode(),'standard')
  q.silence({minutes:1},clock)
  assert.equal(mode(),'center')
  clock+=2*min
  assert.equal(mode(),'standard')
  assert.equal(db.profile.revise({...ref,action:'replace',text:'我现在没空'}).status,'saved')
  assert.equal(mode(),'center')
  assert.equal(db.profile.revise({...ref,version:ref.version+1,action:'replace',text:'我现在有空'}).status,'saved')
  assert.equal(mode(),'standard')
  record('tired','我现在有点累')
  assert.equal(mode(),'center')
  const log=[]
  await dispatch(q,x=>log.push(x),()=>clock)
  assert.deepEqual(log,[{center:true}])
  assert.equal(d.lookup(uid).reminder.delivery,'center')
  assert.match(line(),/仅发通知中心/)
  assert.equal(q.next(),undefined)
})
test('changing banner preference preserves the scheduled instant and clears on cancellation',async t=>{
  const {db,d,q}=fixture(t)
  const {uid}=d.create(task)
  assert.equal(d.edit({uid,expectedVersion:1,adaptive:true}).status,'saved')
  assert.equal(q.next(),now)
  const calls=[]
  t.mock.method(db.profile,'forQuestion',()=>{throw Error('unavailable')})
  await dispatch(q,x=>calls.push(x),()=>now)
  assert.deepEqual(calls,[{center:true}])
  d.edit({uid,expectedVersion:2,adaptive:false})
  assert.equal(q.next(),undefined)
  d.edit({uid,expectedVersion:3,adaptive:true,remindAt:iso(now+min)})
  assert.equal(d.lookup(uid).reminder.delivery,null)
  d.edit({uid,expectedVersion:4,remindAt:null})
  assert.equal(d.lookup(uid).adaptive,undefined)
  assert.equal(q.next(),undefined)
})
test('adaptive mode respects expiry, missed windows and ordinary reminders sharing the batch',async t=>{
  const {db,d,q,file}=fixture(t)
  let clock=now
  const user='我现在有5分钟'
  db.archive({sourceId:'window',conversationId:'fixture',policy:'record',user,assistant:'知道了'})
  db.profile.fromTurn('window',user)
  const {uid}=d.create({...task,adaptive:true})
  assert.equal(d.create(task).status,'clarify_reminder')
  assert.equal(d.create({...task,remindAt:null,adaptive:true}).status,'invalid_request')
  const ids=q.ready(q.take(now),now)
  assert.equal(q.delivery(ids,now),'standard')
  assert.equal(q.delivery(ids,now+16*min),'center')
  assert.equal(q.delivery(ids,now+11*3600000),'center')
  clock+=6*min
  const expired=Date.now()+6*min
  t.mock.method(Date,'now',()=>expired)
  assert.equal(q.delivery(ids,clock),'center')
  d.create({...task,title:'交表'})
  const log=[]
  await dispatch(q,x=>log.push(x),()=>clock)
  assert.deepEqual(log,[{center:false}])
  d.edit({uid,expectedVersion:1,done:true})
  assert.equal(d.lookup(uid).adaptive,undefined)
  checkDatabase(file)
})
test('due alone is silent, explicit time batches across sleep and concurrent connections',async t=>{
  const {q,d,open,file}=fixture(t)
  d.create({...task,remindAt:null})
  assert.equal(q.next(),undefined)
  const {uid}=d.create(task)
  assert.equal(d.create(task).status,'duplicate')
  d.create({...task,title:'取书'})
  assert.equal(q.take(now-1),undefined)
  const second=open().attention
  let calls=0
  const send=()=>{calls++}
  const clock=()=>now+3*3600000
  await Promise.all([dispatch(q,send,clock),dispatch(second,send,clock)])
  assert.equal(calls,1)
  assert.equal(q.next(),undefined)
  assert.equal(d.lookup(uid).reminder.sent,clock())
  d.edit({uid,expectedVersion:1,title:'已投寄'})
  assert.equal(second.next(),undefined)
  checkDatabase(file)
})
test('reminder-only tasks appear by original date without an invented deadline',t=>{
  const {d,q}=fixture(t)
  assert.throws(()=>d.create({...task,remindAt:'2030-04-04'}))
  assert.throws(()=>d.create({...task,remindAt:'2030-04-04T15:30:00'}))
  d.create({...task,due:null,remindAt:'2030-04-04T00:30:00+08:00'})
  const result=d.find({category:'task',day:'2030-04-04'}).items[0]
  assert.equal(result.due,null)
  assert.equal(q.next(),Date.parse('2030-04-03T16:30:00Z'))
})
test('a new deadline invalidates delivery even after checking the old ticket',t=>{
  const {d,q}=fixture(t)
  const {uid}=d.create(task)
  const ticket=q.take(now)
  const ids=q.ready(ticket,now)
  d.edit({uid,expectedVersion:1,remindAt:iso(now+min)})
  q.finish(ticket,ids,true,now)
  assert.equal(q.next(),now+min)
  assert.equal(d.lookup(uid).reminder.sent,null)
})
test('moving, explicit cancellation, expiry of old tickets and completion prevent stale delivery',t=>{
  const {q,d}=fixture(t)
  const {uid}=d.create(task)
  const ticket=q.take(now)
  assert.ok(ticket)
  const newTime=now+5*min
  d.edit({uid,expectedVersion:1,due:iso(newTime)})
  assert.deepEqual(q.ready(ticket,now),[])
  q.finish(ticket,q.ready(ticket,now),true,now)
  assert.equal(q.next(),newTime)
  d.edit({uid,expectedVersion:2,remindAt:null})
  assert.equal(q.next(),undefined)
  d.edit({uid,expectedVersion:3,remindAt:iso(now)})
  assert.equal(d.edit({uid,expectedVersion:4,due:'2030-04-06'}).status,'clarify_reminder')
  d.edit({uid,expectedVersion:4,done:true})
  d.edit({uid,expectedVersion:5,done:false})
  assert.equal(q.next(),undefined)
  assert.equal(d.lookup(uid).remindAt,null)
})
test('crash recovery, permission check after claim, bounded backoff and forgetting',async t=>{
  const {q,db,d,file}=fixture(t)
  const {uid}=d.create(task)
  const stale=q.take(now)
  const current=q.take(now+min)
  assert.notEqual(stale,current)
  assert.deepEqual(q.ready(stale,now+min),[])
  db.access.pause(true)
  assert.deepEqual(q.ready(current,now+min),[])
  db.access.pause(false)
  assert.equal(await dispatch(q,()=>{throw Error('offline')},()=>now+2*min),'retry')
  assert.equal(q.next(),now+3*min)
  assert.equal(d.lookup(uid).reminder.failures,1)
  db.access.classify({uid,level:'sensitive',expectedEpoch:db.access.epoch()})
  assert.equal(q.take(now+3*min),undefined)
  db.retention.change({uid,mode:'trash',expectedEpoch:db.access.epoch()})
  db.retention.forget(uid,db.retention.inspect(uid).confirmation)
  assert.equal(q.next(),undefined)
  checkDatabase(file)
})
test('no time leaves the offer available, a correction shortens it without rescheduling reminders',t=>{
  const {q,db,d}=fixture(t)
  const topic='国家电网二批电工类考试'
  let clock=Date.now()-4*86400000
  t.mock.method(Date,'now',()=>clock)
  db.save({...first,topic,nextExercise:'参考方向'})
  db.conversation().propose({topic,version:1,expectedRevision:0,route:['参考方向'],intervalDays:1})
  clock=new Date().setHours(12,0,0,0)
  const deadline=new Date(clock+60000).toISOString()
  d.create({...task,due:deadline,remindAt:deadline})
  const user='我今天没空'
  db.archive({sourceId:'availability',conversationId:'fixture',policy:'record',user,assistant:'好的'})
  const {changes:[ref]}=db.profile.fromTurn('availability',user)
  assert.deepEqual(q.offer(planning),{})
  assert.equal(db.profile.revise({...ref,action:'replace',text:'我今天有5分钟'}).status,'saved')
  const {suggestion}=q.offer(planning)
  assert.equal(suggestion.minutes,5)
  assert.match(suggestion.reason,/一个关键点/)
  assert.doesNotMatch(JSON.stringify(suggestion),/我今天|寄资料/)
  assert.equal(q.next(),Date.parse(deadline))
  assert.deepEqual(q.offer(planning),{})
})
test('silence, focus and night block optional suggestions but not an explicit reminder',t=>{
  const {q,d}=fixture(t)
  d.create({...task,due:'2030-04-04',remindAt:null})
  d.create(task)
  assert.deepEqual(q.offer(planning,now-6*3600000),{})
  assert.deepEqual(q.offer({moment:'focused'},now),{})
  q.silence({minutes:90},now)
  assert.deepEqual(q.offer(planning,now),{})
  assert.ok(q.take(now))
  q.silence({minutes:0},now)
  assert.equal(q.offer(planning,now).suggestion.kind,'task')
  d.create({...task,title:'另一本书',due:'2030-04-04',remindAt:null})
  assert.deepEqual(q.offer(planning,now+min),{})
})
test('permission-filtered cross-domain suggestions have a durable shared budget and no repeats',t=>{
  const {q,db,d,open}=fixture(t)
  db.save(first)
  db.conversation().propose({topic:'Rust',version:1,expectedRevision:0,route:['借用'],intervalDays:1})
  const {uid}=d.create({...task,due:'2030-04-04',remindAt:null})
  db.access.classify({uid,level:'private',expectedEpoch:db.access.epoch()})
  assert.equal(q.offer(planning,now).suggestion.topic,'Rust')
  const second=open().attention
  assert.deepEqual(second.offer(planning,now+min),{})
  assert.deepEqual(second.offer(planning,now+1440*min),{})
})
test('planning picks recent overdue work once and never schedules or revives an alarm',t=>{
  const {q,d,open,db}=fixture(t)
  d.create({category:'task',title:'旧事',due:'2030-03-01'})
  d.create({category:'task',title:'已提醒',due:'2030-04-03',remindAt:iso(now-min)})
  const {uid}=d.create({category:'task',title:'归还参考书',due:'2030-04-02'})
  const secret=d.create({category:'task',title:'私事',due:'2030-04-03'})
  db.access.classify({uid:secret.uid,level:'private',expectedEpoch:db.access.epoch()})
  const {suggestion:s}=q.offer(planning,now)
  assert.equal(s.title,'归还参考书')
  assert.match(s.reason,/2030-04-02/)
  assert.equal(s.uid,undefined)
  assert.equal(d.lookup(uid).due,'2030-04-02')
  assert.equal(q.next(),now-min)
  assert.deepEqual(open().attention.offer(planning,now+1440*min),{})
})
test('undated work waits for spare time, recent changes, focus, quiet and a full calendar suppress it',t=>{
  const {q,d}=fixture(t)
  const spare={moment:'break'}
  const date=new Date()
  date.setHours(12,0,0,0)
  const later=date.getTime()+4*1440*min
  const today=new Date(later-new Date(later).getTimezoneOffset()*min).toISOString().slice(0,10)
  d.create({category:'note',title:'想法'})
  d.create({category:'task',title:'整理录音'})
  assert.deepEqual(q.offer(spare,date.getTime()),{})
  assert.deepEqual(q.offer(planning,later),{})
  assert.deepEqual(q.offer({moment:'focused'},later),{})
  q.silence({minutes:1},later)
  assert.deepEqual(q.offer(spare,later),{})
  const entries=[1,2,3].map(i=>d.create({category:'task',title:'事务'+i,due:today,remindAt:iso(later+i*min)}))
  assert.deepEqual(q.offer(spare,later+2*min),{})
  d.edit({uid:entries[0].uid,expectedVersion:1,done:true})
  assert.equal(q.offer(spare,later+3*min).suggestion.title,'整理录音')
  assert.deepEqual(q.offer(spare,later+4*min),{})
})
