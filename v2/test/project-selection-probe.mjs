// Run with node test/project-selection-probe.mjs. Uses the repository's Electron.
import assert from 'node:assert/strict'

import {checkWindow} from './desk-window.mjs'
import {trial} from './project-flow.mjs'
import {serve} from '../src/desk/http.mjs'
import {PNG} from 'pngjs'
import {hash} from '../src/modules/chapters.mjs'

const f=trial()
let server
try{
  const target=f.db.projects.create({kind:'project',name:'产品设计'}).uid
  f.db.daily.create({category:'task',title:'交接钥匙（3分钟）',due:new Date(Date.now()+12*60000).toISOString()})
  const work=f.db.daily.create({category:'task',title:'整理报告（30分钟）'})
  f.db.projects.link({project:target,uid:work.uid,version:1,enabled:true,expectedRevision:0})
  const topic='国家电网二批电工类考试'
  const {uid}=f.db.library.put({key:'demo',title:'模拟教材',source:'隔离样本',format:'text',
    topics:[topic],body:'# 采样记录\n示例波形 A17',share:true})
  const pages=[0,1].map(i=>{
    const image=new PNG({width:120,height:160})
    image.data.fill(255)
    for(let y=30;y<120;y++)image.data[(120*y+60)*4+i]=0
    const bytes=PNG.sync.write(image)
    return {bytes,digest:hash(bytes)}
  })
  const pdf=f.db.library.put({key:'pages',title:'双页教材',source:'合成页',format:'pdf',topics:[topic],
    body:'第一页\f第二页标记 B28',share:true,sharePages:true,pages})
  const link={project:target,topic,uid,version:1,excerpts:true,expectedRevision:0}
  assert.equal(f.db.projects.attach(link).status,'saved')
  f.db.projects.checkpoint({project:target,topic,uid,version:1,expectedRevision:0,linkRevision:1,section:1,note:'模拟标注'})
  // Hold the first shelf response until a draft has actually been written.
  // Opening a project must never make the editor wait behind its resources.
  let release,held=false,saved=false
  const gate=new Promise(resolve=>{release=resolve})
  server=await serve({...f.app,async handle(action,q){
    if(action==='projectShelf'&&q.project===f.c&&!held){
      held=true
      await gate
    }
    const result=await f.call(action,q)
    if(action==='projectDraft'&&q.project===f.c&&result.revision&&held&&!saved){
      saved=true
      release()
    }
    return result
  }})
  await checkWindow(f.root,server.url,check,{topic,uid:pdf.uid,section:2,version:1})
  assert.equal(saved,true)
  assert.equal(f.calls.length,0)
  assert.equal((await f.call('projectNotes',{project:f.c})).items.length,0)
  const notes=await f.call('projectNotes',{project:target})
  assert.deepEqual(notes.items.map(item=>item.body),['波形图可以点开'])
  assert.equal(f.db.recent({kind:'daily'}).items.length,2)
  assert.equal((await f.call('projectHistory',{project:target})).head,0)
  assert.equal((await f.call('projectHistory',{project:f.c})).draft.value,'保留本窗口')
  console.log('Project selection and global helper passed')
}finally{
  await server?.close()
  await f.close()
}

async function check(wc,ref){
  await wc.loadURL(process.argv[2])
  const read=s=>wc.executeJavaScript(s)
  async function until(condition){
    for(let i=0;i<100;i++){
      if(await read(condition))return
      await delay(50)
    }
    assert.fail(condition+' '+await read("$('globalHelper')?.innerText?.slice(-260)??''"))
  }
  async function key(keyCode){
    // Exercise the renderer without relying on native focus in a hidden window.
    // A synthetic Escape does not perform the browser's dialog default action.
    await read(`(()=>{
      const k=${JSON.stringify(keyCode)},escape=k==='Escape'
      const target=document.activeElement
      const dialog=target.closest('dialog[open]')
      const e=new KeyboardEvent('keydown',{bubbles:true,cancelable:true,altKey:!escape,
        code:escape?'Escape':'Key'+k,key:escape?'Escape':k.toLowerCase()})
      if(target.dispatchEvent(e)&&escape&&dialog?.open)dialog.requestClose()
    })()`)
  }
  async function enter(value){
    await read(`document.activeElement.value=${JSON.stringify(value)}
      document.activeElement.dispatchEvent(new Event('input'))
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))`)
  }
  await until("document.activeElement===$('text')&&!$('projects').hidden&&!busy&&ready&&!restoring&&!text.readOnly")
  await read(`readSection(${JSON.stringify(ref)})`)
  await until("!panel.hidden&&pages.innerText.includes('第二页标记 B28')&&pages.querySelector('img')?.naturalWidth===120")
  const page=await read("pages.querySelector('img').src")
  await read("text.focus()")
  await key('G')
  await until("!!$('globalHelper')")
  await key('Escape')
  await until("!$('globalHelper')")
  assert.ok(await read("!panel.hidden&&pages.innerText.includes('第二页标记 B28')&&pages.querySelector('img')?.naturalWidth===120"))
  assert.equal(await read("pages.querySelector('img').src"),page)
  await key('Escape')
  await until("panel.hidden")
  await enter('我有10到20分钟，现在先做什么？')
  await until("$('globalHelper')?.innerText.includes('明确的可用时长')")
  await enter('我没有空，现在先做什么？')
  await until("$('globalHelper')?.innerText.includes('现在先不安排任务')")
  await enter('我不想做事，现在做什么？')
  await until("$('globalHelper')?.innerText.includes('先休息')")
  await enter('我有一个半小时，现在先做什么？')
  await until("$('globalHelper')?.innerText.includes('本次可用 90 分钟')")
  await key('G')
  await until("!$('globalHelper')&&document.activeElement===text")
  await enter('打开选材项目')
  await until("document.activeElement.getAttribute('aria-label')==='项目对话'")
  await read(`window.field=document.activeElement
    field.value='原题未发\\n'.repeat(60)
    field.setSelectionRange(140,145,'backward')
    field.dispatchEvent(new Event('input'))
    field.scrollTop=510`)
  const snapshot=()=>read('[field===document.activeElement,field.value,field.selectionStart,field.selectionEnd,field.selectionDirection,field.scrollTop]')
  const before=await snapshot()
  await key('G')
  await until("document.activeElement.getAttribute('aria-label')==='全局助手输入'")
  await enter('我有十分钟，几个项目怎么安排？')
  await until("$('globalHelper')?.innerText.includes('交接钥匙')&&$('globalHelper').innerText.includes('暂缓 · 整理报告')")
  await enter('还剩五分钟')
  await until("$('globalHelper')?.innerText.includes('本次可用 5 分钟')")
  await enter('换一个')
  await until("$('globalHelper')?.innerText.includes('接着读')&&$('globalHelper').innerText.includes('本次可用 5 分钟')")
  await enter('换一个')
  await until("$('globalHelper')?.innerText.includes('整理报告')&&$('globalHelper').innerText.includes('本次可用 5 分钟')")
  await enter('我想休息了')
  await until("$('globalHelper')?.innerText.includes('先休息')")
  await enter('现在先做什么？')
  await until("$('globalHelper')?.querySelector('details:not([open])')&&!$('globalHelper').innerText.includes('整理报告')")
  await key('Escape')
  await until("!$('globalHelper')")
  assert.deepEqual(await snapshot(),before)
  await key('P')
  await until("field.value===''")
  await enter('引用「产品设计」的波形')
  await until("modal.innerText.includes('选择原文位置')")
  await read("modal.querySelector('.referencePanel > .hits button:last-child').click()")
  await until("modal.innerText.includes('示例波形 A17')")
  assert.ok(await read("modal.innerText.includes('仅供本机查看')&&!modal.innerText.includes('下次提问引用此处')"))
  assert.deepEqual(await snapshot(),before)
  assert.ok(before[5]>0)
  await key('G')
  await until("document.activeElement.getAttribute('aria-label')==='全局助手输入'")
  await enter('记到产品设计，波形图可以点开')
  await until("$('globalHelper').innerText.includes('已记到')")
  await enter('明天有多少空闲')
  await until("$('globalHelper').innerText.includes('无法据此算出')")
  await key('G')
  await until("!$('globalHelper')")
  assert.ok(await read("modal.innerText.includes('示例波形 A17')"))
  assert.deepEqual(await snapshot(),before)
  await key('G')
  await until("!!$('globalHelper')")
  await read("$('globalHelper').querySelector('button').click()")
  await until("!$('globalHelper')")
  assert.deepEqual(await snapshot(),before)
  await key('P')
  await until("field.value===''")
  await read("field.value='临时指令';field.dispatchEvent(new Event('input'))")
  await key('P')
  await until("!$('projectJump').dataset.switching")
  assert.deepEqual(await snapshot(),before)
  // Move between two projects in the same panel, keeping the original selection.
  async function switchTo(name){
    await key('P')
    await until("$('projectJump')?.dataset.switching==='yes'")
    await enter('打开'+name+'项目')
    await until(`$('heading').textContent.endsWith(' / ${name}')&&document.activeElement.getAttribute('aria-label')==='项目对话'`)
    await read("window.field=document.activeElement")
  }
  await switchTo('产品设计')
  assert.equal(await read('field.value'),'')
  await read("field.value='另一项目原稿';field.dispatchEvent(new Event('input'))")
  await switchTo('选材')
  assert.deepEqual(await snapshot(),before)
  await switchTo('产品设计')
  assert.equal(await read('field.value'),'另一项目原稿')
  await switchTo('选材')
  assert.deepEqual(await snapshot(),before)
  // Returning after an external revision must use the new caret, not the old viewport.
  const firstProject=await read("$('projectJump').dataset.project")
  await switchTo('产品设计')
  await read(`(async()=>{
    const project='${firstProject}'
    const {draft}=await api('projectHistory',{project})
    const r=await api('projectDraft',{project,...draft,start:2,end:4})
    if(r.revision!==draft.revision+1)throw Error('stale test fixture')
  })()`)
  await switchTo('选材')
  assert.deepEqual(await snapshot(),[true,before[1],2,4,'forward',0])
  await read("field.setSelectionRange(140,145,'backward');field.scrollTop=510;field.dispatchEvent(new Event('input'))")
  // Simulate a second window writing after the first window saved its selection.
  await until("!projectDrafts.get($('projectJump').dataset.project).unsaved")
  await read(`(async()=>{
    const project=$('projectJump').dataset.project
    const {draft}=await api('projectHistory',{project})
    if(draft.value!==field.value||draft.start!==140||draft.end!==145)throw Error('selection not saved')
    const r=await api('projectDraft',{project,...draft,value:'另一窗口',start:0,end:0})
    if(r.revision!==draft.revision+1)throw Error('second write failed')
    field.value='本窗口'
    field.dispatchEvent(new Event('input'))
  })()`)
  const click=label=>read(`Array.from(modal.querySelectorAll('button')).find(b=>b.textContent===${JSON.stringify(label)}).click()`)
  await until("modal.innerText.includes('比较草稿')")
  await key('P')
  await until("field.value===''")
  await key('P')
  await until("field.value==='本窗口'")
  assert.ok(await read("modal.innerText.includes('比较草稿')"))
  await click('比较草稿')
  await until("modal.innerText.includes('另一窗口')")
  await click('用已存版替换输入')
  await until("field.value==='另一窗口'")
  await read(`(async()=>{
    const project=$('projectJump').dataset.project
    const {draft}=await api('projectHistory',{project})
    await api('projectDraft',{project,...draft,value:'再次变更',start:0,end:0})
    field.value='保留本窗口'
    field.dispatchEvent(new Event('input'))
  })()`)
  await until("modal.innerText.includes('比较草稿')")
  await click('比较草稿')
  await until("modal.innerText.includes('再次变更')")
  await key('P')
  await until("field.value===''")
  await key('P')
  await until("modal.innerText.includes('再次变更')")
  await click('用当前输入覆盖已存版')
  await until("!projectDrafts.get($('projectJump').dataset.project).unsaved")
  await key('Escape')
  await until("!modal.open&&projectDrafts.size===0")
}
