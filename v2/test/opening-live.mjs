// Opt in manually. Uses subscription, synthetic material and an empty temporary store.
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {desk} from '../src/desk/service.mjs'

if(!process.argv.includes('--use-subscription'))throw Error('Subscription opt-in required')
const root=mkdtempSync(join(tmpdir(),'tk-opening-'))
const app=desk(root)
const book=process.argv.includes('--book')
const topic=book?'电路基础':'国家电网二批电工类考试'
try{
  let material
  if(book){
    const r=await app.handle('importBook',{topic,name:'模拟教材.md',share:true,bytes:Buffer.from('# 第一节\n电流参考方向与电压参考极性。')})
    assert.equal(r.status,'saved')
    material={topic,uid:r.uid,section:1,version:r.version}
  }
  let r=await app.handle('ask',{text:'我想学习'+topic,material})
  while(r.approval){
    const {id,message}=r.approval
    const yes=message.startsWith(JSON.stringify(topic)+'  保存进度')&&message.includes('下一题')
    console.log({yes})
    r=await app.handle('answer',{id,yes})
  }
  const {study}=await app.handle('home',{day:new Date().toISOString().slice(0,10)})
  console.log({error:r.error,answer:r.text?.slice(0,300),read:r.sources?.length,found:r.investigation?.sources?.length,
    retained:study?.references?.length,topic:study?.topic,question:!!study?.question})
  assert.equal(study?.topic,topic)
  assert.ok(study.question)
  if(book)assert.ok(r.sources?.length)
}finally{
  await app.close()
  rmSync(root,{recursive:true,force:true,maxRetries:5})
}
