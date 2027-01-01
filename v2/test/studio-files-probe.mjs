import assert from 'node:assert/strict'
import sharp from 'sharp'
import {checkWindow} from './desk-window.mjs'
import {trial} from './project-flow.mjs'
import {serve} from '../src/desk/http.mjs'
import {imageInput} from '../src/images.mjs'

const f=trial({empty:true})
const exam='国家电网二批电工类考试',work='样机交付'
const a=f.db.projects.create({kind:'project',name:exam}).uid
const b=f.db.projects.create({kind:'project',name:work}).uid
const bytes=await sharp({create:{width:140,height:80,channels:3,background:'#3284aa'}}).png().toBuffer()
const {url}=imageInput(bytes)
const server=await serve(f.app,{studio:true})
try{
  const {id}=await f.call('stageProjectImages',{project:a,images:[url]})
  assert.ok(id)
  const epoch=f.db.access.epoch()
  assert.ok(!(await f.call('readProjectImages',{project:b,id})).images)
  assert.ok((await f.call('projectAsk',{project:b,text:'看这张图',imageSet:id,head:0,since:0})).error)
  assert.ok((await f.call('stageProjectImages',{project:a,images:['data:image/png;base64,YQ==']})).error)
  assert.equal(f.calls.length,0)
  await checkWindow(f.root,server.url,check,{exam,work,url},80000)
  assert.equal(f.db.access.epoch(),epoch)
  assert.equal((await f.call('readProjectImages',{project:a,id})).images[0].url,url)
  assert.equal(f.calls.length,2)
  assert.deepEqual(f.calls[0].turn.input[1],{type:'image',url})
  assert.equal(f.calls[1].turn.input.length,1)
  assert.ok(f.calls[0].options.some(o=>o.includes(a)))
  assert.ok(f.calls[1].options.some(o=>o.includes(b)))
  assert.doesNotMatch(f.calls[0].context,/LOCAL_ONLY|私有讲义/)
  assert.doesNotMatch(f.calls[1].context,/LOCAL_ONLY|附图|电工类/)
  assert.equal(f.db.projects.materials({project:a}).items.length,1)
  assert.equal(f.db.projects.materials({project:b}).items.length,0)
  const book=f.db.projects.materials({project:a}).items[0].uid
  for(let i=0;i<14;i++){
    const d=f.db.library.put({key:'other-'+i,title:'练习'+i,source:'模拟',format:'text',topics:[exam],body:'练习'+i,share:false})
    f.db.projects.attach({project:a,uid:d.uid,topic:exam,version:1,expectedRevision:0})
  }
  assert.ok(!f.db.projects.materials({project:a}).items.some(item=>item.uid===book))
  assert.equal((await f.call('projectReader',{project:a,book})).items[0].uid,book)
  assert.deepEqual((await f.call('projectReader',{project:b,book})).items,[])
  f.db.projects.detach({project:a,uid:book,topic:exam,expectedRevision:1})
  assert.ok(!(await f.call('readProjectImages',{project:a,id})).images)
  assert.deepEqual((await f.call('projectReader',{project:a,book})).items,[])
  console.log('Project files OK: local import, image staging, scoped send, tool recovery, navigation')
}finally{await server.close();await f.close()}

async function check(wc,{exam,work,url}){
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
  await drop(false)
  await click('dialog .sheet button:last-child')
  await until('document.querySelector(".passage")?.textContent.includes("LOCAL_ONLY")')
  await click('[title="收起工具"]')
  await drop(true)
  const image='document.querySelector(".compare img")?.naturalWidth===140'
  await until(image)
  await type('切到样机交付项目')
  await click('.send')
  await project(work)
  assert.equal(await read('!!document.querySelector(".gallery,.compare")'),false)
  await click('.spaces>div:first-child button')
  await project(exam)
  await until(image)
  assert.equal(await read('document.querySelector("main textarea").value'),'')
  await type('只核对附图，不引用书。')
  await delay(650)
  await reload()
  await until(image)
  await until('document.querySelector("main textarea")?.value.includes("附图")')
  await click('.send')
  await until('!!document.querySelector(".reply")&&!document.querySelector(".stop")')
  await reload()
  await click('article div:not(.threadHead)>button.original')
  await until('document.querySelector("article .gallery img")?.naturalWidth===140')
  await type('先处理一下样机交付的问题')
  await click('.send')
  await project(work)
  assert.equal(await read('!!document.querySelector(".gallery,.compare")'),false)
  await type('查看 $a+b$')
  await until('!!document.querySelector(".previewPane")')
  await click('[title="收起工具"]')
  await type('检查 $a+b$')
  await delay(500)
  assert.equal(await read('!!document.querySelector(".previewPane")'),false)
  await click('.send')
  await until('!!document.querySelector(".reply")&&!document.querySelector(".stop")')
  await type('切到电工类项目')
  await click('.send')
  await click('.candidates button[data-project]')
  await project(exam)
  await type('接着读教材')
  await click('.send')
  await until('document.querySelector(".passage")?.textContent.includes("LOCAL_ONLY")')
  await click('[title^="全局助手"]')
  await until('document.querySelector("article h1")?.textContent==="全局助手"')
  await type('切到样机交付项目')
  await click('.send')
  await project(work)
}
