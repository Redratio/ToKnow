import test from 'node:test'
import assert from 'node:assert/strict'
import {offersFrom,renderOffers,evaluate} from '../src/core/offers.mjs'
import {instrumentData} from '../src/modules/instrument.mjs'

const q='甲厂 98.3 元，5 天；乙厂 90.1 元，4 天，另加运费 10.2 元。'
const goal='预算 100 元，交期 5 天'
const data={budget:100,days:5,rows:[['甲厂',98.3,0,5],['乙厂',90.1,10.2,4]]}
test('archive replays a quote at cent precision and recomputes trial constraints',()=>{
  const answer=renderOffers(q,data,goal)
  assert.deepEqual(offersFrom(q,answer),data)
  assert.deepEqual(evaluate(data,100,5).rows.map(r=>r.margin),[1.7,-0.3])
  const state={kind:'offers',budget:100.3,days:4}
  const trial=instrumentData(answer,state,q)
  assert.deepEqual(trial.rows.map(r=>[r.margin,r.slack]),[[2,-1],[0,0]])
  assert.deepEqual(trial.original,[100,5])
  assert.equal(instrumentData(answer,state,'其他项目'),undefined)
  assert.equal(evaluate(data,0,4),undefined)
})
test('incomparable gaps stay visible, dominated options drop out, ties survive',()=>{
  const o={...data,rows:[['甲厂',960,0,6],['乙厂',990,0,5],['丙厂',930,80,4],['丁厂',1010,0,4]]}
  assert.equal(evaluate(o,1000,5).tradeoffs,undefined)
  assert.deepEqual(evaluate(o,1000,4).tradeoffs,[
    {name:'乙厂',extraBudget:0,extraDays:1},{name:'丙厂',extraBudget:10,extraDays:0},{name:'丁厂',extraBudget:10,extraDays:0}])
})

test('reject invented costs, missing supplier, mistaken units, stale limits and tampered totals',()=>{
  for(const prompt of [q+'丙厂 95 元，3 天。',q.replace('另加运费','优惠'),q.replace('元','美元'),q.replace('4 天','3 天'),q.replace('10.2','10.3')])
    assert.equal(renderOffers(prompt,data,goal),undefined)
  assert.equal(renderOffers(q,data,q),undefined)
  assert.equal(renderOffers(q,{...data,budget:98.3},q+goal),undefined)
  assert.equal(offersFrom(q,renderOffers(q,data,goal).replace('100.3','99.3')),undefined)
})
