import assert from 'node:assert/strict'
import {operation} from '../src/modules/approval.mjs'

// Reconstruct the synthetic checkpoint, never a learner's actual history.
export const topic='国家电网二批电工类考试'
export const node='电路基本定律与电流参考方向',next='线性电路的节点电压法'
export const question='某装置的一个封闭区域边界上只有两条电流通道，测得一条有 2 A 流入，另一条有 2 A 流出；同一时间内，另一个测量结果表明该区域内的总净电荷持续增加。这些描述能否同时成立？请说明理由；若不能，指出需要重新核查哪些条件或测量。'
export const transferQuestion='某封闭区域内始终保有 6 μC 的总净电荷，在整个观测时段保持不变。边界上只有三条电流通道：第一条有 3 A 流入，第二条有 5 A 流出，第三条电流 i 的参考方向取流入。能否在该时段令边界电流的代数和为零？求 i，并说明其实际方向及判断依据。'
export function checkpoint(api,explained=false) {
  const course={scope:'合成试学',sources:[],nodes:[{name:node},{name:next,requires:[node]}]}
  const boundary='4 A 流入区域，1 A 流出区域，第三条电流参考方向取流出。净电荷每秒增加 1 C。能否直接令流出区域的电流代数和为零？'
  const rows=[
    [104,'节点6A流入，1A流出，求另一支路电流','根据电荷守恒，流入和流出相等','explain'],
    [103,'区域内有两个节点，8A流入，3A流出，求另一路流出的电流。是否需要知道内部电流？','内部支路一端流出另一端流入，相互抵消','transfer'],
    [77,'电流参考方向都取离开节点，已知第一条为负，求第三条并解释实际方向。','负号只是和参考方向相反','recall'],
    [28,boundary,'KCL 不管什么情况都成立。4=1+i，所以 i=3A。','recall'],
    [27,boundary,'流入减流出要等于电荷增加率，4-1-i=1，所以 i=2A 流出。','explain']
  ]
  if(explained) {
    for(const row of rows) row[0]+=24
    rows.push([26,question,'区域电荷的增加率等于流入减流出，两者一样就没有净流入，不可能还在积累。','explain'])
  }
  for(const [i,[hours,exercise,attempt,probe]] of rows.entries()) {
    const assessment={node,result:'correct',probe,support:attempt}
    if(i===1) assessment.change='两个节点组成封闭区域'
    if(i===3) Object.assign(assessment,{result:'incorrect',error:'boundary'})
    if(i===4) assessment.assistedAt='检查电荷增加项'
    assert.equal(api.save(operation({topic,expectedVersion:i,basis:'observed',assistance:i===4?'hint':'none',
      course:i?undefined:course,exercise,assessment,attempt,nextExercise:rows[i+1]?.[1]??(explained?transferQuestion:question)})).status,'saved')
    assert.equal(api.annotate({topic,version:i+1,expectedRevision:0,basis:'explicit',
      happened:new Date(Date.now()-hours*3600000).toISOString(),description:'合成试学'}).status,'saved')
  }
  assert.equal(api.guide({topic}).action,explained?'variation':'fadeHints')
}
