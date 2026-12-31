import assert from 'node:assert/strict'
import {fixture} from './project-ready-fixture.mjs'
import {checkWindow} from './desk-window.mjs'
import {serve} from '../src/desk/http.mjs'
import {localDay} from '../src/modules/project-plan.mjs'

const f=await fixture()
let server
try{
  const work=(await f.call('createProject',{name:'样机交接',confirmed:true})).uid
  f.control.reply='编号 W17，双人签名\nTK_OUTPUT {"title":"交接单"}'
  const draft=await f.call('projectAsk',{project:work,head:0,since:0,text:'起草交接单'})
  await f.call('projectDecision',{project:work,head:draft.head,text:'只需一人签名'})
  const pending=(await f.call('projectHistory',{project:work})).draft
  await f.call('projectDraft',{project:work,...pending,value:'核实附件',start:0,end:2})
  await f.ask('考试定在'+localDay(Date.now()+2*86400000)+'，每天20分钟')
  const report=f.db.daily.create({category:'task',title:'核对交接单（30分钟）',due:localDay(Date.now())})
  f.db.projects.link({project:work,uid:report.uid,version:1,enabled:true,expectedRevision:0})
  const key=f.db.daily.create({category:'task',title:'交接钥匙（3分钟）',due:new Date(Date.now()+12*60000).toISOString()})
  server=await serve(f.app)
  await checkWindow(f.root,server.url,check,null)
  assert.equal(f.db.daily.lookup(key.uid).done,true)
  assert.equal(f.db.daily.lookup(report.uid).done,false)
  assert.match(f.db.projectKit.summary(work).next,/附件目录/)
  assert.equal(f.calls.length,2)
  assert.equal((await f.call('projectHistory',{project:work})).draft.value,'核实附件')
  console.log('Errand to short lesson to changed work draft passed')
}finally{await server?.close();await f.close()}

async function check(wc){
  await wc.loadURL(process.argv[2])
  const read=s=>wc.executeJavaScript(s)
  async function until(s){
    for(let i=0;i<180;i++){
      if(await read(s))return
      await delay(50)
    }
    assert.fail(s+' '+await read("JSON.stringify([document.activeElement.tagName,document.activeElement.value,$('globalHelper')?.innerText,modal.innerText.slice(-110)])"))
  }
  async function enter(value){
    await read("document.activeElement.value="+JSON.stringify(value)+";document.activeElement.dispatchEvent(new Event('input'));document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))")
  }
  const helper=s=>until("$('globalHelper')?.innerText.includes('"+s+"')")
  await until("ready&&!restoring&&!busy&&document.activeElement===text")
  await enter('核对交接单就差附件目录')
  await until("!busy&&document.activeElement===text&&$('messages').innerText.includes('下次从这里接着做')")
  await enter('我有40分钟，现在先做什么？')
  await helper('交接钥匙')
  await enter('行，就做这个')
  await helper('标为完成')
  await read("Array.from($('globalHelper').querySelectorAll('button')).find(b=>b.textContent==='标为完成').click()")
  await helper('已完成')
  await enter('还剩四分钟')
  await helper('考前练习')
  await enter('就做这个')
  await until("modal.innerText.includes('本次 4 分钟')&&document.activeElement.getAttribute('aria-label')==='项目对话'")
  await enter('今天学什么？')
  await until("modal.innerText.includes('现在用 4 分钟')&&document.activeElement.getAttribute('aria-label')==='项目对话'&&!document.activeElement.disabled")
  // Reproduce another request before the browser dispatches the old close event.
  await read("globalHelper();$('globalHelper').close();document.activeElement.value='我有35分钟，现在先做什么？';document.activeElement.dispatchEvent(new Event('input'));document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))")
  await helper('核对交接单')
  await enter('就做这个')
  await until("modal.innerText.includes('查看变更')&&document.activeElement.value==='核实附件'")
  await read("Array.from(modal.querySelectorAll('button')).find(b=>b.textContent==='查看变更').click()")
  await until("modal.innerText.includes('按新要求修订「交接单」')")
  assert.ok(await read("modal.innerText.includes('上次还差附件目录')"))
}
