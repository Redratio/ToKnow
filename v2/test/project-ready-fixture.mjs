import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'

export async function fixture(t){
  const f=trial({empty:true})
  t?.after(()=>f.close())
  const name='国家电网二批电工类考试'
  const {uid:project}=await f.call('createProject',{name,confirmed:true})
  const route={scope:'隔离试学',nodes:[{name:'串联电阻'},{name:'电流计算',requires:['串联电阻']}]}
  let head=0
  async function ask(text){
    const reply=await f.call('projectAsk',{project,head,since:0,text})
    if(reply.head)head=reply.head
    return reply
  }
  f.control.reply='试学\nTK_ROUTE '+JSON.stringify(route)
  const res=await ask('安排路线')
  const chosen=await f.call('projectCourse',{project,revision:1,confirmed:true,proposal:res.uid})
  assert.equal(chosen.status,'saved')
  const enable=(enabled=true,overrides={})=>f.call('projectPrepare',{project,revision:chosen.revision,enabled,...overrides})
  const shelf=()=>f.call('projectShelf',{project})
  return {...f,project,name,ask,enable,shelf,cache:f.db.projectReady}
}
