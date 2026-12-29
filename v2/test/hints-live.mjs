import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {expandProject,projectHints} from '../src/desk/project-hints.mjs'
import {semanticBudget} from '../src/semantic-budget.mjs'
if(process.argv[2]!=='--use-subscription')throw Error('Explicit --use-subscription required')
const f=trial()
try{
  f.db.deskState.setMode('smart')
  const budget=semanticBudget()
  let hits=0
  for(const [clue,name] of [['CV投递','简历优化'],['交流电的起伏曲线','波形分析']]){
    const id=f.db.projects.create({kind:'project',name}).uid
    assert.equal(f.db.projectBridge.suggest(clue).items.length,0)
    const start=performance.now()
    let state='not called'
    const r=await projectHints(f.db,clue,async packet=>{
      assert.deepEqual(packet,{clue})
      state='unavailable'
      const result=await expandProject(packet)
      state='returned'
      return result
    },budget,()=>false)
    const hit=r.items?.[0]?.uid===id&&r.suggested
    console.log(clue,state,Math.round(performance.now()-start),'ms','first',!!hit,'candidates',r.items?.length)
    if(hit)hits++
  }
  console.log('top results',hits,'/ 2')
}finally{await f.close()}
