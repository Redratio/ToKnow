import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {desk} from '../src/desk/service.mjs'
import {account} from '../src/prep-worker.mjs'
import {prepLimit} from '../src/modules/prep.mjs'

if(process.argv[2]!=='--use-subscription')throw Error('Explicit --use-subscription required')
if(!prepLimit((await account(console.log)).rate)){
  console.log('Skipped by subscription budget guard')
}else{
  const f=trial({empty:true})
  const live=desk(f.root)
  try{
    const project=f.db.projects.create({kind:'project',name:'交付周报',purpose:'准备一页周报'}).uid
    let head=0
    async function ask(text){
      const r=await live.handle('projectAsk',{project,text,head,since:head})
      assert.equal(r.archive,'saved',r.error)
      head=r.head
      console.log(r.text.slice(0,180),r.feedback?.quote??'')
      return r
    }
    const text='正文昨晚收尾了，财务那张表我还没拿到，先帮我想想周报排版，给一句建议就好。'
    const r=await ask(text)
    assert.doesNotMatch(r.text,/TK_PENDING/)
    assert.equal(f.db.nextActions.choose({}).tasks.length,0)
    assert.ok(r.feedback?.quote&&text.includes(r.feedback.quote))
    assert.match((await ask('上次做到哪了？')).text,/待核实/)
    await ask('确认进度')
    assert.ok(f.db.nextActions.choose({}).tasks[0].description.includes(r.feedback.quote))
    await ask('说错了，只差主管签字')
    const next=f.db.nextActions.choose({}).tasks[0].description
    assert.match(next,/签字/)
    assert.doesNotMatch(next,/财务/)
    console.log(next)
  }finally{await live.close();await f.close()}
}
