import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {connectDatabase} from '../src/db/database.mjs'
import {services} from '../src/store.mjs'
import {operation} from '../src/modules/approval.mjs'

// Seed only the historical revision index. Measures guidance, not import or grading.
const n=Number(process.argv[2]??10000)
assert.ok(Number.isSafeInteger(n) && n>=100 && n<=100000)
const root=mkdtempSync(join(tmpdir(),'tk-review-bench-'))
const db=connectDatabase(root,'bench',()=>{})
const store=services(db)
const topic='国家电网二批电工类考试',node='合成节点'
try {
  const initial={topic,expectedVersion:0,attempt:'合成依据',basis:'observed',assistance:'none',
    nextExercise:'后续练习',exercise:'首次解释',assessment:{node,result:'correct',probe:'explain',support:'合成依据'}}
  assert.equal(store.save(operation({...initial,course:{scope:'合成',nodes:[{name:node}],sources:[]}})).status,'saved')
  assert.equal(store.save(operation({...initial,expectedVersion:1,exercise:'迁移练习',
    assessment:{...initial.assessment,probe:'transfer',change:'条件变化'}})).status,'saved')
  db.transaction(()=>{
    const insert=db.sql('INSERT INTO revisions(topic,version,request_id,source_id,payload) VALUES(?,?,?,?,?)')
    for(let i=3;i<=n;i++) {
      const id='bench-'+i
      insert.run(topic,i,id,id,JSON.stringify({...initial,expectedVersion:i-1,exercise:'普通练习'+i,
        assessment:{...initial.assessment,probe:'routine'}}))
    }
  })
  const api=store.conversation(),runs=[]
  let coldMs
  for(let i=0;i<11;i++) {
    const start=performance.now()
    const plan=api.guide({topic})
    if(!i) coldMs=+(performance.now()-start).toFixed(1)
    if(i) runs.push(performance.now()-start)
    assert.equal(plan.nodes[0].state,'demonstrated')
    assert.deepEqual(plan.nodes[0].evidence,[n,1,2])
  }
  runs.sort((a,b)=>a-b)
  console.log(JSON.stringify({attempts:n,coldMs,medianMs:+((runs[4]+runs[5])/2).toFixed(2),maxMs:+runs.at(-1).toFixed(2)}))
} finally {store.close();rmSync(root,{recursive:true,force:true,maxRetries:5})}
