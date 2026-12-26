import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStore} from '../src/store.mjs'
import {operation} from '../src/modules/approval.mjs'
import {desk} from '../src/desk/service.mjs'
import {serve} from '../src/desk/http.mjs'
import {runPrep} from '../src/prep-worker.mjs'

const topic='模拟课程',day='2030-01-02',question='说明方向。'
function fixture(t,options={demo:true}){
  const root=mkdtempSync(join(tmpdir(),'tk-ui-'))
  const db=openStore(root,'learning')
  const app=desk(root,options)
  t.after(async()=>{await app.close();db.close();rmSync(root,{recursive:true,force:true,maxRetries:5})})
  return {db,app,call:app.handle,home:()=>app.handle('home',{day})}
}
function seed(db){
  assert.equal(db.save(operation({topic,basis:'observed',attempt:'依据',assistance:'hint',
    expectedVersion:0,nextExercise:question,course:{scope:'模拟',nodes:[{name:'参考方向'}],sources:[]},
    exercise:'原练习',assessment:{node:'参考方向',result:'correct',support:'依据'}})).status,'saved')
}

test('browser entry limits access to known assets and same-origin requests with the launch credential',async t=>{
  const {app}=fixture(t)
  const http=await serve(app)
  try {
    const {origin,hash}=new URL(http.url)
    const get=await fetch(origin)
    assert.match(get.headers.get('content-security-policy'),/frame-ancestors 'none'/)
    assert.ok(!(await get.text()).includes(hash.slice(1)))
    assert.equal((await fetch(origin+'/service.mjs')).status,403)
    const post=headers=>fetch(origin+'/home',{method:'POST',body:JSON.stringify({day}),headers:{'Content-Type':'application/json',...headers}})
    const headers={origin,authorization:'Bearer '+hash.slice(1)}
    assert.equal((await post({origin})).status,403)
    assert.equal((await post({...headers,origin:'http://example.invalid'})).status,403)
    assert.deepEqual((await (await post(headers)).json()).tasks,[])
  }finally{await http.close()}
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
  const ask=()=>call('ask',{topic,version:1,text:'我先看看这一步'})
  const a=await ask()
  assert.match(a.approval.message,/模拟待办/)
  assert.match(JSON.stringify(injected),/说明方向/)
  assert.ok((await ask()).error)
  assert.equal((await call('answer',{id:a.approval.id,yes:false})).text,'decline')
  const b=await ask()
  assert.ok((await call('answer',{id:a.approval.id,yes:true})).error)
  assert.equal((await call('answer',{id:b.approval.id,yes:true})).text,'accept')
  assert.equal(calls,2)
})
