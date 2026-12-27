import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStore} from '../src/store.mjs'
import {workspace} from '../src/paths.mjs'
import {operation} from '../src/modules/approval.mjs'
import {desk} from '../src/desk/service.mjs'

if(!process.argv.includes('--use-subscription'))throw Error('Subscription opt-in required')
const root=mkdtempSync(join(tmpdir(),'tk-personal-live-'))
const store=openStore(root,workspace)
const topic='国家电网二批电工类考试'
const app=desk(root)
const call=app.handle
function seed(text){
  const sourceId=crypto.randomUUID()
  store.archive({policy:'record',sourceId,conversationId:'fixture',user:text,assistant:'知道了'})
  const {changes:[{scope,facet,layer,version}]}=store.profile.fromTurn(sourceId,text)
  return {scope,facet,layer,version}
}
async function ask(text,minutes){
  const r=await call('ask',{topic,version:1,text})
  assert.ok(!r.error&&!r.approval&&r.text,r.error??'unexpected confirmation')
  console.log(JSON.stringify({reply:r.text.slice(0,480),refs:r.profileRefs?.map(x=>[x.facet,x.version]),offered:r.offered}))
  assert.match(r.text.replaceAll('*',''),new RegExp('(?:^|[^0-9])'+minutes+'\\s*分钟'))
  return r
}
async function optionalReview(corrected){
  // Only the isolated host clock changes. Leave the computer, MCP service and real workspace alone.
  const clock=Date.now
  const noon=new Date().setHours(12,0,0,0)
  try{
    Date.now=()=>noon-2*86400000
    store.save(operation({topic,expectedVersion:0,basis:'self_report',assistance:'unknown',attempt:'练习节点电压法',nextExercise:'回忆参考方向。'}))
    const plan=store.conversation().propose({topic,version:1,expectedRevision:0,route:['节点电压法'],intervalDays:1})
    assert.equal(plan.status,'saved')
    Date.now=()=>noon
    const ref=seed('我每天有20分钟学习时间')
    if(corrected)assert.equal((await call('profileEdit',{...ref,action:'replace',text:'我每天有5分钟学习时间'})).status,'saved')
    const r=await ask('我现在有空可以做点什么？',corrected?5:20)
    assert.equal(r.offered?.minutes,corrected?5:20)
    assert.deepEqual(store.attention.offer({moment:'break'}),{})
  }finally{Date.now=clock}
}
try{
  if(process.argv.includes('--review'))await optionalReview(process.argv.includes('--corrected'))
  else {
    store.save(operation({topic,expectedVersion:0,basis:'self_report',assistance:'unknown',attempt:'想学节点电压法',
      course:{scope:'模拟电路练习',nodes:[{name:'节点电压法'}],sources:[]},nextExercise:'回忆节点电压法中的参考方向。'}))
    const time=seed('我每天有20分钟学习时间')
    const style=seed('我平时喜欢详细回答')
    const text='帮我安排今天的学习，按我平时的习惯回答。只给这一轮的总分钟数和具体做法，不改计划、不出新题。'
    for(const [n,expected] of [[1,20],[2,5]]){
      const guide=store.conversation().guide({topic,today:true})
      console.log('guide',guide.minutes,guide.action)
      assert.equal(guide.minutes,expected)
      const r=await ask(text,expected)
      assert.ok(r.profileRefs?.some(x=>x.facet==='可用时间'&&x.version===n))
      if(n===1){
        for(const [ref,value] of [[time,'我每天有5分钟学习时间'],[style,'我喜欢简短回答']])
          assert.equal((await call('profileEdit',{...ref,action:'replace',text:value})).status,'saved')
      }
    }
  }
}finally{
  await app.close()
  store.close()
  rmSync(root,{recursive:true,force:true,maxRetries:5})
}
