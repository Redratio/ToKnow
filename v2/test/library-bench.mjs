import {mkdtempSync,rmSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {openStore} from '../src/store.mjs'
import {databaseName} from '../src/db/database.mjs'
const root=mkdtempSync(join(tmpdir(),'toknow-books-bench-'))
const topic='国家电网二批电工类考试'
let db=openStore(root,'bench')
try {
  const start=performance.now()
  for(let i=0;i<40;i++){
    const body=Array.from({length:250},(_,j)=>'## 第'+(j+1)+'节\n'+
      '电路检索样本'.repeat(40)+'\n定位码 S'+i+'X'+j+'\n').join('')
    const result=db.library.put({key:'demo'+i,title:'合成资料'+i,source:'合成性能测试',format:'markdown',
      topics:[i%2===0?topic:'另一课程'],body,share:true})
    assert.equal(result.sections,250)
  }
  db.close()
  const imported=performance.now()-start
  db=openStore(root,'bench')
  const reader=db.library.forAssistant()
  const measure=(name,query,count)=>{
    const values=[]
    for(let i=0;i<100;i++){
      const a=performance.now()
      const result=reader.find({topic,text:query(i)})
      values.push(performance.now()-a)
      assert.equal(result.items.length,count)
    }
    values.sort((a,b)=>a-b)
    console.log(name,{p50:values[49].toFixed(2),p95:values[94].toFixed(2)})
  }
  console.log({sections:10000,importMs:Math.round(imported),bytes:statSync(join(root,'bench',databaseName)).size})
  measure('exact ms',i=>'S'+(2*(i%20))+'X'+i,1)
  measure('common ms',()=>'电路检索',4)
  measure('wrong topic ms',i=>'S1X'+i,0)
} finally {db.close();rmSync(root,{recursive:true,force:true,maxRetries:4})}
