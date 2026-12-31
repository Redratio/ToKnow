// Two independent renderers share the same isolated service.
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
  assert.equal(f.db.access.paused(),true)
  f.db.access.pause(false)
  const saved=await f.call('projectHistory',{project:f.c})
  assert.equal(saved.draft.value,'第四版')
  console.log('Two-window comparison passed')
}finally{
  await server?.close()
  await f.close()
}

async function check(wc,project){
  const second=new BrowserWindow({show:false,webPreferences:{partition:'second'}})
  async function open(contents){
    await contents.loadURL(process.argv[2])
    const read=s=>contents.executeJavaScript(s)
    async function until(condition){
      for(let i=0;i<100;i++){
        if(await read(condition))return
        await delay(50)
      }
      assert.fail(condition)
    }
    await until('ready&&!restoring&&!text.readOnly')
    await read("text.value='打开选材项目';text.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))")
    await until("document.activeElement.getAttribute('aria-label')==='项目对话'")
    await read('window.field=document.activeElement')
    const type=value=>read(`field.value=${JSON.stringify(value)};field.dispatchEvent(new Event('input'))`)
    const saved=()=>until(`!projectDrafts.get('${project}').unsaved`)
    const click=label=>read(`Array.from(modal.querySelectorAll('button')).find(b=>b.textContent===${JSON.stringify(label)}).click()`)
    return {read,until,type,saved,click}
  }
  const a=await open(wc),b=await open(second.webContents)
  await b.type('第二版')
  await b.saved()
  await a.type('尚未同步的本窗原稿')
  await a.until("modal.innerText.includes('比较草稿')")
  await a.click('比较草稿')
  await a.until("modal.innerText.includes('第二版')")
  await b.type('第三版')
  await b.saved()
  await a.click('用已存版替换输入')
  await a.until("!modal.innerText.includes('第二版')")
  assert.equal(await a.read("field.value"),'尚未同步的本窗原稿')
  await a.click('比较草稿')
  await a.until("modal.innerText.includes('第三版')")
  // A connectivity failure while confirming must also leave the local writer intact.
  await a.read(`window.originalFetch=window.fetch
    window.isHistory=(url,options)=>url==='/projectRequest'&&JSON.parse(options.body).action==='projectHistory'
    window.fetch=(url,...args)=>isHistory(url,args[0])?Promise.reject(Error('offline')):originalFetch(url,...args);true`)
  await a.click('用当前输入覆盖已存版')
  await a.until("modal.innerText.includes('无法核对已存草稿')")
  assert.equal(await a.read("field.value"),'尚未同步的本窗原稿')
  await a.read('window.fetch=originalFetch;true')
  await a.click('比较草稿')
  await a.until("modal.innerText.includes('第三版')")
  // Hold just the confirmation response while another edit is made locally.
  await a.read(`window.gate=Promise.withResolvers()
    window.fetch=async(url,...args)=>{
      const result=await originalFetch(url,...args)
      if(isHistory(url,args[0]))await gate.promise
      return result
    };true`)
  await a.click('用已存版替换输入')
  assert.ok(await a.read("Array.from(modal.querySelectorAll('button')).find(b=>b.textContent==='用当前输入覆盖已存版').disabled"),'competing choice still active')
  await a.type('确认期间继续编辑')
  await a.read('window.fetch=originalFetch;gate.resolve()')
  await a.until("modal.innerText.includes('请重新比较')")
  assert.equal(await a.read("field.value"),'确认期间继续编辑')
  await a.click('比较草稿')
  await a.until("modal.innerText.includes('第三版')")
  await a.click('用已存版替换输入')
  await a.until("field.value==='第三版'")
  await a.saved()
  await b.type('第四版')
  await b.saved()
  await a.type('暂停前的本窗原稿')
  await a.until("modal.innerText.includes('比较草稿')")
  await a.click('比较草稿')
  await a.until("modal.innerText.includes('第四版')")
  const result=await b.read(`api('projectAsk',{project:'${project}',head:0,since:0,text:'/pause'})`)
  assert.equal(result.paused,true)
  await a.click('用当前输入覆盖已存版')
  await a.until("modal.innerText.includes('无法核对已存草稿')")
  assert.equal(await a.read("field.value"),'暂停前的本窗原稿')
  assert.ok(await a.read("!modal.innerText.includes('第四版')"))
  second.destroy()
}
