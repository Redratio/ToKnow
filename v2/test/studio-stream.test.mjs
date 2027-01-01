import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {EventEmitter} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import {studioStreams} from '../src/desk/studio-stream.mjs'
import {textEvents} from '../src/core/text-events.mjs'

function connect(broker,request){
  const socket=new EventEmitter(),messages=[]
  socket.writeHead=()=>{}
  socket.write=value=>messages.push(JSON.parse(value))
  socket.end=value=>{if(value)socket.write(value);socket.emit('close')}
  broker.handle(request,socket)
  return {socket,messages}
}

test('Studio streams only visible assistant text, stopping before split metadata',()=>{
  let text=''
  const observe=textEvents(({delta})=>{if(delta)text+=delta})
  observe('item/started',{item:{type:'agentMessage',id:'other',phase:'commentary'}})
  observe('item/agentMessage/delta',{itemId:'other',delta:'进度'})
  observe('item/started',{item:{type:'agentMessage',id:'a',phase:'final_answer'}})
  observe('item/reasoning/textDelta',{itemId:'a',delta:'ignored'})
  observe('item/agentMessage/delta',{itemId:'other',delta:'ignored'})
  for(const delta of ['采样','结果','\nT','K','_EVI','DENCE {}'])observe('item/agentMessage/delta',{itemId:'a',delta})
  assert.equal(text,'采样结果')
})

test('Studio reconnects only to the same project and denies replay after permission changes',async()=>{
  let allowed=true,calls=0
  const id=randomUUID(),project=randomUUID()
  const gate=Promise.withResolvers()
  const broker=studioStreams({streamGuard:()=>()=>allowed,handle:async(action,data,io)=>{
    assert.equal(action,'projectAsk');assert.equal(data.project,project)
    calls++
    io.emit({delta:'部分'})
    return gate.promise
  }})
  try{
    const a=connect(broker,{id,project,action:'projectAsk',data:{text:'测试'}})
    a.socket.end()
    const wrong=connect(broker,{id,project:randomUUID(),action:'resume'})
    assert.ok(wrong.messages[0].result.error)
    const same=connect(broker,{id,project,action:'resume'})
    assert.equal(same.messages[0].delta,'部分')
    gate.resolve({text:'完整',archive:'saved'})
    await delay(0)
    assert.equal(same.messages.at(-1).result.text,'完整')
    allowed=false
    assert.ok(connect(broker,{id,project,action:'resume'}).messages[0].result.error)
    assert.equal(calls,1)
  }finally{broker.close()}
})

test('Studio approval survives reload, only explicit decision resolves, private result is never replayed',async()=>{
  const id=randomUUID(),approval={id:randomUUID(),message:'核对'}
  const broker=studioStreams({streamGuard:()=>()=>true,handle:async(action,data)=>{
    if(action==='ask')return {approval}
    assert.deepEqual(data,{id:approval.id,yes:false})
    return {text:'已拒绝',privateMode:true,archive:'off'}
  }})
  try{
    const first=connect(broker,{id,action:'ask',data:{text:'测试'}})
    await delay(0)
    first.socket.end()
    const second=connect(broker,{id,action:'resume'})
    assert.deepEqual(second.messages[0].approval,approval)
    assert.ok(connect(broker,{id,action:'decision',data:{id:randomUUID(),yes:true}}).messages[0].error)
    connect(broker,{id,action:'decision',data:{id:approval.id,yes:false}})
    await delay(0)
    assert.equal(second.messages.at(-1).result.text,'已拒绝')
    assert.ok(connect(broker,{id,action:'resume'}).messages[0].result.error)
  }finally{broker.close()}
})
