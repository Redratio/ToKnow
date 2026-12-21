// Opt-in, synthetic only. Does not touch the desktop workspace or call a model.
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync,statSync,readdirSync,readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { performance,monitorEventLoopDelay } from 'node:perf_hooks'
import { legacy } from './legacy.mjs'
import { openStore } from '../src/store.mjs'
import { openReader } from '../src/host/reader.mjs'
import { exportRecords,verifyRecords } from '../src/maintenance/export.mjs'
import { checkDatabase } from '../src/maintenance/check.mjs'
import { compactCopy } from '../src/maintenance/snapshots.mjs'
import { storageUsage } from '../src/maintenance/usage.mjs'
import { schemaVersion,databaseName } from '../src/db/database.mjs'
import { first } from './fixture.mjs'

const count=Number(process.argv[2]??10000)
if(!Number.isInteger(count) || count<1000 || count>50000) throw Error('Use 1000 to 50000')
const root=mkdtempSync(join(tmpdir(),'toknow-mixed-'))
const file=join(root,'study',databaseName)
const ms=n=>Math.round(n*100)/100
let seed=7
const next=()=>seed=seed*16807%2147483647
const topics=['所有权','借用','生命周期','函数','闭包','特征','切片','迭代器','枚举','模式匹配']
function populate() {
  const db=legacy(root,3)
  try {
    const put=db.prepare('INSERT INTO transcripts VALUES(?,?,?,?,?,?)')
    db.exec('BEGIN')
    for(let i=1;i<=count;i++) {
      const topic=topics[next()%topics.length]
      const user='第 '+i+' 题，'+topic+'，请解释 '+(i%131?'该输出':'E0382')+' 📘\nfn run_'+i+'(s: &str) -> usize { s.len() }'
      const explanation=Array.from({length:9},()=>`练习 ${next()%500}，比较 ${topics[next()%topics.length]} 和 ${topic}。分析 item_${next()%100000} 的返回值。`).join('\n')
      const messages=[{role:'user',phase:null,text:user,id:'q'+i},{role:'assistant',phase:null,text:explanation,id:'a'+i}]
      put.run('codex:example:'+i,'example-'+Math.floor(i/8),user,explanation,
        new Date(Date.UTC(2016,0,1)+Math.floor(315360000000*i/count)).toISOString(),JSON.stringify(messages))
    }
    db.exec('COMMIT')
  } finally {db.close()}
}

let store,reader
try {
  populate()
  const base=statSync(file).size
  const start=performance.now()
  store=openStore(root,'study')
  const migration=ms(performance.now()-start)
  for(let i=1;i<=100;i++)
    assert.equal(store.save({...first,expectedVersion:i-1,requestId:'receipt-'+i,
      sourceId:'codex:example:'+Math.floor(count*i/100)}).status,'saved')
  const before=performance.now()
  reader=await openReader(root,'study')
  const startup=ms(performance.now()-before)
  const latency=[]
  const lag=monitorEventLoopDelay({resolution:5})
  lag.enable()
  for(let n=0;n<110;n++) {
    const time=performance.now()
    const results=await Promise.all([
      reader.search({kind:'turn',text:'run_'+(next()%count+1)}),
      reader.find({kind:'turn',topic:'Rust',text:'练习',limit:20}),
      reader.find({kind:'turn',text:'E0382',limit:3}),
      reader.recent({kind:'turn'})
    ])
    if(n>=10) latency.push(performance.now()-time)
    assert.deepEqual(results.map(r=>r.items.length),[1,20,3,20])
  }
  lag.disable()
  latency.sort((a,b)=>a-b)
  await reader.close()
  reader=null
  store.close()
  store=null
  const beginCheck=performance.now()
  const stats=checkDatabase(file)
  const check=ms(performance.now()-beginCheck)
  const outputs={}
  const inventory=path=>JSON.parse(readFileSync(join(path,'manifest.json'),'utf8')).files
  let originalFiles
  for(const gzip of [false,true]) {
    const begin=performance.now()
    const {path}=await exportRecords(root,'study',root,{gzip})
    const duration=ms(performance.now()-begin)
    const verifyStart=performance.now()
    assert.deepEqual(await verifyRecords(path),stats)
    if(!gzip) originalFiles=inventory(path)
    const bytes=readdirSync(path,{withFileTypes:true}).filter(f=>f.isFile())
      .reduce((n,f)=>n+statSync(join(path,f.name)).size,0)
    outputs[gzip?'gzip':'plain']={bytes,duration,verify:ms(performance.now()-verifyStart)}
  }
  const compactStart=performance.now()
  const compact=await compactCopy(file,root,'packed')
  const compactTime=ms(performance.now()-compactStart)
  assert.equal(compact.repacked,count)
  assert.deepEqual(compact.stats,stats)
  const restored=await exportRecords(root,'packed',root)
  assert.deepEqual(await verifyRecords(restored.path),stats)
  assert.deepEqual(inventory(restored.path),originalFiles)
  const usage=storageUsage(join(compact.path,databaseName))
  assert.equal(usage.messages.compact,count)
  const groups=Object.fromEntries(Object.entries(usage.buckets??{}).map(([key,value])=>[key,value.bytes]))
  console.log(JSON.stringify({count,schemaVersion,node:process.version,base,bytes:statSync(file).size,
    compactBytes:statSync(join(compact.path,databaseName)).size,compactTime,groups,
    migration,startup,batchP50:ms(latency[49]),batchP95:ms(latency[94]),hostTimerP99:ms(lag.percentile(99)/1e6),
    check,outputs},null,2))
} finally {
  await reader?.close()
  store?.close()
  rmSync(root,{recursive:true,force:true,maxRetries:5})
}
