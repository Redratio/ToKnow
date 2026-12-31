import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {projectRequest} from '../src/desk/project-protocol.mjs'
import {trial} from './project-flow.mjs'

test('project envelope binds the destination and cannot route arbitrary desktop operations',async t=>{
  const f=trial()
  t.after(()=>f.close())
  const req={project:f.a,id:randomUUID(),action:'projectHistory',data:{}}
  const reply=await projectRequest(f.app,req)
  assert.equal(reply.id,req.id)
  assert.equal(reply.project,f.a)
  assert.equal(reply.action,req.action)
  assert.equal(reply.result.workspace,'模拟备考')
  for(const change of [{data:{project:f.b}},{id:'bad'},{action:'ask'},{action:'projectRequest'},
    {action:'projectDraft',data:{value:'缺少版本'}},{action:'createProject',data:{name:'不得创建',confirmed:true}}]){
    await assert.rejects(projectRequest(f.app,{...req,...change}))
  }
  assert.equal((await f.call('projectList',{name:'不得创建'})).items.length,0)
  assert.equal(f.calls.length,0)
})

test('out-of-order tool replies cannot be rebound, and privacy resets forget window state',async()=>{
  const source=readFileSync(new URL('../src/desk/sessions.js',import.meta.url),'utf8')
  const a=randomUUID(),b=randomUUID(),calls=[]
  const desk=runInNewContext(source+'\nprojectWindow',{
    window:{addEventListener(){}},modal:{open:true},paused:false,crypto:{randomUUID},
    api:(name,input)=>new Promise(resolve=>calls.push({name,input,resolve}))
  })
  const first=desk.enter(a)
  first.connected=()=>true
  desk.state(a,1).reading={uid:'old'}
  const request=first.call('projectHistory')
  const other=desk.enter(b)
  other.connected=()=>true
  assert.equal(first.live(),false)
  assert.equal(desk.previous,a)
  assert.equal(desk.state(b,1).reading,undefined)
  await assert.rejects(other.call('projectHistory',{project:a}),/PROJECT_MISMATCH/)
  const second=other.call('projectHistory')
  assert.equal(calls.length,2)
  assert.equal(calls[0].name,'projectRequest')
  calls[1].resolve({...calls[1].input,result:{head:4}})
  assert.equal((await second).head,4)
  calls[0].resolve({...calls[1].input,result:{head:2}})
  await assert.rejects(request,/UNEXPECTED_REPLY/)
  assert.equal(desk.state(a,1).reading.uid,'old')
  assert.equal(desk.state(a,2).reading,undefined)
  desk.state(b,2).open=true
  desk.reset(true)
  assert.equal(desk.state(b,2).open,undefined)
  assert.equal(desk.active,undefined)
})
