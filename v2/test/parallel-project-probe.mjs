import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {serve} from '../src/desk/http.mjs'
import {checkWindow} from './desk-window.mjs'

const f=trial({empty:true})
const first=Promise.withResolvers(),second=Promise.withResolvers()
let server
try{
  const dir=f.db.projects
  const [a,b]=['电工备考','样机交付'].map(name=>dir.create({kind:'project',name}).uid)
  const topic='电工备考'
  const {uid}=f.db.library.put({key:'sample',title:'模拟教材',source:'隔离测试',format:'markdown',
    body:'# 第一节\n波形样本 K17\n# 第二节\n接线样本 B23',topics:[topic]})
  assert.equal(dir.attach({project:a,uid,topic,version:1,expectedRevision:0,excerpts:false}).status,'saved')
  f.control.wait=()=>f.calls.length===1?first.promise:second.promise
  let returned=false
  server=await serve({...f.app,async handle(action,q){
    const result=await f.call(action,q)
    if(action==='projectHistory'&&q.project===a&&f.calls.length===2&&!returned){
      returned=true
      first.resolve()
    }
    if(action==='projectDraft'&&q.project===a&&q.value==='接着算下一步')second.resolve()
    return result
  }})
  await checkWindow(f.root,server.url,check,{a,b})
  assert.equal(returned,true)
  assert.equal(f.calls.length,2)
  const history=project=>f.db.projectMemory.history({project})
  assert.deepEqual(history(a).items.map(r=>r.prompt),['解释波形'])
  assert.deepEqual(history(b).items.map(r=>r.prompt),['核对签收单'])
  assert.equal(history(a).draft.value,'接着算下一步')
  assert.equal(dir.open({uid:a}).resume.revision,1)
  assert.equal(dir.open({uid:b}).resume,undefined)
  console.log('Parallel projects, detached replies, reading and selection passed')
}finally{
  first.resolve();second.resolve()
  await server?.close()
  await f.close()
}

async function check(wc,{a,b}){
  await wc.loadURL(process.argv[2])
  const read=s=>wc.executeJavaScript(s)
  async function until(s){
    for(let i=0;i<150;i++){
      if(await read(s))return
      await delay(40)
    }
    assert.fail(s+' '+await read('modal.innerText.slice(-350)'))
  }
  const click=async label=>{
    const target=`Array.from(content.querySelectorAll('button,summary')).find(el=>el.textContent.includes(${JSON.stringify(label)})&&!el.disabled)`
    await until('!!('+target+')')
    await read(target+'.click()')
  }
  const field="content.querySelector('textarea')"
  const readyFor=id=>until(`$('projectJump')?.dataset.project==='${id}'&&!${field}.disabled`)
  async function enter(value,send=true){
    await read(`(()=>{const t=${field};t.value=${JSON.stringify(value)};t.setSelectionRange(1,3);t.dispatchEvent(new Event('input'))
      if(${send})t.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))})()`)
  }
  await until("ready&&!restoring&&!$('projects').hidden")
  await read("$('projects').click()")
  await click('电工备考')
  await readyFor(a)
  await click('课程与资料')
  await click('阅读')
  await until("modal.innerText.includes('波形样本 K17')")
  await enter('解释波形')
  await click('切换项目')
  await click('样机交付')
  await readyFor(b)
  assert.equal(await read("modal.innerText.includes('波形样本 K17')"),false)
  await enter('核对签收单')
  await click('切换项目')
  await click('电工备考')
  await readyFor(a)
  await until("modal.innerText.includes('模拟回答 · 解释波形')&&modal.innerText.includes('波形样本 K17')")
  await enter('接着算下一步',false)
  await until(`!projectWindow.pending('${b}')`)
  assert.deepEqual(await read(`[${field}===document.activeElement,${field}.value,${field}.selectionStart,${field}.selectionEnd,modal.innerText.includes('签收单')]`),[true,'接着算下一步',1,3,false])
  await read("$('projectJump').click()")
  await enter('切回去')
  await readyFor(b)
  await until("modal.innerText.includes('模拟回答 · 核对签收单')")
  await read("$('projectJump').click()")
  await enter('切回去')
  await readyFor(a)
  assert.deepEqual(await read(`[${field}.value,${field}.selectionStart,${field}.selectionEnd]`),['接着算下一步',1,3])
}
