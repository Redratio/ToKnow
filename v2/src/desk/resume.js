// One local checkpoint per workspace. Attachment bytes travel once per selection.
let ready=false,restoring=false,dirty=false,saving=false,revision=0,serial=0,privacyGeneration=0
let anchor,lastPicture,readingRef,previousTurn,saveTimer,conflict=false,unsaved=false,pendingSave
const checkpoint=$('checkpoint')
function savedLabel(label,action){
  checkpoint.hidden=!label
  checkpoint.replaceChildren(label||'')
  if(action)checkpoint.append(action)
}
function changePrivacy(){
  projectWindow.reset(true)
  projectDrafts.clear()
  $('globalHelper')?.close()
  omitRecall=false;previewed=undefined
  ++privacyGeneration
  clearTimeout(saveTimer)
  ready=dirty=restoring=conflict=unsaved=false
  anchor=lastPicture=readingRef=previousTurn=undefined
  $('last').replaceChildren();$('last').hidden=true
  savedLabel()
}
function changed(){
  if(review||!ready||paused||restoring||conflict)return
  dirty=true;serial++
  savedLabel('正在保存到本机…')
  clearTimeout(saveTimer)
  saveTimer=setTimeout(flushDesk,500)
}
function eraseDraft(){
  if(busy||loadingImages)return
  put('');clearAttachments();changed();flushDesk()
}
function flushDesk(beforeSend=false){
  if(saving)return pendingSave
  pendingSave=saveDesk(beforeSend===true)
  return pendingSave
}
function cursor(){
  return {revision,picture:lastPicture,reader:readingRef,folded:panel.hidden}
}
async function saveDesk(beforeSend){
  clearTimeout(saveTimer)
  if(composing||!ready||paused||!dirty||saving||restoring||conflict||(busy&&!beforeSend)||loadingImages)return
  const seq=serial,epoch=privacyGeneration,snapshot=[...pictures]
  const body={...cursor(),text:text.value,omitRecall,topic:study?.topic,version:study?.version,anchor,
    citation:citation?locator(citation):undefined,
    images:snapshot.map(p=>p.digest?{digest:p.digest}:{url:p.url})}
  saving=true
  try{
    const r=await api('checkpoint',body)
    if(epoch!==privacyGeneration)return
    if(r.status==='conflict'){
      conflict=true
      savedLabel('另一个窗口已更新草稿。本窗未覆盖，请先复制文字或发送。')
      return
    }
    if(!['saved','blocked'].includes(r.status))throw Error()
    revision=r.revision
    snapshot.forEach((p,i)=>{p.digest=r.images[i]})
    if(seq!==serial)return
    dirty=false
    unsaved=r.status==='blocked'
    if(unsaved)savedLabel('此输入未保存到本机。')
    else if(body.text||snapshot.length||body.citation)savedLabel('草稿已存本机',button('清除',eraseDraft))
    else savedLabel()
  }catch{
    savedLabel('本机接续未保存。',button('重试',flushDesk))
  }finally{
    saving=false
    if(seq!==serial&&dirty)flushDesk()
  }
}
function selectPrevious(r){
  if(busy||paused)return
  previousTurn=r
  drawTray();text.focus()
  notice('下次发送会带上所选问答和题图。长问答各截取最多 8000 字。')
}
function showLast(last,pic){
  const box=$('last')
  box.replaceChildren();box.hidden=!last&&!pic
  if(box.hidden)return
  for(const r of [last,pic].filter(Boolean)){
    const row=node('div',null,'past')
    const title=r===last?'上次 · '+(r.user.split('\n请用 read_material 核对所选段落')[0]||'题图'):'之前的题图'
    const preview=button(title,async()=>{
      const full=await api('read',{uid:r.uid})
      if(full.user==null||paused){row.remove();notice('原话当前不可用。');return}
      const parts=[node('pre',full.user),node('pre',full.assistant)]
      if(!review&&full.reusable)parts.push(button('带上这轮继续问',()=>{modal.close();selectPrevious(full)},'primary'))
      open('上次的对话',...parts)
    },'preview')
    preview.title='查看原话'
    row.append(preview)
    for(const digest of r.images){
      const holder=node('span','读取题图…')
      row.append(holder)
      api('image',{uid:r.uid,digest}).then(img=>{
        if(img.url)holder.replaceWith(thumbnail(img.url))
        else holder.textContent='原图不可用'
      }).catch(()=>{holder.textContent='原图不可用'})
    }
    if(!review&&r.reusable)row.append(button(r===last?'带上这轮继续问':'带上题图所在轮',()=>selectPrevious(r),'source'))
    box.append(row)
  }
}
async function restoreDesk(){
  restoring=true
  const epoch=privacyGeneration
  text.readOnly=true;$('attach').disabled=true
  try{
    const r=await api('restore')
    if(epoch!==privacyGeneration||r.paused)return
    revision=r.revision
    if(r.restricted){savedLabel('先前的草稿当前无权打开。');conflict=true;return}
    const d=r.draft
    if(!d)return
    function applyDraft(same){
      if(epoch!==privacyGeneration)return
      omitRecall=!!d.omitRecall
      pictures=d.images
      citation=same?d.citation:undefined
      put(d.text);drawTray()
      anchor=r.last?.uid;lastPicture=r.picture?.uid??(r.last?.images.length?anchor:undefined)
      showLast(r.last,r.picture)
      if(d.text||pictures.length||citation)savedLabel('已接回上次的草稿',review?null:button('清除',eraseDraft))
      else savedLabel()
      if(r.unavailable)notice('部分教材已不可用，没有自动替换为其他版本。')
    }
    if(d.topic!==study?.topic || d.version!==study?.version){
      if(review){applyDraft(false);savedLabel('此草稿属于先前的进度。');return}
      if(!d.text&&!d.images.length&&!d.citation)return
      conflict=true
      savedLabel('学习进度已变。',button('查看上次草稿',()=>{
        open('上次未发送的思路',node('small',d.topic||'日常对话'),node('pre',d.text),
          ...d.images.map(p=>picture(p.url)),button('替换输入框并接着写',()=>{
            modal.close();conflict=false;applyDraft(false);changed()
          }),button('舍弃旧草稿',()=>{modal.close();conflict=false;savedLabel();changed()}))
      }))
      return
    }
    applyDraft(true)
    $('feed').scrollTop=0
    if(d.reader){
      if(d.folded)readingRef=d.reader
      else await readSection(d.reader)
    }
  }catch{
    conflict=true
    savedLabel('未能恢复本机内容，请刷新重试。')
  }finally{
    if(epoch===privacyGeneration){restoring=false;ready=true;text.readOnly=false;updateButtons();suggest()}
  }
}
let suggestionSeq=0,suggestionTimer,omitRecall=false,previewed,semanticPending=false
function setOmission(value){
  omitRecall=value
  suggest();changed();flushDesk()
}
function suggest(edited=false){
  const id=++suggestionSeq,box=$('suggestion')
  clearTimeout(suggestionTimer)
  previewed=undefined
  semanticPending=false
  if(edited&&!text.value.trim())omitRecall=false
  box.hidden=true
  if(composing||review||!ready||paused||restoring||busy||hasAttachments()||!text.value.trim()||projectCommand(text.value)||nextRequest(text.value))return
  if(omitRecall){
    box.replaceChildren(node('span','本次不带历史'),button('恢复',()=>setOmission(false)))
    box.hidden=false
    return
  }
  suggestionTimer=setTimeout(async()=>{
    const plan=await api('suggest',{text:text.value,topic:study?.topic,version:study?.version,submitted:cursor()}).catch(()=>null)
    if(id!==suggestionSeq||busy||!plan)return
    previewed=plan.auto?plan.choices[0].id:''
    if(plan.publicTopic){
      box.replaceChildren(node('span','发送时查公开资料 · '+plan.publicTopic),button('本次不联网',()=>{
        if(id!==suggestionSeq||busy)return
        put(text.value.trimEnd()+'，本次不要联网查资料。')
      }))
      box.hidden=false
      return
    }
    if(!plan.choices?.length&&!plan.pending)return
    const first=plan.choices?.[0]
    semanticPending=plan.mode==='smart'&&!plan.auto&&!first?.preview&&!plan.notes
    let label
    if(semanticPending)label=demo?'演示只查本机，未调用语义模型':'本机匹配不确定，发送时尝试语义接续'
    else if(plan.choices.length>1)label='找到几处相近内容，发送前会请你选择'
    else if(first.preview)label=(plan.auto?'将接续 · ':'发送前核对 · ')+first.reason
    else label=(plan.auto?'将接续 · ':'待确认 · ')+first.label+(first.book?' · '+first.book:'')
    const span=node('span',label)
    span.title=first?first.reason+' · '+label:label
    const inline=plan.inline&&!demo
    const actions=[]
    if(inline){
      const send=button('接续并发送',()=>{
        if(id===suggestionSeq&&!busy&&!paused&&!hasAttachments())ask(text.value,true,undefined,first.id)
      })
      send.title='把这段历史交给当前模型，仅限这一次'
      actions.push(send)
    }
    box.replaceChildren(span,...actions,button('这次不用',()=>setOmission(true)))
    box.hidden=false
  },350)
}
function chooseRecall(plan){
  return new Promise(resolve=>{
    let result
    const group=node('div',null,'hits recallChoices')
    const finish=choice=>{result=choice;modal.close()}
    for(const c of plan.choices){
      const date=c.when?new Date(c.when).toLocaleString('zh-CN')+' · ':''
      const b=button(c.label+(c.book?'\n'+c.book:''),()=>finish({pick:c.id}))
      b.prepend(node('small',date+c.reason))
      group.append(b)
      if(c.preview)previewImage(b,c.preview)
        if(c.prediction)rejectButton(group,b,c.prediction)
    }
    const many=plan.choices.length>1,first=plan.choices[0]
    const children=[node('small','选择后会将相关片段或图片交给当前模型。关闭窗口可返回编辑。'),group]
    if(!many&&(first.history||plan.notes)&&plan.mode==='ask'&&!first.preview){
      children.push(button('这次使用，以后自动接续普通问答、题图和随手记',async()=>{
        const r=await api('recallMode',{mode:'auto'})
        if(r.mode==='auto'&&modal.open)finish({pick:first.id})
      },'primary'),node('small','仅限本工作区的普通内容，可在历史对话里关闭。'))
    }
    children.push(button('本次不带历史，直接发送',()=>finish({skipRecall:true})))
    open(many?'接着哪一处？':'要接着这里问吗？',...children)
    modal.addEventListener('close',()=>resolve(result),{once:true})
  })
}
function recallSettings(){
  const box=node('div',null,'recallMode')
  function show(mode){
    box.replaceChildren(node('small','旧问答与题图'))
    for(const [value,title] of [['ask','先问我'],['auto','自动接续'],['smart','语义接续'],['off','不检索']]){
      const b=button(title,async()=>{
        const result=await api('recallMode',{mode:value})
        if(result.mode){show(result.mode);suggest()}
      })
      b.setAttribute('aria-pressed',String(mode===value))
      box.append(b)
    }
    box.append(node('small','自动接续会把匹配的普通问答、随手记或题图交给对话模型。开启语义接续后，若本机拿不准，发送时会额外把问题和最多 8 条候选短摘交给 GPT-6 Luna 筛选，不含图片。'))
    const control=node('div')
    box.append(control)
    function render({enabled,offline}){
      if(offline)return
      const toggle=button(enabled?'关闭闲时分类并清除标签':'设置闲时图片分类',()=>{
        const detail=enabled?'停止后续分类并清除模型标签。已发送的图片无法撤回。':'允许通过 Codex 订阅将普通对话的重要题图和已共享的教材图表缩略图交给 GPT-6 Luna 分类？含历史图片，每 15 分钟最多一次。图片里的文字也可能被看到。不会附加对话原文。此选项独立于上方的对话接续设置。'
        control.replaceChildren(node('small',detail),button(enabled?'确认关闭':'允许后台看图',async()=>{
          const r=await api('visualMode',{enabled:!enabled})
          if(r.enabled!==undefined){render(r);suggest()}
        }),button('取消',()=>render({enabled})))
      })
      control.replaceChildren(toggle)
    }
    api('visualMode').then(render)
  }
  api('recallMode').then(r=>{if(r.mode)show(r.mode)})
  return box
}
document.addEventListener('visibilitychange',()=>{if(document.hidden)flushDesk()})
async function openDesk(){
  const requestId=sessionStorage.getItem('pendingTurn')
  if(!requestId)return refresh()
  busy=true
  updateButtons()
  notice('正在核对上次请求，不会重复发送…')
  try{
    let r=await api('reconnect',{requestId})
    while(r.approval){
      const {id,message}=r.approval
      const yes=await confirmAction('上次请求正在等待确认',message,'允许这一次')
      r=await api('answer',{id,yes})
    }
    sessionStorage.removeItem('pendingTurn')
    notice(r.error??(r.status==='inactive'?'已重新读取本机进度，请核对后继续。':''))
    if(r.text&&!r.privateMode)message(r.text,false,r.local)
  }finally{busy=false;await refresh()}
}
openDesk()
