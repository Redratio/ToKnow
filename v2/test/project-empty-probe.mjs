import assert from 'node:assert/strict'
import {checkWindow} from './desk-window.mjs'
import {trial} from './project-flow.mjs'
import {desk} from '../src/desk/service.mjs'
import {serve} from '../src/desk/http.mjs'

const live=process.argv[2]==='--use-subscription'
const f=trial({empty:true})
let server
try{
  assert.equal(f.db.projectMemory.exists(),false)
  const app=live?desk(f.root):f.app
  server=await serve(app)
  await checkWindow(f.root,server.url,check,{live,course:live&&process.argv.includes('--course')},live?600000:60000)
  const rows=(await f.call('projectList',{})).items
  assert.equal(rows.length,2)
  assert.equal(f.db.recent({kind:'daily'}).items.length,0)
  if(!live){
    assert.equal(f.calls.length,4)
    assert.ok(f.calls[1].context.includes('先聊聊'))
    assert.ok(!f.calls[2].context.includes('先聊聊'))
    assert.ok(!f.calls[2].context.includes('电工类'))
    assert.ok(!f.calls[3].context.includes('相册'))
    assert.ok(f.calls[3].context.includes('串联'))
  }
  console.log('Empty workspace journey passed')
}finally{
  await server?.close()
  await f.close()
}

async function check(wc,{live,course}){
  await wc.loadURL(process.argv[2])
  const read=s=>wc.executeJavaScript(s)
  async function until(s){
    for(let i=0;i<(live&&(s.includes('!busy')||s.includes('textarea:not'))?2500:300);i++){
      if(await read(s))return
      await delay(50)
    }
    assert.fail(s+' '+await read("[busy,restoring,text.value,$('notice').innerText,modal.innerText].join(' ').slice(-230)"))
  }
  async function type(selector,value,send=true){
    await read(`{const el=${selector};el.focus();el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('input'));`+
      (send?"el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))":"")+'}')
  }
  const box="modal.querySelector('textarea')"
  const readyProject="modal.open&&modal.querySelector('textarea:not(:disabled)')"
  const create="Array.from(content.querySelectorAll('button')).find(b=>b.textContent==='创建并进入')"
  async function confirm(name){
    await until("modal.open&&$('heading').textContent==='新建项目'")
    assert.equal(await read("content.querySelector('input').value"),name)
    await read(create+'.click()')
    await until(readyProject+"&&$('heading').textContent.includes("+JSON.stringify(name)+")")
  }
  async function ask(value){
    const count=await read("content.querySelectorAll('article').length")
    await type(box,value)
    await until(readyProject)
    const result=await read("Array.from(content.querySelectorAll('article')).map(a=>a.innerText)")
    assert.equal(result.length,count+1,await read("modal.innerText.slice(-220)"))
    if(live)console.log(result.at(-1).slice(-190))
  }
  await until("ready&&!restoring&&!busy&&!text.readOnly&&!$('send').disabled&&!$('projects').hidden")
  const topic='国家电网二批电工类考试'
  await type('text','我可能要准备'+topic+'，先聊聊，暂时不建计划。只回复一句。')
  await until("!busy&&text.value===''")
  if(live)console.log(await read("$('messages').innerText.slice(-120)"))
  assert.equal(await read("(async()=>(await api('projectList')).items.length)()"),0)
  await type('text','那就正式建项')
  await until('modal.open')
  await read('modal.requestClose()')
  await until("!modal.open&&!content.childNodes.length")
  assert.equal(await read("text.value"),'那就正式建项')
  assert.equal(await read("(async()=>(await api('projectList')).items.length)()"),0)
  await read("$('send').click()")
  await confirm(topic)
  await until("content.innerText.includes('建项前的讨论')")
  if(course){
    await ask('给我安排两步学习路线，先串联电阻再用欧姆定律求电流，后者依赖前者。只列路线，暂不出题。')
    await read("content.querySelector('article details').open=true")
    await read("Array.from(content.querySelectorAll('button')).find(b=>b.textContent==='用作本项目课程').click()")
    await until("content.innerText.includes('接下来 · ')")
  }
  await ask('只用一句话出一道两个电阻串联求总电阻的练习，分别用 2 和 3 欧，不给答案。')
  await type(box,'我的思路是',false)
  await read("$('projectJump').click()")
  await type(box,'新建项目「老街相册」')
  await confirm('老街相册')
  await ask('给相册起一个四字标题，只说标题。')
  await type(box,'切回去')
  await until(readyProject+"&&$('heading').textContent.includes('电工类')")
  assert.equal(await read(box+'.value'),'我的思路是')
  await ask('我的思路是同一电流下电压相加，所以是 5 欧。用一句话判题，复述题中两个数。')
  if(live){
    const reply=await read("Array.from(content.querySelectorAll('article')).at(-1).querySelector('.plain').textContent")
    assert.match(reply,/2|二|两/)
    assert.match(reply,/3|三/)
    assert.ok(await read("content.innerText.includes('不计入学习')"),'missing assessment')
    await ask('接下来练什么？根据之前的表现给我一道题，不给解答。')
  }
  await read("Array.from(content.querySelectorAll('details')).find(d=>d.querySelector('summary')?.textContent==='建项前的讨论').open=true")
  await read("Array.from(content.querySelectorAll('button')).find(b=>b.textContent==='停止引用').click()")
  await until("!content.innerText.includes('建项前的讨论')")
}
