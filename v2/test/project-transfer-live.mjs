import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {desk} from '../src/desk/service.mjs'

if(process.argv[2]!=='--use-subscription')throw Error('Explicit --use-subscription required')
const f=trial({empty:true})
const live=desk(f.root)
try{
  const scope='国家电网二批电工类考试'
  const project=(await f.call('createProject',{name:scope,confirmed:true})).uid
  const route={scope,nodes:[{name:'串联电阻'},{name:'用欧姆定律求电流',requires:['串联电阻']}]}
  let head=0
  async function seed(text,reply){
    f.control.reply=reply
    const r=await f.call('projectAsk',{project,head,since:0,text})
    assert.equal(r.archive,'saved')
    head=r.head
    return r
  }
  const proposal=await seed('安排课程','先学串联电阻，再用欧姆定律求电流。\nTK_ROUTE '+JSON.stringify(route))
  assert.equal((await f.call('projectCourse',{project,revision:1,proposal:proposal.uid,confirmed:true})).status,'saved')
  await seed('练习第一步','一个 2 Ω 的电阻和一个 3 Ω 的电阻串联，总电阻是多少？')
  await seed('同一电流下电压相加，所以是 5 欧。','答对了。\nTK_EVIDENCE '+JSON.stringify({
    node:'串联电阻',support:'同一电流下电压相加',assistance:'none',result:'correct',probe:'explain'}))
  const lesson=f.db.projectStudy.forProject(project)
  assert.equal(lesson.state,'checkTransfer')
  const response=await live.handle('projectAsk',{project,head,since:0,text:'接下来练什么？根据之前的表现给我一道题，不给解答。'})
  assert.equal(response.archive,'saved',response.error)
  console.log(response.text.slice(0,360))
}finally{await live.close();await f.close()}
