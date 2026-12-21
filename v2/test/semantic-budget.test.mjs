import test from 'node:test'
import assert from 'node:assert/strict'
import {semanticBudget} from '../src/semantic-budget.mjs'

function fixture(){
  let time=0
  const budget=semanticBudget(()=>time)
  const spend=(target=false,ms=1,success=true)=>{
    const ticket=budget.begin(target)
    if(ticket.reason) return ticket.reason
    time+=ms
    return ticket.finish(success)
  }
  const update=(primary,secondary,extra={})=>budget.update({limitId:'codex',
    primary:{usedPercent:primary},secondary:{usedPercent:secondary},...extra})
  return {budget,spend,update,advance:ms=>{time+=ms}}
}
test('unknown allowance reserves a follow-up and recovers without timers',()=>{
  const {spend,advance}=fixture()
  assert.equal(spend().limit,3)
  assert.equal(spend().attempt,2)
  assert.equal(spend(),'reserved')
  assert.equal(spend(true).attempt,3)
  assert.equal(spend(true),'limit')
  advance(900000)
  assert.equal(spend().attempt,1)
})
test('both windows must be fresh for expansion and either can reduce the limit',()=>{
  const {spend,update,advance,budget}=fixture()
  update(20,undefined)
  assert.equal(spend().limit,3)
  update(undefined,70)
  assert.equal(spend().limit,5)
  advance(300000)
  assert.equal(spend(),'reserved')
  update(20,70)
  assert.equal(spend().limit,5)
  update(90,undefined)
  assert.equal(spend(true),'limit')
  update(undefined,99)
  budget.update({limitId:'other',primary:{usedPercent:5},secondary:{usedPercent:5}})
  assert.equal(spend(true),'quota')
  advance(900000)
  assert.equal(spend(true),'quota')
  update(92,15)
  assert.equal(spend(),'reserved')
  assert.equal(spend(true).limit,1)
})
test('a spending block survives sparse and malformed updates',()=>{
  const {spend,update}=fixture()
  update(0,0,{spendControlReached:true})
  update(0,0)
  assert.equal(spend(true),'quota')
  const clear={spendControlReached:false,rateLimitReachedType:null}
  update(null,null,clear)
  assert.equal(spend(true),'quota')
  update(1,2,clear)
  assert.equal(spend().limit,5)
})
test('slow classification pauses ordinary work and consecutive failures pause all work',()=>{
  const {budget,spend,update,advance}=fixture()
  update(1,10)
  const pending=budget.begin(false)
  assert.equal(spend(true),'busy')
  advance(16000)
  assert.equal(pending.finish(true).elapsedMs,16000)
  assert.equal(spend(),'cooldown')
  assert.equal(spend(true,1,false).attempt,2)
  advance(60000)
  assert.equal(spend(false,1,false).attempt,3)
  assert.equal(spend(true),'cooldown')
  advance(120000)
  assert.equal(spend(true).attempt,4)
})
