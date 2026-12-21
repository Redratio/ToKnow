import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {openStore} from '../src/store.mjs'

const dir=mkdtempSync(join(tmpdir(),'toknow-refs-bench-'))
const db=openStore(dir,'example')
const topic='国家电网二批电工类考试'
try {
  const book={key:'demo',title:'模拟核对',source:'合成验收',format:'markdown',topics:[topic],share:true}
  const build=changed=>Array.from({length:4000},(_,i)=>
    '## 资料段 '+i+'\n标记 '+i+'\n条件 '+(changed && i%100===0?'B':'A')+'\n').join('')
  const {uid}=db.library.put({...book,body:build(false)})
  for(let v=0;v<250;v++) {
    const citations=Array.from({length:4},(_,j)=>{
      const i=4*v+j
      return {role:'concept',kind:'reference',uid,version:1,section:i+1,quote:'标记 '+i}
    })
    const result=db.save({topic,policy:'record',requestId:'r'+v,sourceId:'s'+v,expectedVersion:v,
      basis:'self_report',exercise:'练习'+v,attempt:'模拟过程',assistance:'unknown',nextExercise:'练习'+(v+1),citations})
    assert.equal(result.status,'saved')
  }
  const body=build(true)
  const start=performance.now()
  const result=db.library.put({...book,body,expectedVersion:1})
  const imported=performance.now()
  assert.equal(result.reviewCount,10)
  const api=db.conversation()
  const {entries}=api.review({topic,needsCheck:true,limit:10})
  const elapsed=performance.now()-imported
  assert.deepEqual(entries.map(x=>x.version),[226,201,176,151,126,101,76,51,26,1])
  for(const e of entries) {
    assert.equal(e.sources.filter(r=>r.needsCheck).length,1)
    assert.match(e.sources[0].difference.previous,/条件 A/)
    assert.match(e.sources[0].difference.candidate,/条件 B/)
  }
  assert.equal(entries.filter(e=>e.sources[0].matchDeferred).length,5)
  for(const e of entries.slice(0,5)) assert.equal(e.sources[0].candidates[0].section,e.sources[0].original.section)
  console.log({sections:4000,refs:1000,changes:result.reviewCount,updateMs:Math.round(imported-start),
    reviewMs:Math.round(elapsed)})
} finally {db.close();rmSync(dir,{recursive:true,force:true,maxRetries:4})}
