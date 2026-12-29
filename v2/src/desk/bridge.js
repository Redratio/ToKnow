function globalDay(value){
  const m=/^(?:帮我)?(?:看下|看看|查一下)?我?(今天|明天|后天|\d{4}-\d\d-\d\d)我?(?:的|有|还有|有什么|有哪些|还有哪些|有啥|有多少|还有多少)?(?:安排|日程|待办|空闲|空|时间)(?:吗|多吗|有哪些|有什么)?[？?。!！]?$/.exec(value)
  if(!m)return
  if(m[1].includes('-'))return m[1]
  const d=new Date()
  d.setDate(d.getDate()+['今天','明天','后天'].indexOf(m[1]))
  return iso(d)
}
function globalHelper(query=''){
  if(paused||review||$('globalHelper'))return
  const dialog=node('dialog'),row=node('div',null,'modalHead'),input=node('textarea')
  const out=node('div',null,'hits'),submit=button('查看',run,'primary')
  dialog.id='globalHelper'
  row.append(node('h2','全局助手'),button('返回',()=>dialog.close()))
  input.rows=2
  input.placeholder='现在先做什么？明天有什么安排？或“记到选材，比较线材”'
  input.setAttribute('aria-label','全局助手输入')
  dialog.append(row,input,submit,out)
  document.body.append(dialog)
  dialog.onclose=()=>dialog.remove()
  dialog.showModal()
  input.focus()
  input.onkeydown=e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();run()}
  }
  let turn=0
  async function run(){
    const s=input.value.trim(),id=++turn
    const intent=projectCommand(s)
    const current=()=>dialog.open&&!paused&&turn===id
    if(intent?.note!==undefined)return sendIdea(intent,input,out)
    const next=/^(?:我)?(?:现在|今天)?(?:应该|该)?先做(?:什么|啥)[？?。!]?$/.test(s)
    const date=next?iso():globalDay(s)
    if(!date){
      out.textContent='可以问“明天有什么安排”“先做什么”，或把想法记到指定项目。没有发送到模型。'
      return
    }
    out.textContent='正在查日程…'
    try{
      const result=await api('globalAgenda',{day:date,next})
      if(!current())return
      if(!result.tasks){dialog.close();return}
      const tasks=result.tasks
      out.replaceChildren(node('strong',next?(tasks.length?'按截止时间，建议先看':'暂时没有明确的截止事项'):date+' · '+(tasks.length?tasks.length+' 项':'暂无记录')))
      for(const t of tasks){
        const line=node('div',t.title)
        line.append(node('small',t.description))
        for(const p of t.projects){
          const jump=$('projectJump')
          if(busy||modal.open&&(!jump||jump.disabled)){
            line.append(node('small',projectLabel(p)))
            continue
          }
          const go=button(projectLabel(p),()=>{
            if(busy||paused||jump?.disabled||!current())return
            dialog.close()
            if(jump?.dataset.project!==p.uid)showProject(p,true)
          })
          go.title=jump?.dataset.project===p.uid?'回到原稿':'进入这个项目并接续最近对话'
          line.append(go)
        }
        out.append(line)
      }
      if(/空|时间/.test(s))out.append(node('small','截止和提醒时间不代表占用时长，无法据此算出空闲小时数。'))
      if(input.value.trim()===s)input.value=''
      input.focus()
    }catch{if(current())out.textContent='无法读取日程，请核对日期。'}
  }
  if(query){input.value=query;run()}
}
window.addEventListener('keydown',e=>{
  if(!e.altKey||e.ctrlKey||e.metaKey||e.isComposing||e.code!=='KeyG')return
  e.preventDefault()
  const helper=$('globalHelper')
  if(helper)helper.close()
  else globalHelper()
})

function sourcePanel(project,input){
  const el=node('div',null,'referencePanel'),links=node('details'),results=node('div',null,'hits'),selected=node('small')
  const entries=node('div',null,'hits')
  links.append(node('summary','跨项目引用'),entries)
  links.hidden=true
  el.append(links,results,selected)
  let citation,seq=0
  function clear(){citation=undefined;selected.replaceChildren()}
  const live=id=>id===seq&&el.isConnected&&modal.open&&!paused
  function show(message){results.replaceChildren(node('small',message),button('收起',()=>{seq++;results.replaceChildren();input.focus()}))}
  const label=r=>[r.title,'版本 '+r.version,r.current?'':'历史版','第 '+r.section+' 节',r.page?'第 '+r.page+' 页':''].filter(Boolean).join(' · ')
  function action(text,fn){
    return button(text,async e=>{
      const b=e.currentTarget
      b.disabled=true
      try{await fn()}catch{if(el.isConnected)show('操作未完成，请核对引用。')}
      finally{b.disabled=false}
    })
  }
  async function load(before){
    const page=await api('projectPins',{project,before})
    if(!el.isConnected||!page.items)return
    if(!before)entries.replaceChildren()
    links.hidden=!before&&!page.items.length
    for(const r of page.items){
      const key={project,uid:r.uid}
      const row=node('div')
      if(r.stale)row.append(node('small','来源变更或不可用，请重新选择。'))
      else row.append(action((r.workspace??'独立项目')+' / '+r.source+' · '+label(r),()=>read(key)))
      row.append(action('移除引用',async()=>{
        const result=await api('removePin',key)
        if(result.status!=='removed')return show('引用已变更。')
        if(citation===r.uid)clear()
        ++seq;results.replaceChildren();await load()
      }))
      entries.append(row)
    }
    if(page.before){
      const more=action('更早的引用',()=>{more.remove();return load(page.before)})
      entries.append(more)
    }
  }
  async function read(key){
    const id=++seq
    const r=await api('readPin',key)
    if(!live(id))return
    if(!r.quote)return show('来源变更或不可用。')
    links.open=false
    const origin=(r.workspace??'独立项目')+' / '+r.source+' · '+label(r)
    show(origin)
    results.append(node('div',r.quote,'plain'))
    if(r.figure)results.append(action('查看原图',async()=>{
      const img=await api('pinFigure',key)
      if(!live(id))return
      if(!img.url)return show('原图不可用。')
      const image=node('img')
      image.alt=r.title
      image.src=img.url
      results.append(image)
    }))
    if(r.shared)results.append(action('下次提问引用此处',()=>{
      citation=key.uid
      selected.replaceChildren('本轮引用 · '+origin,button('取消引用',clear))
      results.replaceChildren()
      input.focus()
    }))
    else results.append(node('small','仅供本机查看。两边都允许模型读取同版资料后才能随问题引用。'))
  }
  async function search({source,keyword}){
    const id=++seq
    show('正在定位来源…')
    try{
      let r=await api('projectList',{name:source})
      if(!live(id))return
      if(!r.items?.length)r=await api('projectHints',{text:source})
      if(!live(id))return
      const choices=r.items?.filter(p=>isActiveProject(p)&&p.uid!==project)??[]
      if(!choices.length)return show('未找到可用的其他项目。')
      if(!r.suggested&&choices.length===1&&!r.before)return await books(choices[0])
      show('从哪个项目引用？')
      for(const p of choices)results.append(action(projectLabel(p),()=>books(p)))
    }catch{if(live(id))show('无法定位来源，未写入。')}
    async function books(p,before){
      const r=await api('projectSources',{project,source:p.uid,text:keyword,before})
      if(!live(id))return
      show(projectLabel(p)+(r.items?.length?' · 选择原文位置，仅保存引用':' · 这批资料没有匹配'))
      for(const hit of r.items??[])results.append(action(label({...hit,...hit.ref})+' · '+(hit.heading??''),async()=>{
        const pin=await api('pinSource',{project,source:p.uid,revision:hit.revision,ref:hit.ref})
        if(!live(id))return
        if(!pin.uid)return show('来源已变化，请重新查找。')
        await load()
        if(live(id))await read({project,uid:pin.uid})
      }))
      if(r.before)results.append(action('更多资料',()=>books(p,r.before)))
    }
  }
  return {el,load,search,selected:()=>citation,clear}
}
