import assert from 'node:assert/strict'
import {fixture} from './project-ready-fixture.mjs'
import {desk} from '../src/desk/service.mjs'
import {connect} from '../src/rpc.mjs'
import {localDay} from '../src/modules/project-plan.mjs'

if(process.argv[2]!=='--use-subscription')throw Error('Explicit --use-subscription required')
const real=Date.now
const start=real()
let day=0,offset=0
function advance(d){
  const clock=new Date(start)
  clock.setDate(clock.getDate()+d)
  offset=clock.getTime()-start
  day=d
}
Date.now=()=>real()+offset
const f=await fixture()
let live,head=f.db.projectMemory.history({project:f.project}).head,since=head
let turns=0
async function transport(...args){
  const client=await connect(...args)
  return {close:()=>client.close(),request(method,params){
    if(method==='turn/start')console.log('subscription',++turns,params.model)
    return client.request(method,params)
  }}
}
async function open(d){
  await live?.close()
  advance(d)
  since=head
  live=desk(f.root,{transport})
}
async function ask(text){
  const {lesson:before}=await f.shelf()
  const r=await live.handle('projectAsk',{head,since,project:f.project,text})
  assert.equal(r.archive,'saved',r.error)
  head=r.head
  const {lesson}=await f.shelf()
  console.log('day',day+1,text,before.node,before.state,before.schedule.minutes,'=>',r.skill,lesson.node,lesson.state,lesson.schedule.mode,lesson.schedule.minutes)
  console.log(r.text.slice(0,380))
  return lesson
}
try{
  advance(5)
  const exam=localDay(Date.now())
  await open(0)
  await ask('考试定在'+exam+'，每天20分钟，今天只有8分钟')
  await ask('继续练习')
  await ask('我觉得串联的总电阻就是把两个电阻并起来算，先把它们的倒数加起来再取倒数。')
  await ask('我还是认为串联以后多了一条路，所以总电阻应该比最小的那个还小。')
  await open(1)
  const short=await ask('今天临时有事，只剩5分钟，怎么学？')
  assert.ok(short.schedule.minutes<=5)
  assert.equal((await ask('今天没空')).schedule.minutes,0)
  await ask('这几天怎么安排？')
  await open(2)
  const resumed=await ask('今天学什么？')
  assert.ok(resumed.schedule.minutes>0)
  assert.equal(resumed.node,'串联电阻')
  await ask('继续练习')
  await ask('我现在的理解是串联只有一条路径，电流相同，电压相加。把总电压除以同一个电流，总电阻就等于各个电阻之和。')
  await open(3)
  await ask('今天学什么？')
  await ask('继续练习')
  console.log('turns',turns)
}finally{Date.now=real;await live?.close();await f.close()}
