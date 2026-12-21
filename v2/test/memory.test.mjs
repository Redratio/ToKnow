import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../src/store.mjs'
import { first,corrected } from './fixture.mjs'
import { saveSnapshot,restoreSnapshot } from '../src/maintenance/snapshots.mjs'

function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'toknow-claims-'))
  const handles=[]
  function open(space='study') {
    const db=openStore(root,space)
    handles.push(db)
    return db
  }
  const store=open()
  t.after(()=>{
    for(const h of handles.reverse()) h.close()
    rmSync(root,{recursive:true,force:true,maxRetries:5})
  })
  function turn(sourceId,user,quote=user) {
    store.archive({policy:'record',sourceId,conversationId:'test',user,assistant:'我猜所有视频都不适合你。'})
    const {uid,version}=store.objects.locate('turn',sourceId)
    return {uid,version,part:'user',stance:'supports',quote}
  }
  return {store,m:store.memory,turn,root,open}
}
const scope={facet:'教学偏好',scope:'Rust 入门'}
const input={...scope,requestId:'a',expectedVersion:0,basis:'self_report',state:'accepted',statement:'想从项目开始'}

test('hypothesis is never silently promoted and the original context survives a correction',t=>{
  const {turn,m,store}=setup(t)
  const a=turn('t1','🦀 这个视频没看完。','没看完')
  const b=turn('t2','我喜欢另一套教程。')
  const c=turn('t3','不是视频形式的问题，只是这位老师讲得太快。','这位老师讲得太快')
  const guess={...input,basis:'hypothesis',state:'candidate',statement:'不喜欢视频教学',
    evidence:[a,{...b,stance:'opposes'}]}
  assert.equal(m.record({...guess,state:'accepted'}).status,'review_required')
  const created=m.record(guess)
  assert.equal(created.status,'saved')
  assert.equal(m.record(guess).status,'duplicate')
  assert.equal(m.record({...guess,statement:'不同结论'}).status,'key_conflict')
  assert.deepEqual(m.active(scope).items,[])
  assert.equal(m.active({...scope,state:'candidate'}).items[0].statement,guess.statement)
  const then=m.inspect(created.uid)
  assert.equal(then.evidence.find(e=>e.stance==='supports').offset,'🦀 这个视频'.length)
  assert.equal(then.evidence.find(e=>e.stance==='opposes').quote,b.quote)
  const specific={...input,uid:created.uid,requestId:'b',expectedVersion:1,basis:'correction',
    statement:'这位老师节奏太快',scope:'课程 A',evidence:[c]}
  assert.equal(m.record(specific).version,2)
  assert.equal(m.record({...specific,requestId:'older'}).status,'conflict')
  assert.equal(m.record({...guess,uid:created.uid,expectedVersion:2,requestId:'try-again'}).status,'review_required')
  assert.equal(m.active({...scope,state:'candidate'}).items.length,0)
  assert.equal(m.active({...scope,scope:'课程 A'}).items[0].statement,specific.statement)
  assert.equal(m.inspect(created.uid,{knownThrough:then.seq}).statement,guess.statement)
  assert.equal(m.inspect(created.uid,{knownThrough:then.seq-1}),undefined)
  assert.equal(m.inspect(created.uid).evidence[0].quote,c.quote)
  assert.equal(store.documents.read(created.uid),undefined)
  assert.equal(store.access.inspect({uid:created.uid}).effective.assist,false)
  assert.equal(store.forAssistant('external').memory,undefined)
})

test('recorded and effective time differ, date bounds include start and exclude end',t=>{
  const {m,turn}=setup(t)
  const r=m.record({...input,validFrom:'2025-04-02T08:00:00+08:00',validUntil:'2025-05-01T00:00:00Z',
    evidence:[turn('e','上月想从项目开始')]})
  const active=at=>m.active({...scope,at}).items.length
  assert.equal(active('2025-04-01T23:59:59.999Z'),0)
  assert.equal(active('2025-04-02T00:00:00Z'),1)
  assert.equal(active('2025-05-01T00:00:00Z'),0)
  assert.notEqual(m.inspect(r.uid).occurred,'2025-04-02T00:00:00Z')
  assert.equal(m.active({...scope,scope:'其他课程',at:'2025-04-14T10:00:00Z'}).items.length,0)
})

test('source revision makes a conclusion immediately ineligible, while the audit path pins its old evidence',t=>{
  const {m,store,open}=setup(t)
  store.save(first)
  const progress=store.objects.locate('learning','Rust')
  const proof={uid:progress.uid,version:1,part:'progress',quote:'独立完成',stance:'supports'}
  const claim={...input,basis:'observation',statement:'目前记录为独立完成',evidence:[proof]}
  const r=m.record(claim)
  const before=m.inspect(r.uid)
  assert.equal(m.active(scope).items.length,1)
  open().save(corrected)
  assert.equal(m.active(scope).items.length,0)
  assert.equal(m.record({...claim,requestId:'stale'}).status,'stale_evidence')
  const audit=m.inspect(r.uid)
  assert.ok(audit.needsReview)
  assert.equal(audit.evidence[0].quote,'独立完成')
  assert.equal(m.inspect(r.uid,{knownThrough:before.seq}).needsReview,false)
})

test('correction invalidates recommendations through a claim in both graph directions and topic search',t=>{
  const {store:s,m,open}=setup(t)
  s.save(first)
  const subject=s.objects.locate('learning','Rust').uid
  const target=s.resources.put({key:'notes',source:'demo',expectedVersion:0,title:'深入',body:'借用检查'}).uid
  const r=m.record({...input,basis:'observation',statement:'完成独立练习',
    evidence:[{uid:subject,version:1,part:'progress',quote:'独立完成',stance:'supports'}]})
  const link={subject,target,predicate:'uses',basis:'inference',proof:r.uid,proofVersion:1,expectedVersion:0}
  const saved=s.relations.set(link)
  assert.equal(saved.status,'saved')
  function visible(n) {
    assert.equal(s.relations.neighbors({uid:subject,predicate:'uses'}).items.length,n)
    assert.equal(s.relations.neighbors({uid:target,predicate:'uses',direction:'in'}).items.length,n)
    for(const text of [undefined,'借用'])
      assert.equal(s.timeline.browse({kind:'resource',topic:'Rust',text}).items.length,n)
  }
  visible(1)
  open().save(corrected)
  visible(0)
  assert.equal(s.relations.set({...link,basis:'explicit',expectedVersion:1}).status,'stale_evidence')
  assert.equal(s.relations.history(saved.uid)[0].proof,r.uid)
  assert.equal(s.search({kind:'resource',text:'借用'}).items.length,1)
  s.timeline.rebuildTopics()
  visible(0)
})

test('hypotheses, expired claims and future preferences cannot be used as current proof',t=>{
  const {store:s,m,turn}=setup(t)
  s.save(first)
  const evidence=[turn('t1','这周先练项目。')]
  const subject=s.objects.locate('learning','Rust').uid
  const target=s.resources.put({key:'notes',source:'demo',expectedVersion:0,title:'深入',body:'借用检查'}).uid
  for(const fields of [
    {requestId:'guess',basis:'hypothesis',state:'candidate'},
    {requestId:'past',validUntil:'2001-01-01T00:00:00Z'},
    {requestId:'future',validFrom:'2999-01-01T00:00:00Z'}
  ]) {
    const claim=m.record({...input,...fields,evidence})
    assert.equal(s.relations.set({subject,target,predicate:'uses',basis:'explicit',proof:claim.uid,
      proofVersion:1,expectedVersion:0}).status,'stale_evidence')
  }
})

test('no fabricated quote, role confusion, repeated evidence or cross-space source',t=>{
  const {turn,store,m,open}=setup(t)
  const a=turn('t1','好好学习好好学习','好好学习')
  const record=e=>m.record({...input,evidence:[e]})
  assert.throws(()=>record(a),/AMBIGUOUS_QUOTE/)
  assert.throws(()=>record({...a,quote:'没有说过'}),/QUOTE_NOT_FOUND/)
  assert.throws(()=>record({...a,part:'assistant',quote:'我猜'}),/USER_EVIDENCE_REQUIRED/)
  assert.throws(()=>record({...a,offset:2}),/QUOTE_NOT_FOUND/)
  assert.throws(()=>m.record({...input,evidence:[a,a]}))
  assert.equal(open('other').memory.record({...input,evidence:[a]}).status,'stale_evidence')
  assert.equal(store.objects.poll('scan').events.length,1)
  assert.equal(record({...a,offset:4}).status,'saved')
})

test('topic opt-out, backup and non-reappearance of rejected claims',async t=>{
  const {store,m,root,turn,open}=setup(t)
  const source=turn('t','喜欢项目练习')
  const r=m.record({...input,evidence:[source]})
  const correction=turn('t2','上一条是举例')
  m.record({...input,requestId:'reject',uid:r.uid,expectedVersion:1,basis:'correction',
    state:'rejected',statement:'前文属于假设',evidence:[correction]})
  store.access.configure({target:{kind:'claim'},expectedVersion:0,allow:{store:false,assist:false,send:false}})
  assert.equal(m.record({...input,requestId:'extra',evidence:[source]}).status,'skipped')
  const {path}=await saveSnapshot(root,'study',join(root,'copies'))
  await restoreSnapshot(path,root,'copy')
  const restored=open('copy')
  assert.deepEqual(restored.memory.active(scope).items,[])
  assert.equal(restored.memory.inspect(r.uid).state,'rejected')
  assert.equal(restored.memory.inspect(r.uid).evidence[0].quote,correction.quote)
  assert.equal(restored.access.inspect({kind:'claim'}).effective.store,false)
})

test('a progress summary and its original turn are one source, with a bounded impact preview',t=>{
  const {store,m,turn}=setup(t)
  const raw=turn('codex:session:1','今天试了借用练习。','借用练习')
  store.save({...first,sourceId:'codex:session:1'})
  const uid=store.objects.locate('learning','Rust').uid
  const progress={uid,version:1,part:'progress',quote:'借用练习',stance:'supports'}
  assert.throws(()=>m.record({...input,evidence:[raw,progress]}),/DUPLICATE_EVIDENCE/)
  const change=m.record({...input,evidence:[raw]})
  m.record({...input,requestId:'other',evidence:[raw]})
  const resource=store.resources.put({source:'test',key:'book',expectedVersion:0,title:'例题',body:'内容'})
  const link=store.relations.set({subject:uid,target:resource.uid,predicate:'uses',proof:raw.uid,
    proofVersion:1,expectedVersion:0,basis:'explicit'})
  const trace=store.provenance.inspect({uid:raw.uid,limit:1})
  assert.equal(trace.claims.items.length,1)
  assert.ok(trace.claims.truncated)
  assert.equal(trace.derived.items[0].uid,uid)
  assert.equal(trace.proofFor.items[0].uid,link.uid)
  assert.equal(store.provenance.inspect({uid}).origin.uid,raw.uid)
  assert.ok(store.provenance.inspect({uid:raw.uid}).claims.items.some(c=>c.uid===change.uid))
  assert.ok(!JSON.stringify(trace).includes(raw.quote))
  assert.equal(store.provenance.inspect({uid,version:3}),undefined)
})
