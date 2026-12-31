import test from 'node:test'
import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {fixture} from './project-ready-fixture.mjs'
import {parseFeedback} from '../src/modules/project-feedback.mjs'
import {openStore} from '../src/store.mjs'
import {join} from 'node:path'
import {databaseName} from '../src/db/database.mjs'
import {readDatabase,checkConnection} from '../src/maintenance/check.mjs'
import {annotations} from '../src/maintenance/records.mjs'

test('a paused, archived or hidden sibling still shares the task until explicitly detached',async t=>{
  const f=setup(t),dir=f.db.projects
  const parent=dir.create({kind:'workspace',name:'交付'}).uid
  const other=dir.create({kind:'project',name:'搬家',parent}).uid
  const uid=f.task('交还门卡')
  const link={project:other,uid,version:1}
  assert.equal(dir.link({...link,enabled:true,expectedRevision:0}).status,'saved')
  const finish=()=>f.ask('交还门卡完成了')
  for(const [id,state,revision] of [[other,'paused',1],[other,'archived',2],[other,'active',3],[parent,'paused',1]]){
    assert.equal(dir.edit({uid:id,state,expectedRevision:revision}).status,'saved')
    assert.match((await finish()).error,/核对/)
    assert.equal(f.db.daily.lookup(uid).version,1)
  }
  assert.equal(dir.edit({uid:parent,state:'active',expectedRevision:2}).status,'saved')
  assert.equal(dir.link({...link,enabled:false,expectedRevision:1}).status,'saved')
  assert.equal((await finish()).feedback.done,true)
})

test('old deadlines and partial work survive later links and completed tasks',async t=>{
  const f=setup(t),project=f.b,day='2031-07-03'
  const uid=f.task('撰写报告',project,{due:day})
  await f.ask('报告基本写完了，就差附件')
  const newer=Array.from({length:25},(_,i)=>f.task('清点物品'+i))
  const kit=()=>f.db.projectKit.summary(project)
  const overview=async()=> (await f.call('projectList',{})).items.find(p=>p.uid===project)
  assert.equal((await overview()).linkedDue,day)
  assert.match(kit().next,/附件/)
  assert.match(JSON.stringify(f.db.projectMemory.snapshot({project,head:f.db.projectMemory.history({project}).head,since:0,text:'继续'}).data.progress),/附件/)
  assert.equal(f.db.projectKit.enable({project,revision:1,enabled:true}).status,'saved')
  for(const id of newer)f.db.daily.edit({uid:id,expectedVersion:1,done:true})
  assert.notEqual(kit().state,'complete')
  assert.ok(JSON.stringify(f.db.nextActions.choose({minutes:30})).includes('撰写报告'))
  const at=day+'T11:00:00+08:00'
  f.task('提交清单',project,{due:at})
  assert.equal((await overview()).linkedDue,at)
  assert.equal(kit().next,'提交清单')
  assert.equal(f.db.daily.lookup(uid).done,false)
})

function exported(f){
  const db=readDatabase(join(f.root,'learning',databaseName))
  try{
    checkConnection(db)
    return [...annotations(db)]
  }finally{db.close()}
}

function setup(t){
  const f=trial()
  t.after(()=>f.close())
  const task=(title,p=f.b,options={})=>{
    const {uid}=f.db.daily.create({category:'task',title,...options})
    f.db.projects.link({project:p,uid,version:1,enabled:true,expectedRevision:0})
    return uid
  }
  const ask=(text,other={})=>f.call('projectAsk',{project:f.b,head:f.db.projectMemory.history({project:f.b}).head,since:0,text,...other})
  return {...f,task,ask}
}

test('a blank project can resume from the home chat without a task or a reminder',async t=>{
  const f=trial({empty:true})
  t.after(()=>f.close())
  const {uid:project}=await f.call('createProject',{name:'验收报告',confirmed:true})
  const {uid:other}=await f.call('createProject',{name:'旅行',confirmed:true})
  const ask=text=>f.call('projectAsk',{project,head:f.db.projectMemory.history({project}).head,since:0,text})
  assert.match((await f.call('ask',{text:'验收报告基本写完了，就差附件'})).text,/附件/)
  assert.match((await ask('旅行只差车票')).error,/未改/)
  assert.match((await ask('上次做到哪了？')).text,/附件/)
  assert.match((await ask('说错了，只差封面')).text,/封面/)
  const ticket=await f.call('nextAction',{minutes:12})
  assert.equal(ticket.tasks[0].uid,project)
  assert.doesNotMatch(JSON.stringify(ticket),/附件/)
  const resume=await f.call('startAction',{project,ticket:ticket.ticket,constraints:{minutes:12}})
  assert.equal(resume.kind,'progress')
  assert.match(resume.step,/封面/)
  assert.equal(f.db.projectMemory.snapshot({project:other,head:0,since:0,text:'继续'}).data.progress,undefined)
  assert.equal(f.db.nextActions.choose({fresh:true}).tasks.length,0)
  assert.equal(f.db.daily.find({category:'task'}).items.length,0)
  await ask('会议耽误了，明天再做')
  assert.equal(f.db.nextActions.choose({}).tasks.length,0)
  await ask('现在继续做')
  assert.equal(f.calls.length,0)
  await ask('接着做吧')
  assert.match(f.calls.at(-1).context,/封面/)
  assert.doesNotMatch(f.calls.at(-1).context,/附件/)
  await ask('完成了')
  assert.equal(f.db.nextActions.choose({}).tasks.length,0)
  assert.equal(f.db.projectMemory.exists(),true)
})

test('home update changes the next step and preparation; deferring is temporary and reversible',async t=>{
  const f=setup(t)
  const uid=f.task('撰写报告（30分钟）')
  const text='报告基本写完了，就差附件'
  assert.equal(parseFeedback(text).name,'报告')
  const r=await f.call('ask',{text})
  assert.equal(r.local,true)
  assert.match(r.text,/附件/)
  assert.equal(f.db.daily.lookup(uid).done,false)
  const next=()=>f.db.nextActions.choose({minutes:40})
  assert.match(next().tasks[0].description,/附件/)
  assert.doesNotMatch(JSON.stringify(f.db.nextActions.choose({fresh:true})),/附件/)
  const kit=()=>f.db.projectKit.summary(f.b)
  assert.match(kit().next,/附件/)
  assert.equal(f.db.projectKit.enable({project:f.b,revision:1,enabled:true}).status,'saved')
  const job=f.db.projectKit.claim()
  assert.equal(job.packet.open[0].remaining,'附件')
  const focusTask={uid,version:1}
  const wait=await f.ask('会议耽误了，明天再做',{focusTask})
  assert.equal(wait.archive,'saved')
  assert.equal(next().tasks.length,0)
  assert.match(kit().next,/暂缓/)
  assert.match(f.db.nextActions.choose({},Date.now()+86400000).tasks[0].description,/附件/)
  await f.ask('报告现在继续做')
  const old=next()
  await f.ask('说错了，只差签字')
  assert.equal(f.db.projectKit.summary(f.b).next,'撰写报告（30分钟） · 还差签字')
  assert.equal(f.db.nextActions.start({ticket:old.ticket,constraints:{minutes:40},project:f.b}).status,'changed')
  const reopened=openStore(f.root,'learning')
  try{
    assert.match(reopened.nextActions.choose({}).tasks[0].description,/签字/)
    assert.doesNotMatch(JSON.stringify(reopened.nextActions.choose({})),/附件/)
  }finally{reopened.close()}
  await f.ask('报告撤销进度')
  assert.doesNotMatch(next().tasks[0].description,/签字/)
  assert.equal(f.calls.length,0)
})

test('only a clear matching task can close and reopen, with one original logged per change',async t=>{
  const f=setup(t)
  const uid=f.task('交接钥匙')
  assert.equal((await f.ask('交接钥匙已完成')).feedback.done,true)
  assert.equal(f.db.daily.lookup(uid).done,true)
  assert.equal(f.db.nextActions.choose({}).tasks.length,0)
  assert.equal((await f.ask('说错了，交接钥匙还没完成')).feedback.done,false)
  assert.equal(f.db.daily.lookup(uid).done,false)
  assert.equal(f.db.projectMemory.history({project:f.b}).items.length,2)
  assert.equal((await f.ask('完成了',{focusTask:{uid,version:1}})).feedback,undefined)
  assert.equal((await f.ask('交接钥匙完成了',{head:0})).status,'conflict')
  assert.equal(f.db.daily.lookup(uid).version,3)
  const events=exported(f).filter(r=>r.type==='project_feedback')
  assert.deepEqual(events.map(r=>[r.task,r.version,r.state]),[[uid,2,'done'],[uid,3,'reopen']])
  assert.equal(f.calls.length,0)
})

test('duplicates, reminders, implied submission and third party speech stay safe',async t=>{
  const f=setup(t)
  const a=f.task('提交报告')
  const b=f.task('提交报告',f.a)
  const r=await f.call('ask',{text:'报告只差附录'})
  assert.match(r.error,/多个/)
  assert.equal((await f.ask('报告完成了')).feedback,undefined)
  await f.ask('报告就差附录')
  assert.match(f.db.projectKit.summary(f.b).next,/附录/)
  assert.doesNotMatch(f.db.projectKit.summary(f.a).next,/附录/)
  const time=new Date(Date.now()+12*60000).toISOString()
  const c=f.task('交还门卡',f.b,{due:time,remindAt:time})
  assert.match((await f.ask('交还门卡完成了')).error,/提醒/)
  await f.ask('交还门卡明天再做')
  assert.match(f.db.nextActions.choose({}).tasks[0].description,/临近截止/)
  assert.equal(f.db.daily.lookup(c).remindAt,time)
  for(const text of ['如果报告完成了','她说报告完成了','报告完成了吗？','比如报告就差附录','不要记录，报告完成了','报告基本写完了','报告完成了，但是还没交'])assert.equal(parseFeedback(text),undefined,text)
  for(const uid of [a,b,c])assert.equal(f.db.daily.lookup(uid).done,false)
})

test('only a literal first-person model clue can be confirmed; the model never closes a task',async t=>{
  const f=setup(t)
  const quote='财务那张表我还没拿到'
  f.control.reply='排版建议\nTK_PENDING '+JSON.stringify({quote,state:'done'})
  const said='正文昨晚收尾了，'+quote+'，先帮我看看排版'
  for(const text of ['我还没收到别的表，帮我看看','假设'+said,'同事说'+said]){
    assert.equal((await f.ask(text)).feedback,undefined)
  }
  const proposal=await f.ask(said)
  assert.equal(proposal.text,'排版建议')
  assert.equal(proposal.feedback.quote,quote)
  assert.equal(exported(f).find(r=>r.type==='project_log'&&r.progress_guess)?.progress_left,quote)
  assert.match(f.calls.at(-1).thread.developerInstructions,/TK_PENDING/)
  assert.equal(f.db.nextActions.choose({}).tasks.length,0)
  assert.equal(f.db.projectKit.summary(f.b).next,undefined)
  assert.match((await f.ask('还差什么？')).text,/待核实/)
  assert.equal(f.db.projectMemory.snapshot({project:f.b,head:f.db.projectMemory.history({project:f.b}).head,since:0,text:'下一步'}).data.progress,undefined)
  await f.ask('撤销进度')
  assert.equal((await f.ask('确认进度')).feedback,undefined)
  await f.ask(said)
  await f.ask('确认进度')
  assert.match(f.db.nextActions.choose({}).tasks[0].description,/财务那张表/)
  assert.equal(f.db.daily.find({category:'task'}).items.length,0)
})

test('a detached source, new version, or new project decision cannot reuse stale feedback',async t=>{
  const f=setup(t)
  const uid=f.task('撰写报告')
  const context=()=>f.db.projectMemory.snapshot({project:f.b,head:f.db.projectMemory.history({project:f.b}).head,since:0,text:'下一步怎么做？'}).data
  await f.ask('报告只差附件')
  await f.ask('上次做到哪了？')
  assert.equal(context().progress[0].remaining,'附件')
  f.db.projects.link({project:f.b,uid,version:1,enabled:false,expectedRevision:1})
  assert.doesNotMatch(JSON.stringify(context()),/附件/)
  f.db.projects.link({project:f.b,uid,version:1,enabled:true,expectedRevision:2})
  assert.equal(context().progress,undefined)
  await f.ask('报告只差图表')
  f.db.daily.edit({uid,expectedVersion:1,title:'整理报告'})
  assert.equal(context().progress,undefined)
  await f.ask('报告只差审核')
  await f.call('projectDecision',{project:f.b,head:f.db.projectMemory.history({project:f.b}).head,text:'换一份材料重写'})
  assert.equal(context().progress,undefined)
  assert.equal(exported(f).filter(r=>r.type==='project_feedback').length,3)
})

test('self-assessment asks for reasoning without advancing a course',async t=>{
  const f=await fixture(t)
  const before=(await f.shelf()).lesson
  const r=await f.ask('这部分我已经会了')
  assert.match(r.text,/为什么成立/)
  assert.equal((await f.shelf()).lesson.state,before.state)
  assert.equal(f.calls.length,1)
})
