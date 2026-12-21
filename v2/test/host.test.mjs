import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync,existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openReader } from '../src/host/reader.mjs'
import { openStore } from '../src/store.mjs'
import { candidateLimit } from '../src/core/timeline.mjs'
import { first,corrected } from './fixture.mjs'
import { legacy } from './legacy.mjs'

function folder(t) {
  const root=mkdtempSync(join(tmpdir(),'toknow-worker-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5}))
  return root
}
async function setup(t,capacity) {
  const root=mkdtempSync(join(tmpdir(),'toknow-worker-'))
  const s=openStore(root,'study')
  const r=await openReader(root,'study',{capacity})
  t.after(async()=>{
    await r.close()
    s.close()
    rmSync(root,{recursive:true,force:true,maxRetries:5})
  })
  s.save(first)
  return {r,s}
}
const q={kind:'learning'}

test('background reader sees committed versions and can reopen pinned evidence',async t=>{
  const {r,s}=await setup(t)
  assert.equal(r.save,undefined)
  assert.equal(r.access,undefined)
  const hit=(await r.search({...q,text:'借用'})).items[0]
  assert.equal(hit.version,1)
  s.save(corrected)
  assert.equal((await r.recent(q)).items[0].version,2)
  assert.equal((await r.history(hit)).length,2)
  assert.equal((await r.provenance({uid:hit.uid,version:1})).current,false)
  assert.match((await r.document(hit)).text,/推测/)
  assert.equal((await r.browse({...q,topic:'Rust'})).items[0].version,2)
  assert.equal((await r.neighbors({uid:hit.uid,predicate:'uses'})).items.length,0)
})

test('queue snapshots inputs, rejects overload and drops cancelled answers',async t=>{
  const {r}=await setup(t,2)
  const a=new AbortController(),b=new AbortController()
  const first=r.recent(q,{signal:a.signal})
  const second=r.recent(q,{signal:b.signal})
  const full=r.search({...q,text:'a'})
  b.abort()
  const query={...q,text:'借用'}
  const last=r.search(query)
  query.text='not present'
  a.abort()
  const [one,two,three,four]=await Promise.allSettled([first,second,full,last])
  assert.deepEqual([one,two,three].map(x=>x.reason.code),['ABORTED','ABORTED','READER_BUSY'])
  assert.equal(four.value.items.length,1)
  await assert.rejects(r.recent(q,{signal:a.signal}),/ABORTED/)
})

test('invalid input stays local and close releases pending and running requests',async t=>{
  const {r}=await setup(t)
  await assert.rejects(r.recent({kind:'secret'}),{message:'INVALID_QUERY'})
  await assert.rejects(r.recent({kind:()=>{}}),/INVALID_QUERY/)
  await assert.rejects(r.browse({...q,from:'2025-12-01T00:00:00Z',until:'2025-11-01T00:00:00Z'}),/INVALID_RANGE/)
  const pending=[r.recent(q),r.search({...q,text:'借用'})]
  const done=r.close()
  for(const result of await Promise.allSettled(pending)) assert.equal(result.reason.code,'READER_CLOSED')
  await done
  await assert.rejects(r.recent(q),/READER_CLOSED/)
})

test('read-only startup fails closed on nonexistent and old databases',async t=>{
  const root=folder(t)
  await assert.rejects(openReader(root,'missing'),/READER_FAILED/)
  assert.ok(!existsSync(join(root,'missing')))
  legacy(root,3).close()
  await assert.rejects(openReader(root,'study'),/READER_FAILED/)
  await assert.rejects(openReader(root,'study',{capacity:0}),/INVALID_CAPACITY/)
})

test('automatic bounded paging crosses stale versions and returns a continuation at budget',async t=>{
  const {s,r}=await setup(t)
  const entry={source:'fixture',title:'旧资料',body:'笔记',expectedVersion:0}
  const old=s.resources.put({...entry,key:'other'})
  for(let i=0;i<candidateLimit+3;i++) s.resources.put({...entry,key:'busy',expectedVersion:i})
  const query={kind:'resource',limit:5}
  const partial=await r.find(query,{pages:1})
  assert.ok(partial.partial)
  assert.equal(partial.items.length,1)
  const next=await r.find({...query,cursor:partial.cursor})
  assert.equal(next.items[0].uid,old.uid)
  const all=await r.find(query)
  assert.equal(all.pages,2)
  assert.equal(all.cursor,null)
  assert.deepEqual(all.items,[...partial.items,...next.items])
  await assert.rejects(r.find(query,{pages:0}),/INVALID_BUDGET/)
})
