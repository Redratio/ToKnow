import {useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {ArrowUp,CalendarDays,ChevronDown,CircleCheck,Expand,Focus,Maximize2,PanelLeft,Plus,Settings2,Sparkles,X,ArrowLeft,NotebookPen} from 'lucide'
import {Sky} from './Sky'
import {Icon,Landing,Projects,useClock} from './parts'
import {day,request,saved,scoped,watchAgenda,type Home,type Project,type Study,type Turn,type List,type History} from './desk'
import '@fontsource/barlow-condensed/latin-500.css'
import './theme.css'

function usePreference(name:string){
  const key='studio.'+name
  const [enabled,set]=useState(()=>localStorage.getItem(key)==='1')
  return [enabled,()=>{localStorage.setItem(key,enabled?'0':'1');set(!enabled)}] as const
}
type View={kind:'home'|'chat'}|{kind:'study',study:Study}|{kind:'project',p:Project,history:History}
type Panel='projects'|'agenda'|'settings'|'add'|null
type Mode='对话'|'随手记'|'今天待办'
function Studio(){
  const now=useClock(),today=day(now)
  const [home,show]=useState<Home>()
  const [last,recent]=useState<Project>()
  const [view,setView]=useState<View>({kind:'home'})
  const [panel,pop]=useState<Panel>(null)
  const [pin,togglePin]=usePreference('pin'),[plain,togglePlain]=usePreference('plain'),[still,toggleStill]=usePreference('still')
  const [quiet,immerse]=useState(false)
  const [notice,say]=useState('')
  const [busySlot,wait]=useState<string>()
  const pending=busySlot!==undefined
  const [activity,record]=useState<string[]>([])
  const [mode,choose]=useState<Mode>('对话')
  const [drafts,edit]=useState<Record<string,string>>({})
  const [threads,update]=useState<Record<string,Turn[]>>({})
  const input=useRef<HTMLTextAreaElement>(null),end=useRef<HTMLDivElement>(null)
  const navigation=useRef(0),generation=useRef(0)
  const [wide,resize]=useState(()=>innerWidth>=980)
  const project=view.kind==='project'?view.p:undefined
  const study=view.kind==='study'?view.study:undefined
  const scope=project?.uid??(study?'study:'+study.topic+':'+study.version:'global')
  const slot=mode==='对话'?scope:mode
  const value=drafts[slot]??(mode==='对话'?study?.draft:undefined)??''
  const turns=threads[scope]??[]
  const pinned=pin&&wide&&!quiet
  const landing=view.kind==='home'
  const write=(text:string)=>edit(old=>({...old,[slot]:text}))
  function fail(e:unknown){say(e instanceof TypeError?'本机连接中断，请检查服务。':(e as Error).message)}
  async function refresh(){
    const stamp=++generation.current
    try{
      const data=await request<Home>('home',{day:day(new Date())})
      if(stamp!==generation.current)return
      show(data)
      if(data.paused){edit({});update({});record([]);recent(undefined);go({kind:'home'});return}
      const latest=data.hasProjects?await request<List>('lastProject'):undefined
      if(stamp===generation.current)recent(latest?.items[0])
    }catch(e){if(stamp===generation.current)fail(e)}
  }
  useEffect(()=>{
    void refresh()
    const onFocus=()=>void refresh()
    window.addEventListener('focus',onFocus)
    return ()=>window.removeEventListener('focus',onFocus)
  },[today])
  useEffect(()=>{
    if(!home?.managed||home.paused)return
    return watchAgenda(tasks=>show(h=>h&&!h.paused?{...h,tasks}:h),refresh)
  },[home?.managed,home?.paused])
  useEffect(()=>{
    if(!notice)return
    const id=setTimeout(()=>say(''),6500)
    return ()=>clearTimeout(id)
  },[notice])
  function done(message:string){
    say(message)
    record(items=>[message,...items].slice(0,6))
  }
  useEffect(()=>{
    const onResize=()=>resize(innerWidth>=980)
    const keys=(e:KeyboardEvent)=>{
      if(e.isComposing)return
      if(e.key==='Escape'){
        if(panel)pop(null)
        else if(quiet)immerse(false)
        else if(mode!=='对话')choose('对话')
        else say('')
      }
      if(e.altKey&&e.code==='KeyP'){e.preventDefault();projects()}
      if(e.altKey&&e.code==='KeyI'){e.preventDefault();pop(null);immerse(!quiet)}
    }
    window.addEventListener('keydown',keys);window.addEventListener('resize',onResize)
    return ()=>{window.removeEventListener('keydown',keys);window.removeEventListener('resize',onResize)}
  })
  useEffect(()=>{end.current?.scrollIntoView({block:'end'})},[scope,turns.length,landing])
  function projects(){
    if(pinned){document.querySelector<HTMLInputElement>('.projects input')?.focus();pop(null)}
    else pop(panel==='projects'?null:'projects')
  }
  function go(v:View){
    navigation.current++;pop(null);choose('对话');say('');setView(v)
    requestAnimationFrame(()=>input.current?.focus())
  }
  async function open(p:Project){
    const stamp=++navigation.current
    try{
      const history=await scoped<History>(p.uid,'projectHistory')
      if(stamp!==navigation.current)return
      if(!history.items)throw Error('项目已不可用。')
      update(old=>({...old,[p.uid]:history.items.reverse()}))
      edit(old=>({...old,[p.uid]:old[p.uid]??history.draft?.value??''}))
      go({kind:'project',p,history})
    }catch(e){if(stamp===navigation.current)fail(e)}
  }
  function resume(){
    if(home?.study)go({kind:'study',study:home.study})
    else if(last)void open(last)
  }
  async function run(fn:()=>Promise<void>){
    if(pending)return
    wait(slot);say('')
    try{await fn()}catch(e){fail(e)}finally{wait(undefined)}
  }
  async function submit(){
    const text=value.trim()
    if(!text||pending)return
    pop(null)
    if(mode!=='对话'){
      saved(await (mode==='随手记'?request('note',{text}):request('add',{day:today,title:text})))
      write('');choose('对话');done(mode==='随手记'?'已存入随手记':'已加入今天的日程')
      if(mode==='今天待办')void refresh()
      return
    }
    if(landing&&/^(今天(有什么安排|的日程|的安排)|查看日程)[？?]?$/.test(text)){write('');pop('agenda');return}
    if(home?.demo)throw Error('演示不连接模型。可以用 ＋ 记一笔、添加待办，或打开练习保存思路。')
    const stamp=navigation.current
    const data={text,requestId:crypto.randomUUID(),topic:study?.topic,version:study?.version}
    let result=view.kind==='project'
      ?await scoped(view.p.uid,'projectAsk',{text,head:view.history.head,since:0,draftRevision:view.history.draft?.revision})
      :await request('ask',data)
    if(result.recall?.choices&&!result.text){
      const pick=result.recall.choices.find(c=>confirm('接着「'+c.label+'」聊吗？'))
      if(!pick&&!confirm('不引用这些记录，直接发送吗？'))return
      result=await request('ask',{...data,pick:pick?.id,skipRecall:!pick})
    }
    while(result.approval){
      const {id,message}=result.approval
      result=await request('answer',{id,yes:confirm(message)})
    }
    if(!result.text){void refresh();throw Error('没有收到回复，请核对当前状态。输入已保留。')}
    const answer=result.text
    update(old=>({...old,[scope]:[...(old[scope]??[]),{prompt:text,answer}]}))
    write('')
    if(stamp===navigation.current){
      if(landing)go({kind:'chat'})
      if(project&&result.archive==='saved')await open(project)
      if(result.archive&&result.archive!=='saved')say('回复尚未归档，请保留本页。')
    }else done((project?.name??study?.topic??'全局助手')+' 已回复')
    void refresh()
  }
  async function saveProgress(){
    if(!study?.question||!value.trim())return
    const stamp=navigation.current
    saved(await request('draft',{topic:study.topic,question:study.question,version:study.version,attempt:value.trim()}))
    await refresh()
    if(stamp===navigation.current)go({kind:'home'})
    done('思路已保存，下次可以接着写。')
  }
  const back=()=>{go({kind:'home'});void refresh()}
  if(!home||home.paused)return <main className="loading">{home?'已停记':notice||'正在打开 ToKnow…'}
    {notice&&<button onClick={back}>重试</button>}<a href="/">经典界面</a></main>
  return <div className={'studio '+(quiet?'quiet ':'')+(still?'still ':'')+(landing?'welcome':study?'work':'talk')}>
    {!plain&&<Sky/>}
    {!quiet?<nav>
      <button className="brand" onClick={back} title="返回首页"><svg width="32" height="30" viewBox="0 0 32 30" aria-hidden="true">
        <path d="M0 6 32 0 12 14Z" fill="#9cfaff"/><path d="M12 14 32 0 8 30Z" fill="#338aff"/>
        <path d="M15 15 32 0 26 24Z" fill="#44e7fa"/></svg>ToKnow</button>
      <button className="switch" title="项目 Alt+P" onClick={projects}><Icon icon={PanelLeft}/>项目<Icon icon={ChevronDown} size={14}/></button>
      <div className="fill"/>
      {home.demo&&<small className="demo">本机演示</small>}
      <button title="今日安排与活动" onClick={()=>pop('agenda')}><Icon icon={CalendarDays} size={20}/></button>
      <button title="沉浸模式 Alt+I" onClick={()=>{pop(null);immerse(true)}}><Icon icon={Focus} size={20}/></button>
      <button title="设置" onClick={()=>pop('settings')}><Icon icon={Settings2} size={20}/></button>
    </nav>:<button className="exit" title="退出沉浸 Esc" onClick={()=>immerse(false)}><Icon icon={Expand}/></button>}
    <div className={pinned?'body pinned':'body'}>
      {panel&&<button className="mask" aria-label="关闭浮层" onClick={()=>pop(null)}/>}
      {(pinned||panel==='projects')&&<Projects pin={pin} toggle={()=>{togglePin();pop(null)}} close={()=>{if(pinned)togglePin();pop(null)}}
        active={project?.uid} open={open} global={()=>go({kind:'chat'})}/>}
      <main>
        {landing?<Landing now={now} home={home} last={last} resume={resume} agenda={()=>pop('agenda')} focus={()=>input.current?.focus()}/>:
          <article key={scope}>
            <button onClick={back}><Icon icon={ArrowLeft} size={16}/>首页</button>
            <h1>{project?.name??study?.node??study?.topic??'全局助手'}</h1>
            {study&&(study.needsCheck?<p>教材依据有更新，<a href="/">去经典界面核对原文</a></p>:<p>{study.question}</p>)}
            {!study&&!turns.length&&<p>{project?'在这里接着讨论这个项目。':'想从哪里开始？'}</p>}
            {turns.map((t,i)=><div key={i}><p className="mine">{t.prompt}</p><p>{t.answer}</p></div>)}
            <div ref={end}/>
          </article>}
        <div className="dock">
          {notice&&<button role="status" onClick={()=>say('')}>{notice}<Icon icon={X} size={14}/></button>}
          <div className="composer">
            <textarea ref={input} aria-label="输入内容" rows={1} maxLength={mode==='今天待办'?180:mode==='随手记'?1500:16000}
              readOnly={busySlot===slot} value={value} placeholder={mode!=='对话'?mode+'…':study?'写下思路，或问我一个问题…':project?'聊聊这个项目…':'想聊什么，或有什么事交给我？'}
              onChange={e=>write(e.target.value)} onKeyDown={e=>{
                if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void run(submit)}
              }}/>
            <footer>
              <button title="快速记录" onClick={()=>pop(panel==='add'?null:'add')}><Icon icon={Plus} size={21}/></button>
              {mode!=='对话'?<button onClick={()=>choose('对话')}>{mode}<Icon icon={X} size={15}/></button>:
                <button className="context" onClick={projects}><Icon icon={Sparkles} size={16}/><span>{project?.name??study?.topic??'全局助手'}</span><Icon icon={ChevronDown} size={14}/></button>}
              <div className="fill"/>
              {study?.question&&!study.needsCheck&&mode==='对话'&&<button disabled={pending||!value.trim()||value.length>2000} onClick={()=>void run(saveProgress)}>保存思路</button>}
              <button className="send" title="发送 Enter" disabled={pending||!value.trim()} onClick={()=>void run(submit)}>
                {pending?'…':<Icon icon={ArrowUp} size={21}/>}</button>
            </footer>
          </div>
          {panel==='add'&&<aside className="quick">{(['随手记','今天待办'] as const).map(m=>
            <button key={m} onClick={()=>{choose(m);pop(null);input.current?.focus()}}><Icon icon={m==='随手记'?NotebookPen:CalendarDays}/>{m}</button>)}</aside>}
        </div>
      </main>
      {(panel==='agenda'||panel==='settings')&&<aside className="right">
        <header><b>{panel==='agenda'?'今日安排':'设置'}</b><button title="关闭" onClick={()=>pop(null)}><Icon icon={X}/></button></header>
        {panel==='agenda'?<>
          {home.tasks.map(t=><button key={t.uid} disabled={pending} title="标为完成" onClick={()=>void run(async()=>{
            saved(await request('edit',{uid:t.uid,version:t.version,done:true}));await refresh()
          })}><Icon icon={CircleCheck} size={17}/><strong>{t.time}</strong>{t.title}</button>)}
          {!home.tasks.length&&<small>今天没有安排。</small>}
          <button onClick={()=>{choose('今天待办');pop(null);input.current?.focus()}}><Icon icon={Plus}/>今天待办</button>
          {(pending||activity.length>0)&&<><header><b>本次活动</b></header>
            {pending&&<small>正在处理…</small>}
            {activity.map((item,i)=><small key={i}>{item}</small>)}</>}
        </>:<>
          <button onClick={togglePlain}>背景线稿 <span>{plain?'关':'开'}</span></button>
          <button onClick={toggleStill}>减少动态效果 <span>{still?'开':'关'}</span></button>
          <button onClick={()=>void run(()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen())}><Icon icon={Maximize2}/>切换全屏</button>
          <a href="/">打开经典界面</a>
        </>}
      </aside>}
    </div>
  </div>
}
createRoot(document.getElementById('root')!).render(<Studio/>)
