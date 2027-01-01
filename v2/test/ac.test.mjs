import {test} from 'node:test'
import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {acPlan,acSource,acData,allAC} from '../src/core/ac.mjs'
import {solve,describe} from '../src/desk/alternating.mjs'
import {splitView} from '../src/modules/instrument.mjs'

const prompt='单相 RLC 串联电路，U=220 V，f=50 Hz，R=30 Ω，L=100 mH，C=50 μF。'
const p=acSource(prompt)
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,[a,b].join(' ≠ '))

test('series topology, units and complete original conditions are required',()=>{
  assert.deepEqual(p,{V:220,Hz:50,R:30,L:0.1,C:0.00005})
  assert.deepEqual(acSource('串联 RLC 0.22kV 0.05kHz 0.03kΩ 0.1H 50uF'),p)
  for(const text of [prompt+'并联',prompt+'改成 100 Hz',prompt.replace('100 mH','待求'),
    prompt.replace('电路','电路峰值'),prompt.replace('30 Ω','0 Ω'),prompt.replace('50 μF','-50 μF'),
    '三相'+prompt,'交流 220 V，50 Hz，30 Ω，100 mH'])assert.equal(acSource(text),undefined)
  for(const parts of ['','wave+wave','wave+script','curve','__proto__','tune+plot'])assert.equal(acPlan(parts),false)
  assert.equal(splitView('解释\nTK_VIEW phasor+derive',acData(prompt)).view,'phasor+derive')
  assert.equal(splitView('解释\nTK_VIEW wave',{}).view,undefined)
})

test('rotating projections agree with sinusoidal steady-state and rms across resonance',()=>{
  const start=solve(p,90)
  near(start.phaseDeg,47.066531389)
  near(start.ms,5)
  near(start.voltsAt,220*Math.SQRT2)
  near(start.ampsAt,Math.SQRT2*start.amps*start.pf)
  const tuned={...p,Hz:start.resonance}
  near(solve(tuned,90).phaseDeg,0)
  near(solve(tuned,90).amps,220/30)
  assert.ok(solve({...p,Hz:100},0).phaseDeg<0)
  const rl=acSource('RL串联 50Hz 30Ω 100mH 220V')
  const rc=acSource('RC串联 50Hz 30Ω 50μF 220V')
  assert.ok(solve(rl,0).ampsAt<0)
  assert.ok(solve(rc,0).ampsAt>0)
  for(const c of [rl,rc,p,tuned]){
    const samples=Array.from({length:360},(_,i)=>solve(c,i))
    near(Math.sqrt(samples.reduce((s,r)=>s+r.ampsAt**2,0)/360),samples[0].amps)
    near(samples.reduce((s,r)=>s+r.ampsAt*r.voltsAt,0)/360,c.R*samples[0].amps**2)
  }
})

test('project conversation requests views only, with scoped recomputation and replay',async t=>{
  const f=trial()
  t.after(()=>f.close())
  const {a,b,db}=f
  f.control.reply='对照变化。\nTK_VIEW '+allAC
  const first=await f.call('projectAsk',{project:a,head:0,since:0,text:prompt,canView:true})
  assert.equal(first.view.mode,'ac')
  const {step,...base}=first.view.snapshot
  const instrument={...base,index:90,before:{...p,Hz:solve(p,0).resonance},values:{...p,Hz:100}}
  const q={project:a,head:first.head,since:0,text:'刚刚为什么反过来了？',instrument}
  const packet=more=>db.projectMemory.snapshot({...q,...more}).data.experiment
  const result=describe(packet())
  const assisted={...instrument,before:p,values:instrument.before,shortcut:'resonance'}
  assert.equal(describe(packet({instrument:assisted})).shortcut,'resonance')
  assert.equal(packet({instrument:{...instrument,shortcut:'resonance'}}),undefined)
  assert.equal(packet({instrument:{...assisted,before:{...p,R:60}}}),undefined)
  assert.equal(result.previous.phaseDeg,0)
  const moved=describe(packet({instrument:{...instrument,sampleFrom:0}}))
  assert.equal(moved.cursorFrom.voltsAt,0)
  assert.equal(moved.cursorFrom.phaseDeg,moved.now.phaseDeg)
  assert.ok(moved.now.voltsAt>311)
  assert.ok(result.now.phaseDeg<0)
  assert.deepEqual(result.original,p)
  for(const extra of [{project:b,head:0},{fresh:true},{since:q.head},{instrument:{...instrument,values:{...p,L:0}}},
    {instrument:{...instrument,before:{...p,V:-20}}},{instrument:undefined}])assert.equal(packet(extra),undefined)
  f.control.reply='对照公式。\nTK_VIEW derive+wave'
  const next=await f.call('projectAsk',q)
  assert.deepEqual(next.view.snapshot,{...instrument,parts:'derive+wave',step:0})
  assert.doesNotMatch(db.projectMemory.history({project:a}).items[0].answer,/TK_VIEW/)
})
