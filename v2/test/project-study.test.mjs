import test from 'node:test'
import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {operation} from '../src/modules/approval.mjs'
import {splitReply} from '../src/modules/project-practice.mjs'

const topic='国家电网二批电工类考试'
const route={scope:topic,nodes:[{name:'串联电阻',requires:[]},{name:'电流计算',requires:['串联电阻']}]}
function setup(t){
  const f=trial()
  t.after(()=>f.close())
  const {db,a,b,control,call}=f
  const history=()=>db.projectMemory.history({project:a})
  const request=(project=a)=>({project,since:0,head:db.projectMemory.history({project}).head,text:'今天学点什么'})
  const context=(project=a)=>db.projectMemory.snapshot(request(project)).data
  const shelf=()=>call('projectShelf',{project:a,topic})
  const adopt=(params,project=a)=>call('projectCourse',{project,revision:db.projectMemory.history({project}).revision,confirmed:true,...params})
  async function ask(text,reply){
    control.reply=reply
    return call('projectAsk',{...request(),text})
  }
  async function propose(){
    const r=await ask('安排学习路线','试学路线\nTK_ROUTE '+JSON.stringify(route))
    assert.equal(r.text,'试学路线')
    assert.deepEqual(r.route.nodes,route.nodes)
    return r.uid
  }
  async function attempt(probe,assistance){
    const sample={node:'串联电阻',result:'correct',probe,assistance,support:'同一支路电流相同',
      ...(probe==='transfer'?{change:'从求电阻换成求电流'}:{})}
    const r=await ask(sample.support,'已核对\nTK_EVIDENCE '+JSON.stringify(sample))
    assert.equal(r.skill,sample.node)
    return r.uid
  }
  return {...f,history,context,shelf,adopt,ask,attempt,propose,request}
}

test('project route is opt-in, gates prerequisites, schedules delayed checks and reacts to corrections',async t=>{
  const {db,a,b,history,context,adopt,propose,attempt,ask,call,shelf}=setup(t)
  const proposal=await propose()
  assert.equal(context().lesson,undefined)
  assert.equal(history().course,undefined)
  await assert.rejects(call('projectCourse',{project:a,revision:1,proposal}))
  assert.equal((await adopt({proposal},b)).status,'skipped')
  assert.equal((await adopt({proposal})).status,'saved')
  assert.equal(history().course.proposal,proposal)
  const step=await call('projectShelf',{project:a,stepOnly:true})
  assert.deepEqual(Object.keys(step),['lesson'])
  assert.equal(step.lesson.node,context().lesson.node)
  assert.equal(step.lesson.prompt,undefined)
  assert.equal(step.lesson.material,undefined)
  assert.deepEqual(await call('projectShelf',{project:b,stepOnly:true}),{})
  assert.equal(context(b).lesson,undefined)
  assert.equal(context().lesson.node,'串联电阻')
  assert.equal(context().lesson.verified,false)
  await attempt('routine','hint')
  assert.equal(context().lesson.state,'guided')
  await ask('再来','独立解释题')
  await attempt('explain','none')
  assert.equal(context().lesson.state,'checkTransfer')
  assert.deepEqual(context().lesson.notYet,['电流计算'])
  assert.match(context().lesson.prompt,/反求/)
  await ask('再来','变式题')
  const uid=await attempt('transfer','none')
  const {lesson}=await shelf()
  assert.equal(lesson.node,'电流计算')
  assert.equal(lesson.reviewNode,'串联电阻')
  const later=Date.parse(lesson.reviewAt)+1
  const due=db.projectStudy.forProject(a,later)
  assert.equal(due.node,'串联电阻')
  assert.equal(due.due,true)
  assert.match(db.nextActions.choose({},later).tasks[0].title,/复习 · 串联电阻/)
  assert.equal(db.nextActions.choose({fresh:true},later).tasks.length,0)
  assert.equal(db.nextActions.choose({energy:'rest'},later).tasks.length,0)
  assert.equal(db.nextActions.choose({}).tasks.length,0)
  assert.equal((await call('ignorePractice',{project:a,uid})).status,'saved')
  assert.equal(context().lesson.node,'串联电阻')
  assert.equal((await adopt({})).status,'saved')
  assert.equal(context().lesson,undefined)
  assert.equal(db.recent({kind:'daily'}).items.length,0)
})

test('existing course requires explicit association, uses real progress and blocks a changed edition',async t=>{
  const {db,context,adopt,shelf,a,b,request}=setup(t)
  const save=(expectedVersion,course)=>db.save(operation({topic,expectedVersion,basis:'observed',
    assistance:'none',attempt:'同一电流',nextExercise:'变式题',course,
    assessment:{node:'串联电阻',result:'correct',probe:'explain',support:'同一电流'}}))
  assert.equal(save(0,{...route,sources:[]}).status,'saved')
  const {candidate}=await shelf()
  assert.equal(context().lesson,undefined)
  const {source,edition}=candidate
  assert.equal((await adopt({topic,source,edition})).status,'saved')
  assert.equal(context().lesson.state,'checkTransfer')
  assert.equal(context(b).lesson,undefined)
  const ticket=db.projectMemory.snapshot(request(a))
  assert.equal(save(1,{...route,sources:[],scope:'新版'}).status,'saved')
  assert.equal(db.projectMemory.valid(ticket),false)
  assert.equal(context().lesson.stale,true)
  assert.equal((await adopt({topic,source,edition})).status,'skipped')
})

test('material is localized to a confirmed project and edition, never sends a local-only excerpt',async t=>{
  const {db,a,b,context,adopt,propose,call,shelf,request}=setup(t)
  await adopt({proposal:await propose()})
  const book={key:'sample',title:'模拟讲义',source:'隔离库',format:'markdown',topics:[topic],body:'# 串联电阻\n串联电阻测试标记',share:true}
  const {uid}=db.library.put(book)
  assert.equal((await shelf()).loose[0].uid,uid)
  const link={project:a,uid,topic,version:1,confirmed:true}
  assert.equal((await call('projectBook',{...link,expectedRevision:0,excerpts:false})).status,'saved')
  assert.equal(context().lesson.material,undefined)
  const read={project:a,uid,topic,version:1,section:1,linkRevision:1,expectedRevision:0}
  assert.match((await call('projectPassage',read)).quote,/测试标记/)
  assert.equal((await call('projectPassage',{...read,project:b})).quote,undefined)
  assert.equal((await call('projectBook',{...link,expectedRevision:1,excerpts:true})).status,'saved')
  const ctx=context()
  assert.equal(ctx.lesson.material.uid,uid)
  assert.ok(!JSON.stringify(ctx).includes('测试标记'))
  assert.equal(context(b).lesson,undefined)
  assert.equal(db.projectMemory.snapshot({...request(),fresh:true}).data.lesson,undefined)
  const ticket=db.projectMemory.snapshot(request())
  assert.equal((await call('removeProjectBook',{project:a,uid,topic,expectedRevision:2})).status,'saved')
  assert.equal(db.projectMemory.valid(ticket),false)
  assert.equal(context().lesson.material,undefined)
})

test('invalid dependency graphs never become project routes',()=>{
  assert.equal(splitReply('说明\nTK_ROUTE '+JSON.stringify({...route,nodes:[{name:'甲',requires:['乙']},{name:'乙',requires:['甲']}]})).route,undefined)
})
