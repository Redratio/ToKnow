// Opt-in desk service benchmark. Synthetic fixtures only. No renderer, network
// or model calls. Count statement invocations separately from timed samples.
import assert from 'node:assert/strict'
import {DatabaseSync,StatementSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {trial} from './project-flow.mjs'
import {databaseName,wrapDatabase} from '../src/db/database.mjs'
import {services} from '../src/store.mjs'
import {localDay} from '../src/modules/project-plan.mjs'

const f=trial({empty:true})
const raw=new DatabaseSync(join(f.root,'learning',databaseName))
const sql=wrapDatabase(raw)
const day=localDay(Date.now())
const call=f.call
const fmt=ms=>+ms.toFixed(2)
async function count(fn){
  const counts=new Map(),proto=StatementSync.prototype
  const originals=['get','all','iterate','run'].map(name=>[name,proto[name]])
  try{
    for(const [name,method] of originals)proto[name]=function(...args){
      const key=this.sourceSQL
      counts.set(key,(counts.get(key)??0)+1)
      return method.apply(this,args)
    }
    await fn()
  }finally{for(const [name,method] of originals)proto[name]=method}
  const top=[...counts].sort((a,b)=>b[1]-a[1]).slice(0,4).map(([q,n])=>[n,q.slice(0,74)])
  return {foregroundStatements:[...counts.values()].reduce((a,b)=>a+b,0),top}
}
async function measure(name,fn){
  const result=await fn()
  assert.ok(result&&!result.error&&!result.paused)
  const samples=[]
  for(let i=-3;i<40;i++){
    const start=performance.now()
    await fn()
    if(i>=0)samples.push(performance.now()-start)
  }
  samples.sort((a,b)=>a-b)
  console.log(JSON.stringify({name,p50:fmt(samples[19]),p95:fmt(samples[37]),bytes:Buffer.byteLength(JSON.stringify(result)),...await count(fn)}))
}
try{
  raw.exec('PRAGMA foreign_keys=ON')
  const project=f.db.projects.create({kind:'project',name:'样机交付'}).uid
  const pid=sql.sql('SELECT id FROM project_nodes WHERE uid=?').get(project).id
  const epoch=f.db.access.epoch()
  const suite=async label=>{
    console.log(label)
    await measure('home',()=>call('home',{day}))
    await measure('history',()=>call('projectHistory',{project}))
    await measure('shelf',()=>call('projectShelf',{project}))
    await measure('list',()=>call('projectList',{}))
    await measure('suggest',()=>call('nextAction',{minutes:20}))
  }
  await suite('empty')
  // Avoid per-record fs notifications during fixture generation.
  const seed=services({...sql,transaction:fn=>fn(),agendaChanged:undefined})
  sql.transaction(()=>{
    const insert=sql.sql("INSERT INTO project_log(project,uid,created,epoch,kind,prompt,answer) VALUES(?,?,?,?,'dialogue',?,?)")
    for(let i=0;i<100000;i++)insert.run(pid,randomUUID(),Date.now(),epoch,'隔离样本 '+i,'核对进度')
  })
  await suite('100k project turns')
  const projects=[],tasks=[]
  sql.transaction(()=>{
    for(let i=0;i<40;i++){
      const uid=i?seed.projects.create({kind:'project',name:'测试项目'+i}).uid:project
      projects.push(uid)
      for(let j=0;j<25;j++){
        const t=seed.daily.create({category:'task',title:'核对样本'+i+'-'+j+'（10分钟）',due:j===0?day:null})
        if(!i)tasks.push(t.uid)
        assert.equal(seed.projects.link({uid:t.uid,version:1,project:uid,enabled:true,expectedRevision:0}).status,'saved')
      }
    }
  })
  await suite('100k turns + 40 projects x 25 tasks, 40 due today')
  const inspect=async name=>{
    const overview=(await call('projectList',{name:'样机交付'})).items[0]
    const {kit}=await call('projectShelf',{project})
    const agenda=await call('agenda',{day})
    console.log(JSON.stringify({name,dueToday:agenda.tasks.some(t=>t.uid===tasks[0]&&!t.done),overviewDue:overview.linkedDue??null,state:kit.state,next:kit.next}))
  }
  await inspect('oldest task due')
  const body='样机签名与附件清单。'.repeat(600)
  sql.transaction(()=>{
    const add=sql.sql("INSERT INTO project_log(project,uid,created,epoch,kind,prompt,answer,output_title,output_state) VALUES(?,?,?,?,'dialogue',?,?,?,'draft')")
    for(let i=0;i<48;i++){
      const id=add.run(pid,randomUUID(),Date.now(),epoch,'拟定交接单',body,'成果'+i).lastInsertRowid
      sql.sql('UPDATE project_log SET output_source=id WHERE id=?').run(id)
    }
  })
  const misses=[],otherProject=projects[1]
  const {draft}=await call('projectHistory',{project:otherProject})
  assert.equal((await call('projectDraft',{project:otherProject,...draft,value:'上次未写完的思路',start:2,end:4})).revision,1)
  for(let i=0;i<10;i++){
    const {head}=await call('projectHistory',{project})
    assert.equal((await call('projectDecision',{project,head,text:'改为一人签名 '+i})).status,'saved')
    const start=performance.now()
    const pending=call('projectShelf',{project})
    const other=await call('projectHistory',{project:otherProject})
    assert.equal(other.draft.value,'上次未写完的思路')
    assert.equal(other.draft.start,2)
    assert.equal(other.draft.end,4)
    const switchMs=fmt(performance.now()-start)
    const shelf=await pending
    console.log(JSON.stringify({name:'switch during review',switchMs}))
    misses.push(fmt(performance.now()-start))
    assert.equal(shelf.reviews.length,5)
  }
  console.log(JSON.stringify({name:'first shelf after decision',chars:body.length,ms:misses}))
  await measure('cached shelf',()=>call('projectShelf',{project}))
  sql.transaction(()=>{
    for(const uid of projects){
      const t=seed.daily.create({category:'task',title:'整理资料'})
      assert.equal(seed.projects.link({uid:t.uid,version:1,project:uid,enabled:true,expectedRevision:0}).status,'saved')
      if(uid===project)tasks.push(t.uid)
    }
  })
  await measure('suggest after interleaved activity',()=>call('nextAction',{minutes:20}))
  await call('projectKit',{project,revision:1,enabled:true})
  for(const uid of tasks.slice(1))assert.equal(f.db.daily.edit({uid,expectedVersion:1,done:true}).status,'saved')
  await inspect('only oldest task open')
}finally{raw.close();await f.close()}

// Observe the same utterance with two enabled links in different states.
for(const state of ['active','paused']){
  const g=trial({empty:true})
  try{
    const [project,other]=['交接','搬家'].map(name=>g.db.projects.create({kind:'project',name}).uid)
    const {uid}=g.db.daily.create({category:'task',title:'交还门卡'})
    for(const p of [project,other])assert.equal(g.db.projects.link({uid,project:p,version:1,enabled:true,expectedRevision:0}).status,'saved')
    if(state==='paused')assert.equal(g.db.projects.edit({uid:other,expectedRevision:1,state}).status,'saved')
    const reply=await g.call('projectAsk',{project,head:0,since:0,text:'交还门卡完成了'})
    console.log(JSON.stringify({name:'shared task',state,error:reply.error,feedback:reply.feedback,done:g.db.daily.lookup(uid)?.done}))
  }finally{await g.close()}
}
