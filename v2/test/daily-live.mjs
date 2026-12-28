import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {desk} from '../src/desk/service.mjs'
import {openStore} from '../src/store.mjs'
import {connect} from '../src/rpc.mjs'
import {learningOptions,instructions,cwd} from '../src/learning.mjs'
import {contentTurn} from '../src/content-model.mjs'

if(!process.argv.includes('--use-subscription'))throw Error('Subscription opt-in required')
const root=mkdtempSync(join(tmpdir(),'tk-daily-live-'))
const db=openStore(root,'learning')
const clock=Date.now
const noon=new Date().setHours(12,0,0,0)
const local=ms=>new Date(ms-new Date(ms).getTimezoneOffset()*60000).toISOString().slice(0,10)
const cases={
  direct:'周末我打算去老街拍一组照片，有没有什么特别的构图灵感？只说一个。',
  directPlan:'我今天没什么安排，帮我看看先做点什么好？',
  directNoon:'我今天没什么安排，帮我看看先做点什么好？',
  idea:'周末去老街拍照，怎么拍能有点新意？只给一个简短建议。',
  plan:'我今天没什么安排，帮我看看先做点什么好？',
  focus:'我在专心写东西，只帮我把“秋风吹过了小路”缩成四个字。',
  spare:'我现在有点空，可以做点什么？'
}
// A clean Codex thread sees project guidance and MCP only. No desk, host
// retrieval, archived turns, real workspace files or thread/inject_items.
async function direct(name){
  const dir=cwd
  const options=learningOptions(root)
  if(name==='directNoon'){
    const prefix='mcp_servers.toknow.args='
    const index=options.findIndex(x=>x.startsWith(prefix))
    const args=JSON.parse(options[index].slice(prefix.length))
    // Only this temporary MCP child sees a synthetic time; no OS or user config changes.
    args.unshift('--import','data:text/javascript,'+encodeURIComponent('Date.now=()=>'+noon))
    options[index]=prefix+JSON.stringify(args)
  }
  const tools=[]
  let reply=''
  const done=Promise.withResolvers()
  const client=await connect(dir,({method,params:p})=>{
    if(method==='item/completed'){
      if(p.item.type==='mcpToolCall')tools.push({tool:p.item.tool,status:p.item.status,
        ...(p.item.tool==='find_daily'?{scope:p.item.arguments?.day?'day':p.item.arguments?.text?'keyword':'broad'}:{}),
        ...(p.item.tool==='offer_next'?{suggested:p.item.result?.content?.[0]?.text?.includes('"suggestion"')}:{} )})
      if(p.item.type==='agentMessage')reply=p.item.text
    }
    if(method==='turn/completed')done.resolve(p.turn.status)
  },{subscription:true,options,onForm:p=>({
    action:p.serverName==='toknow'&&p._meta?.tool_name==='offer_next'?'accept':'decline',content:{}})})
  const timer=setTimeout(()=>done.resolve('timeout'),100000)
  try{
    assert.equal((await client.request('account/read',{refreshToken:false})).account?.type,'chatgpt')
    const available=new Set((await client.request('model/list',{})).data.filter(m=>!m.hidden).map(m=>m.model))
    const selection=contentTurn(cases[name],available)
    const result=await client.request('thread/start',{cwd:dir,ephemeral:true,sandbox:'read-only',
      approvalPolicy:'on-request',developerInstructions:instructions,model:selection.model,allowProviderModelFallback:false})
    assert.equal(result.model,selection.model)
    await client.request('turn/start',{threadId:result.thread.id,...selection,input:[{type:'text',text:cases[name]}]})
    assert.equal(await done.promise,'completed')
    console.log(JSON.stringify({name,tools,reply:reply.slice(0,320)}))
    assert.ok(reply)
  }finally{clearTimeout(timer);await client.close()}
}
try{
  const entry=desk(root,{demo:true})
  try{
    await entry.handle('note',{text:'老街拍照的想法：只拍雨棚下倒映的黄伞，把这一组叫作「柠檬轨道」。'})
    await entry.handle('note',{text:'烘焙想法：梅子派配紫苏。'})
  }finally{await entry.close()}
  const past=db.daily.create({category:'task',title:'归还借来的蓝色三脚架',due:local(noon-86400000)})
  db.daily.create({category:'task',title:'给录音素材补上鸟鸣标签'})
  db.deskState.setMode('auto')
  Date.now=()=>noon
  for(const name of process.argv.slice(3)){
    assert.ok(Object.hasOwn(cases,name))
    if(name.startsWith('direct')){await direct(name);continue}
    if(name==='spare'){
      db.daily.edit({uid:past.uid,expectedVersion:1,done:true})
      Date.now=()=>noon+4*86400000
    }
    const app=desk(root)
    try{
      const r=await app.handle('ask',{text:cases[name]})
      console.log(JSON.stringify({name,reply:r.text?.slice(0,350),offered:r.offered,used:r.used?.reason,error:r.error,recall:!!r.recall}))
      assert.ok(r.text&&!r.approval&&!r.error)
    }finally{await app.close()}
  }
}finally{
  Date.now=clock
  db.close()
  rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:200})
}
