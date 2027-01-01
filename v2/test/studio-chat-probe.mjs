import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {checkWindow} from './desk-window.mjs'
import {trial} from './project-flow.mjs'
import {serve} from '../src/desk/http.mjs'

const root=resolve('.tmp')
mkdirSync(root,{recursive:true})
const f=trial({empty:true})
const server=await serve(f.app,{studio:true})
const turns=[]
f.control.stream=(send,args)=>{
  turns.push(args)
  send('item/started',{item:{id:'hidden',type:'agentMessage',phase:'commentary'}})
  send('item/agentMessage/delta',{itemId:'hidden',delta:'不要展示'})
  send('item/started',{item:{id:'output',type:'agentMessage',phase:'final_answer'}})
  send('item/agentMessage/delta',{itemId:'output',delta:'正在核对波形'})
  send('item/agentMessage/delta',{itemId:'output',delta:'\nTK_'})
  send('item/agentMessage/delta',{itemId:'output',delta:'OUTPUT {"title":"隐藏"}'})
}
f.control.reply=['## 采样记录 · A17','**两次读数** 的平均值记为 $\\bar{x}$。','$$\\bar{x}=\\frac{x_1+x_2}{2}=15$$',
  '| 采样点 | 读数 | 记录批次 |','| --- | --- | --- |','| A | 12 | A17 |','| B | 18 | A17 |','',
  '\x60\x60\x60js','const mean = (a, b) => (a + b) / 2','\x60\x60\x60','![外部图片](https://example.invalid/sample.png)'].join('\n')
f.control.wait=()=>new Promise(ok=>setTimeout(ok,3200))
try{
  await checkWindow(f.root,server.url,check,{root})
  assert.equal(turns.length,3)
  assert.equal(turns[0].input[1].type,'image')
  assert.equal((await f.call('restore',{})).draft.text,'停止后保留输入')
  console.log('Stream, resume, stop, attachments, MathML, Markdown and draft OK')
}finally{await server.close();await f.close()}

async function check(wc,{root}){
  const win=BrowserWindow.fromWebContents(wc)
  win.setContentSize(1200,850)
  const read=s=>wc.executeJavaScript(s)
  const until=async s=>{
    for(let i=0;i<150;i++){if(await read(s))return;await delay(45)}
    throw Error(s+' '+await read('document.body.innerText.slice(0,280)'))
  }
  const click=async selector=>{
    const q='document.querySelector('+JSON.stringify(selector)+')'
    await until(q+' && !'+q+'.disabled')
    await read(q+'.click()')
    await delay(70)
  }
  const type=async text=>{
    await read('(()=>{const t=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,'+JSON.stringify(text)+');t.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await delay(80)
  }
  const reload=async()=>{
    await new Promise(resolve=>{wc.once('did-finish-load',resolve);wc.reload()})
    await until('!!document.querySelector("textarea")')
  }
  await wc.loadURL(process.argv[2])
  await until('!!document.querySelector(".landing")')
  assert.equal(await read('performance.getEntriesByType("resource").some(r=>/format-|katex-/.test(r.name))'),false)
  await read('(()=>{const d=new DataTransfer();d.items.add(new File(["# 第一节\\n记录 A17\\n# 第二节\\n记录 B18"],"样本.md",{type:"text/markdown"}));document.querySelector("main").dispatchEvent(new DragEvent("drop",{bubbles:true,dataTransfer:d}))})()')
  await click('dialog button:nth-last-child(2)')
  await until('document.querySelector("dialog pre")?.innerText.includes("A17")')
  await click('[title="关闭预览"]')
  await type('检查 $x_1$ 和 \\(x^2\\)')
  await click('.preview')
  await until('document.querySelectorAll("dialog math").length===2')
  await click('[title="关闭预览"]')
  await type('看看这个图')
  await read('('+function pasteSample(){
    const c=document.createElement('canvas')
    c.width=320;c.height=100
    const g=c.getContext('2d')
    g.fillStyle='#13345c';g.fillRect(0,0,320,100)
    g.fillStyle='#cffaff';g.font='14px sans-serif';g.fillText('A17     /     A  12     B  18',14,22)
    g.strokeStyle='#55effa';g.lineWidth=2
    for(let i=12;i<310;i++)g.lineTo(i,62+Math.sin(i/20)*23)
    g.stroke()
    const d=new DataTransfer()
    const bytes=Uint8Array.from(atob(c.toDataURL().split(',')[1]),c=>c.charCodeAt(0))
    d.items.add(new File([bytes],'test.png',{type:'image/png'}))
    document.querySelector('textarea').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,clipboardData:d}))
  }.toString()+')()')
  await click('[title="查看大图"]')
  await until('document.querySelector(".zoom")?.naturalWidth===320')
  await click('[title="关闭预览"]')
  await delay(800)
  await reload()
  await until('document.querySelector("textarea").value==="看看这个图" && !!document.querySelector(".tray img")')
  await click('.send')
  const live='document.querySelector(".live")?.innerText.includes("正在核对波形")'
  await until(live)
  await reload()
  await until(live)
  assert.equal(await read('/不要展示|TK_OUTPUT|隐藏/.test(document.body.innerText)'),false)
  await until('document.querySelectorAll(".rich math").length===2')
  assert.equal(await read('document.querySelectorAll(".rich table,.rich pre,.rich strong").length'),3)
  assert.equal(await read('document.querySelectorAll(".rich img,.rich script,.tray img").length'),0)
  assert.equal(await read('!!document.querySelector("article img")'),true)
  await reload()
  await until('document.querySelectorAll(".rich math").length===2 && !!document.querySelector("article img")')
  assert.equal(await read('performance.getEntriesByType("resource").some(r=>r.name.includes("example.invalid"))'),false)
  win.setContentSize(1120,1090)
  await delay(420)
  const image=await wc.capturePage(undefined,{stayHidden:true,stayAwake:true})
  require('node:fs').writeFileSync(require('node:path').join(root,'studio-chat.png'),image.resize({width:1120}).toPNG())
  await type('继续核对采样数值')
  await click('.send')
  await until(live)
  await reload()
  await until('document.querySelectorAll(".reply").length===2 && !document.querySelector(".stop")')
  await reload()
  await until('document.querySelectorAll(".reply").length===2 && !!document.querySelector(".original")')
  await click('.original')
  await until('document.querySelector(".reference img")?.naturalWidth>0')
  await click('.reference button')
  await until('document.querySelector(".zoom")?.naturalWidth===320')
  await click('[title="关闭预览"]')
  await type('停止后保留输入')
  await click('.send')
  await until(live)
  await click('.stop')
  await until('!document.querySelector(".stop") && document.querySelector("textarea").value==="停止后保留输入"')
}
