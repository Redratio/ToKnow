import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,rmSync,readFileSync,renameSync,existsSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStore} from '../src/store.mjs'
import {enableAutomatic,runAutomatic,disableAutomatic,automaticStatus,backupNotice} from '../src/maintenance/automatic.mjs'
import {importMove,switchLibrary} from '../src/maintenance/transfer.mjs'
import {listPoints} from '../src/maintenance/vault.mjs'

test('external backup defers when missing, rejects another disk, catches up and rechecks recovery',async t=>{
  const base=mkdtempSync(join(tmpdir(),'external-'))
  t.after(()=>rmSync(base,{recursive:true,force:true,maxRetries:4}))
  const root=join(base,'machine'),disk=join(base,'disk'),away=join(base,'away')
  const key=join(root,'key'),vault=join(disk,'data')
  mkdirSync(disk)
  const write=(revision,text)=>{
    const db=openStore(root,'learning')
    try{db.deskState.save({revision,text,images:[]})}finally{db.close()}
  }
  write(0,'起点')
  const first=await enableAutomatic(root,vault,key)
  assert.equal(first.status,'current')
  assert.ok(first.verified)
  const now=first.last+86400000
  assert.equal((await runAutomatic(root,now)).last,first.last)
  const week=7*86400000
  assert.equal(backupNotice(root,now+week*10),undefined)
  renameSync(disk,away)
  write(1,'补备份')
  assert.equal((await runAutomatic(root,now)).status,'deferred')
  assert.equal(backupNotice(root,now+week-1),undefined)
  assert.match(backupNotice(root,now+week),/接回备份盘/)
  assert.ok(!backupNotice(root,now+week).includes(base))
  assert.equal(existsSync(disk),false)
  mkdirSync(disk)
  writeFileSync(vault,'其他磁盘')
  assert.equal((await runAutomatic(root,now)).status,'failed')
  assert.match(backupNotice(root,now+week),/检查连续失败/)
  assert.equal(readFileSync(vault,'utf8'),'其他磁盘')
  renameSync(disk,join(base,'other'))
  renameSync(away,disk)
  assert.equal((await runAutomatic(root,now)).last,now)
  assert.equal(backupNotice(root,now+week),undefined)
  assert.equal(listPoints(vault,readFileSync(key),'learning').length,2)
  const later=now+31*86400000
  assert.equal((await runAutomatic(root,later)).verified,later)
  const copy=await importMove(root,vault,key)
  const previous=switchLibrary(root,copy.path)
  assert.equal((await runAutomatic(root,later)).status,'other_library')
  assert.match(backupNotice(root,later),/切换主库/)
  const restored=openStore(root,'learning')
  assert.equal(restored.deskState.load().draft.text,'补备份')
  restored.close()
  switchLibrary(root,previous.path)
  assert.equal(automaticStatus(root).status,'current')
  disableAutomatic(root)
  assert.equal((await runAutomatic(root)).status,'disabled')
  assert.equal(backupNotice(root),undefined)
  assert.ok(existsSync(vault)&&existsSync(key))
})
