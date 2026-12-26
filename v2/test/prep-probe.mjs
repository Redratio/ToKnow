import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {openStore} from '../src/store.mjs'
import {operation} from '../src/modules/approval.mjs'
import {launchPrep} from '../src/prep-launch.mjs'
import {chat} from '../src/chat.mjs'
import {workspace} from '../src/paths.mjs'

if(process.argv[2]!=='--use-subscription') throw Error('Requires --use-subscription')
const dir=mkdtempSync(join(tmpdir(),'tk-prep-'))
const topic='国家电网二批电工类考试',name='直流电路节点电流守恒与参考方向'
const component=process.argv.includes('--component')
let db=openStore(dir,workspace)
try {
  const start=component?{topic,expectedVersion:0,basis:'observed',assistance:'none',
    course:{scope:'合成试学',nodes:[{name:'线性电路的节点电压法'}],sources:[]},
    attempt:'电压固定，电阻加倍时电流减半。',exercise:'理想电压源把电压保持在6V，电阻从2千欧变到4千欧时电流怎样变化？',
    assessment:{node:'线性电路的节点电压法',component:'欧姆定律求支路电流',result:'correct',probe:'explain',support:'电阻加倍时电流减半'}}:
    {topic,expectedVersion:0,basis:'observed',assistance:'hint',
    course:{scope:'合成试学',nodes:[{name}],sources:[]},attempt:'流入取正，流出取负。',exercise:'节点电流的符号如何规定？',
    assessment:{node:name,result:'correct',support:'流入取正',assistedAt:'选择正方向',
      ...(process.argv.includes('--direction')?{difficulty:'direction'}:{})},
    nextExercise:'求第三条支路的电流。'}
  if(process.argv.includes('--early')){
    const target='线性电路的节点电压法'
    start.course.nodes.push({name:target,requires:[name]})
    start.continueWith=target
    delete start.nextExercise
  }
  assert.equal(db.save(operation(start)).status,'saved')
  assert.equal(await launchPrep(db,dir,workspace,topic,s=>console.log('stage',s)),'queued')
  db.close()
  db=openStore(dir,workspace)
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
    const session=await chat({dataDir:dir,transport:()=>assert.fail('unplanned turn')})
    try {
      for(const text of ['继续学习','给点提示','再给一点提示','查看解析']) {
        const reply=await session.ask(text)
        assert.ok(reply.local)
        console.log(text,reply.text)
      }
    } finally {await session.close()}
    assert.equal(db.resume({topic}).version,1)
    assert.equal(db.prep.read(topic).assistance,'solution')
  }
} finally {
  db.close()
  rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
