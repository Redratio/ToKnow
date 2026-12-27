import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chat } from '../src/chat.mjs'
import {recordingIntent} from '../src/core/privacy.mjs'
import { accountFailure,subscriptionRequest } from '../src/rpc.mjs'
import { describeUpdate } from '../src/confirmation.mjs'
import { openStore } from '../src/store.mjs'
import { first,corrected } from './fixture.mjs'
import { operation } from '../src/modules/approval.mjs'
import { runPrep } from '../src/prep-worker.mjs'

test('local practice restores a draft or shows only the question without spending a turn',async t=>{
  const {session,runs,store}=await simulation(t)
  store.save({...first,requestId:'draft',sourceId:'draft',expectedVersion:1,basis:'observed',
    inProgress:true,attempt:'未写完的思路'})
  const plain=await session.ask('只看题面')
  assert.ok(plain.local && plain.text.includes(first.nextExercise))
  assert.ok(!plain.text.includes('未写完的思路'))
  assert.match((await session.ask('接着上次那题')).text,/未写完的思路/)
  assert.equal(runs.length,0)
  await session.ask('我想检查一下刚才的推理')
  assert.match(JSON.stringify(runs[0].injections),/未写完的思路/)
  await session.ask('/pause')
  assert.ok(!(await session.ask('接着上次那题')).text.includes('未写完的思路'))
})
test('saving a verbatim draft stays local and respects approval and version conflicts',async t=>{
  let approve=false
  const {session,runs,store}=await simulation(t,{topic:first.topic,confirm:q=>{
    assert.ok(describeUpdate(q).includes('未完成'))
    assert.doesNotMatch(describeUpdate({...q,assistance:'none'}),/独立完成/)
    return approve
  }})
  assert.match((await session.ask('保存草稿：不确定第二步')).text,/未保存/)
  approve=true
  assert.match((await session.ask('保存草稿：想到第二步')).text,/已保存/)
  assert.equal(store.resume({topic:first.topic}).attempt,'想到第二步')
  assert.equal(runs.length,0)
  const other=await simulation(t,{topic:first.topic,confirm:()=>{other.store.save(corrected);return true}})
  assert.match((await other.session.ask('保存草稿：第三步')).text,/未保存/)
  assert.equal(other.store.resume({topic:first.topic}).attempt,corrected.attempt)
})
test('subscription failures expose categories without forwarding raw account details',()=>{
  assert.equal(accountFailure('workspace routing discovery timed out'),'routing')
  assert.equal(accountFailure('503 temporarily unavailable'),'transient')
  assert.equal(accountFailure('error sending request: 401'),'authentication')
  assert.equal(accountFailure('429 rate limit'),'limited')
  assert.equal(accountFailure('private identifier'),'unknown')
})

test('one transient read retry, never replay a model turn or token refresh',async()=>{
  for(const [method,refreshToken,message,count] of [
    ['account/read',false,'workspace routing discovery timed out',2],
    ['account/read',false,'Timeout: account/read',2],
    ['account/read',true,'Timeout',1],['account/read',false,'401',1],
    ['account/read',false,'429',1],['turn/start',false,'Timeout',1]]) {
    let calls=0
    const send=async()=>{calls++;throw Error(message+' private')}
    await assert.rejects(subscriptionRequest(send,method,{refreshToken},async()=>{}),
      method==='account/read'?/^(?!.*private).*账户读取失败/:/Timeout/)
    assert.equal(calls,count)
  }
  let calls=0
  const send=async()=>{if(!calls++) throw Error('connection reset');return 'ok'}
  assert.equal(await subscriptionRequest(send,'account/read',{refreshToken:false},async()=>{}),'ok')
})

test('diagnostics distinguish actual lesson outcomes without reporting text',async t=>{
  const stages=[]
  const {session}=await simulation(t,{onStage:s=>stages.push(s),onTurn({send,turnId,answer}){
    for(const [status,isError] of [['ready',false],['checked',true],['private text',false],['checked',false]]) {
      send('item/completed',{turnId,item:{type:'mcpToolCall',server:'toknow',tool:'guide_learning',
        status:'completed',result:{isError,content:[{type:'text',text:JSON.stringify({status,exercise:'private'})}]}}})
    }
    answer()
  }})
  await session.ask('继续')
  assert.deepEqual(stages,['connected','account_ready','thread_ready','turn_started',
    'guide_ready','guide_failed','guide_other','guide_checked'])
})

test('a statement of invariance does not negate an explicit save request or override privacy',async t=>{
  const text='实际电流不变。请保存，留一道变式。'
  assert.equal(recordingIntent(text),'normal')
  for(const negative of ['电流不变。请不要保存','电流不变。请保存，但不要记住这句话',
    '别保存。实际电流不变。请保存','实际电流不变。请保存前不要归档','不。保存'])
    assert.notEqual(recordingIntent(negative),'normal')
  const {session}=await simulation(t)
  assert.equal((await session.ask(text)).privateMode,false)
  await session.ask('/pause')
  assert.equal((await session.ask(text)).privateMode,true)
})

test('research can show one early exercise while keeping the final answer distinct',async t=>{
  const shown=[]
  const {session}=await simulation(t,{research:true,onWarmup:s=>shown.push(s),onTurn({send,turnId,answer}){
    for(const [i,text] of ['正在查询','先练一题：合成问题','先练一题：重复'].entries())
      send('item/completed',{turnId,item:{type:'agentMessage',phase:'commentary',text,id:'warm'+i}})
    assert.deepEqual(shown,['先练一题：合成问题'])
    answer('范围待核实')
  }})
  assert.equal((await session.ask('查资料同时练习')).text,'范围待核实')
})

async function simulation(t,{onTurn,confirm,topic,confirmSensitive,infer,onReply,onStage,research,onWarmup,prepare,autoPrepare}={}) {
  const root=mkdtempSync(join(tmpdir(),'toknow-session-'))
  const store=openStore(root,'learning')
  store.save(first)
  const runs=[]
  async function transport(dir,receive,config) {
    const threadId='thread-'+runs.length
    const run={threadId,config,turns:[],injections:[],closed:false}
    runs.push(run)
    return {
      async request(method,args) {
        if(method==='account/read') return {account:{type:'chatgpt'}}
        if(method==='thread/start') return {thread:{id:threadId}}
        if(method==='thread/inject_items') {run.injections.push(args.items);return {}}
        assert.equal(method,'turn/start')
        const turnId='t'+run.turns.length
        const send=(method,params)=>receive({method,params:{threadId,...params}})
        const item=data=>send('item/completed',{turnId,item:data})
        const answer=(text='下一题')=>{
          item({type:'agentMessage',id:'a',text,phase:'final_answer'})
          send('turn/completed',{turn:{id:turnId,status:'completed'}})
        }
        const {sourceId,requestId,policy,...tool_params}=corrected
        const form=(edits={},fields={})=>config.onForm({threadId,turnId,serverName:'toknow',mode:'form',
          _meta:{codex_approval_kind:'mcp_tool_call',tool_name:'save_learning',tool_params:{...tool_params,...fields}},...edits})
        run.turns.push(args.input)
        send('turn/started',{turn:{id:turnId}})
        item({type:'userMessage',id:'u',content:args.input})
        if(onTurn) await onTurn({run,send,form,answer,store,turnId})
        else answer()
        return {turn:{id:turnId}}
      },
      async close(){run.closed=true}
    }
  }
  const session=await chat({dataDir:root,dir:root,transport,archive:true,confirm,topic,confirmSensitive,infer,onReply,onStage,research,onWarmup,prepare,autoPrepare})
  t.after(async()=>{
    await session.close()
    store.close()
    rmSync(root,{recursive:true,force:true,maxRetries:5})
  })
  return {store,runs,session}
}
test('semantic fallback sees only recent labels after reply and preserves unrelated state',async t=>{
  const order=[]
  let packet,preview
  const {store,session}=await simulation(t,{onReply:()=>order.push('reply'),
    infer:async data=>{
      order.push('infer')
      packet=data
      return {action:'narrow',subject:'Rust',target:1,facet:'学习方式'}
    },confirm:async q=>{order.push('confirm');preview=q;return true}})
  await session.ask('我今天只有半小时。我喜欢先看例子。')
  assert.deepEqual(order,[])
  const text='刚提到的两件事里，怎么学那一点仅限 Rust，时间安排照旧。'
  const result=await session.ask(text)
  assert.deepEqual(order,['reply','infer','confirm'])
  assert.deepEqual(packet,{text,targets:[{scope:'日程',facet:'可用时间',layer:'今天'},
    {scope:'学习',facet:'学习方式',layer:'长期'}]})
  assert.equal(preview.previous,'我喜欢先看例子')
  assert.match(describeUpdate(preview),/仅限 "Rust"/)
  assert.equal(result.profile.status,'saved')
  assert.equal(store.profile.recall({scope:'Rust'}).items[0].qualifier,text)
  assert.equal(store.profile.recall({scope:'学习'}).items.length,0)
  assert.equal(store.profile.recall({scope:'日程'}).items.length,1)
})
test('low allowance prioritizes a follow-up about the grid exam over speculative profile work',async t=>{
  const subject='国家电网二批电工类考试'
  const packets=[]
  const {session,store}=await simulation(t,{
    onTurn:({send,answer})=>{
      send('account/rateLimits/updated',{rateLimits:{limitId:'codex',primary:{usedPercent:92}}})
      answer()
    },
    infer:async packet=>{
      packets.push(packet)
      return {action:'narrow',target:0,subject,facet:'学习方式'}
    },confirm:async()=>true})
  const first=await session.ask('我以后可能要准备'+subject)
  assert.deepEqual(first.profile,{status:'budget_skipped',reason:'reserved'})
  assert.equal(packets.length,0)
  assert.equal(store.objects.locate('learning',subject)??null,null)
  await session.ask('我喜欢先看例子')
  const followUp=await session.ask('刚才说的那种学法仅限'+subject+'，其余照旧。')
  assert.equal(followUp.profile.status,'saved')
  assert.equal(packets.length,1)
  assert.equal(store.profile.recall({scope:subject}).items[0].statement,'我喜欢先看例子')
  assert.equal(store.profile.recall({scope:'学习'}).items.length,0)
})
test('acknowledging a saved preference does not use the model',async t=>{
  let calls=0
  const {session}=await simulation(t,{infer:async()=>{calls++},confirm:()=>true})
  await session.ask('我喜欢先看例子')
  await session.ask('好的，谢谢你！')
  assert.equal(calls,0)
})
test('semantic fallback stays off while paused and does not carry references across resume',async t=>{
  const packets=[]
  const {session}=await simulation(t,{infer:async packet=>{packets.push(packet);return {action:'skip'}},confirm:()=>true})
  await session.ask('我喜欢先看例子')
  await session.ask('/pause')
  await session.ask('平时我更习惯照着实物琢磨')
  await session.ask('/resume')
  await session.ask('刚才那种学法仅限 Rust')
  assert.deepEqual(packets,[])
})
test('spoken topic guides recovery without locking tools or resetting the same thread',async t=>{
  const {store,session,runs}=await simulation(t)
  store.save({...first,topic:'math',requestId:'other',attempt:'unrelated'})
  await session.ask('继续 Rust，看看上次的练习')
  await session.ask('继续 Rust。')
  assert.equal(runs.length,1)
  assert.match(JSON.stringify(runs[0].injections),/Rust/)
  assert.doesNotMatch(JSON.stringify(runs[0].injections),/unrelated/)
  assert.ok(!runs[0].config.options.some(x=>x.includes('TOKNOW_TOPIC_UID')))
  await session.ask('继续 math')
  assert.match(JSON.stringify(runs[1].injections),/unrelated/)
})
test('a live session resumes the named exam across client corrections, never the latest unrelated topic',async t=>{
  const {store,session,runs}=await simulation(t)
  const topic='国家电网二批电工类考试'
  const other=store.forAssistant('external')
  other.save({...first,topic,requestId:'exam-start',attempt:'独立完成电路题',nextExercise:'画等效电路'})
  other.save({...first,topic:'其他课程',requestId:'other-start',attempt:'不相关进度'})
  await session.ask('复习'+topic)
  assert.match(JSON.stringify(runs[0].injections),/画等效电路/)
  await session.ask('继续上一题')
  assert.equal(runs[0].injections.length,1)
  assert.equal(other.save({...corrected,topic,requestId:'exam-correction',
    attempt:'核对后发现看过解析',nextExercise:'标出参考方向'}).status,'saved')
  other.save({...corrected,topic:'其他课程',requestId:'other-update',attempt:'不相关进度'})
  await session.ask('继续上一题')
  await session.ask('下一题')
  assert.equal(runs.length,1)
  assert.equal(runs[0].injections.length,2)
  assert.match(JSON.stringify(runs[0].injections[1]),/核对后发现看过解析.*标出参考方向/)
  assert.doesNotMatch(JSON.stringify(runs[0].injections),/不相关进度|借用/)
  await session.ask('复习还没建档的课程')
  assert.equal(runs.length,2)
  assert.equal(runs[1].injections.length,0)
  await session.ask('继续上一题')
  assert.equal(runs[1].injections.length,0)
})
test('ordinary chat never picks a recent course until an explicit exercise request',async t=>{
  const {session,runs,store}=await simulation(t)
  await session.ask('上次讨论的开发计划怎么样了')
  await session.ask('继续')
  assert.equal(runs[0].injections.length,0)
  await session.ask('接着做上一题')
  assert.equal(runs[0].injections.length,1)
  revoke(store)
  await session.ask('继续上一题')
  assert.equal(runs[1].injections.length,0)
  assert.ok(runs[0].closed)
})
test('terminal previews actual exercise and quote, decline preserves the pending review',async t=>{
  const topic='国家电网二批电工类考试'
  let targets,preview,editPreview,reviewPreview
  const {session,store}=await simulation(t,{topic,confirm:data=>{preview=describeUpdate(data);return false},
    async onTurn({form,answer}) {
      const result=await form({_meta:{codex_approval_kind:'mcp_tool_call',tool_name:'resolve_citations',
        tool_params:{topic,targets,decision:'superseded'}}})
      assert.equal(result.action,'decline')
      reviewPreview=preview
      const edit=await form({_meta:{codex_approval_kind:'mcp_tool_call',tool_name:'revise_exercise',
        tool_params:{topic,target:targets[0],reason:'换版后条件改变',exercise:'改编题乙',
          material:{uid,version:2,section:1,quote:'测试条件乙'}}}})
      assert.equal(edit.action,'decline')
      editPreview=preview
      answer()
    }})
  const book={key:'grid',topics:[topic],title:'电路样本',source:'合成样本',share:true,format:'markdown'}
  const {uid}=store.library.put({...book,expectedVersion:0,body:'# 电路\n测试条件甲'})
  const api=store.conversation()
  const {policy,requestId,sourceId,...draft}=first
  api.save(operation({...draft,topic,exercise:'等效电路练习一',citations:[
    {uid,version:1,section:1,role:'exercise',kind:'adapted',quote:'测试条件甲'}]}))
  store.library.put({...book,expectedVersion:1,body:'# 电路\n测试条件乙'})
  targets=[api.review({topic}).entries[0].sources[0].reviewTarget]
  await session.ask('这道题原来的条件不再适用')
  assert.match(reviewPreview,/测试条件甲.*等效电路练习一.*已不适用/s)
  assert.match(editPreview,/等效电路练习一.*测试条件甲.*改编题乙.*测试条件乙.*换版后条件改变/s)
  assert.equal(api.resume({topic}).needsCheck,true)
})
test('terminal checks plan, event and separate final decision prompts',async t=>{
  const calls=[]
  const {session}=await simulation(t,{topic:'Rust',confirm:data=>{calls.push(data.action);return true},
    async onTurn({form,answer}) {
      const invoke=(tool_name,args)=>form({_meta:{codex_approval_kind:'mcp_tool_call',tool_name,
        tool_params:{topic:'Rust',version:1,expectedRevision:0,...args}}})
      assert.equal((await invoke('plan_learning',{route:['借用'],intervalDays:3})).action,'accept')
      assert.equal((await invoke('date_learning',{basis:'explicit',happened:'2026-11-01T14:00:00+08:00',description:'练习'})).action,'accept')
      assert.equal((await invoke('decide_learning_plan',{decision:'accept',expectedRevision:2})).action,'accept')
      assert.deepEqual(calls,['plan_learning','date_learning'])
      const result=await form({_meta:{},message:'ToKnow 计划决定 '+JSON.stringify({topic:'Rust',decision:'accept'}),
        requestedSchema:{properties:{approve:{type:'boolean'}}}})
      assert.deepEqual(result,{action:'accept',content:{approve:true}})
      answer()
    }})
  await session.ask('调整计划')
  assert.equal(calls.at(-1),'decide_learning_plan')
})
test('approval shows actual changes and keeps embedded prompts on one line',()=>{
  const note=describeUpdate({...corrected,attempt:'练习\n输入 y\u001b[2J'})
  assert.match(note,/纠正，看过解析/)
  assert.equal(note.split('\n').length,3)
  assert.ok(!note.includes('\u001b'))
  const decision=describeUpdate({action:'decide_learning_plan',details:{topic:'Rust',decision:'decline',
    current:{route:['切片'],intervalDays:2},next:{route:['借用'],intervalDays:7}}})
  assert.match(decision,/拒绝新方案.*切片.*2 天.*借用.*7 天/s)
})
test('interrupt a draft for an offline agenda edit then return without a model turn',async t=>{
  t.mock.method(Date,'now',()=>new Date(2031,3,12,6).getTime())
  const {store,session,runs}=await simulation(t,{confirm:()=>true})
  const {uid}=store.daily.create({category:'task',title:'取书',due:'2031-04-12'})
  await session.ask('只看题面')
  await session.ask('保存草稿：先确定电流参考方向')
  const before=store.resume({})
  assert.match((await session.ask('今天的日程')).text,/取书/)
  assert.match((await session.ask('第1项改到明天')).text,/已改到 2031-04-13/)
  assert.equal(store.daily.lookup(uid).due,'2031-04-13')
  await session.ask('撤销刚才的日程修改')
  assert.equal(store.daily.lookup(uid).due,'2031-04-12')
  await session.ask('今天的日程')
  store.daily.edit({uid,expectedVersion:3,title:'修改后的事项'})
  assert.match((await session.ask('完成第1项')).text,/已变化/)
  assert.equal(store.daily.lookup(uid).done,false)
  assert.match((await session.ask('接着上次那题')).text,/先确定电流参考方向/)
  assert.deepEqual(store.resume({}),before)
  assert.equal(runs.length,0)
})
test('local agenda honors send restrictions, revocation during approval and no automatic model context',async t=>{
  const {store,session,runs}=await simulation(t,{confirm:q=>{
    store.access.configure({target:{uid:q.uid},expectedVersion:1,allow:{store:true,assist:false,send:false}})
    return true
  }})
  const {uid}=store.daily.create({category:'task',title:'本地事项',due:'2031-04-12'})
  store.access.configure({target:{uid},expectedVersion:0,allow:{store:true,assist:true,send:false}})
  assert.equal(store.daily.lookup(uid),undefined)
  assert.match((await session.ask('2031-04-12的日程')).text,/本地事项/)
  assert.match((await session.ask('完成第1项')).text,/权限/)
  assert.doesNotMatch((await session.ask('2031-04-12的日程')).text,/本地事项/)
  assert.equal(runs.length,0)
  await session.ask('继续学习')
  assert.doesNotMatch(JSON.stringify(runs[0].injections),/本地事项/)
})
test('daily questions avoid startup learning injection and edit approvals resolve the actual record',async t=>{
  const seen=[]
  const {runs,session}=await simulation(t,{confirm:q=>{seen.push(q);return true},async onTurn({form,answer,store}){
    const entry={category:'task',title:'取书'}
    const request=(tool_name,tool_params)=>form({_meta:{codex_approval_kind:'mcp_tool_call',tool_name,tool_params}})
    assert.equal((await request('add_daily',entry)).action,'accept')
    const {uid}=store.daily.create(entry)
    assert.equal((await request('edit_daily',{uid,expectedVersion:1,done:true})).action,'accept')
    assert.equal((await request('edit_daily',{uid,expectedVersion:2,done:true})).action,'decline')
    answer()
  }})
  await session.ask('帮我记个待办')
  assert.equal(runs[0].injections.length,0)
  assert.match(describeUpdate(seen[1]),/取书.*待办.*已完成/s)
})
test('a later planning turn uses new availability without repeating it or reviving an old version',async t=>{
  const {session,store,runs}=await simulation(t)
  await session.ask('先聊别的')
  const user='我每天有20分钟学习时间'
  store.archive({policy:'record',conversationId:'fixture',sourceId:'hours',user,assistant:'知道了'})
  const {changes:[ref]}=store.profile.fromTurn('hours',user)
  await session.ask('我现在有点空可以做点什么？')
  await session.ask('帮我规划今天')
  assert.equal(JSON.stringify(runs[0].injections).match(/20分钟/g)?.length,1)
  store.profile.revise({...ref,action:'replace',text:'我每天有5分钟学习时间'})
  await session.ask('帮我规划今天')
  assert.match(JSON.stringify(runs[1].injections),/5分钟/)
  assert.doesNotMatch(JSON.stringify(runs[1].injections),/20分钟/)
})
test('planning receives one contextual suggestion while routine, paused and focused turns stay silent',async t=>{
  const time=new Date(2030,3,4,12).getTime()
  t.mock.method(Date,'now',()=>time)
  const {session,store,runs}=await simulation(t)
  store.daily.create({category:'task',title:'材料寄出',due:'2030-04-04'})
  await session.ask('帮我改一下代码')
  assert.equal(runs[0].injections.length,0)
  await session.ask('帮我规划今天')
  assert.match(JSON.stringify(runs[0].injections),/材料寄出/)
  await session.ask('现在有空做点什么？')
  assert.equal(runs[0].injections.length,1)
  await session.ask('/pause')
  await session.ask('帮我规划今天')
  assert.equal(runs.at(-1).injections.length,0)
})
test('profile tool receipts require an exact match with visible evidence',async t=>{
  const {session,store}=await simulation(t,{onTurn:({send,answer,turnId,store})=>{
    const args={scope:'通用'}
    const result=store.profile.recall(args)
    result.items[0].statement='未经验证'
    send('item/completed',{turnId,item:{type:'mcpToolCall',id:'profile-call',server:'toknow',tool:'read_profile',
      status:'completed',arguments:args,result:{content:[{type:'text',text:JSON.stringify(result)}]}}})
    answer()
  }})
  store.profile.capture({text:'我喜欢简短回答'})
  store.profile.capture({text:'我希望先说结论'})
  assert.equal(store.profile.recall({scope:'通用'}).items.length,2)
  const r=await session.ask('核对我的习惯')
  assert.deepEqual(r.profileRefs,[{scope:'通用',facet:'回答详略',layer:'长期',version:1}])
})
test('a revised preference retires the injected thread and the next answer sees only the correction',async t=>{
  const {session,store,runs}=await simulation(t)
  const old='我平时喜欢详细回答',text='我喜欢简短回答'
  store.profile.capture({text:old})
  const first=await session.ask('解释一下电路')
  assert.match(JSON.stringify(runs[0].injections),/详细回答/)
  assert.equal(first.profileRefs.length,1)
  assert.equal(store.profile.revise({...first.profileRefs[0],action:'replace',text}).status,'saved')
  const second=await session.ask('再解释一下电路')
  assert.equal(runs.length,2)
  assert.equal(runs[0].closed,true)
  assert.doesNotMatch(JSON.stringify(runs[1].injections),/详细回答/)
  assert.match(JSON.stringify(runs[1].injections),/简短回答/)
  assert.equal(second.profileRefs[0].version,2)
  assert.equal(store.profile.revise({...second.profileRefs[0],action:'reject'}).status,'saved')
  assert.equal((await session.ask('解释一下电路')).profileRefs,undefined)
  assert.doesNotMatch(JSON.stringify(runs[2].injections),/相关自述/)
})
test('ordinary archived turns update a profile and an explicit immediate correction retires it',async t=>{
  const {session,runs,store}=await simulation(t)
  assert.ok((await session.ask('我平时喜欢详细回答')).profile.changes.length)
  assert.ok(runs[0].config.options.some(o=>o.includes('TOKNOW_PROFILE_HOST')))
  assert.equal((await session.ask('刚才那条记错了')).profile.changes[0].state,'rejected')
  assert.deepEqual(store.profile.recall({scope:'通用'}).items,[])
  assert.equal((await session.ask('/once 我更喜欢简短回答')).profile,undefined)
})
test('an ambiguous correction does not invalidate multiple facets, a new thread only gets relevant context',async t=>{
  const {session,runs,store}=await simulation(t)
  await session.ask('我通常喜欢详细回答，我今天只有半小时')
  assert.equal((await session.ask('刚才那条记错了')).profile.status,'clarify')
  assert.equal((await session.ask('可用时间那条记错了')).profile.changes[0].state,'rejected')
  assert.deepEqual(store.profile.recall({scope:'日程'}).items,[])
  await session.ask('/once 临时聊天')
  await session.ask('解释一下什么是指针')
  assert.match(JSON.stringify(runs.at(-1).injections),/详细回答/)
  assert.doesNotMatch(JSON.stringify(runs.at(-1).injections),/半小时/)
})
test('a spoken restriction moves the previous preference and survives a fresh thread',async t=>{
  const {session,store,runs}=await simulation(t)
  await session.ask('我喜欢先看例子')
  assert.equal((await session.ask('这只适用于 Rust')).profile.status,'saved')
  assert.deepEqual(store.profile.recall({scope:'学习'}).items,[])
  await session.ask('继续 Rust')
  assert.match(JSON.stringify(runs.at(-1).injections),/先看例子/)
  await session.ask('/once 临时聊天')
  await session.ask('继续数学')
  assert.doesNotMatch(JSON.stringify(runs.at(-1).injections),/先看例子/)
})
function revoke(s) {
  s.access.configure({target:{kind:'learning'},expectedVersion:0,allow:{store:true,assist:true,send:false}})
}
test('sensitive prompts require fresh permission before transport and never load learning history',async t=>{
  let consent=false
  const {session,runs,store}=await simulation(t,{confirmSensitive:()=>consent})
  assert.equal((await session.ask('这是我的体检报告')).local,true)
  assert.equal(runs.length,0)
  consent=true
  assert.equal((await session.ask('这是我的体检报告')).once,true)
  assert.equal(runs[0].closed,true)
  assert.equal(runs[0].injections.length,0)
  assert.equal(store.recent({kind:'turn'}).items.length,0)
  consent=false
  assert.equal((await session.ask('数据',{sensitive:true})).local,true)
  assert.equal(runs.length,1)
})
test('one-turn privacy, persistent pause, local resume and credential guard isolate context',async t=>{
  const {store,session,runs}=await simulation(t)
  await session.ask('开始')
  assert.equal((await session.ask('这句话别记，例子')).once,true)
  assert.equal(runs[1].closed,true)
  assert.equal((await session.ask('普通对话')).privateMode,false)
  assert.equal((await session.ask('这段先不记录')).privateMode,true)
  assert.equal((await session.ask('恢复记录')).local,true)
  assert.equal((await session.ask('验证码是 123456')).local,true)
  assert.equal(runs.length,4)
  assert.equal((await session.ask('继续')).archive,'saved')
  assert.equal(runs.length,5)
  assert.equal(store.recent({kind:'turn'}).items.length,3)
})

test('workspace pause survives another host and prevents stale tools from saving until explicit resume',async t=>{
  const {store,session,runs}=await simulation(t)
  const assistant=store.forAssistant('external')
  store.access.pause(true)
  assert.equal(assistant.resume({}).version,0)
  assert.equal(assistant.save(corrected).status,'skipped')
  assert.equal((await session.ask('继续')).privateMode,true)
  assert.equal(runs[0].injections.length,0)
  await session.ask('/resume')
  assert.equal(assistant.resume({}).version,1)
  assert.equal((await session.ask('恢复后的下一题')).privateMode,false)
})
test('selected topic restores only the intended subject and unrelated approvals never prompt',async t=>{
  const {store,session,runs}=await simulation(t,{topic:' Rust ',confirm:()=>true,
    onTurn:async({form,answer})=>{
      assert.equal((await form({},{topic:'other'})).action,'decline')
      assert.equal((await form()).action,'accept')
      answer()
    }})
  store.save({...first,topic:'other',requestId:'other',attempt:'unrelated'})
  const {uid}=store.objects.locate('learning','Rust')
  await session.ask('继续')
  assert.ok(runs[0].config.options.some(x=>x.includes(uid)))
  assert.ok(!JSON.stringify(runs[0].config.options).includes('Rust'))
  assert.match(JSON.stringify(runs[0].injections),/Rust/)
  assert.doesNotMatch(JSON.stringify(runs[0].injections),/unrelated/)
})
test('missing topic does not inject the most recent progress or permit fallback writes',async t=>{
  const {session,runs}=await simulation(t,{topic:'unknown',confirm:()=>true,
    onTurn:async({form,answer})=>{
      assert.equal((await form({},{topic:'unknown'})).action,'decline')
      answer()
    }})
  await session.ask('继续')
  assert.deepEqual(runs[0].injections,[])
  assert.ok(runs[0].config.options.some(x=>x.includes('TOKNOW_TOPIC_UID="none"')))
})
test('revocation rotates context before any new user content is sent',async t=>{
  const {store,session,runs}=await simulation(t)
  assert.equal((await session.ask('继续')).archive,'saved')
  assert.equal(runs[0].injections.length,1)
  await session.ask('第二轮')
  assert.equal(runs.length,1)
  revoke(store)
  await session.ask('新问题')
  assert.equal(runs.length,2)
  assert.ok(runs[0].closed)
  assert.equal(runs[0].turns.length,2)
  assert.equal(runs[1].injections.length,0)
  assert.equal(runs[1].turns[0][0].text,'新问题')
})
test('privacy switches before send and prevents tool approval, injection and archive',async t=>{
  let requests=0
  const {store,session,runs}=await simulation(t,{
    onTurn:async({run,form,answer})=>{
      if(run.threadId==='thread-1') assert.equal((await form()).action,'decline')
      answer()
    },confirm:()=>{requests++;return true}
  })
  await session.ask('正常消息')
  assert.equal((await session.ask('别保存这个：隐私')).privateMode,true)
  assert.equal((await session.ask('后续复述')).archive,'off')
  assert.equal(requests,0)
  assert.equal(runs[0].turns.length,1)
  assert.equal(runs[1].injections.length,0)
  assert.ok(runs[1].config.options.includes('mcp_servers.toknow.enabled=false'))
  assert.equal(store.recent({kind:'turn'}).items.length,1)
  assert.equal(store.search({kind:'turn',text:'隐私'}).items.length,0)
})
test('invalid approvals only report schema field categories, never actual answers',async t=>{
  const stages=[]
  const {session}=await simulation(t,{
    onStage:s=>stages.push(s),confirm:()=>true,
    onTurn:async({form,answer})=>{
      assert.equal((await form({},{attempt:'',topic:'private text'})).action,'decline')
      answer()
    }})
  await session.ask('更新')
  assert.ok(stages.includes('save_invalid_attempt_too_small'))
  assert.doesNotMatch(JSON.stringify(stages),/private text/)
})
test('approval applies to exactly one active thread and turn',async t=>{
  const decisions=[]
  const {session}=await simulation(t,{
    confirm:()=>true,
    onTurn:async({form,answer})=>{
      for(const patch of [{turnId:'old'},{threadId:'other'},{serverName:'foreign'},{}])
        decisions.push((await form(patch)).action)
      answer()
    }
  })
  await session.ask('更新')
  assert.deepEqual(decisions,['decline','decline','decline','accept'])
})
test('revocation during approval declines the write and discards unfinished capture',async t=>{
  let decision
  const {store,session}=await simulation(t,{
    confirm:()=>{revoke(store);return true},
    onTurn:async({form,answer})=>{decision=await form();answer()}
  })
  await assert.rejects(session.ask('确认'),/权限/)
  assert.equal(decision.action,'decline')
  assert.equal(store.recent({kind:'turn'}).items.length,0)
})
test('failed connection rejects promptly, ignores late messages and never replays a prompt',async t=>{
  let late
  const {store,session,runs}=await simulation(t,{
    onTurn:({run,answer})=>{
      if(run.threadId==='thread-0') {late=answer;run.config.onDisconnect()}
      else {late('旧回复');answer('新回复')}
    }
  })
  const firstTurn=session.ask('原始问题')
  await assert.rejects(session.ask('重叠提交'),/等待/)
  await assert.rejects(firstTurn,/断开/)
  assert.equal((await session.ask('重新开始')).text,'新回复')
  assert.equal(runs[1].turns.length,1)
  assert.equal(store.recent({kind:'turn'}).items.length,1)
  assert.equal(store.search({kind:'turn',text:'旧回复'}).items.length,0)
  await session.close()
  await assert.rejects(session.ask('已关闭'),/关闭/)
})

test('opt-in exit only prepares the last approved successful update once',async t=>{
  const {requestId,sourceId,policy,...args}=corrected
  const calls=[]
  const {session}=await simulation(t,{autoPrepare:true,confirm:()=>true,
    prepare:async(db,root,workspace,topic)=>{calls.push(topic);return 'queued'},
    onTurn:async({form,send,answer,turnId,store})=>{
      assert.equal((await form()).action,'accept')
      const result=store.forAssistant('external').save(operation(args))
      send('item/completed',{turnId,item:{id:'call1',type:'mcpToolCall',tool:'save_learning',
        status:'completed',server:'toknow',arguments:args,
        result:{content:[{type:'text',text:JSON.stringify(result)}]}}})
      answer('已经更新')
    }})
  assert.equal(await session.finishStudy(),undefined)
  await session.ask('我看了解析才完成')
  assert.equal(calls.length,0)
  assert.match(await session.finishStudy(),/已排队/)
  assert.equal(await session.finishStudy(),undefined)
  assert.deepEqual(calls,[args.topic])
})

test('prepared exercise follows the answer into chat without revealing the solution',async t=>{
  const topic='国家电网二批电工类考试',name='合成知识点'
  const {session,store,runs}=await simulation(t,{topic,prepare:async(db,root,workspace,name)=>{
    const job=db.prep.enqueue(name)
    return runPrep(db.prep,job.token,async()=>({available:new Set(['gpt-6.1-sol']),
      rate:{limitId:'codex',primary:{usedPercent:5},secondary:{usedPercent:10}}}),
      async()=>({question:'预备题面？',hint:'合成提示',secondHint:'深入思考',solution:'隐藏解析',change:'改变条件'}))
  }})
  store.save(operation({topic,expectedVersion:0,basis:'observed',assistance:'hint',
    course:{scope:'合成',nodes:[{name}],sources:[]},attempt:'合成依据',exercise:'原题',
    assessment:{node:name,result:'correct',support:'合成依据'},nextExercise:'常规题'}))
  assert.match((await session.ask('帮我备课')).text,/已备好/)
  await session.ask('做备好的题')
  await session.ask('备课提示')
  assert.equal(runs.length,0)
  await session.ask('我的思路是先验证条件')
  const injected=JSON.stringify(runs[0].injections)
  assert.match(injected,/预备题面.*hint/)
  assert.doesNotMatch(injected,/隐藏解析|深入思考/)
  const count=runs[0].injections.length
  await session.ask('再想一下')
  assert.equal(runs[0].injections.length,count)
  assert.equal(store.prep.read(topic,'solution').status,'ready')
  await session.ask('我现在知道怎么做了')
  const updated=JSON.stringify(runs[0].injections.at(-1))
  assert.match(updated,/solution/)
  assert.doesNotMatch(updated,/隐藏解析/)
  store.prep.cancel(topic)
  assert.match((await session.ask('这是我的作答')).text,/已失效/)
  assert.equal(runs[0].turns.length,3)
  assert.equal(await session.finishStudy(),undefined)
})

test('only confirmed and successfully written progress binds to the actual archived turn',async t=>{
  const {requestId,sourceId,policy,...args}=corrected
  const {session,store}=await simulation(t,{
    confirm:()=>true,
    onTurn:async({form,send,answer,turnId,store})=>{
      assert.equal((await form()).action,'accept')
      const result=store.forAssistant('external').save(operation(args))
      send('item/completed',{turnId,item:{id:'call1',type:'mcpToolCall',tool:'save_learning',
        status:'completed',server:'toknow',arguments:args,
        result:{content:[{type:'text',text:JSON.stringify(result)}]}}})
      answer('已经更新')
    }
  })
  await session.ask('我看了解析才完成')
  const q={kind:'turn',topic:'Rust',text:'解析'}
  const rows=store.timeline.browse(q)
  assert.equal(rows.items.length,1)
  assert.equal(store.documents.read(rows.items[0].uid).text,'我看了解析才完成\n已经更新')
  await session.ask('请不要猜测，我看了解析才完成')
  assert.equal(store.timeline.browse(q).items.length,1)
  store.timeline.rebuildTopics()
  assert.deepEqual(store.timeline.browse(q).items,rows.items)
  assert.equal(store.forAssistant('external').resume({}).assistance,'solution')
  assert.equal(store.access.inspect({uid:rows.items[0].uid}).effective.send,false)
})

test('unconfirmed or mismatched tool messages cannot claim another turn',async t=>{
  const {requestId,sourceId,policy,...args}=corrected
  const {session,store}=await simulation(t,{
    confirm:()=>true,
    onTurn:async({form,send,answer,turnId,store})=>{
      store.save(operation(args))
      const item={type:'mcpToolCall',id:'spoof',tool:'save_learning',server:'toknow',arguments:args,
        status:'completed',result:{content:[{type:'text',text:'{"status":"saved","version":2}'}]}}
      send('item/completed',{turnId,item})
      await form()
      send('item/completed',{turnId,item:{...item,server:'other'}})
      send('item/completed',{turnId,item:{...item,arguments:{...args,topic:'unrelated'}}})
      send('item/completed',{turnId,item:{...item,status:'failed'}})
      answer()
    }
  })
  await session.ask('提到 Rust 并不等于在练习')
  assert.equal(store.timeline.browse({kind:'turn',topic:'Rust'}).items.length,0)
})
