import {test} from 'node:test'
import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'

test('a shelf refresh leaves chat and draft restoration available, and rechecks a changed decision',async t=>{
  const f=trial()
  t.after(()=>f.close())
  const {call,a,b,c}=f
  f.control.reply='交付时由两人签名。\nTK_OUTPUT {"title":"交接单"}'
  const written=await call('projectAsk',{project:a,head:0,since:0,text:'写交接单'})
  const first=await call('projectDecision',{project:a,head:written.head,text:'改为三人签名'})
  let settled=false
  const shelf=call('projectShelf',{project:a}).finally(()=>{settled=true})
  const again=call('projectShelf',{project:a})
  const {draft}=await call('projectHistory',{project:b})
  const save=await call('projectDraft',{project:b,...draft,value:'电路题写到这里',start:1,end:3})
  assert.equal(save.revision,1)
  f.control.reply='今天核对清单'
  assert.equal((await call('projectAsk',{project:c,head:0,since:0,text:'下一步呢'})).text,f.control.reply)
  const restored=(await call('projectHistory',{project:b})).draft
  assert.equal(restored.value,'电路题写到这里')
  assert.equal(restored.end,3)
  assert.equal(settled,false)
  assert.equal((await call('projectDecision',{project:a,head:first.head,text:'改为一人签名'})).status,'saved')
  const current=await shelf
  assert.match(current.reviews[0].hint,/一人签名/)
  assert.deepEqual(await again,current)
  assert.deepEqual((await call('projectShelf',{project:b})).reviews,[])
})

test('a pause from another connection invalidates queued or running reads',async t=>{
  const f=trial()
  t.after(()=>f.close())
  const requests=['projectShelf','nextAction'].map(action=>f.call(action,action==='projectShelf'?{project:f.a}:{}))
  f.db.access.pause(true)
  for(const result of await Promise.all(requests))assert.deepEqual(result,{paused:true})
})

test('shutting down with live reads resolves them without returning late data',async()=>{
  const f=trial()
  const pending=[f.a,f.b].map(project=>f.call('projectShelf',{project}))
  await f.close()
  for(const r of await Promise.all(pending))assert.equal(r.status,'closed')
})

test('a recording pause during parsing discards the pending book even after resuming',async t=>{
  const f=trial()
  t.after(()=>f.close())
  const topic='电路基础'
  const incoming=f.call('importBook',{name:'临时.md',topic,bytes:Buffer.from('# 第一章\n电桥零点')})
  f.db.access.pause(true)
  f.db.access.pause(false)
  assert.equal((await incoming).status,'stale')
  assert.equal(f.db.library.find({topic,text:'电桥零点'}).items.length,0)
})

test('indexing a book preserves another project draft and search offsets',async t=>{
  const f=trial()
  t.after(()=>f.close())
  const {call,b}=f
  const topic='电路基础'
  const bytes=Buffer.from('# 第一章\n'+'电压波形。'.repeat(4000)+'\n# 第二章\n电桥零点')
  const incoming=call('importBook',{name:'模拟材料.md',topic,bytes})
  const {draft}=await call('projectHistory',{project:b})
  assert.equal((await call('projectDraft',{...draft,project:b,value:'先记下',start:3,end:3})).revision,1)
  const book=await incoming
  assert.equal(book.status,'saved')
  const hit=f.db.library.find({topic,text:'电桥零点'}).items[0]
  assert.equal(hit.uid,book.uid)
  assert.equal(hit.section,book.sections)
  assert.equal((await call('projectHistory',{project:b})).draft.value,'先记下')
})
