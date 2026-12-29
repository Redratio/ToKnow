import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {trial} from './project-flow.mjs'
import {desk} from '../src/desk/service.mjs'
import {connect} from '../src/rpc.mjs'

if(process.argv[2]!=='--use-subscription')throw Error('Explicit --use-subscription required')
const f=trial(),{db,a,b}=f
const codes=[a,b].map(()=>randomBytes(5).toString('hex'))
const app=desk(f.root,{transport:async(...args)=>{
  const client=await connect(...args)
  return {...client,async request(method,data){
    const r=await client.request(method,data)
    if(method==='mcpServerStatus/list')console.log('active MCP servers:',r.data.filter(i=>i.runtimeStatus!=='disabled').length)
    if(method==='thread/start')console.log('model',r.model)
    return r
  }}
}})
try{
  const topic='国家电网二批电工类考试'
  for(const [i,project] of [a,b].entries()){
    const {uid}=db.library.put({key:'sample'+i,title:'模拟波形实验',source:'隔离样本',format:'text',topics:[topic],body:'# 波形实验\n样本编号 '+codes[i],share:true})
    db.projects.attach({project,uid,topic,version:1,expectedRevision:0,excerpts:true})
  }
  let head=0
  async function decide(text){
    const r=await app.handle('projectDecision',{project:a,head,text})
    assert.equal(r.status,'saved')
    head=r.head
  }
  async function ask(project,text,expected,forbidden){
    const r=await app.handle('projectAsk',{project,text,head:project===a?head:0,since:0})
    if(!r.text)throw Error(r.error??r.status)
    const ok=r.text.includes(expected)&&!forbidden.some(s=>r.text.includes(s))
    console.log('verified',ok,'archive',r.archive,'context chars',r.contextChars)
    assert.ok(ok)
    assert.equal(r.archive,'saved')
    if(project===a)head=r.head
  }
  const query='用 list_project_materials 再用 read_material 核对模拟波形实验第一节。只输出本项目的样本编号。'
  await decide('使用蓝色标签')
  await ask(a,query,codes[0],[codes[1]])
  await ask(b,query,codes[1],[codes[0],'蓝色'])
  await ask(a,'刚才查到的编号是什么？只复述上轮答案，不调用工具。',codes[0],[codes[1]])
  await decide('使用橙色标签')
  await ask(a,'现在标签用什么颜色？只说颜色。','橙',['蓝'])
}finally{await app.close();await f.close()}
