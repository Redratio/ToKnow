import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStore} from '../src/store.mjs'
import {operation} from '../src/modules/approval.mjs'
import {understanding} from '../src/modules/understanding.mjs'
import {practiceShortcut} from '../src/practice.mjs'
import {runPrep} from '../src/prep-worker.mjs'

const day=86400000,base=Date.parse('2026-01-01T10:00:00Z')
function sample(version,days,probe,fields={}) {
  return {version,happened:base+days*day,basis:'observed',help:'none',exercise:'合成任务'+String.fromCodePoint(0x4e00+version),
    part:{probe,result:'correct',change:'条件变化',support:'依据'},...fields}
}
const initial=[sample(2,0,'transfer'),sample(1,0,'explain')]
test('only distinct delayed retrieval grows intervals, capped even after many successes',()=>{
  const rows=[...initial]
  let at=0
  for(const [i,days] of [1,2,4,8,16,32,60,60].entries()) {
    const state=understanding(rows,base+at*day)
    assert.equal(state.review.days,days)
    assert.equal(state.review.streak,i)
    assert.equal(state.due,false)
    at+=days
    assert.equal(understanding(rows,base+at*day).due,true)
    rows.unshift(sample(3+i,at,'recall'))
  }
  const early=sample(12,at+59,'recall')
  const repeat=sample(13,at+60,'recall',{exercise:early.exercise})
  const state=understanding([repeat,early,...rows],base+(at+60)*day)
  assert.equal(state.review.anchor,10)
  assert.equal(state.review.streak,8)
  assert.ok(state.due)
})
test('a lapse shortens recovery, a slip prompts self-check and a correction removes downstream credit',()=>{
  const retained=[sample(4,3,'recall'),sample(3,1,'recall'),...initial]
  const check=(...more)=>understanding([...more,...retained],base+9*day)
  const slip=sample(5,7,'recall',{part:{result:'partial',error:'slip'}})
  assert.equal(check(slip).state,'checkStep')
  assert.equal(check(slip).review.streak,2)
  const hint=sample(5,7,'recall',{help:'hint'})
  assert.equal(check(hint).state,'guided')
  const retry=sample(6,7,'transfer')
  const recovered=check(sample(7,8,'recall'),retry,hint)
  assert.equal(recovered.review.streak,1)
  assert.ok(recovered.review.recovering)
  assert.equal(recovered.review.days,1)
  const corrected=check(sample(5,7,'routine',{basis:'correction',part:{replaces:2,result:'incorrect',error:'boundary'}}))
  assert.equal(corrected.state,'checkBoundary')
  assert.equal(corrected.review.streak,0)
  assert.deepEqual(corrected.proof,[])
})
const topic='国家电网二批电工类考试',node='合成知识点'
function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'tk-retention-'))
  const db=openStore(root,'learning'),api=db.conversation()
  t.after(()=>{db.close();rmSync(root,{recursive:true,force:true,maxRetries:5})})
  let version=0
  function save(probe,exercise,at,sourceId) {
    const item={topic,expectedVersion:version,exercise,attempt:'作答依据',assistance:'none',basis:'observed',nextExercise:'旧练习',
      assessment:{node,result:'correct',probe,support:'作答依据',change:'新条件'}}
    if(!version) item.course={scope:'模拟学习',nodes:[{name:node}],sources:[]}
    const request=operation(item)
    if(sourceId) request.sourceId=sourceId
    assert.equal(api.save(request).status,'saved')
    version++
    if(at) assert.equal(api.annotate({topic,version,expectedRevision:0,happened:new Date(at).toISOString(),
      basis:'explicit',description:'合成作答时间'}).status,'saved')
  }
  return {db,api,save,root}
}
test('backdating an independent recall updates the actual plan and due suggestion atomically',t=>{
  const {db,api,save}=setup(t)
  const start=Date.now()-77*3600000
  save('explain','解释',start)
  save('transfer','迁移',start+60000)
  save('recall','独立回忆',start+26*3600000)
  const plan=api.guide({topic})
  const current=api.resume({topic})
  assert.equal(plan.action,'recall')
  assert.equal(current.schedule.due,plan.nextReview)
  assert.equal(Date.parse(current.schedule.due),start+74*3600000)
  const noon=new Date()
  noon.setHours(12,0,0,0)
  if(noon.getTime()<Date.parse(current.schedule.due)) noon.setDate(noon.getDate()+1)
  assert.equal(db.attention.offer({moment:'planning'},noon.getTime()).suggestion.topic,topic)
})
test('same help repeated on a single node is harmless, conflicting help still fails',t=>{
  const {api,save}=setup(t)
  save('explain','解释')
  const q={topic,expectedVersion:1,basis:'observed',assistance:'hint',exercise:'合成练习',
    attempt:'作答依据',nextExercise:'下一题',assessment:{node,result:'correct',support:'作答依据',assistance:'none'}}
  assert.equal(api.save(operation(q)).status,'verify_course')
  q.assessment.assistance='hint'
  assert.equal(api.save(operation(q)).status,'saved')
  assert.equal(api.guide({topic}).action,'fadeHints')
  assert.match(api.guide({topic}).nodes[0].review.nextCheck,/换情境独立应用/)
})
test('a boundary mistake then a hinted correction still needs two independent checks',async t=>{
  const {db,api,save}=setup(t)
  save('explain','解释')
  save('transfer','迁移')
  const item={topic,basis:'observed',exercise:'边界题',nextExercise:'新情境',attempt:'作答依据'}
  assert.equal(api.save(operation({...item,expectedVersion:2,assistance:'none',
    assessment:{node,result:'incorrect',error:'boundary',support:item.attempt}})).status,'saved')
  assert.equal(api.save(operation({...item,expectedVersion:3,assistance:'hint',
    assessment:{node,result:'correct',probe:'explain',support:item.attempt}})).status,'saved')
  const brief=api.guide({topic,lesson:{mode:'practice'}})
  assert.equal(brief.action,'fadeHints')
  assert.match(brief.preparation.check,/说明理由，再换情境/)
  assert.match((await practiceShortcut(db,'我该复习什么',topic)).text,/说明理由，再换情境/)
})
test('backdating an answer leaves a manually selected plan unchanged',t=>{
  const {api,save}=setup(t)
  save('explain','解释')
  const current=api.resume({topic})
  assert.equal(api.propose({topic,version:1,expectedRevision:current.schedule.revision,route:[node],intervalDays:2}).status,'saved')
  const manual=api.resume({topic}).schedule
  assert.equal(api.annotate({topic,version:1,expectedRevision:0,happened:new Date(Date.now()-day).toISOString(),
    basis:'explicit',description:'合成作答时间'}).status,'saved')
  assert.deepEqual(api.resume({topic}).schedule,manual)
})
test('summary expires on peer writes and rechecks due time without a write',t=>{
  const {root,api,save}=setup(t)
  save('explain','解释')
  save('transfer','迁移')
  const first=api.guide({topic})
  first.nodes[0].review.streak=99
  const clock=Date.parse(first.nextReview)
  t.mock.method(Date,'now',()=>clock-1)
  assert.equal(api.guide({topic}).action,'rest')
  Date.now.mock.mockImplementation(()=>clock)
  assert.equal(api.guide({topic}).action,'recall')
  assert.equal(api.guide({topic}).nodes[0].review.streak,0)
  const peer=openStore(root,'learning')
  try {
    assert.equal(peer.save(operation({topic,expectedVersion:2,basis:'observed',assistance:'hint',
      attempt:'合成记录',exercise:'新练习',nextExercise:'下一题',assessment:{node,result:'correct'}})).status,'saved')
    assert.equal(api.guide({topic}).action,'fadeHints')
  } finally {peer.close()}
})
test('suggest only a due node while planning, never create an explicit reminder',t=>{
  const {db,save}=setup(t)
  save('explain','解释')
  save('transfer','迁移')
  const noon=new Date()
  noon.setDate(noon.getDate()+2)
  noon.setHours(12,0,0,0)
  const now=noon.getTime()
  assert.equal(db.attention.next(),undefined)
  assert.deepEqual(db.attention.offer({moment:'focused'},now),{})
  const {suggestion}=db.attention.offer({moment:'planning'},now)
  assert.equal(suggestion.kind,'review')
  assert.match(suggestion.reason,/合成知识点/)
  assert.deepEqual(db.attention.offer({moment:'planning'},now+day),{})
})
test('withdrawn source loses its transfer credit despite later direct practice',t=>{
  const {api,db,save}=setup(t)
  const sourceId='codex:test:transfer'
  const grant=(target,send)=>db.access.configure({target,expectedVersion:db.access.inspect(target).version,
    allow:{assist:true,store:true,send}})
  db.archive({sourceId,policy:'record',conversationId:'study',user:'合成练习',assistant:'合成答复'})
  grant({kind:'turn'},true)
  save('explain','解释')
  save('transfer','历史变式',undefined,sourceId)
  save('routine','普通练习')
  assert.equal(api.guide({topic}).nodes[0].state,'demonstrated')
  grant({uid:db.objects.locate('turn',sourceId).uid},false)
  assert.equal(api.guide({topic}).nodes[0].state,'checkTransfer')
  assert.doesNotMatch(JSON.stringify(api.guide({topic,lesson:{mode:'practice'}})),/历史变式/)
})
test('old evidence survives routine work, no sliding deadline, major changes require current consent',async t=>{
  const {api,db,save}=setup(t)
  const start=Date.now()-3.1*day
  save('explain','解释',start)
  save('transfer','变式',start+100)
  save('recall','第一次回忆',start+day+1000)
  const review=api.guide({topic,lesson:{mode:'review'}})
  assert.equal(review.review.strategy,'contrast')
  assert.equal(review.preparation.check,review.review.instruction)
  assert.ok(!JSON.stringify(review).includes('作答依据'))
  save('recall','第二次回忆')
  const due=api.guide({topic}).nextReview
  for(let i=0;i<15;i++) save('routine','普通练习'+i)
  const plan=api.guide({topic})
  assert.equal(plan.action,'rest')
  assert.equal(plan.nextReview,due)
  assert.deepEqual(plan.nodes[0].proof.map(p=>p.version),[1,2,4])
  const summary=await practiceShortcut(db,'我该复习什么',topic)
  assert.match(summary.text,/连续独立完成 2 次/)
  assert.match(summary.text,/确认/)
  const {schedule,version}=api.resume({topic})
  assert.equal(schedule.pending.intervalDays,4)
  assert.equal(schedule.pending.stale,false)
  assert.equal((await api.decide({topic,version,expectedRevision:schedule.revision,decision:'accept'},()=>true)).status,'saved')
  assert.equal(api.resume({topic}).schedule.due,due)
  assert.equal(api.guide({topic,lesson:{mode:'review'}}).status,'rest')
})
test('prepare tomorrow locally with fake provider, suppress early answers and release on due date',async t=>{
  const {db,api,save}=setup(t)
  save('explain','解释')
  save('transfer','换情境')
  const when=Date.parse(api.guide({topic}).nextReview)
  const {token}=db.prep.enqueue(topic)
  assert.ok(token)
  const result=await runPrep(db.prep,token,async()=>({rate:{limitId:'codex',primary:{usedPercent:0},secondary:{usedPercent:0}},
    available:new Set(['gpt-6.1-sol'])}),async({packet})=>{
      assert.equal(packet.action,'recall')
      assert.match(packet.review,/重建/)
      return {question:'合成新题面',hint:'合成提示',secondHint:'第二提示',solution:'合成解析',change:'变更要求'}
    })
  assert.equal(result,'ready')
  const before=api.guide({topic,lesson:{mode:'prepared'}})
  assert.deepEqual(before,{status:'waiting',reviewAt:new Date(when).toISOString()})
  assert.equal(db.prep.read(topic,'solution').status,'waiting')
  assert.match((await practiceShortcut(db,'下次什么时候复习',topic)).text,/下次建议复习/)
  t.mock.method(Date,'now',()=>when+3600000)
  assert.equal(api.guide({topic,lesson:{mode:'review'}}).action,'recall')
  assert.equal(db.prep.read(topic).text,'合成新题面')
  assert.equal(db.prep.read(topic).assistance,'none')
})
