import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openReader } from '../src/host/reader.mjs'
import { openStore } from '../src/store.mjs'
import { first,corrected } from './fixture.mjs'

function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'toknow-evidence-'))
  const s=openStore(root,'study')
  let reader
  t.after(async()=>{
    await reader?.close()
    s.close()
    rmSync(root,{recursive:true,force:true,maxRetries:5})
  })
  const turn=(sourceId,user,assistant)=>s.archive({policy:'record',sourceId,conversationId:'c',user,assistant})
  return {s,turn,read:async()=>reader=await openReader(root,'study')}
}

test('role filtering, scalar boundaries, quote validation and pinned references for a local reader',async t=>{
  const {turn,s,read}=setup(t)
  const original='开头📘借用🦀结尾'
  turn('first',original,'答')
  turn('second','这题不会','借用')
  const q={text:'借用',part:'user',limit:1,radius:1}
  const partial=s.passages.search(q)
  assert.equal(partial.partial,true)
  assert.equal(partial.items.length,0)
  assert.throws(()=>s.passages.search({...q,part:'assistant',cursor:partial.cursor}),/INVALID_CURSOR/)
  const r=await read()
  const page=await r.passages(q)
  assert.equal(page.pages,2)
  const [item]=page.items
  assert.equal(item.before,'📘')
  assert.equal(item.after,'🦀')
  assert.equal(item.clippedStart,true)
  assert.equal(item.clippedEnd,true)
  const ref=item.reference
  assert.equal(ref.offset,original.indexOf(q.text))
  assert.equal((await r.quote(ref)).before,'开头📘')
  assert.equal(await r.quote({...ref,part:'assistant'}),undefined)
  assert.equal(await r.quote({...ref,quote:'其他'}),undefined)
  assert.equal(await r.quote({...ref,offset:2}),undefined)
  assert.equal(s.forAssistant('external').passages,undefined)
  assert.equal(s.memory.record({requestId:'r',basis:'self_report',expectedVersion:0,scope:'示例',facet:'题目',
    state:'candidate',statement:'提到过借用',evidence:[{...ref,stance:'supports'}]}).status,'saved')
})

test('an old pinned quote stays auditable after a correction and cannot support a new claim',t=>{
  const {s}=setup(t)
  s.save(first)
  const q={text:'独立完成',part:'progress',topic:'Rust'}
  const ref=s.passages.search(q).items[0].reference
  s.save(corrected)
  assert.equal(s.passages.search(q).items.length,0)
  assert.equal(s.passages.read(ref).current,false)
  assert.equal(s.passages.read({...ref,version:2}),undefined)
  assert.equal(s.memory.record({requestId:'r',basis:'observation',expectedVersion:0,scope:'示例',facet:'进度',
    state:'candidate',statement:'练习过',evidence:[{...ref,stance:'supports'}]}).status,'stale_evidence')
})

test('normalized FTS, title-only and cross-role matches do not become fictitious quotes',t=>{
  const {s,turn}=setup(t)
  turn('one','Ｒｕｓｔ 开始','练习')
  assert.equal(s.search({kind:'turn',text:'Rust'}).items.length,1)
  assert.equal(s.passages.search({part:'user',text:'Rust'}).items.length,0)
  assert.equal(s.passages.search({part:'user',text:'Ｒｕｓｔ'}).items.length,1)
  assert.equal(s.passages.search({part:'user',text:'开始练习'}).items.length,0)
  s.resources.put({key:'a',title:'Rust',body:'检查 E0382',expectedVersion:0,source:'demo'})
  assert.equal(s.passages.search({part:'body',text:'Rust'}).items.length,0)
  assert.equal(s.passages.search({part:'body',text:'E0382',radius:0}).items[0].before,'')
})
