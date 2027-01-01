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
  const text=f.calls.at(-1).turn.input[0].text
  f.control.reply=text.includes('用时：')?'中位数为 15 分钟。\nTK_VIEW summary':
    text.includes('刚刚')?'试改后都在直线上。':'第 3 行残差最大，先核对这次读数。\nTK_VIEW plot+fit+table'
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
  assert.deepEqual(packets[0].fit.largest,[3])
  if(!live){
    assert.equal(packets[1].summary.median,15)
    assert.equal(packets[1].changes,undefined)
  }
  assert.deepEqual(packets.at(-1).changes,[[3,11,6]])
  assert.equal(packets.at(-1).fit.peak,0)
  const rows=f.db.projectMemory.history({project}).items
  for(const row of rows){assert.doesNotMatch(row.answer,/TK_VIEW/);console.log(row.answer.slice(0,250))}
  console.log('sheet OK')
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
  assert.ok(!await read('performance.getEntriesByType("resource").some(r=>/\\/(Sheet|SeriesPlot)-/.test(r.name))'))
  await send('这组实验记录哪个点偏离直线最远？让我直观看出来，还想自己试改一下。回答控制在100字以内。\n电流(A),电压(V)\n1,2\n2,4\n3,11\n4,8\n5,10')
  await until('!!document.querySelector(".dataSheet svg")&&!!document.querySelector(".dataSheet table")&&!!document.querySelector(".fitNote")',live?90000:4500)
  await until('document.querySelector(".dataSheet tr[aria-current=true] td")?.innerText==="3"')
  assert.equal(await read('document.querySelector(".dataSheet circle[r=\\\"6\\\"]")?.getAttribute("aria-label")'),'第 3 行，3，11')
  win.setContentSize(1340,930);await delay(750)
  require('node:fs').writeFileSync(require('node:path').join(out,live?'sheet-live.png':'sheet.png'),(await wc.capturePage()).resize({width:1340}).toPNG())
  await read('(()=>{const field=document.querySelector(".dataSheet tr:nth-child(3) input");field.value="6";field.dispatchEvent(new FocusEvent("focusout",{bubbles:true}))})()')
  await until('document.querySelector(".fitNote")?.innerText.includes("都在")')
  await send('切到样机交付项目')
  await until('document.querySelector("article h1")?.innerText==="样机交付"')
  assert.ok(!await read('!!document.querySelector(".dataSheet")'))
  if(!live){
    await send('只看工单处理时间的统计，不用画图。\n用时：12、18、14、16')
    await until('document.querySelector(".dataSheet dl")?.innerText.includes("15")')
    assert.ok(!await read('!!document.querySelector(".dataSheet table,.dataSheet svg,.fitNote")'))
  }
  await reload()
  await click('.spaces>div:first-child button')
  await until('document.querySelector(".fitNote")?.innerText.includes("都在")')
  await send('刚刚我改了哪一项？现在还有偏差吗？请简答。')
  await until('document.querySelectorAll("article .reply").length===2&&!document.querySelector(".stop")',90000)
  await click('.viewLink')
  await until('document.querySelector(".fitNote")?.innerText.includes("第 3 行")')
  await read('document.querySelector(".dataSheet circle").dispatchEvent(new MouseEvent("click",{bubbles:true}))')
  await until('document.querySelector(".dataSheet tr[aria-current=true] td")?.innerText==="1"')
  await click('.fitNote button')
  await until('document.querySelector(".dataSheet tr[aria-current=true] td")?.innerText==="3"')
  await click('.sheetParts button:nth-child(3)')
  await until('document.querySelector(".dataSheet dl")?.innerText.includes("中位数")')
}
