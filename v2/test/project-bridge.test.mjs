import test from 'node:test'
import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {projectHints} from '../src/desk/project-hints.mjs'
import {semanticBudget} from '../src/semantic-budget.mjs'
import {hash} from '../src/modules/chapters.mjs'
import {checkDatabase} from '../src/maintenance/check.mjs'
import {DatabaseSync} from 'node:sqlite'
import {databaseName} from '../src/db/database.mjs'
import {join} from 'node:path'

function setup(t){
  const f=trial()
  t.after(()=>f.close())
  return f
}
const topic='国家电网二批电工类考试'
test('lost project descriptors are detected and rebuilt without altering dialogue',async t=>{
  const {db,root,b,call}=setup(t)
  const file=join(root,'learning',databaseName)
  const raw=new DatabaseSync(file)
  try{raw.exec("DELETE FROM project_terms WHERE term='报告'")}finally{raw.close()}
  assert.throws(()=>checkDatabase(file),/PROJECT_INDEX_MISMATCH/)
  db.projectBridge.rebuild()
  checkDatabase(file)
  assert.equal((await call('projectHints',{text:'报告'})).items[0].uid,b)
  assert.equal((await call('projectHistory',{project:b})).head,0)
})
test('a global priority lookup does not turn undated ideas into deadlines',async t=>{
  const {db,call,calls}=setup(t)
  const day='2030-05-10'
  db.daily.create({category:'task',title:'当天事项',due:day})
  const first=db.daily.create({category:'task',title:'更早事项',due:'2030-05-09'})
  for(let i=0;i<25;i++)db.daily.create({category:'task',title:'无日期'+i})
  const {tasks}=await call('globalAgenda',{day,next:true})
  assert.deepEqual(tasks.map(t=>t.title),['更早事项'])
  db.daily.edit({uid:first.uid,expectedVersion:1,done:true})
  db.daily.create({category:'task',title:'午后',due:day+'T15:00:00+08:00'})
  db.daily.create({category:'task',title:'上午',due:day+'T09:00:00+08:00'})
  assert.equal((await call('globalAgenda',{day,next:true})).tasks[0].title,'上午')
  assert.equal(calls.length,0)
})
const sample={key:'source',title:'仿真实验',source:'隔离样本',format:'text',topics:[topic],
  body:'# 甲\n模拟波形对比',share:true}
async function citation(f,image=false){
  const {db,a,c,call}=f
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')
  const {uid}=db.library.put({...sample,...image?{format:'pdf',sharePages:true,pages:[{bytes,digest:hash(bytes)}]}:{}})
  const link={project:c,topic,uid,version:1,excerpts:true,expectedRevision:0}
  assert.equal(db.projects.attach(link).status,'saved')
  db.projects.checkpoint({project:c,topic,uid,version:1,section:1,note:'标注不外传',linkRevision:1,expectedRevision:0})
  const r=await call('projectSources',{project:a,source:c,text:'波形'})
  assert.equal(r.items.length,1)
  const {ref,revision}=r.items[0]
  const pin={project:a,source:c,ref,revision}
  const saved=await call('pinSource',pin)
  assert.equal(saved.status,'saved')
  assert.deepEqual(await call('pinSource',pin),saved)
  return {link,pin,key:{project:a,uid:saved.uid}}
}
test('fuzzy suggestions use purpose and workspace, drop old names, never use dialogue text',async t=>{
  const {db,a,b,call,calls}=setup(t)
  const hints=async text=>(await call('projectHints',{text})).items.map(i=>i.uid)
  assert.deepEqual(await hints('那个报告的'),[b])
  assert.deepEqual(await hints('之前备考的'),[a])
  db.projects.edit({uid:b,expectedRevision:1,purpose:'电压测量'})
  assert.deepEqual(await hints('报告'),[])
  assert.deepEqual(await hints('测量'),[b])
  assert.equal(calls.length,0)
  await call('projectAsk',{project:a,text:'临时口述',since:0,head:0})
  assert.deepEqual(await hints('口述'),[])
  db.projects.edit({uid:b,expectedRevision:2,state:'archived'})
  assert.deepEqual(await hints('测量'),[])
})
test('optional expansion sees only the lookup phrase, can never commit, stale replies discarded',async t=>{
  const {db,b}=setup(t)
  db.deskState.setMode('smart')
  const budget=semanticBudget()
  const run=fn=>projectHints(db,'做测试的文档',fn,budget,()=>false)
  const r=await run(packet=>{assert.deepEqual(packet,{clue:'做测试的文档'});return {terms:['报告']}})
  assert.equal(r.items[0].uid,b)
  assert.equal(r.suggested,true)
  const offline=await projectHints(db,'做测试的文档',()=>{throw Error('offline')},semanticBudget(),()=>false)
  assert.deepEqual(offline.items,[])
  assert.equal((await run(()=>{db.access.pause(true);return {terms:['报告']}})).status,'skipped')
})
test('global agenda uses active links once per task and never projects private details',async t=>{
  const {db,a,b,call,calls}=setup(t)
  const day='2030-05-10'
  const {uid}=db.daily.create({category:'task',title:'复核',detail:'仅供本人',due:day})
  for(const project of [a,b])db.projects.link({project,uid,version:1,enabled:true,expectedRevision:0})
  const r=await call('globalAgenda',{day})
  assert.equal(r.tasks.length,1)
  assert.equal(r.tasks[0].projects.length,2)
  assert.doesNotMatch(JSON.stringify(r),/仅供本人|模拟实验报告|模拟试学/)
  db.projects.edit({uid:b,state:'paused',expectedRevision:1})
  assert.equal((await call('globalAgenda',{day})).tasks[0].projects.length,1)
  assert.equal(calls.length,0)
})
test('a pinned reference never creates a grant; both projects must independently allow the same edition',async t=>{
  const f=setup(t),{db,a,b,call,calls}=f
  const {link,key}=await citation(f,true)
  const r=await call('readPin',key)
  assert.match(r.quote,/波形/)
  assert.equal(r.shared,false)
  assert.match((await call('pinFigure',key)).url,/^data:image/)
  assert.equal((await call('readPin',{...key,project:b})).status,'skipped')
  const q={project:a,head:0,since:0,text:'核对这个位置',citation:key.uid}
  assert.equal((await call('projectAsk',q)).status,'skipped')
  assert.equal(calls.length,0)
  db.projects.attach({...link,project:a})
  assert.equal((await call('readPin',key)).shared,true)
  assert.equal((await call('projectAsk',q)).archive,'saved')
  assert.match(calls[0].context,/reading/)
  assert.doesNotMatch(calls[0].context,/标注不外传|选材|模拟波形对比/)
  assert.equal((await call('removePin',key)).status,'removed')
  assert.equal((await call('readPin',key)).status,'skipped')
  assert.equal(db.projects.materials({project:a}).items.length,1)
})
test('edition changes never retarget old pins, revoked links do not silently restore',async t=>{
  const f=setup(t),{db,a,call}=f
  const {link,key,pin}=await citation(f)
  db.library.put({...sample,body:'# 新版\n另一条依据',expectedVersion:1})
  assert.equal((await call('readPin',key)).current,false)
  assert.match((await call('readPin',key)).quote,/模拟波形/)
  db.projects.attach({...link,version:2,expectedRevision:1})
  assert.equal((await call('readPin',key)).status,'skipped')
  assert.equal((await call('projectPins',{project:a})).items[0].stale,true)
  db.projects.attach({...link,expectedRevision:2})
  assert.equal((await call('pinSource',pin)).status,'skipped')
  assert.equal((await call('readPin',key)).status,'skipped')
  db.access.pause(true)
  assert.equal((await call('projectPins',{project:a})).paused,true)
})
test('removing a pin while a turn is running prevents stale output from being committed',async t=>{
  const f=setup(t),{db,a,call,control}=f
  const {link,key}=await citation(f)
  db.projects.attach({...link,project:a})
  control.wait=()=>call('removePin',key)
  assert.equal((await call('projectAsk',{project:a,head:0,since:0,text:'分析',citation:key.uid})).status,'conflict')
  assert.equal((await call('projectHistory',{project:a})).head,0)
})

for(const side of ['source','target']){
  test('revoking the '+side+' during a cited turn discards output and preserves the draft',async t=>{
    const f=setup(t),{db,a,c,call,calls,control}=f
    const {link,key}=await citation(f,true)
    db.projects.attach({...link,project:a})
    const {draft}=await call('projectHistory',{project:a})
    const text='核对这里的图'
    const q={project:a,...draft,value:text,start:1,end:3}
    const saved=await call('projectDraft',q)
    const ask={project:a,head:0,since:0,text,citation:key.uid,draftRevision:saved.revision}
    control.wait=()=>{
      const project=side==='source'?c:a
      assert.equal(db.projects.detach({project,uid:link.uid,topic:link.topic,expectedRevision:1}).status,'saved')
    }
    const result=await call('projectAsk',ask)
    assert.equal(result.status,'conflict')
    assert.equal(result.text,undefined)
    const history=await call('projectHistory',{project:a})
    assert.equal(history.head,0)
    assert.equal(history.draft.value,text)
    assert.equal(history.draft.revision,saved.revision)
    assert.equal((await call('projectDraft',{...q,revision:saved.revision})).status,'conflict')
    const pin=await call('readPin',key)
    if(side==='source'){
      assert.equal(pin.status,'skipped')
      assert.equal((await call('pinFigure',key)).url,undefined)
      assert.equal((await call('projectPins',{project:a})).items[0].stale,true)
    }else{
      assert.equal(pin.shared,false)
      assert.match(pin.quote,/模拟波形/)
    }
    assert.equal((await call('projectAsk',ask)).status,'skipped')
    assert.equal(calls.length,1)
    assert.equal(calls[0].closed,true)
  })
}
