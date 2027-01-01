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
const contexts=[]
f.control.wait=()=>{
  f.control.reply=f.calls.length===1?'电流超前电压约 47.07°。升高频率，比较两条曲线的过零点。\nTK_VIEW phasor+wave+tune+derive':
    '从谐振继续升频，感抗增大、容抗减小，电流改为滞后。'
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
  const packets=contexts.map(s=>JSON.parse(s.slice(s.indexOf('{'))).experiment)
  assert.equal(packets.length,2)
  assert.ok(Math.abs(packets[0].now.phaseDeg-47.06653)<.001)
  assert.equal(packets[1].previous.phaseDeg,0)
  assert.equal(packets[1].values.Hz,100)
  assert.equal(packets[1].angle,90)
  assert.ok(packets[1].now.phaseDeg<0)
  const rows=f.db.projectMemory.history({project}).items
  for(const row of rows){assert.doesNotMatch(row.answer,/TK_VIEW/);console.log(row.answer.slice(0,250))}
  console.log('AC OK')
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
  await until('document.querySelector("article h1")?.innerText.includes("电工类")')
  assert.ok(!await read('performance.getEntriesByType("resource").some(r=>r.name.includes("/Alternating-"))'))
  await send('RLC 串联电路，U=220 V，f=50 Hz，R=30 Ω，L=100 mH，C=50 μF。想边调频率边对照相量图、波形和公式推导，看看电流超前还是滞后。100 字以内。')
  await until('!!document.querySelector(".acLab .scope")&&!!document.querySelector(".resonate")&&!!document.querySelector(".derivation")',live?90000:12000)
  const head='document.querySelector(".acHead")?.innerText'
  await until(head+'.includes("超前")')
  await read('(()=>{const t=document.querySelector(".acPaper input");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(t,"90");t.dispatchEvent(new Event("input",{bubbles:true}))})()')
  await until('document.querySelector(".acPaper").innerText.includes("311.13")')
  await until('document.querySelectorAll(".derivation math").length===5')
  assert.equal(await read('getComputedStyle(document.querySelector(".acHead strong")).color'),'rgb(18, 49, 87)')
  win.setContentSize(1360,960);await delay(800)
  require('node:fs').writeFileSync(require('node:path').join(out,live?'ac-live.png':'ac.png'),(await wc.capturePage()).resize({width:1360}).toPNG())
  await click('.resonate')
  await until(head+'.includes("同相")')
  await read('(()=>{const t=document.querySelector(".acParam input[type=text]");t.value="100";t.dispatchEvent(new FocusEvent("focusout",{bubbles:true}))})()')
  await until(head+'.includes("滞后")')
  await send('切到样机交付项目')
  await until('document.querySelector("article h1")?.innerText==="样机交付"')
  assert.ok(!await read('!!document.querySelector(".acLab")'))
  await reload()
  await click('.spaces>div:first-child button')
  await until(head+'.includes("滞后")')
  await send('刚刚为什么反过来了？从原题、上一步到现在分别说说，120 字以内。')
  await until('document.querySelectorAll("article .reply").length===2&&!document.querySelector(".stop")',90000)
  await click('.viewLink')
  await until(head+'.includes("超前")')
  await click('.sheetParts button:first-child')
  await until('document.querySelector(".scope")?.viewBox.baseVal.width===405')
  win.setContentSize(1000,760)
  await delay(350)
  assert.ok(await read('(()=>{const p=document.querySelector(".acLab");return p.scrollWidth<=p.clientWidth+1})()'))
  const times=await read(`(()=>{
    const range=document.querySelector(".acParam input[type=range]")
    const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
    const durations=[]
    range.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))
    for(let i=1;i<=120;i++){
      const start=performance.now()
      setter.call(range,String(50+i/4))
      range.dispatchEvent(new Event('input',{bubbles:true}))
      durations.push(performance.now()-start)
    }
    range.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}))
    return durations.sort((a,b)=>a-b)
  })()`)
  console.log('120 range inputs, handler median / p95 ms',times[60],times[114])
  await until(head+'.includes("滞后")')
  await click('.acActions button:last-child')
  await until(head+'.includes("超前")')
  assert.equal(await read('document.querySelector(".acPaper input").value'),'0')
}
