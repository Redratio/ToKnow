let projectHint=''
let projectOrigin
let currentProjectId,previousProjectId
function forgetProjectNavigation(){
  currentProjectId=previousProjectId=undefined
}
function subjectHint(value){
  return /^(?:我)?(?:最近|以后)?(?:可能|打算|想|准备)?(?:要)?(?:准备|备考|学习|学)([\p{L}\d +#.-]{2,60})(?:[，,。！？?!]|$)/u.exec(value.trim())?.[1]?.trim()??''
}
function projectCommand(value,projectAction=false){
  const s=value.trim()
  if(/^(?:切回去|切回来|(?:回到|切回|返回|继续)(?:刚才的?|上一个)项目)[。！!]?$/.test(s))return {back:true,last:true,resume:true}
  const create=/^(?:请)?(?:帮我)?(?:就把这个|把这个|那就|就)?(?:正式)?(?:(?:新建|创建|建立|建)(?:一个|个)?项目|立项|建项)(?:[：:\s]*(?:「([^」]+)」|([^，。！？?!、\n]+?)))?[。！!]?$/u.exec(s)
  if(create&&!/(?:吗|么|呢|如何|怎么)[。！!]?$/.test(s))return {create:(create[1]??create[2]??'').trim()}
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
// Serialize writes per project. The database revision also protects against
// a different window editing while this one is waiting for a response.
function draftWriter(project,initial,warn){
  let {revision,epoch}=initial
  let saved={value:initial.value??'',start:initial.start??0,end:initial.end??0}
  let local=saved,timer,pending,blocked=false,conflict=false
  const writer={
    get data(){return local},
    matches(draft){return revision===draft.revision&&epoch===draft.epoch},
    bookChanged(result){
      if(epoch===result.previous&&result.epoch===epoch+1&&!writer.unsaved)epoch=result.epoch
    },
    onWarning(handler){warn=handler},
    get revision(){return conflict||blocked||saved!==local?undefined:revision},
    change(next,immediate){
      if(local.value!==next.value||local.start!==next.start||local.end!==next.end){
        local=next
        clearTimeout(timer)
        timer=setTimeout(flush,350)
      }
      if(immediate)return flush()
    },
    sent(version){
      if(version!==undefined){
        revision=version
        saved=local={value:'',start:0,end:0}
      }else writer.change({value:'',start:0,end:0},true)
    },
    flush,
    get unsaved(){return conflict||blocked||saved!==local}
  }
  function flush(){
    clearTimeout(timer)
    if(pending)return pending
    if(conflict||saved===local||paused||projectDrafts.get(project)!==writer)return
    pending=(async()=>{
      while(local!==saved&&!paused&&projectDrafts.get(project)===writer){
        const data=local
        const r=await api('projectDraft',{project,revision,epoch,...data})
        if(r.status==='conflict'){
          conflict=true
          warn('草稿或权限已变化，已暂停保存。',true)
          break
        }
        if(r.revision==null)throw Error()
        revision=r.revision
        saved=data
        blocked=r.status==='blocked'
        if(blocked)warn('这段输入仅保留在当前窗口。')
      }
    })().catch(()=>warn('草稿尚未保存到本机，请在关闭前保留文字。')).finally(()=>{pending=null})
    return pending
  }
  return writer
}
// The same dialog can host many project views before it closes. Register a
// single listener and release each saved writer without retaining those views.
function releaseProjectDrafts(){
  if(modal.open){
    modal.addEventListener('close',releaseProjectDrafts,{once:true})
    return
  }
  forgetProjectNavigation()
  for(const [project,writer] of projectDrafts){
    writer.onWarning(()=>{})
    Promise.resolve(writer.flush()).then(()=>{
      if(!writer.unsaved&&projectDrafts.get(project)===writer)projectDrafts.delete(project)
    })
  }
}
window.addEventListener('pagehide',()=>{for(const writer of projectDrafts.values())writer.flush()})
window.addEventListener('visibilitychange',()=>{
  if(document.hidden)for(const writer of projectDrafts.values())writer.flush()
})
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
function proposeProject(name,command,onCreated){
  if(paused||review||busy)return
  const [label,input]=field('项目名称','text',name)
  const origin=command!==undefined&&name===projectHint&&projectOrigin
  const explanation='只建立独立项目，不添加资料或提醒。'
  const info=node('small',explanation)
  const context=node('details'),share=node('input'),consent=node('label')
  if(origin){
    share.type='checkbox'
    share.checked=true
    consent.append(share,'允许项目问答参考上一轮探索片段')
    context.append(node('summary','查看引用范围'),node('pre',origin.question+'\n'+origin.reply))
  }
  input.oninput=()=>{info.textContent=explanation;share.checked=false}
  const save=button('创建并进入',create,'primary')
  input.maxLength=120
  input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();create()}}
  open('新建项目',label,...(origin?[consent,context]:[]),info,save)
  input.focus()
  async function create(){
    const title=input.value.trim()
    if(!title||title.length>120){info.textContent='请填写不超过 120 字的名称。';return}
    if(save.disabled||paused||review)return
    save.disabled=input.disabled=true
    try{
      const r=await api('createProject',{name:title,confirmed:true,...(origin&&share.checked?{exploration:origin.uid}:{})})
      if(!modal.open||!save.isConnected||paused)return
      if(r.status==='duplicate'){
        info.replaceChildren('已有同名独立项目。',button('查看已有项目',()=>showProjects({name:title,resume:true},command!==undefined,true)))
        return
      }
      if(r.status!=='saved'){info.textContent=share.checked?'片段当前不可用，可取消引用再试。':'当前无法建项，请核对记录权限。';return}
      projectHint=''
      projectOrigin=null
      if(command!==undefined&&command===text.value){put('');flushDesk()}
      onCreated?.()
      return showProject({name:title,uid:r.uid})
    }catch{info.textContent='未确认创建，请核对名称、隐私限制或本机连接。'}
    finally{save.disabled=input.disabled=false}
  }
}
async function showProjects({name,last,resume}={},command=false,switching=false){
  if(review||paused||busy||modal.open&&!switching)return
  const list=node('div',null,'hits'),more=button('更多项目',()=>load(next))
  let next
  more.hidden=true
  const input=text.value
  open('打开项目',list,more,button('新建项目',()=>proposeProject(name||projectHint,command?input:undefined)))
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
  input.maxLength=16000
  status.setAttribute('role','status')
  input.rows=3
  let head,since,initial,before,revision,editing=false,working=false
  function showPriority(value){
    $('heading').textContent=projectLabel(item)+(value?' · 重点':'')
  }
  const comparison=node('div')
  comparison.setAttribute('role','status')
  comparison.hidden=true
  let jumping=false,writer,composing=false
  function remember(event){
    if(composing||!writer||editing||jumping||paused||!live())return
    writer.view={direction:input.selectionDirection,top:input.scrollTop,left:input.scrollLeft}
    return writer.change({value:input.value,start:input.selectionStart,end:input.selectionEnd},
      !event||event.type==='blur'||!input.value)
  }
  function restore(){
    const draft=writer?.data
    input.value=draft?.value??''
    const view=writer?.view
    if(draft)input.setSelectionRange(draft.start,draft.end,view?.direction)
    if(view){
      input.scrollTop=view.top
      input.scrollLeft=view.left
    }
  }
  function toggleJump(){
    if(working||editing)return
    remember()
    jumping=!jumping
    comparison.hidden=jumping||!comparison.childNodes.length
    jump.dataset.switching=jumping?'yes':''
    jump.textContent=jumping?'返回原稿':'项目'
    carry.disabled=decision.disabled=earlier.disabled=jumping
    send.textContent=jumping?'执行':'发送'
    input.placeholder=jumping?'记到选材，比较线材 · 引用「选材」的波形 · 明天有什么安排？':'在本项目中交流，Enter 发送'
    if(jumping)input.value=''
    else{restore();listIdeas()}
    status.textContent=jumping?(previousProjectId?'原稿已保留。说“切回去”返回上一个项目。':'原稿已保留。可说“新建项目”或“设为重点项目”。'):''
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
  let sessionUntil,focusTask
  jump.resumeAction=r=>{
    focusTask=r.task?{uid:r.task.uid,version:r.task.version}:undefined
    sessionUntil=r.sessionUntil
    focus.replaceChildren(actionView(r,()=>{if(live())focus.replaceChildren(node('small','已完成 · '+r.title))}))
    if(r.review){
      const hint=node('div',r.review.hint,'plain')
      hint.dataset.review=r.review.title
      hint.append(button('查看变更',()=>{
        if(shelf.open)refreshShelf(undefined,true)
        else{openOutputs=true;shelf.open=true}
        shelf.scrollIntoView({block:'nearest'})
      }))
      focus.append(hint)
    }
    focus.hidden=false
    if(r.showKit){
      if(shelf.open)refreshShelf()
      else shelf.open=true
    }
    focus.scrollIntoView({block:'nearest'})
  }
  const origin=node('details')
  origin.hidden=true
  const shelf=node('details'),caption=node('summary','课程与资料'),resources=node('div',null,'hits')
  let openOutputs=false
  shelf.ontoggle=()=>{
    if(shelf.open&&!working)refreshShelf(undefined,openOutputs)
    openOutputs=false
  }
  shelf.append(caption,resources)
  open(projectLabel(item),rule,origin,shelf,ideas,pins.el,earlier,box,focus,input,comparison,status,actions)
  const live=()=>box.isConnected&&modal.open
  let shelfTurn=0
  async function changeStudy(action,data){
    if(working||paused||!live())return
    lock(true)
    try{
      await writer.flush()
      if(!live()||paused)return
      const result=await api(action,{project,...data})
      if(!live())return
      if(result.status!=='saved'){
        status.textContent=result.status==='conflict'?'内容已变更，请重开项目核对。':action==='projectKit'?'请核对权限，检索词只填简短公开主题。':'未更新。请核对教材摘录授权或课程版本。'
        return
      }
      if(action==='projectCourse')revision=result.revision
      else if(action!=='projectPrepare'&&action!=='projectKit')writer.bookChanged(result)
      status.textContent='已更新本项目，未设置通知。'
      resources.replaceChildren()
      refreshShelf()
    }catch{status.textContent='请重新打开核对课程和资料。'}
    finally{if(live())lock(false)}
  }
  function kitView({kit:k,revision}){
    const state={off:'闲时准备',goal:'等待明确目标',complete:'所列待办已完成',ready:'已备好草稿',waiting:'等待空闲',running:'正在准备',quota:'额度保留，稍后再试',failed:'准备未完成',blocked:'准备权限待核对'}
    if(k.draft){
      caption.textContent='已准备 · '+k.draft.next.slice(0,42)
      resources.append(node('strong',k.draft.next),node('small','待核对 · '+k.draft.gap),node('pre',k.draft.starter))
    }else if(k.next){
      caption.textContent='接下来 · '+k.next.slice(0,42)
      resources.append(node('strong',k.next))
    }else if(k.grant)caption.textContent=state[k.state]??'项目资料'
    if(k.goal&&!k.draft)resources.append(node('small','当前目标 · '+k.goal))
    if(k.done)resources.append(node('small','已完成 · '+k.done))
    if(k.missing.length)resources.append(node('small','本机资料暂未定位 · '+k.missing.join('、')))
    if(k.outdated.length)resources.append(node('small','有新版待核对 · '+k.outdated.join('、')))
    if(k.refs.length)publicLinks(resources,k.refs)
    const settings=node('details')
    settings.append(node('summary',state[k.state]??'闲时准备'))
    if(!k.goal&&!k.next)settings.append(node('small','可用“修改约定”说明要做什么。未明确目标时不自动生成。'))
    settings.append(node('small','开启后，模型会收到项目名称、目标、当前约定、关联待办的标题与进度、授权资料标题和检索线索。不会发送草稿箱、笔记或资料正文。'))
    const [label,topic]=field('公开检索词（不填则不联网搜索）','text',k.topic)
    topic.maxLength=60
    const save=enabled=>changeStudy('projectKit',{enabled,revision,grant:k.grant,topic:enabled&&topic.value.trim()||undefined})
    settings.append(label,button(k.grant?'重新准备':'开启项目准备',()=>save(true)))
    if(k.grant)settings.append(button('停止并清除草稿',()=>save(false)))
    resources.append(settings)
  }
  function preparationView(r){
    const {preparation:p,audit}=r
    if(!p)return
    const details=node('details')
    const states={off:'开启闲时准备',waiting:'等待空闲',running:'准备中',quota:'额度保留，稍后再试',
      invalid:'练习未通过检查',failed:'暂未完成',blocked:'课程或权限待核对',ready:'已备好一道题',started:'已开始练习'}
    details.append(node('summary',states[p.state]??'闲时准备'))
    if(p.state==='ready')caption.textContent+=' · 可说“先讲一下”或“继续练习”'
    if(audit?.extra.length)details.append(node('small','大纲关键词未匹配课程名 · '+audit.extra.join('、')))
    if(audit?.hits.length)details.append(node('small','本机匹配 · '+audit.hits.map(h=>h.name+'（'+h.title+' 第 '+h.section+' 节）').join('、')))
    if(audit?.gaps.length)details.append(node('small','当前检索未定位 · '+audit.gaps.join('、')))
    if(audit?.outdated.length)details.append(node('small','版本待核对 · '+audit.outdated.join('、')))
    const exam=p.exam
    if(exam){
      if(exam.clarify.length)details.append(node('small','适用范围待补充 · '+exam.clarify.join('、')))
      if(exam.missing.length)details.append(node('small','尚未核实 · '+exam.missing.map(x=>x==='notice'?'招聘公告':'考试大纲').join('、')))
      publicLinks(details,exam.sources)
    }
    const enable=(year,degree)=>changeStudy('projectPrepare',{enabled:true,revision:r.revision,year,degree})
    if(p.subject){
      details.append(node('small','联网只查公开考试名称和所选范围，备题只发送知识点与教学策略。'))
      const [label,year]=field('考试年份（可选）','text',p.subject.match(/^20\d\d/)?.[0])
      year.maxLength=4
      const degree=node('select')
      degree.setAttribute('aria-label','学历')
      for(const d of ['','本科','硕士','博士','专科','研究生']){
        const option=node('option',d||'学历待定')
        option.value=d
        option.selected=!!d&&p.subject.endsWith(d)
        degree.append(option)
      }
      details.append(label,degree,button(p.enabled?'更新调查范围':'闲时调查并备题',()=>{
        if(year.value&&!/^20\d\d$/.test(year.value)){status.textContent='请填写四位年份，或留空。';return}
        enable(year.value||undefined,degree.value||undefined)
      }))
    }else if(!p.enabled)details.append(button('允许闲时发送知识点与教学策略备题',()=>enable()))
    if(p.enabled)details.append(button('停止并清除准备结果',()=>changeStudy('projectPrepare',{revision:r.revision,enabled:false})))
    resources.append(details)
  }
  function outputView(rows){
    if(!rows?.length)return
    const group=node('details')
    group.append(node('summary','项目成果 · '+rows[0].title))
    for(const r of rows){
      const item=node('details')
      item.append(node('summary',r.title+(r.state==='accepted'?' · 已采用':' · 草稿')))
      item.ontoggle=async()=>{
        if(!item.open||item.children.length>1)return
        try{
          const result=await api('projectOutput',{project,title:r.title})
          if(!live()||paused||!item.isConnected||item.children.length>1)return
          if(!result.items?.length)throw Error()
          for(const [i,v] of result.items.entries()){
            const part=i?node('details'):node('div')
            if(i)part.append(node('summary','较早版本 · '+(v.state==='accepted'?'当时采用':'草稿')+' · '+new Date(v.created).toLocaleString()))
            part.append(node('small','当时的要求 · '+v.prompt),node('div',v.answer,'plain'))
            item.append(part)
          }
          item.append(node('small','可说“采用「'+r.title+'」”或“停用「'+r.title+'」”。'))
        }catch{item.append(node('small','成果已变化，请重开项目核对。'))}
      }
      group.append(item)
    }
    resources.append(group)
  }
  async function refreshShelf(topic,showOutputs=false,retry=true){
    const turn=++shelfTurn
    try{
      const r=await api('projectShelf',{project,topic})
      if(turn!==shelfTurn||!live())return
      if(!r.books){
        resources.replaceChildren()
        focus.querySelector('[data-review]')?.remove()
        if(retry&&(r.status==='changed'||r.status==='busy')){
          setTimeout(()=>{if(live()&&turn===shelfTurn)refreshShelf(topic,showOutputs,false)},500)
          return
        }
        caption.textContent=r.status==='changed'?'资料已更新，展开重新核对':'课程与资料暂不可用'
        return
      }
      const hint=focus.querySelector('[data-review]')
      if(hint&&!r.reviews?.some(row=>row.title===hint.dataset.review&&hint.firstChild?.textContent===row.hint))hint.remove()
      const plan=r.lesson
      const date=plan?.reviewAt?new Date(plan.reviewAt).toLocaleDateString():null
      caption.textContent=r.stale?'课程版本已变化，点此核对':plan?.node?
        (plan.due?'到期复习 · ':'接下来 · ')+plan.node:date?'下次复习 · '+date:
        (r.loose.length||r.candidate?'有可关联的课程或资料':'课程与资料')
      resources.replaceChildren()
      outputView(r.outputs)
      if(showOutputs){
        if(r.outputs?.length)resources.firstElementChild.open=true
        else if(!r.reviews?.length)resources.append(node('small','暂无可复用成果，可在回答后说“把这版保存为「名称」”。'))
      }
      if(r.reviews?.length){
        caption.textContent+=' · 待核对「'+r.reviews[0].title+'」'
        const group=node('details')
        group.append(node('summary','可能需要修改的成果'))
        for(const row of r.reviews){
          group.append(node('div',row.title+' · '+row.hint,'plain'))
          if(!row.wait)for(const action of ['按新要求修订','本次保留原样'])group.append(button(action+'「'+row.title+'」',()=>{
            if(working||editing||jumping||paused||!live())return
            if(input.value||pins.selected()){status.textContent='请先处理当前输入和引用，已保留草稿。';return}
            input.value=action+'「'+row.title+'」'
            submit()
          }))
        }
        group.open=showOutputs
        resources.prepend(group)
      }
      if(r.kit)kitView(r)
      if(r.selected||r.stale){
        resources.append(node('small',r.selected??'旧课程当前不可用'),button('解除课程关联',()=>changeStudy('projectCourse',{revision:r.revision,confirmed:true})))
        if(plan?.schedule){
          const s=plan.schedule
          const left=Math.ceil((sessionUntil-Date.now())/60000)
          const time=s.minutes?'本次约 '+(left>0?Math.min(s.minutes,left):s.minutes)+' 分钟':s.phase==='ended'?'考试日期已过':s.phase==='exam'?'今天考试':s.paused?'当前暂停':'等待复核'
          resources.append(node('small',time+(s.left>0?' · 距考试 '+s.left+' 天':'')+' · 可说“这几天怎么安排”'))
          if(s.left==null)resources.append(node('small','可直接说“考试定在某年某月某日，每天20分钟”'))
        }
        if(plan?.reason)resources.append(node('small',plan.reason))
        if(date)resources.append(node('small',plan.reviewNode+' · '+date+' 再核对'))
        preparationView(r)
      }
      if(r.candidate)resources.append(button('采用课程与进度 · '+r.candidate.scope,()=>{
        const {source,edition}=r.candidate
        changeStudy('projectCourse',{revision:r.revision,source,edition,topic:r.topic,confirmed:true})
      }))
      if(!r.selected&&r.kit?.grant)resources.append(node('small','采用课程会停止并清除项目准备，改为按学习进度备题。'))
      const suggested=(r.kit?.candidates??[]).filter(b=>!r.loose.some(x=>x.uid===b.uid))
      for(const b of [...r.books,...r.loose,...suggested]){
        const {uid,version,revision:expectedRevision,topic}=b
        const add=excerpts=>changeStudy('projectBook',{uid,topic,version,expectedRevision,excerpts,confirmed:true})
        if(suggested.includes(b))resources.append(node('small','可能相关，尚未加入 · '+topic))
        const row=node('div')
        row.append(node('small',b.title+' · 第 '+version+' 版'+(b.latest>version?' · 已有新版':'')))
        if(b.latest){
          const passage=node('div')
          let position=b.reading?.revision??0
          async function read(section,offset){
            if(!live()||paused)return
            try{
              const hit=await api('projectPassage',{project,uid,topic,version,section,offset,expectedRevision:position,linkRevision:expectedRevision})
              if(!hit.quote)throw Error()
              position=hit.revision
              passage.replaceChildren(node('small',hit.heading||'第 '+section+' 节'),node('pre',hit.quote))
              if(hit.nextOffset!=null||hit.nextSection)passage.append(button('下一段',()=>hit.nextOffset!=null?
                read(section,hit.nextOffset):read(hit.nextSection)))
            }catch{passage.textContent='资料或位置有变动，请重新打开核对。'}
          }
          for(const hit of r.kit?.hits??[])if(hit.uid===uid&&hit.topic===topic)
            row.append(button('定位 · '+hit.text,()=>read(hit.section,hit.offset)))
          row.append(button('阅读',()=>read(b.reading?.section??1,b.reading?.offset)),passage)
          row.append(button('移出项目',()=>changeStudy('removeProjectBook',{uid,topic,expectedRevision})))
          row.append(button(b.excerpts?'停止模型摘录':'允许本项目模型摘录',()=>add(!b.excerpts)))
        }else row.append(button('加入 · 仅本机',()=>add(false)),button('加入并允许模型摘录',()=>add(true)))
        resources.append(row)
      }
      const [label,query]=field('按主题查找资料','text',r.topic)
      const search=()=>{if(query.value.trim())refreshShelf(query.value.trim())}
      query.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();search()}}
      resources.append(label,button('查找',search))
    }catch{if(live()&&turn===shelfTurn)caption.textContent='课程与资料暂不可用'}
  }
  function warnDraft(message,compare=false){
    if(!live())return
    if(!compare){status.textContent=message;return}
    comparison.hidden=jumping
    const available=()=>live()&&!paused&&!working&&!editing&&!jumping&&!composing
    const readVersion=async control=>{
      if(!available()||!control.isConnected)return
      const controls=comparison.querySelectorAll('button')
      for(const b of controls)b.disabled=true
      let result
      try{result=await api('projectHistory',{project})}
      catch{ /* Preserve local text on a failed or unreadable comparison. */ }
      finally{for(const b of controls)b.disabled=false}
      if(!available()||!control.isConnected)return
      const draft=result?.draft
      if(!draft||draft.revision&&draft.value===undefined){
        warnDraft('无法核对已存草稿，当前输入已保留。',true)
        return
      }
      return draft
    }
    comparison.replaceChildren(node('small',message),button('比较草稿',async event=>{
      const other=await readVersion(event.currentTarget)
      if(!other)return
      const choose=async(keepLocal,control)=>{
        const original=input.value
        const latest=await readVersion(control)
        if(!latest)return
        if(original!==input.value||latest.revision!==other.revision||latest.epoch!==other.epoch){
          warnDraft('草稿或权限已变化，输入已保留，请重新比较。',true)
          return
        }
        writer=draftWriter(project,latest,warnDraft)
        projectDrafts.set(project,writer)
        status.textContent=''
        comparison.replaceChildren()
        comparison.hidden=true
        if(keepLocal)await remember()
        else restore()
        if(live())input.focus()
      }
      comparison.replaceChildren(node('small','本机已保存的版本'),node('pre',other.value||'（空）'),
        button('用已存版替换输入',e=>choose(false,e.currentTarget)),button('用当前输入覆盖已存版',e=>choose(true,e.currentTarget)))
    }))
  }
  modal.addEventListener('close',releaseProjectDrafts,{once:true})
  function render(r){
    const line=node('article')
    if(r.kind==='decision')line.append(node('small',r.prompt?'已确认约定 · '+r.prompt:'已清除约定'))
    else line.append(node('div',r.prompt,'mine'),node('div',r.answer,'plain'))
    if(r.outputTitle)line.append(node('small',({draft:'草稿',accepted:'当时采用',retired:'已停用'})[r.outputState]+' · '+r.outputTitle))
    if(r.proposed)line.append(node('small','当时提取的线索 · '+r.proposed))
    if(r.route){
      const route=node('details')
      route.append(node('summary','查看课程路线 · '+r.route.scope))
      for(const n of r.route.nodes)route.append(node('div',n.name+(n.requires.length?' · 先学 '+n.requires.join('、'):'')))
      route.append(button('用作本项目课程',()=>changeStudy('projectCourse',{proposal:r.uid,revision,confirmed:true})))
      line.append(route)
    }
    if(r.skill){
      const note=node('small','练习 · '+r.skill+' ')
      const ignore=button('不计入学习',async()=>{
        ignore.disabled=true
        try{
          const result=await api('ignorePractice',{project,uid:r.uid})
          if(result.status!=='saved')throw Error()
          note.textContent='已从学习判断中移除，保留原文。'
          revision=result.revision
          await refreshShelf()
        }catch{ignore.disabled=false;status.textContent='未确认移除，请重新打开核对。'}
      })
      note.append(ignore)
      line.append(note)
    }
    return line
  }
  async function load(cursor){
    lock(true)
    const prior=projectDrafts.get(project)
    if(!cursor)await prior?.flush()
    const r=await api('projectHistory',{project,before:cursor})
    if(!live())return
    if(!r.items){box.replaceChildren();status.textContent='当前项目不可用，请重新打开。';return}
    if(!cursor){
      if(currentProjectId!==project){
        previousProjectId=currentProjectId
        currentProjectId=project
      }
      item={uid:project,name:r.name,workspace:r.workspace}
      head=since=initial=r.head
      revision=r.revision
      showPriority(r.priority)
      rule.textContent=r.decision?'当前约定 · '+r.decision:'仅使用本项目资料'
      if(r.exploration){
        const {uid,revision:expectedRevision,version,question,reply}=r.exploration
        origin.hidden=false
        origin.append(node('summary','建项前的讨论'),node('pre',question+'\n'+reply),button('停止引用',async()=>{
          try{
            const result=await api('detachExploration',{project,uid,expectedRevision,version})
            if(result.status!=='saved')throw Error()
            origin.replaceChildren()
            origin.hidden=true
            status.textContent='不再引用这段探索，已有问答保留。'
          }catch{status.textContent='未确认停止引用，请重开项目核对。'}
        }))
      }
      carry.hidden=!r.items.length
      status.textContent='原文保存在项目内。旧对话默认仅供你查看。'
      if(resume&&r.items.length)setCarry()
      writer=prior?.unsaved?prior:draftWriter(project,r.draft,warnDraft)
      // Never apply an earlier viewport to another window's revised draft.
      if(writer===prior)writer.onWarning(warnDraft)
      else if(prior?.matches(r.draft))writer.view=prior.view
      projectDrafts.set(project,writer)
      if(writer.unsaved)warnDraft('当前窗口有未同步草稿。',true)
      restore()
    }
    const height=box.scrollHeight
    for(const row of r.items)box.prepend(render(row))
    before=r.before;earlier.hidden=!before
    box.scrollTop=box.scrollHeight-height
    lock(false);input.focus()
    if(!cursor)refreshShelf()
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
    if(!editing&&/^(?:打开|看看|查看)?项目成果[。！!]?$/u.test(prompt)){
      if(jumping)toggleJump()
      else{input.value='';remember()}
      if(shelf.open)return refreshShelf(undefined,true)
      openOutputs=true
      shelf.open=true
      return
    }
    if(!editing&&/^(?:(?:打开|查看)?(?:项目资料库?|课程与资料|复习安排|项目准备)|看看准备|准备得怎么样了?)[。！!？?]?$/u.test(prompt)){
      if(jumping)toggleJump()
      else{input.value='';remember()}
      shelf.open=true
      return refreshShelf()
    }
    if(intent?.back){
      if(!previousProjectId){status.textContent='这个窗口还没有可返回的项目。未发送。';return}
      if(!jumping){input.value='';await remember()}
      if(live()&&previousProjectId&&!paused)return showProject({uid:previousProjectId,name:'正在返回…'},true)
      return
    }
    if(intent?.create!==undefined){
      return proposeProject(intent.create,undefined,()=>{
        if(!jumping)writer.change({value:'',start:0,end:0},true)
      })
    }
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
      if(!jumping){input.value='';await remember()}
      return showProjects(intent,false,true)
    }
    if(jumping){status.textContent='例如“记到选材，比较线材”或“继续选材项目”。未发送。';return}
    lock(true)
    status.textContent=editing?'正在保存…':'正在处理本项目的问题…'
    try{
      if(!editing)await writer.flush()
      if(!live()||paused)return
      const r=await api(editing?'projectDecision':'projectAsk',{project,head,text:prompt,...(editing?{}:{since,sessionUntil,focusTask,citation:pins.selected(),draftRevision:writer.revision})})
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
        refreshShelf()
      }else{
        pins.clear()
        if(r.limitsChanged||sessionUntil<=Date.now()){
          sessionUntil=undefined
          focus.querySelector('[data-slot]')?.remove()
        }
        box.append(render({prompt,answer:r.text,skill:r.skill,uid:r.uid,route:r.route,outputTitle:r.outputTitle,outputState:r.outputState}))
        if(r.feedback?.quote)box.lastElementChild.append(node('small','待核实 · '+r.feedback.quote+'。可说“确认进度”或“撤销进度”。'))
        if(r.feedback?.uid&&r.feedback.uid===focusTask?.uid){
          focusTask={uid:r.feedback.uid,version:r.feedback.version}
          focus.replaceChildren(node('small',r.text))
        }else focusTask=undefined
        if(r.skill||r.prepared||r.planned||r.outputTitle||r.checked||r.feedback)refreshShelf()
        input.value=''
        writer.sent(r.draftRevision)
        status.textContent=r.part==='primer'?'可说“继续练习”':r.part==='solution'?'已查看解析':r.prepared?'已使用预备题 · 可说“提示”或“查看解析”':r.archive==='saved'?'已保存到本项目':'本轮未保存'
      }
      box.scrollTop=box.scrollHeight
    }catch{status.textContent='处理未完成，请重新打开核对，输入已保留。'}
    finally{if(live()){lock(false);input.focus()}}
  }
  // Selection changes during composition also contain the unconfirmed candidate.
  input.addEventListener('compositionstart',()=>{composing=true})
  input.addEventListener('compositionend',()=>{composing=false;remember()})
  input.oninput=input.onselect=input.onblur=remember
  input.onscroll=input.onselectionchange=remember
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
