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
    const project=f.db.projects.create({kind:'project',name:'样机交接',purpose:'交接单'}).uid
    let head=0
    async function ask(text,since=0){
      const r=await live.handle('projectAsk',{project,text,head,since})
      assert.equal(r.archive,'saved',r.error)
      head=r.head
      console.log(r.outputTitle,r.outputState,r.text.slice(0,240))
      return r
    }
    const a=await ask('请起草一份样机交接单，编号为 W17，要求双人签名，120 字以内。')
    assert.equal(a.outputState,'draft')
    assert.equal((await ask('采用这版')).outputState,'accepted')
    const downstream=await ask('请根据「'+a.outputTitle+'」另写一份独立的归档清单，内容只列存放位置和编号。',head)
    assert.equal(downstream.outputState,'draft')
    assert.notEqual(downstream.outputTitle,a.outputTitle)
    const change=await live.handle('projectDecision',{project,head,text:'交接时只需一人签名。'})
    head=change.head
    const checks=f.db.projectMemory.reviews(project)
    console.log(checks)
    assert.ok(checks.some(r=>r.title===a.outputTitle))
    const b=await ask('按新要求修订「'+a.outputTitle+'」',head)
    assert.equal(b.outputState,'draft')
    assert.equal(b.outputTitle,a.outputTitle)
    assert.match(b.text,/W17/)
    await ask('采用这版')
    console.log('After adoption',f.db.projectMemory.reviews(project))
  }finally{await live.close();await f.close()}
}
