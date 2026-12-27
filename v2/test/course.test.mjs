import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {openStore} from '../src/store.mjs'
import {operation} from '../src/modules/approval.mjs'
import {guideInput} from '../src/modules/course.mjs'
import {practiceShortcut} from '../src/practice.mjs'

const topic='国家电网二批电工类考试'
const scope='2099 年'+topic+'本科'
const source={scope,title:'合成公告',kind:'official',checked:new Date().toISOString().slice(0,10),finding:'仅作测试'}
const course={scope,sources:[{...source,url:'https://sgcc.com.cn.example.org/demo'},
  {...source,url:'https://example.sgcc.com.cn/demo'},{...source,url:'https://example.sgcc.com.cn/old',scope:'其他批次'}],
  nodes:[{name:'支路',requires:['参考方向'],source:1},{name:'参考方向'}]}
function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'tk-course-'))
  const s=openStore(root,'demo'),api=s.conversation()
  t.after(()=>{s.close();rmSync(root,{recursive:true,force:true})})
  const save=(expectedVersion,more={})=>api.save(operation({topic,expectedVersion,attempt:'测试记录',basis:'observed',
    assistance:'none',nextExercise:'下一题',...more}))
  return {s,api,save}
}
const first={node:'参考方向',result:'correct',probe:'explain',support:'甲依据'}
const second={...first,node:'支路',support:'乙依据'}
const pair={exercise:'解释两步',attempt:'甲依据和乙依据',assessment:first,steps:[second]}
const transfer={probe:'transfer',change:'改变约束'}
const variant={...pair,exercise:'变式',assessment:{...first,...transfer},
  steps:[{...second,...transfer,combines:[first.node]}]}

test('joint transfer requires independent steps and loses credit after upstream correction',t=>{
  const {api,save}=setup(t)
  assert.equal(save(0,{course,...pair}).status,'saved')
  assert.equal(save(1,variant).status,'saved')
  const g=api.guide({topic})
  assert.deepEqual(g.nodes.map(n=>n.state),['demonstrated','demonstrated'])
  assert.deepEqual(g.nodes[1].proof[1].combines,[first.node])
  assert.equal(save(2,{basis:'correction',assessment:{node:first.node,result:'partial',error:'slip',replaces:2}}).status,'saved')
  const fixed=api.guide({topic})
  assert.equal(fixed.action,'selfCheck')
  assert.deepEqual(fixed.nodes[1].proof,[{version:1,probe:'explain'}])
})
test('a corrected secondary step leaves the prerequisite intact',t=>{
  const {api,save}=setup(t)
  save(0,{course,...pair})
  save(1,variant)
  assert.equal(save(2,{basis:'correction',assessment:{node:second.node,result:'partial',error:'boundary',replaces:2}}).status,'saved')
  const g=api.guide({topic})
  assert.equal(g.nodes[0].state,'demonstrated')
  assert.equal(g.next,second.node)
  assert.equal(g.action,'boundary')
})
test('blocked outcomes preserve evidence, hints exclude joint credit and invalid groups never save',t=>{
  const {api,save}=setup(t)
  const blocked={node:second.node,result:'uncertain',blockedBy:first.node}
  for(const step of [first,{...second,support:first.support},{...second,support:'未出现'},blocked,
    {...second,...transfer,combines:[second.node]},{...second,node:'未知'}])
    assert.equal(save(0,{course,...pair,steps:[step]}).status,'verify_course')
  assert.equal(save(0,{course,...pair}).status,'saved')
  save(1,{...pair,assessment:{...first,result:'incorrect'},steps:[blocked]})
  assert.deepEqual(api.guide({topic}).nodes[1].evidence,[1])
  save(2,pair)
  save(3,{...variant,assistance:'hint',steps:[{...variant.steps[0],assistance:'none'}]})
  assert.deepEqual(api.guide({topic}).nodes.map(n=>n.state),['guided','guided'])
  assert.equal(save(4,{...pair,assessment:variant.assessment,exercise:'新情境'}).status,'saved')
  assert.deepEqual(api.guide({topic}).teaching.combineWith,[first.node])
  assert.equal(api.guide({topic,minutes:8}).teaching.combineWith,undefined)
})
test('four steps propagate a correction only along explicit reasoning dependencies',t=>{
  const {api,save}=setup(t)
  const third={...first,node:'丙',support:'丙依据'},fourth={...first,node:'丁',support:'丁依据'}
  const full={...course,nodes:[...course.nodes,{name:'丙'},{name:'丁'}]}
  const attempt='甲依据和乙依据，丙依据和丁依据'
  assert.equal(save(0,{course:full,...pair,attempt,steps:[second,third,fourth]}).status,'saved')
  assert.equal(save(1,{...variant,attempt,steps:[...variant.steps,
    {...third,...transfer,combines:[second.node]},{...fourth,...transfer}]}).status,'saved')
  const states=()=>Object.fromEntries(api.guide({topic}).nodes.map(n=>[n.name,n.state]))
  assert.equal(states().丙,'demonstrated')
  save(2,{basis:'correction',assessment:{node:first.node,result:'incorrect',replaces:2}})
  assert.equal(states().丙,'guided')
  assert.equal(states().丁,'demonstrated')
})
test('practice and explanation are read-only and use only the selected step',t=>{
  const {s,api,save}=setup(t)
  save(0,{course,...pair,exercise:'样本 12？'})
  const practice=candidate=>api.guide({topic,minutes:7,lesson:{mode:'practice',candidate}})
  const brief=practice()
  assert.equal(brief.action,'variation')
  assert.equal(brief.format,'oneQuestion')
  assert.equal(brief.evidence.support,first.support)
  assert.ok(!JSON.stringify(brief).includes(second.support))
  const {node,version,action}=brief
  const c={node,version,action,question:'样本 １５?'}
  assert.deepEqual(practice(c).issues,['describe_change','repeat_or_number_swap'])
  assert.deepEqual(practice({...c,change:'新前提',question:'甲？乙？答案：甲'}).issues,
    ['single_question','answer_in_question'])
  const valid={...c,question:'不同前提？',change:'新前提'}
  assert.equal(practice(valid).status,'checked')
  const teach=api.guide({topic,lesson:{mode:'explain',focus:second.node}})
  assert.equal(teach.evidence.support,second.support)
  assert.equal(teach.waitForAnswer,false)
  assert.equal(api.resume({topic}).version,1)
  save(1,{assessment:{node:first.node,result:'partial',error:'slip',replaces:1},basis:'correction'})
  assert.equal(practice(valid).status,'refresh')
  assert.equal(practice().action,'selfCheck')
  s.access.pause(true)
  assert.deepEqual(practice(),{status:'skipped'})
})
test('lesson uses permitted locators and rejects invented or outdated excerpts',t=>{
  const {s,api,save}=setup(t)
  const book={key:'testlesson',topics:[topic],title:'章节定位',source:'合成测试',share:true,
    format:'markdown',body:'# 电路\n合成标记'}
  const {uid}=s.library.put(book)
  const ref={uid,version:1,section:1,quote:'合成标记'}
  assert.equal(save(0,{course,...pair,citations:[{...ref,kind:'reference',role:'exercise'}]}).status,'saved')
  const practice=candidate=>api.guide({topic,lesson:{mode:'practice',candidate}})
  assert.deepEqual(practice().materials,[{uid,version:1,section:1,progress:1}])
  const c={version:1,node:first.node,action:'variation',question:'改变前提？',change:'改变条件',materials:[ref]}
  assert.equal(practice(c).basis,'matched_excerpt')
  assert.deepEqual(practice({...c,materials:[{...ref,quote:'没有出现'}]}).issues,['verify_material'])
  s.library.put({...book,body:'# 电路\n新版内容',expectedVersion:1})
  assert.deepEqual(practice().materials,[{recheck:true,progress:1}])
  assert.deepEqual(practice(c).issues,['verify_material'])
  assert.equal(api.resume({topic}).version,1)
})
test('preview uses the current answer, requires live permission and agrees with a committed lesson',t=>{
  const {api,save,s}=setup(t)
  save(0,{course,...pair})
  const lesson={mode:'practice'}
  const preview={expectedVersion:1,basis:'observed',assistance:'none',attempt:'理由错了',
    assessment:{node:first.node,result:'partial',error:'concept',support:'理由错了'}}
  const predict=(p=preview)=>api.guide({topic,lesson,preview:p})
  assert.equal(api.guide({topic,lesson}).action,'variation')
  assert.equal(predict().action,'workedExample')
  assert.equal(predict().evidence.preview,true)
  assert.equal(predict({...preview,assessment:{...preview.assessment,support:'虚构'}}).status,'verify_course')
  assert.equal(predict({...preview,...variant}).status,'rest')
  assert.equal(api.resume({topic}).version,1)
  assert.equal(save(1,preview).status,'saved')
  assert.equal(api.guide({topic,lesson}).action,'workedExample')
  assert.equal(predict().status,'refresh')
  s.access.pause(true)
  assert.equal(predict().status,'skipped')
})
test('counterevidence after transfer redirects teaching without rewriting earlier evidence',t=>{
  const {api,save}=setup(t)
  save(0,{course,...pair})
  save(1,variant)
  const preview={expectedVersion:2,basis:'observed',assistance:'none',attempt:'错误前提',
    assessment:{node:second.node,result:'partial',error:'boundary',support:'错误前提'}}
  const lesson={mode:'practice'}
  const brief=api.guide({topic,lesson,preview})
  assert.equal(brief.action,'boundary')
  assert.equal(brief.node,second.node)
  const candidate={node:brief.node,version:2,action:'boundary',question:'改变前提？',change:'不同前提'}
  assert.equal(api.guide({topic,lesson:{...lesson,candidate},preview}).status,'checked')
  assert.equal(api.resume({topic}).version,2)
  save(2,preview)
  const [a,b]=api.guide({topic}).nodes
  assert.equal(a.state,'demonstrated')
  assert.equal(b.state,'checkBoundary')
  assert.deepEqual(b.proof,[])
  assert.equal(api.review({topic}).entries[1].steps[0].probe,'transfer')
})
test('unfinished attempts keep the schedule, help and evidence until the learner finishes',t=>{
  const {api,save}=setup(t)
  save(0,{course,...pair})
  const before=api.resume({topic})
  const pause={inProgress:true,assistance:'hint',attempt:'卡在第二步'}
  assert.equal(save(1,{...pause,nextExercise:'偷换题目'}).status,'verify_course')
  assert.equal(save(1,{...pause,assessment:first}).status,'verify_course')
  assert.equal(save(1,pause).status,'saved')
  assert.equal(save(2,{...pause,attempt:'补了一行'}).status,'saved')
  assert.equal(api.resume({topic}).inProgress,true)
  assert.deepEqual(api.resume({topic}).schedule,before.schedule)
  assert.equal(api.review({topic}).hypothesis,undefined)
  assert.deepEqual(api.guide({topic}).nodes[0].evidence,[1])
  const finish={exercise:before.nextExercise,attempt:first.support,assessment:first,nextExercise:'新练习'}
  assert.equal(save(3,finish).status,'verify_course')
  assert.equal(save(3,{...finish,assistance:'hint'}).status,'saved')
  assert.equal(api.resume({topic}).inProgress,undefined)
  assert.equal(api.guide({topic}).nodes[0].state,'guided')
  assert.equal(api.review({topic}).entries[1].inProgress,true)
})
test('exam trial, wrong reasoning, recovery, overnight recall and return to unfinished work',async t=>{
  const {api,save,s}=setup(t)
  const practice={topic,exam:true,minutes:5,lesson:{mode:'practice'}}
  const review={...practice,lesson:{mode:'review'}}
  assert.equal(api.guide(practice).action,'prepare')
  assert.equal(api.resume({topic}).version,0)
  function yesterday(v,data) {
    assert.equal(save(v,data).status,'saved')
    assert.equal(api.annotate({topic,version:v+1,expectedRevision:0,basis:'explicit',description:'模拟前一天',
      happened:new Date(Date.now()-27*3600000+v*60000).toISOString()}).status,'saved')
  }
  yesterday(0,{course,exercise:'首次诊断',assessment:{node:first.node,result:'incorrect',error:'concept'}})
  assert.equal(api.guide(practice).action,'workedExample')
  yesterday(1,{assistance:'hint',assessment:first,attempt:first.support})
  assert.equal(api.guide(practice).action,'fadeHints')
  yesterday(2,{exercise:'解释',assessment:first,attempt:first.support})
  assert.equal(api.guide(practice).action,'variation')
  yesterday(3,{exercise:'换情境',assessment:variant.assessment,attempt:first.support})
  assert.equal(save(4,{inProgress:true,attempt:'停在支路图',assistance:'hint'}).status,'saved')
  assert.equal(api.guide(practice).status,'resume_draft')
  const brief=api.guide(review)
  assert.equal(brief.action,'recall')
  assert.equal(brief.returnToDraft,5)
  assert.ok(brief.avoidRepeating.includes('换情境'))
  assert.ok(!JSON.stringify(brief).includes('停在支路图'))
  assert.equal(brief.evidence.support,undefined)
  const summary=(await practiceShortcut(s,'我复习到哪了？',topic)).text
  assert.match(summary,/已独立迁移/)
  assert.match(summary,/到期复习/)
  assert.match(summary,/考纲待核实/)
  assert.doesNotMatch(summary,/停在支路图|%/)
  assert.deepEqual(api.guide({...review,lesson:{mode:'review',candidate:{node:first.node,
    version:5,action:'recall',question:'接着原题求解',change:'改前提'}}}).issues,['include_context'])
  const answer={exercise:'隔天新问题',attempt:'今天的推理',assessment:{...first,probe:'recall',support:'今天的推理'}}
  assert.equal(save(5,{...answer,returnToDraft:2}).status,'verify_course')
  assert.equal(save(5,{...answer,returnToDraft:5,nextExercise:'换掉草稿'}).status,'verify_course')
  assert.equal(save(5,{...answer,returnToDraft:5}).status,'saved')
  const current=api.resume({topic})
  assert.equal(current.version,6)
  assert.equal(current.attempt,'停在支路图')
  assert.equal(current.assistance,'hint')
  assert.equal(api.review({topic}).entries[0].attempt,'今天的推理')
  assert.equal(api.guide({topic}).nodes[0].state,'retained')
  assert.equal(api.guide(review).status,'rest')
  assert.equal(save(6,{...answer,exercise:current.nextExercise}).status,'verify_course')
})
test('an independent syllabus identifies gaps, dependencies and untested objectives without inferring failure',async t=>{
  const {api,save,s}=setup(t)
  const sources=['notice','syllabus'].map(document=>({...source,document,locator:'第1页',
    opened:true,url:'https://example.sgcc.com.cn/'+document}))
  const requirements=[{name:'支路关系',locator:'第2页',source:1,nodes:['支路']},
    {name:'功率',locator:'第3页',source:1,nodes:[]}]
  const draft={scope,sources,requirements,nodes:[{name:'拓展'},...course.nodes]}
  const g=api.guide({topic,exam:true,draft})
  assert.equal(g.next,'参考方向')
  assert.deepEqual(g.coverage.unmapped,['功率'])
  assert.deepEqual(g.coverage.untested,['支路'])
  assert.deepEqual(g.coverage.blocked,[{node:'支路',requires:['参考方向']}])
  assert.equal(g.nodes.find(n=>n.name==='支路').scopeEvidence,'located')
  assert.equal(api.resume({topic}).version,0)
  for(const invalid of [{source:0},{nodes:['未知']},{nodes:['支路','支路']}]){
    assert.equal(guideInput.safeParse({topic,draft:{...draft,requirements:[{...requirements[0],...invalid}]}}).success,false)
  }
  const stale=api.guide({topic,exam:true,draft:{...draft,sources:[sources[0],{...sources[1],checked:'2020-01-01'}]}})
  assert.deepEqual(stale.coverage.provisional,['支路关系','功率'])
  assert.equal(stale.next,'拓展')
  assert.equal(save(0,{course:draft,assessment:first,attempt:first.support,exercise:'解释'}).status,'saved')
  save(1,{assessment:variant.assessment,attempt:first.support,exercise:'迁移'})
  const brief=api.guide({topic,lesson:{mode:'practice'}})
  assert.equal(brief.node,'支路')
  assert.equal(brief.preparation.requirements[0].locator,'第2页')
  const summary=(await practiceShortcut(s,'我复习到哪了',topic)).text
  assert.match(summary,/尚未纳入路线 · 功率/)
  assert.match(summary,/尚未验证 · 支路/)
})
test('withdraw only the given hint and never supply prepared explanations in practice',async t=>{
  const {api,save,s}=setup(t)
  const practice={topic,lesson:{mode:'practice'}}
  const explain={topic,lesson:{mode:'explain'}}
  const assessment={...first,assistedAt:'选方向',explanation:'合成讲解'}
  assert.equal(save(0,{course,attempt:first.support,assessment}).status,'verify_course')
  save(0,{course,attempt:first.support,assessment:{...first,result:'incorrect',error:'concept'}})
  save(1,{attempt:first.support,assessment,assistance:'hint'})
  const brief=api.guide(practice)
  assert.equal(brief.action,'fadeHints')
  assert.equal(brief.preparation.withdraw,'选方向')
  const summary=(await practiceShortcut(s,'我复习到哪了',topic)).text
  assert.match(summary,/上次用过提示/)
  assert.equal(summary.split(first.node).length,2)
  assert.equal(brief.preparation.prior.version,1)
  assert.ok(!JSON.stringify(brief).includes('合成讲解'))
  assert.equal(api.guide(explain).preparation.explanation,'合成讲解')
  save(2,{basis:'correction',assessment:{node:first.node,result:'uncertain',replaces:1}})
  assert.equal(api.guide(practice).preparation.prior,undefined)
  assert.equal(api.guide(explain).preparation.explanation,undefined)
})
test('public research, graph ordering, cold start and no implicit writes',t=>{
  const {api}=setup(t)
  assert.equal(api.guide({topic,exam:true}).research.queries.length,2)
  const g=api.guide({topic,exam:true,draft:course})
  assert.deepEqual(g.route,['参考方向','支路'])
  assert.deepEqual(g.sources.map(x=>x.tier),['primary','lead','recheck'])
  assert.deepEqual(g.research.missing,['notice','syllabus'])
  const notice={...course.sources[1],document:'notice',opened:true,locator:'合成样本第一段'}
  const syllabus={...notice,url:'https://example.sgcc.com.cn/syllabus.pdf',document:'syllabus'}
  const evidence=sources=>api.guide({topic,exam:true,draft:{...course,sources}}).research
  assert.deepEqual(evidence([notice,{...syllabus,opened:false}]).missing,['syllabus'])
  assert.deepEqual(evidence([notice,{...syllabus,kind:'academic'}]).missing,['syllabus'])
  assert.deepEqual(evidence([notice,{...syllabus,locator:undefined}]).missing,['syllabus'])
  assert.deepEqual(evidence([notice,{...syllabus,issue:'unreachable'}]).missing,['syllabus'])
  assert.deepEqual(evidence([notice,syllabus,{...syllabus,url:syllabus.url+'?v=2',issue:'conflict'}]).conflicts,['syllabus'])
  assert.equal(evidence([notice,syllabus]),undefined)
  const verify=api.guide({topic,exam:true,draft:{...course,sources:[notice,syllabus]}})
  assert.equal(verify.nodes[1].scopeEvidence,'located')
  assert.equal(verify.nodes[0].scopeEvidence,'provisional')
  const query=api.guide({topic:topic+' 我的笔记',exam:true}).research
  assert.ok(!JSON.stringify(query).includes('我的笔记'))
  assert.deepEqual(query.clarify,['year','degree'])
  assert.equal(api.resume({topic}).version,0)
  for(const requires of [['支路'],['缺课']])
    assert.throws(()=>guideInput.parse({topic,draft:{...course,nodes:[{name:'支路',requires}]}}))
})
test('temporary fatigue limits practice, current input overrides, and a correction removes the cap',t=>{
  const {s,api,save}=setup(t)
  save(0,{course})
  const user='我今天有点累'
  s.archive({policy:'record',conversationId:'fixture',sourceId:'energy',user,assistant:'知道了'})
  const {changes:[ref]}=s.profile.fromTurn('energy',user)
  const guide=overrides=>api.guide({topic,today:true,...overrides})
  assert.equal(guide().minutes,8)
  assert.equal(guide({energy:'normal',minutes:16}).minutes,16)
  assert.equal(s.profile.revise({...ref,action:'replace',text:'我今天状态不错'}).status,'saved')
  assert.equal(guide().minutes,25)
  assert.equal(guide({minutes:4}).minutes,4)
})
test('only a daily request uses an active time window and the current statement wins',t=>{
  const {s,api,save}=setup(t)
  save(0,{course})
  const user='我现在只有10分钟。'
  const sourceId='codex:session:1'
  s.archive({policy:'record',conversationId:'session',sourceId,user,assistant:'好的'})
  s.profile.fromTurn(sourceId,user)
  assert.equal(api.guide({topic}).minutes,25)
  assert.equal(api.guide({topic,today:true}).minutes,10)
  assert.equal(api.guide({topic,today:true,minutes:18}).minutes,18)
  const scoped=s.conversation({topicUid:s.objects.locate('learning',topic).uid})
  assert.equal(scoped.guide({topic,today:true}).minutes,25)
})
test('attempts adapt, correction re-locks dependent skill, agenda is aggregated and scope enforced',t=>{
  const {s,api,save}=setup(t)
  assert.equal(save(0,{course,assistance:'unknown',basis:'self_report'}).status,'saved')
  assert.deepEqual(api.resume({topic}).schedule.plan.route,['参考方向','支路'])
  const assessment={node:'参考方向',result:'correct'}
  assert.equal(save(1,{assessment,exercise:'题甲',assistance:'solution'}).status,'saved')
  assert.equal(api.guide({topic}).action,'workedExample')
  save(2,{assessment:{...assessment,probe:'explain',support:'测试记录'},exercise:'题乙'})
  assert.equal(api.guide({topic}).action,'variation')
  save(3,{assessment,exercise:'题乙'})
  assert.equal(api.guide({topic}).next,'参考方向')
  save(4,{assessment:{...assessment,probe:'transfer',support:'测试记录',change:'改变约束'},exercise:'变式丙'})
  assert.equal(api.guide({topic}).next,'支路')
  assert.equal(api.resume({topic}).schedule.plan.intervalDays,1)
  assert.equal(save(5,{basis:'correction',assessment:{...assessment,result:'incorrect',replaces:5}}).status,'saved')
  assert.equal(api.guide({topic}).next,'参考方向')
  assert.equal(save(6,{assessment:{...assessment,node:'无关'}}).status,'verify_course')
  assert.equal(api.resume({topic}).schedule.pending,null)
  assert.equal(save(6,{assessment:{...assessment,probe:'explain',support:'原记录里没有这段'}}).status,'verify_course')
  assert.equal(save(6,{assessment:{...assessment,probe:'transfer'},exercise:'只换数值'}).status,'verify_course')
  assert.equal(api.resume({topic}).schedule.plan.intervalDays,1)
  const due=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)
  for(let i=0;i<3;i++) s.daily.create({category:'task',title:'不返回标题'+i,due})
  const result=api.guide({topic,today:true})
  assert.equal(result.minutes,12)
  assert.equal(result.dueTasks,3)
  assert.ok(!JSON.stringify(result).includes('不返回标题'))
  assert.equal(api.guide({topic,energy:'low',minutes:5}).minutes,5)
  assert.equal(s.conversation({topicUid:'none'}).guide({topic}).status,'skipped')
  s.access.pause(true)
  assert.equal(api.guide({topic}).status,'skipped')
})
