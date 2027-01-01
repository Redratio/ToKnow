import {test} from 'node:test'
import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {series,plan} from '../src/core/series.mjs'
import {sheetData as source,splitView} from '../src/modules/instrument.mjs'
import {analyze} from '../src/desk/statistics.mjs'
const sheetData=text=>analyze(source(text))

const prompt='给我标出偏离直线的点\n电流(A),电压(V)\n1,2\n2,4\n3,11\n4,8\n5,10'
test('compose only supported components from complete user series',()=>{
  assert.deepEqual(sheetData(prompt).fit.largest,[3])
  assert.equal(sheetData('数据：3、8、4、5').summary.median,4.5)
  assert.deepEqual(series('时间\t数量\n1\t2\n2\t3\n3\t4').rows[1],[2,3])
  for(const text of ['考了 1,2,3 分',prompt+'\n6,',prompt+'\n'+prompt,'数据：1,2,Infinity','数据：'+Array(65).fill(1).join(',')])assert.equal(series(text),undefined)
  const constant=sheetData('x,y\n1,2\n1,3\n1,4')
  assert.equal(constant.fit,undefined)
  for(const parts of ['fit','plot+plot','__proto__','plot+script','table+fit'])assert.equal(plan(parts,false),undefined)
  assert.deepEqual(splitView('解释\nTK_VIEW table+plot',constant),{raw:'解释',view:'table+plot'})
  assert.equal(splitView('解释\nTK_VIEW fit',constant).view,undefined)
  assert.equal(splitView('解释\nTK_VIEW curve',constant).view,undefined)
})
test('sheet belongs to its saved project question, recalculates edits and respects boundaries',async t=>{
  const f=trial()
  t.after(()=>f.close())
  const {a,b,db}=f
  f.control.reply='看第三行。\nTK_VIEW plot+fit+table'
  const r=await f.call('projectAsk',{project:a,since:0,head:0,text:prompt,canView:true})
  assert.equal(r.view.mode,'sheet')
  assert.equal(r.view.turn,db.projectMemory.history({project:a}).items[0].uid)
  const {step,...state}=r.view.snapshot
  const instrument={...state,index:2,edits:[[2,6]]}
  const q={project:a,since:0,head:r.head,text:'现在呢？',instrument}
  const packet=more=>analyze(db.projectMemory.snapshot({...q,...more}).data.experiment)
  assert.equal(packet().fit.peak,0)
  assert.equal(packet().selected,3)
  assert.deepEqual(packet().changes,[[3,11,6]])
  for(const more of [{project:b,head:0},{fresh:true},{since:r.head},{instrument:{...instrument,index:6}},{instrument:{...instrument,edits:[[2,5],[2,6]]}}])
    assert.equal(packet(more),undefined)
  f.control.reply='试改后的统计。\nTK_VIEW summary'
  const next=await f.call('projectAsk',q)
  assert.deepEqual(next.view.snapshot,{...instrument,step:0,parts:'summary'})
})
