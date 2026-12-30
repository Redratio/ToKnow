// node test/desk-import-probe.mjs
import assert from 'node:assert/strict'
import {desktopBook} from '../src/book-file.mjs'
import {data} from './sample-pdf.mjs'
import {trial} from './project-flow.mjs'
import {serve} from '../src/desk/http.mjs'
import {checkWindow} from './desk-window.mjs'

const f=trial()
let server
try{
  server=await serve(f.app)
  await checkWindow(f.root,server.url,check,data)
  const {draft}=await f.call('restore',{})
  const ref=draft.reader
  assert.equal(ref.section,2)
  const {origin,hash}=new URL(server.url)
  const original=locator=>fetch(origin+'/original',{method:'POST',body:JSON.stringify(locator),
    headers:{origin,authorization:'Bearer '+hash.slice(1),'content-type':'application/json'}})
  const next=Buffer.from(data.replaceAll('sample','newest'))
  const book=await desktopBook('Sample.pdf',next,{topics:[ref.topic],share:false})
  const updated=f.db.library.put({...book,expectedVersion:1},next)
  assert.equal(updated.uid,ref.uid)
  assert.equal(updated.version,2)
  const old=await f.call('material',ref)
  assert.equal(old.current,false)
  assert.equal(old.canQuote,false)
  assert.match(old.quote,/sample2/)
  assert.deepEqual((await f.call('restore',{})).draft.reader,ref)
  assert.deepEqual(Buffer.from(await (await original(ref)).arrayBuffer()),Buffer.from(data))
  const newer={...ref,version:2}
  assert.deepEqual(Buffer.from(await (await original(newer)).arrayBuffer()),next)
  f.db.access.pause(true)
  assert.equal((await original(ref)).status,404)
  assert.equal((await f.call('restore',{})).draft,undefined)
  f.db.access.pause(false)
  f.db.retention.change({uid:ref.uid,mode:'trash',expectedEpoch:f.db.access.epoch()})
  for(const locator of [ref,newer]){
    assert.equal((await original(locator)).status,404)
    assert.equal((await f.call('material',locator)).quote,undefined)
  }
  assert.equal((await f.call('restore',{})).draft?.reader,undefined)
  assert.equal(f.calls.length,0)
  console.log('PDF import, resume and composition passed')
}finally{
  await server?.close()
  await f.close()
}

async function check(wc,data){
  const read=s=>wc.executeJavaScript(s)
  async function until(condition){
    for(let i=0;i<200;i++){
      if(await read(condition))return
      await delay(50)
    }
    console.log(await read("[$('notice').innerText,pages.innerText.slice(-150)]"))
    assert.fail(condition)
  }
  async function open(){
    await wc.loadURL(process.argv[2])
    await until('ready&&!restoring&&!text.readOnly')
  }
  async function drop(bytes){
    await read(`{
      const dataTransfer=new DataTransfer()
      dataTransfer.items.add(new File([${JSON.stringify(bytes)}],'Sample.pdf',{type:'application/pdf'}))
      document.dispatchEvent(new DragEvent('drop',{dataTransfer,cancelable:true}))
    }`)
    await until("modal.open")
    assert.equal(await read("modal.querySelector('select').value"),'local')
    await read("Array.from(modal.querySelectorAll('button')).find(b=>b.textContent==='导入并打开').click()")
  }
  async function page(n){
    await until(`!panel.hidden&&readingRef?.section===${n}&&pages.innerText.includes('sample${n}')&&!!pages.querySelector('canvas')`)
    const ref=await read('readingRef')
    assert.equal(ref.version,1)
    assert.ok(await read(`pages.innerText.includes('第 ${n} 页')`))
    return ref
  }
  await open()
  await drop(data)
  const first=await page(1)
  await read("Array.from(pages.querySelectorAll('button')).find(b=>b.textContent==='下一节').click()")
  const second=await page(2)
  assert.equal(second.uid,first.uid)
  await until('!dirty&&!saving')
  await open()
  assert.deepEqual(await page(2),second)
  await drop(data)
  await until("$('notice').innerText.includes('未重复导入')")
  assert.deepEqual(await page(1),first)
  await drop(data.replaceAll('sample','newest'))
  await until("$('notice').innerText.includes('保留了原版本')")
  assert.deepEqual(await page(1),first)
  await read("$('jot').click()")
  await until("modal.open")
  const heading=await read("$('heading').textContent")
  await read("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}))")
  assert.equal(await read("$('heading').textContent"),heading)
  await read("modal.close()")
  await read("globalHelper()")
  await until("!!$('globalHelper')")
  await read(`(async()=>{
    const clipboardData=new DataTransfer()
    const blob=await new Promise(resolve=>pages.querySelector('canvas').toBlob(resolve))
    clipboardData.items.add(new File([blob],'synthetic.png',{type:'image/png'}))
    document.activeElement.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}))
  })()`)
  await until('!loadingImages')
  assert.equal(await read('pictures.length'),0,'helper paste changed the background draft')
  await read(`{
    const dataTransfer=new DataTransfer()
    dataTransfer.items.add(new File(['sample'],'sample.txt',{type:'text/plain'}))
    document.activeElement.dispatchEvent(new DragEvent('drop',{dataTransfer,bubbles:true,cancelable:true}))
  }`)
  assert.ok(await read('!modal.open'),'helper drop opened import behind the conversation')
  assert.ok(await read(`document.activeElement.dispatchEvent(new ClipboardEvent('paste',{
    clipboardData:new DataTransfer(),bubbles:true,cancelable:true}))`))
  for(const key of ['k','m','n']){
    const event={key,code:'Key'+key.toUpperCase(),bubbles:true,altKey:key!=='k',ctrlKey:key==='k'}
    await read(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',${JSON.stringify(event)}))`)
    assert.ok(await read("!modal.open&&document.activeElement.closest('#globalHelper')!==null"),key)
  }
  await read("$('globalHelper').close()")
  await until("!$('globalHelper')")
  for(const key of ['Enter','Escape','g','p','m','n','k']){
    const event={key,code:key.length===1?'Key'+key.toUpperCase():key,isComposing:true,
      altKey:'gpmn'.includes(key),ctrlKey:key==='k',bubbles:true,cancelable:true}
    assert.ok(await read(`text.dispatchEvent(new KeyboardEvent('keydown',${JSON.stringify(event)}))`),key)
    assert.ok(await read("!modal.open&&!$('globalHelper')&&!panel.hidden&&!busy"),key)
  }
  await read(`(async()=>{
    const clipboardData=new DataTransfer()
    const blob=await new Promise(resolve=>pages.querySelector('canvas').toBlob(resolve))
    clipboardData.items.add(new File([blob],'image.png',{type:'image/png'}))
    text.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}))
  })()`)
  await until('!loadingImages&&pictures.length===1')
  await read("clearAttachments();changed()")
  await read("Array.from(pages.querySelectorAll('button')).find(b=>b.textContent==='下一节').click()")
  await page(2)
  await read("$('fold').click()")
  await until('!dirty&&!saving')
  await open()
  assert.ok(await read("panel.hidden"))
  await read("$('books').click()")
  assert.deepEqual(await page(2),second)
  await until('!dirty&&!saving')
}