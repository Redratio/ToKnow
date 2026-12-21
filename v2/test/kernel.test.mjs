import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openStore } from '../src/store.mjs'
import { first,corrected } from './fixture.mjs'
import { legacy } from './legacy.mjs'
import { feedSQL,searchSQL } from '../src/core/index.mjs'
import { linksSQL } from '../src/core/relations.mjs'

function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'toknow-kernel-'))
  const handles=[]
  t.after(()=>{
    for(const h of handles.reverse()) h.close()
    rmSync(root,{recursive:true,force:true,maxRetries:5})
  })
  function keep(h){handles.push(h);return h}
  return {root,open:(space='study')=>keep(openStore(root,space)),
    db:()=>keep(new DatabaseSync(join(root,'study','toknow-probe.sqlite')))}
}
const doc={key:'book:1',expectedVersion:0,title:'借用规则',source:'manual',body:'C++ &str E0382 left_pad'}
test('progress may only derive from a recorded Codex turn while the thread is allowed',t=>{
  const s=setup(t).open()
  const sourceId='codex:study:t1'
  assert.equal(s.save({...first,sourceId}).status,'skipped')
  s.archive({policy:'record',conversationId:'study',sourceId,user:'问题',assistant:'回答'})
  assert.equal(s.save({...first,sourceId}).status,'saved')
  s.exclude('study')
  assert.equal(s.save({...corrected,sourceId}).status,'skipped')
  assert.equal(s.resume({}).version,1)
  assert.equal(s.objects.poll('derive').events.length,2)
})
function seed(s) {
  s.save(first)
  const a=s.objects.locate('learning','Rust')
  const b=s.resources.put(doc)
  return {subject:a.uid,target:b.uid,predicate:'uses',proof:a.uid,proofVersion:1,
    expectedVersion:0,basis:'inference'}
}

test('alias ambiguity, stable identity and pinned history across a rename',t=>{
  const ctx=setup(t),s=ctx.open()
  const a=s.resources.put(doc)
  const b=s.resources.put({...doc,key:'book:2'})
  assert.notEqual(a.uid,b.uid)
  assert.equal(s.resources.put({...doc,title:'改名'}).status,'conflict')
  const edit=s.resources.put({...doc,expectedVersion:1,title:'所有权'})
  assert.equal(edit.uid,a.uid)
  assert.deepEqual(s.resolveAlias('借用规则').map(x=>x.uid),[a.uid,b.uid])
  assert.equal(s.resources.read(a.uid,1).title,doc.title)
  assert.equal(s.resources.read(a.uid).title,'所有权')
  assert.equal(ctx.open('other').resources.read(a.uid),undefined)
  assert.equal(ctx.open().objects.locate('resource',doc.key).uid,a.uid)
})

test('a correction invalidates stale evidence in both directions even before an event is read',t=>{
  const ctx=setup(t),s=ctx.open(),r=seed(s)
  const edge=s.relations.set(r)
  const out=()=>s.relations.neighbors({uid:r.subject,predicate:'uses'}).items
  const incoming=()=>s.relations.neighbors({uid:r.target,predicate:'uses',direction:'in'}).items
  assert.equal(out()[0].uid,r.target)
  assert.equal(incoming()[0].relation,edge.uid)
  s.save(corrected)
  assert.equal(out().length+incoming().length,0)
  assert.equal(s.relations.set(r).status,'stale_evidence')
  const review={...r,expectedVersion:1,proofVersion:2,basis:'correction'}
  assert.equal(s.relations.set({...review,state:'rejected'}).version,2)
  assert.equal(s.relations.set({...review,expectedVersion:2,basis:'inference'}).status,'review_required')
  assert.equal(out().length,0)
  assert.equal(s.relations.set({...review,expectedVersion:2}).uid,edge.uid)
  assert.equal(out()[0].proofVersion,2)
  assert.equal(s.objects.history(edge.uid).length,3)
  assert.deepEqual(s.relations.history(edge.uid).map(r=>[r.state,r.proofVersion]),
    [['active',2],['rejected',2],['active',1]])
  assert.equal(s.relations.set({...review,expectedVersion:3,validUntil:'2001-01-01T00:00:00Z'}).version,4)
  assert.equal(incoming().length,0)
  assert.throws(()=>s.relations.set({...r,predicate:'cites'}),/INVALID_ENDPOINT/)
  assert.throws(()=>s.relations.set({...r,predicate:'invented'}))
  assert.deepEqual(ctx.db().prepare('PRAGMA foreign_key_check').all(),[])
})

test('FTS handles Han phrases, code punctuation, field scope, input syntax and paging',t=>{
  const s=setup(t).open()
  for(let i=0;i<5;i++) s.resources.put({...doc,key:'book:'+i})
  s.archive({policy:'record',sourceId:'t1',conversationId:'c1',user:'借用',assistant:'回答'})
  const hits=(text,kind='resource')=>s.search({kind,text}).items
  for(const term of ['借用','用','C++','E0382','&str','left_pad']) assert.equal(hits(term).length,5,term)
  for(const term of ['C','str','left','借规','" OR "']) assert.equal(hits(term).length,0,term)
  assert.equal(hits('借用','turn').length,1)
  const read=before=>s.search({text:'借用',kind:'resource',limit:2,before})
  const a=read(),b=read(a.before),c=read(b.before)
  assert.equal(c.before,null)
  assert.equal(new Set([...a.items,...b.items,...c.items].map(x=>x.uid)).size,5)
  assert.throws(()=>s.recent({kind:'turn',limit:5000}))
  s.save(first)
  assert.equal(hits('独立完成','learning').length,1)
  s.save(corrected)
  assert.equal(hits('独立完成','learning').length,0)
  assert.equal(hits('解析','learning').length,1)
})

test('replay is idempotent, consumer offsets independent, failed index write rolls everything back',t=>{
  const ctx=setup(t),s=ctx.open()
  s.save(first)
  s.save(first)
  s.save(corrected)
  const events=s.objects.poll('summaries').events
  assert.equal(events.length,2)
  assert.ok(!JSON.stringify(events).includes(corrected.attempt))
  assert.throws(()=>s.objects.ack('summaries',events[1].seq),/OUT_OF_ORDER/)
  assert.ok(s.objects.ack('summaries',events[0].seq))
  assert.equal(s.objects.ack('summaries',events[0].seq),false)
  assert.equal(ctx.open().objects.poll('summaries').events.length,1)
  assert.equal(s.objects.poll('diagnostics').events.length,2)
  const db=ctx.db()
  db.exec('DROP TABLE terms')
  assert.throws(()=>s.save({...first,requestId:'third',expectedVersion:2}))
  assert.equal(s.resume({}).version,2)
  assert.equal(s.objects.poll('diagnostics').events.length,2)
})

test('malformed v3 payload rolls back migration without changing versions or records',t=>{
  const ctx=setup(t)
  const db=legacy(ctx.root,3)
  db.prepare('INSERT INTO revisions(topic,version,request_id,source_id,payload) VALUES(?,2,?,?,?)')
    .run('Rust','test','source',JSON.stringify(first))
  db.close()
  assert.throws(()=>ctx.open(),/NON_CONTIGUOUS_REVISION/)
  const check=ctx.db()
  assert.equal(check.prepare('PRAGMA user_version').get().user_version,3)
  assert.equal(check.prepare('SELECT count(*) n FROM revisions').get().n,1)
  assert.equal(check.prepare("SELECT count(*) n FROM sqlite_master WHERE name='objects'").get().n,0)
})

test('v3 migration and index rebuild preserve exact history, exclusions and stable IDs',t=>{
  const ctx=setup(t)
  const db=legacy(ctx.root,3)
  try {
    const put=db.prepare('INSERT INTO revisions(topic,version,request_id,source_id,payload) VALUES(?,?,?,?,?)')
    for(const r of [first,corrected]) put.run(r.topic,r.expectedVersion+1,r.requestId,r.sourceId,JSON.stringify(r))
    db.exec("INSERT INTO excluded_threads VALUES('private')")
    db.prepare('INSERT INTO transcripts(source_id,conversation_id,user_text,assistant_text) VALUES(?,?,?,?)')
      .run('turn-2','prior','我看了解析','换一道题')
  } finally {db.close()}
  const s=ctx.open()
  const old=s.objects.locate('learning','Rust')
  assert.equal(old.version,2)
  assert.equal(s.excluded('private'),true)
  assert.equal(s.save(corrected).status,'duplicate')
  assert.match(s.documents.read(old.uid,1).text,/独立完成/)
  assert.match(s.documents.read(old.uid).text,/看了解析/)
  const original=s.objects.locate('turn','turn-2')
  assert.equal(s.objects.history(original.uid)[0].source,'turn-2')
  const resource=s.resources.put(doc)
  s.relations.set({subject:resource.uid,predicate:'cites',target:original.uid,proof:original.uid,
    proofVersion:1,basis:'explicit',expectedVersion:0})
  const before=s.objects.poll('replay').events
  ctx.db().exec("INSERT INTO terms(terms) VALUES('delete-all')")
  assert.equal(s.documents.rebuild(),3)
  assert.deepEqual(s.objects.poll('replay').events,before)
  assert.equal(s.search({kind:'turn',text:'解析'}).items[0].uid,original.uid)
  assert.equal(s.search({kind:'learning',text:'独立完成'}).items.length,0)
  assert.equal(s.search({kind:'resource',text:'E0382'}).items[0].uid,resource.uid)
  assert.equal(ctx.open().objects.locate('learning','Rust').uid,old.uid)
})

test('a stale edge consumes a bounded cursor slot without hiding subsequent matches',t=>{
  const s=setup(t).open(),r=seed(s)
  s.relations.set(r)
  const b=s.resources.put({...doc,key:'second'})
  s.relations.set({...r,target:b.uid,proof:b.uid})
  s.save(corrected)
  const q={uid:r.subject,predicate:'uses',limit:1}
  const a=s.relations.neighbors(q)
  assert.equal(a.items.length,0)
  assert.ok(a.after)
  const next=s.relations.neighbors({...q,after:a.after})
  assert.equal(next.items[0].uid,b.uid)
  assert.equal(next.after,null)
})

test('plans use seek indexes for feed and both relation directions, FTS never sorts the full hit set',t=>{
  const ctx=setup(t)
  seed(ctx.open())
  const db=ctx.db()
  function plan(sql,...params) {
    const rows=db.prepare('EXPLAIN QUERY PLAN '+sql).all(...params).map(r=>r.detail).join('\n')
    assert.doesNotMatch(rows,/TEMP B-TREE|SCAN (?:objects|changes|links|o |c |l )/)
    return rows
  }
  assert.match(plan(feedSQL,'turn',10,20),/object_feed/)
  assert.match(plan(searchSQL,'domain:turn AND words:"abc"',10,'turn',20),/VIRTUAL TABLE INDEX .*M/)
  for(const dir of ['in','out'])
    assert.match(plan(linksSQL(dir),'now',1,'uses',0,10),new RegExp('link_'+dir))
})
