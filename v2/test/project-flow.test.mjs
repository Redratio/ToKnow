import test from 'node:test'
import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'

function setup(t){
  const x=trial()
  t.after(()=>x.close())
  x.ask=(project,text,head=0,since=0)=>x.call('projectAsk',{project,text,head,since})
  return x
}
test('same name, separate tools, history and bounded context',async t=>{
  const {db,ask,call,a,b,calls}=setup(t)
  const list=await call('projectList',{name:'电路'})
  assert.deepEqual(list.items.map(i=>i.uid).sort(),[a,b].sort())
  let {head,archive}=await ask(a,'首次问题')
  assert.equal(archive,'saved')
  assert.ok(calls[0].options.includes('mcp_servers.toknow.env.TOKNOW_PROJECT_UID='+JSON.stringify(a)))
  assert.equal(calls[0].thread.ephemeral,true)
  assert.equal(calls[0].thread.sandbox,'read-only')
  assert.equal(calls[0].turn.model,'gpt-6.1-sol')
  assert.equal(calls[0].closed,true)
  await ask(b,'另一个问题')
  assert.doesNotMatch(calls[1].context,/模拟备考|首次问题/)
  assert.match(calls[1].context,/模拟实验报告/)
  assert.equal(db.recent({kind:'turn'}).items.length,0)
  head=(await ask(a,'再次打开',head,head)).head
  assert.doesNotMatch(calls.at(-1).context,/首次问题/)
  head=(await ask(a,'接上次',head)).head
  assert.match(calls.at(-1).context,/首次问题/)
  assert.doesNotMatch(calls.at(-1).context,/另一个问题/)
  for(let i=0;i<7;i++)head=(await ask(a,'备考'+i+'甲'.repeat(500),head)).head
  assert.doesNotMatch(calls.at(-1).context,/备考2/)
  assert.match(calls.at(-1).context,/备考3/)
  const page=await call('projectHistory',{project:a})
  assert.equal(page.items.length,8)
  const older=await call('projectHistory',{project:a,before:page.before})
  assert.equal(older.items.length,2)
  assert.equal(older.items.at(-1).prompt,'首次问题')
})
test('a corrected decision fences earlier suggestions without erasing evidence',async t=>{
  const {call,ask,a,calls}=setup(t)
  const decide=(text,head)=>call('projectDecision',{project:a,text,head})
  let {head}=await decide('先讲理论',0)
  head=(await ask(a,'先学定义',head)).head
  assert.match(calls.at(-1).context,/先讲理论/)
  assert.equal((await decide('过期修改',0)).status,'conflict')
  head=(await decide('先看题目',head)).head
  head=(await ask(a,'继续',head)).head
  assert.match(calls.at(-1).context,/先看题目/)
  assert.doesNotMatch(calls.at(-1).context,/先讲理论|先学定义/)
  head=(await ask(a,'不要参考历史',head)).head
  assert.doesNotMatch(calls.at(-1).context,/先看题目|recent/)
  head=(await decide('',head)).head
  await ask(a,'继续',head)
  assert.doesNotMatch(calls.at(-1).context,/decision|recent/)
  assert.equal((await call('projectHistory',{project:a})).items.at(-1).prompt,'先讲理论')
})
test('only linked date is projected locally and authorized reading pointer goes to model',async t=>{
  const {db,a,b,call,calls,ask}=setup(t)
  const {uid}=db.daily.create({category:'task',title:'私人任务',due:'2030-01-01'})
  db.projects.link({project:a,uid,version:1,enabled:true,expectedRevision:0})
  const list=await call('projectList',{name:'电路'})
  assert.equal(list.items.find(i=>i.uid===a).linkedDue,'2030-01-01')
  assert.equal(list.items.find(i=>i.uid===b).linkedDue,undefined)
  assert.doesNotMatch(JSON.stringify(list),/私人任务/)
  const topic='国家电网二批电工类考试'
  const book=db.library.put({key:'one',title:'模拟记录',source:'隔离样本',format:'text',topics:[topic],body:'# 记录一\n原文样本',share:true})
  const ref={project:a,uid:book.uid,topic,version:1,expectedRevision:0}
  db.projects.attach({...ref,excerpts:true})
  db.projects.checkpoint({...ref,section:1,note:'私人标注',linkRevision:1})
  await ask(a,'接着读')
  assert.match(calls[0].context,/reading/)
  assert.doesNotMatch(calls[0].context,/原文样本|私人标注|私人任务|2030/)
  await ask(b,'接着读')
  assert.doesNotMatch(calls[1].context,/reading/)
})
test('bound concurrent requests, discard result after project pause',async t=>{
  const {db,ask,a,b,c,control,calls}=setup(t)
  const gate=Promise.withResolvers(),started=Promise.withResolvers()
  control.wait=()=>{if(calls.length===2)started.resolve();return gate.promise}
  const first=ask(a,'问题甲'),second=ask(b,'问题乙')
  await started.promise
  assert.equal((await ask(a,'重复')).status,'busy')
  assert.equal((await ask(c,'过载')).status,'busy')
  db.projects.edit({uid:a,state:'paused',expectedRevision:1})
  gate.resolve()
  for(const r of await Promise.all([first,second]))assert.equal(r.status,'conflict')
  assert.ok(calls.every(c=>c.closed))
  assert.equal((await ask(a,'已暂停')).status,'skipped')
  assert.equal(calls.length,2)
})
test('no send on recording opt-out or pause, no silent model downgrade',async t=>{
  const {db,ask,a,control,calls}=setup(t)
  await ask(a,'/once 临时问题')
  assert.equal(calls.length,0)
  control.model='bad'
  assert.match((await ask(a,'问题')).error,/6\.1/)
  assert.equal(calls[0].turn,undefined)
  control.model=undefined
  control.extraTools={read_profile:{}}
  assert.match((await ask(a,'问题')).error,/未发送/)
  assert.equal(calls[1].context,undefined)
  assert.equal(calls[1].turn,undefined)
  db.access.pause(true)
  assert.equal((await ask(a,'问题')).paused,true)
  assert.equal(calls.length,2)
})
