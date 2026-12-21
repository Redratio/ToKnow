import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,existsSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {spawnSync} from 'node:child_process'
import {backupDue,recoverPoint,recoveryKey,listPoints,forgetManaged} from '../src/maintenance/vault.mjs'
import {openStore} from '../src/store.mjs'
import {first,corrected} from './fixture.mjs'

const day=86400000
test('vault CLI uses a separate key file and does not overwrite keys or existing workspaces',t=>{
  const {root,path}=setup(t)
  const key=join(root,'offline.toknow-key')
  const cli=(command,...args)=>spawnSync(process.execPath,['src/maintenance/cli.mjs',command,'--key',key,...args],
    {encoding:'utf8',windowsHide:true})
  const flags=['--root',root,'--workspace','study','--path',path]
  assert.equal(cli('vault-key').status,0)
  assert.notEqual(cli('vault-key').status,0)
  assert.equal(cli('vault-save',...flags).status,0)
  const [{id}]=JSON.parse(cli('vault-list',...flags).stdout)
  const restore=name=>cli('vault-restore',...flags,'--point',id,'--destination',name)
  assert.equal(restore('review').status,0)
  assert.notEqual(restore('study').status,0)
})
function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'toknow-archive-'))
  const path=join(root,'offline.sqlite'),key=recoveryKey()
  const s=openStore(root,'study')
  s.save(first)
  t.after(()=>{s.close();rmSync(root,{recursive:true,force:true,maxRetries:5})})
  const save=(n,upgrade=false)=>backupDue(root,'study',path,key,{now:Date.UTC(2025,0,1)+day*n,upgrade})
  const recover=(id,name='copy')=>recoverPoint(path,key,'study',id,root,name)
  return {s,save,recover,root,path,key}
}
test('daily backup is idempotent and unchanged blocks are shared, independent key required',async t=>{
  const {s,save,recover,root,path,key}=setup(t)
  const firstPoint=await save(0)
  assert.equal((await save(0)).status,'current')
  const next=await save(1)
  assert.equal(next.added,0)
  s.save(corrected)
  const last=await save(2)
  assert.ok(!readFileSync(path).includes(Buffer.from(first.attempt)))
  await assert.rejects(recoverPoint(path,recoveryKey(),'study',last.id,root,'wrong'),/KEY_OR_WORKSPACE/)
  assert.equal(existsSync(join(root,'wrong')),false)
  assert.equal(listPoints(path,key,'study').length,3)
  await recover(firstPoint.id)
  await recover(last.id,'later')
  const a=openStore(root,'copy'),b=openStore(root,'later')
  try {
    assert.equal(a.resume({}).version,1)
    assert.equal(b.resume({}).version,2)
  } finally {a.close();b.close()}
})

test('managed forgetting removes a topic from all points without discarding other content',async t=>{
  const {s,save,path,key,root,recover}=setup(t)
  const uid=s.objects.locate('learning','Rust').uid
  s.save({...first,topic:'other',requestId:'unrelated'})
  const a=await save(0,true)
  s.save(corrected)
  const b=await save(1)
  s.retention.change({uid,mode:'trash',expectedEpoch:s.access.epoch()})
  const {confirmation}=s.retention.inspect(uid)
  const result=await forgetManaged(root,'study',path,key,uid,confirmation)
  assert.equal(result.rewritten,2)
  for(const [name,point] of [['before',a],['after',b]]) {
    await recover(point.id,name)
    const copy=openStore(root,name)
    try {
      assert.equal(copy.resume({topic:'Rust'}).version,0)
      assert.equal(copy.resume({topic:'other'}).version,1)
      assert.equal(copy.documents.read(uid,1),undefined)
    } finally {copy.close()}
  }
})
test('damaged chunks are rejected and old daily backups expire without dropping upgrade points',async t=>{
  const {save,path,key,root,recover}=setup(t)
  const upgrade=await save(0,true)
  await save(0)
  const latest=await save(410)
  assert.deepEqual(listPoints(path,key,'study').map(p=>p.id),[latest.id,upgrade.id])
  const db=new DatabaseSync(path)
  try {db.exec('UPDATE chunks SET body=zeroblob(length(body))')} finally {db.close()}
  await assert.rejects(recover(latest.id))
  assert.equal(existsSync(join(root,'copy')),false)
})
