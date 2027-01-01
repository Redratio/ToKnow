import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {trial} from './project-flow.mjs'
import {serve} from '../src/desk/http.mjs'
import {checkWindow} from './desk-window.mjs'

const f=trial({empty:true}),out=resolve('.tmp')
mkdirSync(out,{recursive:true})
f.db.projects.create({kind:'project',name:'样机交付'})
f.db.projects.create({kind:'project',name:'现场布置'})
f.control.wait=()=>{
  f.control.reply='样机采购方案\n'+(f.calls.length===1?'原预算 1200 元。':'试算 980 元，待核对。')+'\n交付前复核。\nTK_OUTPUT {"title":"样机采购方案"}'
}
const server=await serve(f.app,{studio:true})
try{
  await checkWindow(f.root,server.url,check,{out})
  assert.equal(f.calls.length,2)
  assert.match(f.calls[1].context,/原预算 1200/)
  assert.doesNotMatch(JSON.stringify(f.calls),/独家机箱|候选报价.csv|内部条款/)
  console.log('Work comparison, local scenarios and revision OK')
}finally{await server.close();await f.close()}

async function check(wc,{out}){
  const win=BrowserWindow.fromWebContents(wc)
  win.setContentSize(1340,850)
  const read=s=>wc.executeJavaScript(s)
  const until=async s=>{
    for(let i=0;i<150;i++){if(await read(s))return;await delay(60)}
    throw Error(s+' '+await read('document.body.innerText.slice(-550)'))
  }
  const click=async css=>{
    const q='document.querySelector('+JSON.stringify(css)+')'
    await until(q+'&&!'+q+'.disabled');await read(q+'.click()');await delay(80)
  }
  const drop=async files=>{
    await read('(()=>{const dt=new DataTransfer();for(const [name,text] of '+JSON.stringify(files)+')dt.items.add(new File([text],name));document.querySelector(".scene").dispatchEvent(new DragEvent("drop",{dataTransfer:dt,bubbles:true,cancelable:true}))})()')
    await delay(100)
  }
  await wc.loadURL(process.argv[2])
  await click('.switch')
  await until('!!document.querySelector(".entry")')
  await read('[...document.querySelectorAll(".entry")].find(e=>e.textContent.includes("样机交付")).click()')
  await until('document.querySelector("article h1")?.innerText==="样机交付"')
  await read('(()=>{const t=document.querySelector("main textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,"请写一版样机采购方案，预算 1200 元。");t.dispatchEvent(new Event("input",{bubbles:true}))})()')
  await click('.send')
  await until('!!document.querySelector(".revise")')
  assert.ok(!await read('performance.getEntriesByType("resource").some(r=>/\\/work-/.test(r.name))'))
  const head='名称,数量,单价\n'
  await drop([['初始报价.csv',head+'独家机箱,2,400\n线缆,10,30\n运费,1,100'],['候选报价.csv',head+'线缆,10,25\n独家机箱,2,350\n安装,1,80']])
  await until('document.querySelector(".ledger strong")?.innerText==="1030.00"')
  assert.equal(await read('document.querySelector(".workbench tr td")?.innerText.includes("10 × 30.00")'),true)
  await read('(()=>{const e=document.querySelector(".workbench input");e.value="8";e.dispatchEvent(new FocusEvent("focusout",{bubbles:true}))})()')
  await until('document.querySelector(".ledger strong")?.innerText==="980.00"')
  assert.ok(await read('document.querySelector(".ledger").innerText.includes("3 项并列")'))
  assert.equal(await read('getComputedStyle(document.querySelector(".ledger strong")).color'),'rgb(16, 51, 100)')
  win.setContentSize(1340,890);await delay(850)
  require('node:fs').writeFileSync(require('node:path').join(out,'work.png'),(await wc.capturePage()).resize({width:1050}).toPNG())
  await click('.workbench .take')
  await until('document.querySelector("main textarea").value.includes("试算 980.00")')
  await click('.send')
  await until('!!document.querySelector("article").innerText.includes("待核对")')
  await click('.redline summary')
  await until('document.querySelector(".redline ins")?.innerText.includes("980")')
  await until('document.querySelector(".redline del")?.innerText.includes("1200")')
  await drop([['条款甲.txt','内部条款\n交付周期 7 天'],['条款乙.md','内部条款\n交付周期 5 天']])
  await until('document.querySelector(".workbench ins")?.innerText.includes("5 天")')
  await click('.workbench .workActions button')
  await until('document.querySelector(".workbench ins")?.innerText.includes("7 天")')
  await drop([['异常.csv',head+'线缆,1,1\n线缆,1,2']])
  await until('document.body.innerText.includes("重复")')
  await drop([['工单.csv','名称,数量\n甲,4\n乙,8']])
  await until('document.querySelector(".ledger strong")?.innerText==="12"')
  await click('.clearWork')
}
