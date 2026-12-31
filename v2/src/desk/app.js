const $=id=>document.getElementById(id)
const node=(tag,text,cls)=>{const el=document.createElement(tag);if(text!=null) el.textContent=text;if(cls)el.className=cls;return el}
const button=(text,click,cls)=>{const b=node('button',text,cls);b.onclick=click;return b}
const icon=name=>{const i=node('i');i.dataset.lucide=name;return i}
const paint=()=>lucide.createIcons()
const md=window.markdownit({html:false,breaks:true}).disable(['image','link','autolink'])
const key=location.hash.slice(1)||sessionStorage.getItem('desk')
if(key)sessionStorage.setItem('desk',key)
history.replaceState(null,'','/')
function iso(d=new Date()){return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
let day=iso(),study,paused,busy=false,stamp=0,demo=false,review=false
async function api(action,data={}){
  const keepalive=action==='projectDraft'||action==='projectRequest'&&data.action==='projectDraft'
  const r=await fetch('/'+action,{method:'POST',keepalive,headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(data)})
  if(!r.ok) throw Error('本机连接不可用，请重新打开 ToKnow。')
  return r.json()
}
function notice(s=''){$('notice').textContent=s}
let managed=false,presence,hiddenPage=false
let agendaDirty=false,agendaReading=false
async function syncAgenda(){
  if(!agendaDirty||agendaReading||hiddenPage||document.hidden||modal.open||busy||!ready||paused)return
  agendaDirty=false
  agendaReading=true
  const current=stamp
  try{
    const r=await api('agenda',{day})
    if(current!==stamp)return
    if(modal.open||busy){agendaDirty=true;return}
    if(r.paused!==paused)await refresh()
    else drawAgenda(r)
  }catch{ /* The next focus refresh retries without disturbing the draft. */ }
  finally{agendaReading=false;if(agendaDirty)syncAgenda()}
}
document.addEventListener('visibilitychange',syncAgenda)
async function keepOpen(){
  if(!managed||presence||hiddenPage)return
  const controller=new AbortController()
  presence=controller
  try{
    const r=await fetch('/presence',{method:'POST',headers:{Authorization:'Bearer '+key,
      'Content-Type':'application/json'},body:'{}',signal:controller.signal})
    if(!r.ok)throw Error()
    const stream=r.body.getReader()
    // Cover writes between the initial home snapshot and subscription.
    agendaDirty=true;syncAgenda()
    const decoder=new TextDecoder()
    let buffer=''
    for(;;){
      const {done,value}=await stream.read()
      if(done)break
      buffer+=decoder.decode(value,{stream:true})
      const events=buffer.split('\n\n')
      buffer=events.pop()
      if(events.some(e=>e.startsWith('event: agenda'))){agendaDirty=true;syncAgenda()}
    }
  }catch{ /* A navigation closes the connection, too. */ }
  if(presence!==controller)return
  presence=undefined
  if(!hiddenPage)notice('工作区连接已断开，请保留未保存的输入，再从开始菜单打开 ToKnow。')
}
window.addEventListener('pagehide',()=>{
  hiddenPage=true;presence?.abort();presence=undefined
})
window.addEventListener('pageshow',()=>{hiddenPage=false;keepOpen()})
window.onunhandledrejection=e=>{notice(e.reason?.message??'操作未完成。')}
const modal=$('modal'),content=$('content'),text=$('text')
function open(title,...body){
  $('heading').textContent=title
  content.replaceChildren(...body)
  if(!modal.open)modal.showModal()
}
$('close').onclick=()=>modal.close()
modal.addEventListener('close',syncAgenda)
// Native close events are queued. A new dialog may already own the content.
modal.addEventListener('close',()=>{
  if(modal.open)return
  content.replaceChildren()
  if(!busy)text.focus()
})
function confirmAction(title,message,label='确认'){
  return new Promise(resolve=>{
    let yes=false
    open(title,node('pre',message),button(label,()=>{yes=true;modal.close()},'primary'),button('取消',()=>modal.close()))
    modal.addEventListener('close',()=>resolve(yes),{once:true})
  })
}
function field(label,type,value){
  const wrap=node('label',label),input=node('input')
  input.type=type;input.value=value??'';wrap.append(input);return [wrap,input]
}
function status(result){
  return result.error??({conflict:'记录已变化，请重新查看。',skipped:'当前权限不允许这次操作。',duplicate:'已有同样的待办。',invalid_request:'请核对日期或提醒时间。',clarify_reminder:'提醒和截止时间不同，请在对话里说明要改哪一个。',unchanged:'内容没有变化。'})[result.status]??'未保存，请核对内容。'
}
function updateButtons(){
  $('save').hidden=paused||!study?.question||study.needsCheck||hasAttachments()
  $('books').hidden=paused
  $('books').title=study||readingRef?'查看教材':'导入教材'
  $('attach').disabled=busy||restoring
  $('send').disabled=busy||loadingImages||restoring
  $('go').hidden=paused||!study||!!study.question&&!study.prepared
  $('go').firstChild.textContent=study?.prepared?'做备好的题 ':'继续学习 '
  $('check').hidden=paused||!study?.assessed
  for(const id of ['save','pause','go','check','reuse','find']) $(id).disabled=busy
  $('find').hidden=paused
  $('plus').hidden=paused
  for(const id of ['quickTask','completed','jot','backlog']){
    $(id).hidden=paused||review
    $(id).disabled=busy
  }
  if(review){
    for(const id of ['attach','send','save','go','check','reuse','pause','plus'])$(id).hidden=true
    text.readOnly=true
    text.placeholder='恢复核对 · 只读'
    $('books').hidden=paused||!study&&!readingRef
  }
}
let missing=false,checking=false
function connectionHint(){
  const reason=navigator.onLine===false?'当前离线':missing?'未找到 Codex':''
  if(!review&&!demo&&!paused&&!study){
    $('question').textContent=reason?'可以先记下想法、添加待办，或拖入教材在本机阅读。':
      '直接说想做的事。说「我想学…」会按新主题查公开资料，也可以拖入教材。'
  }
  $('help').textContent=review?'不会发送或修改数据':demo?'演示仅支持本机操作':
    reason?reason+(paused?' · 停记中':' · 可记笔记、改日程，稍后手动发送'):
    paused?'停记中 · 发送给模型':'Enter 发送 · Shift + Enter 换行'
}
async function checkConnection(){
  connectionHint()
  if(review||demo||checking)return
  checking=true
  try{missing=(await api('availability')).missing;connectionHint()}
  catch{ /* Sending still performs the authoritative check. */ }
  finally{checking=false}
}
window.addEventListener('online',checkConnection)
window.addEventListener('offline',connectionHint)
async function refresh(agendaOnly=false){
  const turn=++stamp
  const r=await api(agendaOnly?'agenda':'home',{day})
  if(r.managed){managed=true;keepOpen()}
  if(turn!==stamp)return
  if(agendaOnly && paused===r.paused)return drawAgenda(r)
  if(agendaOnly)return refresh()
  $('projects').hidden=!!r.review||!!r.paused
  if(r.paused){projectHint='';projectOrigin=null;forgetProjectNavigation()}
  $('backupNotice').hidden=!r.backupNotice
  $('backupNotice').textContent=r.backupNotice??''
  if(paused!==undefined && paused!==r.paused){
    changePrivacy(r.paused)
    $('messages').replaceChildren()
    $('receipt').replaceChildren()
    content.replaceChildren()
    notice()
  }
  if(paused && !r.paused){clearAttachments();put('')}
  if(ready && !busy && (study?.topic!==r.study?.topic||study?.version!==r.study?.version) &&
    (text.value.trim()||hasAttachments())&&!r.paused){
    conflict=true
    savedLabel('学习进度有变，本窗暂停自动保存。请核对题面后再发送。')
  }
  if(study?.topic!==r.study?.topic){
    anchor=lastPicture=previousTurn=undefined
    $('last').hidden=true;$('last').replaceChildren()
  }
  if(paused!==r.paused || study?.topic!==r.study?.topic)resetReader()
  study=r.study;paused=r.paused;demo=r.demo;review=!!r.review
  text.readOnly=busy||restoring||!paused&&!ready
  drawTray()
  $('sources').replaceChildren()
  sourceLinks($('sources'),study?.sources)
  publicLinks($('sources'),study?.references)
  $('mode').textContent=review?'恢复核对 · 只读':paused?'已停记':demo?'本机演示':'本机记录'
  $('pause').querySelector('span').textContent=paused?'恢复记录':'停记'
  $('pause').setAttribute('aria-label',paused?'恢复记录':'暂停记录')
  $('topic').textContent=paused?'隐私模式':study?.topic??'ToKnow'
  $('title').textContent=paused?'已暂停记录':study?.node??(study?.question?'接着上次的练习':'想从哪里开始？')
  $('question').textContent=paused?'本轮对话仍会发送给模型。恢复记录后再读取本机进度。':
    study?.needsCheck?'这道题的教材依据有变化，继续前请先核对。':
    study?.question??(study?'上次没有留下题面，可以从这个知识点继续。':'可以试着记下想法、添加待办或拖入教材。')
  $('draftBlock').hidden=!study?.draft
  $('draft').textContent=study?.draft??''
  if(review&&paused)$('question').textContent='备份处于停记状态，内容保持隐藏。'
  if(review&&!study&&!paused)$('question').textContent='查看已保存的草稿、教材、历史对话和日程。'
  checkConnection()
  updateButtons()
  drawAgenda(r)
  if(!paused && !ready && !restoring)await restoreDesk()
  syncAgenda()
}
function drawAgenda(r){
  $('carry').hidden=true
  $('carry').replaceChildren()
  const d=new Date(day+'T12:00:00')
  $('number').textContent=day.slice(-2)
  $('weekday').textContent=d.toLocaleDateString('zh-CN',{weekday:'long'})
  $('month').textContent=day.slice(0,7).replace('-',' / ')
  $('day').value=day
  $('items').replaceChildren()
  if(!r.tasks?.length)$('items').append(node('small',paused?'停记期间隐藏日程':'这一天没有未完成的事项。'))
  for(const t of r.tasks??[]){
    const row=node('div',null,'row')
    const done=button('',()=>complete(t))
    done.setAttribute('aria-label','完成 '+t.title);done.append(icon('circle'))
    const label=button(t.title,()=>taskDialog(t),'itemText')
    label.append(node('small',t.description));label.title='修改待办、截止时间和提醒'
    if(review)row.append(node('span',t.title+' · '+t.description))
    else row.append(done,label)
    $('items').append(row)
  }
  paint()
}
async function navigate(value){
  day=value;$('receipt').replaceChildren()
  await refresh(true)
  const current=stamp
  const free=()=>current===stamp&&day===iso()&&ready&&!busy&&!review&&!paused&&!modal.open&&
    !document.hidden&&!document.body.classList.contains('focus')&&$('reader').hidden&&!text.value.trim()&&!hasAttachments()
  if(!free())return
  const {suggestion:t}=await api('agendaOffer')
  if(!t||!free())return
  const box=$('carry')
  const actions=node('div',null,'carryActions')
  actions.append(button('完成',()=>complete(t)))
  if(canPlace(t))actions.append(placeButton(t))
  actions.append(button('略过',()=>{box.hidden=true;box.replaceChildren()}))
  box.replaceChildren(node('small',t.reason),button(t.title,()=>taskDialog(t)),actions)
  box.hidden=false
}
for(const [id,offset] of [['prev',-1],['next',1]])$(id).onclick=()=>{
  const d=new Date(day+'T12:00:00');d.setDate(d.getDate()+offset);navigate(iso(d))
}
$('today').onclick=()=>navigate(iso())
$('calendar').onclick=()=>$('day').showPicker()
$('day').onchange=e=>{if(e.target.value)navigate(e.target.value)}
const canPlace=t=>!t.remindAt&&(!t.due||t.due.length===10)
function placeButton(t){
  const place=button('放到今天',async()=>{
    place.disabled=true
    const today=iso()
    const setDate=(version,day)=>api('reschedule',{uid:t.uid,version,day,reminder:null})
    const r=await setDate(t.version,today)
    if(modal.open&&place.isConnected)modal.close()
    if(r.status==='saved')day=today
    await refresh(true)
    if(paused)return
    const box=$('receipt')
    if(r.status!=='saved'){box.textContent=status(r);return}
    box.replaceChildren('已放到今天 · '+t.title,button('撤销',async()=>{
      const result=await setDate(r.version,t.due??null)
      box.textContent=result.status==='saved'?'已恢复原安排':status(result)
      await refresh(true)
    }))
  })
  place.setAttribute('aria-label','放到今天 '+t.title)
  return place
}
async function complete(t){
  if(t.remindAt && !await confirmAction('完成待办',t.title+'\n将取消提醒。撤销完成不会重新开启提醒。','完成'))return
  return finishTask(t)
}
async function finishTask(t){
  const r=await api('edit',{uid:t.uid,version:t.version,done:true})
  await refresh(true)
  const box=$('receipt')
  if(r.status!=='saved'){box.textContent=status(r);return}
  box.replaceChildren('已完成 · '+t.title,button(t.due?'撤销':'放回今天',async()=>{
    const undo=await reopenTask({...t,version:r.version})
    box.textContent=undo.status==='saved'?'已重新打开':status(undo)
    await refresh(true)
  }))
  return true
}
async function reopenTask(t){
  const date=t.due?.slice(0,10)??iso()
  const result=await api('edit',{uid:t.uid,version:t.version,done:false,...(!t.due?{day:date}:{})})
  if(result.status==='saved')day=date
  return result
}
function taskDialog(item,quick=false){
  const initialDay=quick?iso():day
  const [name,title]=field('待办','text',item?.title??'')
  title.maxLength=180
  const [date,input]=field('截止日期（留空待定）','date',item?item.due?.slice(0,10)??'':initialDay)
  const [clock,time]=field('截止时间（可选）','time',item?.due?.slice(11,16)??'')
  const deadline=node('div',null,'scheduleFields')
  deadline.append(date,clock)
  const undated=button('日期待定',()=>{
    input.value=time.value=''
    describe()
    title.focus()
  })
  deadline.append(undated)
  const label=node('label','提醒'),mode=node('select')
  mode.setAttribute('aria-label','提醒')
  for(const [key,text] of [['none',item?.remindAt?'取消提醒':'不提醒'],['due','截止时提醒'],['custom','另外选时间']]){
    const option=node('option',text)
    option.value=key;mode.append(option)
  }
  mode.value=!item?.remindAt?'none':item.due===item.remindAt?'due':'custom'
  label.append(mode)
  const [on,when]=field('提醒日期','date',item?.remindAt?.slice(0,10)??initialDay)
  const [at,hour]=field('提醒时间','time',item?.remindAt?.slice(11,16)??'')
  const separate=node('div',null,'scheduleFields')
  separate.append(on,at)
  const hint=node('small')
  const error=node('span','','warn')
  error.setAttribute('role','alert')
  function describe(){
    undated.hidden=!input.value||mode.value!=='none'||!!item?.remindAt
    separate.hidden=mode.value!=='custom'
    error.textContent=''
    hint.textContent=mode.value==='custom'?'调整截止时间时，提醒时间保持不变。':mode.value==='due'?'改期时，提醒跟着截止时间移动。':item?.remindAt?'保存后将取消原提醒。':''
    if(mode.value==='custom'&&input.value&&when.value&&hour.value){
      const sameDay=when.value===input.value
      if(sameDay&&hour.value===time.value)hint.textContent='两个时间相同，保存后将按截止时提醒。'
      else if(when.value>input.value||sameDay&&time.value&&hour.value>time.value)hint.textContent='提醒晚于截止时间，请核对。'
    }
    if(mode.value==='none'&&item?.remindAt&&!input.value)hint.textContent='取消提醒后，请给待办选一个截止日期，方便在日程中找到它。'
    if(demo&&mode.value!=='none')hint.textContent+=' 演示仅保存，不会通知。'
    hint.hidden=!hint.textContent
  }
  mode.onchange=()=>{
    if(mode.value==='custom'&&!item?.remindAt&&!hour.value)when.value=input.value||day
    describe()
  }
  for(const control of [input,time,when,hour])control.oninput=describe
  describe()
  const submit=button(item?'保存修改':'添加',async()=>{
    if(!title.value.trim()){error.textContent='请填写待办。';return}
    if(mode.value==='custom'&&(!when.value||!hour.value)){error.textContent='请填完整提醒日期和时间。';return}
    if(mode.value==='due'&&(!input.value||!time.value)){error.textContent='请先设置截止日期和时刻。';return}
    const reminder=mode.value==='custom'?{day:when.value,time:hour.value}:mode.value==='due'?'due':null
    const data={day:input.value||null,time:time.value||undefined,reminder}
    submit.disabled=true
    let r
    try{
      r=item?await api('reschedule',{uid:item.uid,version:item.version,title:title.value,...data}):await api('add',{title:title.value,...data})
    }catch{error.textContent='未能确认保存结果，请刷新日程核对。';return}
    finally{submit.disabled=false}
    if(!submit.isConnected){await refresh(true);return}
    if(r.status==='conflict')await refresh(true)
    const problem={past_reminder:'提醒时间已过，请选择未来的时间。',invalid_time:'该本地时刻不存在，请换个时间。',missing_deadline:'请填写截止日期或保留单独的提醒。'}
    if(problem[r.status]){error.textContent=problem[r.status];return}
    if(r.status!=='saved'){error.textContent=status(r);return}
    modal.close()
    const remindDay=reminder==='due'?data.day:reminder?.day
    if(!quick)day=day===remindDay?day:data.day??remindDay??day
    $('receipt').textContent=r.background==='unavailable'?'已保存，提醒后台未启动。':
      r.remindAt&&demo?'演示已保存，不会通知。':r.remindAt&&r.background==='running'?'已保存，提醒服务运行中。':
      item?.remindAt&&!r.remindAt?'已取消提醒，保留待办。':item?'已修改':'已添加'
    if(!data.day&&!remindDay)$('receipt').textContent='已保存到「逾期与未定」'
    if(quick)notice($('receipt').textContent+' · '+(data.day??remindDay??'日期未定')+' '+title.value.trim())
    await refresh(true)
  },'primary')
  open(item?'调整待办':'添加待办',name,deadline,label,separate,hint,error,submit)
  title.focus()
  title.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)submit.click()}
}
$('plus').onclick=()=>taskDialog()
function quickTask(){
  if(ready&&!busy&&!paused&&!review&&!modal.open)taskDialog(null,true)
}
$('quickTask').onclick=quickTask
$('jot').onclick=()=>{
  if(paused||review||modal.open||busy)return
  const note=node('textarea'),message=node('small','只记笔记，不添加待办或提醒。')
  note.maxLength=1500
  note.setAttribute('aria-label','笔记内容')
  note.placeholder='写下想法…  Ctrl + Enter 保存'
  const save=button('保存笔记',async()=>{
    if(!note.value.trim()){note.focus();return}
    save.disabled=note.readOnly=true
    try{
      const r=await api('note',{text:note.value})
      if(!note.isConnected)return
      if(!['saved','duplicate'].includes(r.status)){message.textContent=status(r);return}
      modal.close()
      notice(r.status==='saved'?'已存到随手记':'随手记里已有这条笔记')
    }catch{message.textContent='保存结果未知，请先查看已有笔记。'}
    finally{save.disabled=note.readOnly=false}
  },'primary')
  const list=node('div'),filter=node('input'),more=button('更早的笔记',()=>load(before))
  filter.type='search';filter.maxLength=180;filter.placeholder='查找笔记'
  filter.setAttribute('aria-label','查找笔记')
  let before,seq=0,timer
  async function load(cursor){
    const id=++seq
    const page=await api('notes',{before:cursor,text:filter.value.trim()||undefined})
    if(!list.isConnected||id!==seq)return
    if(page.paused){modal.close();await refresh();return}
    if(!cursor)list.replaceChildren()
    for(const n of page.items??[]){
      const body=n.detail.startsWith(n.title)?n.detail:[n.title,n.detail].filter(Boolean).join('\n')
      list.append(node('div',body,'noteText'))
    }
    before=page.before
    more.hidden=!before
    if(!before&&!list.childElementCount)list.textContent='没有找到可查看的笔记。'
  }
  const show=button('查看笔记',()=>{
    show.hidden=true
    content.append(filter,list,more);more.hidden=true;filter.focus();load()
  })
  filter.oninput=()=>{seq++;clearTimeout(timer);more.hidden=true;timer=setTimeout(()=>{if(filter.isConnected)load()},220)}
  open('随手记',note,message,save,show)
  note.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.isComposing){e.preventDefault();save.click()}}
  note.focus()
}
$('backlog').onclick=()=>{
  const list=node('div'),more=button('更多待办',load)
  let before
  async function load(){
    more.disabled=true
    const r=await api('backlog',{before})
    if(!list.isConnected)return
    if(r.paused){modal.close();await refresh();return}
    for(const t of r.items){
      const row=node('div',null,'row')
      const label=button(t.title,()=>taskDialog(t),'itemText')
      label.append(node('small',t.due?'原定 '+t.due.slice(0,10):'日期未定'))
      const finish=button('完成',()=>{if(!t.remindAt)modal.close();complete(t)})
      finish.setAttribute('aria-label','完成 '+t.title)
      row.append(label)
      if(canPlace(t))row.append(placeButton(t))
      row.append(finish);list.append(row)
    }
    before=r.before
    more.disabled=false;more.hidden=!before
    if(!before&&!list.childElementCount)list.textContent='没有逾期或未定日期的待办。'
  }
  open('逾期与未定',list,more);load()
}
window.addEventListener('keydown',e=>{
  if(e.isComposing||e.defaultPrevented||$('globalHelper'))return
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
    e.preventDefault()
    search()
    return
  }
  if(e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&e.code==='KeyM'){
    e.preventDefault();$('jot').click()
  }
  if(e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&e.code==='KeyN'){
    e.preventDefault()
    quickTask()
  }
})
$('completed').onclick=()=>{
  const list=node('div'),more=button('更早的记录',load),message=node('small','重新打开不会恢复已取消的提醒。')
  let before
  async function load(){
    more.disabled=true
    const result=await api('completed',{before})
    if(!list.isConnected)return
    if(result.paused){modal.close();await refresh();return}
    for(const t of result.items){
      const row=node('div',null,'row')
      const label=node('span',t.title,'itemText')
      if(t.due)label.append(node('small','截止 '+t.due.slice(0,10)))
      const action=t.due?'重新打开':'放回今天'
      const restore=button(action,async()=>{
        restore.disabled=true
        const r=await reopenTask(t)
        if(r.status==='saved'){
          if(list.isConnected)modal.close()
          $('receipt').textContent='已重新打开 · '+t.title
        }else message.textContent=status(r)
        await refresh(true)
      })
      restore.setAttribute('aria-label',action+' '+t.title)
      row.append(label,restore);list.append(row)
    }
    before=result.before
    more.hidden=!before
    more.disabled=false
    if(!before&&!list.childElementCount)message.textContent='还没有已完成的待办。'
  }
  open('最近完成',message,list,more)
  load()
}
function put(value){text.value=value;text.dispatchEvent(new Event('input'));text.focus()}
$('reuse').onclick=()=>{if(text.value.trim()){notice('输入框里还有内容，请先保存或发送。');return}put(study.draft)}
// Chromium emits input events with provisional IME text before compositionend.
let composing=false
text.addEventListener('compositionstart',()=>{
  if(dirty)flushDesk()
  composing=true
  suggest()
})
text.addEventListener('compositionend',()=>{
  composing=false
  changed()
  suggest(true)
})
text.oninput=()=>{
  text.rows=Math.min(8,Math.max(2,text.value.split('\n').length+Math.floor(text.value.length/55)))
  if(composing)return
  changed()
  suggest(true)
}
$('save').onclick=async()=>{
  if(!text.value.trim()){notice('先写下你的思路。');text.focus();return}
  const attempt=text.value
  const r=await api('draft',{topic:study.topic,version:study.version,question:study.question,attempt})
  if(r.status==='saved'){if(text.value===attempt)put('');notice('已存到本机，下次可以接着写。');await refresh();flushDesk()}
  else notice(status(r))
}
function message(value,mine=false,local=false){
  const block=node('article')
  if(mine || local){block.textContent=value;block.className=mine?'mine':'plain'}
  else block.innerHTML=md.render(value)
  $('messages').append(block);$('feed').scrollTop=$('feed').scrollHeight
  return block
}
async function ask(value,fromInput=false,book,pick){
  if(review)return
  const attached=fromInput&&hasAttachments()
  if(busy||loadingImages||restoring||(!value.trim()&&!attached))return
  if(fromInput&&!paused&&!attached&&nextRequest(value)){
    put('');flushDesk();return globalHelper(value)
  }
  if(fromInput&&!paused&&projectCommand(value)){
    if(attached){notice('请先移除附件，或按 Alt P 打开项目。');return}
    const intent=projectCommand(value)
    if(intent.create!==undefined)return proposeProject(intent.create||projectHint,text.value)
    if(intent.global!==undefined){put('');flushDesk();return globalHelper(intent.global)}
    if(intent.source){notice('请在要放入引用的项目内操作。');return}
    if(intent.note!==undefined)return sendIdea(intent,text,$('notice'))
    return showProjects(intent,true)
  }
  if(paused&&value==='/resume'&&!fromInput&&(text.value.trim()||hasAttachments())&&
    !await confirmAction('恢复记录','恢复后将清空停记中的未发送输入和图片，并接回先前的本机草稿。','清空并恢复'))return
  if(fromInput&&previousTurn&&!value.trim()&&!pictures.length&&!citation){notice('写下想接着问的问题。');return}
  if(attached && demo&&!['/pause','/resume'].includes(value)){notice('演示仅预览，未发送。正式工作区可图文提问。');return}
  const payload=book?{material:book}:attached?attachmentPayload():{}
  busy=true;updateButtons();notice(fromInput&&semanticPending&&!demo?'正在核对指代并准备回答…':'正在处理…')
  if(book||!study&&!paused&&!demo&&/^我想(?:学|备考)/.test(value))notice('正在准备学习起点，可能需要一两分钟…')
  const change=['/pause','/resume'].includes(value)
  const sent=change?null:message(value,true)
  if(attached)showSent(sent)
  if(fromInput)text.readOnly=true
  let finished=false
  try {
    if(saving)await pendingSave
    // Pressing Enter can beat the debounced checkpoint. Keep the same privacy
    // and revision checks as autosave before waiting for a model or approval.
    if((fromInput||book)&&!change&&dirty)await flushDesk(true)
    if(!change&&navigator.onLine===false&&!demo){
      sent?.remove()
      notice('当前离线，未发送。可继续阅读、查历史或改日程。联网后请手动发送。')
      return
    }
    const submitted=fromInput&&ready&&!paused&&!conflict&&!change?cursor():undefined
    const request={text:value,...payload,submitted,...(study?{topic:study.topic,version:study.version}:{})}
    if(submitted||book){
      request.requestId=crypto.randomUUID()
      sessionStorage.setItem('pendingTurn',request.requestId)
    }
    if(fromInput&&omitRecall)request.skipRecall=true
    else if(fromInput&&!attached&&pick)request.pick=pick
    else if(fromInput&&!attached)request.previewed=previewed
    let r=await api('ask',request)
    if(r.recall){
      const decision=await chooseRecall(r.recall)
      if(!decision){sessionStorage.removeItem('pendingTurn');sent?.remove();notice('未发送，输入已保留。');return}
      r=await api('ask',{...request,...decision})
    }
    while(r.approval){
      const {id,message}=r.approval
      const yes=await confirmAction('请核对本次操作',message,'允许这一次')
      r=await api('answer',{id,yes})
    }
    sessionStorage.removeItem('pendingTurn')
    if(r.error||r.recall){sent?.remove();notice(r.error??'依据已变，请重新核对。');return}
    finished=true
    projectHint=fromInput&&!attached&&!r.once&&!r.privateMode&&r.archive==='saved'?subjectHint(value):''
    projectOrigin=projectHint&&r.uid&&!r.sources?.length&&!r.used&&!r.profileRefs?.length?{uid:r.uid,question:value.slice(0,220),reply:r.text.slice(0,480)}:null
    if(r.checkpointRevision!=null)revision=r.checkpointRevision
    if(r.used&&sent)sent.append(node('small','\n'+(r.used.reason==='语义接续'?'语义接续':'已接续')+' · '+r.used.label+(r.used.book?' · '+r.used.book:'')))
    if(r.local&&(attached||r.text?.includes('未发送')))sent?.remove()
    else if(fromInput){put('');if(attached)clearAttachments()}
    if(r.uid&&!r.keepLesson){
      anchor=r.uid
      if(payload.images?.length)lastPicture=anchor
      $('last').hidden=true
      $('last').replaceChildren()
      changed()
    }
    if(change||r.privateMode!==paused&&!r.once)$('messages').replaceChildren()
    if(!change){
      const reply=message(r.text,false,r.local)
      sourceLinks(reply,r.sources)
      if(r.investigation){
        if(r.investigation.sources.length)publicLinks(reply,r.investigation.sources)
        else reply.append(node('small','本轮没有可核对的公开来源。'))
      }
      profileLinks(reply,r)
    }
    notice(r.once?'本轮未记录':!r.local&&!r.privateMode&&!['saved','duplicate'].includes(r.archive)?'本轮原文未归档。':'')
    await refresh()
    if(book&&study?.topic===book.topic&&!paused)await readSection(book)
    if(payload.material && r.local && paused && !change)notice('停记期间无法引用教材，本轮未发送。')
  } catch {
    if(!finished)sent?.remove()
    notice('本机连接中断。请先保留未存草稿，服务仍在时刷新可接回确认，已退出时请重新打开 ToKnow。')
  } finally {busy=false;text.readOnly=false;updateButtons();text.focus();flushDesk();suggest();syncAgenda()}
}
$('send').onclick=()=>ask(text.value,true)
text.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('send').click()}}
$('pause').onclick=()=>ask(paused?'/resume':'/pause')
$('go').onclick=()=>ask(study.prepared?'做备好的题':'继续学习')
$('check').onclick=()=>ask('上次怎么判的？')
$('focus').onclick=()=>{
  if(!$('reader').hidden){foldReader();return}
  const focus=document.body.classList.toggle('focus')
  $('focus').querySelector('span').textContent=focus?'展开日程':'专注'
  $('focus').title=focus?'展开日程':'收起日程'
  if(!matchMedia('(max-width:740px)').matches)text.focus()
}
function search(){
  if(paused||busy||modal.open)return
  const [label,input]=field('在已记录的对话中查找','search','')
  input.placeholder='搜原话、图中文字或外观，如蓝色表格'
  const hits=node('div',null,'hits')
  let seq=0
  async function run(before){
    const id=++seq
    hits.replaceChildren()
    const page=await (input.value.trim()?api('search',{text:input.value,before}):api('recent',{before}))
    if(id!==seq)return
    if(!page.items?.length)hits.textContent='没有找到可查看的原话。'
    for(const h of page.items??[]){
      const result=button((h.count?'[图] ':'')+h.snippet,async()=>{
      const r=await api('read',{uid:h.uid})
      if(r.user==null){hits.textContent='原文当前不可用。';return}
      hits.replaceChildren(button('← 返回结果',()=>run(before)),node('small','我'),node('pre',r.user))
      for(const [index,digest] of (r.images??[]).entries()){
        const view=button('查看原图 '+(index+1),async()=>{
          const img=await api('image',{uid:h.uid,digest})
          if(!img.url){view.textContent='原图当前不可用';return}
          view.replaceWith(picture(img.url))
        })
        hits.append(view)
      }
      if(r.assistant)hits.append(node('small','ToKnow'),node('pre',r.assistant))
      if(!review&&r.reusable)hits.append(button('带上这轮继续问',()=>{modal.close();selectPrevious(r)}))
      })
      result.prepend(node('small',new Date(h.recordedAt).toLocaleString('zh-CN')))
      hits.append(result)
      if(h.digest)previewImage(result,{uid:h.uid,digest:h.digest})
    }
    if(page.before)hits.append(button('更多结果',()=>run(page.before)))
  }
  if(review)open('历史对话',label,hits)
  else open('历史对话',label,button('核对个人档案',()=>profileReview()),recallSettings(),hits)
  input.focus();run()
  let timer
  input.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>run(),200)}
}
$('find').onclick=search
window.addEventListener('focus',()=>{if(!busy&&!modal.open)refresh()})
window.addEventListener('beforeunload',e=>{if(dirty||saving||busy||loadingImages||previousTurn||(paused||conflict||unsaved)&&(text.value.trim()||hasAttachments())){e.preventDefault();e.returnValue=true}})
