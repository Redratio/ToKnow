import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {trial} from './project-flow.mjs'
import {desk} from '../src/desk/service.mjs'
import {serve} from '../src/desk/http.mjs'
import {connect} from '../src/rpc.mjs'
import {checkWindow} from './desk-window.mjs'

const live=process.argv[2]==='--use-subscription'
const f=trial({empty:true}),out=resolve('.tmp')
mkdirSync(out,{recursive:true})
const name='国家电网二批电工类考试'
const project=f.db.projects.create({kind:'project',name}).uid
f.db.projects.create({kind:'project',name:'样机交付'})
const prompt='Q-73。节点 A 经 3 Ω 接 18 V，经 6 Ω 接地，2 A 电流源流入 A。'
const ticket=f.db.projectMemory.snapshot({project,text:prompt,head:0,since:0})
assert.equal(f.db.projectMemory.commit(ticket,prompt,'按流入为正，电阻支路流出的电流之和等于注入电流。\n\\[\\frac{U_A-18}{3}+\\frac{U_A}{6}=2\\Rightarrow U_A=16\\,\\mathrm{V}\\]').status,'saved')
const contexts=[]
f.control.reply='你先把电流反向，节点电压从 16 V 降到 8 V。随后反向电流减小到 1 A，电压回到 10 V。每增加 1 A 的注入电流，电压升高 2 V。\nTK_VIEW curve'
f.control.wait=()=>{
  if(f.calls.at(-1).turn.input[0].text==='只核对节点方程。')f.control.reply='方程正确。\\[\\frac{U_A-18}{3}+\\frac{U_A}{6}=2\\]'
  return new Promise(resolve=>setTimeout(resolve,550))
}
const app=live?desk(f.root,{transport:async(...args)=>{
  const client=await connect(...args)
  return {...client,async request(method,data){
    if(method==='thread/inject_items')contexts.push(data.items[0].content[0].text)
    if(method==='turn/start')console.log('model',data.model)
    return client.request(method,data)
  }}
}}):f.app
const server=await serve(app,{studio:true})
try{
  await checkWindow(f.root,server.url,check,{out,live},172000)
  if(!live)contexts.push(...f.calls.map(c=>c.context))
  assert.equal(contexts.length,live?1:4)
  const packet=JSON.parse(contexts[0].slice(contexts[0].indexOf('{'))).experiment
  console.log('snapshot',JSON.stringify(packet))
  assert.deepEqual(packet.trail.map(p=>[p.amps,p.volts]),[[2,16],[-2,8],[-1,10]])
  if(!live)assert.ok(!contexts[1].includes('"trail"'))
  const rows=f.db.projectMemory.history({project}).items
  assert.doesNotMatch(rows[0].answer,/TK_VIEW/)
  console.log('answer',rows[0].answer.slice(0,480))
  console.log('instrument OK')
}finally{await server.close();await f.close()}

async function check(wc,{out,live}){
  const win=BrowserWindow.fromWebContents(wc)
  win.setContentSize(1340,900)
  const read=s=>wc.executeJavaScript(s)
  const until=async (s,limit=12000)=>{
    const start=Date.now()
    while(Date.now()-start<limit){if(await read(s))return;await delay(60)}
    throw Error(s+' '+await read('document.body.innerText.slice(-600)'))
  }
  const click=async css=>{
    const q='document.querySelector('+JSON.stringify(css)+')'
    await until(q+'&&!'+q+'.disabled');await read(q+'.click()');await delay(65)
  }
  const send=async text=>{
    await read('(()=>{const t=document.querySelector("main textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,'+JSON.stringify(text)+');t.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await click('.send')
  }
  const reload=()=>new Promise(resolve=>{wc.once('did-finish-load',resolve);wc.reload()})
  await wc.loadURL(process.argv[2])
  await click('.switch');await until('!!document.querySelector(".entry")')
  await read('[...document.querySelectorAll(".entry")].find(e=>e.textContent.includes("电工类")).click()')
  await click('.experiment')
  const output='document.querySelector(".meter output")?.textContent'
  await until(output+'==="16 V"')
  await click('.ruler button')
  await until(output+'==="8 V"')
  await read('(()=>{const t=document.querySelector(".balance input");t.dispatchEvent(new PointerEvent("pointerdown",{bubbles:true}));for(let i=-9;i<=-5;i++){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(t,i);t.dispatchEvent(new Event("input",{bubbles:true}))}t.dispatchEvent(new PointerEvent("pointerup",{bubbles:true}))})()')
  await until(output+'==="10 V"')
  await until('document.querySelectorAll(".trail button").length===3')
  await send('切到样机交付项目')
  await until('document.querySelector("article h1")?.innerText==="样机交付"')
  assert.ok(!await read('!!document.querySelector(".trail")'))
  await reload()
  await click('.spaces>div:first-child button')
  await until(output+'==="10 V"')
  assert.ok(!await read('performance.getEntriesByType("resource").some(r=>r.name.includes("/Transfer-"))'))
  await send('为什么刚才先掉了那么多，又升回来一点？把我刚才试的几个点放在一张图里，按实际读数解释一下，150 字以内。')
  await until('!document.querySelector(".stop")&&document.querySelectorAll("article .reply").length===2',135000)
  await until('!!document.querySelector(".transfer")')
  assert.ok(!await read('document.body.innerText.includes("TK_VIEW")'))
  await until(output+'==="10 V"')
  win.setContentSize(1360,930);await delay(600)
  require('node:fs').writeFileSync(require('node:path').join(out,live?'studio-linked-live.png':'studio-linked.png'),(await wc.capturePage()).resize({width:1360}).toPNG())
  await reload()
  await until('!!document.querySelector(".transfer")')
  await click('.trail button:first-child');await until(output+'==="16 V"')
  await click('.viewLink');await until(output+'==="10 V"')
  if(!live){
    await click('.linkControls')
    await send('这次只解释概念。')
    await until('document.querySelectorAll("article .reply").length===3&&!document.querySelector(".stop")')
    await click('.togglePlot')
    await send('换一种图形看看。')
    await click('.ruler button')
    await until('document.querySelectorAll("article .reply").length===4&&!document.querySelector(".stop")')
    assert.ok(!await read('!!document.querySelector(".transfer")'))
    await send('切到样机交付项目')
    await until('document.querySelector("article h1")?.innerText==="样机交付"')
    await send('只核对节点方程。')
    await until('!!document.querySelector(".experiment")&&!document.querySelector(".stop")')
    await delay(180)
    assert.ok(!await read('!!document.querySelector(".toolbox")'))
    await click('.experiment')
    await until(output+'==="16 V"')
  }
}
