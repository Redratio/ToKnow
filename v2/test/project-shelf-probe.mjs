import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {checkWindow} from './desk-window.mjs'
import {serve} from '../src/desk/http.mjs'
import {operation} from '../src/modules/approval.mjs'

const f=trial()
let server
try{
  const topic='电路'
  const course={scope:'模拟电路课程',sources:[],nodes:[{name:'串联电阻'},{name:'电流计算',requires:['串联电阻']}]}
  const result=f.db.save(operation({topic,course,expectedVersion:0,basis:'self_report',assistance:'unknown',
    attempt:'尝试学习',nextExercise:'模拟练习'}))
  assert.equal(result.status,'saved')
  f.db.library.put({key:'demo',title:'模拟教材',source:'隔离测试',format:'markdown',
    body:'# 串联电阻\n本机标记 K17\n# 求电流\n后续标记 B23',topics:[topic],share:false})
  f.control.reply='模拟交接记录 T38\nTK_OUTPUT {"title":"交接记录"}'
  server=await serve(f.app)
  await checkWindow(f.root,server.url,check,null)
  assert.equal(f.calls.length,2)
  assert.equal(f.db.projectStudy.forProject(f.a).node,'串联电阻')
  assert.equal(f.db.projectStudy.forProject(f.b),undefined)
  assert.equal(f.db.projectMemory.history({project:f.a}).draft.value,'保留草稿并继续')
  assert.equal(f.db.projects.open({uid:f.a}).resume.section,2)
  assert.equal(f.db.projects.forAssistant(f.a).list({}).items.length,0)
  console.log('Project course, local reading, permissions and draft passed')
}finally{await server?.close();await f.close()}

async function check(wc){
  await wc.loadURL(process.argv[2])
  const read=s=>wc.executeJavaScript(s)
  async function until(s){
    for(let i=0;i<180;i++){
      if(await read(s))return
      await delay(50)
    }
    assert.fail(s+' '+await read('modal.innerText.slice(-300)'))
  }
  async function click(label){
    const target=`Array.from(content.querySelectorAll('button,summary')).find(b=>b.textContent.includes(${JSON.stringify(label)})&&!b.disabled)`
    await until('!!('+target+')')
    await read(target+'.click()')
  }
  await until("ready&&!restoring&&!$('projects').hidden")
  await read("$('projects').click()")
  await click('模拟备考 / 电路')
  await until("content.innerText.includes('有可关联的课程或资料')")
  async function send(value){
    await read("var entry=content.querySelector('textarea');entry.value="+JSON.stringify(value)+";entry.dispatchEvent(new Event('input'))")
    await read("Array.from(content.querySelectorAll('button')).find(b=>b.textContent==='发送').click()")
    await until("!entry.value&&!entry.disabled")
  }
  await send('起草交接记录')
  await until("content.innerText.includes('草稿 · 交接记录')")
  await send('采用这版')
  await send('项目成果')
  await until("content.innerText.includes('交接记录 · 已采用')")
  await click('交接记录 · 已采用')
  await until("content.innerText.includes('当时的要求 · 起草交接记录')")
  await click('修改约定')
  await read("entry.value='交接记录必须注明日期'")
  await click('确认替换')
  await until("content.innerText.includes('待核对「交接记录」')")
  await send('项目成果')
  await until("content.innerText.includes('按新要求修订「交接记录」')")
  await click('按新要求修订「交接记录」')
  await until("!entry.value&&!entry.disabled&&!content.innerText.includes('待核对「交接记录」')")
  await click('闲时准备')
  await click('开启项目准备')
  await until("content.innerText.includes('等待空闲')")
  await read("Array.from(content.querySelectorAll('summary')).find(x=>x.textContent==='等待空闲'&&x.closest('details').parentElement.closest('details')).click()")
  await click('停止并清除草稿')
  await until("content.innerText.includes('闲时准备')")
  await click('采用课程与进度')
  await until("content.innerText.includes('接下来 · 串联电阻')")
  await read("var courseInput=content.querySelector('textarea');courseInput.value='每天20分钟，今天只有8分钟';courseInput.dispatchEvent(new Event('input'))")
  await read("Array.from(content.querySelectorAll('button')).find(b=>b.textContent==='发送').click()")
  await until("content.innerText.includes('已更新本课程安排')&&content.innerText.includes('本次约 5 分钟')&&!courseInput.value")
  await read("courseInput.value='这几天怎么安排？';courseInput.dispatchEvent(new Event('input'))")
  await read("Array.from(content.querySelectorAll('button')).find(b=>b.textContent==='发送').click()")
  await until("content.innerText.includes('若已通过串联电阻')&&!courseInput.value")
  await click('开启闲时准备')
  await click('允许闲时发送知识点与教学策略备题')
  await click('等待空闲')
  await click('停止并清除准备结果')
  await until("content.innerText.includes('开启闲时准备')")
  await read("courseInput.value='保留草稿';courseInput.dispatchEvent(new Event('input'))")
  await click('加入 · 仅本机')
  await click('阅读')
  await until("content.innerText.includes('本机标记 K17')")
  await click('下一段')
  await until("content.innerText.includes('后续标记 B23')")
  await read("courseInput.value+='并继续';courseInput.dispatchEvent(new Event('input'));courseInput.focus();courseInput.blur()")
  await until("!projectDrafts.get($('projectJump').dataset.project).unsaved")
}
