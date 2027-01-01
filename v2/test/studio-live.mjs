import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {rm} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import sharp from 'sharp'
import {desk} from '../src/desk/service.mjs'
import {serve} from '../src/desk/http.mjs'
import {checkWindow} from './desk-window.mjs'

if(!process.argv.includes('--use-subscription'))throw Error('Subscription opt-in required')
const folder=mkdtempSync(join(tmpdir(),'tk-studio-live-'))
const out=resolve('.tmp')
mkdirSync(out,{recursive:true})
const stages=[]
const app=desk(folder,{onStage:s=>{
  if(/^(verified_|requested_|turn_started|account_ready|retrying|already_in_thread)/.test(s)){
    stages.push(s);console.log('stage',s)
  }
}})
const server=await serve(app,{studio:true})
try{
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="740" height="410" viewBox="0 0 740 410"><rect width="740" height="410" fill="white"/>'+
    '<g fill="none" stroke="#123256" stroke-width="5"><path d="M100 172V88H172 M292 88H594V173 M594 259V339H100V260 M368 88V155 M368 269V362 M336 362H400 M345 375H391 M356 388H380"/>'+
    '<rect x="172" y="66" width="120" height="44"/><rect x="346" y="155" width="44" height="114"/><circle cx="100" cy="216" r="44"/><circle cx="594" cy="216" r="44"/>'+
    '<path d="M86 199H114 M100 185V213 M86 237H114 M594 245V190 M577 208L594 190L611 208"/></g>'+
    '<g fill="#082645" font-family="Arial" font-size="32"><text x="6" y="162">18 V</text><text x="193" y="47">3 Ω</text><text x="404" y="226">6 Ω</text><text x="654" y="229">2 A</text><text x="355" y="59">A</text><text x="58" y="72">B</text><text x="34" y="388" font-size="21">Q-73</text></g><circle cx="368" cy="88" r="9" fill="#0077cc"/><circle cx="368" cy="339" r="8" fill="#123256"/></svg>'
  const image=(await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64')
  await checkWindow(folder,server.url,check,{out,image},460000)
  const count=stages.filter(s=>s==='turn_started').length
  const archive=await app.handle('recent',{})
  console.log('turns',count,'archived',archive.items?.length)
  assert.equal(count,3)
  assert.equal(archive.items?.length,3)
  const answers=await Promise.all(archive.items.reverse().map(row=>app.handle('read',{uid:row.uid})))
  assert.equal(answers[0].images.length,1)
  assert.equal(answers[2].images.length,0)
  for(const a of answers)console.log('archived answer',a.assistant.slice(0,320))
}finally{
  await server.close()
  await rm(folder,{recursive:true,force:true,maxRetries:5})
}

async function check(wc,{out,image}){
  const win=BrowserWindow.fromWebContents(wc)
  win.setContentSize(1210,850)
  const read=s=>wc.executeJavaScript(s)
  const until=async (s,timeout=12000)=>{
    const start=Date.now()
    while(Date.now()-start<timeout){
      if(await read(s))return
      await delay(90)
    }
    throw Error('Timed out: '+s)
  }
  const shot=async name=>{
    const w=name==='result'?1180:1160
    win.setContentSize(w,880)
    await delay(320)
    const img=await wc.capturePage(undefined,{stayHidden:true,stayAwake:true})
    require('node:fs').writeFileSync(require('node:path').join(out,'studio-live-'+name+'.png'),img.resize({width:w}).toPNG())
  }
  const ready=async()=>{
    await until('!!document.querySelector("textarea")')
    await read('window.dialogs=[];window.confirm=m=>{window.dialogs.push(m.slice(0,12));return m.startsWith("接着「")}; window.long=[];new PerformanceObserver(l=>window.long.push(...l.getEntries().map(e=>Math.round(e.duration)))).observe({type:"longtask"});true')
  }
  await wc.loadURL(process.argv[2])
  await ready()
  await read('(()=>{const d=new DataTransfer();const bytes=Uint8Array.from(atob("'+image+'"),c=>c.charCodeAt(0));d.items.add(new File([bytes],"circuit.png",{type:"image/png"}));document.querySelector("textarea").dispatchEvent(new ClipboardEvent("paste",{bubbles:true,clipboardData:d}))})()')
  await until('document.querySelector(".tray img")?.naturalWidth===740')
  const prompts=[
    '这是国家电网二批电工类考试的模拟练习。请看图，从读图开始用节点电压法详细讲解，约800字。标明题号、参考方向、方程、求解过程，用表格核对各支路电流，再用功率平衡验算。用 LaTeX 排公式。最后留一道只变动一个条件的口头自测。仅本次试学，不建计划，不调用工具。',
    '我还是不懂，刚才原图左边那条支路我写成 (18-UA)/3 就一定错了吗？沿用原图数据，简短回答，指出我到底哪里可能错。不调用工具。',
    '还是那张原图，只把右边的箭头反过来，其他不变。节点 A 是多少伏？写一行新方程，说明符号变化。不要调用工具。'
  ]
  for(const [index,prompt] of prompts.entries()){
    await read('(()=>{const t=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,'+JSON.stringify(prompt)+');t.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await until('document.querySelector(".send")?.disabled===false')
    const start=Date.now()
    await read('document.querySelector(".send").click()')
    let first,updates=0,last='',reloaded=false,scroll,scrollCheck
    for(;;){
      await delay(120)
      const state=await read('({live:document.querySelector(".live .reply")?.textContent,done:!!document.querySelector(".send")&&!sessionStorage.getItem("studio.turn"),notice:document.querySelector("[role=status]")?.innerText,top:document.querySelector("article")?.scrollTop,overflow:document.querySelector("article")?.scrollHeight-document.querySelector("article")?.clientHeight})')
      if(state.notice&&state.done)console.log('notice',state.notice.slice(0,100))
      if(state.done&&Date.now()-start>200)break
      if(Date.now()-start>145000)throw Error('turn timeout')
      if(!state.live||state.live==='正在等待回复…'||state.live===last)continue
      last=state.live;updates++
      if(!first){first=Date.now()-start;console.log('first',index+1,first)}
      if(index===0&&!reloaded&&last.length>75){
        reloaded=true
        await new Promise(resolve=>{wc.once('did-finish-load',resolve);wc.reload()})
        await ready()
        console.log('reattached',await read('!!sessionStorage.getItem("studio.turn")'))
      }else if(index===0&&state.overflow>200){
        if(!scroll){scroll=true;await read('const panel=document.querySelector("article");panel.scrollTop=0;panel.dispatchEvent(new Event("scroll"));true')}
        else scrollCheck=state.top
      }
    }
    await delay(700)
    const metrics=await read('({lengths:[...document.querySelectorAll(".reply")].map(e=>e.innerText.length),math:document.querySelectorAll("math").length,tables:document.querySelectorAll("table").length,images:document.querySelectorAll("article img").length,long:window.long.slice(-8),top:document.querySelector("article")?.scrollTop})')
    console.log('turn',index+1,JSON.stringify({ms:Date.now()-start-700,first,updates,reloaded,scrollCheck,...metrics}))
    console.log('dialogs',await read('window.dialogs'))
    if(metrics.lengths.length!==index+1)throw Error('no new response')
    const reply=await read('document.querySelectorAll(".reply")[document.querySelectorAll(".reply").length-1].textContent')
    console.log('sample',reply.replace(/\s+/g,'').slice(0,500))
    if(index===0){
      await read('document.querySelector(".original")?.click();document.querySelector("article").scrollTop=560;true')
      await shot('result')
    }
    if(index===2){
      await read('document.querySelector("article").scrollTop=100000;true')
      await shot('follow')
      await new Promise(resolve=>{wc.once('did-finish-load',resolve);wc.reload()})
      await until('document.querySelectorAll(".reply").length===3 && document.querySelector(".original")')
      await read('document.querySelector(".original").click()')
      await until('document.querySelector(".reference img")?.naturalWidth>0')
      console.log('chain restored')
    }
  }
}
