import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../src/rpc.mjs'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { openStore } from '../src/store.mjs'
import { dialogue } from '../src/dialogue.mjs'
import { chat } from '../src/chat.mjs'
import { first,corrected } from './fixture.mjs'
import { pattern } from './pattern.mjs'
import { selectedImage } from '../src/images.mjs'

const home = mkdtempSync(join(tmpdir(),'toknow-dialogue-'))
const requests = []
let answer = '测试回复🦀\n  第二行'
const mock = createServer(async(req,res)=>{
  if (req.url!='/v1/responses' || req.method!=='POST') return res.writeHead(404).end()
  let body=''
  req.setEncoding('utf8')
  for await (const chunk of req) body+=chunk
  requests.push(JSON.parse(body))
  res.writeHead(200,{'Content-Type':'text/event-stream'})
  const emit = (type,data)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n')
  const id='response_'+requests.length
  const item={type:'message',role:'assistant',id:'msg_'+requests.length,phase:'final_answer',content:[]}
  emit('response.created',{response:{id,status:'in_progress'}})
  emit('response.output_item.added',{output_index:0,item})
  emit('response.output_text.delta',{item_id:item.id,output_index:0,content_index:0,delta:answer})
  item.content=[{type:'output_text',text:answer,annotations:[]}]
  emit('response.output_item.done',{output_index:0,item})
  emit('response.completed',{response:{id,status:'completed',output:[item]}})
  res.end()
})
mock.listen(0,'127.0.0.1')
await once(mock,'listening')
writeFileSync(join(home,'config.toml'),[
  'model_provider = "probe"',
  'model = "gpt-5.1-codex"',
  'check_for_update_on_startup = false',
  '[model_providers.probe]',
  'name = "Local fixture"',
  'base_url = "http://127.0.0.1:'+mock.address().port+'/v1"',
  'wire_api = "responses"',
  'request_max_retries = 0',
  'stream_max_retries = 0'
].join('\n'))

const store = openStore(home,'study')
// Consent for deriving a model-visible fixture from the synthetic transcript.
store.access.configure({target:{kind:'turn'},expectedVersion:0,allow:{store:true,assist:true,send:true}})
const db = new DatabaseSync(join(home,'study','toknow-probe.sqlite'),{readOnly:true})
const adapter = dialogue(store,{restore:true})
let client,finish
function observe(msg){
  const capture = adapter.event(msg)
  if (msg.method==='turn/completed') finish({turn:msg.params.turn,capture})
}
async function ask(threadId,text,attachments=[]) {
  let timer
  const done = new Promise(resolve=>{finish=resolve;timer=setTimeout(()=>resolve(null),15000)})
  try {
    const {turn}=await client.request('turn/start',{threadId,input:[{type:'text',text},...attachments]})
    const result=await done
    assert.equal(result?.turn.status,'completed')
    assert.equal(result.turn.id,turn.id)
    return {capture:result.capture,sourceId:'codex:'+threadId+':'+turn.id}
  } finally { clearTimeout(timer) }
}
try {
  client=await connect(home,observe)
  const a=await adapter.start(client.request,home)
  const input='  中文🦀\r\n第二行  '
  const one=await ask(a,input)
  assert.equal(one.capture.status,'saved')
  const row=db.prepare('SELECT * FROM transcripts WHERE source_id=?').get(one.sourceId)
  assert.equal(row.user_text,input)
  assert.equal(row.assistant_text,answer)
  assert.equal(store.save({...first,sourceId:one.sourceId}).version,1)
  answer='明白，先换一道同类题。'
  const two=await ask(a,corrected.attempt)
  assert.equal(store.save({...corrected,sourceId:two.sourceId}).version,2)
  console.log('Codex events preserved exact input and final answer')
  answer='HIDDEN_OUTPUT'
  const secret=await ask(a,'这段请不要记录：HIDDEN_INPUT')
  assert.equal(secret.capture.status,'skipped')
  assert.equal(store.save({...corrected,expectedVersion:2,requestId:'x',sourceId:secret.sourceId}).status,'skipped')
  assert.equal((await ask(a,'重复上句')).capture.status,'skipped')
  assert.equal(db.prepare('SELECT count(*) n FROM transcripts').get().n,2)
  console.log('Excluded turn, follow-up echo and derived progress blocked')
  const b=await adapter.start(client.request,home)
  answer='可以开始了。'
  const next=await ask(b,'你好')
  const context=JSON.stringify(requests.at(-1).input)
  assert.ok(context.includes(corrected.nextExercise) && context.includes(corrected.attempt))
  assert.ok(!context.includes(first.attempt) && !context.includes('HIDDEN_') && !context.includes('中文🦀'))
  assert.equal(db.prepare('SELECT user_text FROM transcripts WHERE source_id=?').get(next.sourceId).user_text,'你好')
  console.log('First request in new thread received correction automatically, without raw history')
  const c=await adapter.start(client.request,home,{privateMode:true})
  assert.equal((await ask(c,'临时测试')).capture.status,'skipped')
  assert.ok(!JSON.stringify(requests.at(-1).input).includes(corrected.nextExercise))
  console.log('Private thread received no restored context and produced no archive')
  const d=await adapter.start(client.request,home)
  const selected=join(home,'selected.png')
  writeFileSync(selected,pattern())
  const img=await selectedImage(selected)
  rmSync(selected)
  const mixed=await ask(d,'看图',[img])
  assert.equal(mixed.capture.status,'saved')
  const bytes=db.prepare('SELECT bytes FROM images JOIN transcript_images USING(digest) WHERE source_id=?').get(mixed.sourceId)
  assert.deepEqual(Buffer.from(bytes.bytes),pattern())
  assert.equal((await ask(d,'继续',[img])).capture.status,'saved')
  assert.equal((await ask(d,'纯文字接续')).capture.status,'saved')
  assert.equal(db.prepare('SELECT count(*) n FROM images').get().n,1)
  assert.equal(db.prepare('SELECT count(*) n FROM transcript_images').get().n,2)
  console.log('Mixed turns preserved PNG bytes, deduplicated and kept later text')
  // Exercise the actual chat lifecycle and stdio transport against this fixture only.
  const session=await chat({dir:home,dataDir:home,archive:true,
    transport:async(dir,receive,{onDisconnect,onForm})=>{
      const channel=await connect(dir,receive,{onDisconnect,onForm})
      return {
        close:channel.close,
        request:(method,params)=>method==='account/read'
          ? Promise.resolve({account:{type:'chatgpt'}}) : channel.request(method,params)
      }
    }})
  try {
    answer='终端回复'
    const result=await session.ask('继续测试')
    assert.equal(result.text,answer)
    assert.equal(result.archive,'saved')
    console.log('Terminal chat lifecycle completed and archived one synthetic turn')
  } finally {await session.close()}
} finally {
  db.close()
  store.close()
  await client?.close()
  mock.close()
  mock.closeAllConnections()
  rmSync(home,{recursive:true,force:true,maxRetries:5})
}
