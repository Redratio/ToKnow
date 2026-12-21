import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {openStore} from '../src/store.mjs'
import {checkDatabase} from '../src/maintenance/check.mjs'
import {databaseName} from '../src/db/database.mjs'
import {preferenceResolver} from '../src/semantic.mjs'
import {profileForm} from '../src/profile-form.mjs'

const detail={scope:'通用',facet:'回答详略'}
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'toknow-profile-'))
  const db=openStore(dir,'test')
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true,maxRetries:5})})
  let n=0
  function archive(user) {
    const sourceId='codex:session:'+(++n)
    db.archive({policy:'record',conversationId:'session',sourceId,user,assistant:'我喜欢简短的回答'})
    return sourceId
  }
  const p=db.profile
  return {db,p,archive,record:text=>p.fromTurn(archive(text),text),file:join(dir,'test',databaseName)}
}

const report={action:'report',target:-1,facet:'回答详略',subject:''}
const phrase='大段大段的说明我一般读不下去，几句话说清最合我意。'
test('missing desktop form responses are not explicit refusals',async t=>{
  const {p}=fixture(t)
  const form=profileForm({server:{
    getClientCapabilities:()=>({elicitation:{form:{}}}),
    async elicitInput(){throw Error('timeout')}
  }},()=>p,async()=>report)
  assert.equal((await form({text:phrase,targets:[]})).status,'not_confirmed')
  assert.equal(p.recall(detail).items.length,0)
})
test('a desktop approval arriving after cancellation cannot commit',async t=>{
  const {p}=fixture(t)
  const controller=new AbortController()
  let calls=0
  const form=profileForm({server:{
    getClientCapabilities:()=>({elicitation:{form:{}}}),
    async elicitInput(request,options) {
      calls++
      assert.equal(options.signal,controller.signal)
      controller.abort()
      return {action:'accept',content:{approve:true}}
    }
  }},()=>p,async()=>report)
  assert.equal((await form({text:phrase,targets:[]},controller)).status,'not_confirmed')
  assert.equal(calls,1)
  assert.equal(p.recall(detail).items.length,0)
})
test('model classification cannot supply its own evidence or overwrite a preference',async t=>{
  const {p,archive,file}=fixture(t)
  const input={text:phrase,targets:[]}
  let prompts=0
  const approve=async()=>{prompts++;return true}
  const run=preferenceResolver(async()=>report)
  assert.equal(await preferenceResolver(async()=>({...report,statement:'fake'}))(p,input,approve),undefined)
  assert.equal((await run(p,input,async()=>false)).status,'declined')
  assert.equal(p.recall(detail).items.length,0)
  assert.equal((await run(p,input,approve)).status,'saved')
  const [item]=p.recall(detail).items
  assert.equal(item.statement,phrase)
  assert.equal(item.verify,true)
  const separate=preferenceResolver(async()=>report)
  assert.equal((await separate(p,{...input,sourceId:archive(phrase)},approve)).status,'conflict')
  assert.equal(prompts,1)
  checkDatabase(file)
})
test('semantic inference budget excludes blocked, forged and simple inputs',async t=>{
  const {p,archive,db}=fixture(t)
  let calls=0
  const usage=[]
  const run=preferenceResolver(async()=>{calls++;throw Error()},event=>usage.push(event))
  const ask=(text,sourceId)=>run(p,{text,sourceId,targets:[]},()=>true)
  for(const text of ['我喜欢简短回答','开发时'+phrase,'本轮不记录'+phrase,'我的体检报告'+phrase,'帮我写一篇说明文吧'])
    await ask(text)
  await ask(phrase,archive('另一段话'))
  db.access.pause(true)
  await ask(phrase)
  assert.equal(calls,0)
  db.access.pause(false)
  for(let i=0;i<5;i++) await ask(phrase)
  assert.equal(calls,2)
  assert.deepEqual(usage.slice(2),Array(3).fill({reason:'cooldown'}))
  assert.deepEqual(usage.slice(0,2).map(x=>x.attempt),[1,2])
  assert.ok(usage.slice(0,2).every(x=>x.limit===3 && x.elapsedMs>=0 && Object.keys(x).length===3))
  assert.equal(p.recall(detail).items.length,0)
})
test('semantic corrections bind the original target, permission epoch and explicit subject',async t=>{
  const {p,record,db}=fixture(t)
  record('我喜欢先看原理')
  const input={text:'刚才讲到的那种学法仅限 Rust，其他照旧。',targets:[
    {scope:'学习',facet:'学习方式',layer:'长期',version:1}]}
  const plan={action:'narrow',facet:'学习方式',target:0,subject:'Rust'}
  const req=p.prepareSemantic(input)
  for(const invalid of [{target:-1},{target:1},{facet:'精力'},{subject:'Go'},{action:'skip'}])
    assert.equal(req.review({...plan,...invalid}),undefined)
  const proposal=req.review(plan)
  db.access.pause(true)
  db.access.pause(false)
  assert.equal(proposal.commit().status,'conflict')
  const fresh=p.prepareSemantic(input).review(plan)
  record('我喜欢先看例子')
  assert.equal(fresh.commit().status,'conflict')
  assert.equal(p.recall({scope:'Rust'}).items.length,0)
  assert.equal(p.recall({scope:'学习'}).items[0].statement,'我喜欢先看例子')
})
for(const [action,state] of [['past','ended'],['reject','rejected']])
  test('semantic correction retains both versions '+action,t=>{
    const {p,record,file}=fixture(t)
    record('我喜欢简短回答')
    const text=action==='past'?'前面关于篇幅的说法只在备考那阵成立。':'刚刚关于篇幅的说法理解反了。'
    const request=p.prepareSemantic({text,targets:[{...detail,layer:'长期',version:1}]})
    assert.equal(request.review({...report,target:0,action}).commit().status,'saved')
    const [latest,old]=p.recall({...detail,history:true}).items
    assert.equal(latest.state,state)
    assert.equal(latest.statement,text)
    assert.equal(old.current,false)
    checkDatabase(file)
  })
test('one turn supports several exact projections and only related context is prepared',t=>{
  const {p,record,file}=fixture(t)
  const result=record('我平时喜欢详细解释，我今天只有半小时。我学习 Rust 时喜欢先看例子。')
  assert.equal(result.changes.length,3)
  assert.equal(p.recall({scope:'Rust'}).items[0].statement,'我学习 Rust 时喜欢先看例子')
  assert.deepEqual(p.forQuestion('继续 Rust','Rust').map(r=>r.facet),['学习方式','回答详略'])
  assert.deepEqual(p.forQuestion('帮我规划今天').map(r=>r.scope),['日程','通用'])
  assert.deepEqual(p.forQuestion('开发档案数据库'),[])
  checkDatabase(file)
})
test('experience does not imply mastery, explicit short windows expire and a course can end',t=>{
  const {p,record}=fixture(t)
  record('我以前学过一点 C++，我最近在学 Rust。我现在只有半小时。')
  assert.equal(p.recall({scope:'C++'}).items[0].facet,'接触经历')
  assert.equal(p.recall({scope:'Rust'}).items[0].facet,'学习阶段')
  const [time]=p.recall({scope:'日程'}).items
  assert.ok(Math.abs(time.expires-Date.now()-1800000)<5000)
  record('我不再学 Rust')
  assert.deepEqual(p.recall({scope:'Rust'}).items,[])
})
test('recent review exposes the latest status per slot and honors scoped withdrawal',t=>{
  const {db,p,record}=fixture(t)
  record('我喜欢简短回答。我在学 Rust。我对摄影感兴趣')
  record('其实我更喜欢详细回答')
  const q={scope:'近期变化'}
  const {items}=p.recall(q)
  assert.equal(items.length,3)
  assert.equal(items.find(i=>i.facet==='回答详略').version,2)
  assert.equal(items.find(i=>i.scope==='兴趣').current,false)
  assert.equal(items.find(i=>i.scope==='Rust').current,true)
  const uid=db.objects.locate('turn','codex:session:1').uid
  db.retention.change({uid,mode:'inactive',expectedEpoch:db.access.epoch()})
  assert.deepEqual(p.recall(q).items,[])
})
test('a follow-up narrows a preference atomically and both sources are required',t=>{
  const {db,p,record,archive,file}=fixture(t)
  const first=record('我喜欢先看例子')
  const text='这只适用于 Rust'
  const source=archive(text)
  const moved=p.fromTurn(source,text,first.changes)
  assert.deepEqual(moved.changes.map(x=>[x.scope,x.state]),[['学习','ended'],['Rust','accepted']])
  assert.deepEqual(p.forQuestion('继续数学','数学'),[])
  assert.equal(p.forQuestion('继续 Rust','Rust')[0].statement,'我喜欢先看例子')
  assert.equal(p.forQuestion('教我 Rust 的所有权')[0].qualifier,text)
  assert.equal(p.forQuestion('继续学习 Rust','Rust')[0].scope,'Rust')
  assert.equal(p.forQuestion('继续学习 Rust')[0].scope,'Rust')
  assert.equal(p.fromTurn(source,text,first.changes).status,'conflict')
  const q={scope:'Rust'}
  for(const id of ['codex:session:1',source]) {
    const {uid}=db.objects.locate('turn',id)
    db.access.classify({uid,level:'sensitive',expectedEpoch:db.access.epoch()})
    assert.deepEqual(p.recall(q).items,[])
    db.access.classify({uid,level:'ordinary',expectedEpoch:db.access.epoch()})
    assert.equal(p.recall(q).items.length,1)
  }
  const {uid}=db.objects.locate('turn',source)
  db.retention.change({uid,mode:'trash',expectedEpoch:db.access.epoch()})
  assert.deepEqual(p.recall(q).items,[])
  db.retention.forget(uid,db.retention.inspect(uid).confirmation)
  checkDatabase(file)
})
test('native correction preserves expiry, rejects missing context and never clobbers a specific preference',t=>{
  const {db,p}=fixture(t)
  const text='那只适用于 Rust'
  const narrow={scope:'学习',facet:'学习方式',layer:'今天'}
  const req={text,narrow,expectedVersion:1}
  assert.equal(p.capture(req).status,'skipped')
  p.capture({text:'我今天喜欢先看例子'})
  const [original]=p.recall({scope:'学习'}).items
  assert.equal(p.capture({...req,expectedVersion:2}).status,'conflict')
  assert.equal(p.capture(req).status,'saved')
  const [limited]=p.recall({scope:'Rust'}).items
  assert.equal(limited.expires,original.expires)
  assert.equal(limited.source,'codex_excerpt')
  p.capture({text:'我今天喜欢先看原理',expectedVersion:2})
  const before=db.recent({kind:'turn'}).items.length
  assert.equal(p.capture({...req,expectedVersion:3}).status,'conflict')
  assert.equal(db.recent({kind:'turn'}).items.length,before)
  assert.match(p.recall({scope:'学习'}).items[0].statement,/原理/)
  assert.match(p.recall({scope:'Rust'}).items[0].statement,/例子/)
})
test('contrasts retain subject and time qualifiers and skip third-party continuations',t=>{
  const {p,record}=fixture(t)
  record('我平时喜欢先看原理，但学 Rust 时更喜欢先看例子')
  assert.match(p.forQuestion('继续 Rust','Rust')[0].statement,/例子/)
  assert.match(p.forQuestion('继续数学','数学')[0].statement,/原理/)
  record('我以前喜欢简短回答，但现在更喜欢详细解释')
  assert.equal(p.recall(detail).items[0].statement,'但现在更喜欢详细解释')
  record('我以前喜欢详细解释，但现在他喜欢简短回答')
  assert.equal(p.recall(detail).items[0].version,1)
  record('我只在学 C++ 时才喜欢先看代码')
  assert.equal(p.recall({scope:'C++'}).items[0].facet,'学习方式')
  assert.equal(p.recall({scope:'学习'}).items[0].version,1)
})
test('historical qualification stops active use without rewriting the earlier report',t=>{
  const {p,record,archive}=fixture(t)
  const prev=record('我通常只有晚上有空')
  const text='那只是备考期间'
  assert.equal(p.fromTurn(archive(text),text,prev.changes).status,'saved')
  assert.deepEqual(p.forQuestion('帮我安排今天'),[])
  const history=p.recall({scope:'日程',facet:'可用时间',history:true}).items
  assert.deepEqual(history.map(x=>x.state),['ended','accepted'])
  assert.ok(history.every(x=>!x.current))
})
test('single-turn qualifiers cannot leak an unqualified prefix into the general profile',t=>{
  const {p,record}=fixture(t)
  record('我喜欢先看例子，这只适用于 Rust。')
  assert.match(p.recall({scope:'Rust'}).items[0].statement,/只适用于 Rust/)
  assert.deepEqual(p.recall({scope:'学习'}).items,[])
  record('我喜欢详细解释，那只是备考期间。')
  record('我喜欢详细解释，但只在特殊时候。')
  assert.deepEqual(p.recall(detail).items,[])
  assert.equal(p.capture({text:'我以前喜欢简短回答，但现在更喜欢详细解释。'}).status,'saved')
  assert.equal(p.recall(detail).items[0].statement,'但现在更喜欢详细解释')
})
test('one native contrast shares a single source and preflights both slots before saving',t=>{
  const {db,p}=fixture(t)
  const input={text:'我平时喜欢先看原理，但学 Rust 时更喜欢先看例子。'}
  p.capture({text:'我学习 Rust 时喜欢先看项目'})
  assert.equal(p.capture(input).status,'conflict')
  assert.deepEqual(p.recall({scope:'学习'}).items,[])
  const next={text:input.text.replace('Rust','Go')}
  assert.equal(p.capture(next).changes.length,2)
  assert.equal(p.capture(next).status,'unchanged')
  assert.equal(db.recent({kind:'turn'}).items.length,2)
  assert.match(p.forQuestion('教我 Go 的切片')[0].statement,/例子/)
  assert.match(p.forQuestion('教我 Python')[0].statement,/原理/)
})
test('temporary exception expires without erasing a durable preference',t=>{
  const {p,record}=fixture(t)
  record('我喜欢简短回答。今天我想要详细解释。')
  const current=p.recall(detail).items
  assert.equal(current.length,1)
  assert.equal(current[0].layer,'今天')
  const history=()=>p.recall({...detail,history:true}).items
  assert.equal(history().filter(x=>x.current).length,1)
  assert.deepEqual(history().map(x=>x.usage),['active','overridden'])
  assert.equal(history()[1].overriddenBy,'今天')
  t.mock.method(Date,'now',()=>current[0].expires)
  assert.equal(p.recall(detail).items[0].layer,'长期')
  assert.deepEqual(history().map(x=>x.usage),['expired','active'])
  assert.equal('overriddenBy' in history()[1],false)
})
test('recent review honors an older exception outside its scan and rechecks its permissions',t=>{
  const {p,record,db}=fixture(t)
  record('今天我想要详细解释')
  for(let i=0;i<40;i++) record('我的资料'+i+'偏好是纸书')
  record('我喜欢简短回答')
  const newest=()=>p.recall({scope:'近期变化',limit:1}).items[0]
  assert.equal(newest().usage,'overridden')
  assert.equal(newest().overriddenBy,'今天')
  assert.equal(newest().current,false)
  assert.equal(p.forQuestion('解释一下电路')[0].layer,'今天')
  const {uid}=db.objects.locate('turn','codex:session:1')
  db.access.classify({uid,level:'sensitive',expectedEpoch:db.access.epoch()})
  assert.equal(newest().usage,'active')
  assert.equal('overriddenBy' in newest(),false)
  assert.equal(p.forQuestion('解释一下电路')[0].layer,'长期')
})
test('a scoped exam preference can be revised without discarding the earlier qualification',t=>{
  const {p,record,archive,db}=fixture(t)
  const subject='国家电网二批电工类考试'
  const first=record('我喜欢先看例子')
  const qualifier='这只适用于'+subject
  p.fromTurn(archive(qualifier),qualifier,first.changes)
  const q={scope:subject,facet:'学习方式',history:true}
  const edit='其实我学习'+subject+'时喜欢先看原理'
  assert.equal(record(edit).status,'saved')
  const [latest,old]=p.recall(q).items
  assert.equal(latest.usage,'active')
  assert.equal(old.usage,'corrected')
  assert.equal(old.qualifier,qualifier)
  assert.equal(p.forQuestion('继续学习'+subject)[0].statement,edit)
  const {uid}=db.objects.locate('turn','codex:session:2')
  db.access.classify({uid,level:'sensitive',expectedEpoch:db.access.epoch()})
  assert.deepEqual(p.recall(q).items,[latest])
})
test('interest is never promoted and can expire or be withdrawn',t=>{
  const {p,record}=fixture(t)
  record('我最近对电路分析感兴趣')
  const q={scope:'兴趣',facet:'电路分析',history:true}
  const [candidate]=p.recall(q).items
  assert.equal(candidate.usage,'candidate')
  t.mock.method(Date,'now',()=>candidate.expires)
  assert.equal(p.recall(q).items[0].usage,'expired')
  assert.deepEqual(p.recall({scope:q.scope}).items,[])
})
test('corrections supersede the old answer and old source replays never restore it',t=>{
  const {p,archive,record}=fixture(t)
  const text='我更喜欢简短回答'
  const id=archive(text)
  assert.equal(p.fromTurn(id,'我更喜欢详细回答').status,'skipped')
  assert.equal(p.fromTurn(id,text).status,'saved')
  record('其实我更喜欢详细回答')
  p.fromTurn(id,text)
  const history=p.recall({...detail,history:true}).items
  assert.deepEqual(history.map(x=>[x.current,x.basis]),[[true,'correction'],[false,'self_report']])
  assert.equal(p.recall(detail).items[0].version,2)
  record('我不再喜欢详细回答')
  assert.deepEqual(p.recall(detail).items,[])
})
test('native evidence is attributed, version checked and cannot expose another sentence',t=>{
  const {p,db,file}=fixture(t)
  assert.equal(p.capture({text:'我喜欢简短回答。我今天有空'}).status,'skipped')
  assert.equal(p.capture({text:'我喜欢简短回答'}).status,'saved')
  assert.equal(p.capture({text:'我喜欢简短回答'}).status,'unchanged')
  const result=p.recall(detail).items[0]
  assert.equal(result.source,'codex_excerpt')
  assert.equal(result.verify,true)
  assert.equal(p.capture({text:'其实我喜欢详细回答'}).status,'conflict')
  assert.equal(db.recent({kind:'turn'}).items.length,1)
  assert.equal(p.capture({text:'其实我喜欢详细回答',expectedVersion:1}).status,'saved')
  assert.equal(p.recall(detail).items[0].version,2)
  checkDatabase(file)
})
test('sensitivity, pause, explicit source denial and withdrawal propagate to history',t=>{
  const {db,p,archive}=fixture(t)
  const text='我平时喜欢详细回答'
  const id=archive(text)
  p.fromTurn(id,text)
  const {uid}=db.objects.locate('turn',id)
  db.access.pause(true)
  assert.equal(p.capture({text:'我正在找工作'}).status,'skipped')
  assert.equal(p.recall(detail).status,'skipped')
  db.access.pause(false)
  db.access.classify({uid,level:'sensitive',expectedEpoch:db.access.epoch()})
  assert.deepEqual(p.recall({...detail,history:true}).items,[])
  db.access.classify({uid,level:'private',expectedEpoch:db.access.epoch()})
  assert.equal(p.recall(detail).items.length,1)
  db.access.configure({target:{uid},expectedVersion:0,allow:{store:true,assist:true,send:false}})
  assert.deepEqual(p.recall(detail).items,[])
  db.retention.change({uid,mode:'inactive',expectedEpoch:db.access.epoch()})
  assert.deepEqual(p.recall(detail).items,[])
})
test('explicit opt out of profile use overrides a default local-only raw archive setting',t=>{
  const {db,p,record}=fixture(t)
  record('我正在找工作')
  assert.equal(p.recall({scope:'通用'}).items.length,1)
  db.access.configure({target:{kind:'turn'},expectedVersion:0,allow:{store:true,assist:false,send:false}})
  assert.deepEqual(p.recall({scope:'通用'}).items,[])
  assert.equal(p.capture({text:'我喜欢简短回答'}).status,'skipped')
})
test('exclusions, examples, credentials and ambiguous statements do not populate the profile',t=>{
  const {p,db}=fixture(t)
  for(const text of ['我喜欢简短回答吗？','比如我喜欢详细解释','他说我喜欢简短回答','我喜欢详细回答，别记录',
    '我喜欢简短回答，我喜欢详细回答','我喜欢简短回答，密码是abc','我喜欢简短回答，帮我开发这个功能',
    '我的病历偏好是保密','我可能喜欢简短回答','我朋友喜欢简短回答'])
    assert.equal(p.capture({text}).status,'skipped',text)
  assert.equal(db.recent({kind:'turn'}).items.length,0)
})
test('curiosity stays a candidate, user-defined dimensions and topic-specific preferences coexist',t=>{
  const {p,record}=fixture(t)
  record('我最近对摄影感兴趣。我的阅读偏好是纸书。')
  assert.deepEqual(p.recall({scope:'兴趣'}).items,[])
  assert.equal(p.recall({scope:'兴趣',facet:'摄影',history:true}).items[0].state,'candidate')
  assert.equal(p.recall({scope:'通用',facet:'阅读偏好'}).items[0].statement,'我的阅读偏好是纸书')
})
