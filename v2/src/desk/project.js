function projectCommand(value){
  const s=value.trim()
  if(/^(?:项目概览|打开项目|查看项目)[。！!]?$/.test(s))return {}
  const match=/^(?:打开|继续|进入)项目\s*(?:「([^」]+)」|【([^】]+)】|[：:\s]*([^，。！？、\n]+))[。！!]?$/.exec(s)
  if(match)return {name:(match[1]||match[2]||match[3]).trim()}
}
async function showProjects(name,command=false){
  if(review||paused||busy||modal.open)return
  const list=node('div',null,'hits'),more=button('更多项目',()=>load(next))
  let next
  more.hidden=true
  const input=text.value
  open('打开项目',list,more)
  async function load(before){
    more.disabled=true
    const r=await api('projectList',{name,before})
    if(!list.isConnected||!modal.open)return
    if(!r.items?.length){list.append(node('small',name?'未找到这个项目，本次未发送。':'暂无项目。'));return}
    if(name&&r.items.length===1&&(r.items[0].state!=='active'||r.items[0].workspaceState&&r.items[0].workspaceState!=='active')){
      list.append(node('small','项目或所属工作区已暂停或归档。'));return
    }
    if(command&&input===text.value){put('');flushDesk()}
    if(name&&r.items.length===1&&!before&&!r.before)return showProject(r.items[0])
    for(const item of r.items){
      const active=item.state==='active'&&(!item.workspaceState||item.workspaceState==='active')
      const title=(item.workspace??'独立项目')+' / '+item.name
      const date=item.linkedDue
      const label=!active?'已暂停或归档':date?'关联事项截止 '+(date.length===10?date:iso(new Date(date))):''
      const b=button(title+(label?'\n'+label:''),()=>showProject(item))
      b.disabled=!active
      list.append(b)
    }
    next=r.before;more.hidden=!next;more.disabled=false
    if(!before)list.querySelector('button:not(:disabled)')?.focus()
  }
  await load()
}
async function showProject(item){
  const project=item.uid,box=node('div',null,'projectLog'),status=node('small')
  const input=node('textarea'),send=button('发送',submit,'primary')
  const decision=button('修改约定',edit)
  const carry=button('带上近期对话',()=>{since=0;carry.hidden=true;status.textContent='本次打开期间可参考最近三轮，修改约定后从新约定开始。'})
  const earlier=button('更早的记录',()=>load(before))
  const actions=node('div'),rule=node('small')
  actions.append(carry,decision,send)
  input.placeholder='在本项目中交流，Enter 发送'
  input.setAttribute('aria-label','项目对话')
  status.setAttribute('role','status')
  input.rows=3
  let head,since,before,editing=false,working=false
  function lock(v){working=v;for(const b of [earlier,decision,send,carry,input])b.disabled=v}
  lock(true)
  open((item.workspace??'独立项目')+' / '+item.name,rule,earlier,box,input,status,actions)
  const live=()=>box.isConnected&&modal.open
  function render(r){
    const line=node('article')
    if(r.kind==='decision')line.append(node('small',r.prompt?'已确认约定 · '+r.prompt:'已清除约定'))
    else line.append(node('div',r.prompt,'mine'),node('div',r.answer,'plain'))
    return line
  }
  async function load(cursor){
    lock(true)
    const r=await api('projectHistory',{project,before:cursor})
    if(!live())return
    if(!r.items){box.replaceChildren();status.textContent='当前项目不可用，请重新打开。';return}
    if(!cursor){
      head=since=r.head
      rule.textContent=r.decision?'当前约定 · '+r.decision:'仅使用本项目的资料和本次打开后的对话'
      carry.hidden=!r.items.length
      status.textContent='原文保存在项目内。旧对话默认仅供你查看。'
    }
    const height=box.scrollHeight
    for(const row of r.items)box.prepend(render(row))
    before=r.before;earlier.hidden=!before
    box.scrollTop=box.scrollHeight-height
    lock(false);input.focus()
  }
  function edit(){
    if(input.value.trim()&&!editing){status.textContent='请先发送或清空输入，再修改约定。';return}
    editing=!editing
    decision.textContent=editing?'取消修改':'修改约定'
    send.textContent=editing?'确认替换':'发送'
    input.placeholder=editing?'输入新约定，留空可清除旧约定':'在本项目中交流，Enter 发送'
    status.textContent=editing?'仅保留一条当前约定，旧版留在历史中。请点击确认。':''
    input.value='';input.focus()
  }
  async function submit(){
    const prompt=input.value.trim()
    if(working||(!editing&&!prompt))return
    lock(true)
    status.textContent=editing?'正在保存…':'正在处理本项目的问题…'
    try{
      const r=await api(editing?'projectDecision':'projectAsk',{project,head,text:prompt,...(editing?{}:{since})})
      if(!live())return
      if(r.paused){modal.close();await refresh();return}
      if(r.status==='conflict'){status.textContent='项目已变更，输入已保留。请复制后重新打开。';return}
      if(r.status==='busy'){status.textContent='已有任务在处理，请稍后再发。';return}
      if(r.head==null){status.textContent=r.error??'未处理。请核对权限、敏感信息或输入长度。';return}
      head=r.head
      if(editing){
        if(r.status==='saved')box.append(render({kind:'decision',prompt}))
        rule.textContent=prompt?'当前约定 · '+prompt:'暂无约定'
        edit()
      }else{
        box.append(render({prompt,answer:r.text}))
        input.value=''
        status.textContent=r.archive==='saved'?'已保存到本项目':'本轮未保存'
      }
      box.scrollTop=box.scrollHeight
    }catch{status.textContent='处理未完成，请重新打开核对，输入已保留。'}
    finally{if(live()){lock(false);input.focus()}}
  }
  input.onkeydown=e=>{if(!editing&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();submit()}}
  await load()
}
$('projects').onclick=()=>showProjects()
window.addEventListener('keydown',e=>{
  if(e.altKey&&e.code==='KeyP'&&!e.isComposing&&!e.ctrlKey&&!e.metaKey&&!$('projects').hidden){
    e.preventDefault();showProjects()
  }
})
