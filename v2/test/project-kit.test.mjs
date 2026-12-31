import test from 'node:test'
import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {prepareProject,combinedQueue} from '../src/desk/project-idle.mjs'

const rate={limitId:'codex',primary:{usedPercent:4},secondary:{usedPercent:9}}
const inspect=async()=>({rate,available:new Set(['gpt-6.1-sol'])})
const body={next:'核对验收口径',gap:'交付日期待核对',starter:'验收记录 W31\n日期 [待定]',terms:['抽查比例','签收人']}
function setup(t,name='设备验收',purpose='整理验收报告'){
  const f=trial({empty:true})
  t.after(()=>f.close())
  const {db,call}=f
  const project=db.projects.create({kind:'project',name,purpose}).uid
  const kit=db.projectKit
  const shelf=async()=>(await call('projectShelf',{project})).kit
  const enable=(params={})=>call('projectKit',{project,revision:1,enabled:true,...params})
  function task(title){
    const {uid}=db.daily.create({category:'task',title,detail:'关联详情 K70'})
    db.projects.link({project,uid,version:1,enabled:true,expectedRevision:0})
    return uid
  }
  return {...f,project,kit,enable,shelf,task,queue:combinedQueue(db.projectReady,kit)}
}

test('work: local-only reading hits stay local, the draft follows progress and only relevant dialogue',async t=>{
  const f=setup(t)
  const {db,project}=f
  const task=f.task('核对抽查比例')
  const {uid}=db.library.put({key:'kit',title:'本机文件 X17',source:'合成',topics:['流程'],format:'markdown',share:false,body:'# 抽查比例\n仅本机 Z98'})
  db.projects.attach({project,uid,topic:'流程',version:1,expectedRevision:0})
  assert.equal(f.queue.delay(),undefined)
  assert.equal((await f.shelf()).hits[0].text,'抽查比例')
  assert.equal((await f.enable()).status,'saved')
  const inputs=[]
  const api={inspect,generate:async input=>{inputs.push(input);return body}}
  assert.equal(await prepareProject(f.queue,api),'ready')
  assert.equal(inputs[0].packet.open[0].title,'核对抽查比例')
  assert.ok(!JSON.stringify(inputs).includes(task))
  const offer=db.nextActions.choose({})
  assert.equal(db.nextActions.start({ticket:offer.ticket,project,constraints:{}}).showKit,true)
  const suggestion=db.codexActions.suggest({})
  assert.doesNotMatch(JSON.stringify(suggestion),/W31/)
  const {ticket:token,issued,constraints}=suggestion
  assert.equal(db.codexActions.start({ticket:token,issued,constraints,project}).proposal.starter,body.starter)
  const fresh=db.nextActions.choose({fresh:true})
  assert.equal(db.nextActions.start({ticket:fresh.ticket,project,constraints:{fresh:true}}).showKit,undefined)
  assert.doesNotMatch(JSON.stringify(inputs),/K70|X17|Z98/)
  const r=await f.shelf()
  assert.equal(r.draft.starter,body.starter)
  assert.ok(r.missing.includes('签收人'))
  const snapshot=text=>db.projectMemory.snapshot({project,text,head:0,since:0})
  assert.equal(snapshot('聊一聊').data.proposal,undefined)
  const ticket=snapshot('下一步需要什么？')
  assert.equal(ticket.data.proposal.starter,body.starter)
  assert.equal(await prepareProject(f.queue,api),undefined)
  db.daily.edit({uid:task,expectedVersion:1,done:true})
  assert.equal(db.projectMemory.valid(ticket),false)
  assert.equal((await f.shelf()).state,'complete')
  assert.equal((await f.shelf()).draft,undefined)
  assert.equal(inputs.length,1)
  f.task('确认签收人')
  assert.equal(f.queue.delay(),0)
  assert.equal(await prepareProject(f.queue,api),'ready')
  assert.deepEqual(inputs[1].packet.done,['核对抽查比例'])
  assert.equal(inputs[1].packet.open[0].title,'确认签收人')
})

test('suggest unassigned matches locally but never reattach removed books or reveal other projects',async t=>{
  const f=setup(t)
  const other=f.db.projects.create({kind:'project',name:'别的项目'}).uid
  f.task('确认签收人')
  const book=key=>f.db.library.put({key,title:key,format:'markdown',body:'样例材料',source:'模拟',topics:['签收人','其他主题'],share:false}).uid
  const first=book('候选'),second=book('已移除'),third=book('其他项目')
  const ref={uid:second,project:f.project,topic:'签收人',version:1,expectedRevision:0}
  f.db.projects.attach(ref)
  f.db.projects.detach({uid:second,project:f.project,topic:'签收人',expectedRevision:1})
  f.db.projects.attach({...ref,project:other,uid:third,topic:'其他主题'})
  assert.deepEqual((await f.shelf()).candidates.map(x=>x.uid),[first])
  assert.equal(f.db.projects.materials({project:f.project}).items.length,0)
})

test('quota protection and changed progress discard a running job and never reactivate an old grant',async t=>{
  const f=setup(t)
  const uid=f.task('确认数量')
  await f.enable()
  assert.equal(await prepareProject(f.queue,{inspect:async()=>({})}),'quota')
  const old=await f.shelf()
  assert.equal(old.state,'quota')
  await f.enable({grant:old.grant})
  const job=f.queue.claim()
  assert.ok(f.queue.spend(job,rate))
  f.db.daily.edit({uid,expectedVersion:1,done:true})
  assert.equal(f.queue.finish(job,body),'stale')
  assert.equal((await f.enable({enabled:false,grant:old.grant})).status,'conflict')
  f.db.access.pause(true)
  assert.equal(f.queue.claim(),undefined)
  assert.equal(f.queue.delay(),undefined)
})

test('life: only an explicit public subject goes to search, then approved leads go to drafting',async t=>{
  const f=setup(t,'搬家 L13','准备搬家核对单')
  const topic='搬家打包指南'
  assert.equal((await f.enable({topic:'私人地址'})).status,'skipped')
  await f.enable({topic})
  const ref={scope:topic,title:'公开样例',url:'https://example.org/docs',kind:'other',opened:true,locator:'第2节',finding:'模拟线索',checked:'2026-12-01'}
  const requests=[]
  const api={inspect,research:async q=>{requests.push(q);return [ref]},generate:async input=>{
    requests.push(input.packet)
    return {...body,starter:'搬家核对单'}
  }}
  assert.equal(await prepareProject(f.queue,api),'researched')
  assert.deepEqual(requests,[topic])
  assert.equal(await prepareProject(f.queue,api),'ready')
  assert.equal(requests[1].leads[0].finding,ref.finding)
  assert.equal((await f.shelf()).refs[0].host,'example.org')
  assert.equal(f.db.daily.find({category:'task'}).items.length,0)
})

test('interest: no automatic plan from a bare name and no late draft after revocation',async t=>{
  const f=setup(t,'胶片摄影','')
  await f.enable()
  const {grant,state}=await f.shelf()
  assert.equal(state,'goal')
  assert.equal(f.queue.claim(),undefined)
  await f.call('projectDecision',{project:f.project,head:0,text:'试试一组逆光照片'})
  assert.equal((await f.enable()).status,'conflict')
  const job=f.kit.claim()
  assert.equal(job.packet.decision,'试试一组逆光照片')
  assert.ok(f.kit.spend(job,rate))
  await f.enable({enabled:false,grant})
  assert.equal(f.kit.finish(job,body),'stale')
  assert.equal(f.kit.delay(),undefined)
  assert.equal(f.db.daily.find({category:'task'}).items.length,0)
})
