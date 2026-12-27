import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import sharp from 'sharp'
import {desk} from '../src/desk/service.mjs'
import {workspace} from '../src/paths.mjs'
import {openStore} from '../src/store.mjs'
import {operation} from '../src/modules/approval.mjs'

if(!process.argv.includes('--use-subscription'))throw Error('Subscription opt-in required')
const dir=mkdtempSync(join(tmpdir(),'tk-switch-'))
const db=openStore(dir,workspace),app=desk(dir),call=app.handle
const topic='国家电网二批电工类考试'
async function card(color,n,small){
  const svg='<svg width="540" height="230" xmlns="http://www.w3.org/2000/svg"><rect width="540" height="230" fill="white"/><rect x="15" y="15" width="510" height="200" fill="'+color+'"/><g fill="white" font-family="Arial" font-weight="bold"><text x="48" y="145" font-size="110">'+n+'</text><text x="415" y="180" font-size="46">'+small+'</text></g></svg>'
  return 'data:image/png;base64,'+(await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64')
}
let revision=0,picture
async function ask(text,url){
  const q={text,topic,version:1,images:url?[url]:[],submitted:{revision,picture}}
  let r=await call('ask',q)
  if(r.recall){
    console.log('choices',r.recall.choices.map(x=>x.label))
    assert.equal(r.recall.choices.length,1)
    r=await call('ask',{...q,pick:r.recall.choices[0].id})
  }
  console.log(JSON.stringify({text,reply:r.text?.slice(0,240),life:r.keepLesson,used:r.used,error:r.error}))
  assert.ok(r.uid&&!r.approval)
  revision=r.checkpointRevision
  if(url&&!r.keepLesson)picture=r.uid
  return r
}
try{
  db.save(operation({topic,expectedVersion:0,basis:'self_report',assistance:'unknown',attempt:'练习节点电压法',nextExercise:'回忆参考方向。'}))
  db.daily.create({category:'task',title:'取快递',detail:'往返需要 13 分钟'})
  await call('recallMode',{mode:'auto'})
  const study=await ask('这是电路题图的编号卡，只读最大数字，不解释。',await card('#145aac',47,36))
  const daily=await ask('这是快递取件单，只读最大数字，不解释。',await card('#bd4300',82,59))
  assert.equal(db.deskState.position().picture,study.uid)
  const next=await ask('那它右下角小一点的呢？只说数字。')
  const back=await ask('回到刚才那张题图，右下角小字是什么？只说数字。')
  const old=await ask('之前快递那张图上两个数相加是多少？只说结果。')
  const both=await ask('结合我的取快递待办和当前复习进度安排一下，总共30分钟，扣掉往返还剩几分钟，复习什么？只说一句，不要改计划。')
  assert.match(study.text,/47/)
  assert.ok(daily.keepLesson&&next.keepLesson&&old.keepLesson&&!back.keepLesson&&!both.keepLesson)
  assert.match(daily.text,/82/)
  assert.match(next.text,/59/)
  assert.match(back.text,/36/)
  assert.match(old.text,/141/)
  assert.match(both.text,/17/)
  assert.match(both.text,/参考方向|节点电压/)
  assert.equal(db.resume({topic}).version,1)
}finally{
  await app.close()
  db.close()
  rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
