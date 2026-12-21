import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../src/store.mjs'
import { connectDatabase } from '../src/db/database.mjs'
import { deliveries } from '../src/core/delivery.mjs'
import { audit } from '../src/maintenance/audit.mjs'
import { first,corrected } from './fixture.mjs'
import { saveSnapshot,restoreSnapshot } from '../src/maintenance/snapshots.mjs'

function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'toknow-delivery-'))
  const store=openStore(root,'study')
  const conns=[]
  t.after(()=>{
    store.close()
    for(const db of conns) db.close()
    rmSync(root,{recursive:true,force:true,maxRetries:5})
  })
  let time=1000000
  const now=()=>time
  const make=()=>{
    const db=connectDatabase(root,'study')
    conns.push(db)
    return {db,queue:deliveries(db,store.access,'job:fixture',now),worker:audit(db,store.access,now)}
  }
  store.save(first)
  store.save(corrected)
  store.archive({policy:'record',conversationId:'c',sourceId:'turn',user:'问',assistant:'答'})
  return {root,store,...make(),advance:ms=>{time+=ms},make}
}
test('a lease excludes another connection and a late worker cannot acknowledge it after expiry',t=>{
  const {queue,make,advance,store}=setup(t)
  const peer=make().queue
  const a=queue.reserve(2)
  assert.equal(a.events[0].current,0)
  assert.equal(a.events[1].current,1)
  assert.equal(peer.reserve().status,'busy')
  assert.throws(()=>store.objects.ack('job:fixture',1))
  advance(30000)
  const b=peer.reserve()
  assert.equal(b.events.length,1)
  assert.equal(b.events[0].seq,1)
  assert.equal(queue.finish(a.id).status,'lost')
  assert.equal(peer.finish(b.id).status,'done')
  assert.equal(queue.finish(b.id).status,'lost')
  const c=queue.reserve()
  assert.deepEqual(c.events.map(e=>e.seq),[2,3])
  queue.finish(c.id)
  assert.equal(peer.reserve().status,'empty')
  assert.equal(peer.state().after,3)
})
test('retry handles one failed row without skipping or persisting private error text',t=>{
  const {queue,advance}=setup(t)
  const task=queue.reserve()
  assert.throws(()=>queue.finish(task.id,{seq:4,code:'io'}),/OUTSIDE_BATCH/)
  assert.throws(()=>queue.finish(task.id,{seq:2,code:'error including private details'}))
  assert.equal(queue.finish(task.id,{seq:2,code:'io'}).status,'retry')
  assert.equal(queue.state().after,1)
  assert.equal(queue.reserve().status,'busy')
  advance(1000)
  const b=queue.reserve()
  assert.equal(b.events[0].seq,2)
  assert.equal(b.attempts,2)
  assert.equal(queue.finish(b.id,{seq:2,code:'io'}).status,'retry')
  advance(2000)
  assert.equal(queue.finish(queue.reserve().id,{seq:2,code:'io'}).status,'isolated')
  assert.equal(queue.state().issues,1)
  assert.deepEqual(queue.issues().map(i=>i.reason),['io'])
  assert.equal(queue.reserve().events[0].seq,3)
})
test('revocation invalidates pending work without advancing its checkpoint',t=>{
  const {store,queue}=setup(t)
  const task=queue.reserve()
  store.access.configure({target:{kind:'learning'},expectedVersion:0,allow:{store:true,assist:false,send:false}})
  assert.equal(queue.finish(task.id).status,'invalidated')
  assert.equal(queue.state().after,0)
  assert.equal(queue.reserve().events[0].seq,1)
})
test('process crashes eventually isolate an expired row and allow later events',t=>{
  const {queue,advance}=setup(t)
  for(let i=1;i<=3;i++){
    assert.equal(queue.reserve().attempts,i)
    advance(30001)
  }
  assert.equal(queue.reserve().status,'isolated')
  assert.equal(queue.issues()[0].reason,'expired')
  assert.equal(queue.reserve().events[0].seq,2)
})
test('incremental integrity check resumes after repair and does not replay successful work',t=>{
  const {worker,store,db,make,advance}=setup(t)
  db.sql('DELETE FROM terms WHERE rowid=2').run()
  assert.equal(worker.run().status,'retry')
  assert.equal(worker.state().after,1)
  advance(1000)
  assert.equal(make().worker.run().status,'retry')
  advance(2000)
  assert.equal(worker.run().status,'isolated')
  assert.equal(worker.issues()[0].reason,'missing_index')
  assert.equal(worker.recheck(2).status,'unresolved')
  assert.equal(worker.run().checked,1)
  assert.equal(worker.run().status,'empty')
  store.documents.rebuild()
  assert.equal(worker.recheck(2).status,'resolved')
  assert.equal(worker.state().issues,0)
  assert.equal(worker.recheck(2).status,'not_found')
  assert.equal(make().worker.run().status,'empty')
})
test('backup retains acknowledged positions without enabling an old worker in the copy',async t=>{
  const {queue,root}=setup(t)
  queue.finish(queue.reserve(1).id)
  const active=queue.reserve()
  const {path}=await saveSnapshot(root,'study',join(root,'copies'))
  await restoreSnapshot(path,root,'review')
  const db=connectDatabase(root,'review')
  try {
    const copy=deliveries(db,{epoch:()=>0},'job:fixture',()=>1000000)
    assert.equal(copy.finish(active.id).status,'lost')
    assert.equal(copy.reserve().events[0].seq,2)
    assert.equal(queue.finish(active.id).status,'done')
  } finally {db.close()}
})
