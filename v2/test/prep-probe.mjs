import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {openStore} from '../src/store.mjs'
import {operation} from '../src/modules/approval.mjs'
import {launchPrep} from '../src/prep-launch.mjs'

if(process.argv[2]!=='--use-subscription') throw Error('Requires --use-subscription')
const dir=mkdtempSync(join(tmpdir(),'tk-prep-'))
const topic='国家电网二批电工类考试',name='直流电路节点电流守恒与参考方向'
let db=openStore(dir,'demo')
try {
  assert.equal(db.save(operation({topic,expectedVersion:0,basis:'observed',assistance:'hint',
    course:{scope:'合成试学',nodes:[{name}],sources:[]},attempt:'流入取正，流出取负。',exercise:'节点电流的符号如何规定？',
    assessment:{node:name,result:'correct',support:'流入取正',assistedAt:'选择正方向'},
    nextExercise:'求第三条支路的电流。'})).status,'saved')
  assert.equal(await launchPrep(db,dir,'demo',topic,s=>console.log('stage',s)),'queued')
  db.close()
  db=openStore(dir,'demo')
  let status
  for(let i=0;i<130;i++) {
    const item=db.prep.read(topic)
    if(status!==item.status) console.log(status=item.status)
    if(!['queued','running'].includes(status)) break
    await wait(2000)
  }
  if(status==='quota') {
    console.log('Quota guard active. Live generation not verified.')
    process.exitCode=2
  } else {
    assert.equal(status,'ready')
    for(const part of ['question','hint','secondHint','solution']) console.log(part,db.prep.read(topic,part).text)
    assert.equal(db.resume({topic}).version,1)
    assert.equal(db.prep.read(topic).assistance,'solution')
  }
} finally {
  db.close()
  rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
