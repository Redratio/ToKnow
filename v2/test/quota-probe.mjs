// Explicit opt-in. No transcript, tool connection to personal store or raw account output.
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {testTransport} from './probe-model.mjs'
import {connect} from '../src/rpc.mjs'
import {semanticBudget} from '../src/semantic-budget.mjs'

if(process.argv[2]!=='--use-subscription') throw Error('Requires --use-subscription')
const dir=mkdtempSync(join(tmpdir(),'toknow-quota-'))
const budget=semanticBudget()
const events=[]
const {promise,resolve}=Promise.withResolvers()
let client,threadId,phase='startup',timer
function observe({method,params:p}) {
  if(method==='account/rateLimits/updated') {
    const s=p.rateLimits
    budget.update(s)
    events.push({phase,bucket:s?.limitId==='codex'?'codex':s?.limitId?'other':'absent',
      primary:Number.isFinite(s?.primary?.usedPercent),secondary:Number.isFinite(s?.secondary?.usedPercent)})
  }
  if(threadId && p?.threadId===threadId && method==='turn/completed') {
    phase='after'
    resolve(p.turn.status)
  }
}
try {
  client=await testTransport(connect)(dir,observe,{subscription:true,
    options:['-c','features.shell_tool=false','-c','features.unified_exec=false']})
  const {account}=await client.request('account/read',{refreshToken:false})
  assert.equal(account?.type,'chatgpt')
  const init=await client.request('thread/start',{cwd:dir,ephemeral:true,approvalPolicy:'never',sandbox:'read-only'})
  assert.equal(init.modelProvider,'openai')
  threadId=init.thread.id
  phase='during'
  await client.request('turn/start',{threadId,input:[{type:'text',text:'不要使用工具，只回答 OK。'}]})
  timer=setTimeout(()=>resolve('timeout'),60000)
  assert.equal(await promise,'completed')
  await wait(1500)
  const ticket=budget.begin(true)
  console.log({model:init.model,effort:init.reasoningEffort,events,localLimit:ticket.reason??ticket.finish(true).limit})
  if(!events.some(e=>e.phase==='during' && e.bucket==='codex' && (e.primary||e.secondary))) {
    const read=await client.request('account/rateLimits/read',{})
    const s=read.rateLimitsByLimitId?.codex??read.rateLimits
    console.log({explicitRead:true,codex:s?.limitId==='codex',
      primary:Number.isFinite(s?.primary?.usedPercent),secondary:Number.isFinite(s?.secondary?.usedPercent)})
    process.exitCode=2
  }
} finally {
  clearTimeout(timer)
  await client?.close()
  rmSync(dir,{recursive:true,force:true,maxRetries:3})
}
