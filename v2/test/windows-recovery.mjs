import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {openStore} from '../src/store.mjs'
import {execFileSync} from 'node:child_process'
import {connect} from 'node:net'
import {fileURLToPath} from 'node:url'
import {pipeName,startWorker,withWorker} from '../src/background.mjs'
import {recover,pending} from '../src/recover.mjs'

if(process.argv[2]!=='--probe'||process.platform!=='win32') throw Error('WINDOWS_PROBE_ONLY')
const dir=mkdtempSync(join(tmpdir(),'toknow-login-'))
const name='probe'
// Verify the actual login process can exit while a future reminder stays armed.
const home=join(dir,'profile')
const root=join(home,'.toknow','v2')
const env={...process.env,USERPROFILE:home,HOME:home}
const options={env,encoding:'utf8',windowsHide:true,timeout:12000}
assert.equal(execFileSync(process.execPath,['-p','require("node:os").homedir()'],options).trim(),home)
const future=openStore(root,'learning')
const next=future.daily.create({category:'task',title:'保留到下次启动',remindAt:new Date(Date.now()+86400000).toISOString()})
future.close()
function workerAlive() {
  return new Promise(resolve=>{
    const socket=connect(pipeName(root,'learning'))
    const finish=ok=>{socket.destroy();resolve(ok)}
    socket.setTimeout(2000)
    socket.once('timeout',()=>finish(false))
    socket.once('error',()=>finish(false))
    socket.once('data',b=>finish(b.toString()==='awake'))
  })
}
try {
  execFileSync(process.execPath,[fileURLToPath(new URL('../src/login.mjs',import.meta.url))],options)
  assert.equal(await workerAlive(),true)
} finally {
  const cleanup=openStore(root,'learning')
  try {
    const closed=cleanup.daily.edit({uid:next.uid,expectedVersion:1,done:true})
    await withWorker(cleanup,closed,root,'learning')
  } finally {cleanup.close()}
}
await wait(400)
assert.equal(await workerAlive(),false)
console.log('Worker survived login process exit, then stopped on completion.')
const first=openStore(dir,name)
const item=first.daily.create({category:'task',title:'登录补报测试',remindAt:new Date(Date.now()-60000).toISOString()})
first.close()
const start=(root,space)=>startWorker(root,space,{probe:true})
try {
  assert.equal(await recover(dir,name,{start}),'running')
  const until=Date.now()+16000
  while(pending(dir,name) && Date.now()<until) await wait(200)
  assert.equal(await recover(dir,name,{start:assert.fail}),'idle')
  console.log('Overdue alert submitted silently. A second login was idle.')
} finally {
  const db=openStore(dir,name)
  try {
    const closed=db.daily.edit({uid:item.uid,expectedVersion:1,done:true})
    await withWorker(db,closed,dir,name)
  } finally {db.close()}
  await wait(350)
  rmSync(dir,{recursive:true,force:true,maxRetries:10})
}
