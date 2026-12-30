import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './project-ready-fixture.mjs'
import {arrange,changeLimits,localDay} from '../src/modules/project-plan.mjs'
import {prepareProject} from '../src/desk/project-idle.mjs'
import {openStore} from '../src/store.mjs'

const now=new Date(2030,2,1,9,0).getTime()
const empty={find:()=>({items:[]})}
const report=(...nodes)=>({nodes,queue:nodes.filter(n=>!n.waitingFor).map(n=>({node:n.name}))})
const a={name:'串联电阻',state:'unknown',canStart:true}
const b={name:'电流计算',state:'unknown',canStart:true}
const locate=x=>x===b.name?{section:1}:undefined
const plus=d=>{const date=new Date();date.setDate(date.getDate()+d);return localDay(date.getTime())}

test('only unambiguous course declarations persist, date arithmetic uses local calendar days',()=>{
  for(const text of ['今天临时有事','要是今天有事，只剩5分钟，怎么学？','今天有事，只剩5分钟吗？','明天要开会，只有5分钟'])
    assert.equal(changeLimits(text,{},now),undefined)
  assert.equal(changeLimits('今天临时有事，只剩5分钟，怎么学？',{daily:20},now).next.today.minutes,5)
  assert.equal(changeLimits('今天突然要开会，没时间，先暂停',{},now).next.today.minutes,0)
  for(const text of ['如果考试定在2030-03-04','今天只有8分钟吗','比如今天休息','每天学5分钟，每天学8分钟','他说今天没空'])
    assert.equal(changeLimits(text,{},now),undefined)
  assert.ok(changeLimits('考试日期是2030-02-29',{},now).error)
  assert.ok(changeLimits('每天25小时',{},now).error)
  assert.deepEqual(changeLimits('考试定在2030年3月4日，每天半小时，今天只有8分钟',{},now).next,
    {exam:'2030-03-04',daily:30,today:{day:'2030-03-01',minutes:8}})
})

test('after two failures isolate one condition across reopening, then withdraw help without advancing',async t=>{
  const f=await fixture(t)
  const plan=async()=>(await f.shelf()).lesson
  const attempt=(text,result='incorrect',assistance='none')=>{
    f.control.reply='模拟反馈\nTK_EVIDENCE '+JSON.stringify({node:a.name,result,assistance,
      probe:'explain',support:text,...(result==='incorrect'?{error:'concept'}:{})})
    return f.ask(text)
  }
  await f.ask('每天20分钟')
  await attempt('第一次模拟误判')
  assert.equal((await plan()).schedule.mode,'repair')
  const second=await attempt('第二次模拟误判')
  const isolated=await plan()
  assert.equal(isolated.schedule.mode,'isolate')
  assert.equal(isolated.schedule.minutes,5)
  assert.deepEqual(isolated.notYet,[b.name])
  assert.deepEqual(isolated.upcoming,[])
  const {head}=f.db.projectMemory.history({project:f.project})
  const reopened=f.db.projectMemory.snapshot({project:f.project,head,since:head,text:'继续练习'}).data
  assert.equal(reopened.lesson.schedule.mode,'isolate')
  assert.doesNotMatch(JSON.stringify(reopened),/模拟误判/)
  const tomorrow=f.db.projectStudy.forProject(f.project,Date.now()+86400001)
  assert.equal(tomorrow.due,true)
  assert.equal(tomorrow.schedule.mode,'isolate')
  await f.ask('今天临时有事，只剩4分钟，怎么学？')
  assert.equal((await plan()).schedule.minutes,4)
  const pause=await f.ask('今天没空')
  assert.match(pause.text,/辨别一个关键条件/)
  assert.doesNotMatch(pause.text,/独立回忆/)
  await f.ask('恢复今天的学习安排')
  await f.enable()
  const claim=f.cache.claim()
  assert.ok(f.cache.spend(claim,{limitId:'codex',primary:{usedPercent:1},secondary:{usedPercent:2}}))
  assert.equal(f.cache.finish(claim,[]),'researched')
  const job=f.cache.claim()
  assert.equal(job.packet.action,'contrast')
  assert.equal(job.packet.goal,isolated.prompt)
  assert.doesNotMatch(JSON.stringify(job.packet),/模拟误判|电流计算/)
  await f.enable(false)
  await f.call('ignorePractice',{project:f.project,uid:second.uid})
  assert.equal((await plan()).schedule.mode,'repair')
  await attempt('另一次模拟误判')
  await attempt('又一次模拟误判')
  assert.match((await plan()).prompt,/类比/)
  await attempt('根据提示回答','correct','hint')
  assert.equal((await plan()).schedule.mode,'fade')
  assert.equal((await plan()).node,a.name)
  await attempt('独立解释','correct')
  assert.equal((await plan()).state,'checkReason')
  f.control.reply='独立检验的新情境'
  await f.ask('换一道题')
  await attempt('换情境独立解释','correct')
  assert.equal((await plan()).schedule.mode,'transfer')
})

test('review and weak skills outrank available references, no speculative prerequisite promotion',()=>{
  const choose=(nodes,settings={})=>arrange(report(...nodes),settings,now,empty,locate,'')
  const first=choose([a,b])
  assert.equal(first.focus.name,b.name)
  assert.equal(first.schedule.deferred,a.name)
  assert.equal(choose([{...a,due:true,state:'demonstrated'},b]).schedule.mode,'review')
  const weak={...b,state:'guided'}
  assert.equal(choose([a,weak],{exam:'2030-03-03'}).focus.name,b.name)
  assert.equal(choose([a,weak],{daily:7}).schedule.minutes,7)
  const blocked={...b,canStart:false,waitingFor:[a.name]}
  const near=choose([a,blocked],{exam:'2030-03-03'})
  assert.equal(near.focus.name,a.name)
  assert.equal(near.schedule.mode,'probe')
  assert.equal(near.upcoming[0].requires,a.name)
  assert.deepEqual(choose([a,blocked],{exam:'2030-03-02'}).upcoming,[])
  assert.equal(choose([a],{exam:'2030-03-01'}).focus,undefined)
  assert.equal(choose([a],{exam:'2030-02-28'}).schedule.phase,'ended')
})

test('a timed commitment shortens this session without passing task text or counting all-day deadlines as meetings',()=>{
  const limits={daily:20}
  const task={title:'隔离标记 P19',due:'2030-03-01'}
  const plan=items=>arrange(report(a),limits,now,{find:({day})=>({items:day===task.due?items:[]})},locate,'')
  assert.equal(plan([task]).schedule.minutes,20)
  const timed=plan([{...task,remindAt:new Date(now+9*60000).toISOString()}])
  assert.equal(timed.schedule.minutes,5)
  assert.equal(timed.schedule.shortened,true)
  assert.doesNotMatch(JSON.stringify(timed),/P19/)
  const stopped=plan([{...task,due:new Date(now+4*60000).toISOString()}])
  assert.equal(stopped.focus,undefined)
  assert.equal(stopped.upcoming[0].node,a.name)
})

test('whole project journey, scheduling, recovery, no notification and acceptance use the local cache',async t=>{
  const f=await fixture(t)
  const plan=await f.ask('考试定在'+plus(8)+'，每天20分钟，今天只有8分钟')
  assert.equal(plan.planned,true)
  assert.match(plan.text,/还有 8 天/)
  assert.match(plan.text,/若已通过串联电阻/)
  const other=openStore(f.root,'learning')
  try{
    const later=other.projectStudy.forProject(f.project,Date.now()+36*3600000)
    assert.equal(later.schedule.minutes,20)
    assert.equal(other.daily.find({category:'task'}).items.length,0)
  }finally{other.close()}
  await f.enable()
  const engine={inspect:async()=>({rate:{limitId:'codex',primary:{usedPercent:5},secondary:{usedPercent:6}},available:new Set(['gpt-6.1-sol'])}),
    research:async()=>[],generate:async()=>({question:'模拟题 Q19',solution:'答案 S11',hint:'提示 H19',secondHint:'提示 H20',change:'模拟变化'})}
  assert.equal(await prepareProject(f.cache,engine),'researched')
  assert.equal(await prepareProject(f.cache,engine),'ready')
  assert.match((await f.ask('这几天怎么安排？')).text,/5 分钟/)
  assert.equal((await f.ask('行，就做这个')).text,'模拟题 Q19')
  assert.equal((await f.ask('提示')).text,'提示 H19')
  assert.equal(f.calls.length,1)
  f.control.reply='隔离判题\nTK_EVIDENCE '+JSON.stringify({node:a.name,assistance:'none',probe:'routine',support:'模拟作答',result:'correct'})
  const answer=await f.ask('模拟作答')
  assert.equal(answer.skill,a.name)
  await f.ask('考试改到'+plus(2))
  const {lesson}=await f.shelf()
  assert.equal(lesson.state,'guided')
  assert.equal(lesson.schedule.phase,'final')
  const suggestion=f.db.nextActions.choose({})
  assert.match(suggestion.tasks[0].title,/考前练习/)
  const ticket={ticket:suggestion.ticket,constraints:{},project:f.project}
  assert.equal(f.db.nextActions.start(ticket).status,'ready')
  assert.deepEqual(f.db.nextActions.choose({fresh:true}).tasks,[])
  const {head}=f.db.projectMemory.history({project:f.project})
  const reopen=f.db.projectMemory.snapshot({project:f.project,head,since:head,text:'继续练习'})
  assert.equal(reopen.data.lesson.state,'guided')
  assert.equal(reopen.data.recent,undefined)
  assert.match((await f.ask('今天没空')).text,/今天先休息/)
  assert.equal(f.db.nextActions.start(ticket).status,'changed')
  assert.equal((await f.shelf()).lesson.node,undefined)
  await f.ask('恢复今天的学习安排')
  assert.equal((await f.shelf()).lesson.state,'guided')
  await f.ask('考试改到'+plus(-1))
  assert.equal((await f.shelf()).lesson.schedule.phase,'ended')
  await f.ask('清除考试日期')
  assert.equal((await f.shelf()).lesson.schedule.left,undefined)
})
