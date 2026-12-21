import test from 'node:test'
import assert from 'node:assert/strict'
import {selectProbeModel,probeModel,testTransport} from './probe-model.mjs'

const light={model:probeModel,inputModalities:['text','image'],supportedReasoningEfforts:[{reasoningEffort:'low'}]}
const main={...light,model:'interactive-default',isDefault:true}
test('subscription tests select Luna low or stop before inference',async()=>{
  assert.equal(selectProbeModel({data:[main,light]},'image').model,'gpt-6-luna')
  for(const choice of [main,{...light,hidden:true},{...light,inputModalities:['text']},{...light,supportedReasoningEfforts:[]}])
    assert.throws(()=>selectProbeModel({data:[choice]},'image'),/unavailable/)
  const transport=testTransport(async()=>({async request(method,params){
    if(method==='model/list') return {data:[main,light]}
    assert.equal(method,'thread/start')
    assert.equal(params.model,probeModel)
    return {model:main.model}
  }}))
  const client=await transport()
  await assert.rejects(client.request('thread/start',{}),/Unexpected test model/)
})
