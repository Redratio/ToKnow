import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync,existsSync,readFileSync,writeFileSync,readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { repairCopy,saveSnapshot,restoreSnapshot,upgradeCopy } from '../src/maintenance/snapshots.mjs'
import { checkDatabase } from '../src/maintenance/check.mjs'
import { storageUsage } from '../src/maintenance/usage.mjs'
import { openStore } from '../src/store.mjs'
import { databaseName,schemaVersion } from '../src/db/database.mjs'
import { legacy } from './legacy.mjs'
import { spawnSync } from 'node:child_process'
import { first,corrected } from './fixture.mjs'
import { pattern } from './pattern.mjs'
import { fingerprint } from '../src/images.mjs'

function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'toknow-snapshots-'))
  const handles=[]
  t.after(()=>{
    for(const h of handles.reverse()) h.close()
    rmSync(root,{recursive:true,force:true,maxRetries:5})
  })
  const open=name=>{
    const store=openStore(root,name)
    handles.push(store)
    return store
  }
  const primary=open('study')
  primary.save(first)
  return {open,root,primary,file:join(root,'study',databaseName),
    save:()=>saveSnapshot(root,'study',join(root,'backups')),
    restore:(path,name='recovered')=>restoreSnapshot(path,root,name)}
}

test('live WAL backup restores versions, attachments, links, exclusions and cursors into a new workspace',async t=>{
  const {open,primary:s,save,restore}=setup(t)
  const bytes=pattern(),digest=fingerprint(bytes)
  s.archive({policy:'record',sourceId:'turn-2',conversationId:'c',user:'图',assistant:'回答',messages:[
    {id:'m1',role:'user',text:'图',phase:null,parts:[{type:'text',text:'图'},{type:'image',digest}]},
    {id:'m2',role:'assistant',text:'回答',phase:null}
  ]},new Map([[digest,{type:'image/png',bytes}]]))
  s.exclude('private')
  s.access.configure({target:{kind:'learning'},expectedVersion:0,allow:{store:true,assist:true,send:false}})
  s.save(corrected)
  const subject=s.objects.locate('learning','Rust').uid
  const target=s.resources.put({key:'book',title:'资料',body:'第 1 章',source:'fixture',expectedVersion:0}).uid
  const link=s.relations.set({subject,target,proof:subject,proofVersion:2,predicate:'uses',
    basis:'explicit',expectedVersion:0})
  s.objects.ack('replay',1)
  const pending=s.objects.poll('replay')
  const {path,stats}=await save()
  assert.deepEqual(readdirSync(path).sort(),['manifest.json',databaseName].sort())
  assert.equal(stats.images,1)
  assert.ok(!readFileSync(join(path,'manifest.json'),'utf8').includes(first.topic))
  s.save({...first,requestId:'later',expectedVersion:2})
  const restored=await restore(path)
  assert.deepEqual(restored.stats,stats)
  const other=open('recovered')
  assert.equal(s.resume({}).version,3)
  assert.equal(other.resume({}).version,2)
  assert.equal(other.forAssistant('external').resume({}).version,0)
  assert.ok(other.excluded('private'))
  assert.equal(other.relations.neighbors({uid:subject,predicate:'uses'}).items[0].relation,link.uid)
  assert.equal(other.search({kind:'learning',text:'解析'}).items[0].uid,subject)
  const turn=other.objects.locate('turn','turn-2')
  assert.equal(other.transcripts.read(turn.uid).messages[0].parts[1].digest,digest)
  assert.deepEqual(other.transcripts.image(turn.uid,digest).bytes,bytes)
  assert.equal(other.transcripts.image(subject,digest),undefined)
  assert.equal(other.provenance.inspect({uid:turn.uid}).attachments.items[0].shared,0)
  assert.deepEqual(other.objects.poll('replay'),pending)
  assert.equal(other.save(corrected).status,'duplicate')
  const {user,assistant,messages}=other.transcripts.read(turn.uid)
  other.archive({user,assistant,messages,policy:'record',sourceId:'turn-3',conversationId:'c2'},
    new Map([[digest,{type:'image/png',bytes}]]))
  assert.equal(other.provenance.inspect({uid:turn.uid}).attachments.items[0].shared,1)
  await assert.rejects(restore(path,'study'),/DESTINATION_EXISTS/)
  assert.equal(s.resume({}).version,3)
})

test('tampering, unknown names, partial copies and no-clobber checks',async t=>{
  const {root,save,restore}=setup(t)
  const {path}=await save()
  const file=join(path,databaseName)
  const bytes=readFileSync(file)
  bytes[bytes.length-1]^=1
  writeFileSync(file,bytes)
  await assert.rejects(restore(path),/SNAPSHOT_HASH_MISMATCH/)
  writeFileSync(file,bytes.subarray(0,100))
  await assert.rejects(restore(path),/INVALID_SNAPSHOT_SIZE/)
  await assert.rejects(restore(path,'../x'),/INVALID_WORKSPACE/)
  await assert.rejects(restore(path,'nul'),/INVALID_WORKSPACE/)
  assert.ok(!existsSync(join(root,'recovered')))
  assert.ok(!readdirSync(root).some(n=>n.startsWith('.restore-')))
  await assert.rejects(saveSnapshot(root,'missing',join(root,'backups')),/ENOENT/)
  assert.ok(!existsSync(join(root,'missing')))
})

test('parallel restores have a single winner and no partial database',async t=>{
  const {open,save,restore}=setup(t)
  const {path}=await save()
  const results=await Promise.allSettled([restore(path),restore(path)])
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
  assert.equal(open('recovered').resume({}).version,1)
})

test('consistency checker finds broken search rows, rebuild repairs without event replay',async t=>{
  const {file,save,root,primary}=setup(t)
  const raw=new DatabaseSync(file)
  try {raw.exec("INSERT INTO terms(terms) VALUES('delete-all')")} finally {raw.close()}
  assert.throws(()=>checkDatabase(file),/MISSING_SEARCH_ROW/)
  await assert.rejects(save(),/MISSING_SEARCH_ROW/)
  assert.deepEqual(readdirSync(join(root,'backups')),[])
  primary.documents.rebuild()
  assert.equal(checkDatabase(file).changes,1)
})

test('copy upgrade leaves original v3 bytes unchanged and publishes a checked new workspace',async t=>{
  const root=mkdtempSync(join(tmpdir(),'toknow-upgrade-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5}))
  const db=legacy(root,3)
  try {
    db.prepare('INSERT INTO revisions(topic,version,request_id,source_id,payload) VALUES(?,1,?,?,?)')
      .run(first.topic,first.requestId,first.sourceId,JSON.stringify(first))
    db.exec("INSERT INTO excluded_threads VALUES ('previous')")
  } finally {db.close()}
  const old=join(root,'study',databaseName)
  const before=readFileSync(old)
  const result=await upgradeCopy(old,root,'review')
  assert.deepEqual(readFileSync(old),before)
  assert.equal(result.stats.schema,schemaVersion)
  assert.equal(result.stats.objects,1)
  const store=openStore(root,'review')
  try {
    assert.equal(store.resume({}).attempt,first.attempt)
    assert.ok(store.excluded('previous'))
    assert.equal(store.search({kind:'learning',text:'借用'}).items.length,1)
  } finally {store.close()}
  await assert.rejects(upgradeCopy(old,root,'study'),/DESTINATION_EXISTS/)
  assert.deepEqual(readFileSync(old),before)
})

test('damaged canonical content is rejected even when the SQLite file opens',async t=>{
  const {root,file}=setup(t)
  const raw=new DatabaseSync(file)
  try {raw.exec('DELETE FROM revisions')} finally {raw.close()}
  assert.throws(()=>checkDatabase(file),/MISSING_CONTENT/)
  await assert.rejects(upgradeCopy(file,root,'unusable'),/MISSING_CONTENT/)
  assert.ok(!existsSync(join(root,'unusable')))
})

test('topic projection can be reconstructed without rewriting business history',t=>{
  const {file,primary}=setup(t)
  const raw=new DatabaseSync(file)
  try {raw.exec('DELETE FROM topic_entries')} finally {raw.close()}
  assert.throws(()=>checkDatabase(file),/TOPIC_INDEX_MISMATCH/)
  assert.equal(primary.timeline.rebuildTopics(),1)
  assert.equal(checkDatabase(file).changes,1)
})

test('repair only publishes a separate copy and preserves historical identifiers',async t=>{
  const {root,primary,file,open}=setup(t)
  primary.save(corrected)
  const uid=primary.objects.locate('learning','Rust').uid
  const raw=new DatabaseSync(file)
  try {raw.exec("DELETE FROM topic_entries; INSERT INTO terms(terms) VALUES('delete-all')")} finally {raw.close()}
  await assert.rejects(upgradeCopy(file,root,'broken'),/TOPIC_INDEX_MISMATCH/)
  const fixed=await repairCopy(file,root,'repaired')
  assert.equal(fixed.stats.changes,2)
  const s=open('repaired')
  assert.deepEqual(s.objects.history(uid),primary.objects.history(uid))
  assert.equal(s.search({kind:'learning',text:'解析'}).items[0].uid,uid)
  assert.throws(()=>checkDatabase(file),/TOPIC_INDEX_MISMATCH/)
  await assert.rejects(repairCopy(file,root,'study'),/DESTINATION_EXISTS/)
})

test('repair refuses missing older content even when current head is correct',async t=>{
  const {root,primary,file}=setup(t)
  primary.save(corrected)
  const raw=new DatabaseSync(file)
  try {raw.exec('DELETE FROM revisions WHERE version=1')} finally {raw.close()}
  await assert.rejects(repairCopy(file,root,'broken'),/MISSING_HISTORY/)
  assert.ok(!existsSync(join(root,'broken')))
})

test('missing indexes and triggers are detected on otherwise valid data and recreated from bundled SQL',async t=>{
  const {root,file,open}=setup(t)
  const db=new DatabaseSync(file)
  try {db.exec('DROP TRIGGER topic_learning; DROP INDEX change_time')} finally {db.close()}
  assert.throws(()=>checkDatabase(file),/MISSING_SCHEMA_OBJECT/)
  await repairCopy(file,root,'review')
  const copy=open('review')
  copy.save(corrected)
  assert.equal(copy.timeline.browse({kind:'learning',topic:'Rust'}).items[0].version,2)
  assert.equal(checkDatabase(join(root,'review',databaseName)).changes,2)
  assert.throws(()=>checkDatabase(file),/MISSING_SCHEMA_OBJECT/)
})

test('an unexpected definition using a familiar name is not silently replaced',async t=>{
  const {root,file}=setup(t)
  const db=new DatabaseSync(file)
  try {db.exec('DROP INDEX change_time; CREATE INDEX change_time ON changes(seq)')} finally {db.close()}
  await assert.rejects(repairCopy(file,root,'wrong'),/SCHEMA_MISMATCH/)
  assert.ok(!existsSync(join(root,'wrong')))
})

test('historical evidence offsets must resolve to complete Unicode text, not half an emoji',async t=>{
  const {primary:s,file,root}=setup(t)
  const user='📘借用'
  s.archive({policy:'record',conversationId:'c',sourceId:'one',user,assistant:'答'})
  const {uid}=s.objects.locate('turn','one')
  const evidence={uid,part:'user',quote:'📘',stance:'supports',version:1}
  const claim={basis:'self_report',state:'accepted',scope:'demo',facet:'topic',requestId:'r',
    statement:'笔记',expectedVersion:0}
  assert.throws(()=>s.memory.record({...claim,evidence:[{...evidence,quote:user[0]}]}))
  assert.equal(s.memory.record({...claim,evidence:[evidence]}).status,'saved')
  assert.equal(checkDatabase(file).objects,3)
  const db=new DatabaseSync(file)
  try {db.exec('UPDATE claim_evidence SET end_offset=1')} finally {db.close()}
  assert.throws(()=>checkDatabase(file),/BROKEN_QUOTE/)
  await assert.rejects(repairCopy(file,root,'review'),/BROKEN_QUOTE/)
  assert.ok(!existsSync(join(root,'review')))
})

test('every supported starting version reaches the release schema without touching the source',async t=>{
  const root=mkdtempSync(join(tmpdir(),'toknow-versions-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5}))
  for(let v=1;v<=schemaVersion;v++) {
    const parent=join(root,'old-'+v)
    legacy(parent,v).close()
    const source=join(parent,'study',databaseName)
    const bytes=readFileSync(source)
    const upgraded=await upgradeCopy(source,root,'new-'+v)
    assert.equal(upgraded.stats.schema,schemaVersion)
    assert.deepEqual(readFileSync(source),bytes)
  }
})

test('check detects lost image binding even if another turn still references the image',t=>{
  const {primary,file}=setup(t)
  const bytes=pattern(),digest=fingerprint(bytes)
  for (const sourceId of ['a','b'])
    primary.archive({policy:'record',sourceId,conversationId:'c',user:'',assistant:'ok',messages:[
      {id:'u',role:'user',text:'',phase:null,parts:Array(2).fill({type:'image',digest})},
      {id:'r',role:'assistant',text:'ok',phase:null}
    ]},new Map([[digest,{type:'image/png',bytes}]]))
  assert.equal(checkDatabase(file).images,1)
  const raw=new DatabaseSync(file)
  try {raw.exec("DELETE FROM transcript_images WHERE source_id='a'")} finally {raw.close()}
  assert.throws(()=>checkDatabase(file),/MISSING_ATTACHMENT/)
})

test('restore checks manifest version against the original before migration',async t=>{
  const {save,restore}=setup(t)
  const {path}=await save()
  const file=join(path,'manifest.json')
  const info=JSON.parse(readFileSync(file))
  writeFileSync(file,JSON.stringify({...info,schema:5}))
  await assert.rejects(restore(path),/SNAPSHOT_SCHEMA_MISMATCH/)
})
test('maintenance commands work with Unicode paths and never create a misspelled source',t=>{
  const {root,open}=setup(t)
  function cli(action,workspace,...extra) {
    return spawnSync(process.execPath,['src/maintenance/cli.mjs',action,'--root',root,'--workspace',workspace,...extra],
      {encoding:'utf8',windowsHide:true})
  }
  for(const operation of ['check','storage','audit','status']) assert.equal(cli(operation,'study').status,0)
  assert.notEqual(cli('storage','study','--gzip').status,0)
  assert.ok(!existsSync(join(root,'absent')))
  assert.notEqual(cli('check','absent').status,0)
  assert.notEqual(cli('audit','absent').status,0)
  assert.ok(!existsSync(join(root,'absent')))
  const backup=cli('backup','study','--path',join(root,'临时 备份'))
  assert.equal(backup.status,0,backup.stderr)
  const {path}=JSON.parse(backup.stdout)
  assert.equal(cli('restore','review','--path',path).status,0)
  assert.notEqual(cli('restore','review','--path',path).status,0)
  assert.equal(open('review').resume({}).version,1)
  assert.equal(JSON.parse(cli('status','review').stdout).state.after,1)
})

test('storage report reconciles allocated pages, separates WAL and counts shared images without disclosing content',t=>{
  const {primary:s,file}=setup(t)
  const bytes=pattern(),digest=fingerprint(bytes)
  const user='私人的话'.repeat(400)
  for(const sourceId of ['x','y']) s.archive({sourceId,user,policy:'record',conversationId:'demo',assistant:'答',messages:[
    {id:'u',role:'user',text:user,phase:null,parts:[{type:'text',text:user},{type:'image',digest}]},
    {id:'a',role:'assistant',text:'答',phase:null}
  ]},new Map([[digest,{type:'image/png',bytes}]]))
  const report=storageUsage(file)
  assert.equal(report.media.originals,1)
  assert.equal(report.media.attachments,2)
  assert.equal(report.media.reusedBytes,bytes.length)
  assert.equal(report.messages.compact,2)
  assert.ok(report.disk.wal>0)
  if(report.buckets) {
    assert.ok(report.buckets.fullText.bytes>0)
    assert.ok(report.buckets.transcripts.indexBytes>0)
    assert.equal(Object.values(report.buckets).reduce((n,b)=>n+b.bytes,0)+report.freeBytes+report.otherPageBytes,
      report.logicalBytes)
    assert.ok(report.otherPageBytes>=0)
  }
  for(const word of [digest,user,first.topic,'demo']) assert.ok(!JSON.stringify(report).includes(word))
})
