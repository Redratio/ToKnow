import assert from 'node:assert/strict'
import {test} from 'node:test'
import {trial} from './project-flow.mjs'
import {hash} from '../src/modules/chapters.mjs'
import {data} from './sample-pdf.mjs'
import {blocks,detect} from '../src/core/passage-tools.mjs'

const topic='国家电网二批电工类考试'
test('desktop project import defaults to local-only with on-demand PDF page, explicit text consent is separate',async t=>{
  const f=trial({empty:true})
  t.after(()=>f.close())
  const project=f.db.projects.create({kind:'project',name:topic}).uid
  const pdf={project,topic,name:'图表.pdf',bytes:Buffer.from(data)}
  assert.equal((await f.call('importBook',{...pdf,share:true})).status,'stale')
  const r=await f.call('importBook',pdf)
  assert.equal(r.status,'saved')
  const ref={project,topic,version:r.version,section:1,uid:r.uid}
  assert.equal((await f.call('projectPreview',ref)).canQuote,false)
  const image=await f.call('projectFigure',ref)
  assert.match(image.url,/^data:image\/png/)
  const txt={project,topic,name:'选段.md',bytes:Buffer.from(ac),share:true,projectConsent:'text'}
  const saved=await f.call('importBook',txt)
  assert.equal(saved.status,'saved')
  assert.equal((await f.call('projectPreview',{...ref,uid:saved.uid})).canQuote,true)
  assert.equal((await f.call('projectReader',{project,book:saved.uid})).items[0].figures,false)
})
const ac='例1 RLC 串联，220 V，50 Hz，30 Ω，100 mH，50 μF。'
const node='例2\n\\[\\frac{U_A-18}{3}+\\frac{U_A}{6}=2\\]'
const table='例3\n|电流|电压|\n|---|---|\n|1|2|\n|2|4|\n|3|6|'
const body=['隔壁标记 🧭',ac,node,table].join('\n\n')
function fixture(t,figures=false){
  const f=trial()
  t.after(()=>f.close())
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')
  const {uid}=f.db.library.put({key:'synthetic',title:'模拟讲义',source:'合成',format:'pdf',topics:[topic],
    body,share:true,sharePages:true,pages:[{bytes,digest:hash(bytes)}]})
  const link={project:f.a,uid,topic,version:1,expectedRevision:0,excerpts:true,figures}
  assert.equal(f.db.projects.attach(link).status,'saved')
  const ref={uid,topic,version:1,section:1}
  const query=s=>({project:f.a,head:0,since:0,text:'这里呢？',passage:{...ref,offset:body.indexOf(s),length:s.length,linkRevision:1}})
  return {...f,link,query,ref}
}
test('reader keeps exact UTF-16 ranges and only offers unambiguous local tools',()=>{
  const list=blocks(body)
  assert.deepEqual(list.map(g=>g.kind),[undefined,'ac','balance','sheet'])
  for(const g of list)assert.equal(body.slice(g.offset,g.offset+g.text.length),g.text)
  assert.equal(detect(ac+'\n'+table).kind,undefined)
  assert.deepEqual(detect(table).sheet.rows,[[1,2],[2,4],[3,6]])
})
test('selection is re-read from scoped original with revision, bounds and experiment checks',async t=>{
  const {db,query,b,link,call}=fixture(t)
  const check=q=>db.projectMemory.snapshot(q)
  const q=query(ac)
  const first=check(q)
  assert.equal(first.data.selection.text,ac)
  assert.equal(JSON.stringify(first.data).includes('隔壁标记'),false)
  assert.equal(first.data.experiment.original.Hz,50)
  assert.equal(check(query(node)).data.experiment.circuit.injection,2)
  assert.equal(check(query(table)).data.experiment.rows.length,3)
  assert.equal(check({...q,fresh:true}).data.selection,undefined)
  assert.equal(check({...q,project:b}).status,'skipped')
  for(const patch of [{offset:body.indexOf('🧭')+1},{linkRevision:6},{version:2},{figure:true},{length:800}])
    assert.equal(check({...q,passage:{...q.passage,...patch}}).status,'skipped')
  const instrument={kind:'ac',turn:link.uid,v:1,index:90,values:{...first.data.experiment.original,Hz:100},parts:'wave'}
  assert.equal(check({...query(node),instrument}).status,'skipped')
  const turn=await call('projectAsk',{...q,instrument})
  assert.equal(turn.archive,'saved')
  db.projects.attach({...link,expectedRevision:1,excerpts:false})
  assert.equal(db.projectMemory.valid(first),false)
  assert.equal(check({...q,head:turn.head}).status,'skipped')
  assert.equal(check({...q,head:turn.head,passage:{...q.passage,linkRevision:2}}).status,'skipped')
})
test('local project preview is separate from explicitly attaching a permitted page',async t=>{
  const {call,calls,query,ref,a,b}=fixture(t,true)
  assert.match((await call('projectFigure',{project:a,...ref})).url,/^data:image/)
  assert.equal((await call('projectFigure',{project:b,...ref})).url,undefined)
  const q=query(ac)
  const first=await call('projectAsk',q)
  assert.equal(calls[0].turn.input.length,1)
  const second=await call('projectAsk',{...q,head:first.head,passage:{...q.passage,figure:true}})
  assert.equal(calls[1].turn.input[1].type,'image')
  await call('projectAsk',{...q,head:second.head})
  assert.equal(calls[2].turn.input.length,1)
})
