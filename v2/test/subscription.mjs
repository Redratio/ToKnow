// Opt-in only. Two real model turns with a synthetic fixture, never run by npm test.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync,writeFileSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pattern } from './pattern.mjs'
import { selectedImage } from '../src/images.mjs'
import assert from 'node:assert/strict'
import { connect,probeEnv } from '../src/rpc.mjs'
import { openStore } from '../src/store.mjs'
import { dialogue } from '../src/dialogue.mjs'
import { first,corrected } from './fixture.mjs'

import {selectProbeModel} from './probe-model.mjs'
if (!process.argv.includes('--use-subscription')) throw Error('Explicit --use-subscription required')
const dir=mkdtempSync(join(tmpdir(),'toknow-live-'))
const store=openStore(dir,'study')
const adapter=dialogue(store,{restore:true})
const path=join(dir,'sample.png')
const prompt='只读附图和已有对话，不使用工具。用中文仅输出三项，用竖线分隔：从左到右的色块颜色、上次练习是否看了解析、下一道题的原题。对话里没提供的信息写未知。'

function summary(usage) {
  if (!usage) return
  return {input:usage.input_tokens??usage.inputTokens,output:usage.output_tokens??usage.outputTokens,
    cached:usage.cached_input_tokens??usage.cachedInputTokens}
}
async function direct(model) {
  const args=['exec','--ephemeral','--ignore-user-config','--no-subagents','--skip-git-repo-check',
    '--sandbox','read-only','--json','-m',model,'-c','model_reasoning_effort="low"',
    '-c','project_doc_max_bytes=0','-c','web_search="disabled"','-i',path,'-']
  const proc=spawn('codex',args,{cwd:dir,env:probeEnv(process.env.CODEX_HOME),windowsHide:true,timeout:90000})
  let output='',err=''
  proc.stdout.setEncoding('utf8').on('data',s=>output+=s)
  proc.stderr.setEncoding('utf8').on('data',s=>err+=s)
  proc.stdin.end(prompt)
  const [code]=await once(proc,'close')
  const events=output.trim().split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s))
  if (code!==0) throw Error('CLI: '+String(events.at(-1)?.error?.message??err).slice(-380))
  const text=events.filter(e=>e.item?.type==='agent_message').at(-1)?.item.text
  console.log('CLI',text,summary(events.at(-1)?.usage))
  return text
}
let client,finish,usage,deltas=0,reply,active
function observe(msg) {
  const p=msg.params
  if (p?.threadId!==active) return
  if (msg.method==='thread/tokenUsage/updated') usage=p.tokenUsage?.last
  if (msg.method==='item/agentMessage/delta') deltas++
  if (msg.method==='item/completed' && p.item.type==='agentMessage') reply=p.item.text
  const result=adapter.event(msg)
  if (msg.method==='turn/completed') finish({turn:p.turn,result})
}
async function appTurn(model,label) {
  usage=reply=undefined
  deltas=0
  const threadId=await adapter.start(async(method,params)=>{
    if (method==='thread/start') params.model=model.model
    const result=await client.request(method,params)
    if (method==='thread/start') {
      console.log('App Server:',result.model,result.modelProvider)
      assert.equal(result.modelProvider,'openai')
      assert.equal(result.model,model.model)
      assert.equal(result.reasoningEffort,'low')
    }
    return result
  },dir)
  active=threadId
  let timer
  const done=new Promise(resolve=>{finish=resolve;timer=setTimeout(()=>resolve(null),90000)})
  try {
    const {turn}=await client.request('turn/start',{threadId,input:[{type:'text',text:prompt},await selectedImage(path)]})
    const end=await done
    if(end?.turn.status!=='completed') throw Error(end?.turn.error?.message??'Turn failed or timed out')
    assert.equal(turn.id,end.turn.id)
    console.log(label,reply,summary(usage),{deltas,archive:end.result?.status})
    assert.equal(end.result?.status,'saved')
    return {text:reply,usage:summary(usage)}
  } finally {clearTimeout(timer)}
}
try {
  client=await connect(dir,observe,{subscription:true})
  const {account}=await client.request('account/read',{refreshToken:false})
  assert.equal(account?.type,'chatgpt')
  const models=await client.request('model/list',{})
  const model=selectProbeModel(models,'image')
  assert.ok(model?.inputModalities.includes('image'))
  console.log('Test model:',model.model,'low')
  writeFileSync(path,pattern())
  const baseline=process.argv.includes('--memory-ab')
    ? await appTurn(model,'No memory') : {text:await direct(model.model)}
  store.save(first)
  store.save(corrected)
  const restored=await appTurn(model,'With memory')
  if (baseline.usage) console.log('Input delta',restored.usage.input-baseline.usage.input)
  assert.match(baseline.text,/蓝.*黄/s)
  assert.match(restored.text,/蓝.*黄/s)
  assert.match(baseline.text,/未知/)
  assert.ok(restored.text.includes(corrected.nextExercise))
} finally {
  await client?.close()
  store.close()
  rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
