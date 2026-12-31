import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {fixture} from './project-ready-fixture.mjs'
import {desk} from '../src/desk/service.mjs'
import {localDay} from '../src/modules/project-plan.mjs'

const minute=60000
test('three days of interrupted study, work and errands in a blank workspace',async t=>{
  const real=Date.now
  let now=new Date(2031,3,10,9).getTime()
  Date.now=()=>now
  t.after(()=>{Date.now=real})
  const f=await fixture(t)
  const {call,db,project}=f
  const work=(await call('createProject',{name:'样机交接',confirmed:true})).uid
  const agenda=day=>call('globalAgenda',{day})
  const choose=minutes=>call('nextAction',{minutes})
  const start=(pick,minutes)=>call('startAction',{ticket:pick.ticket,constraints:{minutes},project:pick.tasks[0].projects[0]?.uid})
  const finish=item=>call('edit',{uid:item.uid,version:item.version,done:true})
  const day=localDay(now)
  await f.ask('考试定在'+localDay(now+3*86400000)+'，每天20分钟')
  const report=db.daily.create({category:'task',title:'核对交接单（30分钟）',due:day})
  db.projects.link({project:work,uid:report.uid,version:1,enabled:true,expectedRevision:0})
  const key=db.daily.create({category:'task',title:'交接钥匙（3分钟）',due:new Date(now+12*minute).toISOString()})
  const first=await choose(40)
  assert.equal(first.tasks[0].uid,key.uid)
  const errand=await start(first,40)
  now+=4*minute
  assert.equal((await finish(errand.task)).status,'saved')
  assert.equal((await start(first,40)).status,'changed')
  const handover=await start(await choose(36),36)
  assert.equal(handover.project.uid,work)
  f.control.reply='编号 W17，双人签名\nTK_OUTPUT {"title":"交接单"}'
  const draft=await call('projectAsk',{project:work,head:0,since:0,text:'起草交接单'})
  assert.equal(draft.outputState,'draft')
  const pending=(await call('projectHistory',{project:work})).draft
  await call('projectDraft',{project:work,...pending,value:'还有附件没核实',start:2,end:4})
  now+=30*minute
  const short=await start(await choose(4),4)
  assert.equal(short.kind,'course')
  assert.match(short.step,/4 分钟做一道诊断题/)
  assert.doesNotMatch(short.step,/等待回答|让对方|请对方/)
  assert.equal(short.minutes,4)
  const askStudy=async(text,sessionUntil)=>{
    const head=(await call('projectHistory',{project})).head
    return call('projectAsk',{project,head,since:0,text,sessionUntil})
  }
  assert.match((await askStudy('今天学什么？',short.sessionUntil)).text,/现在用 4 分钟/)
  now+=minute
  f.control.reply='模拟短诊断'
  await askStudy('继续练习',short.sessionUntil)
  assert.match(f.calls.at(-1).context,/"minutes":3/)
  assert.doesNotMatch(f.calls.at(-1).context,/W17|钥匙|还有附件/)
  f.control.reply='模拟纠正\nTK_EVIDENCE '+JSON.stringify({node:'串联电阻',assistance:'none',probe:'routine',support:'模拟作答',result:'incorrect'})
  const assessed=await askStudy('模拟作答',short.sessionUntil)
  assert.equal(assessed.skill,'串联电阻')
  assert.equal((await call('nextAction',{energy:'rest'})).tasks.length,0)

  now+=86400000
  const reopened=desk(f.root)
  try{
    const history=await reopened.handle('projectHistory',{project:work})
    assert.equal(history.draft.value,'还有附件没核实')
    assert.equal(history.draft.start,2)
    assert.equal(history.items[0].outputTitle,'交接单')
    const next=await reopened.handle('nextAction',{minutes:35})
    assert.equal(next.tasks[0].uid,report.uid)
    const change=await reopened.handle('projectDecision',{project:work,head:draft.head,text:'只需一人签名'})
    assert.equal(change.status,'saved')
    assert.equal((await reopened.handle('projectShelf',{project:work})).reviews[0].title,'交接单')
    const resumed=await reopened.handle('startAction',{ticket:next.ticket,constraints:{minutes:35},project:work})
    assert.match(resumed.review.hint,/双人签名.*一人签名/)
    const constraints={minutes:35,fresh:true}
    const blank=await reopened.handle('nextAction',constraints)
    assert.equal((await reopened.handle('startAction',{ticket:blank.ticket,constraints,project:work})).review,undefined)
  }finally{await reopened.close()}
  assert.equal((await finish(handover.task)).status,'saved')
  assert.equal((await agenda(day)).tasks.length,0)
  await askStudy('今天没空')
  assert.equal((await choose(30)).tasks.length,0)

  now+=86400000
  const resume=await start(await choose(15),15)
  assert.equal(resume.project.uid,project)
  assert.ok((await f.shelf()).lesson.schedule.minutes>4)
  assert.equal((await call('projectHistory',{project:work})).draft.value,'还有附件没核实')
  assert.equal(f.calls.length,4)
})

test('brief follow-ups keep the original clock and privacy boundary within one helper',()=>{
  const src=readFileSync(new URL('../src/desk/bridge.js',import.meta.url),'utf8')
  const follow=runInNewContext(src+'\nfollowUp',{window:{addEventListener(){}}})
  const last={next:{minutes:15,energy:'low',fresh:true},until:15*minute,uid:'item'}
  assert.equal(follow('换一个',last,6*minute).next.minutes,9)
  assert.equal(follow('换一个',last,6*minute).skip[0],'item')
  assert.equal(follow('然后呢',last,16*minute).next.minutes,0)
  const shorter=follow('还剩五分钟',last,6*minute)
  assert.equal(shorter.next.minutes,5)
  assert.equal(shorter.next.fresh,true)
  assert.equal(shorter.next.energy,'low')
  assert.equal(follow('我想休息了',last,7*minute).next.energy,'rest')
  assert.equal(follow('还剩10到20分钟',last,0).unclearTime,true)
  for(const text of ['帮我取消明天的事','假设我还剩五分钟','换一个项目','不记录，还剩十分钟'])assert.equal(follow(text,last,0),undefined)
  assert.equal(follow('换一个',undefined,0),undefined)
})
