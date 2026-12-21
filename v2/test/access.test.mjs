import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { openStore } from '../src/store.mjs'
import { first,corrected } from './fixture.mjs'
import { dialogue } from '../src/dialogue.mjs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const all={store:true,assist:true,send:true}
const noCloud={...all,send:false}
function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'toknow-policy-'))
  const store=openStore(root,'test')
  const peer=openStore(root,'test')
  t.after(()=>{peer.close();store.close();rmSync(root,{recursive:true,force:true,maxRetries:5})})
  const set=(target,allow)=>store.access.configure({target,
    expectedVersion:store.access.inspect(target).version,allow})
  return {root,store,peer,set,external:peer.forAssistant('external'),local:peer.forAssistant('local')}
}

test('store, local model and external model grants are independent across live clients',t=>{
  const {store,set,peer,external,local}=setup(t)
  assert.deepEqual(Object.keys(external).sort(),['resume','save'])
  assert.throws(()=>peer.forAssistant('unknown'),/UNKNOWN_CHANNEL/)
  assert.equal(external.save(first).status,'saved')
  const target={kind:'learning'}
  const v=set(target,noCloud).version
  assert.equal(peer.access.epoch(),v)
  assert.equal(external.resume({}).version,0)
  assert.equal(local.resume({}).version,1)
  assert.equal(external.save(corrected).status,'skipped')
  assert.equal(store.resume({}).version,1)
  assert.equal(local.save(corrected).status,'saved')
  assert.equal(store.access.configure({target,expectedVersion:0,allow:all}).status,'conflict')
  assert.equal(set(target,noCloud).status,'unchanged')
  assert.equal(store.access.epoch(),v)
  set(target,{...all,assist:false})
  assert.deepEqual(local.resume({}),{version:0})
  assert.deepEqual(external.resume({}),{version:0})
  assert.equal(store.resume({}).version,2)
  set(target,{...all,store:false})
  assert.equal(external.resume({}).version,2)
  assert.equal(peer.save({...first,requestId:'later',expectedVersion:2}).status,'skipped')
  assert.equal(store.objects.poll('audit').events.length,2)
})

test('object restrictions cannot widen kind limits or make an old conclusion reappear',t=>{
  const {store,set,external,local}=setup(t)
  store.save({...first,topic:'别的主题',requestId:'other'})
  store.save(first)
  store.save(corrected)
  const {uid}=store.objects.locate('learning','Rust')
  set({uid},noCloud)
  assert.deepEqual(external.resume({}),{version:0})
  assert.deepEqual(external.resume({topic:'Rust'}),{version:0})
  assert.equal(local.resume({}).version,2)
  assert.equal(external.resume({topic:'别的主题'}).version,1)
  set({kind:'learning'},{...all,assist:false})
  set({uid},all)
  assert.equal(store.access.inspect({uid}).effective.assist,false)
  assert.equal(local.resume({}).version,0)
  set({kind:'learning'},all)
  assert.equal(external.resume({}).assistance,'solution')
  assert.throws(()=>set({kind:'unregistered'},all))
})

test('source opt-in is separate from archive consent and source revocation stops context injection',async t=>{
  const {store,set,peer,external,local}=setup(t)
  const sourceId='codex:study:1'
  store.archive({sourceId,policy:'record',conversationId:'study',user:'借用',assistant:'提示'})
  assert.equal(store.save({...first,sourceId}).status,'saved')
  const {uid}=store.objects.locate('turn',sourceId)
  assert.deepEqual(external.resume({}),{version:0})
  assert.deepEqual(local.resume({}),{version:0})
  set({kind:'turn'},all)
  assert.equal(external.resume({}).version,1)
  store.exclude('study')
  assert.equal(external.resume({}).version,1)
  set({uid},noCloud)
  assert.deepEqual(external.resume({}),{version:0})
  assert.equal(local.resume({}).version,1)
  const requests=[]
  await dialogue(peer,{restore:true}).start(async method=>{
    requests.push(method)
    return {thread:{id:'clean'}}
  },'temp')
  assert.deepEqual(requests,['thread/start'])
  assert.equal(peer.documents.read(uid).text,'借用\n提示')
  assert.equal(external.save(corrected).status,'skipped')
})

test('recording denied leaves no event, projection, raw transcript, resource or relation',t=>{
  const {store:s,set}=setup(t)
  const deny={...all,store:false}
  set({kind:'turn'},deny)
  assert.equal(s.archive({sourceId:'t',policy:'record',conversationId:'test',user:'private',assistant:'secret'}).status,'skipped')
  assert.equal(s.objects.locate('turn','t'),undefined)
  assert.equal(s.search({kind:'turn',text:'secret'}).items.length,0)
  const r={key:'book',source:'test',expectedVersion:0,title:'资料',body:'原文'}
  set({kind:'resource'},deny)
  assert.equal(s.resources.put(r).status,'skipped')
  assert.equal(s.objects.poll('events').events.length,0)
  set({kind:'resource'},all)
  const resource=s.resources.put(r)
  s.save(first)
  const a=s.objects.locate('learning','Rust')
  set({kind:'link'},deny)
  assert.equal(s.relations.set({subject:a.uid,target:resource.uid,predicate:'uses',proof:a.uid,proofVersion:1,
    basis:'explicit',expectedVersion:0}).status,'skipped')
  assert.equal(s.objects.poll('events').events.length,2)
})

test('a running MCP server cannot see blocked memory or administer rules',async t=>{
  const {store,root,set}=setup(t)
  store.save(first)
  const client=new Client({name:'test',version:'1'})
  try {
    await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('src/server.mjs')],
      env:{TOKNOW_DATA_DIR:root,TOKNOW_WORKSPACE:'test',TOKNOW_MODE:'progress'}}))
    assert.deepEqual((await client.listTools()).tools.map(tool=>tool.name).sort(),['resume_learning','save_learning'])
    const resume=()=>client.callTool({name:'resume_learning',arguments:{}})
    assert.match((await resume()).content[0].text,/Rust/)
    set({kind:'learning'},noCloud)
    assert.deepEqual(JSON.parse((await resume()).content[0].text),{version:0})
    const {policy,sourceId,requestId,...args}=corrected
    const res=await client.callTool({name:'save_learning',arguments:args})
    assert.equal(res.isError,true)
    assert.equal(store.resume({}).version,1)
  } finally {await client.close()}
})

test('workspace-selected MCP scope survives implicit reads and blocks requests to switch subjects',async t=>{
  const {store,root,set}=setup(t)
  store.save(first)
  store.save({...first,requestId:'other',topic:'Other',attempt:'do not reveal'})
  const {uid}=store.objects.locate('learning','Rust')
  const client=new Client({name:'test',version:'1'})
  try {
    await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('src/server.mjs')],
      env:{TOKNOW_DATA_DIR:root,TOKNOW_WORKSPACE:'test',TOKNOW_MODE:'progress',TOKNOW_TOPIC_UID:uid}}))
    const call=async(name,args)=>JSON.parse((await client.callTool({name,arguments:args})).content[0].text)
    assert.equal((await call('resume_learning',{})).topic,'Rust')
    assert.deepEqual(await call('resume_learning',{topic:'Other'}),{version:0})
    const {policy,sourceId,requestId,...args}=corrected
    assert.equal((await call('save_learning',{...args,topic:'Other'})).status,'skipped')
    assert.equal((await call('save_learning',args)).status,'saved')
    set({uid},noCloud)
    assert.deepEqual(await call('resume_learning',{}),{version:0})
    assert.equal(store.resume({topic:'Other'}).version,1)
    assert.deepEqual(store.forAssistant('external',{topicUid:'none'}).resume({}),{version:0})
  } finally {await client.close()}
})

test('live progress protocol exposes only the two reviewed operations and the public snapshot fields',async t=>{
  const {store,root}=setup(t)
  store.archive({policy:'record',sourceId:'unrelated',conversationId:'thread',
    user:'不能向接续工具暴露的原话',assistant:'回答'})
  store.save(first)
  const client=new Client({name:'contract',version:'1'})
  try {
    await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('src/server.mjs')],
      env:{TOKNOW_DATA_DIR:root,TOKNOW_WORKSPACE:'test',TOKNOW_MODE:'progress'}}))
    const capabilities=client.getServerCapabilities()
    assert.equal(capabilities.resources,undefined)
    assert.equal(capabilities.prompts,undefined)
    const {tools}=await client.listTools()
    const fields=Object.fromEntries(tools.map(d=>[d.name,Object.keys(d.inputSchema.properties).sort()]))
    assert.deepEqual(fields,{
      resume_learning:['topic'],
      save_learning:['assistance','attempt','basis','expectedVersion','nextExercise','topic']
    })
    const response=await client.callTool({name:'resume_learning',arguments:{}})
    const progress=JSON.parse(response.content[0].text)
    assert.deepEqual(Object.keys(progress).sort(),
      ['assistance','attempt','basis','nextExercise','topic','updated','version'])
    assert.doesNotMatch(JSON.stringify(response),/不能向接续工具暴露的原话/)
    const forged=await client.callTool({name:'save_learning',arguments:corrected})
    assert.ok(forged.isError)
    assert.equal(store.resume({}).version,1)
  } finally {await client.close()}
})
