import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync,rmSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { learningOptions,workspace,instructions } from '../src/learning.mjs'
import { probeEnv,connect } from '../src/rpc.mjs'
import { probeModel,testTransport } from './probe-model.mjs'
import { openStore } from '../src/store.mjs'
import { chat } from '../src/chat.mjs'
import { first } from './fixture.mjs'

if (!process.argv.includes('--use-subscription')) throw Error('Explicit --use-subscription required')
const dir=mkdtempSync(join(tmpdir(),'toknow-handoff-'))
writeFileSync(join(dir,'AGENTS.md'),instructions)
const store=openStore(dir,workspace)
async function cli(text) {
  const proc=spawn('codex',['exec','--ignore-user-config','--ephemeral','--no-subagents','--skip-git-repo-check',
    '--sandbox','read-only','--json','-m',probeModel,'-c','web_search="disabled"','-c','model_reasoning_effort="low"',
    ...learningOptions(dir),'-'],{cwd:dir,env:probeEnv(process.env.CODEX_HOME),windowsHide:true,timeout:120000})
  let output=''
  proc.stdout.setEncoding('utf8').on('data',s=>output+=s)
  proc.stderr.resume()
  proc.stdin.end(text)
  const [code]=await once(proc,'close')
  const items=output.trim().split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s)).filter(e=>e.type==='item.completed').map(e=>e.item)
  assert.equal(code,0)
  const answer=items.findLast(i=>i.type==='agent_message')?.text
  console.log('Codex',items.map(i=>i.tool??i.type),answer?.slice(0,180))
  return answer
}
async function profileHandoff() {
  const app=await chat({dir,dataDir:dir,archive:true,transport:testTransport(connect)})
  try {
    for(const text of ['我更喜欢简短回答。请回复收到。','其实我更喜欢详细回答。请回复收到。']) {
      const result=await app.ask(text)
      assert.equal(result.archive,'saved')
      assert.equal(result.profile?.status,'saved')
    }
  } finally {await app.close()}
  const [current]=store.profile.recall({scope:'通用',facet:'回答详略'}).items
  assert.equal(current.version,2)
  assert.equal(current.basis,'correction')
  const answer=await cli('请用 read_profile 核对通用偏好里的回答详略。只说当前偏好，不要列历史。')
  assert.match(answer,/详细/)
  assert.doesNotMatch(answer,/简短/)
}
async function learningHandoff() {
  store.save(first)
  const bridge=store.conversation()
  assert.equal(bridge.propose({topic:first.topic,version:1,expectedRevision:0,
    route:['字符串计数','所有权'],intervalDays:4}).status,'saved')
  // A simulated user confirms exactly this fixture in the disposable test workspace.
  const app=await chat({dir,dataDir:dir,archive:true,transport:testTransport(connect),confirm:async p=>p.topic==='Rust' &&
    p.basis==='correction' && p.expectedVersion===1 && p.assistance==='solution' &&
    p.nextExercise.includes('计数')})
  try {
    const res=await app.ask('纠正一下 Rust 的进度，其实上题看了解析。帮我记下来，下一题改为给字符串切片计数。简短回答。')
    console.log('ToKnow',res)
  } finally {await app.close()}
  assert.equal(store.resume({topic:'Rust'}).assistance,'solution')
  assert.equal(bridge.resume({topic:first.topic}).schedule.plan.intervalDays,2)
  const answer=await cli('继续 Rust。请用 resume_learning 和 review_learning 核对上题有没有看解析、下一题是什么、目前复习间隔几天。一句话回答，天数用阿拉伯数字。')
  assert.match(answer,/解析/)
  assert.match(answer,/计数/)
  assert.match(answer,/2\s*天/)
}
try {
  console.log('Test model:',probeModel,'low')
  if(process.argv.includes('--profile')) await profileHandoff()
  else await learningHandoff()
} finally {
  store.close()
  rmSync(dir,{recursive:true,force:true,maxRetries:5})
}
