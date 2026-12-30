import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {trial} from './project-flow.mjs'
import {first} from './fixture.mjs'
function setup(t){
  const f=trial()
  t.after(()=>f.close())
  const {db,call}=f
  f.task=(project,title,due=null)=>{
    const {uid}=db.daily.create({category:'task',title,due})
    if(project)db.projects.link({project,uid,version:1,enabled:true,expectedRevision:0})
    return uid
  }
  f.hint=(sourceId,user)=>{
    db.archive({sourceId,conversationId:'test',policy:'record',user,assistant:'知道了'})
    return db.profile.fromTurn(sourceId,user).changes[0]
  }
  f.next=q=>call('nextAction',q??{})
  return f
}
test('momentary requests carry only the declared constraints',()=>{
  const src=readFileSync(new URL('../src/desk/bridge.js',import.meta.url),'utf8')
  const parse=runInNewContext(src+'\nnextRequest',{window:{addEventListener(){}}})
  const accepts=runInNewContext(src+'\nacceptsSuggestion',{window:{addEventListener(){}}})
  for(const s of ['行，就做这个','好，就这个。','开始吧'])assert.ok(accepts(s))
  for(const s of ['不行，就做这个吗','行','假设我说就做这个','不做这个'])assert.ok(!accepts(s))
  const q=parse('我只有十分钟，有点累，现在适合做什么？')
  assert.equal(q.minutes,10)
  assert.equal(q.energy,'low')
  assert.equal(parse('我有半小时，现在先做什么？').minutes,30)
  assert.equal(parse('我有一个小时30分钟，现在先做什么？').minutes,90)
  assert.equal(parse('不太累，现在先做什么？').energy,'normal')
  assert.equal(parse('现在不累，先干啥').energy,'high')
  for(const s of ['我没空','我没有空','我没有时间','我没时间'])assert.equal(parse(s+'，现在做什么')?.minutes,0,s)
  for(const s of ['我不想做事','我想休息','我需要休息'])assert.equal(parse(s+'，现在做什么')?.energy,'rest',s)
  for(const s of ['我不想休息','我不需要休息','我不是想休息'])assert.notEqual(parse(s+'，现在做什么')?.energy,'rest',s)
  assert.equal(parse('不参考档案，我该做什么？').fresh,true)
  for(const s of ['如果只有十分钟，现在做什么','/once 我只有10分钟，先做什么','下一个项目要做什么','测试一下，现在做什么？'])assert.equal(parse(s),undefined)
})
test('compound availability never uses just the last part of a number',()=>{
  const src=readFileSync(new URL('../src/desk/bridge.js',import.meta.url),'utf8')
  const parse=runInNewContext(src+'\nnextRequest',{window:{addEventListener(){}}})
  for(const [span,minutes] of [
    ['一个半小时',90],['两个半小时',150],['一个小时三十分钟',90],['一小时零五分钟',65],
    ['1.5小时',90],['０．５小时',30],['半个小时',30],['1小时05分钟',65],['1440分钟',1440]
  ])assert.equal(parse('我有'+span+'，现在先做什么？')?.minutes,minutes,span)
  for(const span of ['1441分钟','10000分钟','一小时80分钟','10到20分钟','15分钟或半小时','-2小时','1.25分钟'])
    assert.equal(parse('我有'+span+'，现在先做什么？')?.unclearTime,true,span)
})
test('importance is explicit and reversible; an imminent deadline wins over focus',async t=>{
  const {a,b,call,task,next,calls,db}=setup(t)
  const short=task(a,'核对清单（5分钟）')
  const long=task(b,'整理报告（30分钟）')
  const change=(revision,priority)=>call('projectPriority',{project:b,revision,priority})
  assert.equal((await change(1,true)).status,'saved')
  assert.equal((await change(1,false)).status,'conflict')
  assert.equal((await next({minutes:35,energy:'high'})).tasks[0].uid,long)
  assert.equal((await next({minutes:40})).tasks[0].minutes,30)
  assert.equal((await next({minutes:40,energy:'rest'})).tasks.length,0)
  const r=await next({minutes:10,energy:'low'})
  assert.equal(r.tasks[0].uid,short)
  assert.equal(r.more,true)
  const other=await next({minutes:10,energy:'low',skip:[short]})
  assert.equal(other.tasks[0].uid,long)
  assert.ok(other.tasks[0].minutes<=8)
  assert.match(other.tasks[0].description,/重点/)
  const now=Date.UTC(2030,1,1,10)
  for(let i=0;i<26;i++)task(null,'旧事项 '+i,'2030-01-01')
  const urgent=task(null,'及时提交',new Date(now+600000).toISOString())
  assert.equal(db.nextActions.choose({energy:'high'},now).tasks[0].uid,urgent)
  assert.equal((await change(2,false)).status,'saved')
  assert.equal((await call('projectHistory',{project:b})).priority,false)
  assert.equal(calls.length,0)
})
test('personal time decays, explicit correction overrides without changing personal records',async t=>{
  const {db,task,hint,next}=setup(t)
  const uid=task(null,'核对材料')
  const time=hint('time','我现在有10分钟')
  hint('energy','我现在有点累')
  const r=await next()
  assert.equal(r.tasks[0].minutes,8)
  assert.match(r.tasks[0].description,/近期自述/)
  assert.equal(db.nextActions.choose({},Date.now()+360000).tasks[0].minutes,4)
  assert.equal((await next({minutes:20,energy:'normal'})).tasks[0].minutes,10)
  assert.equal((await next()).tasks[0].minutes,8)
  assert.equal(db.profile.revise({...time,action:'replace',text:'我现在没空'}).status,'saved')
  assert.equal((await next()).tasks.length,0)
  assert.equal((await next({fresh:true})).tasks[0].uid,uid)
  assert.equal((await next({energy:'rest',minutes:25})).tasks.length,0)
  db.access.pause(true)
  assert.equal((await next({fresh:true})).paused,true)
})
test('reading position and task completion drive the next step, never the note or raw text',async t=>{
  const {db,a,b,next,task,calls,call}=setup(t)
  const topic='国家电网二批电工类考试'
  const {uid}=db.library.put({key:'sample',source:'模拟',title:'私人书名',format:'text',body:'# 第一节\n模拟\n# 第二节\n材料正文\n# 第三节\n下文',topics:[topic]})
  const ref={project:a,uid,topic,version:1,expectedRevision:0}
  db.projects.attach(ref)
  db.projects.checkpoint({...ref,section:2,note:'私人想法',linkRevision:1})
  const id=task(b,'整理文件（20分钟）')
  const a1=await next({energy:'low'})
  assert.match(a1.tasks[0].title,/第 2 节/)
  assert.doesNotMatch(JSON.stringify(a1),/私人想法|私人书名|材料正文/)
  const request={ticket:a1.ticket,project:a,constraints:{energy:'low'}}
  const result=await call('startAction',request)
  assert.equal(result.passage.note,'私人想法')
  assert.match(result.passage.quote,/材料正文/)
  const {cursor}=result.passage
  const saved=await call('advanceReading',cursor)
  assert.match(saved.passage.quote,/下文/)
  assert.equal(saved.passage.note,'私人想法')
  assert.equal(db.projects.open({uid:a}).resume.section,3)
  assert.equal((await call('advanceReading',cursor)).status,'conflict')
  assert.equal((await call('startAction',request)).status,'changed')
  assert.equal((await next({minutes:25})).tasks[0].uid,id)
  db.daily.edit({uid:id,expectedVersion:1,done:true})
  assert.equal((await next()).tasks[0].projects[0].uid,a)
  db.projects.edit({uid:a,expectedRevision:1,state:'paused'})
  assert.equal((await next()).tasks.length,0)
  assert.equal(calls.length,0)
})
test('only a linked visible learning draft contributes progress',async t=>{
  const {db,a,next,call}=setup(t)
  const topic='国家电网二批电工类考试'
  const change={...first,topic,basis:'observed',nextExercise:'模拟练习',attempt:'私有作答',assistance:'unknown'}
  assert.equal(db.save(change).status,'saved')
  assert.equal(db.save({...change,sourceId:'turn-2',requestId:'sample-2',expectedVersion:1,inProgress:true}).status,'saved')
  assert.equal((await next()).tasks.length,0)
  const {uid}=db.recent({kind:'learning'}).items[0]
  const link={project:a,uid,version:2,expectedRevision:0,enabled:true}
  db.projects.link(link)
  const r=await next()
  assert.match(r.tasks[0].title,/未完成/)
  assert.doesNotMatch(JSON.stringify(r),/私有作答|模拟练习/)
  const request={ticket:r.ticket,constraints:{},project:a}
  const work=await call('startAction',request)
  assert.equal(work.study.attempt,'私有作答')
  assert.equal(work.study.question,'模拟练习')
  db.projects.link({...link,expectedRevision:1,enabled:false})
  assert.equal((await call('startAction',request)).status,'changed')
  assert.equal((await next()).tasks.length,0)
})
test('acceptance rechecks the exact suggestion, scope, deadline and completion without model calls',async t=>{
  const {db,a,b,c,call,task,next,calls}=setup(t)
  const uid=task(a,'核对报告','2030-02-01')
  db.projects.link({project:b,uid,version:1,expectedRevision:0,enabled:true})
  const now=new Date().toISOString().slice(0,10)
  db.daily.edit({uid,expectedVersion:1,due:now})
  const request={ticket:(await next()).ticket,constraints:{}}
  for(const project of [undefined,c])assert.equal((await call('startAction',{...request,project})).status,'changed')
  const r=await call('startAction',{...request,project:b})
  assert.equal(r.project.uid,b)
  assert.equal(r.task.uid,uid)
  assert.equal(r.task.done,false)
  db.daily.edit({uid,expectedVersion:2,done:true})
  const solo=task(null,'取件')
  assert.equal((await call('startAction',{...request,project:a})).status,'changed')
  const standalone={ticket:(await next()).ticket,constraints:{}}
  assert.equal((await call('startAction',standalone)).task.uid,solo)
  db.access.pause(true)
  assert.equal((await call('startAction',standalone)).paused,true)
  assert.equal(calls.length,0)
})
