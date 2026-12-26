import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStore} from '../src/store.mjs'
import {operation} from '../src/modules/approval.mjs'
import {prepLimit} from '../src/modules/prep.mjs'
import {runPrep} from '../src/prep-worker.mjs'
import {chat} from '../src/chat.mjs'

const topic='国家电网二批电工类考试',name='合成知识点'
const input={topic,expectedVersion:0,basis:'observed',assistance:'hint',
  course:{scope:'合成试学',nodes:[{name}],sources:[]},attempt:'合成依据',exercise:'原始题目',
  assessment:{node:name,result:'correct',support:'合成依据',assistedAt:'合成步骤'},nextExercise:'常规题'}
const output={question:'新的验证练习？',hint:'合成提示甲',secondHint:'合成提示乙',solution:'合成解析',change:'改变条件'}
const rate={limitId:'codex',primary:{usedPercent:5},secondary:{usedPercent:10}}
const account=async()=>({rate,available:new Set(['gpt-6.1-sol'])})
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'prep-test-'))
  const db=openStore(root,'learning')
  t.after(()=>{db.close();rmSync(root,{recursive:true,force:true,maxRetries:5})})
  assert.equal(db.save(operation(input)).status,'saved')
  const prep=db.prep
  const {status,token}=prep.enqueue(topic)
  assert.equal(status,'queued')
  return {root,db,prep,token}
}
test('reopen, reveal in stages, keep help even after cancelling, reject independent grading',async t=>{
  const {db,prep,token,root}=fixture(t)
  assert.deepEqual(prep.enqueue(topic),{status:'queued'})
  let request
  assert.equal(await runPrep(prep,token,account,async q=>{request=q;return output}),'ready')
  assert.equal(request.model,'gpt-6.1-sol')
  assert.doesNotMatch(JSON.stringify(request.packet),/合成依据|合成步骤|国家电网|原始题目|常规题/)
  assert.equal(request.packet.action,'fadeHints')
  assert.equal(prep.claim(token),undefined)
  const other=openStore(root,'learning')
  try {
    const q={topic,lesson:{mode:'prepared'}}
    assert.deepEqual(other.conversation().guide(q),{node:name,version:1,status:'ready',text:output.question,assistance:'none',targetProbe:'explain'})
    assert.equal(other.conversation({topicUid:crypto.randomUUID()}).guide(q).status,'skipped')
    assert.equal(other.prep.read(topic,'hint').text,output.hint)
    assert.equal(other.prep.read(topic,'secondHint').assistance,'hint')
    assert.equal(other.prep.read(topic,'solution').text,output.solution)
    assert.equal(other.prep.read(topic,'hint').assistance,'solution')
  } finally {other.close()}
  assert.equal(db.resume({topic}).version,1)
  prep.cancel(topic)
  const update={...input,course:undefined,exercise:output.question,expectedVersion:1}
  assert.equal(db.save(operation({...update,assistance:'none'})).status,'verify_course')
  assert.equal(db.save(operation({...update,assistance:'solution'})).status,'saved')
})
test('unknown quota, high usage and unavailable content model do not generate',async t=>{
  assert.equal(prepLimit({}),0)
  assert.equal(prepLimit(rate),2)
  assert.equal(prepLimit({...rate,primary:{usedPercent:75}}),1)
  const {prep,token}=fixture(t)
  let calls=0
  const generate=async()=>{calls++;return output}
  const limited={...rate,secondary:{usedPercent:90}}
  assert.equal(await runPrep(prep,token,async()=>({...await account(),rate:limited}),generate),'quota')
  prep.cancel(topic)
  assert.equal(await runPrep(prep,prep.enqueue(topic).token,async()=>({rate:limited}),generate),'quota')
  prep.cancel(topic)
  assert.equal(await runPrep(prep,prep.enqueue(topic).token,async()=>({}),generate),'quota')
  prep.cancel(topic)
  assert.equal(await runPrep(prep,prep.enqueue(topic).token,async()=>({rate,available:new Set(['gpt-6-luna'])}),generate),'failed')
  assert.equal(calls,0)
})
test('spend is single use and cancelling cannot reset rolling allowance',async t=>{
  const {prep,token}=fixture(t)
  prep.claim(token)
  assert.ok(prep.spend(token,rate))
  assert.ok(!prep.spend(token,rate))
  assert.equal(prep.finish(token,{...output,question:input.nextExercise}),'invalid')
  prep.cancel(topic)
  assert.equal(await runPrep(prep,prep.enqueue(topic).token,account,async()=>({...output,question:output.solution})),'invalid')
  prep.cancel(topic)
  assert.equal(await runPrep(prep,prep.enqueue(topic).token,account,async()=>output),'quota')
})
test('progress or pause invalidates work in flight, and drafts take priority',async t=>{
  const {db,prep,token}=fixture(t)
  assert.equal(await runPrep(prep,token,account,async()=>{db.access.pause(true);return output}),'stale')
  db.access.pause(false)
  assert.equal(await runPrep(prep,prep.enqueue(topic).token,account,async()=>{
    assert.equal(db.save(operation({topic,expectedVersion:1,attempt:'草稿',nextExercise:input.nextExercise,
      inProgress:true,basis:'observed',assistance:'unknown'})).status,'saved')
    return output
  }),'stale')
  assert.equal(prep.enqueue(topic).status,'skip')
  assert.equal(prep.read(topic).status,'empty')
})
test('revoking external access during quota check blocks generation',async t=>{
  const {db,prep,token}=fixture(t)
  let sent=false
  const result=await runPrep(prep,token,async()=>{
    const target={kind:'learning'}
    db.access.configure({target,expectedVersion:db.access.inspect(target).version,
      allow:{store:true,assist:true,send:false}})
    return account()
  },async()=>{sent=true;return output})
  assert.equal(result,'stale')
  assert.equal(sent,false)
  assert.equal(prep.enqueue(topic).status,'skip')
})
test('abandoned worker expires, old token and stale hint cannot affect replacement',async t=>{
  const {prep,token}=fixture(t)
  const now=Date.now()
  t.mock.method(Date,'now',()=>now+301000)
  const next=prep.enqueue(topic)
  assert.ok(next.token && next.token!==token)
  assert.equal(prep.claim(token),undefined)
  assert.equal(await runPrep(prep,next.token,account,async()=>output),'ready')
  assert.equal(prep.read(topic,'solution',{version:1,question:'不同题目'}).status,'empty')
  assert.equal(prep.read(topic).assistance,'none')
  Date.now.mock.mockImplementation(()=>now+26*3600000)
  assert.equal(prep.read(topic).status,'empty')
})
test('local practice and hints, approved draft preserves question and help, no model needed',async t=>{
  const {root,prep,token,db}=fixture(t)
  assert.equal(await runPrep(prep,token,account,async()=>output),'ready')
  const session=await chat({dataDir:root,transport:()=>assert.fail(),confirm:()=>true})
  try {
    const overview=await session.ask('我复习到哪了')
    assert.match(overview.text,/做备好的题/)
    assert.doesNotMatch(overview.text,/合成解析|合成提示甲/)
    assert.match((await session.ask('做备好的题')).text,/新的验证练习/)
    assert.match((await session.ask('备课提示')).text,/合成提示甲/)
    assert.match((await session.ask('保存草稿：先写一步')).text,/草稿已保存/)
    assert.match((await session.ask('接着上次那题')).text,/新的验证练习.*先写一步/s)
    assert.equal(db.resume({topic}).assistance,'hint')
    assert.equal(prep.read(topic).status,'empty')
    await session.ask('/pause')
    assert.doesNotMatch((await session.ask('做备好的题')).text,/新的验证练习/)
  } finally {await session.close()}
})
test('ordinary practice opens a ready question, status and rereading keep assistance attached',async t=>{
  const {root,prep,token}=fixture(t)
  assert.equal(await runPrep(prep,token,account,async()=>output),'ready')
  const session=await chat({dataDir:root,transport:()=>assert.fail('unexpected generation')})
  try {
    assert.match((await session.ask('继续学习')).text,/新的验证练习/)
    assert.match((await session.ask('给点提示')).text,/合成提示甲/)
    await session.ask('我该复习什么')
    assert.match((await session.ask('只看题面')).text,/新的验证练习/)
    assert.match((await session.ask('再给一点提示')).text,/合成提示乙/)
    assert.equal(prep.read(topic).assistance,'hint')
    assert.match((await session.ask('查看解析')).text,/合成解析/)
    assert.equal(prep.read(topic).assistance,'solution')
  } finally {await session.close()}
})
test('background input uses the skill label, not the component answer or supporting quotation',async t=>{
  const {db,prep}=fixture(t)
  const component='欧姆定律求支路电流'
  const update=operation({...input,course:undefined,expectedVersion:1,assistance:'none',assessment:{
    node:name,result:'correct',probe:'explain',component,support:'合成依据'}})
  assert.equal(db.save(update).status,'saved')
  const packet=prep.claim(prep.enqueue(topic).token)
  assert.equal(packet.component,component)
  assert.equal(packet.probe,'explain')
  assert.doesNotMatch(JSON.stringify(packet),/合成依据|合成步骤|国家电网|原始题目|常规题/)
})
