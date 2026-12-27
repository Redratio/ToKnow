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
  function archive(bytes,sourceId='grid'){
    const digest=fingerprint(bytes),user='看看',assistant='好'
    s.archive({policy:'record',sourceId,conversationId:'misc',user,assistant,messages:[
      {id:'user',role:'user',text:user,phase:null,parts:[{type:'text',text:user},{type:'image',digest}]},
      {id:'reply',role:'assistant',text:assistant,phase:'final_answer'}
    ]},new Map([[digest,{type:'image/png',bytes}]]))
    return s.objects.locate('turn',sourceId).uid
  }
  return {root,s,archive}
}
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
