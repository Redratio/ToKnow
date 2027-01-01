import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {resolve} from 'node:path'
import {trial} from './project-flow.mjs'
import {desk} from '../src/desk/service.mjs'
import {serve} from '../src/desk/http.mjs'
import {connect} from '../src/rpc.mjs'
import {checkWindow} from './desk-window.mjs'

const live=process.argv.includes('--use-subscription')
const teaching=process.argv.includes('--teaching')
const scenes=process.argv.includes('--scenes')
const f=trial({empty:true}),out=resolve('.tmp')
mkdirSync(out,{recursive:true})
const name='国家电网二批电工类考试'
const project=f.db.projects.create({kind:'project',name}).uid
f.db.projects.create({kind:'project',name:'样机交付'})
const example='例1 RLC 串联电路，U=220 V，f=50 Hz，R=30 Ω，L=100 mH，C=50 μF。'
const node='例2 节点 A 的电流方向\n\\[\\frac{U_A-18}{3}+\\frac{U_A}{6}=2\\]'
const table='例3 实验记录\n| 电流 | 电压 |\n| --- | --- |\n| 1 | 2 |\n| 2 | 4 |\n| 3 | 11 |\n| 4 | 8 |'
for(const share of [false,true]){
  const {uid}=f.db.library.put({key:'sample'+share,title:share?'电路分析 · 模拟讲义':'本机练习',source:'模拟',format:'markdown',topics:[name],share,
    body:['# 正弦稳态与节点分析',example,node,table].join('\n\n')})
  assert.equal(f.db.projects.attach({project,uid,topic:name,version:1,expectedRevision:0,excerpts:share}).status,'saved')
}
const contexts=[]
f.control.wait=()=>{f.control.reply=f.calls.length===1?'电流超前电压 47.07°，升高频率试试。\nTK_VIEW phasor+wave+tune+derive':'此时同相，感抗和容抗抵消。'}
if(teaching&&!live)f.control.wait=()=>{
  const evidence=(result,support)=>'\nTK_EVIDENCE '+JSON.stringify({node:'同相与有效值',probe:'explain',assistance:'hint',support,result})
  f.control.reply=[
    '同周期里电流更早达到正峰值。',
    '只调频率，比较同周期正峰。\nTK_VIEW wave+tune',
    '同相只说明时间关系。看一下两个有效值。'+evidence('partial','所以电流和电压的有效值相等'),
    '对，高度已经归一化。'+evidence('correct','曲线各自除了自己的峰值'),
    '电源电压不变时成立。'
  ][f.calls.length-1]
}
const app=live?desk(f.root,{transport:async(...args)=>{
  const client=await connect(...args)
  return {...client,async request(method,data){
    if(method==='thread/inject_items')contexts.push(data.items[0].content[0].text)
    if(method==='turn/start')console.log('model',data.model)
    return client.request(method,data)
  }}
}}):f.app
if(scenes){
  const reply=f.control.wait
  f.control.wait=async()=>{
    reply()
    if(f.calls.length===2)await new Promise(resolve=>setTimeout(resolve,4500))
  }
}
const server=await serve(app,{studio:true})
try{
  await checkWindow(f.root,server.url,check,{out,live,teaching,scenes},teaching?460000:172000)
  if(!live)contexts.push(...f.calls.map(c=>c.context))
  if(scenes){
    assert.equal(contexts.length,2)
    assert.doesNotMatch(contexts[1],/例1|试验分支|主稿|selection|experiment/)
    assert.equal(f.db.projectMemory.history({project}).draft.value,'主稿 · 还没写完')
    console.log('Scenes OK')
  }else{
  const packets=contexts.map(s=>JSON.parse(s.slice(s.indexOf('{'))).experiment)
  assert.equal(packets[0].original.Hz,50)
  const tuned=packets[teaching?2:1]
  assert.equal(tuned.now.phaseDeg,0)
  assert.equal(tuned.previous.phaseDeg>47,true)
  for(const context of contexts.slice(0,2)){
    assert.equal(JSON.parse(context.slice(context.indexOf('{'))).selection.text,example)
    assert.doesNotMatch(context,/例2|例3/)
  }
  if(teaching){
    assert.equal(packets.length,5)
    assert.equal(tuned.shortcut,'resonance')
    assert.equal(packets[3].shortcut,'resonance')
    assert.equal(packets[4].shortcut,undefined)
    assert.equal(packets[4].values.R,60)
    assert.equal(packets[4].before.R,30)
    if(!live){
      const states=contexts.map(c=>JSON.parse(c.slice(c.indexOf('{'))).practice)
      assert.deepEqual(states.slice(0,3),[undefined,undefined,undefined])
      assert.equal(states[4].lastHelp,'hint')
    }
    for(const c of contexts){
      const {practice,experiment}=JSON.parse(c.slice(c.indexOf('{')))
      console.log('teaching',experiment?.parts,experiment?.angle,practice?.node,practice?.state,practice?.lastHelp)
    }
  }else if(!live){
    assert.equal(packets.length,4)
    for(const c of contexts.slice(2))assert.doesNotMatch(c,/"selection"|"experiment"|"reading"/)
  }
  for(const row of f.db.projectMemory.history({project}).items)console.log(row.answer.slice(0,200))
  console.log('reading OK')
  }
}finally{await server.close();await f.close()}

async function check(wc,{out,live,teaching,scenes}){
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
  await click('.original')
  await until('document.querySelectorAll(".book").length===2')
  await read('[...document.querySelectorAll(".book")].find(b=>b.innerText.includes("模拟讲义")).click()')
  await until('document.querySelectorAll(".openLab").length===3')
  await until('!!document.querySelector(".passage math")&&!!document.querySelector(".passage table")')
  const shot=async name=>{
    win.setContentSize(1360,name==='source'?952:956);await delay(750)
    require('node:fs').writeFileSync(require('node:path').join(out,'reader-'+name+(live?'-live':'')+'.png'),(await wc.capturePage()).resize({width:1360}).toPNG())
  }
  await shot('source')
  assert.ok(!await read('performance.getEntriesByType("resource").some(r=>/\\/(Alternating|Sheet|Balance)-/.test(r.name))'))
  await read('(()=>{const p=document.querySelector(".readingBlock p[data-start]"),n=p.firstChild;getSelection().setBaseAndExtent(n,0,n,n.length);p.dispatchEvent(new MouseEvent("mouseup",{bubbles:true}))})()')
  await until('!!document.querySelector(".pickedLab")&&!!document.querySelector(".linkControls")')
  if(scenes){
    const write=text=>read('(()=>{const t=document.querySelector("main textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,'+JSON.stringify(text)+');t.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await write('主稿 · 还没写完')
    await click('.branch')
    await until('!!document.querySelector(".contentFirst .pickedLab")&&document.querySelector("main textarea").value===""')
    await send('试验分支 · 看看波形')
    await until('!!document.querySelector(".acLab .resonate")')
    await click('.resonate')
    await until('document.querySelector(".acHead")?.innerText.includes("同相")')
    await write('这里的峰值为什么重合？')
    await shot('scenes')
    assert.ok(await read('document.querySelector(".toolbox").clientWidth>document.querySelector(".scene main").clientWidth*1.5'))
    await click('.newScene')
    await until('document.querySelectorAll(".sceneTabs>div").length===3&&!document.querySelector(".toolbox")')
    await send('另一个问题')
    await until('!!document.querySelector(".stop")')
    await click('.sceneTabs button:first-child')
    await until('!!document.querySelector(".pickedLab")&&document.querySelector("main textarea").value==="主稿 · 还没写完"')
    await read('[...document.querySelectorAll(".sceneTabs button")].find(b=>b.innerText.includes("教材实验")).click()')
    await until('document.querySelector(".acHead")?.innerText.includes("同相")&&document.querySelector("main textarea").value.includes("峰值")')
    await reload()
    await until('document.querySelector(".acHead")?.innerText.includes("同相")&&document.querySelector("main textarea").value.includes("峰值")')
    await until('!document.querySelector(".sceneTabs").innerText.includes("…")')
    assert.ok(!await read('document.querySelector("article").innerText.includes("另一个问题")'))
    await click('.expandWork')
    await until('!document.querySelector(".contentFirst")')
    win.setContentSize(760,740);await delay(300)
    await click('button[title="收起工具"]')
    await until('document.querySelector("main textarea").value.includes("峰值")&&!document.querySelector(".toolbox")')
    await click('.sceneTabs [aria-current=true] .hideScene')
    await until('document.querySelector("main textarea").value.includes("主稿")')
    await click('button[title="返回资料"]')
    await click('.sceneHistory summary')
    await until('document.querySelector(".sceneHistory").innerText.includes("试验分支")')
    await read('[...document.querySelectorAll(".sceneHistory button")].find(b=>b.innerText.includes("试验分支")).click()')
    await until('document.querySelector("main textarea").value.includes("峰值")')
    return
  }
  if(teaching){
    let n=0
    const ask=async text=>{
      await send(text)
      await until('document.querySelectorAll("article .reply").length==='+ (++n)+'&&!document.querySelector(".stop")',live?88000:12000)
      await delay(400)
      console.log(n,await read('[...document.querySelectorAll(".sheetParts [aria-pressed=true]")].map(e=>e.textContent).join("/")||"阅读"'),
        await read('[...document.querySelectorAll("article .reply")].at(-1).innerText.slice(0,350)'))
    }
    await ask('电流超前到底是什么意思？一句话就好。')
    assert.ok(!await read('!!document.querySelector(".acLab")'))
    await ask('我还是没法把频率变化和两条曲线的先后对上，想自己试出分界点。')
    await until('!!document.querySelector(".resonate")&&!!document.querySelector(".scope")')
    assert.ok(!await read('document.querySelector(".resonate").innerText.includes("71.")'))
    await click('.resonate')
    await until('document.querySelector(".acHead")?.innerText.includes("同相")')
    await ask('我找到了，图上的两条线重合，所以电流和电压的有效值相等，对吗？')
    await shot('misconception')
    await send('切到样机交付项目')
    await until('document.querySelector("article h1")?.innerText==="样机交付"')
    await reload()
    await click('.spaces>div:first-child button')
    await until('document.querySelector(".acHead")?.innerText.includes("同相")')
    await ask('我重新看了，实际是同相。曲线各自除了自己的峰值，所以高度不能用来比有效值。')
    await read('(()=>{const t=document.querySelector(".acParam input[aria-label=电阻]");t.value="60";t.dispatchEvent(new FocusEvent("focusout",{bubbles:true}))})()')
    await until('document.querySelector(".acLegend")?.innerText.includes("3.6667")')
    await ask('我只改了一项，电流有效值减半，但归一化的两条线仍然重合，因为感抗容抗仍然抵消。这个推理成立吗？')
    return
  }
  await send('这里电流超前还是滞后？让我调频率对照相量和波形，简答。')
  await until('!!document.querySelector(".acLab .resonate")',live?100000:12000)
  await click('.resonate')
  await until('document.querySelector(".acHead")?.innerText.includes("同相")')
  await send('切到样机交付项目')
  await until('document.querySelector("article h1")?.innerText==="样机交付"')
  assert.ok(!await read('!!document.querySelector(".acLab")'))
  await reload()
  await click('.spaces>div:first-child button')
  await until('document.querySelector(".acHead")?.innerText.includes("同相")')
  await send('刚才我改了什么？为什么现在两条线重合？100 字以内。')
  await until('document.querySelectorAll("article .reply").length===2&&!document.querySelector(".stop")',live?90000:12000)
  await shot('linked')
  if(!live){
    await click('.linkControls')
    await send('这次不带教材。')
    await until('document.querySelectorAll("article .reply").length===3&&!document.querySelector(".stop")')
  }
  await click('.sourceStrip button')
  await until('document.querySelectorAll(".openLab").length===3')
  await read('document.querySelectorAll(".openLab")[1].click()')
  await until('document.querySelector(".meter output")?.innerText==="16 V"')
  await click('.sourceStrip button')
  await read('document.querySelectorAll(".openLab")[2].click()')
  await until('document.querySelectorAll(".dataSheet tbody tr").length===4')
  await click('.sourceStrip button')
  await click('.openLab')
  await until('document.querySelector(".acHead")?.innerText.includes("同相")')
  if(!live){
    await click('[title="返回资料"]')
    await until('document.querySelectorAll(".book").length===2')
    await read('[...document.querySelectorAll(".book")].find(b=>b.innerText.includes("本机练习")).click()')
    await click('.openLab')
    await until('!!document.querySelector(".acLab")')
    assert.ok(!await read('!!document.querySelector(".linkControls")'))
    await send('只讲一般原理。')
    await until('document.querySelectorAll("article .reply").length===4&&!document.querySelector(".stop")')
  }
}
