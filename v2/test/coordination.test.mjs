import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './project-ready-fixture.mjs'
import {localDay} from '../src/modules/project-plan.mjs'
import {reserve} from '../src/modules/coordination.mjs'
import {trial} from './project-flow.mjs'

const minute=60000
const due=(now,n)=>new Date(now+n*minute).toISOString()
function task(db,title,date,project){
  const {uid}=db.daily.create({category:'task',title,due:date,detail:'不进入取舍说明 R32'})
  if(project)db.projects.link({project,uid,version:1,enabled:true,expectedRevision:0})
  return uid
}

test('one action across life, focused work and exams; changing availability or completion invalidates the old pick',async t=>{
  const f=await fixture(t)
  const {db}=f,now=Date.now()
  await f.ask('考试定在'+localDay(now+48*60*minute))
  await f.enable()
  const work=db.projects.create({kind:'project',name:'验收报告'}).uid
  await f.call('projectPriority',{project:work,priority:true,revision:1})
  const report=task(db,'校对报告（30分钟）',localDay(now),work)
  const key=task(db,'交接钥匙（3分钟）',due(now,12))
  const q={minutes:40,overview:true}
  const pick=db.nextActions.choose(q,now)
  assert.equal(pick.tasks.length,1)
  assert.equal(pick.tasks[0].uid,key)
  assert.match(pick.coordination.join(' '),/暂缓 · 校对报告/)
  assert.match(pick.coordination.join(' '),/提前准备 · 国家电网/)
  assert.doesNotMatch(JSON.stringify(pick),/R32/)
  const other=db.nextActions.choose({...q,skip:[key]},now)
  assert.ok(other.tasks[0].minutes<=6)
  assert.equal(db.codexActions.suggest({minutes:40}).coordination,undefined)
  assert.ok(db.codexActions.suggest(q).coordination.length)
  assert.equal(db.codexActions.suggest({...q,ignoreHistory:true}).coordination,undefined)
  db.daily.edit({uid:key,expectedVersion:1,done:true})
  assert.equal(db.nextActions.start({ticket:pick.ticket,constraints:q}).status,'changed')
  assert.equal(db.nextActions.choose(q,now).tasks[0].uid,report)
  const tired=db.nextActions.choose({...q,energy:'low'},now)
  assert.equal(tired.tasks[0].uid,f.project)
  assert.ok(tired.tasks[0].minutes<=5)
  assert.equal(db.nextActions.choose({...q,energy:'rest'},now).tasks.length,0)
  assert.equal(f.calls.length,1)
  assert.equal(db.daily.find({category:'task'}).items.length,1)
})

test('overlapping deadlines reserve cumulative effort even when skipped and leave no impossible alternative',async t=>{
  const f=trial()
  t.after(()=>f.close())
  const now=Date.now()
  const first=task(f.db,'送件（8分钟）',due(now,12))
  task(f.db,'提交（10分钟）',due(now,17),f.b)
  await f.call('projectPriority',{project:f.b,priority:true,revision:1})
  const choice=f.db.nextActions.choose({minutes:45},now)
  assert.equal(choice.tasks[0].uid,first)
  assert.match(choice.coordination.join(' '),/余量不足/)
  assert.match(choice.coordination.join(' '),/时间冲突/)
  assert.equal(choice.more,false)
  assert.equal(f.db.nextActions.choose({minutes:45,skip:[first]},now).tasks.length,0)
  assert.equal(reserve([{due:due(now,20),estimate:4},{due:due(now,22),estimate:10}],now,35).free,5)
})

test('count backwards from a work deadline even outside the next hour, and recheck after time slips',async t=>{
  const f=trial()
  t.after(()=>f.close())
  const now=Date.now()
  const key=task(f.db,'交接钥匙（3分钟）',due(now,12))
  const report=task(f.db,'整理材料（80分钟）',due(now,95),f.b)
  const result=f.db.nextActions.choose({minutes:25},now)
  assert.equal(result.tasks[0].uid,key)
  assert.match(result.coordination.join(' '),/12 分钟内开始/)
  f.db.daily.edit({uid:key,expectedVersion:1,done:true})
  const later=f.db.nextActions.choose({minutes:25},now+7*minute)
  assert.equal(later.tasks[0].uid,report)
  assert.match(later.tasks[0].description,/缺少的材料/)
  assert.equal(later.tasks[0].minutes,5)
})

test('idle selection prioritizes an authorised approaching exam over an earlier unrelated course',async t=>{
  const f=trial()
  t.after(()=>f.close())
  for(const [project,exam] of [[f.a,false],[f.b,true]]){
    const route={scope:'隔离课程',nodes:[{name:exam?'串联电阻':'摄影基础'},{name:'后续'}]}
    f.control.reply='模拟路线\nTK_ROUTE '+JSON.stringify(route)
    const proposal=await f.call('projectAsk',{project,text:'帮我排路线',since:0,head:0})
    const adopted=await f.call('projectCourse',{project,revision:1,proposal:proposal.uid,confirmed:true})
    if(exam)await f.call('projectAsk',{project,text:'考试定在'+localDay(Date.now()+2*86400000),head:proposal.head,since:0})
    assert.equal((await f.call('projectPrepare',{project,revision:adopted.revision,enabled:true})).status,'saved')
  }
  const job=f.db.projectReady.claim()
  assert.equal(job.uid,f.b)
  assert.doesNotMatch(JSON.stringify(job.packet),/摄影基础/)
  assert.equal(f.db.projectReady.claim().uid,f.a)
  assert.equal(f.db.projectReady.claim(),undefined)
})
