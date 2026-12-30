import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './project-ready-fixture.mjs'
import {prepareProject,projectIdle} from '../src/desk/project-idle.mjs'
import {auditExam,examSubject} from '../src/modules/project-ready.mjs'
import {openStore} from '../src/store.mjs'
import {setTimeout as delay} from 'node:timers/promises'

const rate={limitId:'codex',primary:{usedPercent:5},secondary:{usedPercent:6}}
const inspect=async()=>({rate,available:new Set(['gpt-6.1-sol'])})
const lesson={question:'模拟题面 A17',hint:'第一层 K1',secondHint:'第二层 K2',solution:'解析 S9',change:'改变表示方式'}
const engine={inspect,research:async()=>[],generate:async()=>lesson}
test('failed search still allows a short preview and practice without another turn',async t=>{
  const f=await fixture(t)
  await f.enable()
  const api={inspect,research:async()=>{throw Error('offline')},generate:async input=>{
    assert.ok(input.schema.required.includes('primer'))
    return {...lesson,primer:'隔离讲解 A1'}
  }}
  assert.equal(await prepareProject(f.cache,api),'failed')
  assert.equal(await prepareProject(f.cache,api),'ready')
  assert.equal((await f.ask('先讲一下')).text,'隔离讲解 A1')
  const q=await f.ask('继续练习')
  assert.equal(q.text,lesson.question)
  assert.equal(f.cache.assistance(f.project,q.head),'hint')
  assert.equal(f.calls.length,1)
})
const scope='2026年国家电网二批电工类考试本科'
const source={scope,title:scope,document:'syllabus',kind:'official',checked:new Date().toISOString().slice(0,10),
  url:'https://example.sgcc.com.cn/demo',locator:'附件第 2 页',finding:'模拟记录',opened:true}

test('only canonical public fields leave the project and uncertain scope or weak leads stay gaps',()=>{
  assert.equal(examSubject('个人备注 国家电网二批电工类考试 私人标记','2026','本科'),scope)
  assert.equal(examSubject('摄影'),undefined)
  assert.deepEqual(auditExam(scope,[source],Date.now()).missing,['notice'])
  const syllabus={...source,finding:'考点：串联电阻、模拟条目'}
  assert.deepEqual(auditExam(scope,[syllabus],Date.now()).topics,['串联电阻','模拟条目'])
  assert.deepEqual(auditExam(scope,[{...syllabus,issue:'conflict'}],Date.now()).topics,[])
  for(const bad of [{url:'https://sgcc.com.cn.example.org/a'},{opened:false},{issue:'excerpt'},{title:'2025年国家电网二批电工类考试本科'}]){
    assert.equal(auditExam(scope,[{...source,...bad}],Date.now()).missing.length,2)
  }
  assert.deepEqual(auditExam('国家电网二批电工类考试',[],Date.now()).clarify,['年份','学历'])
})

test('research, scoped preparation and progressive hints use one cache without new model turns',async t=>{
  const f=await fixture(t)
  assert.equal(f.cache.delay(),undefined)
  await f.enable(true,{year:'2026',degree:'本科'})
  let subject,packet
  const api={inspect,research:async topic=>{subject=topic;return [source]},generate:async q=>{packet=q;return lesson}}
  assert.equal(await prepareProject(f.cache,api),'researched')
  assert.equal(subject,scope)
  assert.equal(await prepareProject(f.cache,api),'ready')
  assert.equal(packet.model,'gpt-6.1-sol')
  assert.equal(packet.packet.node,'串联电阻')
  assert.doesNotMatch(JSON.stringify(packet.packet),/个人|国家电网|隔离|模拟记录/)
  const shelf=await f.shelf()
  assert.deepEqual(shelf.preparation.exam.missing,['notice'])
  assert.doesNotMatch(JSON.stringify(shelf),/S9|K1/)
  assert.equal((await f.ask('继续练习')).text,lesson.question)
  assert.equal((await f.ask('提示')).text,lesson.hint)
  assert.equal((await f.ask('再给一点提示')).text,lesson.secondHint)
  assert.equal((await f.ask('查看解析')).text,lesson.solution)
  assert.equal(f.calls.length,1)
  f.control.reply='核对\nTK_EVIDENCE '+JSON.stringify({node:'串联电阻',assistance:'none',probe:'explain',support:'模拟作答',result:'correct'})
  await f.ask('模拟作答')
  assert.equal((await f.shelf()).lesson.state,'rebuild')
  assert.notEqual((await f.shelf()).preparation.state,'ready')
  assert.equal(await prepareProject(f.cache,engine),'quota')
})

test('material audit stays local, lease excludes a second process, revocation discards in-flight results',async t=>{
  const f=await fixture(t)
  const {uid}=f.db.library.put({key:'sample',title:'本机讲义',source:'合成',format:'markdown',topics:[f.name],body:'# 串联电阻\n本机内容',share:false})
  f.db.projects.attach({project:f.project,topic:f.name,uid,version:1,expectedRevision:0})
  await f.enable()
  const {audit}=await f.shelf()
  assert.equal(audit.hits[0].name,'串联电阻')
  assert.deepEqual(audit.gaps,['电流计算'])
  const exam={topics:['串联电阻','模拟条目']}
  assert.deepEqual(f.cache.audit(f.project,exam).extra,['模拟条目'])
  assert.ok(f.cache.audit(f.project,exam,true).gaps.includes('串联电阻'))
  const second=openStore(f.root,'learning')
  try{
    const job=f.cache.claim()
    assert.equal(second.projectReady.claim(),undefined)
    assert.ok(f.cache.spend(job,rate))
    await f.enable(false)
    assert.equal(f.cache.finish(job,[source]),'stale')
    assert.equal(second.projectReady.delay(),undefined)
  }finally{second.close()}
})

test('only relevant questions see scope and gaps, local material stays out of model context',async t=>{
  const f=await fixture(t)
  const {uid}=f.db.library.put({key:'local-only',title:'本机书名 Q17',source:'隔离',format:'markdown',topics:[f.name],body:'# 模拟条目\n内容 X82',share:false})
  f.db.projects.attach({project:f.project,topic:f.name,uid,version:1,expectedRevision:0})
  await f.enable(true,{year:'2026',degree:'本科'})
  const ref={...source,finding:'考点：串联电阻、模拟条目'}
  await prepareProject(f.cache,{inspect,research:async()=>[ref]})
  const shelf=await f.shelf()
  assert.equal(shelf.audit.hits[0].title,'本机书名 Q17')
  f.control.reply='已核对'
  await f.ask('考试范围里还缺什么资料？')
  assert.match(f.calls.at(-1).context,/materialCheck/)
  assert.match(f.calls.at(-1).context,/模拟条目/)
  assert.doesNotMatch(f.calls.at(-1).context,/Q17|X82/)
  await f.ask('今天先休息')
  assert.doesNotMatch(f.calls.at(-1).context,/materialCheck|模拟条目/)
  await f.enable(false)
  assert.equal((await f.shelf()).preparation.exam,undefined)
})

test('idle only runs after quiet, stops on pause and never generates without known quota',async t=>{
  const f=await fixture(t)
  await f.enable()
  let calls=0
  const idle=projectIdle(f.cache,()=>false,{quiet:15,inspect:async()=>{calls++;return {}}})
  t.after(()=>idle.close())
  idle.touch()
  assert.equal(calls,0)
  for(let i=0;i<40&&!calls;i++)await delay(15)
  assert.equal(calls,1)
  assert.equal((await f.shelf()).preparation.state,'quota')
  f.db.access.pause(true)
  assert.equal(f.cache.delay(),undefined)
  assert.equal(f.cache.claim(),undefined)
})
