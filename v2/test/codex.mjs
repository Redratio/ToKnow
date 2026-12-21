import assert from 'node:assert/strict'
import { connect } from '../src/rpc.mjs'
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { first, corrected } from './fixture.mjs'
import { openStore } from '../src/store.mjs'
import { dialogue } from '../src/dialogue.mjs'

mkdirSync('.tmp',{recursive:true})
const home = mkdtempSync(resolve('.tmp/codex-'))
const toml = [
  'model_provider = "probe"',
  'check_for_update_on_startup = false',
  '[model_providers.probe]',
  'name = "No inference"',
  'base_url = "http://127.0.0.1:1/v1"',
  'wire_api = "responses"',
  '[mcp_servers.toknow]',
  'command = '+JSON.stringify(process.execPath),
  'args = ['+JSON.stringify(resolve('src/server.mjs'))+']',
  '[mcp_servers.toknow.env]',
  'TOKNOW_MODE = "simulation"',
  'TOKNOW_WORKSPACE = "probe"',
  'TOKNOW_DATA_DIR = '+JSON.stringify(home)
]
writeFileSync(join(home,'config.toml'),toml.join('\n'))
const {request,close} = await connect(home)
async function thread() {
  const {thread} = await request('thread/start',{cwd:home,ephemeral:true,approvalPolicy:'never',sandbox:'read-only'})
  return thread.id
}
async function call(threadId,tool,args) {
  const result = await request('mcpServer/tool/call',{threadId,server:'toknow',tool,arguments:args})
  assert.ok(!result.isError,JSON.stringify(result.content))
  return JSON.parse(result.content[0].text)
}
try {
  const a = await thread()
  const status = await request('mcpServerStatus/list',{threadId:a,serverName:'toknow'})
  if (process.env.PROBE_DEBUG) console.log(JSON.stringify(status).slice(0,500))
  const tools = status.data.find(item=>item.name==='toknow')?.tools
  if (!tools?.save_learning) throw Error(status.data[0]?.toolsError ?? 'Missing tools')
  assert.deepEqual(Object.keys(tools??{}).sort(),['resume_learning','save_learning'])
  console.log('Codex discovered both tools')
  assert.deepEqual(await call(a,'resume_learning',{}),{version:0})
  assert.equal((await call(a,'save_learning',first)).version,1)
  assert.equal((await call(a,'save_learning',corrected)).version,2)
  assert.equal((await call(a,'save_learning',first)).status,'duplicate')
  const b = await thread()
  assert.notEqual(a,b)
  const skipped = await request('mcpServer/tool/call',{
    threadId:b,server:'toknow',tool:'save_learning',
    arguments:{...first,topic:'skip-test',requestId:'excluded',policy:'skip'}
  })
  assert.equal(skipped.isError,true)
  assert.deepEqual(await call(b,'resume_learning',{topic:'skip-test'}),{version:0})
  const next = await call(b,'resume_learning',{})
  assert.equal(next.assistance,'solution')
  assert.equal(next.nextExercise,corrected.nextExercise)
  assert.equal(next.version,2)
  console.log('Two ephemeral Codex threads: saved, corrected and resumed v2')
  const store=openStore(home,'probe')
  try {
    const app=dialogue(store,{restore:true})
    let context
    await app.start(async(method,params)=>{
      if (method==='thread/inject_items') context=params.items[0].content[0].text
      return request(method,params)
    },home)
    assert.ok(context.includes(corrected.attempt) && context.includes(corrected.nextExercise))
    assert.ok(!context.includes(first.attempt))
    console.log('Codex tool write reached a fresh ToKnow thread')
  } finally {store.close()}
} finally {
  await close()
  rmSync(home,{recursive:true,force:true,maxRetries:5})
}
