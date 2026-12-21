import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,rmSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {databaseName,migrationSQL} from '../src/db/database.mjs'
import {openStore} from '../src/store.mjs'
import {recover,pending} from '../src/recover.mjs'
import {dispatch} from '../src/notifications.mjs'

const name='login'
const task={category:'task',title:'样本',remindAt:'2025-01-01T08:00:00+08:00'}
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'toknow-recovery-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5}))
  return dir
}
function use(dir,fn) {
  const db=openStore(dir,name)
  try {return fn(db)} finally {db.close()}
}
test('missing, empty, cancelled and completed queues require no background process',async t=>{
  const dir=fixture(t)
  const idle=async()=>assert.equal(await recover(dir,name,{start:assert.fail}),'idle')
  await idle()
  assert.equal(existsSync(join(dir,name)),false)
  use(dir,db=>db.daily.create({...task,remindAt:null}))
  await idle()
  for(const change of [{remindAt:null},{done:true}]) {
    use(dir,db=>{
      const {uid}=db.daily.create(task)
      db.daily.edit({uid,expectedVersion:1,...change})
    })
    await idle()
  }
})
test('login preflight neither migrates a v12 database nor opens an unrelated database for writing',async t=>{
  const dir=fixture(t)
  mkdirSync(join(dir,name))
  const file=join(dir,name,databaseName)
  const db=new DatabaseSync(file)
  try {
    for(let i=1;i<=12;i++) db.exec(migrationSQL(i))
    db.exec('PRAGMA user_version=12')
    assert.equal(pending(dir,name),false)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,12)
    db.exec('PRAGMA application_id=123')
    await assert.rejects(recover(dir,name),/UNKNOWN_DATABASE/)
  } finally {db.close()}
})
test('restart restores overdue work once, preserves future alarms and skips delivered ones',async t=>{
  const dir=fixture(t)
  const at=Date.parse(task.remindAt)
  use(dir,db=>{
    db.daily.create(task)
    db.daily.create({...task,title:'稍后',remindAt:new Date(at+3600000).toISOString()})
  })
  const sent=[]
  const restart=now=>recover(dir,name,{start:async (root,space)=>{
    const db=openStore(root,space)
    try {
      await dispatch(db.attention,()=>sent.push(now),()=>now)
      return true
    } finally {db.close()}
  }})
  assert.equal(await restart(at+2000),'running')
  assert.equal(await restart(at+3000),'running')
  assert.equal(await restart(at+3600000),'running')
  assert.equal(await restart(at+3601000),'idle')
  assert.deepEqual(sent,[at+2000,at+3600000])
})
test('temporary startup failures retry with bounds and recheck the queue',async t=>{
  const dir=fixture(t)
  const {uid}=use(dir,db=>db.daily.create(task))
  const delays=[]
  await assert.rejects(recover(dir,name,{start:async()=>false,sleep:ms=>delays.push(ms)}),/START_FAILED/)
  assert.deepEqual(delays,[2000,8000,30000])
  const result=await recover(dir,name,{start:async()=>false,sleep:()=>use(dir,db=>db.daily.edit({uid,expectedVersion:1,done:true}))})
  assert.equal(result,'idle')
})
