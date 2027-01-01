import assert from 'node:assert/strict'
import sharp from 'sharp'
import {trial} from './project-flow.mjs'
import {connect} from '../src/rpc.mjs'
import {desk} from '../src/desk/service.mjs'
import {serve} from '../src/desk/http.mjs'
import {checkWindow} from './desk-window.mjs'
import {resolve} from 'node:path'
import {mkdirSync} from 'node:fs'

const sample=process.argv[2]==='--sample'
if(!sample&&process.argv[2]!=='--use-subscription')throw Error('Explicit --use-subscription required')
if(sample){
  const {circuit,valid}=await import('../frontend/src/activities.ts')
  const formula='\\[\\frac{U_A-12}{4}+\\frac{U_A}{8}=-1.5\\]'
  const parsed=circuit({answer:formula})
  assert.deepEqual(parsed,{source:12,left:4,ground:8,injection:-1.5})
  for(const answer of [formula.repeat(2),formula.replace('{4}','{0}'),formula.replace('1.5','1.5+3'),formula.replace('U_A','U_B')]){
    assert.equal(circuit({answer}),undefined)
  }
  const state={kind:'balance',v:1,turn:'fixture',step:-10,index:0}
  for(const override of [{v:2},{kind:'constructor'},{kind:'script'},{step:21},{index:-1}]){
    assert.equal(valid({...state,...override},{circuit:parsed}),false)
  }
}
const f=trial({empty:true}),out=resolve('.tmp')
mkdirSync(out,{recursive:true})
const exam='国家电网二批电工类考试',work='样机交付'
const ids=[exam,work].map(name=>f.db.projects.create({kind:'project',name}).uid)
const calls=[]
if(sample){
  f.control.wait=()=>new Promise(resolve=>setTimeout(resolve,750))
  f.control.stream=(_,args)=>{
    const workTurn=args.input[0].text.includes('WX527')
    calls.push([workTurn?1:0,args.input.length-1])
    f.control.reply=workTurn?'工单 WX527 核验仍未完成。':args.input.length===2?
      'Q-73。A、B 之间为 3 Ω，A 对地为 6 Ω。左侧 18 V 电压源上正下负，右侧 2 A 电流源向上，向 A 注入电流。\n\n取底部为参考地，按基尔霍夫电流定律列式：\n\\[\\frac{V_A-18}{3}+\\frac{V_A}{6}=2\\quad\\Rightarrow V_A=16\\,\\mathrm{V}\\]\n\n验算：B 流入 A 的电流加上电流源的 2 A，等于 A 经 6 Ω 流向地的电流。':
      '\\[\\frac{U_A-18}{3}+\\frac{U_A}{6}=-2\\Rightarrow U_A=8\\,\\mathrm{V}\\]'
  }
}
const app=sample?f.app:desk(f.root,{transport:async(...args)=>{
  const client=await connect(...args)
  const project=ids.findIndex(id=>args[2].options.some(s=>s.includes(id)))
  return {...client,async request(method,data){
    if(method==='thread/inject_items'){
      const text=data.items[0].content[0].text
      assert.doesNotMatch(text,project===0?/样机交付|LOCAL_ONLY|WX527/:/电工类|LOCAL_ONLY|Q-73/)
    }
    if(method==='turn/start'){
      const images=data.input.filter(x=>x.type==='image').length
      calls.push([project,images])
      console.log('turn',calls.length,project,data.model,images)
    }
    const r=await client.request(method,data)
    if(method==='thread/start')console.log('verified',r.model)
    return r
  }}
}})
const server=await serve(app,{studio:true})
try{
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="740" height="410" viewBox="0 0 740 410"><rect width="740" height="410" fill="white"/>'+
    '<g fill="none" stroke="#123256" stroke-width="5"><path d="M100 172V88H172 M292 88H594V173 M594 259V339H100V260 M368 88V155 M368 269V362 M336 362H400 M345 375H391 M356 388H380"/>'+
    '<rect x="172" y="66" width="120" height="44"/><rect x="346" y="155" width="44" height="114"/><circle cx="100" cy="216" r="44"/><circle cx="594" cy="216" r="44"/>'+
    '<path d="M86 199H114 M100 185V213 M86 237H114 M594 245V190 M577 208L594 190L611 208"/></g>'+
    '<g fill="#082645" font-family="Arial" font-size="32"><text x="6" y="162">18 V</text><text x="193" y="47">3 Ω</text><text x="404" y="226">6 Ω</text><text x="654" y="229">2 A</text><text x="355" y="59">A</text><text x="58" y="72">B</text><text x="34" y="388" font-size="21">Q-73</text></g><circle cx="368" cy="88" r="9" fill="#0077cc"/><circle cx="368" cy="339" r="8" fill="#123256"/></svg>'
  const image=(await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64')
  await checkWindow(f.root,server.url,check,{exam,work,url:'data:image/png;base64,'+image,out,sample},445000)
  assert.deepEqual(calls,[[0,1],[1,0],[0,0]])
  const [a,b]=ids.map(project=>f.db.projectMemory.history({project}).items)
  console.log('archive',a.length,b.length)
  assert.equal(a.length,2);assert.equal(b.length,1)
  assert.match(a[1].answer,/Q[-－ ]?73/i)
  assert.match(a[1].answer,/16/)
  assert.match(a[0].answer,/8/)
  assert.match(b[0].answer,/WX527/)
  console.log(sample?'F3 activity replay OK':'F3 live OK')
}finally{await server.close();await f.close()}

async function check(wc,{exam,work,url,out,sample}){
  const win=BrowserWindow.fromWebContents(wc)
  win.setContentSize(1360,820)
  const read=s=>wc.executeJavaScript(s)
  const until=async s=>{
    for(let i=0;i<160;i++){if(await read(s))return;await delay(55)}
    throw Error(s+' '+await read('document.body.innerText.slice(-420)'))
  }
  const click=async selector=>{
    const q='document.querySelector('+JSON.stringify(selector)+')'
    await until(q+' && !'+q+'.disabled')
    await read(q+'.click()')
    await delay(80)
  }
  const type=async text=>{
    await read('(()=>{const t=document.querySelector("main textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,'+JSON.stringify(text)+');t.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await delay(80)
  }
  const project=name=>until('document.querySelector("article h1")?.textContent==='+JSON.stringify(name))
  const drop=async img=>read('(()=>{const dt=new DataTransfer();dt.items.add('+(img?
    'new File([Uint8Array.from(atob("'+url.split(',')[1]+'"),c=>c.charCodeAt(0))],"题图.png",{type:"image/png"})':
    'new File(["# 第一节\\nLOCAL_ONLY"],"私有讲义.md",{type:"text/markdown"})')+');document.querySelector(".scene main").dispatchEvent(new DragEvent("drop",{bubbles:true,dataTransfer:dt}))})()')
  const reload=()=>new Promise(resolve=>{wc.once('did-finish-load',resolve);wc.reload()})
  await wc.loadURL(process.argv[2])
  await until('!!document.querySelector(".landing")')
  await click('.switch')
  await until('!!document.querySelector(".entry")')
  await read('[...document.querySelectorAll(".entry")].find(e=>e.textContent.includes("电工类")).click()')
  await project(exam)
  assert.ok(!await read('performance.getEntriesByType("resource").some(r=>/Balance-|Figure-/.test(r.name))'))
  await drop(false)
  await click('dialog .sheet button:last-child')
  await until('document.querySelector(".passage")?.textContent.includes("LOCAL_ONLY")')
  await click('[title="收起工具"]')
  await drop(true)

  await until('document.querySelector(".compare img")?.naturalWidth===740')
  async function send(text){
    await type(text);await click('.send')
    await until('!!document.querySelector(".stop,.draftStatus")')
  }
  async function answer(n){
    const start=Date.now()
    while(Date.now()-start<136000){
      const state=await read('({busy:!!document.querySelector(".stop"),notice:document.querySelector(".draftStatus")?.innerText,replies:[...document.querySelectorAll("article .reply")].map(x=>x.innerText)})')
      if(!state.busy&&state.notice)throw Error(state.notice)
      if(!state.busy&&state.replies.length===n){
        console.log('answer',state.replies.at(-1).replace(/\s+/g,' ').slice(0,550));return
      }
      await delay(200)
    }
    throw Error('reply timeout')
  }
  await send('国家电网二批电工类模拟题，请识别图中题号和各元件参数，讲解节点电压法，求 A 点电压。列出方程和验算，限 300 字。只看附图，不调用外部工具。')
  await click('.switch')
  await until('!!document.querySelector(".entry")')
  await read('[...document.querySelectorAll(".entry")].find(e=>e.textContent.includes("样机")).click()')
  await project(work)
  await type('工单 WX527，核验仍未完成。请保留编号，写一句交接说明。')
  await delay(750)
  await reload()
  await project(work)
  await until('document.querySelector("main textarea")?.value.includes("WX527")')
  assert.ok(!await read('!!document.querySelector(".gallery,.compare")'))
  await click('.spaces>div:first-child button')
  await project(exam);await answer(1)
  const volts='document.querySelector(".balance output")?.textContent'
  await until('!!document.querySelector(".balance,.lens")')
  if(sample||await read('!!document.querySelector(".balance")')){
    await until(volts+'==="16 V"')
    await until('!!document.querySelector(".balance math")')
    const count=await read('performance.getEntriesByType("resource").filter(r=>r.initiatorType==="fetch").length')
    await click('.balance .ruler button')
    await until(volts+'==="8 V"')
    await delay(350)
    assert.equal(await read('performance.getEntriesByType("resource").filter(r=>r.initiatorType==="fetch").length'),count)
    assert.ok(await read('document.querySelector(".balance .meter path[transform]")?.getAttribute("transform").includes("180")'))
    await until('!!document.querySelector(".balance math")')
    win.setContentSize(1360,910)
    await delay(600)
    const shot=await wc.capturePage()
    require('node:fs').writeFileSync(require('node:path').join(out,sample?'studio-lab.png':'studio-real-lab.png'),shot.resize({width:1360}).toPNG())
    await reload();await project(exam);await until(volts+'==="8 V"')
    await click('.useResult')
    await until('document.querySelector("main textarea").value.includes("U_A=8")')
    await type('')
    console.log('Lab restored at 8 V, draft only')
  }
  await click('article .experiment:last-child')
  await until('document.querySelector(".lens img")?.naturalWidth===740')
  await click('[aria-label="放大"]')
  await type('先处理一下样机交付的问题');await click('.send');await project(work)
  await click('.send');await answer(1)
  await click('.spaces>div:first-child button');await project(exam)
  await until('!!document.querySelector(".lens img.zoom1")')
  await type('接着读教材');await click('.send')
  await until('document.querySelector(".passage")?.textContent.includes("LOCAL_ONLY")')
  await click('[title="收起工具"]')
  await type('沿用原图，把右边的箭头反过来，$U_A$ 现在是多少？只写新方程和结果。')
  if(!await read('!!document.querySelector(".previewPane")'))await click('.preview')
  await until('!!document.querySelector(".previewPane math")')
  await click('.send');await answer(2)
  win.setContentSize(1320,920)
  await delay(450)
  require('node:fs').writeFileSync(require('node:path').join(out,sample?'studio-f3-sample.png':'studio-f3-live.png'),(await wc.capturePage(undefined,{stayHidden:true,stayAwake:true})).resize({width:1150}).toPNG())
}
