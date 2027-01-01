import {mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {checkWindow} from './desk-window.mjs'
import {trial} from './project-flow.mjs'
import {serve} from '../src/desk/http.mjs'
import {operation} from '../src/modules/approval.mjs'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'

const root=resolve('.tmp')
mkdirSync(root,{recursive:true})
const f=trial({empty:true})
const server=await serve(f.app,{studio:true})
try{
  await checkWindow(f.root,server.url,check,{root,empty:true})
  const topic='国家电网二批电工类考试'
  f.db.projects.create({kind:'project',name:topic})
  f.db.projects.create({kind:'project',name:'样机交付'})
  const now=new Date()
  const day=new Date(+now-now.getTimezoneOffset()*60000).toISOString().slice(0,10)
  f.db.daily.create({category:'task',title:'去图书馆取书',due:day+'T10:30:00+08:00'})
  const nextExercise='请列出节点 A 的电流方程，并说明理由。'
  f.db.save(operation({topic,expectedVersion:0,basis:'self_report',assistance:'unknown',attempt:'想先学节点电压法',
    course:{scope:'模拟练习',nodes:[{name:'节点电压法'}],sources:[]},nextExercise}))
  f.db.save(operation({topic,expectedVersion:1,basis:'observed',assistance:'none',attempt:'未完思路',inProgress:true,nextExercise}))
  await checkWindow(f.root,server.url,check,{root})
  console.log('Studio OK',f.calls.length,'simulated model turns')
  const demo=spawn(process.execPath,['src/desk/start.mjs','--studio','--demo','--managed','--no-open'],
    {windowsHide:true,stdio:['pipe','pipe','inherit'],timeout:45000})
  const exited=once(demo,'exit')
  for await(const line of createInterface({input:demo.stdout})){
    if(!line.startsWith('http://127.0.0.1:'))continue
    await checkWindow(f.root,line,check,{root,demo:true})
    break
  }
  if((await exited)[0]!==0)throw Error('Demo did not exit cleanly')
  console.log('Isolated demo released after closing')
}finally{await server.close();await f.close()}

async function check(wc,{root,empty,demo}){
  const win=BrowserWindow.fromWebContents(wc)
  const read=s=>wc.executeJavaScript(s)
  const until=async s=>{
    for(let i=0;i<90;i++){if(await read(s))return;await delay(50)}
    throw Error(s+' '+await read('document.body.innerText.slice(0,350)'))
  }
  const shot=async(name,w,h)=>{
    // A hidden Windows renderer can retain the last frame after a same-size switch.
    win.setContentSize(w-1,h)
    await delay(100)
    win.setContentSize(w,h)
    await delay(400)
    const image=await wc.capturePage(undefined,{stayHidden:true,stayAwake:true})
    require('node:fs').writeFileSync(require('node:path').join(root,'studio-'+name+'.png'),image.resize({width:w}).toPNG())
    assert.ok(await read('document.body.scrollWidth<=innerWidth'))
  }
  const click=async s=>{
    const q='document.querySelector('+JSON.stringify(s)+')'
    await until(q+' && !'+q+'.disabled')
    await read(q+'.click()')
    await delay(65)
  }
  const type=async(text,tag='textarea')=>{
    await read('(()=>{const t=document.querySelector("'+tag+'");Object.getOwnPropertyDescriptor(Object.getPrototypeOf(t),"value").set.call(t,'+JSON.stringify(text)+');t.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await delay(60)
  }
  const value='document.querySelector("textarea").value'
  await wc.loadURL(process.argv[2])
  await until('document.querySelector(".landing")!==null')
  await read('document.fonts.ready.then(()=>true)')
  if(demo){
    await until('document.querySelector(".demo") && document.querySelector("h1")?.innerText==="节点电压法"')
    await shot('demo',1280,800)
    await type('今天有什么安排')
    await click('.send')
    await until('document.querySelector(".right")?.innerText.includes("打印报名回执")')
    await click('.mask')
    await click('.primary')
    await until(value+'.includes("流出为正")')
    await shot('practice',1120,760)
    await click('.switch')
    await until('!!document.querySelector(".entry")')
    await read('[...document.querySelectorAll(".entry")].find(e=>e.textContent.includes("电工类")).click()')
    await until('!!document.querySelector(".passage")')
    await click('.experiment')
    await until('document.querySelector(".balance output")?.textContent==="16 V"')
    await click('.balance .ruler button')
    await until('document.querySelector(".balance output")?.textContent==="8 V"')
    await click('[title="收起工具"]')
    await until('!!document.querySelector(".passage")')
    return
  }
  if(empty){
    await shot('empty',1100,730)
    assert.equal(await read('document.querySelector("h1").innerText'),'今天想做点什么？')
    await type('空白对话')
    await click('.send')
    await until('document.body.innerText.includes("模拟回答")')
    await click('.brand')
    await click('.switch')
    await click('.projects > button:last-child')
    await type('摄影练习','input')
    await click('.row button:last-child')
    await until('document.querySelector("article h1")?.innerText==="摄影练习"')
    return
  }
  await shot('home',1440,900)
  await shot('narrow',390,740)
  await shot('compact',1024,640)
  await shot('desk',1280,800)
  const count='performance.getEntriesByType("resource").length'
  const before=await read(count)
  await delay(1100)
  assert.equal(await read(count),before)
  assert.equal(await read('document.getAnimations().length'),0)
  await click('.primary')
  await until(value+'==="未完思路"')
  await type('接着写')
  await click('footer button:first-child')
  await click('.quick button')
  assert.equal(await read(value),'')
  await type('记个灵感')
  await click('.send')
  await until(value+'==="接着写"')
  await click('footer button:nth-last-child(2)')
  await until('!!document.querySelector(".landing")')
  await click('.primary')
  await until(value+'==="接着写"')
  await click('.switch')
  await click('.pin')
  await click('.entry')
  await until('!!document.querySelector(".scene textarea")')
  await type('项目草稿')
  await click('.entry:nth-of-type(3)')
  await until(value+'===""')
  await type('另一个项目')
  await click('.send')
  await until('document.body.innerText.includes("模拟回答")')
  await click('.entry')
  await until(value+'==="项目草稿"')
  await shot('projects',1200,770)
  await click('[title^="沉浸"]')
  assert.equal(await read('!!document.querySelector("nav")'),false)
  await click('.exit')
  await click('.brand')
  await click('.next')
  await click('.right button[title="标为完成"]')
  await until('document.body.innerText.includes("今天没有安排")')
  await click('.right > button:last-of-type')
  await type('整理记录')
  await click('.send')
  await until('document.querySelector(".next")?.innerText.includes("整理记录")')
}
