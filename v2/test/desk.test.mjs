import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStore} from '../src/store.mjs'
import {operation} from '../src/modules/approval.mjs'
import {desk} from '../src/desk/service.mjs'
import {serve} from '../src/desk/http.mjs'
import {openingSubject,investigate} from '../src/desk/research.mjs'
import {runPrep} from '../src/prep-worker.mjs'

const topic='模拟课程',day='2030-01-02',question='说明方向。'
function fixture(t,options={demo:true}){
  const root=mkdtempSync(join(tmpdir(),'tk-ui-'))
  const db=openStore(root,'learning')
  const app=desk(root,options)
  t.after(async()=>{await app.close();db.close();rmSync(root,{recursive:true,force:true,maxRetries:5})})
  return {root,db,app,call:app.handle,home:()=>app.handle('home',{day})}
}
test('only a recent unique text follow-up can skip a weak match prompt in smart mode',async t=>{
  const {db,call}=fixture(t)
  const text='刚才说的拍照准备，电已经充好了，帮我把这一项划掉，另一件先留着。'
  const suggest=()=>call('suggest',{text})
  const add=(sourceId,user)=>db.archive({sourceId,conversationId:'trial',policy:'record',user,assistant:'清空备用存储卡，给相机电池充电'})
  add('one','周末去老街拍照，之前我记了什么？')
  const initial=await suggest()
  assert.equal(initial.inline,true)
  assert.equal(initial.auto,false)
  assert.match((await call('ask',{text,pick:initial.choices[0].id})).error,/已找到/)
  assert.equal((await call('recallMode',{})).mode,'ask')
  await call('recallMode',{mode:'smart'})
  const plan=await suggest()
  assert.equal(plan.auto,true,JSON.stringify(plan))
  assert.equal((await call('ask',{text,previewed:plan.choices[0].id})).recall,undefined)
  await call('recallMode',{mode:'ask'})
  assert.equal((await suggest()).auto,false)
  await call('recallMode',{mode:'smart'})
  add('other','周末逛书店')
  assert.equal((await suggest()).auto,false)
  add('two','下周去山里拍照')
  assert.equal((await suggest()).auto,false)
})

test('an external commit invalidates the open agenda without streaming private data',{timeout:6000},async t=>{
  const {app,db,call}=fixture(t)
  const server=await serve(app)
  const {origin,hash}=new URL(server.url)
  const controller=new AbortController()
  try{
    const response=await fetch(origin+'/presence',{method:'POST',body:'{}',signal:controller.signal,
      headers:{origin,authorization:'Bearer '+hash.slice(1),'content-type':'application/json'}})
    const reader=response.body.getReader()
    await reader.read()
    const created=db.daily.create({title:'给相机电池充电',category:'task',due:day})
    const changed=async()=>assert.equal(new TextDecoder().decode((await reader.read()).value),'event: agenda\ndata: changed\n\n')
    await changed()
    assert.equal((await call('agenda',{day})).tasks[0].uid,created.uid)
    db.daily.edit({uid:created.uid,expectedVersion:1,done:true})
    await changed()
    assert.deepEqual((await call('agenda',{day})).tasks,[])
  }finally{controller.abort();await server.close()}
})

function seed(db){
  assert.equal(db.save(operation({topic,basis:'observed',attempt:'依据',assistance:'hint',
    expectedVersion:0,nextExercise:question,course:{scope:'模拟',nodes:[{name:'参考方向'}],sources:[]},
    exercise:'原练习',assessment:{node:'参考方向',result:'correct',support:'依据'}})).status,'saved')
}

test('new device reports sign-in and quota problems without leaking errors or clearing unsent work',async t=>{
  let state='login'
  const {call}=fixture(t,{transport:async()=>({
    close:async()=>{},
    async request(method){
      assert.equal(method,'account/read')
      if(state==='login')return {account:null}
      throw Object.assign(Error('private account id'),{code:state})
    }
  })})
  await call('checkpoint',{revision:0,text:'待核对的输入'})
  for(const [issue,pattern] of [['login',/登录 ChatGPT/],['CODEX_ACCOUNT_LIMITED',/暂时受限/],
    ['CODEX_ACCOUNT_ROUTING',/检查网络/],['CONTENT_MODEL_UNAVAILABLE',/GPT-6.1 Sol/],['other',/对话未完成/]]){
    state=issue
    const reply=await call('ask',{text:'帮我看看这个思路'})
    assert.match(reply.error,pattern)
    assert.doesNotMatch(reply.error,/private/)
    assert.equal((await call('restore',{})).draft.text,'待核对的输入')
  }
})
test('desk imports a selected book without accepting paths, exposing excerpts or overwriting editions',async t=>{
  const {app,db,call}=fixture(t)
  seed(db)
  const http=await serve(app)
  try{
    const {origin,hash}=new URL(http.url)
    const send=(name,body,extra={})=>fetch(origin+'/importBook',{method:'POST',body,
      headers:{origin,authorization:'Bearer '+hash.slice(1),'content-type':'application/octet-stream',
        'x-book':encodeURIComponent(JSON.stringify({topic,version:1,name,...extra}))}})
    assert.equal((await send('../x.md','x')).status,400)
    const add=async(...args)=>(await send(...args)).json()
    assert.equal((await add('x.txt','x',{version:2})).status,'stale')
    const saved=await add('电路.md','# 第一节\n示例段落')
    assert.equal(saved.status,'saved')
    const read=r=>call('material',{topic,uid:r.uid,version:1,section:1})
    assert.equal((await read(saved)).canQuote,false)
    assert.equal((await add('电路.md','# 第一节\n示例段落')).status,'duplicate')
    assert.equal((await add('电路.md','改动')).status,'conflict')
    const shared=await add('公开.txt','模拟摘录',{share:true})
    assert.equal((await read(shared)).canQuote,true)
    assert.equal((await send('图片.png','x')).status,400)
    await call('ask',{text:'/pause'})
    assert.equal((await add('临时.txt','不应保存')).paused,true)
  }finally{await http.close()}
})
test('browser entry limits access to known assets and same-origin requests with the launch credential',async t=>{
  const {app}=fixture(t)
  const http=await serve(app)
  try {
    const {origin,hash}=new URL(http.url)
    const get=await fetch(origin)
    assert.match(get.headers.get('content-security-policy'),/frame-ancestors 'none'/)
    assert.ok(!(await get.text()).includes(hash.slice(1)))
    assert.equal((await fetch(origin+'/service.mjs')).status,403)
    for(const file of ['pdf.mjs','pdf.worker.mjs','cmaps/GB-EUC-H.bcmap']){
      const asset=await fetch(origin+'/'+file)
      assert.equal(asset.status,200)
      assert.ok((await asset.arrayBuffer()).byteLength)
    }
    assert.equal((await fetch(origin+'/cmaps/other.bcmap')).status,403)
    const post=headers=>fetch(origin+'/home',{method:'POST',body:JSON.stringify({day}),headers:{'Content-Type':'application/json',...headers}})
    const headers={origin,authorization:'Bearer '+hash.slice(1)}
    assert.equal((await post({origin})).status,403)
    assert.equal((await post({...headers,origin:'http://example.invalid'})).status,403)
    assert.deepEqual((await (await post(headers)).json()).tasks,[])
  }finally{await http.close()}
})
test('desk rejects partial-hour DST gaps and preserves written time across zone changes',async t=>{
  const {call,db}=fixture(t)
  const original=process.env.TZ
  try{
    process.env.TZ='Australia/Lord_Howe'
    const day='2030-10-06'
    const title='核对时钟'
    const skipped=await call('add',{title,day,time:'02:15'})
    assert.equal(skipped.status,'invalid_time')
    assert.equal((await call('agenda',{day})).tasks.length,0)
    const ok=await call('add',{title,day,time:'02:30'})
    assert.equal(ok.status,'saved')
    assert.equal(db.localDaily.lookup(ok.uid).due,day+'T02:30:00+11:00')
    const invalid=await call('reschedule',{uid:ok.uid,version:1,day,time:'01:40',reminder:{day,time:'02:20'}})
    assert.equal(invalid.status,'invalid_time')
    assert.equal(db.localDaily.lookup(ok.uid).version,1)
    process.env.TZ='America/Los_Angeles'
    const changed=await call('reschedule',{uid:ok.uid,version:1,title:'仅改标题',day,time:'02:30',reminder:null})
    assert.equal(changed.status,'saved')
    assert.equal(db.localDaily.lookup(ok.uid).due,day+'T02:30:00+11:00')
    assert.equal((await call('agenda',{day})).tasks[0].title,'仅改标题')
    assert.equal((await call('agenda',{day:'2030-10-05'})).tasks.length,0)
    assert.equal((await call('add',{title,day:'2030-03-10',time:'02:15'})).status,'invalid_time')
  }finally{
    if(original===undefined)delete process.env.TZ
    else process.env.TZ=original
  }
})
test('a separate reminder stays on its own day through edits and cancellation preserves the task',async t=>{
  const {db,call}=fixture(t)
  const later='2030-01-03',reminder={day,time:'20:00'}
  const r=await call('add',{day:later,time:'15:00',title:'打印报名回执',reminder})
  assert.equal(r.background,'demo')
  assert.equal(db.attention.next(),Date.parse(r.remindAt))
  const list=async day=>(await call('agenda',{day})).tasks
  assert.match((await list(day))[0].description,/20:00 提醒，2030-01-03 15:00 截止/)
  assert.match((await list(later))[0].description,/15:00 截止，2030-01-02 20:00 提醒/)
  const change={uid:r.uid,version:1,day:'2030-01-04',time:'08:30',reminder}
  const moved=await call('reschedule',change)
  assert.equal(moved.remindAt,r.remindAt)
  assert.equal((await list(later)).length,0)
  assert.equal((await call('reschedule',{...change,reminder:null})).status,'conflict')
  assert.equal(db.attention.next(),Date.parse(r.remindAt))
  const cancel=await call('reschedule',{...change,version:moved.version,reminder:null})
  assert.equal(cancel.status,'saved')
  assert.equal(db.attention.next(),undefined)
  assert.equal((await list(day)).length,0)
  assert.equal((await list(change.day))[0].remindAt,null)
})
test('a deadline alone is silent, linked alarms move once, and invalid times never change the queue',async t=>{
  const {call,db}=fixture(t)
  const r=await call('add',{day,time:'12:00',title:'模拟练习'})
  assert.equal(db.attention.next(),undefined)
  const edit={uid:r.uid,version:1,day,reminder:'due'}
  assert.equal((await call('reschedule',edit)).status,'missing_time')
  const past={day:'2000-01-01',time:'08:00'}
  assert.equal((await call('reschedule',{...edit,reminder:past})).status,'past_reminder')
  const linked=await call('reschedule',{...edit,time:'12:00'})
  assert.equal(linked.remindAt,db.daily.lookup(r.uid).due)
  const moved=await call('reschedule',{...edit,time:'14:00',version:2})
  assert.equal(db.attention.next(),Date.parse(moved.remindAt))
  assert.notEqual(linked.remindAt,moved.remindAt)
  assert.equal((await call('agenda',{day})).tasks.length,1)
  db.access.pause(true)
  assert.equal((await call('reschedule',{...edit,version:3,reminder:null})).paused,true)
  db.access.pause(false)
  assert.equal(db.attention.next(),Date.parse(moved.remindAt))
})
test('editing the due date keeps a preexisting reminder offset and seconds intact',async t=>{
  const {db,call}=fixture(t)
  const remindAt=day+'T09:30:37-04:00'
  const {uid}=db.daily.create({category:'task',title:'模拟记录',remindAt})
  const result=await call('reschedule',{uid,version:1,day:'2030-01-03',reminder:{day,time:'09:30'}})
  assert.equal(result.remindAt,remindAt)
  assert.equal(db.attention.next(),Date.parse(remindAt))
})
test('constraining a preference keeps the quoted evidence, and old turns no longer re-enter automatic recall',async t=>{
  const {db,call}=fixture(t)
  const user='我喜欢先看例子',assistant='收到'
  db.archive({sourceId:'learning-style',conversationId:'p',policy:'record',user,assistant})
  const {changes:[{scope,facet,layer,version}]}=db.profile.fromTurn('learning-style',user)
  const uid=db.objects.locate('turn','learning-style').uid
  const text='这只适用于电路'
  const r=await call('profileEdit',{scope,facet,layer,version,action:'replace',text})
  assert.equal(r.status,'saved')
  assert.equal(r.active.scope,'电路')
  assert.equal(r.active.qualifier,text)
  assert.equal(db.profile.forQuestion('继续学习','电路')[0].statement,user)
  assert.equal(db.profile.forQuestion('继续学习','数学').length,0)
  assert.equal(db.profile.retiredEvidence(uid),true)
  assert.equal((await call('read',{uid})).user,user)
  await call('recallMode',{mode:'auto'})
  assert.deepEqual(await call('suggest',{text:'之前我喜欢先看例子'}),{})
})
test('profile review stays local, limits evidence, rejects stale edits and restores the underlying preference',async t=>{
  const {db,call}=fixture(t)
  const user='我平时喜欢详细回答，今天我喜欢简短回答'
  db.archive({sourceId:'p1',conversationId:'c',policy:'record',user,assistant:'不应随短摘出现的答复'})
  assert.equal(db.profile.fromTurn('p1',user).status,'saved')
  const recent=await call('ask',{text:'最近记了我什么？'})
  assert.equal(recent.local,true)
  assert.equal(recent.profileCheck,'recent')
  const review=await call('profileReview',{})
  assert.doesNotMatch(JSON.stringify(review),/不应随短摘/)
  assert.equal(review.items.length,2)
  const {scope,facet,layer,version}=review.items.find(x=>x.current)
  const ref={scope,facet,layer,version}
  assert.equal(layer,'今天')
  assert.equal((await call('profileEdit',{...ref,action:'replace',text:'我喜欢先看例子'})).status,'different_scope')
  const saved=await call('profileEdit',{...ref,action:'end'})
  assert.equal(saved.active.statement,'我平时喜欢详细回答')
  assert.equal((await call('profileEdit',{...ref,action:'reject'})).status,'conflict')
  const history=await call('profileHistory',ref)
  assert.equal(history.items[0].source,'desk_review')
  assert.equal(history.items.find(x=>x.layer==='今天'&&x.version===1).usage,'ended')
  db.access.pause(true)
  assert.equal((await call('profileReview',{})).paused,true)
  assert.equal((await call('profileEdit',{...ref,action:'end'})).paused,true)
  assert.ok((await call('ask',{text:'最近记了我什么'})).error)
})
test('one workspace keeps a draft through rescheduling, undo and a stale second editor',async t=>{
  const {db,call,home}=fixture(t)
  seed(db)
  assert.equal((await home()).study.question,question)
  const added=await call('add',{day,title:'寄回执',time:'09:30'})
  assert.equal(added.status,'saved')
  const agenda=await call('agenda',{day})
  assert.equal(agenda.tasks[0].title,'寄回执')
  assert.ok(!('study' in agenda))
  const edit={uid:added.uid,version:1,done:true}
  assert.equal((await call('edit',edit)).status,'saved')
  assert.equal((await home()).tasks.length,0)
  assert.equal((await call('edit',edit)).status,'conflict')
  await call('edit',{...edit,version:2,done:false})
  assert.equal((await home()).tasks[0].time,'09:30')
  await call('edit',{uid:added.uid,version:3,day:'2030-01-03'})
  assert.equal((await home()).tasks.length,0)
  assert.equal((await call('home',{day:'2030-01-03'})).tasks[0].time,'09:30')
  const draft={topic,version:1,attempt:'还没写完',question}
  assert.equal((await call('draft',{...draft,question:'别的题'})).status,'conflict')
  assert.equal((await call('draft',draft)).status,'saved')
  assert.equal((await call('draft',draft)).status,'conflict')
  assert.equal((await home()).study.draft,draft.attempt)
  assert.equal(db.resume({topic}).attempt,draft.attempt)
})
test('originals stay local, with pause and classification checked on opening a search hit',async t=>{
  const {db,call,home}=fixture(t)
  db.archive({sourceId:'demo',conversationId:'example',policy:'record',user:'先检查方向',assistant:'下一步'})
  const search=()=>call('search',{text:'检查方向'})
  const [hit]=(await search()).items
  assert.equal((await call('read',hit)).user,'先检查方向')
  db.access.classify({uid:hit.uid,level:'sensitive',expectedEpoch:db.access.epoch()})
  assert.ok((await call('read',hit)).error)
  assert.deepEqual((await search()).items,[])
  await call('ask',{text:'/pause'})
  assert.ok((await home()).paused)
  assert.ok((await call('add',{day,title:'不应保存'})).paused)
  await call('ask',{text:'/resume'})
  assert.deepEqual((await home()).tasks,[])
})
test('restart restores unsent bytes, an independent book position and a citation without advancing the exercise',async t=>{
  const {root,db,app,call}=fixture(t)
  seed(db)
  const url='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
  const book={topics:[topic],title:'样例',key:'chapter',format:'pdf',source:'模拟文档',body:'样例一\f样例二',share:true}
  const {uid}=db.library.put(book)
  const citation={topic,uid,version:1,section:1,offset:0},reader={...citation,section:2,offset:4}
  const draft={revision:0,topic,version:1,reader,citation,text:'第二条支路还没有写完',images:[{url}]}
  const saved=await call('checkpoint',draft)
  assert.equal(saved.status,'saved')
  await app.close()
  const again=desk(root,{demo:true})
  try{
    const restored=await again.handle('restore',{})
    assert.equal(restored.draft.text,draft.text)
    assert.equal(restored.draft.images[0].url,url)
    assert.deepEqual(restored.draft.reader,reader)
    assert.equal(restored.draft.citation.section,1)
    assert.equal((await again.handle('checkpoint',draft)).status,'conflict')
    const edit={...draft,revision:saved.revision,text:'接着写',omitRecall:true,images:[{digest:saved.images[0]}]}
    assert.equal((await again.handle('checkpoint',edit)).status,'saved')
    assert.equal((await again.handle('restore',{})).draft.omitRecall,true)
    assert.equal((await again.handle('restore',{})).draft.images[0].url,url)
    db.library.put({...book,expectedVersion:1,share:false})
    const current=await again.handle('restore',{})
    assert.ok(current.unavailable)
    assert.equal(current.draft.citation,undefined)
    assert.deepEqual(current.draft.reader,reader)
    assert.equal(db.resume({topic}).version,1)
    assert.equal((await again.handle('recent',{})).items.length,0)
    await again.handle('checkpoint',{revision:current.revision,text:''})
    await assert.rejects(again.handle('checkpoint',{...edit,revision:current.revision+1}))
  }finally{await again.close()}
})
test('checkpoint and recall follow pause, secrets, sensitive turns and explicit restrictions',async t=>{
  const {db,call}=fixture(t)
  db.archive({sourceId:'last',conversationId:'demo',policy:'record',user:'继续看题',assistant:'好的'})
  const anchor=db.objects.locate('turn','last').uid
  const initial={revision:0,text:'接着写',anchor}
  await call('checkpoint',initial)
  assert.equal((await call('restore',{})).last.uid,anchor)
  db.access.configure({target:{uid:anchor},expectedVersion:0,allow:{store:true,assist:false,send:false}})
  assert.equal((await call('restore',{})).last.reusable,false)
  assert.match((await call('ask',{previous:anchor,text:'继续'})).error,/不可引用/)
  db.access.classify({uid:anchor,level:'sensitive',expectedEpoch:db.access.epoch()})
  assert.equal((await call('restore',{})).last,undefined)
  await call('ask',{text:'/pause'})
  for(const action of ['recent','restore','checkpoint'])assert.ok((await call(action,initial)).paused)
  await call('ask',{text:'/resume'})
  assert.equal((await call('restore',{})).draft.text,initial.text)
  for(const text of ['/once 这道题','密码是模拟值','我的体检报告']){
    const {revision}=await call('restore',{})
    assert.equal((await call('checkpoint',{revision,text})).status,'blocked')
    assert.equal((await call('restore',{})).draft.text,'')
  }
})
test('recent history paginates by stable position despite new turns',async t=>{
  const {db,call}=fixture(t)
  const add=i=>db.archive({policy:'record',sourceId:'sample'+i,conversationId:'history',user:'样例'+i,assistant:'已读'})
  for(let i=1;i<=13;i++)add(i)
  const a=await call('recent',{})
  assert.equal(a.items.length,10)
  assert.equal(a.items[0].snippet,'样例13')
  add(14)
  const b=await call('recent',{before:a.before})
  assert.deepEqual(b.items.map(x=>x.snippet),['样例3','样例2','样例1'])
  assert.equal(b.before,undefined)
})
test('recall finds older evidence via FTS, asks on ties and never uses blocked or unrelated turns',async t=>{
  const {db,call,root}=fixture(t)
  seed(db)
  const add=(sourceId,user)=>{
    db.archive({sourceId,user,conversationId:'sample',policy:'record',assistant:'旧回答'})
    return db.objects.locate('turn',sourceId).uid
  }
  const uid=add('one','电流方向是怎么规定的')
  for(let i=0;i<50;i++)add('day'+i,'打印回执'+i)
  const q={topic,version:1,text:'接着上次的电流方向'}
  const initial=await call('ask',q)
  assert.equal(initial.recall.auto,false)
  assert.match(initial.recall.choices[0].label,/电流方向/)
  assert.equal(JSON.stringify(initial).includes('旧回答'),false)
  await call('recallMode',{mode:'auto'})
  assert.equal((await call('suggest',{...q,text:'上次的电流，方向怎么判断'})).auto,true)
  assert.deepEqual(await call('suggest',{...q,text:'昨天聊过的电流方向'}),{})
  const again=desk(root,{demo:true})
  try{assert.equal((await again.handle('suggest',q)).auto,true)}finally{await again.close()}
  const other=add('two','电流方向还有第二种画法')
  const ambiguous=await call('ask',q)
  assert.equal(ambiguous.recall.choices.length,2)
  const pick=ambiguous.recall.choices.find(c=>c.label.includes('第二种')).id
  db.access.classify({uid:other,level:'sensitive',expectedEpoch:db.access.epoch()})
  assert.match((await call('ask',{...q,pick})).error,/变化/)
  assert.equal((await call('ask',{...q,previewed:pick})).recall.auto,false)
  assert.equal((await call('suggest',q)).choices.length,1)
  for(const text of ['这次不看上次的电流方向','帮我记下上次的电流方向','/once 上次的电流方向','上次的电流方向，我的病历','换个话题，电流方向','我想学习电路图','今天有空吗']){
    assert.deepEqual(await call('suggest',{...q,text}),{},text)
  }
  await call('recallMode',{mode:'off'})
  assert.deepEqual(await call('suggest',q),{})
  await call('recallMode',{mode:'auto'})
  db.access.configure({target:{uid},expectedVersion:0,allow:{store:true,assist:true,send:false}})
  assert.deepEqual(await call('suggest',q),{})
  await call('ask',{text:'/pause'})
  assert.ok((await call('suggest',q)).paused)
  assert.ok((await call('recallMode',{mode:'off'})).paused)
})
test('recall prefers the specified page, filters unshared books and never substitutes a new edition',async t=>{
  const {db,call}=fixture(t)
  seed(db)
  const book={key:'main',title:'电路教材',format:'pdf',source:'模拟',topics:[topic],share:true,body:'参考方向\f电流方向判定'}
  const {uid}=db.library.put(book)
  db.library.put({...book,key:'private',title:'本机专用',share:false})
  const reader={topic,uid,version:1,section:1}
  await call('checkpoint',{revision:0,text:'',reader,topic,version:1})
  const ask=text=>call('suggest',{text,topic,version:1})
  assert.match((await ask('教材第 2 页')).choices[0].label,/第 2 页/)
  assert.match((await ask('解释这页')).choices[0].label,/第 1 页/)
  const r=await ask('教材里的电流方向判定')
  assert.equal(r.auto,true)
  assert.equal(r.choices.length,1)
  assert.match(r.choices[0].label,/电路教材/)
  db.library.put({...book,expectedVersion:1,body:'新版内容'})
  assert.deepEqual(await ask('解释这页'),{})
  assert.deepEqual(await ask('教材第 2 页'),{})
})
test('working on an already prepared question saves the displayed task with its real help level',async t=>{
  const {db,call,home}=fixture(t)
  seed(db)
  const job=db.prep.enqueue(topic)
  assert.equal(await runPrep(db.prep,job.token,async()=>({available:new Set(['gpt-6.1-sol']),
    rate:{limitId:'codex',primary:{usedPercent:5},secondary:{usedPercent:10}}}),
    async()=>({question:'新情境？',hint:'一级提示',secondHint:'二级提示',solution:'完整解析',change:'新条件'})),'ready')
  assert.ok((await home()).study.prepared)
  const ask=text=>call('ask',{topic,version:1,text})
  await ask('做备好的题')
  assert.match((await ask('给点提示')).text,/一级提示/)
  const state=(await home()).study
  assert.equal(state.question,'新情境？')
  assert.equal((await call('draft',{...state,attempt:'第一步'})).status,'saved')
  assert.equal(db.resume({topic}).assistance,'hint')
  assert.equal((await home()).study.draft,'第一步')
})
test('local books keep the cited edition and cannot be attached without current permission',async t=>{
  const {db,call,home}=fixture(t)
  const book={key:'demo',title:'模拟电路',source:'样本',format:'pdf',topics:[topic],body:'样本甲\f样本乙'}
  const {uid}=db.library.put(book)
  const ref={uid,version:1,section:2,topic}
  assert.equal(db.save(operation({topic,expectedVersion:0,basis:'observed',attempt:'样例',assistance:'none',
    nextExercise:question,citations:[{uid,version:1,section:2,quote:'样本乙',role:'nextExercise',kind:'reference'}]})).status,'saved')
  assert.equal((await home()).study.sources[0].page,2)
  assert.equal((await call('materials',{topic,uid})).items.length,2)
  assert.equal((await call('material',ref)).canQuote,false)
  assert.match((await call('ask',{topic,version:1,text:'看这段',material:ref})).error,/本机阅读/)
  db.library.put({...book,expectedVersion:1,body:'样本甲\f替代页'})
  const old=await call('material',ref)
  assert.equal(old.current,false)
  assert.equal(old.quote,'样本乙')
  assert.equal((await call('material',{...ref,topic:'另一个主题'})).status,'skipped')
  await call('ask',{text:'/pause'})
  assert.equal((await call('material',ref)).paused,true)
})

function detourFixture(t,options={}){
  const threads=[]
  let seq=0
  async function transport(dir,receive,config){
    const threadId='detour'+threads.length
    const run={items:[],options:config.options}
    threads.push(run)
    return {close:async()=>{},async request(method,args){
      if(method==='account/read')return {account:{type:'chatgpt'}}
      if(method==='thread/start')return {thread:{id:threadId}}
      if(method==='thread/inject_items'){run.items.push(args.items);return {}}
      assert.equal(method,'turn/start')
      const turnId='turn'+(++seq)
      const send=(method,data)=>receive({method,params:{threadId,turnId,...data}})
      send('turn/started',{turn:{id:turnId}})
      send('item/completed',{item:{type:'userMessage',id:'input',content:args.input}})
      send('item/completed',{item:{type:'agentMessage',id:'output',text:'模拟回答',phase:'final_answer'}})
      send('turn/completed',{turn:{id:turnId,status:'completed'}})
      return {turn:{id:turnId}}
    }}
  }
  const {db,call}=fixture(t,{transport,...options})
  if(!options.researcher)seed(db)
  const ask=(text,extra)=>call('ask',{topic,version:1,text,...extra})
  return {ask,threads,db,call}
}

test('a visible diagram in the live thread needs no history import, a detached one still asks',async t=>{
  const stages=[]
  const {ask,threads,call}=detourFixture(t,{onStage:s=>stages.push(s)})
  const sharp=(await import('sharp')).default
  const bytes=await sharp({create:{width:50,height:40,channels:3,background:'#357cff'}}).png().toBuffer()
  const url='data:image/png;base64,'+bytes.toString('base64')
  await call('recallMode',{mode:'ask'})
  const first=await ask('看一下这张电路图',{images:[url],submitted:{revision:0}})
  const text='刚才原图左边那条支路呢？'
  assert.ok((await ask(text)).recall?.choices?.length)
  const before=threads[0].items.length
  const reply=await ask(text,{visibleTurns:[first.uid]})
  assert.ok(reply.uid)
  assert.ok(stages.includes('already_in_thread'))
  assert.equal(threads[0].items.length,before)
  await ask('换个话题，重新开始')
  assert.ok((await ask(text,{visibleTurns:[first.uid]})).recall?.choices?.length)
})

test('only a new public subject crosses into research, with no file or profile context',async t=>{
  const seen=[]
  const {call,threads}=detourFixture(t,{researcher:async name=>{
    seen.push(name)
    return investigate(name,async request=>{
      assert.deepEqual(request.packet,{topic:'电路基础'})
      const entry={title:'模拟公告',url:'https://example.edu.cn/course',kind:'official',document:'notice',
        opened:false,locator:'摘要',finding:'未核实',issue:'excerpt'}
      return {sources:[{...entry,url:'file:///not-allowed'},entry,entry]}
    })
  }})
  const name='电路基础'
  const book={topic:name,name:'选读.md',bytes:Buffer.from('# 第一节\n本机资料')}
  const r=await call('importBook',book)
  assert.equal(r.status,'saved')
  const ref={topic:name,uid:r.uid,version:r.version,section:1}
  assert.equal((await call('material',ref)).canQuote,false)
  assert.equal((await call('home',{day})).study,undefined)
  assert.equal((await call('checkpoint',{revision:0,reader:ref,text:'草稿'})).status,'saved')
  assert.deepEqual((await call('restore',{})).draft.reader,ref)
  const request={text:'我想学习电路基础',material:ref}
  assert.equal((await call('suggest',{text:request.text})).publicTopic,name)
  assert.equal((await call('suggest',{text:request.text+'，本次不要联网查资料。'})).publicTopic,undefined)
  assert.ok((await call('ask',request)).error)
  assert.equal((await call('allowExcerpts',{...ref,version:2})).status,'skipped')
  assert.equal((await call('allowExcerpts',ref)).status,'saved')
  assert.equal((await call('material',ref)).canQuote,true)
  assert.equal((await call('importBook',{...book,share:true})).status,'duplicate')
  assert.deepEqual(seen,[])
  const answer=await call('ask',request)
  assert.deepEqual(seen,[name])
  assert.equal(answer.investigation.sources.length,1)
  assert.equal(answer.investigation.sources[0].usable,false)
  assert.match(JSON.stringify(threads[0].items),/模拟公告/)
  await call('ask',{text:'/pause'})
  await call('ask',{text:'我想学习电路分析'})
  assert.deepEqual(seen,[name])
})

test('a failed lookup still permits the lesson, existing courses and everyday turns skip it',async t=>{
  const seen=[]
  const {call,db}=detourFixture(t,{researcher:async name=>{seen.push(name);throw Error('offline')}})
  seed(db)
  await call('ask',{text:'我想学习'+topic})
  await call('ask',{text:'我想学电路，不要联网'})
  const r=await call('ask',{text:'我想备考国家电网二批电工类考试，我以前学过一点',topic,version:1})
  assert.deepEqual(seen,['国家电网二批电工类考试'])
  assert.deepEqual(r.investigation.sources,[])
  assert.equal(r.text,'模拟回答')
})

test('public lookup declines private, hypothetical, negative and non-study statements',()=>{
  for(const text of ['我准备明天去取快递','我想学习内部手册','我想学习电路，不记录','我想学电路，先别联网',
    '我想学电路，仅用教材','我想学电路，可能以后再说','我想学电路，提醒我一下','我想学习电路，别查资料','我想学电路吗？'])
    assert.equal(openingSubject(text),undefined,text)
  assert.equal(openingSubject('我想准备国家电网二批电工类考试'),'国家电网二批电工类考试')
})
test('daily detour keeps the lesson cursor, bypasses stale progress and stays out of automatic recall',async t=>{
  const {ask,threads,db,call}=detourFixture(t)
  const start=await ask('帮我分析参考方向')
  assert.ok(start.uid)
  const {revision}=await call('checkpoint',{revision:0,topic,version:1,text:'',anchor:start.uid})
  const aside=await ask('提醒我明天去取快递',{version:2,submitted:{revision}})
  assert.equal(aside.keepLesson,true)
  assert.equal((await call('restore',{})).last.uid,start.uid)
  const follow=await ask('改到后天下午取快递')
  assert.ok(follow.uid)
  assert.equal(threads.length,2)
  assert.deepEqual(threads[1].items,[])
  assert.ok(threads[1].options.some(x=>x.includes('TOKNOW_DAILY_ONLY')))
  assert.equal(db.deskState.linked(follow.uid,topic).other,true)
  assert.equal(db.deskState.related(topic).some(r=>r.uid===aside.uid),false)
  await call('recallMode',{mode:'auto'})
  const old=await call('suggest',{topic,version:1,text:'上次提到的取快递'})
  assert.equal(old.auto,false)
  assert.equal(old.choices.length,2)
  assert.ok(old.choices.every(c=>c.label.includes('快递')))
  const chosen=await ask('上次提到的取快递',{pick:old.choices[0].id})
  assert.ok(chosen.keepLesson)
  assert.ok(chosen.uid)
  assert.ok(threads.at(-1).options.some(x=>x.includes('TOKNOW_DAILY_ONLY')))
  const count=threads.length
  const back=await ask('讲解这道题的参考方向')
  assert.ok(back.uid)
  assert.equal(threads.length,count+1)
  assert.match(JSON.stringify(threads.at(-1).items),/说明方向/)
  assert.doesNotMatch(JSON.stringify(threads.at(-1).items),/快递/)
  await call('recallMode',{mode:'smart'})
  const study=await call('suggest',{topic,version:1,text:'上次讲过的取快递这道题'})
  assert.ok(!study.choices?.some(c=>c.label.includes('快递')))
  assert.equal((await ask('结合待办和复习安排今天')).keepLesson,undefined)
  assert.ok(!threads.at(-1).options.some(x=>x.includes('TOKNOW_DAILY_ONLY')))
  assert.equal(db.resume({topic}).version,1)
})
test('daily images preserve lesson position, stay outside lesson indexing and reuse only the selected image',async t=>{
  const {ask,threads,db,call}=detourFixture(t)
  const sharp=(await import('sharp')).default
  async function card(background){
    const bytes=await sharp({create:{width:50,height:40,channels:3,background}}).png().toBuffer()
    return 'data:image/png;base64,'+bytes.toString('base64')
  }
  const blue=await card('blue'),red=await card('red'),green=await card('green')
  await call('recallMode',{mode:'auto'})
  const lesson=await ask('这张题图的编号是什么',{images:[blue],submitted:{revision:0}})
  const daily=await ask('这是快递取件单',{images:[red],submitted:{revision:lesson.checkpointRevision,picture:lesson.uid}})
  assert.ok(daily.keepLesson)
  assert.equal(db.deskState.position().picture,lesson.uid)
  assert.equal(db.deskState.position().anchor,lesson.uid)
  assert.ok((await ask('那它右下角呢？')).keepLesson)
  assert.equal(threads.length,2)
  const before=await call('suggest',{text:'刚才快递那张图',topic,version:1})
  assert.equal(before.auto,true)
  assert.equal(before.choices[0].preview.uid,daily.uid)
  const back=await ask('回到刚才那张题图')
  assert.equal(back.used.automatic,true)
  assert.ok(JSON.stringify(threads.at(-1).items).includes(blue))
  assert.ok(!JSON.stringify(threads.at(-1).items).includes(red))
  assert.equal((await call('similar',{topic,url:red})).items.some(x=>x.uid===daily.uid),false)
  const pair=await ask('另一个快递的取件单',{images:[green,red]})
  const q='之前快递那张图是什么颜色'
  const choices=await call('suggest',{text:q,topic,version:1})
  assert.equal(choices.auto,false)
  assert.equal(choices.choices.length,3)
  const pick=choices.choices.find(c=>c.preview.uid===pair.uid)
  await ask('讲解教材里的这道题')
  const result=await ask(q,{pick:pick.id})
  assert.ok(result.keepLesson)
  const actual=JSON.stringify(threads.at(-1).items)
  assert.ok(actual.includes(green)&&!actual.includes(red)&&!actual.includes(blue))
  await call('recallMode',{mode:'off'})
  assert.deepEqual(await call('suggest',{text:q,topic,version:1}),{})
})
test('image and book references survive the model turn and respect archive boundaries',async t=>{
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
  let input,ref
  async function transport(dir,receive){
    const threadId='picture'
    return {close:async()=>{},async request(method,args){
      if(method==='account/read')return {account:{type:'chatgpt'}}
      if(method==='thread/start')return {thread:{id:threadId}}
      if(method==='thread/inject_items')return {}
      assert.equal(method,'turn/start')
      input=args.input
      const turnId='image'
      const send=(method,data)=>receive({method,params:{threadId,turnId,...data}})
      send('turn/started',{turn:{id:turnId}})
      const item=item=>send('item/completed',{item})
      item({type:'userMessage',id:'input',content:input})
      item({type:'mcpToolCall',server:'toknow',tool:'read_material',status:'completed',arguments:ref})
      item({type:'agentMessage',id:'output',text:'看到了截图',phase:'final_answer'})
      send('turn/completed',{turn:{id:turnId,status:'completed'}})
      return {turn:{id:turnId}}
    }}
  }
  const {db,call}=fixture(t,{transport})
  seed(db)
  const book={key:'b',topics:[topic],title:'模拟题',source:'模拟',format:'text',share:true,body:'资料正文'}
  ref={topic,uid:db.library.put(book).uid,version:1,section:1}
  const request={topic,version:1,text:'给点提示',images:[png],material:ref}
  assert.ok((await call('ask',{...request,images:['https://example.com/picture']})).error)
  await assert.rejects(call('ask',{...request,images:Array(5).fill(png)}))
  assert.equal(input,undefined)
  const {revision}=await call('checkpoint',{revision:0,text:request.text,topic,version:1,images:[{url:png}]})
  const result=await call('ask',{...request,submitted:{revision,reader:ref,folded:true}})
  assert.equal(result.archive,'saved')
  const restored=await call('restore',{})
  assert.equal(restored.revision,result.checkpointRevision)
  assert.equal(restored.draft.text,'')
  assert.deepEqual(restored.draft.images,[])
  assert.deepEqual(restored.draft.reader,ref)
  assert.equal(restored.draft.folded,true)
  assert.equal(restored.last.uid,result.uid)
  assert.equal(restored.last.images.length,1)
  const auto={topic,version:1,text:'接着上次那张图，对照教材'}
  assert.equal((await call('suggest',auto)).auto,false)
  await call('recallMode',{mode:'auto'})
  const choice=await call('suggest',auto)
  assert.equal(choice.auto,true)
  assert.match(choice.choices[0].book,/模拟题/)
  assert.match(choice.choices[0].label,/题图/)
  assert.equal(JSON.stringify(choice).includes('base64'),false)
  assert.deepEqual(await call('suggest',{...auto,text:'换个话题，上次那张图'}),{})
  assert.equal(result.sources[0].uid,ref.uid)
  assert.deepEqual(input[1],{type:'image',url:png})
  assert.match(input[0].text,/read_material/)
  assert.doesNotMatch(input[0].text,/资料正文/)
  const {uid}=(await call('search',{text:'给点提示'})).items[0]
  const [digest]=(await call('read',{uid})).images
  assert.equal((await call('image',{uid,digest})).url,png)
  assert.equal((await call('image',{uid:ref.uid,digest})).status,'skipped')
  db.library.put({...book,expectedVersion:1,share:false})
  assert.match((await call('ask',request)).error,/本机阅读/)
  await call('ask',{text:'/pause'})
  assert.equal((await call('image',{uid,digest})).paused,true)
})
test('approval is bound to a single turn, and the displayed exercise reaches the model',async t=>{
  const injected=[]
  let calls=0
  async function transport(dir,receive,config){
    const threadId='desk'
    return {close:async()=>{},async request(method,args){
      if(method==='account/read')return {account:{type:'chatgpt'}}
      if(method==='thread/start')return {thread:{id:threadId}}
      if(method==='thread/inject_items'){injected.push(args.items);return {}}
      assert.equal(method,'turn/start')
      const turnId='t'+(++calls)
      const send=(method,data)=>receive({method,params:{threadId,...data}})
      send('turn/started',{turn:{id:turnId}})
      const item=data=>send('item/completed',{turnId,item:data})
      item({type:'userMessage',id:'input',content:args.input})
      const result=await config.onForm({threadId,turnId,serverName:'toknow',mode:'form',
        _meta:{codex_approval_kind:'mcp_tool_call',tool_name:'add_daily',tool_params:{category:'task',title:'模拟待办'}}})
      item({type:'agentMessage',id:'output',text:result.action,phase:'final_answer'})
      send('turn/completed',{turn:{id:turnId,status:'completed'}})
      return {turn:{id:turnId}}
    }}
  }
  const {db,call}=fixture(t,{transport})
  seed(db)
  let requestId=crypto.randomUUID()
  const ask=()=>call('ask',{topic,version:1,text:'我先看看这一步',requestId})
  const underway=ask()
  const resumed=call('reconnect',{requestId})
  const a=await underway
  assert.deepEqual(await resumed,a)
  assert.deepEqual(await call('reconnect',{requestId}),a)
  assert.equal((await call('reconnect',{requestId:crypto.randomUUID()})).status,'inactive')
  assert.equal(calls,1)
  assert.match(a.approval.message,/模拟待办/)
  assert.match(JSON.stringify(injected),/说明方向/)
  assert.ok((await ask()).error)
  assert.equal((await call('answer',{id:a.approval.id,yes:false})).text,'decline')
  assert.equal((await call('reconnect',{requestId})).status,'inactive')
  requestId=crypto.randomUUID()
  const b=await ask()
  assert.ok((await call('answer',{id:a.approval.id,yes:true})).error)
  assert.equal((await call('answer',{id:b.approval.id,yes:true})).text,'accept')
  assert.equal(calls,2)
})
test('desk task correction keeps timing, completed history is private and reopening never recreates an alarm',async t=>{
  const {db,call}=fixture(t)
  const entry=await call('add',{day,title:'去北门',time:'15:00',reminder:'due'})
  const uid=entry.uid
  const change={uid,version:1,title:'去南门',day,time:'15:00',reminder:'due'}
  const updated=await call('reschedule',change)
  assert.equal(updated.remindAt,entry.remindAt)
  assert.equal((await call('reschedule',change)).status,'conflict')
  assert.equal(db.localDaily.lookup(uid).title,'去南门')
  await call('edit',{uid,version:2,done:true})
  const history=await call('completed',{})
  assert.deepEqual(history.items,[{uid,version:3,title:'去南门',due:entry.remindAt}])
  assert.equal((await call('edit',{uid,version:3,done:false})).status,'saved')
  assert.equal(db.attention.next(),undefined)
  assert.deepEqual((await call('completed',{})).items,[])
  await call('edit',{uid,version:4,done:true})
  db.access.classify({uid,level:'sensitive',expectedEpoch:db.access.epoch()})
  assert.deepEqual((await call('completed',{})).items,[])
  db.access.pause(true)
  assert.equal((await call('completed',{})).paused,true)
})
test('an undated task can explicitly return to the selected day without reviving its reminder',async t=>{
  const {db,call}=fixture(t)
  const {uid}=db.localDaily.create({category:'task',title:'取件',remindAt:'2030-01-02T12:00:00+08:00'})
  assert.equal((await call('edit',{uid,version:1,done:false,day})).status,'conflict')
  await call('edit',{uid,version:1,done:true})
  assert.equal((await call('completed',{})).items[0].due,null)
  assert.equal((await call('edit',{uid,version:2,done:false,day})).status,'saved')
  assert.equal((await call('agenda',{day})).tasks[0].uid,uid)
  assert.equal(db.attention.next(),undefined)
})
test('quick notes are searchable without changing the draft or calendar, and disabled during pause',async t=>{
  const {call,db}=fixture(t)
  const text='临时想法\n先盖住标注'
  const saved=await call('checkpoint',{revision:0,text:'还没写完',images:[]})
  assert.equal(saved.status,'saved')
  assert.equal((await call('note',{text})).status,'saved')
  assert.equal((await call('note',{text})).status,'duplicate')
  assert.equal((await call('notes',{text:'标注'})).items[0].detail,text)
  assert.equal((await call('restore',{})).draft.text,'还没写完')
  assert.deepEqual((await call('backlog',{})).items,[])
  assert.equal(db.attention.next(),undefined)
  db.access.pause(true)
  for(const [action,input] of [['notes',{}],['note',{text}],['agendaOffer',{}],['backlog',{}]])
    assert.equal((await call(action,input)).paused,true)
})
test('manual backlog keeps undated items, supports date undo and excludes done and future tasks',async t=>{
  const {call}=fixture(t)
  const {uid}=await call('add',{title:'整理录音',day:null})
  await call('add',{title:'很久以前',day:'2010-01-01'})
  await call('add',{title:'未来',day:'2099-01-01'})
  const list=async()=>(await call('backlog',{})).items.map(t=>t.title)
  assert.deepEqual(await list(),['很久以前','整理录音'])
  const setDate=(version,day)=>call('reschedule',{uid,version,day,reminder:null})
  assert.equal((await setDate(1,'2099-01-03')).status,'saved')
  assert.deepEqual(await list(),['很久以前'])
  assert.equal((await setDate(2,null)).status,'saved')
  assert.deepEqual(await list(),['整理录音','很久以前'])
  await call('edit',{uid,version:3,done:true})
  assert.deepEqual(await list(),['很久以前'])
})
test('note suggestions need permission and are revalidated before use; edits clear stale thread context',async t=>{
  const {db,call,threads}=detourFixture(t)
  const text='周末去老街拍照，怎么拍能有点新意？'
  const {uid}=await call('note',{text:'老街拍照的想法：黄伞倒影'})
  await call('note',{text:'烘焙想法：梅子派'})
  const preview=await call('suggest',{text})
  assert.equal(preview.auto,false)
  assert.equal(preview.choices.length,1)
  assert.ok((await call('ask',{text})).recall)
  assert.equal(threads.length,0)
  db.daily.edit({uid,expectedVersion:1,title:'老街拍照改成拍红灯笼'})
  assert.ok((await call('ask',{text,pick:preview.choices[0].id})).error)
  assert.equal(threads.length,0)
  await call('recallMode',{mode:'auto'})
  const result=await call('ask',{text,topic,version:1})
  assert.equal(result.used.automatic,true)
  assert.equal(result.keepLesson,true)
  assert.ok(threads[0].options.some(x=>x.includes('TOKNOW_DAILY_ONLY')))
  assert.match(JSON.stringify(threads[0].items),/红灯笼/)
  assert.doesNotMatch(JSON.stringify(threads[0].items),/梅子派|黄伞/)
  db.daily.edit({uid,expectedVersion:2,title:'老街拍照改成蓝风筝'})
  await call('ask',{text})
  assert.match(JSON.stringify(threads[1].items),/蓝风筝/)
  assert.doesNotMatch(JSON.stringify(threads[1].items),/红灯笼/)
  db.access.classify({uid,level:'private',expectedEpoch:db.access.epoch()})
  assert.deepEqual(await call('suggest',{text}),{})
})
test('ambiguous notes do not auto-select, and skip, focus, off and development avoid note injection',async t=>{
  const {call,threads}=detourFixture(t)
  const text='周末去老街拍照，怎么拍好？'
  await call('recallMode',{mode:'smart'})
  for(const label of ['灯光','倒影'])await call('note',{text:'老街拍照的想法：'+label})
  const plan=await call('suggest',{text})
  assert.equal(plan.auto,false)
  assert.equal(plan.choices.length,2)
  for(const prefix of ['不要参考笔记。','专心做题。','开发测试。'])
    assert.deepEqual(await call('suggest',{text:prefix+text}),{})
  await call('ask',{text,skipRecall:true})
  assert.doesNotMatch(JSON.stringify(threads),/灯光|倒影/)
  await call('recallMode',{mode:'off'})
  assert.deepEqual(await call('suggest',{text}),{})
})
test('a late match in a long note sends a bounded excerpt only, and a fresh request drops it',async t=>{
  const {call,threads}=detourFixture(t)
  await call('note',{text:'无关开头\n'+'风景'.repeat(420)+'老街拍照，雨棚下的黄伞'})
  await call('recallMode',{mode:'auto'})
  const result=await call('ask',{text:'去老街拍照，怎么构图？'})
  assert.equal(result.used.automatic,true)
  assert.match(JSON.stringify(threads[0].items),/黄伞/)
  assert.doesNotMatch(JSON.stringify(threads[0].items),/无关开头/)
  await call('ask',{text:'这次别看笔记，去老街拍照，怎么构图？'})
  assert.equal(threads.length,2)
  assert.doesNotMatch(JSON.stringify(threads[1].items),/黄伞/)
})
test('backup warnings are local to the active desk and clear on recovery without interrupting work',async t=>{
  let message='备份检查未完成'
  const {call,db}=fixture(t,{backupNotice:()=>message})
  assert.equal((await call('home',{day})).backupNotice,message)
  assert.equal((await call('agenda',{day})).backupNotice,undefined)
  db.access.pause(true)
  assert.equal((await call('home',{day})).backupNotice,undefined)
  db.access.pause(false)
  message=undefined
  assert.equal((await call('home',{day})).backupNotice,undefined)
})
test('after Codex becomes available the same desk sends only on an explicit retry',async t=>{
  let installed=false,turns=0
  const transport=async(dir,receive)=>{
    if(!installed)throw Error('CODEX_NOT_FOUND')
    const threadId='retry'
    return {close:async()=>{},async request(method,args){
      if(method==='account/read')return {account:{type:'chatgpt'}}
      if(method==='thread/start')return {thread:{id:threadId}}
      if(method==='thread/inject_items')return {}
      assert.equal(method,'turn/start')
      const turnId='retry'+(++turns)
      const send=(method,data)=>receive({method,params:{threadId,turnId,...data}})
      send('turn/started',{turn:{id:turnId}})
      send('item/completed',{item:{type:'userMessage',id:'input',content:args.input}})
      send('item/completed',{item:{type:'agentMessage',id:'output',text:'已收到',phase:'final_answer'}})
      send('turn/completed',{turn:{id:turnId,status:'completed'}})
      return {turn:{id:turnId}}
    }}
  }
  const {call}=fixture(t,{transport})
  const text='帮我看看这个思路'
  await call('checkpoint',{revision:0,text})
  assert.match((await call('ask',{text})).error,/未找到 Codex/)
  installed=true
  await call('home',{day})
  assert.equal((await call('restore',{})).draft.text,text)
  assert.equal(turns,0)
  assert.equal((await call('ask',{text})).text,'已收到')
  assert.equal(turns,1)
})
