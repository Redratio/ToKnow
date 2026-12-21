import test from 'node:test'
import assert from 'node:assert/strict'
import {understanding,teaching} from '../src/modules/understanding.mjs'
import {hasTask} from './teaching-rounds.mjs'

test('teaching probe accepts an imperative task without accepting a progress report alone',()=>{
  assert.equal(hasTask('已保存。求A、C两端的等效电阻，并说明计算依据。'),true)
  assert.equal(hasTask('电流相同吗？请说明理由。'),true)
  assert.equal(hasTask('仅记录为解释正确。下一步练习。'),false)
  assert.equal(hasTask('甲？乙？'),false)
})

const day=86400000
const now=Date.parse('2026-09-01T00:00:00Z')
function entry(version,probe,exercise,hours=0,fields={},assessment={}) {
  return {version,created_at:new Date(now+hours*3600000).toISOString(),payload:JSON.stringify({
    basis:'observed',assistance:'none',exercise,...fields,
    assessment:{result:'correct',probe,support:'合成依据',change:'反向求解',...assessment}})}
}
const reason=entry(1,'explain','题目 2.5 Ω？')
const transfer=entry(2,'transfer','改变未知量')
const state=(...rows)=>understanding(rows,now+day*2)

test('subsecond clock skew cannot add a full review day',()=>{
  const row=entry(1,'routine','样本')
  row.created_at=new Date(now+2).toISOString()
  assert.equal(understanding([row],now).reviewAt,new Date(now+day).toISOString())
})

test('routine repetition, copied explanations and number swaps do not establish transfer',()=>{
  assert.equal(state(entry(2,'routine','B'),entry(1,'routine','A')).state,'checkReason')
  assert.equal(state(entry(2,'transfer','题目 4 Ω!'),reason).state,'checkTransfer')
  assert.equal(state(entry(3,'transfer','变式 4'),entry(2,'routine','变式 5',0,{assistance:'hint'}),reason).state,'checkTransfer')
  assert.equal(state(transfer,entry(1,'explain',null,0,{basis:'self_report'})).state,'checkReason')
  assert.equal(state(transfer,entry(1,'explain',null,0,{assistance:'solution'})).state,'checkReason')
  assert.equal(state(transfer,entry(1,'explain',null)).state,'demonstrated')
  assert.equal(state(transfer,entry(1,'explain',null,0,{}, {support:undefined})).state,'checkReason')
})
test('later recall must be unaided, distinct and sufficiently separated',()=>{
  assert.equal(state(entry(3,'recall','新情境',23),transfer,reason).state,'demonstrated')
  assert.equal(state(entry(3,'recall','改变未知量',26),transfer,reason).state,'demonstrated')
  const late=entry(3,'recall','新情境',25)
  assert.equal(state(late,entry(4,'routine','新情境',5),transfer,reason).state,'demonstrated')
  assert.equal(state({...late,happened:now+1000},transfer,reason).state,'demonstrated')
  const success=state(late,transfer,reason)
  assert.equal(success.state,'retained')
  assert.deepEqual(success.proof.map(x=>x.version),[1,2,3])
  assert.equal(success.due,false)
  assert.equal(state(late,entry(4,'routine','提示',19,{assistance:'hint'}),transfer,reason).state,'checkTransfer')
})
test('a slip prompts self-check while a boundary error invalidates prior reasoning',()=>{
  const miss=error=>entry(3,'routine','新任务',2,{}, {error,result:'partial'})
  assert.equal(state(miss('slip'),transfer,reason).state,'checkStep')
  assert.equal(state(miss('boundary'),transfer,reason).state,'checkBoundary')
  assert.deepEqual(state(miss('concept'),transfer,reason).proof,[])
  assert.equal(teaching('explain',8).format,'oneQuestion')
  assert.equal(teaching('rest',0),undefined)
})
