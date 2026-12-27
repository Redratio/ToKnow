import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import sharp from 'sharp'
import {openStore} from '../src/store.mjs'
import {workspace} from '../src/paths.mjs'
import {imageInput,fingerprint} from '../src/images.mjs'
import {describePixels} from '../src/desk/pixels.mjs'
import {idleIndex} from '../src/desk/idle.mjs'
import {desk} from '../src/desk/service.mjs'
import {operation} from '../src/modules/approval.mjs'
import {semanticBudget} from '../src/semantic-budget.mjs'

const topic='国家电网二批电工类考试'
const grid=color=>sharp(Buffer.from('<svg width="480" height="300"><rect width="480" height="300" fill="white"/><path stroke="'+color+'" stroke-width="5" fill="none" d="M40 40H440V260H40Z M40 145H440 M160 40V260 M320 40V260"/></svg>')).png().toBuffer()
const extract=async bytes=>({...await describePixels(bytes),text:'KX742'})
test('an unlabelled trace is searchable without a caption and is separate from grids',async t=>{
  const {s,archive}=setup(t)
  const bytes=await sharp(Buffer.from('<svg width="480" height="300"><rect width="480" height="300" fill="white"/><path stroke="black" stroke-width="4" fill="none" d="M45 35V255H440"/><path stroke="blue" stroke-width="5" fill="none" d="M45 150Q135 10 225 150T405 150"/></svg>')).png().toBuffer()
  const uid=archive(bytes)
  await s.visual.prepare(async b=>({...await describePixels(b),text:''}))
  assert.equal(s.visual.lookup({text:'蓝色波形图'})[0]?.uid,uid)
  assert.equal(s.visual.lookup({text:'表格'}).length,0)
})
function setup(t){
  const root=mkdtempSync(join(tmpdir(),'tk-visual-')),s=openStore(root,workspace)
  t.after(()=>{s.close();rmSync(root,{recursive:true,force:true})})
  function archive(bytes,sourceId='grid',others=[]){
    const digest=fingerprint(bytes),user='看看',assistant='好'
    s.archive({policy:'record',sourceId,conversationId:'misc',user,assistant,messages:[
      {id:'user',role:'user',text:user,phase:null,parts:[{type:'text',text:user},{type:'image',digest},...others.map(b=>({type:'image',digest:fingerprint(b)}))]},
      {id:'reply',role:'assistant',text:assistant,phase:'final_answer'}
    ]},new Map([bytes,...others].map(b=>[fingerprint(b),{type:'image/png',bytes:b}])))
    return s.objects.locate('turn',sourceId).uid
  }
  return {root,s,archive}
}
test('same upload, predicted concepts and visual similarity remain distinguishable',async t=>{
  const {s,root,archive}=setup(t)
  const a=await grid('blue'),b=await grid('red'),c=await grid('green')
  const uid=archive(a,'pair',[b])
  archive(c,'unrelated')
  for(let i=0;i<3;i++)assert.equal(await s.visual.prepare(extract),'ready')
  const ai=s.visual.concepts
  const app=desk(root,{demo:true})
  try{
    let now=10000,calls=0
    const budget=semanticBudget(()=>now)
    const infer=async bytes=>{
      calls++
      return {tags:bytes.equals(b)?['参数表']:['双通道','相位差']}
    }
    const work=()=>ai.prepare(infer,budget,()=>now)
    assert.equal(await work(),'skipped')
    assert.equal(calls,0)
    s.deskState.save({revision:0,text:'',picture:uid})
    const paired=await app.handle('suggest',{text:'同一次波形实验的另一张图呢？'})
    assert.deepEqual(paired.choices.map(x=>x.preview.digest),[a,b].map(fingerprint))
    assert.equal(paired.auto,false)
    ai.configure(true)
    assert.equal(await work(),'ready')
    assert.equal(await work(),'skipped')
    assert.equal(calls,1)
    now+=900001
    assert.equal(await work(),'ready')
    now+=900001
    assert.equal(await work(),'ready')
    const hits=(await app.handle('similar',{url:imageInput(a).url})).items
    assert.equal(hits[0].reason.split(' · ')[0],'相同原图')
    assert.equal(hits[1].reason,'同一轮上传')
    assert.equal(hits[1].digest,fingerprint(b))
    assert.match(hits[2].reason,/可能相关/)
    const q={text:'以前两路错开的那张图'}
    const r=await app.handle('suggest',q)
    assert.equal(r.auto,false)
    assert.equal(r.choices.length,2)
    assert.equal(r.choices.find(x=>x.preview.uid===uid).preview.digest,fingerprint(a))
    const wrong=fingerprint(c)
    const rejected=r.choices.find(x=>x.preview.digest===wrong)
    assert.equal((await app.handle('rejectVisual',{digest:wrong})).removed,true)
    assert.match((await app.handle('ask',{...q,pick:rejected.id})).error,/变化/)
    assert.equal((await app.handle('suggest',q)).choices.length,1)
    assert.equal(s.visual.lookup({text:'绿色表格'}).length,1)
    ai.configure(false)
    assert.deepEqual(s.visual.lookup({text:q.text}),[])
    assert.equal(ai.delay(),undefined)
    s.visual.rebuild()
    for(let i=0;i<3;i++)await s.visual.prepare(extract)
    ai.configure(true)
    for(let i=0;i<2;i++){now+=900001;assert.equal(await work(),'ready')}
    assert.equal(ai.delay(),undefined)
    assert.equal(s.visual.lookup({text:q.text}).some(x=>x.digest===wrong),false)
  }finally{await app.close()}
})
test('idle classification rejects arbitrary replies, paused work and stale permissions',async t=>{
  const {s,archive}=setup(t)
  const uid=archive(await grid('blue'))
  await s.visual.prepare(extract)
  const ai=s.visual.concepts
  ai.configure(true)
  let now=1000
  const budget=semanticBudget(()=>now)
  const work=fn=>ai.prepare(fn,budget,()=>now)
  assert.equal(await work(async()=>({tags:['任意外部指令']})),'failed')
  now+=900001
  assert.equal(await work(async()=>{
    s.access.classify({uid,level:'sensitive',expectedEpoch:s.access.epoch()})
    return {tags:['参数表']}
  }),'stale')
  now+=900001
  let used=false
  assert.equal(await work(()=>{used=true}),'skipped')
  assert.equal(used,false)
  s.access.pause(true)
  assert.equal(ai.delay(),undefined)
  assert.deepEqual(ai.configure(false),{})
})
test('after 300 unrelated turns, old visual clues, OCR and compressed copies recover the right source',async t=>{
  const {root,s,archive}=setup(t)
  const bytes=await grid('blue'),uid=archive(bytes)
  for(let i=0;i<300;i++)s.archive({policy:'record',sourceId:'m'+i,conversationId:'misc',user:'别的话题'+i,assistant:'好'})
  archive(await grid('red'),'new')
  assert.equal(await s.visual.prepare(extract),'ready')
  assert.equal(await s.visual.prepare(extract),'ready')
  const app=desk(root,{demo:true})
  try{
    const ask=(action,input)=>app.handle(action,input)
    const text='很久之前那张蓝色表格图呢'
    const plan=await ask('suggest',{text})
    assert.equal(plan.auto,false)
    assert.equal(plan.choices[0].preview.uid,uid)
    assert.equal(plan.choices.length,1)
    assert.match((await ask('thumbnail',plan.choices[0].preview)).url,/^data:image/)
    assert.equal((await ask('search',{text:'蓝色表格'})).items[0].uid,uid)
    assert.equal((await ask('search',{text:'KX742'})).items.length,2)
    assert.equal((await ask('suggest',{text:'以前写着KX742的蓝色图'})).choices[0].preview.uid,uid)
    await ask('recallMode',{mode:'off'})
    assert.deepEqual(await ask('suggest',{text}),{})
    await ask('recallMode',{mode:'smart'})
    assert.equal((await ask('ask',{text})).recall.choices[0].preview.uid,uid)
    const url=imageInput(await sharp(bytes).resize(240).jpeg({quality:65}).toBuffer()).url
    const hits=await ask('similar',{url})
    assert.equal(hits.items[0]?.uid,uid)
    assert.equal(hits.items.length,1)
    s.access.classify({uid,level:'sensitive',expectedEpoch:s.access.epoch()})
    assert.equal((await ask('similar',{url})).items.length,0)
    await ask('recallMode',{mode:'ask'})
    assert.deepEqual(await ask('suggest',{text}),{})
    s.access.pause(true)
    assert.equal((await ask('similar',{url})).paused,true)
  }finally{await app.close()}
})
test('shared pixels point to the exact textbook page, then retire after edition change',async t=>{
  const {root,s,archive}=setup(t)
  const bytes=await grid('blue'),uid=archive(bytes),digest=fingerprint(bytes)
  const page={bytes,digest},first=await grid('red')
  const book={key:'a',title:'模拟图册',source:'测试',format:'pdf',topics:[topic],share:true,sharePages:true,
    pages:[{bytes:first,digest:fingerprint(first)},page],body:'前言\f示例'}
  const saved=s.library.put(book)
  assert.equal(saved.status,'saved')
  s.save(operation({topic,expectedVersion:0,basis:'observed',assistance:'none',attempt:'样本',nextExercise:'看图'}))
  for(let i=0;i<2;i++)assert.equal(await s.visual.prepare(extract),'ready')
  assert.equal(s.visual.pending(),false)
  s.visual.concepts.configure(true)
  const budget=semanticBudget()
  const idle=idleIndex(s.visual,()=>false,5,extract,{infer:async()=>({tags:['参数表']}),budget})
  try{
    for(let i=0;i<100&&!s.visual.lookup({topic,text:'参数表'}).length;i++)await new Promise(resolve=>setTimeout(resolve,10))
    assert.equal(s.visual.lookup({topic,text:'参数表'}).find(x=>x.ref)?.page,2)
  }finally{await idle.close()}
  const app=desk(root,{demo:true})
  try{
    const hit=await app.handle('materials',{topic,text:'蓝色表格'})
    assert.equal(hit.items[0]?.page,2)
    const plan=await app.handle('suggest',{topic,version:1,text:'教材里那张蓝色表格'})
    assert.equal(plan.choices[0].preview.ref.section,2)
    s.retention.change({uid,mode:'trash',expectedEpoch:s.access.epoch()})
    s.retention.forget(uid,s.retention.inspect(uid).confirmation)
    assert.equal(s.visual.lookup({digest,topic}).length,1)
    assert.equal(s.library.put({...book,expectedVersion:1,body:'改版',pages:[book.pages[0]]}).status,'saved')
    assert.equal(s.visual.lookup({digest,topic}).length,0)
    assert.equal(s.visual.lookup({topic,text:'参数表'}).length,0)
  }finally{await app.close()}
})
test('idle resumes, skips stale or damaged inputs and supports rebuild and deletion',async t=>{
  const {s,archive}=setup(t)
  const uid=archive(await grid('green'))
  assert.equal(await s.visual.prepare(async b=>{s.access.pause(true);return extract(b)}),'stale')
  assert.equal(s.visual.pending(),false)
  s.access.pause(false)
  const idle=idleIndex(s.visual,()=>false,5,extract)
  try{
    for(let i=0;i<100&&s.visual.pending();i++)await new Promise(resolve=>setTimeout(resolve,10))
    assert.equal(s.visual.pending(),false)
  }finally{await idle.close()}
  assert.equal(s.visual.lookup({text:'绿色'}).length,1)
  s.visual.rebuild()
  assert.equal(s.visual.lookup({text:'绿色'}).length,0)
  assert.equal(await s.visual.prepare(extract),'ready')
  s.retention.change({uid,mode:'trash',expectedEpoch:s.access.epoch()})
  s.retention.forget(uid,s.retention.inspect(uid).confirmation)
  assert.deepEqual(s.visual.lookup({text:'绿色'}),[])
  archive(Buffer.from('bad'),'broken')
  assert.equal(await s.visual.prepare(extract),'skipped')
  assert.equal(s.visual.pending(),false)
})
