import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStore} from '../src/store.mjs'
import {operation} from '../src/modules/approval.mjs'
import {practiceShortcut} from '../src/practice.mjs'
import {recordingIntent} from '../src/core/privacy.mjs'
import {learningOpening} from '../src/core/continuity.mjs'
import {describeUpdate} from '../src/confirmation.mjs'
import {checkpoint,topic,node,next,question,transferQuestion} from './recovery-fixture.mjs'

function setup(t,explained=false) {
  const root=mkdtempSync(join(tmpdir(),'tk-recovery-'))
  const stores=[]
  function open(){
    const store=openStore(root,'learning')
    stores.push(store)
    return store
  }
  const db=open()
  t.after(()=>{for(const s of stores) s.close();rmSync(root,{recursive:true,force:true,maxRetries:5})})
  const api=db.conversation()
  checkpoint(api,explained)
  const guide=()=>api.guide({topic})
  const brief=()=>api.guide({topic,lesson:{mode:'practice'}})
  const ask=async(store=db)=>(await practiceShortcut(store,'我现在能开始学节点电压法了吗？',topic)).text
  function answer(exercise,probe,extra={}) {
    const attempt='合成作答依据'
    return {topic,expectedVersion:api.resume({topic}).version,basis:'observed',assistance:'none',exercise,attempt,
      assessment:{node,result:'correct',probe,support:attempt,...(probe==='transfer'?{change:'改变条件'}:{}),...extra}}
  }
  const save=q=>assert.equal(api.save(operation(q)).status,'saved')
  return {db,open,api,guide,brief,ask,answer,save}
}

test('early study survives reopen, a one-off detour and review without changing the timetable',async t=>{
  const {api,open,guide,save,answer,db}=setup(t,true)
  const pick={topic,expectedVersion:6,continueWith:next,basis:'self_report',assistance:'unknown',attempt:'先学节点电压法'}
  const before=api.resume({topic}).schedule
  assert.equal(api.save(operation({...pick,basis:'inference'})).status,'verify_course')
  assert.equal(api.save(operation({...pick,continueWith:'无此节点'})).status,'verify_course')
  assert.equal(api.guide({topic,lesson:{mode:'practice',focus:next}}).node,next)
  assert.equal(guide().next,node)
  assert.match(describeUpdate(operation(pick)),/下次接着学/)
  save(pick)
  const other=open(),fresh=other.conversation()
  assert.deepEqual(fresh.resume({topic}).schedule,before)
  assert.equal(fresh.resume({topic}).selectedFocus.node,next)
  const read=(mode,focus)=>fresh.guide({topic,lesson:{mode,focus}})
  assert.equal(read('practice').preparation.integrate.node,node)
  assert.equal(read('explain').node,next)
  assert.equal(read('practice',node).node,node)
  assert.equal(read('practice').node,next)
  const summary=(await practiceShortcut(other,'我学到哪了',topic)).text
  assert.match(summary,/接着学/)
  assert.doesNotMatch(summary,/节点电压法。已有原理解释/)
  assert.equal(db.prep.claim(db.prep.enqueue(topic).token).prerequisite,node)
  t.mock.method(Date,'now',()=>Date.parse(before.due)+100)
  assert.equal(read('review').node,node)
  save(answer('独立复练','routine'))
  assert.equal(read('practice').node,next)
  assert.equal(fresh.save(operation({...pick,continueWith:false})).status,'conflict')
  save({...pick,expectedVersion:8,continueWith:false,attempt:'回到原路线'})
  assert.equal(read('practice').node,node)
  assert.equal(fresh.resume({topic}).selectedFocus,undefined)
})

test('an early selection releases the route after full transfer without fabricating prerequisite mastery',t=>{
  const {guide,save,answer,brief}=setup(t,true)
  save({...answer('独立完成新方法','explain',{node:next}),continueWith:next})
  assert.equal(brief().action,'variation')
  save(answer('新方法不同条件','transfer',{node:next}))
  assert.equal(guide().nodes[1].state,'demonstrated')
  assert.equal(guide().nodes[1].canStart,false)
  assert.equal(guide().continuation,undefined)
  assert.equal(brief().node,node)
})

test('a saved early goal yields to drafts and expires on course replacement',t=>{
  const {api,guide,save,answer,brief}=setup(t,true)
  save({...answer('一次提前尝试','routine',{node:next}),continueWith:next,nextExercise:'新题'})
  save({topic,expectedVersion:7,inProgress:true,attempt:'还没写完',basis:'observed',assistance:'none',nextExercise:'新题'})
  assert.equal(brief().status,'resume_draft')
  const reset={topic,expectedVersion:8,attempt:'回到原路线',basis:'self_report',assistance:'unknown',continueWith:false}
  assert.equal(api.save(operation(reset)).status,'verify_course')
  save(answer('新题','explain',{node:next}))
  assert.equal(guide().continuation.node,next)
  assert.equal(brief().action,'variation')
  assert.equal(brief().preparation.integrate.node,node)
  save({...answer('另一次','routine'),course:{scope:'另一版',nodes:[{name:node},{name:next,requires:[node]}],sources:[]}})
  assert.equal(guide().continuation,undefined)
  assert.equal(api.resume({topic}).selectedFocus,undefined)
})

test('the same reversed branch cannot be counted as two independent misconceptions',async t=>{
  const {api,answer,save,guide,brief,open}=setup(t,true)
  const fragment='(12-UA)/3+UA/6=0'
  const attempt='稳态电荷不积累。'+fragment+'，用高电位减低电位。'
  const fault={result:'partial',difficulty:'direction',error:'concept'}
  const q={...answer('列式','explain',{...fault,support:attempt}),attempt,continueWith:next,
    steps:[{node:next,...fault,support:fragment}]}
  assert.equal(api.save(operation(q)).status,'verify_course')
  const {topic:_,continueWith:__,...preview}=q
  assert.equal(api.guide({topic,preview,lesson:{mode:'practice'}}).status,'verify_course')
  save({...q,steps:[{node:next,result:'uncertain',blockedBy:node}]})
  assert.equal(guide().nodes[1].state,'unknown')
  assert.equal(brief().preparation.integrate.difficulty,'direction')
  const receipt=await practiceShortcut(open(),'上次怎么判的？',topic)
  assert.match(receipt.text,/部分正确，无提示/)
  assert.match(receipt.text,/不另判对错/)
  assert.ok(receipt.text.includes(fragment))
  assert.equal(api.resume({topic}).version,7)
})

test('start the next topic early, embed one prerequisite and recheck only the missed step',async t=>{
  const {api,guide,answer,save,brief,db,ask}=setup(t,true)
  assert.match(await ask(),/边学/)
  const lesson={mode:'practice',focus:next}
  const selected=api.guide({topic,lesson})
  assert.equal(selected.node,next)
  assert.equal(selected.preparation.integrate.node,node)
  assert.equal(api.guide({topic,lesson:{...lesson,focus:'不存在'}}).status,'verify_focus')
  assert.equal(api.guide({topic,minutes:3,lesson}).format,'oneQuestion')
  assert.equal(guide().nodes[1].canStart,false)
  const first=answer(transferQuestion,'transfer',{result:'partial',difficulty:'direction'})
  save({...first,steps:[{node:next,result:'uncertain',blockedBy:node}]})
  assert.equal(guide().nodes[1].state,'unknown')
  save({...answer(transferQuestion,'transfer',{difficulty:'direction'}),assistance:'hint'})
  assert.equal(brief().difficulty,'direction')
  const packet=db.prep.claim(db.prep.enqueue(topic).token)
  assert.match(packet.difficulty,/参考方向/)
  assert.doesNotMatch(JSON.stringify(packet),/合成作答依据|封闭区域/)
  save(answer('反向测量下重建净流入','transfer'))
  assert.equal(guide().nodes[1].canStart,true)
  assert.equal(guide().nodes[0].difficulty,undefined)
})

test('an unfamiliar extension neither grades the old method nor reschedules its review',t=>{
  const {api,guide,answer,save,brief,db}=setup(t,true)
  const prior=guide()
  const q={...answer('新问题','explore',{component:'超节点',result:'uncertain'}),assistance:'hint'}
  for(const change of [{component:undefined},{result:'correct'},{error:'concept'}]){
    assert.equal(api.save(operation({...q,assessment:{...q.assessment,...change}})).status,'verify_course')
  }
  assert.match(describeUpdate(operation(q)),/未学过/)
  save(q)
  assert.deepEqual(guide().nodes[0].proof,prior.nodes[0].proof)
  assert.equal(guide().nextReview,prior.nextReview)
  assert.equal(guide().action,'variation')
  assert.equal(brief().preparation.unfamiliar.name,'超节点')
  assert.match(brief().preparation.scope,/原目标/)
  assert.equal(db.prep.enqueue(topic).status,'skip')
  save(answer(transferQuestion,'transfer'))
  assert.equal(guide().nodes[0].unfamiliar,undefined)
  assert.equal(guide().nodes[1].canStart,true)
})

test('correcting a misgraded unfamiliar method restores evidence and the original review clock',t=>{
  const {guide,answer,save,api,open}=setup(t,true)
  save(answer(transferQuestion,'transfer'))
  const prior=guide()
  save(answer('跨接电压源','routine',{result:'incorrect',error:'concept'}))
  assert.equal(guide().nodes[1].canStart,false)
  const correction=answer('跨接电压源','explore',{result:'uncertain',component:'超节点',replaces:8})
  assert.equal(api.save(operation(correction)).status,'verify_course')
  correction.basis='correction'
  assert.match(describeUpdate(operation(correction)),/撤回该次判定/)
  save(correction)
  const other=open().conversation()
  const current=other.guide({topic})
  assert.equal(current.nodes[0].priorError?.version,prior.nodes[0].priorError?.version)
  assert.equal(current.nodes[0].unfamiliar.name,'超节点')
  assert.deepEqual(current.nodes[0].proof,prior.nodes[0].proof)
  assert.equal(current.nodes[1].canStart,true)
  assert.equal(current.nextReview,prior.nextReview)
  assert.equal(other.resume({topic}).schedule.due,prior.nextReview)
})

test('uncertainty about a method before a save request preserves separate privacy instructions',()=>{
  const request='到底能不能用节点电压法我没把握。帮我记下这次表现，别直接给答案。'
  assert.equal(recordingIntent(request),'normal')
  assert.equal(recordingIntent(request+'这句话别记录。'),'once')
  for(const s of ['不。保存','能不能不要记录','能不能用存档法我没把握。请保存','不要保存。'+request,'/pause '+request])
    assert.equal(recordingIntent(s),'pause')
})

test('stop without another exercise, reopen at the new node and revisit the prerequisite when due',async t=>{
  const {open,api,guide,brief,ask,answer,save}=setup(t)
  assert.equal(brief().targetProbe,'explain')
  assert.deepEqual(guide().nodes[1].waitingFor,[node])
  assert.match(await ask(),/说明理由/)
  save({...answer(question,'explain'),nextExercise:transferQuestion})
  assert.equal(brief().targetProbe,'transfer')
  assert.match(await ask(),/换个情境/)
  const last=answer(transferQuestion,'transfer')
  const {topic:_,...preview}=last
  assert.equal(api.guide({topic,preview,lesson:{mode:'practice'}}).node,next)
  assert.equal(guide().nodes[1].canStart,false)
  assert.deepEqual(operation(last),operation({...last,nextExercise:''}))
  assert.match(describeUpdate(operation(last)),/只保存/)
  save(last)
  const other=open()
  assert.match(await ask(other),/^可以开始.*再复核/)
  assert.match((await practiceShortcut(other,'只看题面',topic)).text,/还没出下一题/)
  assert.equal(other.conversation().guide({topic}).next,next)
  const due=Date.parse(guide().nextReview)
  t.mock.method(Date,'now',()=>due)
  assert.equal(guide().nodes[1].canStart,true)
  assert.equal(guide().nodes[1].reviewFirst,true)
  assert.equal(brief().targetProbe,'recall')
  assert.match(await ask(other),/先用一道新题/)
  save(answer('跨天复核','recall'))
  assert.equal(api.annotate({topic,version:8,expectedRevision:0,happened:new Date(due).toISOString(),
    basis:'explicit',description:'模拟隔天'}).status,'saved')
  assert.equal(guide().nodes[0].state,'retained')
  assert.equal(guide().next,next)
  assert.match(await ask(other),/已完成先修知识的隔天复核/)
})
test('old hint or digit swaps cannot establish independent evidence, nor can a bare right answer',async t=>{
  const {api,brief,answer,save,guide}=setup(t)
  const original=api.resume({topic}).exercise
  const repeat=original.replace('4 A','7 A')
  save(answer(repeat,'explain'))
  assert.equal(guide().nodes[0].state,'checkReason')
  assert.equal(brief().exercise,undefined)
  assert.match(brief().preparation.check,/用过帮助/)
  const b=brief()
  assert.ok(api.guide({topic,lesson:{mode:'practice',candidate:{version:b.version,node,action:b.action,
    question:repeat}}}).issues.includes('repeat_or_number_swap'))
  save(answer(question,'explain'))
  save(answer(question.replaceAll('2 A','8 A'),'transfer'))
  save(answer(transferQuestion,'transfer',{support:undefined}))
  assert.equal(guide().nodes[1].canStart,false)
  assert.equal(guide().nodes[0].state,'checkTransfer')
})
test('error on the new node leaves old proof intact until there is actual counterevidence',async t=>{
  const {guide,answer,save,ask}=setup(t,true)
  save(answer(transferQuestion,'transfer'))
  save(answer('后续题','routine',{node:next,result:'incorrect',error:'concept'}))
  assert.equal(guide().nodes[0].state,'demonstrated')
  assert.equal(guide().next,next)
  save(answer('先修反例','routine',{result:'incorrect',error:'boundary'}))
  assert.equal(guide().nodes[1].canStart,false)
  assert.match(await ask(),/失效/)
  assert.equal(guide().next,node)
})
test('omitting the next exercise cannot manufacture a draft or lose a required reference',t=>{
  const {api,answer}=setup(t,true)
  const q=answer(transferQuestion,'transfer')
  for(const change of [{inProgress:true},{assessment:undefined},{returnToDraft:1},
    {citations:[{role:'nextExercise',uid:crypto.randomUUID(),version:1,section:1,kind:'reference',quote:'测试'}]}])
    assert.equal(api.save(operation({...q,...change})).status,'verify_course')
  assert.equal(api.resume({topic}).version,6)
})
test('an isolated subskill can neither establish whole-task mastery nor postpone a due review',async t=>{
  const {api,answer,save,brief,guide,db}=setup(t,true)
  const component='局部步骤'
  const pending=guide().nextReview
  save(answer('局部变式','transfer',{component}))
  assert.equal(guide().nodes[0].review.anchor,6)
  assert.equal(guide().nextReview,pending)
  assert.equal(api.resume({topic}).schedule.due,pending)
  assert.equal(guide().nodes[1].canStart,false)
  assert.equal(brief().preparation.component.independent,true)
  assert.match(brief().preparation.check,/完整变式/)
  assert.match((await practiceShortcut(db,'我复习到哪了',topic)).text,/已独立完成局部步骤/)
  save(answer(transferQuestion,'transfer'))
  const due=Date.parse(guide().nextReview)
  t.mock.method(Date,'now',()=>due+100)
  save(answer('只检验一个步骤','recall',{component}))
  assert.equal(api.annotate({topic,version:9,expectedRevision:0,happened:new Date(due).toISOString(),
    basis:'explicit',description:'模拟隔天'}).status,'saved')
  assert.equal(guide().nodes[0].state,'demonstrated')
  assert.equal(guide().action,'recall')
  assert.equal(guide().nodes[0].review.streak,0)
  assert.equal(Date.parse(guide().nextReview),due)
})
test('a routine success after a short drill retains the unresolved transfer target across sessions',t=>{
  const {save,answer,brief,open,guide,db}=setup(t,true)
  assert.deepEqual(brief().preparation.compare.baseline,{version:6,exercise:question})
  assert.equal(brief().preparation.compare.recheck,undefined)
  save(answer(transferQuestion,'transfer',{result:'partial'}))
  save({...answer(transferQuestion,'transfer'),assistance:'hint'})
  assert.equal(brief().preparation.compare.recheck.version,8)
  const due=guide().nextReview
  save(answer('局部练习','transfer',{component:'方向'}))
  assert.equal(guide().nextReview,due)
  save(answer('更简单的完整练习','routine'))
  const reopened=open().conversation().guide({topic,lesson:{mode:'practice'}})
  const {baseline,recheck}=reopened.preparation.compare
  assert.deepEqual(baseline,{version:6,exercise:question})
  assert.deepEqual(recheck,{version:8,exercise:transferQuestion})
  const packet=db.prep.claim(db.prep.enqueue(topic).token)
  assert.ok(packet?.node)
  assert.doesNotMatch(JSON.stringify(packet),/合成作答依据|封闭区域|流入/)
  save(answer('另一种表示下重建方向与净流入','transfer'))
  assert.equal(guide().nodes[0].recheck,undefined)
  assert.equal(guide().nodes[1].canStart,true)
})
test('partial first attempt, prompted correction, isolated drill and full explanation have separate effects',t=>{
  const {answer,save,guide,brief}=setup(t,true)
  save(answer(transferQuestion,'transfer'))
  save(answer('新技能整题','routine',{node:next,result:'partial'}))
  assert.equal(brief().action,'selfCheck')
  save({...answer('新技能整题','routine',{node:next,assistedAt:'支路电流'}),assistance:'hint'})
  assert.equal(brief().action,'fadeHints')
  const sub=answer('拆出的局部练习','explain',{node:next,component:'支路电流'})
  assert.match(describeUpdate(operation(sub)),/只检验局部步骤/)
  save(sub)
  assert.equal(brief().targetProbe,'explain')
  assert.equal(brief().exercise,undefined)
  assert.deepEqual(guide().nodes[1].proof,[])
  save(answer('完整新题','explain',{node:next}))
  assert.equal(brief().targetProbe,'transfer')
  assert.equal(guide().nodes[0].state,'demonstrated')
})
test('continuation is not a new subject, and hiding the question does not cancel an explicit save',()=>{
  assert.deepEqual(learningOpening('继续学习，先来一道小题。'),{resume:true,exercise:true})
  assert.equal(learningOpening('继续学习电路').topic,'电路')
  assert.equal(recordingIntent('今天不展示题面。保存后帮我确认进度。'),'normal')
  assert.equal(recordingIntent('今天不展示题面。保存后帮我确认进度。这句话别记录。'),'once')
  assert.equal(recordingIntent('今天不展示题面也不要保存。'),'pause')
})
