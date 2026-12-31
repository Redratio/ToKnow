// Run the desktop form in an isolated process. Never configure system notifications.
import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {serve} from '../src/desk/http.mjs'
import {checkWindow} from './desk-window.mjs'

const original=process.env.TZ
const f=trial()
let server
try{
  process.env.TZ='Australia/Lord_Howe'
  server=await serve(f.app)
  await checkWindow(f.root,server.url,check,'2030-10-06')
  const {tasks}=await f.call('agenda',{day:'2030-10-06'})
  assert.equal(tasks.length,1)
  assert.equal(tasks[0].due,'2030-10-06T02:30:00+11:00')
  assert.equal(tasks[0].remindAt,null)
  assert.equal(f.calls.length,0)
  console.log('Desktop calendar gap and reminder-free edit passed')
}finally{
  if(original===undefined)delete process.env.TZ
  else process.env.TZ=original
  await server?.close()
  await f.close()
}

async function check(wc,day){
  await wc.loadURL(process.argv[2])
  const read=s=>wc.executeJavaScript(s)
  async function until(condition){
    for(let i=0;i<120;i++){
      if(await read(condition))return
      await delay(50)
    }
    assert.fail(condition)
  }
  await until('ready&&!restoring&&!text.readOnly')
  await read(`$('day').value='${day}';$('day').dispatchEvent(new Event('change'))`)
  await until(`$('number').textContent==='06'&&$('month').textContent.includes('2030')`)
  await read("$('plus').click()")
  await until("modal.open")
  const set=(type,value)=>read(`{
    const el=modal.querySelector('input[type="${type}"]')
    el.value='${value}'
    el.dispatchEvent(new Event('input'))
  }`)
  await set('text','核对时钟')
  await set('time','02:15')
  await read("modal.querySelector('.primary').click()")
  await until("modal.innerText.includes('该本地时刻不存在')")
  assert.ok(await read("modal.open&&!$('items').innerText.includes('核对时钟')"))
  await set('time','02:30')
  await read("modal.querySelector('.primary').click()")
  await until("!modal.open&&$('items').innerText.includes('核对时钟')")
  // The previous dialog's close event can arrive after a new view opens.
  await read("taskDialog();modal.close();$('items').querySelector('.itemText').click()")
  await delay(100)
  await until('modal.open')
  assert.ok(await read("!!modal.querySelector('input[type=text]')"))
  await set('text','核对钟表')
  await read("modal.querySelector('.primary').click()")
  await until("!modal.open&&$('items').innerText.includes('核对钟表')")
}
