// Parse the entire stated duration. A range or an invalid quantity must not
// silently become a shorter duration or fall through to a model request.
function availableMinutes(prefix){
  const span=/([\d.]+|[零一二两三四五六七八九十百千万]+|半)\s*(个半小时|个?小时|分钟)/.exec(prefix)
  if(!span)return
  const before=prefix.slice(0,span.index)
  if(/[\d.零一二两三四五六七八九十百千万半]\s*$|[-~至到负]\s*$|小时|分钟/.test(before))return
  function amount(s){
    if(/^\d+(?:\.\d+)?$/.test(s))return Number(s)
    const digit=c=>'零一二三四五六七八九'.indexOf(c.replace('两','二'))
    if(/^[零一二两三四五六七八九]$/.test(s))return digit(s)
    const parts=/^([一二两三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(s)
    if(!parts)return NaN
    return (parts[1]?digit(parts[1]):1)*10+(parts[2]?digit(parts[2]):0)
  }
  const hours=span[2].endsWith('小时')
  const n=span[1]==='半'?0.5:amount(span[1])
  let minutes=n*(hours?60:1)
  let tail=prefix.slice(span.index+span[0].length)
  if(span[2]==='个半小时'){
    if(!Number.isInteger(n))return
    minutes+=30
  }else if(hours&&Number.isInteger(n)){
    const extra=/^\s*零?(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*分钟/.exec(tail)
    if(extra){
      const m=amount(extra[1])
      if(m>=60)return
      minutes+=m
      tail=tail.slice(extra[0].length)
    }
  }
  if(/分钟|小时|^\s*半/.test(tail))return
  if(Number.isInteger(minutes)&&minutes>=0&&minutes<=1440)return minutes
}

function nextRequest(value){
  const s=value.trim().normalize('NFKC')
  if(s.length>100||/不记录|暂停记录|\/|不要建议|不想问|如果|假设|比如|测试|「|」|“|”/.test(s))return
  const overview=/^(.*?)(?:今天|现在)?(?:几个项目|各个项目|各项目|学习和工作|这些事)(?:该|要)?怎么(?:安排|协调|取舍|排优先级)[?。!]*$/u.exec(s)
  const match=overview??/^(.*?)(?:我)?(?:现在|今天|这会儿)?(?:最)?(?:适合|应该|该|可以|能|建议我)?(?:先|接着|优先)?(?:做|干|推进)(?:点|些|哪件事)?(?:什么|啥)(?:比较)?(?:好|合适|呢)?[?。!]*$/u.exec(s)
  if(!match)return
  const prefix=match[1]
  if(prefix&&!/分钟|小时|没有?(?:空|时间)|有空|精力|休息|不想做事|累|疲惫|精神|状态|不参考|忽略档案/.test(prefix))return
  if(/学习|开发|代码|项目|练习|一道|题目|预算|定时|提醒|明天|昨天|[？?]/.test(prefix))return
  const hints={}
  if(overview)hints.overview=true
  if(/不参考|忽略档案/.test(prefix))hints.fresh=true
  if(/没有?(?:空|时间)/.test(prefix))hints.minutes=0
  else if(/分钟|小时/.test(prefix)){
    hints.minutes=availableMinutes(prefix)
    if(hints.minutes===undefined)return {unclearTime:true}
  }
  if(/想休息|需要休息|不想做事/.test(prefix.replace(/不(?:是)?(?:想|需要)休息/g,'')))hints.energy='rest'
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
// Keep transient constraints in the open dialog only. A follow-up is never
// interpreted as a completion, a calendar change or a long-term preference.
function followUp(value,last,now){
  if(!last)return
  const s=value.trim().normalize('NFKC').replace(/[。!?]+$/u,'')
  const swap=/^(?:换一个|换一件|换个建议|还有别的吗)$/u.test(s)
  const more=/^(?:接下来呢|然后呢|下一件|下一步呢|现在呢|接下来做什么)$/u.test(s)
  const adjust=/^(?:我)?(?:现在|临时有事,?)?(?:还剩下?|只剩下?|剩下|只有|还有|有了?|改成|就剩)[\d.零一二两三四五六七八九十百千万个半小时分钟到至~\s-]+$/u.test(s)
  const state=/^(?:我)?(?:现在)?(?:有点累|太累了|没空了?|没时间了?|想休息了?|不想做事了?|不累了|状态不错|精力一般)$/u.test(s)
  if(!swap&&!more&&!adjust&&!state)return
  const patch=adjust||state?nextRequest(s+'，现在先做什么？'):{}
  if(!patch||patch.unclearTime)return {unclearTime:true}
  const next={...last.next,...patch}
  const until=patch.minutes===undefined?last.until:now+patch.minutes*60000
  if(until!==undefined)next.minutes=Math.max(0,Math.ceil((until-now)/60000))
  const skip=swap&&last.uid?[...(last.skip??[]),last.uid]:undefined
  return {next,until,skip}
}
function globalHelper(query=''){
  const prior=$('globalHelper')
  if(paused||review||prior?.open)return
  // close() clears the open flag immediately, but the close event can arrive
  // after the next project question. Don't let the old element eat that turn.
  prior?.remove()
  const dialog=node('dialog'),row=node('div',null,'modalHead'),input=node('textarea')
  const out=node('div',null,'hits'),submit=button('查看',run,'primary')
  dialog.id='globalHelper'
  row.append(node('h2','全局助手'),button('返回',()=>dialog.close()))
  input.rows=2
  input.placeholder='我有十分钟，有点累，现在适合做什么？'
  input.setAttribute('aria-label','全局助手输入')
  dialog.append(row,input,submit,out)
  document.body.append(dialog)
  // Chromium can collapse the selection while restoring focus to a parent dialog.
  const origin=document.activeElement
  const selection=origin instanceof HTMLTextAreaElement?{
    value:origin.value,start:origin.selectionStart,end:origin.selectionEnd,
    direction:origin.selectionDirection,top:origin.scrollTop,left:origin.scrollLeft
  }:null
  dialog.onclose=()=>{
    dialog.remove()
    if(!selection||paused||document.activeElement!==origin||origin.value!==selection.value)return
    origin.setSelectionRange(selection.start,selection.end,selection.direction)
    origin.scrollTop=selection.top
    origin.scrollLeft=selection.left
  }
  dialog.showModal()
  input.focus()
  input.onkeydown=e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();run()}
  }
  let turn=0,accept,last
  async function run(event,again){
    const s=again?.query??input.value.trim()
    if(!again&&accept&&acceptsSuggestion(s))return accept()
    accept=undefined
    const id=++turn
    const intent=projectCommand(s)
    const current=()=>dialog.open&&!paused&&turn===id
    if(intent?.note!==undefined){last=undefined;return sendIdea(intent,input,out)}
    const now=Date.now()
    const follow=again??followUp(s,last,now)
    const next=follow?.next??(follow?.unclearTime?follow:nextRequest(s))
    const skip=follow?.skip
    if(skip?.length>8){out.textContent='暂时没有其他合适的候选。';return}
    if(next?.unclearTime){
      out.textContent='请给出一个明确的可用时长，例如“我有十五分钟，现在先做什么？”。没有发送到模型。'
      return
    }
    const until=follow?.until??(next?.minutes===undefined?undefined:now+next.minutes*60000)
    if(next&&until!==undefined)next.minutes=Math.max(0,Math.ceil((until-now)/60000))
    const date=next?iso():globalDay(s)
    last=undefined
    if(!date){
      out.textContent='可以问“明天有什么安排”“先做什么”，或把想法记到指定项目。没有发送到模型。'
      return
    }
    out.textContent='正在查日程…'
    try{
      const result=next?await api('nextAction',{...next,skip}):await api('globalAgenda',{day:date})
      if(!current())return
      if(!result.tasks){dialog.close();return}
      const tasks=result.tasks
      if(next)last={next,until,skip,uid:tasks[0]?.uid}
      out.replaceChildren(node('strong',next?(tasks.length?'现在建议做这一件':result.message):date+' · '+(tasks.length?tasks.length+' 项':'暂无记录')))
      if(result.evidence?.length)out.append(node('small',result.evidence.join(' · ')))
      for(const t of tasks){
        const line=node('div',t.title)
        line.append(node('small',t.description))
        if(next){
          const start=async project=>{
            if(!current())return
            const jump=projectWindow.active
            if(busy||!projectWindow.canLeave(jump,project?.uid)){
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
            const remaining=until===undefined?undefined:Math.max(0,Math.ceil((until-Date.now())/60000))
            const request={ticket:result.ticket,constraints:{...next,minutes:remaining,skip},project:selected?.uid}
            const requestId=++turn
            accept=undefined
            input.value=''
            out.textContent='正在恢复进度…'
            try{
              const r=await api('startAction',request)
              if(!dialog.open||paused||turn!==requestId)return
              if(r.status!=='ready'){
                out.replaceChildren(node('small','建议或可用时间已变化，未切换。'),button('重新看看',()=>run(null,{query:s,next,until,skip})))
                return
              }
              if(!r.project){
                out.replaceChildren(actionView(r,()=>{
                  if(dialog.open&&turn===requestId){input.placeholder='可以说“接下来呢”或“还剩五分钟”';input.focus()}
                }))
                input.focus()
                return
              }
              if(busy||jump!==projectWindow.active||!projectWindow.canLeave(jump,r.project.uid)){
                out.textContent='当前操作已变化，未切换。'
                return
              }
              dialog.close()
              if(jump?.project===r.project.uid)jump.resumeAction(r)
              else await showProject(r.project,true,r)
            }catch{if(turn===requestId)out.textContent='恢复未完成，请重新查看建议。'}
          }
          accept=()=>start()
          line.append(button(t.projects.length===1?'开始 · '+projectLabel(t.projects[0]):'就做这个',accept))
          out.append(line)
          continue
        }
        for(const p of t.projects){
          const jump=projectWindow.active
          if(busy||!projectWindow.canLeave(jump,p.uid)){
            line.append(node('small',projectLabel(p)))
            continue
          }
          const go=button(projectLabel(p),()=>{
            if(busy||paused||!projectWindow.canLeave(jump,p.uid)||!current())return
            dialog.close()
            if(jump?.project!==p.uid)showProject(p,true)
          })
          go.title=jump?.project===p.uid?'回到原稿':'进入这个项目并接续最近对话'
          line.append(go)
        }
        out.append(line)
      }
      if(next&&result.coordination?.length){
        const why=node('details')
        why.open=!!next.overview
        why.append(node('summary','为什么先做这件事'))
        for(const reason of result.coordination)why.append(node('small',reason))
        out.append(why)
      }
      if(next&&result.more)out.append(button('换一个',()=>run(null,{query:s,next,until,skip:[...(skip??[]),tasks[0].uid]})))
      if(!next&&/空|时间/.test(s))out.append(node('small','截止和提醒时间不代表占用时长，无法据此算出空闲小时数。'))
      if(input.value.trim()===s)input.value=''
      input.focus()
    }catch{if(current())out.textContent='无法读取日程，请核对日期。'}
  }
  if(query){input.value=query;run()}
}
function actionView(r,onFinished){
  const panel=node('div',null,'hits')
  if(r.kind==='course'&&r.minutes){
    const slot=node('small','本次 '+r.minutes+' 分钟 · 不改平时安排')
    slot.dataset.slot='yes'
    panel.append(slot)
  }
  if(r.kind!=='reading')panel.append(node('strong',r.title))
  if(r.kind==='course')panel.append(node('small','说“继续练习”就能开始。'))
  else if(r.task||r.kind==='review'||r.kind==='progress')panel.append(node('small',r.step))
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
        onFinished?.()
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
          const next=await projectChannel(p.cursor.project)('advanceReading',p.cursor)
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
  if(helper?.open)helper.close()
  else globalHelper()
})

function sourcePanel(project,input){
  const call=projectChannel(project)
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
    const page=await call('projectPins',{before})
    if(!el.isConnected||!page.items)return
    if(!before)entries.replaceChildren()
    links.hidden=!before&&!page.items.length
    for(const r of page.items){
      const key={project,uid:r.uid}
      const row=node('div')
      if(r.stale)row.append(node('small','来源变更或不可用，请重新选择。'))
      else row.append(action((r.workspace??'独立项目')+' / '+r.source+' · '+label(r),()=>read(key)))
      row.append(action('移除引用',async()=>{
        const result=await call('removePin',key)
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
    const r=await call('readPin',key)
    if(!live(id))return
    if(!r.quote)return show('来源变更或不可用。')
    links.open=false
    const origin=(r.workspace??'独立项目')+' / '+r.source+' · '+label(r)
    show(origin)
    results.append(node('div',r.quote,'plain'))
    if(r.figure)results.append(action('查看原图',async()=>{
      const img=await call('pinFigure',key)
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
      const r=await call('projectSources',{source:p.uid,text:keyword,before})
      if(!live(id))return
      show(projectLabel(p)+(r.items?.length?' · 选择原文位置，仅保存引用':' · 这批资料没有匹配'))
      for(const hit of r.items??[])results.append(action(label({...hit,...hit.ref})+' · '+(hit.heading??''),async()=>{
        const pin=await call('pinSource',{source:p.uid,revision:hit.revision,ref:hit.ref})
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
