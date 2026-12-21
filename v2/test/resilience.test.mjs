import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { spawnSync,fork } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { openStore } from '../src/store.mjs'
import { databaseName } from '../src/db/database.mjs'
import { checkDatabase } from '../src/maintenance/check.mjs'
import { first,corrected } from './fixture.mjs'
import { legacy } from './legacy.mjs'

const script=fileURLToPath(new URL('./process-fixture.mjs',import.meta.url))
function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'toknow-resilience-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5}))
  function stop(mode,status) {
    const child=spawnSync(process.execPath,[script,mode,root],{windowsHide:true,encoding:'utf8',timeout:15000})
    assert.equal(child.status,status,child.stderr)
  }
  return {root,file:join(root,'study',databaseName),stop}
}

test('exit during migration leaves v3 intact and a clean retry registers each object once',t=>{
  const {root,file,stop}=setup(t)
  const db=legacy(root,3)
  try {
    db.prepare('INSERT INTO revisions(topic,version,request_id,source_id,payload) VALUES(?,1,?,?,?)')
      .run(first.topic,first.requestId,first.sourceId,JSON.stringify(first))
  } finally {db.close()}
  stop('migrate',78)
  const raw=new DatabaseSync(file)
  try {
    assert.equal(raw.prepare('PRAGMA user_version').get().user_version,3)
    assert.equal(raw.prepare("SELECT 1 FROM sqlite_schema WHERE name='objects'").get(),undefined)
  } finally {raw.close()}
  const s=openStore(root,'study')
  try {assert.equal(s.resume({}).attempt,first.attempt)} finally {s.close()}
  assert.equal(checkDatabase(file).changes,1)
})

test('exit inside a live transaction or after commit preserves exactly one correction',t=>{
  const {root,file,stop}=setup(t)
  const s=openStore(root,'study')
  try {
    s.save(first)
    stop('before',79)
    assert.equal(s.resume({}).version,1)
    assert.equal(s.search({kind:'learning',text:'独立完成'}).items.length,1)
    assert.equal(checkDatabase(file).changes,1)
    stop('after',80)
    assert.equal(s.save(corrected).status,'duplicate')
    assert.equal(s.resume({}).version,2)
    assert.equal(s.search({kind:'learning',text:'独立完成'}).items.length,0)
    assert.equal(checkDatabase(file).changes,2)
  } finally {s.close()}
})

test('simultaneous first open, retries, competing corrections and permissions serialize across processes',async t=>{
  const {root,file}=setup(t)
  const children=Array.from({length:4},()=>fork(script,['race',root],{windowsHide:true,timeout:20000}))
  const ready=children.map(c=>once(c,'message'))
  const exits=children.map(c=>once(c,'exit'))
  const signals=await Promise.all(ready)
  const answers=children.map(c=>once(c,'message'))
  children.forEach((child,index)=>child.send(index))
  assert.deepEqual(await Promise.all(exits),children.map(()=>[0,null]))
  assert.ok(signals.every(([msg])=>msg==='ready'))
  const results=(await Promise.all(answers)).map(([msg])=>msg)
  const column=i=>results.map(r=>r[i]).sort()
  assert.deepEqual(column(0),['duplicate','duplicate','duplicate','saved'])
  assert.deepEqual(column(1),['conflict','conflict','conflict','saved'])
  assert.deepEqual(column(2),['conflict','conflict','conflict','saved'])
  const s=openStore(root,'study')
  try {
    assert.equal(s.resume({}).version,2)
    assert.equal(s.forAssistant('external').resume({}).version,0)
    assert.equal(checkDatabase(file).changes,2)
  } finally {s.close()}
})
