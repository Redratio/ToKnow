import { mkdtempSync,rmSync,statSync } from 'node:fs'
import { tmpdir,cpus } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { legacy } from './legacy.mjs'
import { openStore } from '../src/store.mjs'
import { feedSQL,searchSQL } from '../src/core/index.mjs'
import { lookupSQL } from '../src/core/catalog.mjs'
import { linksSQL } from '../src/core/relations.mjs'
import { first } from './fixture.mjs'
import { schemaVersion } from '../src/db/database.mjs'

const n=Number(process.argv[2]??100000)
if (!Number.isInteger(n) || n<10000 || n>1000000) throw Error('Use 10000 to 1000000')
const root=mkdtempSync(join(tmpdir(),'toknow-bench-'))
const file=join(root,'study','toknow-probe.sqlite')
let db,store
function sample(fn) {
  const runs=[]
  for(let i=-10;i<100;i++){
    const start=performance.now()
    fn(i+10)
    if(i>=0) runs.push(performance.now()-start)
  }
  runs.sort((a,b)=>a-b)
  return [runs[49],runs[94]].map(ms=>Number(ms.toFixed(3)))
}
try {
  db=legacy(root,3)
  db.exec(`WITH RECURSIVE gen(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM gen WHERE n<${n})
    INSERT INTO transcripts(source_id,conversation_id,user_text,assistant_text,created_at)
    SELECT 'codex:c:'||n,'thread-'||(n/10),
      CASE WHEN n%997=0 THEN '借用检查 E0382 C++ &str' ELSE '练习记录' END || ' item_'||n,
      '复习第 '||n||' 题',strftime('%Y-%m-%dT%H:%M:%fZ',1451606400+(n*315360000/${n}),'unixepoch') FROM gen`)
  db.close()
  db=null
  const base=statSync(file).size
  const started=performance.now()
  store=openStore(root,'study')
  const migration=(performance.now()-started)/1000
  console.log('Migrated',n,'turns in',migration.toFixed(2),'s')
  // A small, sparse set of source-backed topic links among the ten years of turns.
  for(let i=0;i<100;i++) {
    const id=Math.floor((i+1)*n/100)
    const saved=store.save({...first,requestId:'req-'+i,sourceId:'codex:c:'+id,expectedVersion:i})
    assert.equal(saved.status,'saved')
  }
  const max=Math.floor(n/997)
  assert.equal(store.search({kind:'turn',text:'借用',limit:100}).items.length,Math.min(100,max))
  const find=i=>store.objects.locate('turn','codex:c:'+(1+(i*7919)%n))
  const search=text=>store.search({kind:'turn',text})
  const browse=input=>store.timeline.browse({kind:'turn',from:'2019-01-01T00:00:00Z',
    until:'2023-01-01T00:00:00Z',...input})
  const latencies={
    locate:sample(i=>assert.ok(find(i))),
    resume:sample(()=>assert.equal(store.resume({topic:first.topic}).version,100)),
    dated:sample(()=>assert.equal(browse({}).items.length,20)),
    occurrence:sample(()=>assert.equal(store.time.recall({kind:'turn',from:'2019-01-01T00:00:00Z',
      until:'2023-01-01T00:00:00Z'}).items.length,20)),
    absentDay:sample(()=>assert.equal(store.time.recall({kind:'turn',from:'2027-01-01T00:00:00Z',
      until:'2027-01-02T00:00:00Z'}).items.length,0)),
    topicAndDate:sample(()=>assert.equal(browse({topic:'Rust'}).items.length,20)),
    dateAndText:sample(()=>assert.ok(browse({text:'E0382'}).items.length)),
    combined:sample(()=>assert.equal(browse({topic:'Rust',text:'练习'}).items.length,20)),
    recent:sample(()=>assert.equal(store.recent({kind:'turn'}).items.length,20)),
    popular:sample(()=>assert.equal(search('练习').items.length,20)),
    phrase:sample(()=>assert.ok(search('借用').items.length)),
    code:sample(()=>assert.ok(search('E0382').items.length)),
    exact:sample(i=>{
      const text='item_'+(1+(i*7919)%n)
      const hits=search(text).items
      assert.equal(hits.length,1)
      assert.ok(store.documents.read(hits[0].uid).text.includes(text))
    })
  }
  const rebuildStart=performance.now()
  assert.equal(store.documents.rebuild(),n+1)
  console.log('Rebuilt in',((performance.now()-rebuildStart)/1000).toFixed(2),'s')
  assert.equal(search('item_'+n).items.length,1)
  store.close()
  store=null
  db=new DatabaseSync(file,{readOnly:true})
  const plan=(query,...args)=>db.prepare('EXPLAIN QUERY PLAN '+query).all(...args).map(r=>r.detail)
  const plans={
    lookup:plan(lookupSQL,'turn','turn-1'),feed:plan(feedSQL,'turn',n,20),
    search:plan(searchSQL,'domain:turn AND words:"E0382"',n,'turn',20),
    out:plan(linksSQL('out'),'now',1,'uses',0,20),in:plan(linksSQL('in'),'now',1,'uses',0,20)
  }
  console.log(JSON.stringify({n,schemaVersion,node:process.version,cpu:cpus()[0].model,baseBytes:base,
    bytes:statSync(file).size,p50p95ms:latencies,plans},null,2))
} finally {
  store?.close()
  db?.close()
  rmSync(root,{recursive:true,force:true,maxRetries:5})
}
