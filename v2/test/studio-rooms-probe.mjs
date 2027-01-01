import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {checkWindow} from './desk-window.mjs'
import {trial} from './project-flow.mjs'
import {serve} from '../src/desk/http.mjs'

const out=resolve('.tmp')
mkdirSync(out,{recursive:true})
const f=trial({empty:true})
const exam='国家电网二批电工类考试',work='样机交付'
const a=f.db.projects.create({kind:'project',name:exam}).uid
const b=f.db.projects.create({kind:'project',name:work}).uid
const book=f.db.library.put({key:'sample',title:'电路练习手册',source:'模拟练习',format:'markdown',
  topics:[exam],body:'# 电路图\n记录 A17\n# 参考方向\n本机标记 B23\n\n先核对图中的参考方向，再检查两条支路的符号。\n# 核对记录\n记录 C31',share:false})
f.db.projects.attach({project:a,uid:book.uid,topic:exam,version:book.version??1,expectedRevision:0,excerpts:false})
const question='第二节这道题，我总在列式时弄混正负号。先让我自己试一遍。'
const ticket=f.db.projectMemory.snapshot({project:a,head:0,since:0,text:question})
assert.equal(f.db.projectMemory.commit(ticket,question,'好，先只看**参考方向**。\n\n你打算把哪个方向定为正？写下你的第一步，我再和你一起核对。').status,'saved')
let simultaneous=0,active=0
f.control.wait=async()=>{
  simultaneous=Math.max(simultaneous,++active)
  await new Promise(resolve=>setTimeout(resolve,3500))
  active--
}
const server=await serve(f.app,{studio:true})
try{
  await checkWindow(f.root,server.url,check,{out,exam,work},90000)
  assert.equal(f.calls.length,2)
  assert.equal(simultaneous,2)
  const [first,second]=f.calls
  assert.ok(first.options.some(o=>o.includes(a)))
  assert.ok(second.options.some(o=>o.includes(b)))
  assert.doesNotMatch(first.context,/样机交付|B23|工作草稿/)
  assert.doesNotMatch(second.context,/国家电网|B23|参考方向/)
  assert.equal(f.db.projects.open({uid:a}).resume.section,2)
  assert.equal(f.db.projectMemory.history({project:a}).draft.value,'中断前写到这里')
  assert.equal(f.db.projectMemory.history({project:b}).draft.value,'')
  console.log('Studio rooms OK: scoped inputs, concurrent replies, drafts, selection, book, refresh')
}finally{await server.close();await f.close()}

async function check(wc,{out,exam,work}){
  const win=BrowserWindow.fromWebContents(wc)
  win.setContentSize(1440,900)
  const read=s=>wc.executeJavaScript(s)
  const until=async s=>{
    for(let i=0;i<150;i++){if(await read(s))return;await delay(50)}
    throw Error(s+' '+await read('document.body.innerText.slice(0,360)'))
  }
  const click=async selector=>{
    const q='document.querySelector('+JSON.stringify(selector)+')'
    await until(q+' && !'+q+'.disabled')
    await read(q+'.click()')
    await delay(60)
  }
  const select=async name=>{
    const start=Date.now()
    await click('.switch')
    const q='[...document.querySelectorAll(".entry")].find(b=>b.textContent.includes('+JSON.stringify(name)+'))'
    await until('!!'+q)
    await read(q+'.click()')
    await until('document.querySelector("article h1")?.textContent==='+JSON.stringify(name))
    console.log('switch ms',Date.now()-start)
  }
  const type=async text=>{
    await read('(()=>{const t=document.querySelector("main textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,'+JSON.stringify(text)+');t.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await delay(60)
  }
  const reload=async()=>{await new Promise(resolve=>{wc.once('did-finish-load',resolve);wc.reload()})}
  const value='document.querySelector("main textarea")?.value'
  const pass='document.querySelector(".passage")?.textContent.includes("B23")'
  const hot=async code=>{await read('window.dispatchEvent(new KeyboardEvent("keydown",{altKey:true,code:"'+code+'"}))');await delay(100)}
  await wc.loadURL(process.argv[2])
  await until('!!document.querySelector(".landing")')
  assert.equal(await read('performance.getEntriesByType("resource").some(r=>/ProjectScene-|Tools-/.test(r.name))'),false)
  await select(exam)
  await click('[title^="项目资料"]')
  await click('.book')
  await until('document.querySelector(".passage")?.textContent.includes("A17")')
  await click('[title="下一段"]')
  await until(pass)
  await type('我先取流出为正，再检查另一条支路。')
  await read('document.querySelector("main textarea").setSelectionRange(3,7)')
  assert.deepEqual(await read('[document.querySelector("main textarea").selectionStart,document.querySelector("main textarea").selectionEnd]'),[3,7])
  await delay(100)
  await select(work)
  await type('工作草稿')
  await click('.preview')
  await until('document.querySelector(".toolbox")?.textContent.includes("工作草稿")')
  win.setContentSize(760,760)
  await delay(150)
  assert.ok(await read('document.querySelector(".toolbox").getBoundingClientRect().bottom<=document.querySelector("main textarea").getBoundingClientRect().top'))
  win.setContentSize(1440,900)
  await click('.spaces>div:first-child button')
  await until(pass)
  await until(value+'?.includes("流出为正")')
  assert.deepEqual(await read('[document.querySelector("main textarea").selectionStart,document.querySelector("main textarea").selectionEnd]'),[3,7])
  await hot('KeyG')
  await until('document.querySelector("article h1")?.textContent==="全局助手"')
  await type('全局草稿')
  await hot('KeyG')
  await until(pass)
  await reload()
  await until(pass)
  await until(value+'?.includes("流出为正")')
  await click('.spaces>div:nth-child(2) button')
  await until(value+'==="工作草稿"')
  await until('document.querySelector(".toolbox")?.textContent.includes("工作草稿")')
  await hot('Backquote')
  await until(pass)
  win.setContentSize(1360,840)
  await delay(350)
  require('node:fs').writeFileSync(require('node:path').join(out,'studio-rooms.png'),(await wc.capturePage()).resize({width:1360}).toPNG())
  await click('.send')
  await until('!!document.querySelector(".stop")')
  await hot('Backquote')
  await until(value+'==="工作草稿"')
  await click('.send')
  await until('!!document.querySelector(".stop")')
  await delay(300)
  await reload()
  await until('document.querySelector("article h1")?.textContent==="样机交付"')
  await until('document.querySelector(".reply")?.textContent.includes("工作草稿") && !document.querySelector(".stop")')
  assert.equal(await read('document.body.innerText.includes("流出为正")'),false)
  await hot('Backquote')
  await until(pass)
  await until('[...document.querySelectorAll(".reply")].some(el=>el.textContent.includes("流出为正"))')
  assert.equal(await read('document.body.innerText.includes("工作草稿")'),false)
  await type('中断前写到这里')
  await delay(700)
  await reload()
  await until(value+'==="中断前写到这里"')
  await until(pass)
  await click('[title="今日安排与活动"]')
  await click('.right > button:last-of-type')
  await until('!document.querySelector(".scene") && document.querySelector(".composer")?.textContent.includes("今天待办")')
  await hot('KeyG')
  await until(value+'==="中断前写到这里"')
  // A second renderer saves a different draft. The first cannot overwrite it silently.
  const other=new BrowserWindow({show:false,webPreferences:{partition:'isolated',backgroundThrottling:false}})
  wc=other.webContents
  await wc.loadURL(process.argv[2])
  await until('!!document.querySelector(".landing")')
  await select(exam)
  await until(value+'==="中断前写到这里"')
  await until(pass)
  await type('另一窗口保留的思路')
  await delay(850)
  wc=win.webContents
  await type('冲突时的本地输入')
  await until('!!document.querySelector(".draftStatus button")')
  assert.equal(await read(value),'冲突时的本地输入')
  await click('.draftStatus button')
  await until(value+'==="另一窗口保留的思路"')
  other.destroy()
  await type('中断前写到这里')
  await delay(800)
}
