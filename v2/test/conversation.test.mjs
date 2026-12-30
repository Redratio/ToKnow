import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { openStore } from '../src/store.mjs'
import { first,corrected } from './fixture.mjs'
import { dialogue } from '../src/dialogue.mjs'

const initial={topic:'Rust',version:1,expectedRevision:0,route:['字符串','所有权'],intervalDays:4}
function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'toknow-conversation-'))
  const owner=openStore(root,'learning')
  const clients=[]
  t.after(async()=>{
    for(const c of clients) await c.close()
    owner.close()
    rmSync(root,{recursive:true,force:true,maxRetries:5})
  })
  async function connect({topicUid,approval,mode='conversation',host,dailyOnly}={}) {
    const client=new Client({name:'local-test',version:'1'},approval?{capabilities:{elicitation:{form:{}}}}:{})
    clients.push(client)
    if(approval) client.setRequestHandler(ElicitRequestSchema,r=>approval(r.params))
    const env={TOKNOW_MODE:mode,TOKNOW_WORKSPACE:'learning',TOKNOW_DATA_DIR:root}
    if(topicUid) env.TOKNOW_TOPIC_UID=topicUid
    if(host) env.TOKNOW_PROFILE_HOST=host
    if(dailyOnly)env.TOKNOW_DAILY_ONLY='1'
    await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('src/server.mjs')],env}))
    return {client,call:async(name,args={})=>{
      const reply=await client.callTool({name,arguments:args})
      const result=JSON.parse(reply.content[0].text)
      if(name==='guide_learning') assert.equal(!!reply.isError,result.status==='skipped')
      return result
    }}
  }
  return {root,owner,connect}
}

test('a life-only thread cannot retrieve materials, assess a learner or solicit a review',async t=>{
  const {connect}=fixture(t)
  const {client}=await connect({mode:'assistant',host:'archive',dailyOnly:true})
  assert.deepEqual((await client.listTools()).tools.map(tool=>tool.name).sort(),
    ['add_daily','edit_daily','find_daily','quiet_suggestions','toknow_status'])
})
test('exam opening, grouped assessment and transfer recommendation work across tools',async t=>{
  const {connect}=fixture(t)
  const a=await connect({mode:'assistant'}),b=await connect({mode:'assistant',host:'archive'})
  const topic='国家电网二批电工类考试'
  const init=await a.call('guide_learning',{topic,exam:true})
  assert.equal(init.action,'prepare')
  const course={scope:topic,sources:[],nodes:[{name:'练习',requires:['基础']},{name:'基础'}]}
  const snapshot={topic,course,basis:'self_report',expectedVersion:0,attempt:'待诊断',assistance:'unknown',nextExercise:'题一'}
  assert.equal((await a.call('save_learning',snapshot)).status,'saved')
  assert.equal((await b.call('guide_learning',{topic})).next,'基础')
  const {course:omit,...progress}=snapshot
  assert.equal((await a.call('save_learning',{...progress,expectedVersion:1,basis:'observed',assistance:'none',
    exercise:'题一',attempt:'能说明理由，后续有提示',nextExercise:'题二',assessment:{node:'基础',result:'correct',probe:'explain',support:'能说明理由'},
    steps:[{node:'练习',result:'correct',assistance:'hint',support:'后续有提示'}]})).status,'saved')
  assert.equal((await b.call('review_learning',{topic})).entries[0].steps[0].assistance,'hint')
  const next=await b.call('guide_learning',{topic,energy:'low',today:true})
  assert.equal(next.action,'variation')
  assert.equal(next.minutes,8)
  assert.deepEqual(next.nodes[0].evidence,[2])
  assert.equal(next.nodes[1].state,'guided')
  const lesson={mode:'practice'}
  const {version,node,action}=await b.call('guide_learning',{topic,lesson})
  const candidate={version,node,action,question:'变式样本？',change:'改变前提'}
  assert.equal((await a.call('guide_learning',{topic,lesson:{...lesson,candidate}})).status,'checked')
  assert.equal((await a.call('guide_learning',{topic,lesson:{...lesson,candidate:{...candidate,question:'题一'}}})).status,'revise')
  assert.equal((await b.call('guide_learning',{topic,lesson:{...lesson,candidate:{...candidate,version:1}}})).status,'refresh')
  const before=await a.call('resume_learning',{topic})
  const draft={topic,basis:'observed',expectedVersion:before.version,assistance:'unknown',
    inProgress:true,attempt:'只画了图',nextExercise:before.nextExercise}
  assert.equal((await a.call('save_learning',draft)).status,'saved')
  const restored=await b.call('resume_learning',{topic})
  assert.equal(restored.inProgress,true)
  assert.equal(restored.attempt,draft.attempt)
  assert.deepEqual(restored.schedule,before.schedule)
})
test('hosted chat reads native excerpts but cannot bypass verified archive capture',async t=>{
  const {connect}=fixture(t)
  const a=await connect({mode:'assistant'})
  const b=await connect({mode:'assistant',host:'archive'})
  assert.equal((await b.client.listTools()).tools.some(x=>x.name==='capture_profile'),false)
  assert.equal((await b.client.listTools()).tools.some(x=>x.name==='resolve_profile'),false)
  assert.equal((await a.call('resolve_profile',{text:'大段文字我一般读不下去。',targets:[]})).status,'review_required')
  const q={scope:'通用',facet:'回答详略'}
  assert.equal((await a.call('capture_profile',{text:'我喜欢简短回答'})).status,'saved')
  const [current]=(await b.call('read_profile',q)).items
  assert.equal(current.source,'codex_excerpt')
  assert.equal((await a.call('capture_profile',{text:'刚才那条记错了',expectedVersion:current.version,
    reject:{...q,layer:current.layer}})).status,'saved')
  assert.deepEqual((await b.call('read_profile',q)).items,[])
  const review=await b.call('read_profile',{...q,history:true})
  assert.deepEqual(review.items.map(i=>i.usage),['rejected','rejected'])
  assert.ok(review.items.every(i=>!i.current && !('seq' in i)))
  const target={scope:'学习',facet:'学习方式',layer:'长期'}
  assert.equal((await a.call('capture_profile',{text:'我喜欢先看原理'})).status,'saved')
  assert.equal((await a.call('capture_profile',{text:'那只适用于 Rust',narrow:target,expectedVersion:1})).status,'saved')
  assert.deepEqual((await b.call('read_profile',{scope:'学习'})).items,[])
  const [limited]=(await b.call('read_profile',{scope:'Rust'})).items
  assert.equal(limited.qualifier,'那只适用于 Rust')
})

test('ordinary Codex confirms only a current suggestion, never exposing local drafts or unshared pages',async t=>{
  const {owner,connect}=fixture(t)
  const a=await connect({mode:'assistant'})
  const project=owner.projects.create({kind:'project',name:'模拟电路',purpose:'从 K47 开始'}).uid
  const topic='模拟实验'
  const {uid}=owner.library.put({key:'demo',source:'模拟',title:'模拟图表',format:'text',body:'模拟图表正文',topics:[topic]})
  const ref={project,uid,topic,version:1,expectedRevision:0}
  owner.projects.attach(ref)
  owner.projects.checkpoint({...ref,section:1,linkRevision:1,note:'本地备注'})
  assert.deepEqual((await a.call('suggest_action')).tasks,[])
  owner.projectMemory.saveDraft({project,value:'本机未发送',start:0,end:1,revision:0,epoch:owner.access.epoch()})
  const task=owner.daily.create({category:'task',title:'整理清单',detail:'本地详情'})
  owner.projects.link({project,uid:task.uid,version:1,enabled:true,expectedRevision:0})
  const offer=await a.call('suggest_action',{minutes:15})
  assert.equal(offer.tasks[0].title,'整理清单')
  const {ticket,issued,constraints}=offer
  const q={ticket,issued,constraints,project}
  const resumed=await a.call('resume_action',q)
  assert.equal(resumed.status,'ready')
  assert.equal(resumed.goal,'从 K47 开始')
  const clean=await a.call('suggest_action',{minutes:15,ignoreHistory:true})
  assert.equal(clean.constraints.fresh,true)
  const bare=await a.call('resume_action',{ticket:clean.ticket,issued:clean.issued,constraints:clean.constraints,project})
  assert.equal(bare.status,'ready')
  assert.equal(bare.goal,undefined)
  assert.equal(bare.passage,undefined)
  assert.doesNotMatch(JSON.stringify([offer,resumed]),/本机未发送|本地备注|模拟图表|本地详情/)
  assert.equal((await a.call('resume_action',{...q,issued:issued-1000000})).status,'changed')
  owner.daily.edit({uid:task.uid,expectedVersion:1,done:true})
  assert.equal((await a.call('resume_action',q)).status,'changed')
  const b=await connect({mode:'assistant',host:'archive'})
  assert.ok(!(await b.client.listTools()).tools.some(t=>['suggest_action','resume_action'].includes(t.name)))
})

test('two assistant clients share tasks without changing the learning context',async t=>{
  const {owner,connect}=fixture(t)
  owner.save(first)
  const a=await connect({mode:'assistant'})
  const b=await connect({mode:'assistant'})
  assert.equal((await a.call('quiet_suggestions',{minutes:45})).status,'saved')
  assert.deepEqual(await b.call('offer_next',{moment:'planning'}),{})
  const tools=(await a.client.listTools()).tools
  assert.ok(tools.find(t=>t.name==='add_daily').inputSchema.properties.remindAt)
  assert.ok(tools.find(t=>t.name==='edit_daily').inputSchema.properties.remindAt)
  const saved=await a.call('add_daily',{title:'交材料',category:'task',due:'2027-01-05'})
  assert.equal(saved.status,'saved')
  const {items}=await b.call('find_daily',{category:'task',text:'材料'})
  assert.equal(items[0].uid,saved.uid)
  assert.equal((await b.call('edit_daily',{uid:saved.uid,expectedVersion:1,done:true})).status,'saved')
  assert.deepEqual((await a.call('find_daily',{category:'task'})).items,[])
  assert.equal((await a.call('resume_learning')).version,1)
  const scoped=await connect({mode:'assistant',topicUid:owner.objects.locate('learning','Rust').uid})
  assert.deepEqual((await scoped.client.listTools()).tools.map(t=>t.name).sort(),
    ['date_learning','decide_learning_plan','find_material','guide_learning','plan_learning','read_figure','read_material','resolve_citations','resume_learning','review_learning','revise_exercise','save_learning'])
})

test('assistant can locate a shared exam passage and recheck its version but cannot read another topic',async t=>{
  const {owner,connect}=fixture(t)
  const topic='国家电网二批电工类考试'
  owner.save({...first,topic})
  const {uid}=owner.library.put({key:'exam',topics:[topic,'其他'],title:'定位样本',source:'合成样本',share:true,
    format:'markdown',body:'# 电路\n## 第一节\n回查标记'})
  const a=await connect({mode:'assistant',topicUid:owner.objects.locate('learning',topic).uid})
  const {items}=await a.call('find_material',{topic,text:'回查标记'})
  assert.equal(items[0].heading,'电路 / 第一节')
  const ref={uid,topic,section:items[0].section,version:items[0].version}
  assert.match((await a.call('read_material',ref)).quote,/回查标记/)
  const {policy,requestId,sourceId,...draft}=first
  const citation={uid,section:ref.section,version:1,role:'exercise',kind:'reference',quote:'回查标记'}
  const snapshot={...draft,topic,expectedVersion:1,exercise:'电路练习',attempt:'看过提示',nextExercise:'另一题',
    assistance:'hint',citations:[citation]}
  assert.equal((await a.call('save_learning',snapshot)).status,'saved')
  const peer=await connect({mode:'assistant',host:'archive'})
  assert.equal((await peer.call('resume_learning',{topic})).sources[0].original.version,1)
  owner.library.put({key:'exam',topics:[topic],title:'定位样本',source:'合成样本',share:true,
    format:'markdown',body:'# 电路\n## 第一节\n新版标记',expectedVersion:1})
  const changed=await peer.call('review_learning',{topic,needsCheck:true})
  assert.equal(changed.entries[0].sources[0].original.quote,'回查标记')
  assert.equal(changed.entries[0].sources[0].outcome,'changed')
  const targets=[changed.entries[0].sources[0].reviewTarget]
  assert.equal((await peer.call('resolve_citations',{topic,targets,decision:'valid'})).status,'saved')
  assert.equal((await a.call('resume_learning',{topic})).sources[0].review.decision,'valid')
  const updated=await a.call('review_learning',{topic})
  const target=updated.entries[0].sources[0].reviewTarget
  const replacement={topic,target,exercise:'新版电路练习',reason:'样本变化',
    material:{uid,version:2,section:ref.section,quote:'新版标记'}}
  const adapter=dialogue(owner,{restore:true}),injections=[]
  const inject=async (method,params)=>method==='thread/start'?{thread:{id:'edit'}}:injections.push(params.items[0].content[0].text)
  const thread=await adapter.start(inject,'.',{topic})
  assert.equal((await a.call('revise_exercise',replacement)).status,'saved')
  assert.equal((await peer.call('resume_learning',{topic})).sources[0].replacement.exercise,replacement.exercise)
  await adapter.refresh(inject,thread)
  await adapter.refresh(inject,thread)
  assert.equal(injections.length,2)
  assert.match(injections[1],/新版电路练习/)
  adapter.release(thread)
  assert.equal((await a.call('save_learning',{...snapshot,expectedVersion:2})).status,'verify_material')
  assert.equal((await a.call('read_material',{...ref,topic:'其他'})).status,'skipped')
  owner.access.pause(true)
  assert.equal((await a.call('read_material',ref)).status,'skipped')
})

test('a live ToKnow thread sees Codex route and date edits once, with a fixed exam topic',async t=>{
  const {root,owner,connect}=fixture(t)
  const {call}=await connect({mode:'assistant'})
  const topic='国家电网二批电工类考试'
  const {policy,requestId,sourceId,...draft}=first
  const one={...draft,topic,attempt:'独立列出方程',nextExercise:'核对支路参考方向'}
  assert.equal((await call('save_learning',one)).status,'saved')
  const adapter=dialogue(owner,{restore:true})
  const injections=[]
  async function request(method,params) {
    if(method==='thread/start') return {thread:{id:'exam'}}
    injections.push(params.items[0].content[0].text)
  }
  const id=await adapter.start(request,root,{topic})
  const entry={topic,version:1,expectedRevision:0}
  assert.equal((await call('plan_learning',{...entry,route:['基础电路','等效电路'],intervalDays:3})).revision,1)
  await adapter.refresh(request,id)
  assert.equal((await call('date_learning',{...entry,happened:'2026-12-20T19:30:00+08:00',
    basis:'explicit',description:'晚间练习'})).status,'saved')
  await adapter.refresh(request,id)
  await adapter.refresh(request,id)
  assert.equal(injections.length,3)
  assert.match(injections[1],/等效电路/)
  assert.doesNotMatch(injections[1],/晚间练习/)
  assert.match(injections[2],/晚间练习/)
  adapter.release(id)
  await adapter.refresh(request,id)
  assert.equal(injections.length,3)
})
test('conversation MCP hands dates and routes to fresh ToKnow and applies progress-based review',async t=>{
  const {root,owner,connect}=fixture(t)
  const {client,call}=await connect()
  assert.deepEqual((await client.listTools()).tools.map(x=>x.name).sort(),
    ['date_learning','decide_learning_plan','guide_learning','plan_learning','resolve_citations','resume_learning','review_learning','revise_exercise','save_learning'])
  const {policy,requestId,sourceId,...one}=first
  const {policy:p,requestId:r,sourceId:s,...two}=corrected
  assert.equal((await call('save_learning',one)).status,'saved')
  assert.equal((await call('plan_learning',initial)).revision,1)
  assert.equal((await call('plan_learning',initial)).status,'conflict')
  const date={topic:'Rust',version:1,expectedRevision:0,happened:'2026-05-01T00:00:00+08:00',
    ends:'2026-05-02T00:00:00+08:00',basis:'estimated',description:'五月一日'}
  assert.equal((await call('date_learning',{...date,ends:date.happened})).status,'invalid_request')
  assert.equal((await call('date_learning',date)).status,'saved')
  assert.equal((await call('date_learning',date)).status,'conflict')
  let text
  await dialogue(owner,{restore:true}).start(async(m,q)=>{
    if(m==='thread/start') return {thread:{id:'demo'}}
    text=q.items[0].content[0].text
  },root)
  assert.match(text,/所有权/)
  assert.match(text,/五月一日/)
  assert.equal((await call('save_learning',two)).status,'saved')
  const peer=await connect()
  const state=await peer.call('resume_learning')
  assert.equal(state.schedule.plan.intervalDays,2)
  const page=await peer.call('review_learning',{topic:'Rust'})
  assert.equal(page.entries[0].basis,'correction')
  assert.equal(page.entries[1].event.description,'五月一日')
  assert.equal(page.entries[1].historical,true)
  assert.doesNotMatch(JSON.stringify(page),/sourceId|requestId|update:/)
})

test('a tool argument cannot bypass a real confirmation, stale permissions invalidate it',async t=>{
  const {owner,connect}=fixture(t)
  owner.save(first)
  const scoped=owner.conversation()
  scoped.propose(initial)
  const plan=scoped.propose({...initial,expectedRevision:1,route:['异步编程']})
  const input={topic:'Rust',expectedRevision:plan.revision,version:1,decision:'accept'}
  const unsupported=await connect()
  assert.equal((await unsupported.call('decide_learning_plan',input)).status,'not_confirmed')
  const uid=owner.objects.locate('learning','Rust').uid
  let accept=false
  const {call}=await connect({approval:({message})=>{
    assert.match(message,/异步编程/)
    return {action:'accept',content:{approve:accept}}
  }})
  assert.equal((await call('decide_learning_plan',input)).status,'not_confirmed')
  assert.equal(owner.plans.read(uid).plan.intervalDays,4)
  accept=true
  assert.equal((await call('decide_learning_plan',input)).status,'saved')
  assert.deepEqual(owner.plans.read(uid).plan.route,['异步编程'])
  const again=scoped.propose({...initial,expectedRevision:3})
  const result=await scoped.decide({...input,expectedRevision:again.revision},async()=>{
    owner.access.pause(true)
    return true
  })
  assert.equal(result.status,'skipped')
})

test('topic binding, pause and historical source revocation cover all tools',async t=>{
  const {owner,connect}=fixture(t)
  const sourceId='codex:origin'
  owner.archive({sourceId,policy:'record',conversationId:'demo',user:'禁止泄漏的原文',assistant:'答'})
  owner.save({...first,sourceId,attempt:'不可见的旧进度'})
  owner.save(corrected)
  owner.save({...first,requestId:'other',topic:'math'})
  const topicUid=owner.objects.locate('learning','Rust').uid
  const {call}=await connect({topicUid})
  const review=await call('review_learning',{topic:'Rust'})
  assert.equal(review.entries.length,1)
  assert.doesNotMatch(JSON.stringify(review),/不可见|禁止泄漏/)
  assert.equal((await call('review_learning',{topic:'math'})).version,0)
  assert.equal((await call('plan_learning',{...initial,topic:'math'})).status,'skipped')
  assert.equal((await call('resume_learning')).topic,'Rust')
  owner.access.pause(true)
  assert.equal((await call('resume_learning')).version,0)
  assert.equal((await call('plan_learning',{...initial,version:2})).status,'skipped')
})
