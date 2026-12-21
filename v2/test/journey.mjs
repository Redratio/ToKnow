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

if(!process.stdin.isTTY || process.argv[2]!=='--use-subscription') throw Error('Interactive subscription opt-in required')
const dataDir=mkdtempSync(join(tmpdir(),'tk-journey-'))
const dir=join(process.cwd(),'.tmp','journey')
mkdirSync(dir,{recursive:true})
const db=openStore(dataDir,workspace),api=db.conversation()
const rl=createInterface({input:process.stdin,output:process.stdout})
const topic='国家电网二批电工类考试'
let session
const start=()=>chat({dir,dataDir,archive:false,research:process.argv.includes('--research'),
  onStage:s=>console.log(s),
  confirm:q=>!q.action && q.topic===topic && q.expectedVersion===api.resume({topic}).version})
try {
  if(process.argv.includes('--next-day')) {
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
      assert.equal(api.save(operation({...base,...q,expectedVersion:i})).status,'saved')
      assert.equal(api.annotate({topic,version:i+1,expectedRevision:0,basis:'explicit',
        happened:new Date(Date.now()-26*3600000+i*60000).toISOString(),description:'模拟时间'}).status,'saved')
    }
    assert.equal(api.guide({topic,lesson:{mode:'review'}}).action,'recall')
  }
  console.log(topic,'/new 换会话 /state 查看判断 /exit')
  while(true) {
    const text=(await rl.question('体验 > ')).trim()
    if(text==='/exit') break
    if(text==='/new'){
      await session?.close()
      session=undefined
      continue
    }
    if(text==='/state'){
      const state=api.resume({topic}),plan=api.guide({topic,exam:true})
      console.log(JSON.stringify({v:state.version,draft:state.inProgress,next:state.nextExercise,
        action:plan.action,nodes:plan.nodes?.map(n=>[n.name,n.state,n.due]),missing:plan.research?.missing}))
      continue
    }
    if(!text) continue
    try {
      session??=await start()
      const r=await session.ask(text)
      console.log(stripVTControlCharacters(r.text),r.tools)
    } catch(error){console.log(error.message)}
  }
} finally {
  rl.close()
  await session?.close()
  db.close()
  rmSync(dataDir,{recursive:true,force:true,maxRetries:5})
}
