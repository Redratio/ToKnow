import {mkdtempSync,cpSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {openStore,services} from '../src/store.mjs'
import {DatabaseSync} from 'node:sqlite'
import {databaseName,wrapDatabase} from '../src/db/database.mjs'
import {merge} from '../src/maintenance/merge.mjs'

const root=mkdtempSync(join(tmpdir(),'tk-scale-'))
const name='review-'+randomUUID(),side=join(root,name)
const count=Number(process.argv[2]??50000)
function time(label,fn){
  const start=performance.now(),value=fn()
  console.log(label,Math.round(performance.now()-start),'ms')
  return value
}
try{
  openStore(root,'learning').close()
  const db=new DatabaseSync(join(root,'learning',databaseName))
  const store=wrapDatabase(db)
  const api=services({...store,transaction:f=>f()},{merging:true})
  try{
    time('seed',()=>store.transaction(()=>{
      for(let i=0;i<count;i++){
        const result=i%5===0?api.localDaily.create({category:'note',title:'记录'+i}):
          api.archive({policy:'record',sourceId:'scale:'+i,conversationId:'thread'+(i>>5),
            user:'第'+i+'次试用',assistant:'模拟历史文字'.repeat(20)},new Map(),[])
        assert.equal(result.status,'saved')
      }
    }))
  }finally{db.close()}
  cpSync(join(root,'learning'),side,{recursive:true})
  const other=openStore(root,name)
  try{assert.equal(other.daily.create({category:'note',title:'新增一条'}).status,'saved')}
  finally{other.close()}
  const preview=()=>merge(root,side)
  const plan=time('preview',preview)
  assert.equal(plan.stats.unchanged,count)
  assert.equal(plan.stats.daily,1)
  assert.equal(time('apply',()=>merge(root,side,{token:plan.token,choices:''})).saved,1)
  assert.equal(time('repeat',preview).stats.unchanged,count+1)
  console.log({count,peakMiB:Math.round(process.resourceUsage().maxRSS/1024)})
}finally{rmSync(root,{recursive:true,force:true,maxRetries:4})}
