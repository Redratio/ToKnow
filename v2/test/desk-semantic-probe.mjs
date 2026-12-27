import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStore} from '../src/store.mjs'
import {workspace} from '../src/paths.mjs'
import {desk} from '../src/desk/service.mjs'
import {inferRecall} from '../src/desk/semantic-recall.mjs'

if(!process.argv.includes('--use-subscription'))throw Error('Subscription opt-in required')
const root=mkdtempSync(join(tmpdir(),'tk-meaning-'))
const db=openStore(root,workspace)
const cases=[
  '备考时我容易把支路电流的参考方向弄反，尤其是统一取流出节点为正的那个约定。',
  '想比较两种通勤路线，公交和骑车。',
  '这周先处理图书馆的借阅手续。',
  '打印准考证要用什么尺寸的纸？',
  '想比较两种记笔记的办法，手写和打字。',
  '周六买一盏书桌台灯。'
]
for(const [i,user] of cases.entries())db.archive({sourceId:'seed-'+i,conversationId:'case-'+i,policy:'record',user,assistant:'模拟记录'})
db.deskState.setMode('smart')
db.deskState.save({revision:0,anchor:db.objects.locate('turn','seed-5').uid,text:''})
db.close()
let calls=0
const app=desk(root,{demo:true,classifier:async packet=>{
  const start=performance.now()
  calls++
  const answer=await inferRecall(packet)
  console.log('candidate count',packet.candidates.length,'decision',answer.decision,'ms',Math.round(performance.now()-start))
  return answer
}})
try{
  const query={text:'说回那个把交叉口当作起点、往外走才算正数的事，我哪里没想明白？'}
  const local=await app.handle('suggest',query)
  assert.equal(calls,0)
  assert.ok(!local.auto)
  const r=await app.handle('ask',query)
  const match=r.error?.includes('支路电流')
  const a=await app.handle('ask',{text:'还记得之前让你比较两个选项的那件事吗？'})
  const ambiguous=a.recall?.choices?.length===2 && ['通勤','笔记'].every(word=>a.recall.choices.some(c=>c.label.includes(word)))
  const b=await app.handle('ask',{text:'说回那次挑选宠物口粮的事，哪一种来着？'})
  const absent=!b.error?.includes('已找到')&&!b.recall
  console.log({match,ambiguous,absent,calls})
  assert.ok(match&&ambiguous&&absent&&calls===3)
}finally{
  await app.close()
  rmSync(root,{recursive:true,force:true,maxRetries:4})
}
