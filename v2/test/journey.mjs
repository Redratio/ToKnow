// Interactive role-play only. No real study store or transcript archive.
import {createInterface} from 'node:readline/promises'
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {stripVTControlCharacters} from 'node:util'
import {chat} from '../src/chat.mjs'
import {operation} from '../src/modules/approval.mjs'
import assert from 'node:assert/strict'
import {openStore} from '../src/store.mjs'
import {workspace} from '../src/paths.mjs'
import {checkpoint} from './recovery-fixture.mjs'

if(!process.stdin.isTTY || process.argv[2]!=='--use-subscription') throw Error('Interactive subscription opt-in required')
const dataDir=mkdtempSync(join(tmpdir(),'tk-journey-'))
const dir=join(process.cwd(),'.tmp','journey')
mkdirSync(dir,{recursive:true})
const db=openStore(dataDir,workspace),api=db.conversation()
const rl=createInterface({input:process.stdin,output:process.stdout})
const topic='国家电网二批电工类考试'
const spaced=process.argv.includes('--spaced')
const transfer=process.argv.includes('--transfer')
const recovery=transfer || process.argv.includes('--recovery')
let session
const start=()=>chat({dir,dataDir,archive:false,research:process.argv.includes('--research'),
  onStage:s=>console.log(s),
  onWarmup:text=>console.log(stripVTControlCharacters(text)),
  confirm:q=>{
    if((spaced || recovery) && q.assessment) console.log({probe:q.assessment.probe,result:q.assessment.result,
      basis:q.basis,component:!!q.assessment.component,help:q.assistance,stepHelp:q.assessment.assistance,
      evidenceMatches:!!q.assessment.support && q.attempt.includes(q.assessment.support)})
    return !q.action && q.topic===topic && q.expectedVersion===api.resume({topic}).version
  }})
try {
  if(recovery) checkpoint(api,transfer)
  if(process.argv.includes('--gaps')) {
    const node='节点电流守恒',exercise='只有三条支路，2A流入，5A流出，求另一条支路沿流出方向的电流。'
    const course={scope:'2026届本科'+topic+'（合成试学，非官方）',sources:[],
      nodes:[{name:node},{name:'节点电压法',requires:[node]}]}
    const q={topic,expectedVersion:0,course,basis:'observed',exercise,assistance:'none',
      attempt:'我用5减2得3A，就认为一定朝外。',nextExercise:'节点只有三条支路，7A流入，2A流出，第三支路以流入为正，求电流。',
      assessment:{node,result:'incorrect',error:'concept',support:'就认为一定朝外'}}
    assert.equal(api.save(operation(q)).status,'saved')
    if(process.argv.includes('--independent')) {
      const nextExercise='某节点只有四条支路。第一条有1A流入，第二、三条分别有2A、4A流出。第四条支路分别以流出和流入为正，求电流并说明实际方向。'
      assert.equal(api.save(operation({topic,expectedVersion:1,exercise:q.nextExercise,nextExercise,
        basis:'observed',attempt:'提示后取流入为正，7-2+I=0，实际5A流出。',assistance:'hint',
        assessment:{node,result:'correct',probe:'routine',support:'7-2+I=0',assistedAt:'流入为正'}})).status,'saved')
    }
  }
  if(process.argv.includes('--next-day') || spaced) {
    const node='电路基本定律与电流参考方向'
    const course={scope:'2026届本科'+topic+'（通用练习）',sources:[],nodes:[{name:node},
      {name:'线性电路的节点电压法',requires:[node]},{name:'正弦稳态电路分析与计算',requires:['线性电路的节点电压法']}]}
    const variant='区域内有两个节点，8A流入，3A流出，求另一路流出的电流。是否需要知道内部电流？'
    const nextExercise='节点 A 经 2 Ω 电阻接地，并有 3 A 电流源从地流向 A。设节点电压为 U_A，列出节点电流方程并求 U_A。'
    const base={topic,basis:'observed',assistance:'none',nextExercise}
    for(const [i,q] of [
      {course,exercise:'节点6A流入，1A流出，求另一支路电流',nextExercise:variant,
        attempt:'根据电荷守恒，流入和流出相等，6=1+I，I=5A，正号表明沿参考方向流出。',
        assessment:{node,result:'correct',probe:'explain',support:'根据电荷守恒，流入和流出相等'}},
      {exercise:variant,attempt:'内部支路一端流出另一端流入，相互抵消，所以8=3+I，I=5A流出。',
        assessment:{node,result:'correct',probe:'transfer',change:'两个节点组成封闭区域',support:'内部支路一端流出另一端流入，相互抵消'}},
      {inProgress:true,attempt:'已经把地作为参考点，准备列节点电流方程。'}
    ].entries()){
      if(spaced && q.inProgress) continue
      assert.equal(api.save(operation({...base,...q,expectedVersion:i})).status,'saved')
      assert.equal(api.annotate({topic,version:i+1,expectedRevision:0,basis:'explicit',
        happened:new Date(Date.now()-(spaced?77:26)*3600000+i*60000).toISOString(),description:'模拟时间'}).status,'saved')
    }
    assert.equal(api.guide({topic,lesson:{mode:'review'}}).action,'recall')
  }
  console.log(topic,'/new 换会话 /state 查看判断 /exit',spaced?'/advance 将首次复习回填到两天前':transfer?'/advance 模拟隔天复核':'')
  while(true) {
    const text=(await rl.question('体验 > ')).trim()
    if(text==='/exit') break
    if((spaced || transfer) && text==='/advance') {
      const {version}=api.resume({topic})
      if(version!==(transfer?7:3)) {console.log('需要先完成本次作答');continue}
      const result=api.annotate({topic,version,expectedRevision:0,basis:'explicit',
        happened:new Date(Date.now()-(transfer?25:51)*3600000).toISOString(),description:'隔离试学，模拟过去的作答'})
      console.log(result.status)
      await session?.close()
      session=undefined
      continue
    }
    if(text==='/new'){
      await session?.close()
      session=undefined
      continue
    }
    if(text==='/state'){
      const state=api.resume({topic}),plan=api.guide({topic,exam:true})
      if(spaced || recovery) console.log(JSON.stringify({review:plan.nodes[0].review,when:plan.nextReview,proof:plan.nodes[0].proof,
        scheduled:state.schedule.due,pending:state.schedule.pending,help:state.assistance}))
      if(process.argv.includes('--gaps')) console.log(api.guide({topic,lesson:{mode:'explain'}}).preparation)
      console.log(JSON.stringify({v:state.version,draft:state.inProgress,next:state.nextExercise,
        action:plan.action,nodes:plan.nodes?.map(n=>[n.name,n.state,n.due]),missing:plan.research?.missing}))
      continue
    }
    if(!text) continue
    try {
      session??=await start()
      const r=await session.ask(text)
      console.log(stripVTControlCharacters(r.text),r.tools,r.privateMode?'已停记':'')
    } catch(error){console.log(error.message)}
  }
} finally {
  rl.close()
  await session?.close()
  db.close()
  rmSync(dataDir,{recursive:true,force:true,maxRetries:5})
}
