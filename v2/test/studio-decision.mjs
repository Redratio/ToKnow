import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {trial} from './project-flow.mjs'
import {desk} from '../src/desk/service.mjs'
import {serve} from '../src/desk/http.mjs'
import {connect} from '../src/rpc.mjs'
import {checkWindow} from './desk-window.mjs'

const live=process.argv.includes('--use-subscription'),baseline=process.argv.includes('--baseline')
const f=trial({empty:true}),out=resolve('.tmp')
mkdirSync(out,{recursive:true})
const project=f.db.projects.create({kind:'project',name:'样机交付',purpose:'两台样机必须一起交付。总预算上限 1000 元，交期最长 5 天。交付前必须通电验收。'}).uid
const responses=['供应商待定，须通电验收。\nTK_OUTPUT {"title":"样机交付方案"}',
  '乙厂满足。\nTK_OFFERS {"budget":1000,"days":5,"rows":[["甲厂",960,0,6],["乙厂",990,0,5],["丙厂",930,80,4]]}',
  '均不满足，丙厂需降价10元。','乙厂，990 元，5 天，通电验收。\nTK_OUTPUT {"title":"样机交付方案"}'],contexts=[]
const app=live?desk(f.root,{transport:async(...args)=>{
  const client=await connect(...args)
  return {...client,async request(method,data){
    if(method==='thread/inject_items')contexts.push(data.items[0].content[0].text)
    if(method==='turn/start')console.log('model',data.model)
    return client.request(method,data)
  }}
}}):f.app
f.control.wait=()=>{f.control.reply=responses.shift()}
const server=await serve(app,{studio:true})
try{
  await checkWindow(f.root,server.url,check,{out,baseline,live},300000)
  if(!baseline){
    if(!live)contexts.push(...f.calls.map(c=>c.context))
    const packets=contexts.map(s=>JSON.parse(s.slice(s.indexOf('{'))))
    assert.equal(packets.length,4)
    assert.equal(packets[2].experiment.days,4)
    assert.equal(packets[2].experiment.rows[2].margin,-10)
    assert.equal(packets[3].output.title,'样机交付方案')
    const versions=f.db.projectMemory.results(project,'样机交付方案')
    assert.equal(versions.length,2)
    assert.equal(versions[0].state,'accepted')
    assert.match(versions[0].answer,/乙厂/)
    assert.match(versions[0].answer,/990/)
    assert.match(versions[0].answer,/通电/)
    assert.equal(f.db.projectMemory.notes({project}).items.length,1)
    assert.doesNotMatch(contexts.join(''),/备选条件（未采用）/)
    console.log('Decision OK')
  }
}finally{
  const history=f.db.projectMemory.history({project}).items
  for(const t of history.reverse())console.log(t.prompt,t.answer,t.outputTitle,t.outputState)
  await server.close();await f.close()
}

async function check(wc,{out,baseline,live}){
  const win=BrowserWindow.fromWebContents(wc)
  win.setContentSize(1340,850)
  const read=s=>wc.executeJavaScript(s)
  const until=async (s,limit=12000)=>{
    const begin=Date.now()
    while(Date.now()-begin<limit){if(await read(s))return;await delay(90)}
    throw Error(s+' '+await read('document.body.innerText.slice(-650)'))
  }
  const click=async css=>{
    const q='document.querySelector('+JSON.stringify(css)+')'
    await until(q+'&&!'+q+'.disabled');await read(q+'.click()');await delay(80)
  }
  const send=async text=>{
    const n=await read('document.querySelectorAll("article .mine").length')
    if(text)await read('(()=>{const t=document.querySelector("main textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,'+JSON.stringify(text)+');t.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await click('.send')
    await until('!document.querySelector(".stop")&&document.querySelectorAll("article .mine").length>'+n,live?100000:6000)
    await delay(350)
  }
  await wc.loadURL(process.argv[2])
  await click('.switch')
  await until('!!document.querySelector(".entry")')
  await read('[...document.querySelectorAll(".entry")].find(e=>e.textContent.includes("样机交付")).click()')
  await until('document.querySelector("article h1")?.innerText==="样机交付"')
  await send('起草一份「样机交付方案」，供应商待定，按项目要求写清交付和验收，80 字以内。')
  await send('帮我比较一下「样机交付方案」的三家报价，试算一下预算和工期，先别改稿。都能交两台，以下是整单价和含验收的总天数。甲厂 960 元，6 天；乙厂 990 元，5 天；丙厂 930 元，4 天，另加运费 80 元。其余没有附加费。')
  console.log('panel',await read('document.querySelector("aside.toolbox")?.innerText.slice(0,220)'))
  if(baseline){
    await send('如果只能等四天呢？只说结论。')
    await send('交期还是按原要求，就选乙厂，请把选定方案落实到「样机交付方案」，给完整新版，100 字以内。')
    return
  }
  await until('document.querySelectorAll(".offers .offer").length===3')
  assert.equal(await read('document.querySelectorAll("article table").length')<=1,true)
  assert.equal(await read('document.querySelectorAll(".offer button").length'),1)
  win.setContentSize(1340,910);await delay(800)
  require('node:fs').writeFileSync(require('node:path').join(out,live?'decision-live.png':'decision.png'),(await wc.capturePage()).resize({width:1120}).toPNG())
  await read('(()=>{const e=document.querySelectorAll(".limits input")[1];e.value="4";e.dispatchEvent(new FocusEvent("focusout",{bubbles:true}))})()')
  await until('document.querySelector(".offers strong")?.innerText==="0 / 3"')
  await until('document.querySelector(".gaps")?.innerText.includes("乙厂 1 天 / 丙厂 10 元")')
  await click('.saveIdea')
  await until('document.querySelector(".saveIdea")?.innerText==="已记入项目想法"')
  await send('按我刚改的条件，谁最接近？还差多少？只说结论。')
  await click('.resetLimits')
  if(live)await send('就选乙厂。')
  else{
    await click('.offer button')
    await until('document.querySelector("main textarea").value.includes("乙厂")')
    await send()
  }
  await until('!!document.querySelector(".redline")')
  await click('.redline summary')
  await until('document.querySelector(".redline")?.innerText.includes("990")')
  await send('采用「样机交付方案」')
  await until('document.querySelector("article")?.innerText.includes("已采用")')
  await click('.toolbox header button')
  await click('.recentWork summary')
  await until('document.querySelector(".shelf")?.innerText.includes("采用 · 样机交付方案")&&document.querySelector(".shelf").innerText.includes("两台样机必须一起交付")')
  await click('.shelf>button')
  await until('document.querySelector(".toolscroll")?.innerText.includes("备选条件（未采用）")')
}
