import test from 'node:test'
import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {splitReply} from '../src/modules/project-practice.mjs'
import {DatabaseSync} from 'node:sqlite'
import {migrationSQL} from '../src/db/database.mjs'

test('v38 dialogue survives migration without inferring any historical grades',t=>{
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  for(let i=1;i<=38;i++)db.exec(migrationSQL(i))
  db.exec("INSERT INTO project_nodes(uid,kind,name,name_key,purpose,state,revision) VALUES('p','project','A','a','','active',1)")
  db.exec("INSERT INTO project_log(project,uid,created,epoch,kind,prompt,answer) VALUES(1,'t',100,1,'dialogue','尝试','答对了')")
  db.exec(migrationSQL(39))
  const row=db.prepare('SELECT answer,practice FROM project_log').get()
  assert.equal(row.answer,'答对了')
  assert.equal(row.practice,null)
  const plan=db.prepare('EXPLAIN QUERY PLAN SELECT practice FROM project_log WHERE project=1 AND epoch=1 AND id>0 AND practice IS NOT NULL ORDER BY id DESC LIMIT 64').all()
  assert.match(plan.map(r=>r.detail).join(' '),/project_practice/)
})

function setup(t){
  const f=trial()
  t.after(()=>f.close())
  const {db,a,control,call}=f
  const state=(project=a)=>db.projectMemory.history({project})
  const request=(project=a,extra={})=>({project,text:'继续练习',head:state(project).head,since:0,...extra})
  const context=(...args)=>db.projectMemory.snapshot(request(...args)).data
  async function practice(fields={},text='我认为两段电压可以相加'){
    control.reply='模拟反馈\nTK_EVIDENCE '+JSON.stringify({node:'串联电阻',result:'correct',assistance:'none',
      probe:'explain',support:'两段电压可以相加',...fields})
    return call('projectAsk',request(a,{text}))
  }
  return {...f,context,practice,request,state}
}

test('exploration is an explicit reference, revocation cancels stale replies and prevents linking',async t=>{
  const {db,call,context,request,b}=setup(t)
  db.archive({policy:'record',sourceId:'explore',conversationId:'test',user:'我想学电路',assistant:'先辨认连接方式'})
  const {uid}=db.recent({kind:'turn'}).items[0]
  const create=name=>call('createProject',{name,confirmed:true,exploration:uid})
  const p=await create('试学')
  assert.equal(p.status,'saved')
  assert.equal(context(p.uid).exploration.reply,'先辨认连接方式')
  assert.equal(context(b).exploration,undefined)
  assert.equal(context(p.uid,{fresh:true}).exploration,undefined)
  const other=await create('另一个项目')
  assert.equal((await call('detachExploration',{project:other.uid,uid,version:1,expectedRevision:1})).status,'saved')
  assert.equal(context(other.uid).exploration,undefined)
  const ticket=db.projectMemory.snapshot(request(p.uid))
  db.access.configure({target:{uid},expectedVersion:0,allow:{store:true,assist:true,send:false}})
  assert.equal(db.projectMemory.valid(ticket),false)
  assert.equal(context(p.uid).exploration,undefined)
  assert.equal((await create('不能创建')).status,'skipped')
  assert.equal((await call('projectList',{name:'不能创建'})).items.length,0)
})

test('an explanation shifts to transfer, not mastery, past the recent turn window',async t=>{
  const {practice,context,call,request,a,b,control,db}=setup(t)
  const r=await practice()
  assert.equal(r.text,'模拟反馈')
  assert.equal(r.skill,'串联电阻')
  control.reply='换个话题'
  for(let i=0;i<4;i++)await call('projectAsk',request())
  assert.equal(context().practice.state,'checkTransfer')
  assert.equal(context().recent.length,3)
  assert.equal(context(b).practice,undefined)
  assert.equal(context(a,{fresh:true}).practice,undefined)
  const ticket=db.projectMemory.snapshot(request())
  assert.equal((await call('ignorePractice',{project:b,uid:r.uid})).status,'skipped')
  assert.equal((await call('ignorePractice',{project:a,uid:r.uid})).status,'saved')
  assert.equal(db.projectMemory.valid(ticket),false)
  assert.equal(context().practice,undefined)
  assert.equal(db.resume({}).version,0)
})

test('restoring permission cannot resurrect evidence from the old access epoch',async t=>{
  const {db,practice,context}=setup(t)
  await practice()
  assert.ok(context().practice)
  db.access.configure({target:{kind:'learning'},expectedVersion:0,allow:{store:true,assist:true,send:false}})
  assert.equal(context().practice,undefined)
  const version=db.access.inspect({kind:'learning'}).version
  db.access.configure({target:{kind:'learning'},expectedVersion:version,allow:{store:true,assist:true,send:true}})
  assert.equal(context().recent,undefined)
  assert.equal(context().practice,undefined)
})

test('invalid machine notes do not count, hints and errors change the next teaching action',async t=>{
  const {practice,context}=setup(t)
  assert.deepEqual(splitReply('保留正文\nTK_EVIDENCE {'),{text:'保留正文'})
  await practice({support:'并未说过'})
  assert.equal(context().practice,undefined)
  await practice({assistance:'hint'})
  assert.equal(context().practice.state,'guided')
  await practice({result:'incorrect',error:'concept'})
  assert.equal(context().practice.state,'rebuild')
  await practice({result:'partial',error:'slip'})
  assert.equal(context().practice.state,'checkStep')
})
