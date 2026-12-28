import {mkdtempSync,statSync,rmSync,renameSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {legacy} from './legacy.mjs'
import {databaseName} from '../src/db/database.mjs'
import {prepareUpgrade,exportMove,importMove} from '../src/maintenance/transfer.mjs'
import {desk} from '../src/desk/service.mjs'

const n=Number(process.argv[2]??10000)
assert.ok(Number.isInteger(n)&&n>=1000&&n<=200000)
const base=mkdtempSync(join(tmpdir(),'tk-bench-'))
const source=join(base,'old'),target=join(base,'new'),vault=join(base,'backup.toknow-vault')
const key=join(source,'backup.toknow-key')
const size=path=>+(statSync(path).size/1048576).toFixed(2)
const file=root=>join(root,'learning',databaseName)
const metrics={turns:n}
async function measure(name,fn){
  const start=performance.now()
  const r=await fn()
  metrics[name+'Ms']=Math.round(performance.now()-start)
  return r
}
try{
  mkdirSync(source)
  const db=legacy(source,3)
  try{
    db.exec("WITH RECURSIVE g(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM g WHERE i<"+n+") "+
      "INSERT INTO transcripts(source_id,conversation_id,user_text,assistant_text,created_at) "+
      "SELECT 'example-'||i,'thread-'||(i/10),'国家电网二批电工类考试 模拟记录 '||i,"+
      "'样本 '||i||' '||hex(randomblob(32)),strftime('%Y-%m-%dT%H:%M:%fZ',1530000000+i,'unixepoch') FROM g")
  }finally{db.close()}
  renameSync(join(source,'study'),join(source,'learning'))
  metrics.oldMiB=size(file(source))
  const upgraded=await measure('upgrade',()=>prepareUpgrade(source))
  metrics.rollbackMiB=size(join(upgraded.folder,databaseName))
  metrics.currentMiB=size(file(source))
  await measure('unchanged',()=>prepareUpgrade(source))
  await measure('export',()=>exportMove(source,vault,key))
  metrics.vaultMiB=size(vault)
  const moved=await measure('import',()=>importMove(target,vault,key))
  assert.equal(moved.inventory.turns,n)
  assert.equal(moved.status,'installed')
  let app
  try{
    await measure('firstHome',async()=>{
      app=desk(target,{demo:true})
      await app.handle('home',{day:'2031-04-01'})
    })
    const recent=await measure('recent',()=>app.handle('recent',{}))
    assert.ok(JSON.stringify(recent).includes('模拟记录'))
  }finally{await app?.close()}
  metrics.peakRSSMiB=Math.ceil(process.resourceUsage().maxRSS/1024)
  console.log(metrics)
}finally{rmSync(base,{recursive:true,force:true,maxRetries:5})}
