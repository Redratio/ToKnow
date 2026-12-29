function nextRequest(value){
  const s=value.trim().normalize('NFKC')
  if(s.length>100||/不记录|暂停记录|\/|不要建议|不想问|如果|假设|比如|测试|「|」|“|”/.test(s))return
  const match=/^(.*?)(?:我)?(?:现在|今天|这会儿)?(?:最)?(?:适合|应该|该|可以|能|建议我)?(?:先|接着|优先)?(?:做|干|推进)(?:点|些|哪件事)?(?:什么|啥)(?:比较)?(?:好|合适|呢)?[?。!]*$/u.exec(s)
  if(!match)return
  const prefix=match[1]
  if(prefix&&!/分钟|小时|没空|没时间|有空|精力|休息|累|疲惫|精神|状态|不参考|忽略档案/.test(prefix))return
  if(/学习|开发|代码|项目|练习|一道|题目|预算|定时|提醒|明天|昨天|[？?]/.test(prefix))return
  const hints={}
  if(/不参考|忽略档案/.test(prefix))hints.fresh=true
  const span=/(\d{1,3}|半|[一二两三四五六七八九十]{1,3})\s*(分钟|个?小时)/.exec(prefix)
  if(/没空|没时间/.test(prefix))hints.minutes=0
  else if(span){
    const digit=c=>'零一二三四五六七八九'.indexOf(c?.replace('两','二'))
    const [left,right]=span[1].split('十')
    const n=span[1]==='半'?0.5:/^\d+$/.test(span[1])?Number(span[1]):
      right===undefined?digit(left):(left?digit(left):1)*10+(right?digit(right):0)
    const tail=prefix.slice(span.index+span[0].length)
    const extra=span[2].endsWith('小时')&&/^\s*(?:零)?(\d{1,2})\s*分钟/.exec(tail)
    const minutes=n*(span[2].endsWith('小时')?60:1)+(extra?Number(extra[1]):0)
    if(!Number.isInteger(minutes)||minutes<0||minutes>1440)return
    hints.minutes=minutes
  }
  if(/想休息|需要休息|不想做事/.test(prefix)&&!/不想休息/.test(prefix))hints.energy='rest'
  else if(/不累|状态不错|精力充沛|精神很好|精力很好/.test(prefix))hints.energy='high'
  else if(/不太累|不怎么累/.test(prefix))hints.energy='normal'
  else if(/累|疲惫|没什么精神|精力不足|状态差|精力差/.test(prefix))hints.energy='low'
  else if(/一般|正常/.test(prefix))hints.energy='normal'
  return hints
}
function globalDay(value){
  const m=/^(?:帮我)?(?:看下|看看|查一下)?我?(今天|明天|后天|\d{4}-\d\d-\d\d)我?(?:的|有|还有|有什么|有哪些|还有哪些|有啥|有多少|还有多少)?(?:安排|日程|待办|空闲|空|时间)(?:吗|多吗|有哪些|有什么)?[？?。!！]?$/.exec(value)
  if(!m)return
  if(m[1].includes('-'))return m[1]
  const d=new Date()
  d.setDate(d.getDate()+['今天','明天','后天'].indexOf(m[1]))
  return iso(d)
}
function acceptsSuggestion(value){
  return /^(?:(?:好(?:的|啊)?|行|可以|嗯)[,，、\s]*)?(?:就做这个|就这个|做这个|开始吧|开始做吧|就做这件事|按这个来)[。!！]*$/.test(value.trim())
}
function globalHelper(query=''){
  if(paused||review||$('globalHelper'))return
  const dialog=node('dialog'),row=node('div',null,'modalHead'),input=node('textarea')
  const out=node('div',null,'hits'),submit=button('查看',run,'primary')
  dialog.id='globalHelper'
  row.append(node('h2','全局助手'),button('返回',()=>dialog.close()))
  input.rows=2
  input.placeholder='我有十分钟，有点累，现在适合做什么？'
  input.setAttribute('aria-label','全局助手输入')
  dialog.append(row,input,submit,out)
  document.body.append(dialog)
  dialog.onclose=()=>dialog.remove()
  dialog.showModal()
  input.focus()
  input.onkeydown=e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();run()}
  }
  let turn=0,accept
  async function run(event,again){
    const s=again?.query??input.value.trim()
    if(!again&&accept&&acceptsSuggestion(s))return accept()
    accept=undefined
    const id=++turn
    const intent=projectCommand(s)
    const current=()=>dialog.open&&!paused&&turn===id
    if(intent?.note!==undefined)return sendIdea(intent,input,out)
    const next=nextRequest(s)
    const date=next?iso():globalDay(s)
    if(!date){
      out.textContent='可以问“明天有什么安排”“先做什么”，或把想法记到指定项目。没有发送到模型。'
      return
    }
    out.textContent='正在查日程…'
    try{
      const result=next?await api('nextAction',{...next,skip:again?.skip}):await api('globalAgenda',{day:date})
      if(!current())return
      if(!result.tasks){dialog.close();return}
      const tasks=result.tasks
      out.replaceChildren(node('strong',next?(tasks.length?'现在建议做这一件':result.message):date+' · '+(tasks.length?tasks.length+' 项':'暂无记录')))
      if(result.evidence?.length)out.append(node('small',result.evidence.join(' · ')))
      for(const t of tasks){
        const line=node('div',t.title)
        line.append(node('small',t.description))
        if(next){
          const start=async project=>{
            if(!current())return
            const jump=$('projectJump')
            if(busy||modal.open&&(!jump||jump.disabled||jump.dataset.switching)){
              line.append(node('small','请先结束当前操作，再开始。'))
              return
            }
            if(!project&&t.projects.length>1){
              input.value=''
              line.replaceChildren(node('strong',t.title),node('small','这件事关联多个项目，在哪个继续？'))
              for(const p of t.projects)line.append(button(projectLabel(p),()=>start(p)))
              return
            }
            const selected=project??t.projects[0]
            const request={ticket:result.ticket,constraints:{...next,skip:again?.skip},project:selected?.uid}
            const requestId=++turn
            accept=undefined
            input.value=''
            out.textContent='正在恢复进度…'
            try{
              const r=await api('startAction',request)
              if(!dialog.open||paused||turn!==requestId)return
              if(r.status!=='ready'){
                out.replaceChildren(node('small','建议或进度已变化，未切换。'),button('重新看看',()=>run(null,{query:s})))
                return
              }
              if(!r.project){out.replaceChildren(actionView(r));return}
              if(busy||jump!==$('projectJump')||jump?.disabled||jump?.dataset.switching||modal.open&&!jump){
                out.textContent='当前操作已变化，未切换。'
                return
              }
              dialog.close()
              if(jump?.dataset.project===r.project.uid)jump.resumeAction(r)
              else await showProject(r.project,true,r)
            }catch{if(turn===requestId)out.textContent='恢复未完成，请重新查看建议。'}
          }
          accept=()=>start()
          line.append(button(t.projects.length===1?'开始 · '+projectLabel(t.projects[0]):'就做这个',accept))
          out.append(line)
          continue
        }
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
      if(next&&result.more)out.append(button('换一个',()=>run(null,{query:s,skip:[...(again?.skip??[]),tasks[0].uid]})))
      if(!next&&/空|时间/.test(s))out.append(node('small','截止和提醒时间不代表占用时长，无法据此算出空闲小时数。'))
      if(input.value.trim()===s)input.value=''
      input.focus()
    }catch{if(current())out.textContent='无法读取日程，请核对日期。'}
  }
  if(query){input.value=query;run()}
}
function actionView(r){
  const panel=node('div',null,'hits')
  if(r.kind!=='reading')panel.append(node('strong',r.title))
  if(r.task||r.kind==='review')panel.append(node('small',r.step))
  if(r.task){
    if(r.task.detail)panel.append(node('div',r.task.detail,'plain'))
    let confirmed=false
    const done=button('标为完成',async()=>{
      if(r.task.remindAt&&!confirmed){
        confirmed=true
        done.textContent='确认完成并取消提醒（撤销不恢复提醒）'
        return
      }
      done.disabled=true
      try{
        if(!await finishTask(r.task)){
          panel.replaceChildren(node('small','事项已变化，请重新核对。'))
          return
        }
        panel.replaceChildren(node('small','已完成 · '+r.title))
      }catch{panel.replaceChildren(node('small','未能确认完成结果，请查看日程。'))}
    })
    panel.append(done)
  }
  if(r.study){
    panel.append(node('small',r.study.topic))
    if(r.study.question)panel.append(node('div',r.study.question,'plain'))
    if(r.study.attempt)panel.append(node('div','上次写到\n'+r.study.attempt,'plain'))
  }
  if(r.passage){
    const book=node('details'),label=node('summary'),quote=node('pre')
    book.open=r.kind==='reading'
    book.append(label,quote)
    panel.append(book)
    function render(p){
      label.textContent=(r.task?'项目上次阅读 · ':'')+p.title+' · 第 '+p.section+' 节'+(p.page?' · 第 '+p.page+' 页':'')
      quote.textContent=p.quote
      quote.scrollTop=0
      book.replaceChildren(label,quote)
      if(p.note)book.append(node('small','本书备注 · '+p.note))
      if(!p.more)return
      const more=button('继续往下读',async()=>{
        more.disabled=true
        try{
          const next=await api('advanceReading',p.cursor)
          if(!book.isConnected)return
          if(next.passage)return render(next.passage)
          book.replaceChildren(node('small','资料或进度已变化，请重新打开。'))
        }catch{more.textContent='无法核对位置，请重新打开。'}
      })
      book.append(more)
    }
    render(r.passage)
  }
  return panel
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
