import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {desk} from '../src/desk/service.mjs'
import {openStore} from '../src/store.mjs'
import {workspace} from '../src/paths.mjs'
import {semanticBudget} from '../src/semantic-budget.mjs'

const text='说回那个把交叉口当作起点、往外走才算正数的事，我哪里没想明白？'
const one='支路电流的参考方向，统一取流出节点为正'
function setup(t,options={}){
  const root=mkdtempSync(join(tmpdir(),'tk-recall-test-'))
  const db=openStore(root,workspace)
  function add(user){
    const sourceId=crypto.randomUUID()
    db.archive({sourceId,conversationId:'local',policy:'record',user,assistant:'模拟回答'})
    return db.objects.locate('turn',sourceId).uid
  }
  const target=add(one)
  for(const item of ['公交线路','还书时间','练习安排','散步路线','准备买台灯'])add(item)
  const budget=semanticBudget()
  const packets=[],injected=[]
  let respond=packet=>({decision:'match',index:packet.candidates.findIndex(c=>c.question===one),
    second:-1,clue:'交叉口',evidence:'参考方向；流出节点为正'})
  const classifier=async packet=>{packets.push(packet);return respond(packet)}
  async function transport(dir,receive){
    const threadId='test-thread'
    return {close:async()=>{},async request(method,args){
      if(method==='account/read')return {account:{type:'chatgpt'}}
      if(method==='thread/start')return {thread:{id:threadId}}
      if(method==='thread/inject_items'){injected.push(...args.items);return {}}
      assert.equal(method,'turn/start')
      const turnId=crypto.randomUUID()
      const send=(method,data)=>receive({method,params:{threadId,turnId,...data}})
      send('turn/started',{turn:{id:turnId}})
      send('item/completed',{item:{type:'userMessage',id:'in',content:args.input}})
      send('item/completed',{item:{type:'agentMessage',id:'out',text:'收到',phase:'final_answer'}})
      send('turn/completed',{turn:{id:turnId,status:'completed'}})
      return {turn:{id:turnId}}
    }}
  }
  const app=desk(root,{transport,classifier,budget,...options})
  t.after(async()=>{await app.close();db.close();rmSync(root,{recursive:true,force:true,maxRetries:4})})
  return {db,add,target,packets,injected,budget,call:app.handle,set:fn=>{respond=fn}}
}
test('paraphrase across five interruptions resolves only after submit, without leaking internal identifiers',async t=>{
  const {db,add,call,packets,target,injected}=setup(t)
  const secret=add('不能用于分类的旧事')
  db.access.classify({uid:secret,level:'private',expectedEpoch:db.access.epoch()})
  const blocked=add('禁止外发的旧事')
  db.access.configure({target:{uid:blocked},expectedVersion:0,allow:{store:true,assist:true,send:false}})
  await call('recallMode',{mode:'smart'})
  assert.ok((await call('suggest',{text})).pending)
  assert.equal(packets.length,0)
  const r=await call('ask',{text,previewed:''})
  assert.equal(r.used.reason,'语义接续')
  assert.equal(r.used.label,one)
  assert.equal(packets.length,1)
  assert.equal(packets[0].candidates.length,6)
  const packet=JSON.stringify(packets)
  assert.ok(!packet.includes(target))
  assert.doesNotMatch(packet,/不能用于|禁止外发|base64|sourceId|digest/)
  assert.match(JSON.stringify(injected),/流出节点/)
  assert.doesNotMatch(JSON.stringify(injected),/台灯|还书时间/)
})
test('exact matches, off, existing automatic mode, new topics, manual context and privacy avoid the extra call',async t=>{
  const {call,packets,target}=setup(t,{demo:true})
  for(const mode of ['off','ask','auto']) {
    await call('recallMode',{mode})
    await call('ask',{text})
  }
  await call('recallMode',{mode:'smart'})
  const clear=await call('ask',{text:'继续上次的支路电流'})
  assert.match(clear.error,/已找到/)
  for(const q of [{text,skipRecall:true},{text,previous:target},{text:'换个话题，'+text},{text:'我今天想看电影'},
    {text:'/once '+text},{text:'帮我记下之前的事'},{text:'回到我的体检报告'},{text:'/pause'},{text}])
    await call('ask',q)
  assert.equal(packets.length,0)
})
test('ambiguous results are not auto-sent and a selected candidate is checked again without classifying twice',async t=>{
  const {call,set,packets}=setup(t)
  await call('recallMode',{mode:'smart'})
  set(()=>({decision:'ambiguous',index:0,second:1,clue:'',evidence:''}))
  const q={text:'说回那件我还没想好的事情'}
  const r=await call('ask',q)
  assert.equal(r.recall.choices.length,2)
  const choice=r.recall.choices[1]
  const reply=await call('ask',{...q,pick:choice.id})
  assert.equal(reply.used.label,choice.label)
  assert.equal(packets.length,1)
})
test('fabricated or partially correct evidence and exhausted budget never inject a guess',async t=>{
  const {call,set,packets,injected,budget}=setup(t)
  await call('recallMode',{mode:'smart'})
  for(const evidence of ['参考方向；没有这段','虚构片段']){
    set(p=>({decision:'match',index:p.candidates.findIndex(c=>c.question===one),second:-1,clue:'交叉口',evidence}))
    assert.ok(!(await call('ask',{text})).used)
  }
  budget.update({limitId:'codex',primary:{usedPercent:99}})
  assert.ok(!(await call('ask',{text})).used)
  assert.equal(packets.length,2)
  assert.doesNotMatch(JSON.stringify(injected),/流出节点/)
})
test('mode change during classification aborts dispatch and two simultaneous asks cannot both run',async t=>{
  const {call,set,injected}=setup(t)
  await call('recallMode',{mode:'smart'})
  let finish
  set(()=>new Promise(resolve=>{finish=resolve}))
  const pending=call('ask',{text})
  assert.match((await call('ask',{text})).error,/处理当前/)
  await call('recallMode',{mode:'off'})
  finish({decision:'none',index:-1,second:-1,clue:'',evidence:''})
  assert.match((await pending).error,/权限变化/)
  assert.equal(injected.length,0)
})
test('a failed classifier leaves a weak local match for confirmation and never retries on its own',async t=>{
  const {call,set,packets,injected}=setup(t)
  await call('recallMode',{mode:'smart'})
  set(()=>{throw Error('unavailable')})
  const r=await call('ask',{text:'说回那个支路的比喻'})
  assert.equal(r.recall.auto,false)
  assert.equal(packets.length,1)
  assert.equal(injected.length,0)
})
