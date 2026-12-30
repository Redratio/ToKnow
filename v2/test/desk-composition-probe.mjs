// Chromium composition lifecycle in an isolated project, without an OS keyboard.
import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {serve} from '../src/desk/http.mjs'
import {checkWindow} from './desk-window.mjs'

const f=trial()
let server
try{
  server=await serve(f.app)
  await checkWindow(f.root,server.url,check,f.c)
  assert.equal(f.calls.length,0)
  console.log('Composition and draft checkpoints passed')
}finally{
  await server?.close()
  await f.close()
}

async function check(wc,project){
  const read=s=>wc.executeJavaScript(s)
  async function until(s){
    for(let i=0;i<100;i++){
      if(await read(s))return
      await delay(50)
    }
    assert.fail(s)
  }
  await wc.loadURL(process.argv[2])
  await until('ready&&!restoring&&!text.readOnly')
  wc.debugger.attach()
  const compose=text=>wc.debugger.sendCommand('Input.imeSetComposition',{text,
    selectionStart:text.length,selectionEnd:text.length})
  const insert=text=>wc.debugger.sendCommand('Input.insertText',{text})
  const load=async p=>p?
    read(`api('projectHistory',{project:'${project}'}).then(r=>r.draft.value)`):
    read("api('restore').then(r=>r.draft?.text)")
  for(const p of [false,true]){
    if(p){
      await read("text.value='打开选材项目';text.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))")
      await until("document.activeElement.getAttribute('aria-label')==='项目对话'")
    }
    await read(`window.target=document.activeElement
      window.events=[]
      for(const name of ['compositionstart','compositionend','input'])
        target.addEventListener(name,e=>events.push([e.type,e.isComposing]))`)
    await insert('前文')
    await until("target.value==='前文'")
    await delay(800)
    assert.equal(await load(p),'前文')
    await compose('shuru')
    await until("target.value==='前文shuru'")
    assert.ok(await read("events.some(([type,active])=>type==='input'&&active)"))
    await delay(900)
    assert.equal(await load(p),'前文','provisional characters reached '+(p?'project':'desk'))
    await insert('输入')
    await until("target.value==='前文输入'")
    await delay(800)
    assert.equal(await load(p),'前文输入')
    await compose('quxiao')
    await compose('')
    await until("target.value==='前文输入'")
    await delay(800)
    assert.equal(await load(p),'前文输入')
  }
  wc.debugger.detach()
}