import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {openStore} from '../src/store.mjs'
import {startWorker,withWorker} from '../src/background.mjs'

if(process.argv[2]!=='--probe' || process.platform!=='win32') throw Error('WINDOWS_PROBE_ONLY')
const dir=mkdtempSync(join(tmpdir(),'toknow-toast-'))
const db=openStore(dir,'probe')
const adaptive=process.argv.includes('--adaptive')
const item=db.daily.create({category:'task',title:'模拟任务',adaptive,remindAt:new Date(Date.now()+120000).toISOString()})
try {
  assert.equal(await startWorker(dir,'probe',{probe:true}),true)
  const at=Date.now()+1500
  const moved=db.daily.edit({uid:item.uid,expectedVersion:1,remindAt:new Date(at).toISOString()})
  assert.equal(moved.status,'saved')
  assert.equal(await startWorker(dir,'probe',{probe:true}),true)
  while(Date.now()<at+15000 && db.attention.next()!==undefined) {
    await wait(100)
    if(db.daily.lookup(item.uid).reminder.failures) throw Error('TOAST_REJECTED')
  }
  const {sent,delivery}=db.daily.lookup(item.uid).reminder
  assert.equal(delivery,adaptive?'center':'standard')
  assert.ok(sent>=at)
  assert.equal(db.attention.next(),undefined)
  console.log('Windows history confirmed silent probe before withdrawal.',delivery,'Delay (ms):',sent-at)
} finally {
  const entry=db.daily.lookup(item.uid)
  const closed=db.daily.edit({uid:item.uid,expectedVersion:entry.version,done:true})
  await withWorker(db,closed,dir,'probe')
  db.close()
  await wait(300)
  rmSync(dir,{recursive:true,force:true,maxRetries:10})
}
