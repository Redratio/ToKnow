function projectCommand(value,projectAction=false){
  const s=value.trim()
  const global=/^全局(?:助手)?(?:[，,：:\s]+(.+))?[。！!]?$/u.exec(s)
  if(global)return {global:global[1]??''}
  const source=/^(?:引用|借用|查看原文)[：:\s]*(?:「([^」]+)」|([^，,：:的\n]+?))(?:项目)?(?:[，,：:的]\s*(.+))?$/u.exec(s)
  if(source&&(projectAction||source[1]||s.includes('项目')||/[，,：:]/.test(s)))return {source:(source[1]||source[2]).trim(),keyword:source[3]?.trim()}
  const fuzzy=/^(?:帮我)?(?:找找|找一下|找|回到|接着做|继续)(?:上次|之前|那个|刚才)(.{2,90}?)(?:的)?(?:那个)?(?:项目|工作区)[。！!？?]?$/u.exec(s)
  if(fuzzy)return {name:fuzzy[1],resume:true}
  const recall=/^(?:上次|之前|刚才)(.{2,64}?)(?:的)?那个(?:项目)?[，, ]+(?:接着来|继续|接着做|继续做|打开看看)[。！!？?]?$/u.exec(s)
  if(recall)return {name:recall[1],resume:true}
  const idea=/^(?:帮我)?(?:记到|记在|存到)(?:项目[：:\s]*)?(?:「([^」]+)」|【([^】]+)】|([^，,：:\n]+?))\s*[，,：:]\s*([\s\S]*)$/.exec(s)
  if(idea)return {name:(idea[1]||idea[2]||idea[3]).trim(),note:idea[4].trim()}
  if(/^(?:继续|接着做|回到)(?:上次|刚才|之前)的?项目[。！!]?$/.test(s))return {last:true,resume:true}
  if(/^(?:项目概览|打开项目|查看项目)[。！!]?$/.test(s))return {}
  const match=/^(打开|继续|进入|回到|切到|接着做)(?:项目[：:\s]*(?:「([^」]+)」|【([^】]+)】|([^，。！？、\n]+))|「([^」]+)」(?:项目)?|([^，。！？、\n]+?)项目)[。！!]?$/.exec(s)
  if(match)return {name:match.slice(2).find(Boolean).trim(),resume:/继续|回到|接着做/.test(match[1])}
}
const projectLabel=item=>(item.workspace??'独立项目')+' / '+item.name
const isActiveProject=item=>item.state==='active'&&(!item.workspaceState||item.workspaceState==='active')
const pendingIdeas=new WeakSet()
const projectDrafts=new Map()
async function sendIdea(intent,field,out,restoreDraft){
  if(pendingIdeas.has(field)||paused||review)return
  const original=field.value,main=field===text
  const valid=()=>!paused&&out.isConnected&&field.value===original&&(main||field.closest('dialog')?.open)
  const message=s=>{out.textContent=s}
  if(!intent.note||!intent.name){message('请写明项目和想法，例如“记到选材，比较两种线材”。');return}
  const requestId=crypto.randomUUID()
  async function save(item){
    if(!valid()||pendingIdeas.has(field))return
    pendingIdeas.add(field)
    try{
      message('正在记录…')
      const project=item.uid
      const r=await api('projectNote',{project,revision:item.revision,text:intent.note,requestId})
      if(!valid())return
      if(r.status!=='saved'){message('项目或权限已变化，未写入。');return}
      if(main){put('');flushDesk()}else{field.value='';field.dispatchEvent(new Event('input'))}
      const reopen=restoreDraft?.()
      field.focus()
      message('已记到 '+projectLabel(item)+' · ')
      const undo=button('撤回',async()=>{
        undo.disabled=true
        try{
          const r=await api('withdrawNote',{project,requestId})
          if(!undo.isConnected)return
          if(r.status!=='withdrawn'){message('请到目标项目核对记录。');return}
          reopen?.()
          message('已撤回')
          if(!field.value&&!paused){
            if(main)put(original)
            else{field.value=original;field.dispatchEvent(new Event('input'))}
            field.focus()
          }
        }catch{message('撤回未确认，请到目标项目核对。')}
      })
      out.append(undo)
    }catch{if(valid())message('未确认保存，请核对项目记录、权限或输入长度。')}
    finally{pendingIdeas.delete(field)}
  }
  async function choose(before){
    if(!valid())return
    try{
      const r=await api('projectList',{name:intent.name,before})
      if(!valid())return
      if(!r.items?.length&&!before){
        const hints=await api('projectHints',{text:intent.name})
        if(!valid())return
        if(hints.items?.length){
          message('没有完全同名的项目，确认记到哪里？')
          for(const item of hints.items)out.append(button(projectLabel(item),()=>save(item)))
          return
        }
      }
      if(!r.items?.length){message('找不到这个项目，未发送也未新建。');return}
      if(!before&&!r.before&&r.items.length===1&&isActiveProject(r.items[0]))return save(r.items[0])
      message('记到哪个项目？')
      for(const item of r.items){
        const b=button(projectLabel(item),()=>save(item))
        b.disabled=!isActiveProject(item)
        out.append(b)
      }
      if(r.before)out.append(button('更多',()=>choose(r.before)))
    }catch{message('无法查找目标项目，未发送。')}
  }
  await choose()
}
async function showProjects({name,last,resume}={},command=false,switching=false){
  if(review||paused||busy||modal.open&&!switching)return
  const list=node('div',null,'hits'),more=button('更多项目',()=>load(next))
  let next
  more.hidden=true
  const input=text.value
  open('打开项目',list,more)
  async function load(before){
    more.disabled=true
    let r
    try{
      r=last?await api('lastProject'):await api('projectList',{name,before})
      if(name&&!before&&!r.items?.length&&modal.open&&list.isConnected){
        const pending=node('small','正在查找相近的项目…')
        list.append(pending)
        try{r=await api('projectHints',{text:name})}finally{pending.remove()}
      }
    }
    catch{list.append(node('small','无法打开项目，未发送。'));return}
    if(!list.isConnected||!modal.open)return
    if(!r.items?.length){list.append(node('small',last?'上次的项目不可用，未切换到其他项目。':name?'未找到这个项目，本次未发送。':'暂无项目。'));return}
    if(name&&r.items.length===1&&(r.items[0].state!=='active'||r.items[0].workspaceState&&r.items[0].workspaceState!=='active')){
      list.append(node('small','项目或所属工作区已暂停或归档。'));return
    }
    if(r.suggested)list.append(node('small',r.expanded?'按近义词找到以下项目，请选择。':'可能是以下项目，请选择。'))
    function choose(item){
      if(command&&input===text.value){put('');flushDesk()}
      return showProject(item,resume)
    }
    if(!r.suggested&&(name||last)&&r.items.length===1&&!before&&!r.before)return choose(r.items[0])
    for(const item of r.items){
      const active=isActiveProject(item)
      const title=projectLabel(item)+(item.priority?' · 重点':'')
      const date=item.linkedDue
      const label=!active?'已暂停或归档':date?'关联事项截止 '+(date.length===10?date:iso(new Date(date))):''
      const b=button(title+(item.clue?' · 匹配 '+item.clue:'')+(label?'\n'+label:''),()=>choose(item))
      b.disabled=!active
      list.append(b)
    }
    next=r.before;more.hidden=!next;more.disabled=false
    if(!before)list.querySelector('button:not(:disabled)')?.focus()
  }
  await load()
}
async function showProject(item,resume=false,action){
  const project=item.uid,box=node('div',null,'projectLog'),status=node('small')
  const input=node('textarea'),send=button('发送',submit,'primary')
  const decision=button('修改约定',edit)
  const carry=button('带上近期对话',()=>{resume=!resume;setCarry()})
  function setCarry(){
    since=resume?0:initial
    carry.textContent=resume?'不带旧对话':'带上近期对话'
    status.textContent=resume?'已接续本项目最近三轮以内的对话，修改约定前的内容除外。':'旧对话仅供你查看。'
  }
  const earlier=button('更早的记录',()=>load(before))
  const actions=node('div'),rule=node('small')
  const jump=button('项目',toggleJump)
  jump.id='projectJump'
  jump.dataset.project=project
  jump.title='切换、插记、引用 · Alt P　全局助手 · Alt G'
  actions.append(jump,carry,decision,send)
  input.placeholder='在本项目中交流，Enter 发送'
  input.setAttribute('aria-label','项目对话')
  status.setAttribute('role','status')
  input.rows=3
  let head,since,initial,before,revision,editing=false,working=false
  function showPriority(value){
    $('heading').textContent=projectLabel(item)+(value?' · 重点':'')
  }
  let jumping=false
  function remember(){
    if(editing||jumping||paused||!live())return
    if(!input.value)projectDrafts.delete(project)
    else projectDrafts.set(project,{value:input.value,start:input.selectionStart,end:input.selectionEnd})
  }
  function restore(){
    const draft=projectDrafts.get(project)
    input.value=draft?.value??''
    if(draft)input.setSelectionRange(draft.start,draft.end)
  }
  function toggleJump(){
    if(working||editing)return
    remember()
    jumping=!jumping
    jump.dataset.switching=jumping?'yes':''
    jump.textContent=jumping?'返回原稿':'项目'
    carry.disabled=decision.disabled=earlier.disabled=jumping
    send.textContent=jumping?'执行':'发送'
    input.placeholder=jumping?'记到选材，比较线材 · 引用「选材」的波形 · 明天有什么安排？':'在本项目中交流，Enter 发送'
    if(jumping)input.value=''
    else{restore();listIdeas()}
    status.textContent=jumping?'原稿已保留。可说“设为重点项目”，或按 Alt G 问全局助手。':''
    input.focus()
  }
  function lock(v){working=v;for(const b of [earlier,decision,send,carry,input,jump])b.disabled=v}
  lock(true)
  const ideas=node('details'),ideaList=node('div',null,'hits')
  ideas.hidden=true
  ideas.append(node('summary','项目想法 · 仅本机'),ideaList)
  async function listIdeas(before){
    const r=await api('projectNotes',{project,before})
    if(!live()||!r.items)return
    ideas.hidden=!r.items.length&&!before
    if(!before)ideaList.replaceChildren()
    for(const entry of r.items)ideaList.append(node('div',entry.body,'plain'))
    if(r.before){
      const more=button('更早的想法',()=>{more.remove();listIdeas(r.before)})
      ideaList.append(more)
    }
  }
  const pins=sourcePanel(project,input)
  const focus=node('div')
  focus.hidden=true
  jump.resumeAction=r=>{
    focus.replaceChildren(actionView(r))
    focus.hidden=false
    focus.scrollIntoView({block:'nearest'})
  }
  open(projectLabel(item),rule,ideas,pins.el,earlier,box,focus,input,status,actions)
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
      head=since=initial=r.head
      revision=r.revision
      showPriority(r.priority)
      rule.textContent=r.decision?'当前约定 · '+r.decision:'仅使用本项目资料'
      carry.hidden=!r.items.length
      status.textContent='原文保存在项目内。旧对话默认仅供你查看。'
      if(resume&&r.items.length)setCarry()
      restore()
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
    jump.disabled=editing
    decision.textContent=editing?'取消修改':'修改约定'
    send.textContent=editing?'确认替换':'发送'
    input.placeholder=editing?'输入新约定，留空可清除旧约定':'在本项目中交流，Enter 发送'
    status.textContent=editing?'仅保留一条当前约定，旧版留在历史中。请点击确认。':''
    input.value='';input.focus()
  }
  async function submit(){
    const prompt=input.value.trim()
    if(working||(!editing&&!prompt))return
    if(!editing&&/^(?:把这个项目|将这个项目)?(?:设为重点项目|设为重点|取消重点|恢复普通优先级)[。！!]?$/.test(prompt)){
      const priority=prompt.includes('设为')
      lock(true)
      try{
        const r=await api('projectPriority',{project,revision,priority})
        if(!live())return
        if(!r.revision){status.textContent='项目已变更，请重新打开核对。';return}
        revision=r.revision
        showPriority(r.priority)
        if(jumping)toggleJump()
        else{input.value='';remember()}
        status.textContent=priority?'已设为重点。说“取消重点”可恢复。':'已恢复普通优先级。'
      }catch{status.textContent='未确认更新，请重开项目核对。'}
      finally{if(live()){lock(false);input.focus()}}
      return
    }
    const intent=!editing&&projectCommand(prompt,jumping)
    if(intent?.global!==undefined||!editing&&(globalDay(prompt)||nextRequest(prompt))){
      const query=intent?.global??prompt
      if(jumping)toggleJump()
      else{input.value='';remember()}
      return globalHelper(query)
    }
    if(intent?.source){
      if(jumping)toggleJump()
      else{input.value='';remember()}
      return pins.search(intent)
    }
    if(intent?.note!==undefined)return sendIdea(intent,input,status,()=>{
      if(!jumping)return
      toggleJump()
      return ()=>{if(!jumping&&!editing&&!working)toggleJump()}
    })
    if(intent){
      if(!jumping)projectDrafts.delete(project)
      return showProjects(intent,false,true)
    }
    if(jumping){status.textContent='例如“记到选材，比较线材”或“继续选材项目”。未发送。';return}
    lock(true)
    status.textContent=editing?'正在保存…':'正在处理本项目的问题…'
    try{
      const r=await api(editing?'projectDecision':'projectAsk',{project,head,text:prompt,...(editing?{}:{since,citation:pins.selected()})})
      if(!live())return
      if(r.paused){modal.close();await refresh();return}
      if(r.status==='conflict'){status.textContent=editing?'项目已变更，请重新打开并核对约定。':'项目已变更，重新打开后可继续编辑草稿。';return}
      if(r.status==='busy'){status.textContent='已有任务在处理，请稍后再发。';return}
      if(r.head==null){status.textContent=r.error??'未处理。请核对权限、敏感信息或输入长度。';return}
      head=r.head
      if(editing){
        if(r.status==='saved')box.append(render({kind:'decision',prompt}))
        rule.textContent=prompt?'当前约定 · '+prompt:'暂无约定'
        edit()
      }else{
        pins.clear()
        box.append(render({prompt,answer:r.text}))
        input.value=''
        projectDrafts.delete(project)
        status.textContent=r.archive==='saved'?'已保存到本项目':'本轮未保存'
      }
      box.scrollTop=box.scrollHeight
    }catch{status.textContent='处理未完成，请重新打开核对，输入已保留。'}
    finally{if(live()){lock(false);input.focus()}}
  }
  input.oninput=input.onselect=input.onblur=remember
  input.onkeydown=e=>{if(!editing&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();submit()}}
  await Promise.all([load(),listIdeas(),pins.load()])
  if(action&&live()&&!working)jump.resumeAction(action)
}
$('projects').onclick=()=>showProjects()
window.addEventListener('keydown',e=>{
  if(e.altKey&&e.code==='KeyP'&&!e.isComposing&&!e.ctrlKey&&!e.metaKey&&!$('projects').hidden&&!$('globalHelper')){
    e.preventDefault()
    if(modal.open)$('projectJump')?.click()
    else showProjects()
  }
})
