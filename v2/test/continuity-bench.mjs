// Opt-in offline check. Measures the conversation facade, excluding MCP transport and model time.
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {openStore} from '../src/store.mjs'
import {first} from './fixture.mjs'

const dir=mkdtempSync(join(tmpdir(),'toknow-continuity-'))
const store=openStore(dir,'learning')
function measure(fn) {
  for(let i=0;i<10;i++) fn()
  const samples=[]
  let bytes
  for(let i=0;i<100;i++) {
    const start=performance.now()
    bytes=Buffer.byteLength(JSON.stringify(fn()))
    samples.push(performance.now()-start)
  }
  samples.sort((a,b)=>a-b)
  return {bytes,p50ms:+samples[49].toFixed(3),p95ms:+samples[94].toFixed(3)}
}
try {
  const api=store.conversation(),topic=first.topic,results=[]
  let version=0
  for(const count of [50,500,2000]) {
    while(version<count) {
      const result=store.save({...first,requestId:'request-'+version,sourceId:'turn-'+version,
        expectedVersion:version,basis:'observed',attempt:'第'+(version+1)+'次字符串切片练习',
        assistance:version%3?'hint':'none'})
      assert.equal(result.status,'saved')
      version++
    }
    assert.equal(api.resume({topic}).version,count)
    const page=api.review({topic})
    assert.deepEqual(page.entries.map(e=>e.version),Array.from({length:5},(_,i)=>count-i))
    assert.equal(api.review({topic,before:page.before}).entries[0].version,count-5)
    results.push({count,resume:measure(()=>api.resume({topic})),review:measure(()=>api.review({topic}))})
  }
  console.log(JSON.stringify({runtime:process.version,platform:process.platform,warmup:10,samples:100,results},null,2))
} finally {
  store.close()
  rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
