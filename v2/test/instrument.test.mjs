import {test} from 'node:test'
import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {instrument,instrumentData,splitView} from '../src/modules/instrument.mjs'

const formula='\\[\\frac{U_A-18}{3}+\\frac{U_A}{6}=2\\]'
const controls={kind:'balance',v:1,plot:false,step:-5,trace:[['reverse',10,-10],['adjust',-10,-5]]}

test('only eligible project context supplies readings and the action binds to its source',async t=>{
  const f=trial()
  t.after(()=>f.close())
  const {db,a,b}=f
  const seed={project:a,text:'节点电压',head:0,since:0}
  db.projectMemory.commit(db.projectMemory.snapshot(seed),seed.text,formula)
  const {head,items}=db.projectMemory.history({project:a})
  const turn=items[0].uid
  const query={...seed,head,text:'把前面几次变化画出来',instrument:{...controls,turn}}
  const packet=q=>db.projectMemory.snapshot({...query,...q}).data.experiment
  assert.deepEqual(packet({}).now,{amps:-1,volts:10})
  assert.equal(packet({fresh:true}),undefined)
  assert.equal(packet({since:head}),undefined)
  assert.equal(packet({project:b,head:0}),undefined)
  assert.equal(packet({instrument:undefined}),undefined)
  assert.equal(packet({instrument:undefined,canView:true}).view,'available')
  assert.equal(packet({instrument:{kind:'figure',turn,v:1,index:1,step:2}}).zoomPercent,200)
  f.control.reply='可以比较三次读数。\nTK_VIEW curve'
  const result=await f.call('projectAsk',query)
  assert.deepEqual(result.view,{mode:'curve',turn,snapshot:{...query.instrument,index:0}})
  assert.equal(db.projectMemory.history({project:a}).items[0].answer,'可以比较三次读数。')
  db.projectMemory.decide({project:a,head:result.head,text:'改用另一套练习'})
  assert.equal(packet({head:db.projectMemory.history({project:a}).head}),undefined)
})

test('instrument ignores discontinuities, arbitrary readings and malformed view instructions',()=>{
  const args={...controls,turn:'e204a1d1-357c-481e-906e-c839188ebada'}
  assert.ok(instrument.safeParse(args).success)
  for(const patch of [{v:0},{step:21},{volts:7},{trace:Array(6).fill(['adjust',1,2])},{trace:[['eval',0,1]]}]){
    assert.ok(!instrument.safeParse({...args,...patch}).success)
  }
  for(const trace of [[['reverse',10,-5]],[['reset',10,-5]],[['adjust',1,2],['adjust',3,-5]],[['adjust',0,3]]]){
    assert.equal(instrumentData(formula,{...args,trace}),undefined)
  }
  const data=instrumentData(formula,args)
  assert.equal(splitView('解释\nTK_VIEW circuit',data).view,'circuit')
  assert.equal(splitView('解释\nTK_VIEW curve',undefined).view,undefined)
  for(const raw of ['解释\nTK_VIEW script','解释\nTK_VIEW curve\nTK_VIEW circuit','解释\nTK_VIEW curve\n继续','TK_VIEW curve']){
    assert.equal(splitView(raw,data).view,undefined)
  }
})
