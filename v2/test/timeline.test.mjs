import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openStore } from '../src/store.mjs'
import { databaseName } from '../src/db/database.mjs'
import { candidateLimit,byTimeSQL,byTopicSQL } from '../src/core/timeline.mjs'
import { first,corrected } from './fixture.mjs'
import { legacy } from './legacy.mjs'

function setup(t,count=0) {
  const root=mkdtempSync(join(tmpdir(),'toknow-time-'))
  if(count) {
    const old=legacy(root,3)
    try{
      const put=old.prepare('INSERT INTO transcripts(source_id,conversation_id,user_text,assistant_text,created_at) VALUES(?,?,?,?,?)')
      old.exec('BEGIN')
      for(let i=0;i<count;i++) {
        const date=new Date(Date.UTC(2025,0,1)+Math.floor(i/20)*1000)
        put.run('codex:c:'+i,'c','借用 '+(i%100===0?'E0382':'简单')+' item_'+i,'复习',date.toISOString())
      }
      old.exec('COMMIT')
    } finally {old.close()}
  }
  const s=openStore(root,'study')
  const db=new DatabaseSync(join(root,'study',databaseName))
  t.after(()=>{db.close();s.close();rmSync(root,{recursive:true,force:true,maxRetries:5})})
  return {s,db}
}
function all(s,filter) {
  const result=[]
  let cursor
  do {
    const page=s.timeline.browse({...filter,cursor})
    result.push(...page.items)
    cursor=page.cursor??undefined
    assert.ok(result.length<10000)
  } while(cursor)
  return result
}
test('date bounds are half-open, timezone aware and stable for identical timestamps',t=>{
  const {s}=setup(t,450)
  const q={kind:'turn',from:'2025-01-01T08:00:02+08:00',until:'2025-01-01T00:00:04Z',limit:7}
  const page=s.timeline.browse(q)
  assert.equal(page.items[0].recordedAt,'2025-01-01T00:00:03.000Z')
  assert.deepEqual(all(s,q).map(r=>r.head),Array.from({length:40},(_,i)=>80-i))
  assert.throws(()=>s.timeline.browse({...q,from:q.until}),/INVALID_RANGE/)
  assert.throws(()=>s.timeline.browse({...q,from:'2025-01-01'}))
  assert.throws(()=>s.timeline.browse({...q,text:'不同查询',cursor:page.cursor}),/INVALID_CURSOR/)
  assert.equal(s.timeline.browse({...q,topic:'无法定位'}).items.length,0)
})

test('broad and rare terms share time semantics, cursor never includes new appends',t=>{
  const {s}=setup(t,2400)
  for(const text of ['借用','E0382','item_101']) {
    const q={kind:'turn',text,limit:6,until:'2025-01-01T00:00:30Z'}
    const hits=all(s,q)
    assert.equal(hits.length,text==='借用'?600:text==='E0382'?6:1)
    assert.equal(new Set(hits.map(h=>h.uid)).size,hits.length)
    for(const r of hits) assert.ok(s.documents.read(r.uid,r.version).text.includes(text))
  }
  const a=s.timeline.browse({kind:'turn',limit:3})
  s.archive({policy:'record',sourceId:'later',conversationId:'c',user:'更新',assistant:'新回复'})
  const b=s.timeline.browse({kind:'turn',limit:3,cursor:a.cursor})
  assert.deepEqual(b.items.map(r=>r.head),[2397,2396,2395])
})
test('topic-to-turn follows registered source, never the presence of a topic word',t=>{
  const {s}=setup(t,600)
  s.save({...first,sourceId:'codex:c:400'})
  s.save({...corrected,sourceId:'codex:c:105'})
  s.archive({policy:'record',sourceId:'later',conversationId:'c',user:'讨论 Rust E0382',assistant:'答'})
  const q={kind:'turn',topic:'Rust',limit:1}
  assert.deepEqual(all(s,q).map(x=>x.head),[401,106])
  assert.equal(all(s,{...q,text:'E0382'})[0].head,401)
  assert.deepEqual(all(s,{...q,text:'借用'}).map(x=>x.head),[401,106])
  assert.equal(all(s,{...q,kind:'learning'})[0].version,2)
  assert.equal(all(s,{...q,kind:'learning',text:'独立完成'}).length,0)
  assert.equal(s.timeline.rebuildTopics(),3)
  assert.deepEqual(all(s,q).map(x=>x.head),[401,106])
})

test('resource updates maintain topic routes and corrections remove old evidence from every search path',t=>{
  const {s}=setup(t)
  const draft={key:'doc',title:'借用章节',source:'test',expectedVersion:0,body:'E0382'}
  const resource=s.resources.put(draft)
  s.save(first)
  const subject=s.objects.locate('learning','Rust').uid
  const link={subject,target:resource.uid,predicate:'uses',proof:subject,proofVersion:1,
    basis:'explicit',expectedVersion:0}
  s.relations.set(link)
  const q={kind:'resource',topic:'Rust'}
  assert.equal(all(s,q)[0].version,1)
  s.resources.put({...draft,expectedVersion:1,body:'新内容'})
  assert.equal(all(s,q)[0].version,2)
  assert.equal(all(s,{...q,text:'E0382'}).length,0)
  assert.equal(all(s,{...q,text:'新内容'})[0].version,2)
  s.save(corrected)
  assert.equal(all(s,q).length,0)
  assert.equal(all(s,{...q,text:'新内容'}).length,0)
  s.relations.set({...link,expectedVersion:1,proofVersion:2})
  assert.equal(all(s,q).length,1)
  s.relations.set({...link,expectedVersion:2,proofVersion:2,state:'ended'})
  assert.equal(all(s,q).length,0)
  s.timeline.rebuildTopics()
  assert.equal(all(s,q).length,0)
})
test('obsolete revisions are bounded and a continuation can cross a page with zero valid rows',t=>{
  const {s}=setup(t)
  s.save({...first,topic:'旧科目',requestId:'older'})
  const db=s.timeline
  for(let i=0;i<candidateLimit*2+5;i++)
    s.save({...first,requestId:'loop-'+i,expectedVersion:i})
  const page=db.browse({kind:'learning',limit:2})
  assert.equal(page.items.length,1)
  assert.ok(page.partial)
  const next=db.browse({kind:'learning',limit:2,cursor:page.cursor})
  assert.deepEqual(next.items,[])
  assert.ok(next.partial)
  const last=db.browse({kind:'learning',limit:2,cursor:next.cursor})
  assert.equal(last.items[0].version,1)
  assert.equal(last.cursor,null)
})
test('both timeline plans seek, without an unbounded sort',t=>{
  const {db}=setup(t,100)
  function plan(sql,...params){
    const details=db.prepare('EXPLAIN QUERY PLAN '+sql).all(...params).map(row=>row.detail).join('\n')
    assert.doesNotMatch(details,/TEMP B-TREE|SCAN (?:c |t )/)
    return details
  }
  assert.match(plan(byTimeSQL,'turn',0,999,200,500,10),/change_time/)
  assert.match(plan(byTopicSQL,'now',123,'turn',0,999,200,500,10),/topic_time/)
})
