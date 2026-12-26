import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { first, corrected } from './fixture.mjs'
import { openStore } from '../src/store.mjs'
import { dialogue,wantsPrivacy } from '../src/dialogue.mjs'
import { imageInput,fingerprint } from '../src/images.mjs'
import { pattern } from './pattern.mjs'
import { approveUpdate } from '../src/chat.mjs'
import { legacy } from './legacy.mjs'
import { schemaVersion } from '../src/db/database.mjs'

function setup(t) {
  const root = mkdtempSync(join(tmpdir(),'toknow-'))
  const resources = []
  t.after(async()=>{
    for(const r of resources.reverse()) await r.close()
    rmSync(root,{recursive:true,force:true,maxRetries:5})
  })
  function track(r) { resources.push(r); return r }
  return {
    root,
    store:(name='study')=>track(openStore(root,name)),
    inspect:()=>track(new DatabaseSync(join(root,'study','toknow-probe.sqlite'),{readOnly:true})),
    async connect(mode='simulation'){
      const client = track(new Client({name:'fixture',version:'1'}))
      await client.connect(new StdioClientTransport({
        command:process.execPath,args:[resolve('src/server.mjs')],
        env:{TOKNOW_DATA_DIR:root,TOKNOW_WORKSPACE:'study',TOKNOW_MODE:mode}
      }))
      return async (args,name='save_learning')=>{
        const res = await client.callTool({name,arguments:args})
        return JSON.parse(res.content[0].text)
      }
    }
  }
}
test('correction survives retry, preserves source and stays in one workspace',t=>{
  const ctx = setup(t)
  const s = ctx.store()
  assert.equal(s.save(first).version,1)
  assert.equal(s.save(corrected).version,2)
  assert.equal(s.save(first).status,'duplicate')
  assert.equal(s.save({...first,attempt:'changed'}).status,'key_conflict')
  assert.equal(s.resume({}).assistance,'solution')
  assert.equal(ctx.store('dev').resume({}).version,0)
  assert.throws(()=>ctx.store('../study'))
  assert.throws(()=>openStore('relative','study'))
  assert.deepEqual(ctx.inspect().prepare('SELECT source_id FROM revisions ORDER BY seq').all()
    .map(row=>row.source_id),['turn-1','turn-2'])
})
test('explicit skip and missing policy persist nothing in either path',t=>{
  const ctx = setup(t)
  const s = ctx.store()
  const pair={sourceId:'t',conversationId:'c',user:'private',assistant:'private'}
  for (const [fn,input] of [[s.save,first],[s.archive,pair]]) {
    assert.equal(fn({...input,policy:'skip'}).status,'skipped')
    assert.throws(()=>fn({...input,policy:undefined}))
  }
  const db=ctx.inspect()
  for (const table of ['revisions','transcripts'])
    assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0)
})
test('a newer database is never silently downgraded',t=>{
  const ctx=setup(t)
  const s=ctx.store()
  s.save(first)
  const db = new DatabaseSync(join(ctx.root,'study','toknow-probe.sqlite'))
  try {
    db.exec('PRAGMA user_version=99')
    assert.throws(()=>ctx.store(), /UNKNOWN_DATABASE/)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,99)
    assert.equal(db.prepare('SELECT count(*) n FROM revisions').get().n,1)
  } finally { db.close() }
})
test('v21 gets a sparse index for explicit learning choices without inferring one',t=>{
  const ctx=setup(t)
  const old=legacy(ctx.root,21)
  old.close()
  const store=ctx.store()
  assert.equal(store.save(first).status,'saved')
  assert.equal(store.resume({topic:first.topic}).selectedFocus,undefined)
  const plan=ctx.inspect().prepare("EXPLAIN QUERY PLAN SELECT version,json_extract(payload,'$.continueWith') node FROM revisions WHERE topic=? AND json_type(payload,'$.continueWith') IS NOT NULL ORDER BY version DESC LIMIT 1").all(first.topic)
  assert.ok(plan.some(r=>r.detail.includes('learning_focus_versions')))
})
test('probe database v1 upgrade preserves existing raw text and progress',t=>{
  const ctx=setup(t)
  const turn={policy:'record',sourceId:'turn-1',conversationId:'prior',user:'问题',assistant:'答复'}
  const db=legacy(ctx.root,1)
  try {
    db.prepare('INSERT INTO transcripts(source_id,conversation_id,user_text,assistant_text) VALUES(?,?,?,?)')
      .run(turn.sourceId,turn.conversationId,turn.user,turn.assistant)
    db.prepare('INSERT INTO revisions(topic,version,source_id,request_id,payload) VALUES(?,1,?,?,?)')
      .run(first.topic,first.sourceId,first.requestId,JSON.stringify(first))
    const migrated=ctx.store()
    assert.equal(migrated.archive(turn).status,'duplicate')
    assert.equal(migrated.resume({}).attempt,first.attempt)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,schemaVersion)
    assert.equal(migrated.search({kind:'turn',text:'问题'}).items.length,1)
  } finally {db.close()}
})
test('v2 upgrade keeps opt-outs and text without fabricating attachments',t=>{
  const ctx=setup(t)
  const turn={policy:'record',sourceId:'old',conversationId:'prior',user:'问题',assistant:'原回答'}
  const db=legacy(ctx.root,2)
  try {
    db.prepare('INSERT INTO excluded_threads VALUES(?)').run('private')
    db.prepare('INSERT INTO transcripts(source_id,conversation_id,user_text,assistant_text) VALUES(?,?,?,?)')
      .run(turn.sourceId,turn.conversationId,turn.user,turn.assistant)
    const upgraded=ctx.store()
    assert.equal(upgraded.excluded('private'),true)
    assert.equal(upgraded.archive(turn).status,'duplicate')
    assert.equal(db.prepare('SELECT count(*) n FROM images').get().n,0)
  } finally {db.close()}
})
test('topic lookup ignores more recent activity elsewhere and rejects invented corrections',t=>{
  const s=setup(t).store()
  assert.equal(s.save({...corrected,expectedVersion:0}).status,'missing_original')
  s.save(first)
  s.save({...first,requestId:'lang',topic:'日语',attempt:'读完第一课',nextExercise:'复述课文'})
  assert.equal(s.resume({}).topic,'日语')
  assert.equal(s.resume({topic:'Rust'}).attempt,first.attempt)
  assert.throws(()=>s.resume({workspace:'elsewhere'}))
})
test('local text retains whitespace and Unicode without creating learning state',t=>{
  const ctx = setup(t)
  const s=ctx.store()
  const turn={policy:'record',sourceId:'turn-2',conversationId:'demo',user:'  中文🦀\r\n',assistant:'\n  fn f() {}\n'}
  assert.equal(s.archive(turn).status,'saved')
  assert.equal(s.archive(turn).status,'duplicate')
  assert.equal(s.archive({...turn,user:'different'}).status,'key_conflict')
  const row = ctx.inspect().prepare('SELECT * FROM transcripts').get()
  assert.equal(row.user_text,turn.user)
  assert.equal(row.assistant_text,turn.assistant)
  assert.deepEqual(s.resume({}),{version:0})
})
test('independent MCP processes recover latest state and reject stale writers',async t=>{
  const ctx=setup(t)
  const a = await ctx.connect()
  assert.equal((await a(first)).version,1)
  const b = await ctx.connect()
  assert.equal((await b({topic:'Rust'},'resume_learning')).version,1)
  const results = await Promise.all([a(corrected),b({...corrected,requestId:'other',attempt:'另一条修正'})])
  assert.deepEqual(results.map(r=>r.status).sort(),['conflict','saved'])
  const fresh = await ctx.connect()
  const latest = await fresh({},'resume_learning')
  assert.equal(latest.attempt,results[0].status==='saved'?corrected.attempt:'另一条修正')
  assert.equal(latest.version,2)
  assert.equal((await fresh(first)).status,'duplicate')
  assert.equal((await fresh({},'resume_learning')).version,2)
})

test('privacy phrases include punctuated and obfuscated variants',()=>{
  for (const text of ['别记了','请勿保存','这段不 记，录','别把这件事写进档案','开启无痕','不\u200b记录','do not store this',"don't log"])
    assert.equal(wantsPrivacy(text),true,text)
  for (const text of ['记一下进度','我看了解析才做出来','继续'])
    assert.equal(wantsPrivacy(text),false)
})

async function session(ctx,threadId='demo') {
  const s=ctx.store()
  const adapter=dialogue(s)
  await adapter.start(async method=>{
    assert.equal(method,'thread/start')
    return {thread:{id:threadId}}
  },ctx.root)
  function event(method,params) {return adapter.event({method,params:{threadId,...params}})}
  const begin=()=>event('turn/started',{turn:{id:'t'}})
  const item=message=>event('item/completed',{turnId:'t',item:message})
  const user=(text,id='u')=>item({id,type:'userMessage',content:[{type:'text',text}]})
  const agent=(text,phase='final_answer')=>item({id:phase,type:'agentMessage',text,phase})
  const end=(status='completed')=>event('turn/completed',{turn:{id:'t',status}})
  return {s,begin,item,user,agent,end,event}
}

test('separate message boundaries survive duplication and full turn replay',async t=>{
  const ctx=setup(t)
  const {begin,user,agent,end}=await session(ctx)
  for (const status of ['saved','duplicate']) {
    begin()
    user('问题')
    agent('进度','commentary')
    agent('进度','commentary')
    agent('回答')
    assert.equal(end().status,status)
  }
  const rows=ctx.inspect().prepare('SELECT messages FROM transcripts').all()
  assert.equal(rows.length,1)
  assert.deepEqual(JSON.parse(rows[0].messages).map(m=>m.text),['问题','进度','回答'])
})

test('steering into privacy drops the entire buffer and persists exclusion across restart',async t=>{
  const ctx=setup(t)
  const a=await session(ctx)
  a.begin()
  a.user('前文')
  a.agent('中间消息','commentary')
  a.user('本轮不要存档','u2')
  a.agent('回答')
  assert.equal(a.end().status,'skipped')
  const b=await session(ctx)
  b.begin()
  b.user('重放没有排除词的部分')
  b.agent('复述')
  assert.equal(b.end().status,'skipped')
  assert.equal(b.s.save({...first,sourceId:'codex:demo:t'}).status,'skipped')
  const db=ctx.inspect()
  for (const table of ['transcripts','revisions'])
    assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0)
})

test('unowned threads, interrupts, unsupported media and incomplete text never archive',async t=>{
  const ctx=setup(t)
  const a=await session(ctx)
  a.event('turn/started',{threadId:'outside',turn:{id:'t'}})
  assert.equal(a.event('turn/completed',{threadId:'outside',turn:{id:'t'}}),undefined)
  for (const status of ['interrupted','failed','completed']) {
    a.begin()
    a.user('问题')
    a.agent('中间','commentary')
    if(status!=='completed') a.agent('未确认')
    assert.equal(a.end(status).status,'incomplete')
  }
  a.begin()
  a.item({id:'x',type:'userMessage',content:[{type:'image'}]})
  a.agent('回答')
  assert.equal(a.end().status,'skipped')
  assert.equal(ctx.inspect().prepare('SELECT count(*) n FROM transcripts').get().n,0)
})

test('mixed content preserves order and original bytes, including image-only turns',async t=>{
  const ctx=setup(t)
  const image=imageInput(pattern())
  const a=await session(ctx)
  for (const expected of ['saved','duplicate']) {
    a.begin()
    a.item({id:'u',type:'userMessage',content:[
      {type:'text',text:'前\n'},image,{type:'text',text:' 后'},image
    ]})
    a.agent('收到')
    assert.equal(a.end().status,expected)
  }
  const b=await session(ctx,'other')
  b.begin()
  b.item({id:'u',type:'userMessage',content:[image]})
  b.agent('只有图')
  assert.equal(b.end().status,'saved')
  const db=ctx.inspect()
  const rows=db.prepare('SELECT * FROM images').all()
  assert.equal(rows.length,1)
  assert.deepEqual(Buffer.from(rows[0].bytes),pattern())
  assert.equal(rows[0].mime,'image/png')
  const row=db.prepare('SELECT * FROM transcripts WHERE conversation_id=?').get('demo')
  assert.equal(row.user_text,'前\n 后')
  assert.deepEqual(JSON.parse(row.messages)[0].parts.map(p=>p.text??p.digest),
    ['前\n',fingerprint(pattern()),' 后',fingerprint(pattern())])
  assert.ok(!row.messages.includes('base64'))
  assert.equal(db.prepare('SELECT count(*) n FROM transcript_images').get().n,2)
})

test('no image bytes on split opt-out, later opt-out, interrupted or invalid input',async t=>{
  const ctx=setup(t)
  const img=imageInput(pattern())
  const cases=[
    [{type:'text',text:'不'},img,{type:'text',text:'记录'}],
    [img],[img],
    [{type:'localImage',path:'untrusted.png'}],
    [{type:'image',url:'https://example.invalid/image.png'}],
    [{type:'image',url:'data:image/png;base64,AAAA'}]
  ]
  for (const [i,content] of cases.entries()) {
    const a=await session(ctx,'case'+i)
    a.begin()
    a.item({id:'u',type:'userMessage',content})
    if (i===1) a.user('不要保存','steer')
    a.agent('回答')
    assert.equal(a.end(i===2?'interrupted':'completed').status,i===2?'incomplete':'skipped')
  }
  const db=ctx.inspect()
  for(const table of ['transcripts','images','transcript_images'])
    assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0)
})

test('failed image link rolls back both document and previously inserted bytes',t=>{
  const ctx=setup(t)
  const s=ctx.store()
  const digest=fingerprint(pattern())
  const turn={policy:'record',sourceId:'t',conversationId:'c',user:'',assistant:'答',messages:[
    {id:'u',role:'user',text:'',phase:null,parts:[{type:'image',digest},{type:'image',digest:'0'.repeat(64)}]},
    {id:'a',role:'assistant',text:'答',phase:'final_answer'}
  ]}
  assert.throws(()=>s.archive(turn,new Map([[digest,{type:'image/png',bytes:pattern()}]])),/INVALID_IMAGE_REFERENCE/)
  const db=ctx.inspect()
  assert.equal(db.prepare('SELECT count(*) n FROM images').get().n,0)
  assert.equal(db.prepare('SELECT count(*) n FROM transcripts').get().n,0)
})

test('two learning clients share snapshots, deny unknown approvals and respect refusal',async t=>{
  const ctx=setup(t)
  const codex=await ctx.connect('progress')
  const app=await ctx.connect('progress')
  function snapshot({requestId,sourceId,policy,...args}) {return args}
  const initial=snapshot(first), edit=snapshot(corrected)
  assert.equal((await codex(initial)).status,'saved')
  assert.equal((await app({},'resume_learning')).assistance,'none')
  const form={serverName:'toknow',mode:'form',_meta:{
    codex_approval_kind:'mcp_tool_call',tool_name:'save_learning',tool_params:edit
  }}
  assert.equal((await approveUpdate(form,()=>false)).action,'decline')
  assert.equal((await approveUpdate({...form,serverName:'unknown'},()=>true)).action,'decline')
  assert.equal((await approveUpdate(form)).action,'decline')
  assert.equal((await codex({},'resume_learning')).version,1)
  const verdict=await approveUpdate(form,p=>p.assistance==='solution')
  assert.deepEqual(verdict,{action:'accept',content:{}})
  assert.equal((await app(edit)).status,'saved')
  assert.equal((await codex(edit)).status,'duplicate')
  assert.equal((await codex({},'resume_learning')).assistance,'solution')
  assert.equal((await app({...edit,attempt:'这个不要记'})).status,'skipped')
  assert.equal((await codex({},'resume_learning')).version,2)
})

test('Codex project command opens the same local store as ToKnow in a disposable home',async t=>{
  const ctx=setup(t)
  const app=openStore(join(ctx.root,'.toknow','v2'),'learning')
  try {app.save(first)} finally {app.close()}
  const client=new Client({name:'codex-project-test',version:'1'})
  try {
    await client.connect(new StdioClientTransport({
      command:'node',args:['./memory.mjs'],cwd:resolve('learning'),
      env:{USERPROFILE:ctx.root,HOME:ctx.root}
    }))
    const result=await client.callTool({name:'resume_learning',arguments:{}})
    assert.equal(JSON.parse(result.content[0].text).attempt,first.attempt)
  } finally {await client.close()}
})
