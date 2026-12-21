import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {openStore} from '../src/store.mjs'
import {readDatabase} from '../src/maintenance/check.mjs'
import {databaseName} from '../src/db/database.mjs'

const root=mkdtempSync(join(tmpdir(),'toknow-reminder-scale-'))
const store=openStore(root,'probe')
const base=new Date(2030,3,4,12).getTime()
try {
  for(let i=1;i<=5000;i++) {
    const when=new Date(base+i*60000).toISOString()
    store.daily.create({category:'task',title:'样本'+i,remindAt:when,due:when})
  }
  const db=readDatabase(join(root,'probe',databaseName))
  try {
    const plan=db.prepare('EXPLAIN QUERY PLAN SELECT wake FROM reminders WHERE wake IS NOT NULL ORDER BY wake LIMIT 1').all()
    assert.match(JSON.stringify(plan),/reminders_next/)
    const durations=[]
    for(let i=0;i<1050;i++) {
      const start=performance.now()
      const ticket=store.attention.take(base)
      if(i>=50) durations.push(performance.now()-start)
      assert.equal(ticket,undefined)
    }
    durations.sort((a,b)=>a-b)
    assert.equal(store.attention.next(),base+60000)
    console.log(JSON.stringify({platform:process.platform,node:process.version,pending:5000,samples:1000,
      probeP95ms:+durations[949].toFixed(5),query:plan.map(p=>p.detail)},null,2))
  } finally {db.close()}
} finally {
  store.close()
  rmSync(root,{recursive:true,force:true,maxRetries:5})
}
