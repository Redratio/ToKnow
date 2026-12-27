import assert from 'node:assert/strict'
import {randomInt} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {openStore} from '../src/store.mjs'
import {workspace} from '../src/paths.mjs'
import {desk} from '../src/desk/service.mjs'

if(!process.argv.includes('--use-subscription'))throw Error('Subscription opt-in required')
const root=mkdtempSync(join(tmpdir(),'tk-memory-'))
const minutes=randomInt(31,119)
const text='我每天有'+minutes+'分钟学习时间'
try{
  const db=openStore(root,workspace)
  try{
    db.archive({sourceId:'seed',conversationId:'old',policy:'record',user:text,assistant:'好的'})
    assert.equal(db.profile.fromTurn('seed',text).status,'saved')
  }finally{db.close()}
  const app=desk(root)
  try{
    const result=await app.handle('ask',{text:'安排学习前，先告诉我平时每天有多少分钟用于学习？只说分钟数，不知道就说不知道。',skipRecall:true})
    console.log({minutes,answer:result.text,refs:result.profileRefs,error:result.error})
    assert.ok(!result.used&&result.profileRefs?.some(x=>x.facet==='可用时间'))
    assert.equal(result.text.match(/\d+/)?.[0],String(minutes))
  }finally{await app.close()}
}finally{rmSync(root,{recursive:true,force:true,maxRetries:5})}
