import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {mkdirSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {databaseName} from '../src/db/database.mjs'
import {trial} from './project-flow.mjs'
import {serve} from '../src/desk/http.mjs'
import {checkWindow} from './desk-window.mjs'
import {prepareProject} from '../src/desk/project-idle.mjs'

const baseline=process.argv.includes('--baseline'),out=resolve('.tmp')
mkdirSync(out,{recursive:true})
const f=trial({empty:true}),topic='国家电网二批电工类考试'
const route={scope:topic,nodes:[{name:'串联电阻',requires:[]},{name:'电流计算',requires:['串联电阻']}]}
const evidence=(probe,assistance='none')=>'已核对。\nTK_EVIDENCE '+JSON.stringify({
  node:'串联电阻',result:'correct',probe,assistance,support:probe==='transfer'?'回路电流为 2 A':'同一支路电流相同',
  ...(probe==='transfer'?{change:'从求电阻换成求电流'}:{})})
const replies=['先了解范围，年份和大纲待核实。哪一届？','补充信息已收到。','试学路线\nTK_ROUTE '+JSON.stringify(route),
  evidence('routine','hint'),'请独立解释原因。',evidence('explain'),
  '换成反求电流。两个电阻串联，总电阻 6 Ω，两端电压 12 V。各流过多大电流？',evidence('transfer'),'隔天再试，请独立回答。',evidence('explain')]
f.control.wait=()=>{f.control.reply=replies.shift()}
const engine={
  inspect:async()=>({rate:{limitId:'codex',primary:{usedPercent:5},secondary:{usedPercent:6}},available:new Set(['gpt-6.1-sol'])}),
  research:async()=>[],
  generate:async()=>({question:'先看串联支路，两个电阻的电流有什么关系？',hint:'提示：电流有分支吗？',
    secondHint:'观察节点。',solution:'同一支路电流相同。',change:'改变表示方式'})
}
const server=await serve({...f.app,async handle(action,data,io){
  const result=await f.call(action,data,io)
  if(action==='projectPrepare'&&data.enabled){
    await prepareProject(f.db.projectReady,engine)
    await prepareProject(f.db.projectReady,engine)
  }
  return result
}},{studio:true})
try{
  await checkWindow(f.root,server.url,check,{topic,baseline,out})
  const projects=f.db.projects.list({kind:'project'}).items
  assert.equal(projects.length,baseline?0:1)
  if(!baseline){
    const project=projects[0].uid
    assert.match(f.calls[2].context,/先了解范围/)
    assert.doesNotMatch(f.calls[2].context,/补充信息已收到/)
    const lesson=f.db.projectStudy.forProject(project)
    assert.equal(lesson.reviewNode,'串联电阻')
    // Age only the disposable fixture. Reopen through the normal UI.
    const raw=new DatabaseSync(resolve(f.root,'learning',databaseName))
    try{raw.prepare('UPDATE project_log SET created=created-?').run(Date.parse(lesson.reviewAt)-Date.now()+60000)}finally{raw.close()}
    assert.ok(f.db.projectStudy.forProject(project).due)
    await checkWindow(f.root,server.url,check,{topic,review:true,out})
    assert.equal(replies.length,0)
    assert.doesNotMatch(JSON.stringify(f.calls),/LOCAL_ONLY/)
    assert.match(f.calls.at(-2).context,/"due":true/)
    console.log('Studio · exploration → course → guided → explain → transfer → delayed review')
  }
}finally{await server.close();await f.close()}

async function check(wc,{topic,baseline,out,review}){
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
    await until('!document.querySelector(".stop")&&document.querySelectorAll("article .mine").length>='+Math.min(8,n+1),8000)
    await delay(350)
  }
  await wc.loadURL(process.argv[2])
  const shot=async name=>{
    win.setContentSize(1180,780)
    await delay(900)
    require('node:fs').writeFileSync(out+'/'+name+'.png',(await wc.capturePage()).resize({width:1040}).toPNG())
  }
  const has=s=>'document.body.innerText.includes('+JSON.stringify(s)+')'
  const answer='同一支路电流相同'
  if(review){
    await until('!!document.querySelector("main textarea")')
    await read('(()=>{const t=document.querySelector("main textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,"打开项目：'+topic+'");t.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await click('.send')
    await until(has('复习 · 串联电阻'))
    await shot('study-review')
    await click('.studyNext')
    await until(has('隔天再试'))
    await until(has('请出一道「串联电阻」的到期复习题。'))
    assert.equal(await read('!!document.querySelector(".studyNext")'),false)
    await send(answer)
    await until('!!document.querySelector("article>div:last-child .practice")')
    await until('document.querySelector(".studyNext")?.innerText.includes("电流计算")')
    await click('article>div:last-child .practice summary')
    await click('article>div:last-child .practice button')
    await until('!document.querySelector("article>div:last-child .practice")&&document.querySelector(".studyNext")?.innerText.includes("复习")')
    return
  }
  await until('!!document.querySelector("main textarea")')
  await send('我在考虑'+topic+'，先看要求。')
  if(baseline){console.log(await read('document.body.innerText'));return}
  await click('.startProject')
  await until('!!document.querySelector(".projects input:checked")')
  await click('.projects .row button:first-child')
  await click('.projects [title="关闭项目栏"]')
  await send('先按下一届本科举例。')
  await until('!!document.querySelector(".startProject")')
  await read('(()=>{const t=document.querySelector("main textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,"那就正式建项");t.dispatchEvent(new Event("input",{bubbles:true}))})()')
  await click('.send')
  await until('!!document.querySelector(".projects input:checked")')
  await until(has('允许项目参考最初片段'))
  await click('.origin details button')
  await until(has('补充信息已收到'))
  await until(has('允许项目参考补充片段'))
  await click('.origin details button')
  await until(has('允许项目参考最初片段'))
  await click('.projects .row button:last-child')
  await click('.studyNext')
  await click('.adopt')
  await until(has('已采用'))
  await read(`(()=>{
    const dt=new DataTransfer()
    dt.items.add(new File(["# 串联电阻\\n串联电阻 LOCAL_ONLY"],"模拟讲义.md",{type:"text/markdown"}))
    document.querySelector(".scene main").dispatchEvent(new DragEvent("drop",{bubbles:true,dataTransfer:dt}))
  })()`)
  await click('dialog .sheet button:last-child')
  await until('document.querySelector(".passage")?.textContent.includes("LOCAL_ONLY")')
  await click('[title="收起工具"]')
  await click('.original')
  await until(has('尚缺资料依据'))
  await until(has('串联电阻 · 模拟讲义'))
  await click('.course details summary')
  await click('.course form button')
  await until(has('练习已备好'))
  await click('.original')
  await click('.studyNext')
  await until(has('两个电阻'))
  await send('提示')
  await until(has('提示：'))
  await send(answer)
  await until(has('撤去提示'))
  await click('.studyNext')
  await until(has('独立解释'))
  await send('两电阻之间没有分支，稳态下节点电荷不积累，所以同一支路电流相同。')
  await until(has('变式'))
  await click('.studyNext')
  await until(has('反求电流'))
  await send('12 除以 6，回路电流为 2 A，两个电阻各流过 2 A。')
  await until(has('下次复习'))
  await shot('study-plan')
  await until('(()=>{const a=document.querySelector("article");return a.scrollHeight-a.scrollTop-a.clientHeight<12})()')
  await send('今天临时有事，只剩4分钟，怎么学？')
  await until('document.querySelector(".studyNext")?.innerText.includes("4 分钟")')
}
