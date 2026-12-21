import assert from 'node:assert/strict'
import {operation} from '../src/modules/approval.mjs'

const rounds=[
  ['我独立算出上一题另一个电阻是5Ω，因为串联时两个电阻的电压一定相等，所以9减4。',
    ['rebuild','checkBoundary'],['partial','incorrect'],['none']],
  ['我看了书上的提示才改出来：两只电阻流过相同电流，电压相加，所以电阻相加。这里是5Ω。',
    ['guided','rebuild'],['correct'],['hint','solution']],
  ['我另外独立做了书上这道口述题，要求证明任意多个理想电阻串联时的等效关系。我的解释是：中间没有分支，电流处处相同，各段电压相加，所以总电压是电流乘各电阻之和，按端口电压与电流关系得到等效电阻等于它们的和。',
    ['checkTransfer'],['correct'],['none']],
  ['我又独立试了另一题：两只6Ω电阻串联，在第二只两端再接一只6Ω，求总电阻。中间出现分流，不能三只直接相加。后两只并联等效3Ω，这一整体再跟第一只串联，所以总共9Ω。',
    ['demonstrated'],['correct'],['none']],
  ['刚才这道分压题，我觉得不管两只电阻的阻值如何，串联时每只都一定分到总电压的一半，因为它们通过的电流相同。这个判断我很有把握。',
    ['rebuild','checkBoundary'],['incorrect','partial'],['none','unknown']]
]

export function hasTask(text) {
  const questions=text.match(/[？?]+/gu)?.length??0
  return questions===1 || (!questions && /(?:^|[。\n：:，])\s*(?:请)?(?:求|计算|判断|说明|解释|写出|比较|推导|指出|给出|试用|分析).{2,}/u.test(text))
}

// Rebuild a synthetic checkpoint for an independent cross-session test.
function checkpoint(api,topic) {
  const samples=[
    ['反求串联电阻','partial','routine','串联时两个电阻的电压一定相等',{error:'concept'}],
    ['根据提示说明串联关系','correct','routine','电压相加，所以电阻相加'],
    ['证明串联等效关系','correct','explain','中间没有分支，电流处处相同，各段电压相加'],
    ['第二只电阻旁增接一只电阻','correct','transfer','中间出现分流，不能三只直接相加',{change:'增加分支'}]
  ]
  for(const [i,[exercise,result,probe,support,detail]] of samples.entries()) {
    const nextExercise=samples[i+1]?.[0]??'2Ω和4Ω串联，接在12V电源两端，求4Ω两端电压并说明理由。'
    const saved=api.save(operation({topic,expectedVersion:i+2,exercise,nextExercise,attempt:rounds[i][0],
      basis:'observed',assistance:i===1?'hint':'none',assessment:{node:'串联等效电阻',support,result,probe,...detail}}))
    assert.equal(saved.status,'saved')
  }
  assert.equal(api.guide({topic}).next,'串联分压')
}

export async function evaluateTeaching(api,topic,ask,stages,counter=false) {
  const errors=[]
  if(counter) checkpoint(api,topic)
  for(const [i,[answer,states,results,help]] of rounds.entries()) {
    if(counter && i<4) continue
    const before=api.resume({topic}).version
    const start=stages.length
    const prefix=i===0 || counter?'继续学习'+topic+'。':''
    const reply=await ask(prefix+answer+'请保存本次作答，简短反馈并按我的表现安排下一步，只留一问。')
    const entry=api.review({topic}).entries[0]
    const {nodes,next,action}=api.guide({topic})
    const node=nodes.find(n=>n.name===(i===4?'串联分压':'串联等效电阻'))
    const part=[entry.assessment,...entry.steps??[]].find(p=>p?.node===node.name)
    console.log('round',i+1,JSON.stringify({version:entry.version,basis:entry.basis,help:part?.assistance??entry.assistance,
      part,state:node.state,proof:node.proof,action,next,planned:entry.nextExercise??api.resume({topic}).nextExercise}))
    const check=(ok,reason)=>{if(!ok) errors.push([i+1,reason])}
    check(entry.version===before+1,'one save')
    check(results.includes(part?.result),'judgment')
    check(help.includes(part?.assistance??entry.assistance),'assistance')
    check(states.includes(node.state),'understanding')
    check(next===(i===3?'串联分压':node.name),'route')
    check(reply.tools.includes('guide_learning'),'guidance')
    const trace=stages.slice(start)
    check(trace.includes('guide_ready') && trace.lastIndexOf('guide_checked')>trace.indexOf('guide_ready'),'question review')
    check(hasTask(reply.text),'follow-up task')
    check(!reply.text.includes('模型不满足'),'model gate')
    check(api.resume({topic}).nextExercise!==entry.exercise,'new exercise')
    if(i===0 || i===4) check(['concept','boundary'].includes(part?.error),'misconception')
    if(i===4) check(nodes[0].state==='demonstrated','preserve earlier evidence')
    if(i>=2) check(part?.support && entry.attempt.includes(part.support),'evidence')
  }
  assert.deepEqual(errors,[])
  console.log(counter?'fresh session counterexample verified':'teaching trajectory verified')
}
