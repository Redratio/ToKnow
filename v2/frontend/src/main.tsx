import {lazy,Suspense,useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {ArrowUp,CalendarDays,ChevronDown,CircleCheck,Expand,Focus,Maximize2,PanelLeft,Plus,Settings2,Sparkles,X,ArrowLeft,NotebookPen} from 'lucide'
import {Sky} from './Sky'
import {Paperclip,Square} from 'lucide'
import {Message} from './Message'
import {Gallery,Importer,Overlay,Reader,pictures} from './Attachments'
import {follow,interrupted,stop} from './stream'
import {Recovery,studyKey,locator,original,recentTurns,rememberTurns} from './recovery'
import type {Picture,Ref,Seed} from './desk'
import '../../src/desk/project-intent.js'
declare const projectIntent:{subjectHint:(text:string)=>string,projectCommand:(text:string)=>{create?:string}|undefined}
import {Icon,Landing,Projects,useClock} from './parts'
import {day,request,saved,watchAgenda,type Home,type Project,type Study,type Turn,type List} from './desk'
import '@fontsource/barlow-condensed/latin-500.css'
import './theme.css'
import {activate,rooms,resetRooms,storedIds,type Room} from './rooms'
import {destination,resolveDestination} from './navigation'
import './scene.css'
const ProjectScene=lazy(()=>import('./ProjectScene').then(m=>({default:m.ProjectScene})))

function usePreference(name:string){
  const key='studio.'+name
  const [enabled,set]=useState(()=>localStorage.getItem(key)==='1')
  return [enabled,()=>{localStorage.setItem(key,enabled?'0':'1');set(!enabled)}] as const
}
type View={kind:'home'|'chat'}|{kind:'study',study:Study}|{kind:'project',room:Room}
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
  const [photos,attach]=useState<Record<string,Picture[]>>({})
  const [citations,quote]=useState<Record<string,Ref|undefined>>({})
  const [book,importFile]=useState<File>()
  const [reader,read]=useState<Ref>()
  const [preview,previewing]=useState(false)
  const [reference,inspect]=useState(false)
  const [above,scrolled]=useState(false)
  const [stream,paint]=useState<string>()
  const [sending,sendIn]=useState<string>()
  const [seed,propose]=useState<Seed>()
  function startProject(s:Seed){propose(s);pop('projects')}
  useEffect(()=>{if(panel!=='projects')propose(undefined)},[panel])
  const [recovery]=useState(()=>new Recovery())
  const restoring=useRef(false),stick=useRef(true)
  const picker=useRef<HTMLInputElement>(null)
  const input=useRef<HTMLTextAreaElement>(null),end=useRef<HTMLDivElement>(null)
  const navigation=useRef(0),generation=useRef(0)
  const [wide,resize]=useState(()=>innerWidth>=980)
  const room=view.kind==='project'?view.room:undefined
  const project=room?.project
  const [tabs,setTabs]=useState<Project[]>([])
  const [returnTo,remember]=useState<Project>()
  const [choices,pick]=useState<{items:Project[],select:(p:Project)=>void}>()
  const lookup=useRef(0)
  const [,redraw]=useState(0)
  useEffect(()=>{
    const change=()=>redraw(n=>n+1)
    window.addEventListener('studio-project-change',change)
    return ()=>window.removeEventListener('studio-project-change',change)
  },[])
  const study=view.kind==='study'?view.study:undefined
  const scope=project?.uid??(study?studyKey(study):'global')
  const slot=mode==='对话'?scope:mode
  const value=drafts[slot]??(mode==='对话'?study?.draft:undefined)??''
  const turns=threads[scope]??[]
  const pinned=pin&&wide&&!quiet
  const landing=view.kind==='home'
  const write=(text:string)=>edit(old=>({...old,[slot]:text}))
  const images=photos[slot]??[],citation=citations[slot]
  const recentPictures=sending===scope&&photos[scope]?.length?photos[scope]:
    turns.slice(-6).reverse().find(t=>t.pictures?.length)?.pictures
  const snapshot=(text=value,items=images,ref=citation)=>({text,images:items,citation:ref,topic:study?.topic,version:study?.version})
  function change(text:string,items=images,ref:Ref|null|undefined=citation){
    write(text)
    if(mode!=='对话'||project)return
    attach(old=>({...old,[slot]:items}))
    quote(old=>({...old,[slot]:ref??undefined}))
    recovery.schedule({...snapshot(text,items),citation:ref??undefined},fail)
  }
  async function addFiles(files:File[]){
    if(!files.length)return
    if(pending||mode!=='对话'||project){say('请在全局对话或练习中添加附件，项目资料仍由项目单独管理。');return}
    if(files.length===1&&/\.(pdf|md|txt)$/i.test(files[0].name)){
      if(!files[0].size||files[0].size>128*1024*1024){say('请选择不超过 128 MB 的非空文件。');return}
      importFile(files[0]);return
    }
    const stamp=navigation.current
    await run(async()=>{
      const added=await pictures(files,images)
      if(stamp===navigation.current)change(value,[...images,...added])
    })
  }
  function clearSent(){
    write('');attach(old=>({...old,[slot]:[]}));quote(old=>({...old,[slot]:undefined}))
  }
  function fail(e:unknown){say(e instanceof TypeError?'本机连接中断，请检查服务。':(e as Error).message)}
  async function refresh(){
    const stamp=++generation.current
    try{
      const data=await request<Home>('home',{day:day(new Date())})
      if(stamp!==generation.current)return
      show(data)
      if(data.paused){resetRooms();setTabs([]);remember(undefined);edit({});update({});attach({});quote({});record([]);read(undefined);importFile(undefined);recent(undefined);go({kind:'home'});return}
      if(!restoring.current){
        restoring.current=true
        await recover(data).catch(fail)
      }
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
  async function recover(data:Home){
    const ticket=interrupted()
    const ids=storedIds(),active=sessionStorage.getItem('studio.active')
    if(ids.length){
      const labels=await request<List>('projectTabs',{ids})
      if(navigation.current===0){
        setTabs(labels.items)
        const selected=labels.items.find(p=>p.uid===active)
        if(selected)await open(selected)
        for(const p of labels.items)if(p.uid!==active&&interrupted(p.uid))void activate(p.uid).catch(fail)
      }
    }
    const s=await recovery.load(),d=s.draft
    const matching=d?.topic&&data.study?.topic===d.topic&&d.version===data.study.version?data.study:undefined
    const dest=matching?studyKey(matching):'global'
    if(d&&(d.text||d.images.length||d.citation)){
      if(d.topic&&!matching)say('有旧版练习草稿，已保留，未合入当前主题。')
      else{
        edit(old=>({...old,[dest]:old[dest]??d.text}))
        attach(old=>({...old,[dest]:old[dest]??d.images}))
        quote(old=>({...old,[dest]:d.citation}))
        if(matching&&!ticket&&navigation.current===0)go({kind:'study',study:matching})
      }
    }
    const anchor=sessionStorage.getItem('studio.last')
    if(!ticket){
      if(anchor&&s.last?.uid===anchor&&!matching&&!d?.topic&&navigation.current===0){
        const previous=await recentTurns(anchor)
        if(navigation.current===0){update(old=>({...old,global:previous}));go({kind:'chat'})}
      }
      return
    }
    const target=ticket.lesson&&data.study?studyKey(data.study):'global'
    if(ticket.lesson&&!matching&&!data.study)throw Error('原练习已不可用。')
    if(navigation.current===0)go(ticket.lesson?{kind:'study',study:matching??data.study!}:{kind:'chat'})
    const stamp=navigation.current
    wait(target);sendIn(target);paint('')
    try{
      const previous=target==='global'&&anchor?await recentTurns(anchor).catch(()=>[]):[]
      if(previous.length)update(old=>({...old,[target]:previous}))
      const result=await follow(ticket,undefined,paint)
      if(result.checkpointRevision)recovery.advance(result.checkpointRevision,result.uid)
      if(!ticket.lesson&&!active&&result.uid&&result.checkpointRevision&&stamp===navigation.current)
        rememberTurns(previous,result.uid)
      if(result.text){
        const turn=result.uid?await original(result.uid):{prompt:d?.text??'',answer:result.text,pictures:d?.images}
        update(old=>({...old,[target]:[...previous.filter(t=>t.uid!==turn.uid),turn]}))
        if(result.checkpointRevision&&result.checkpointRevision>=s.revision){
          edit(old=>({...old,[target]:''}));attach(old=>({...old,[target]:[]}));quote(old=>({...old,[target]:undefined}))
        }
      }
    }finally{wait(undefined);sendIn(undefined);paint(undefined)}
  }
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
      if(document.querySelector('dialog[open]'))return
      if(e.altKey&&e.code==='KeyG'){e.preventDefault();jump()}
      if(e.altKey&&e.code==='Backquote'&&tabs.length>1){
        e.preventDefault()
        const index=tabs.findIndex(t=>t.uid===project?.uid)
        void open(tabs[(index+1)%tabs.length])
      }
      if(e.altKey&&e.code==='KeyP'){e.preventDefault();projects()}
      if(e.altKey&&e.code==='KeyI'){e.preventDefault();pop(null);immerse(!quiet)}
    }
    window.addEventListener('keydown',keys);window.addEventListener('resize',onResize)
    return ()=>{window.removeEventListener('keydown',keys);window.removeEventListener('resize',onResize)}
  })
  useEffect(()=>{stick.current=true;scrolled(false)},[scope,landing])
  useEffect(()=>{if(stick.current)end.current?.scrollIntoView({block:'end'})},[scope,turns.length,landing,stream])
  function projects(){
    if(pinned){document.querySelector<HTMLInputElement>('.projects input')?.focus();pop(null)}
    else pop(panel==='projects'?null:'projects')
  }
  function jump(){
    if(!project&&returnTo){void open(returnTo);return}
    if(project)remember(project)
    go({kind:'chat'})
  }
  function go(v:View){
    pick(undefined)
    if(v.kind==='project'){
      sessionStorage.setItem('studio.active',v.room.uid)
      remember(undefined)
    }else{
      sessionStorage.removeItem('studio.active')
      if(v.kind!=='chat')remember(undefined)
    }
    if(v.kind!=='chat'){sessionStorage.removeItem('studio.last');sessionStorage.removeItem('studio.chain')}
    void recovery.flush()
    navigation.current++;pop(null);inspect(false);choose('对话');say('');setView(v)
    requestAnimationFrame(()=>input.current?.focus())
  }
  async function navigate(text:string){
    const target=destination(text)
    if(!target)return false
    const seq=++lookup.current,stamp=navigation.current
    const current=()=>seq===lookup.current&&stamp===navigation.current&&
      (room?room.cursor.value:input.current?.value)?.trim()===text
    const result=await resolveDestination(target)
    if(!current())return true
    if(!result)return false
    const select=(p:Project)=>{
      pick(undefined)
      if(!current())return
      if(room)room.edit({value:'',start:0,end:0})
      else change('')
      if(project?.uid===p.uid){say('已经在这个项目中。');return}
      void open(p)
    }
    if(result.direct)select(result.direct)
    else if(result.options?.length)pick({items:result.options,select})
    else say('没有找到对应的项目，输入已保留。')
    return true
  }
  async function open(p:Project,scene?:string,copyBook=false,studyStart=false){
    const stamp=++navigation.current
    try{
      const next=await activate(p.uid,scene)
      if(stamp!==navigation.current)return
      if(copyBook&&room&&room.uid===p.uid&&room.position.tool==='book'&&room.position.book){
        const {book,edition,section,offset,top,spot}=room.position
        next.remember({book,edition,section,offset,top,spot:structuredClone(spot),tool:'book',wide:true})
        next.localSpot=structuredClone(room.localSpot)
      }
      setTabs(old=>{
        const list=old.filter(t=>t.uid!==p.uid)
        list.splice(old.some(t=>t.uid===p.uid)?old.findIndex(t=>t.uid===p.uid):list.length,0,next.project)
        if(list.length>6)list.splice(list.findIndex(t=>!rooms.get(t.uid)?.busy&&t.uid!==p.uid),1)
        sessionStorage.setItem('studio.projects',JSON.stringify(list.map(t=>t.uid)))
        return list
      })
      next.unread=false
      if(studyStart)next.studyStart=true
      go({kind:'project',room:next})
    }catch(e){if(stamp===navigation.current)fail(e)}
  }
  function dismiss(p:Project){
    const target=rooms.get(p.uid)
    if(target&&[...target.group.values()].some(r=>r.busy||r.dirty)){say('项目仍在回复或保存，可以先切走。');return}
    const next=tabs.filter(t=>t.uid!==p.uid)
    setTabs(next)
    sessionStorage.setItem('studio.projects',JSON.stringify(next.map(t=>t.uid)))
    if(returnTo?.uid===p.uid)remember(undefined)
    if(project?.uid===p.uid){
      if(next.length)void open(next.at(-1)!)
      else go({kind:'home'})
    }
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
    if((!text&&!images.length&&!citation)||pending)return
    pop(null)
    if(mode!=='对话'){
      saved(await (mode==='随手记'?request('note',{text}):request('add',{day:today,title:text})))
      write('');choose('对话');done(mode==='随手记'?'已存入随手记':'已加入今天的日程')
      if(mode==='今天待办')void refresh()
      return
    }
    if(landing&&!images.length&&/^(今天(有什么安排|的日程|的安排)|查看日程)[？?]?$/.test(text)){change('');pop('agenda');return}
    if(!study&&!project&&!images.length&&!citation){
      const name=projectIntent.projectCommand(text)?.create
      if(name!==undefined){
        const prior=turns.at(-1)?.seed
        startProject(prior&&(!name||name===prior.name)?prior:{name})
        change('');return
      }
    }
    if(!study&&await navigate(text))return
    if(home?.demo)throw Error('演示不连接模型。可以用 ＋ 记一笔、添加待办，或打开练习保存思路。')
    if(landing){pop(null);setView({kind:'chat'})}
    const stamp=navigation.current
    const data={text,topic:study?.topic,version:study?.version,images:images.map(p=>p.url),material:citation&&locator(citation),
        visibleTurns:turns.slice(-6).flatMap(t=>t.uid?[t.uid]:[]),
        submitted:await recovery.submit(snapshot())}
    const send=(payload:object)=>follow({id:crypto.randomUUID(),lesson:!!study},payload,paint)
    sendIn(scope);paint('');stick.current=true
    let result
    try{
      result=await send(data)
      if(result.recall?.choices&&!result.text){
        const pick=result.recall.choices.find(c=>confirm('接着「'+c.label+'」聊吗？'))
        if(!pick&&!confirm('不引用这些记录，直接发送吗？'))return
        result=await send({...data,pick:pick?.id,skipRecall:!pick})
      }
    }finally{sendIn(undefined);paint(undefined)}
    if(result.checkpointRevision)recovery.advance(result.checkpointRevision,result.uid)
    if(!study&&!project&&result.uid&&result.checkpointRevision&&stamp===navigation.current)
      rememberTurns(turns,result.uid)
    if(!result.text){void refresh();throw Error('没有收到回复，请核对当前状态。输入已保留。')}
    const answer=result.text
    const eligible=!study&&!project&&!images.length&&!citation&&!result.privateMode&&!result.once&&result.archive==='saved'
    const name=eligible?projectIntent.subjectHint(text):''
    const origin=eligible&&result.uid&&!result.sources?.length&&!result.used&&!result.profileRefs?.length
      ?{uid:result.uid,question:text.slice(0,220),reply:answer.slice(0,480)}:undefined
    // One clarification can follow the initial idea. Never roll the suggestion forward indefinitely.
    const prior=turns.at(-1)?.seed
    const suggestion=name?{name,origin,study:true}:origin&&prior?.origin&&!prior.followup&&/[？?]/.test(prior.origin.reply)
      ?{...prior,followup:origin}:undefined
    update(old=>({...old,[scope]:[...(old[scope]??[]),{uid:result.uid,prompt:text,answer,pictures:images,sources:result.sources,seed:suggestion}]}))
    clearSent()
    if(!project&&!result.checkpointRevision&&result.archive!=='incomplete'&&!result.privateMode&&!result.once)
      await recovery.submit({...snapshot('',[]),citation:undefined})
    if(stamp===navigation.current){
      if(result.archive&&result.archive!=='saved')say('回复尚未归档，请保留本页。')
    }else done((project?.name??study?.topic??'全局助手')+' 已回复')
    void refresh()
  }
  async function saveProgress(){
    if(!study?.question||!value.trim())return
    const stamp=navigation.current
    saved(await request('draft',{topic:study.topic,question:study.question,version:study.version,attempt:value.trim()}))
    await recovery.submit({...snapshot('',[]),citation:undefined})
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
      {(tabs.length>1||(!project&&tabs.length>0))&&<div className="spaces">
        {tabs.map(t=>{
          const r=rooms.get(t.uid)
          const same=tabs.some(v=>v.uid!==t.uid&&v.name===t.name)
          const label=same&&t.workspace?t.workspace+' / '+t.name:t.name
          return <div key={t.uid} aria-current={project?.uid===t.uid}>
            <button title={label} onClick={()=>void open(t)}>{(r?.busy||r?.unread)&&<i className={r.busy?'working':''}/>}<span>{label}</span></button>
            <button className="dismiss" title="收起项目" onClick={()=>dismiss(t)}><Icon icon={X} size={13}/></button>
          </div>
        })}
      </div>}
      <div className="fill"/>
      {home.demo&&<small className="demo">本机演示</small>}
      <button title="今日安排与活动" onClick={()=>pop('agenda')}><Icon icon={CalendarDays} size={20}/></button>
      <button title="沉浸模式 Alt+I" onClick={()=>{pop(null);immerse(true)}}><Icon icon={Focus} size={20}/></button>
      <button title="设置" onClick={()=>pop('settings')}><Icon icon={Settings2} size={20}/></button>
    </nav>:<button className="exit" title="退出沉浸 Esc" onClick={()=>immerse(false)}><Icon icon={Expand}/></button>}
    <div className={pinned?'body pinned':'body'}>
      {panel&&!(pinned&&panel==='projects')&&<button className="mask" aria-label="关闭浮层" onClick={()=>pop(null)}/>}
      {(pinned||panel==='projects')&&<Projects key={seed?'create':'list'} seed={seed} pin={pin} toggle={()=>{togglePin();pop(null)}} close={()=>{if(pinned)togglePin();pop(null)}}
        active={project?.uid} open={(p,start)=>void open(p,undefined,false,start)} global={jump}/>}
      {room?<Suspense fallback={<main>正在打开项目…</main>}>
        <ProjectScene key={room.slot} room={room} switchScene={(id,copy)=>void open(room.project,id,copy)} navigate={navigate} back={back} global={jump} projects={projects} demo={home.demo}/>
      </Suspense>:<main onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void addFiles([...e.dataTransfer.files])}}>
        {landing?<Landing now={now} home={home} last={last} resume={resume} agenda={()=>pop('agenda')} focus={()=>input.current?.focus()}/>:
          <article key={scope} onScroll={e=>{
            const a=e.currentTarget
            stick.current=a.scrollHeight-a.scrollTop-a.clientHeight<72
            scrolled(!stick.current)
          }}>
            <div className="threadHead"><button onClick={back}><Icon icon={ArrowLeft} size={16}/>首页</button>
              <h1>{study?.node??study?.topic??'全局助手'}</h1>
              {returnTo&&<button className="original" onClick={jump} title="回到项目 Alt+G">返回 {returnTo.name}</button>}
              {recentPictures&&<button className="original" aria-expanded={reference} onClick={()=>inspect(!reference)}>
                {reference?'收起图片':'看原图'}</button>}
              {reference&&recentPictures&&<div className="reference"><Gallery items={recentPictures}/></div>}
            </div>
            {study&&(study.needsCheck?<p>教材依据有更新，<a href="/">去经典界面核对原文</a></p>:<p>{study.question}</p>)}
            {!study&&!turns.length&&!sending&&<p>{project?'在这里接着讨论这个项目。':'想从哪里开始？'}</p>}
            {(sending===scope?[...turns,{prompt:drafts[scope]||'正在处理',pictures:photos[scope],answer:stream||'正在等待回复…',sources:undefined}]:turns).map((t,i)=>
              <div key={i} className={i===turns.length?'live':undefined}>
              <Gallery items={t.pictures}/>{t.prompt&&<p className="mine">{t.prompt}</p>}<Message text={t.answer} streaming={i===turns.length}/>
              {!pending&&i===turns.length-1&&turns[i].seed&&<button className="experiment startProject" onClick={()=>startProject(turns[i].seed!)}>把「{turns[i].seed?.name}」建为项目 ↗</button>}
              {t.sources?.map((ref,j)=><button key={j} onClick={()=>read(locator(ref))}>来源 {j+1} · 第 {ref.section} 节</button>)}</div>)}
            <div ref={end}/>
          </article>}
        <div className="dock">
          {!landing&&above&&!notice&&<button className="latest" onClick={()=>{stick.current=true;end.current?.scrollIntoView({block:'end'})}}>回到最新 ↓</button>}
          {notice&&<button role="status" onClick={()=>say('')}>{notice}<Icon icon={X} size={14}/></button>}
          <div className="composer">
            {sending!==slot&&<Gallery items={images} remove={i=>{if(!pending)change(value,images.filter((_,j)=>j!==i))}}/>}
            {citation&&<button disabled={pending} onClick={()=>change(value,images,null)}>引用第 {citation.section} 节 <Icon icon={X} size={14}/></button>}
            <input hidden ref={picker} type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,.pdf,.md,.txt"
              onChange={e=>{void addFiles([...(e.target.files??[])]);e.target.value=''}}/>
            <textarea ref={input} aria-label="输入内容" rows={1} maxLength={mode==='今天待办'?180:mode==='随手记'?1500:16000}
              readOnly={busySlot===slot} value={sending===slot?'':value} placeholder={sending===slot?'正在回复…':mode!=='对话'?mode+'…':study?'写下思路，或问我一个问题…':project?'聊聊这个项目…':'想聊什么，或有什么事交给我？'}
              onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();void addFiles([...e.clipboardData.files])}}}
              onChange={e=>change(e.target.value)} onKeyDown={e=>{
                if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void run(submit)}
              }}/>
            <footer>
              <button title="快速记录" onClick={()=>pop(panel==='add'?null:'add')}><Icon icon={Plus} size={21}/></button>
              {mode==='对话'&&!project&&<button title="添加图片或资料" disabled={pending} onClick={()=>picker.current?.click()}><Icon icon={Paperclip}/></button>}
              {mode!=='对话'?<button onClick={()=>choose('对话')}>{mode}<Icon icon={X} size={15}/></button>:
                <button className="context" onClick={projects}><Icon icon={Sparkles} size={16}/><span>{project?.name??study?.topic??'全局助手'}</span><Icon icon={ChevronDown} size={14}/></button>}
              <div className="fill"/>
              {mode==='对话'&&!pending&&/[$\\`]|(^|\n)(?:#|\|)/.test(value)&&<button className="preview" onClick={()=>previewing(true)}>预览</button>}
              {study?.question&&!study.needsCheck&&mode==='对话'&&!images.length&&!citation&&<button disabled={pending||!value.trim()||value.length>2000} onClick={()=>void run(saveProgress)}>保存思路</button>}
              {sending===slot?<button className="stop" title="停止回答" onClick={()=>void stop().catch(fail)}><Icon icon={Square} size={16}/></button>:
                <button className="send" title="发送 Enter" disabled={pending||(!value.trim()&&!images.length&&!citation)} onClick={()=>void run(submit)}>
                  {pending?'…':<Icon icon={ArrowUp} size={21}/>}</button>}
            </footer>
          </div>
          {panel==='add'&&<aside className="quick">{(['随手记','今天待办'] as const).map(m=>
            <button key={m} onClick={()=>{choose(m);pop(null);input.current?.focus()}}><Icon icon={m==='随手记'?NotebookPen:CalendarDays}/>{m}</button>)}</aside>}
        </div>
      </main>}
      {preview&&<Overlay close={()=>previewing(false)}><small>发送前预览 · 仅本机</small><Message text={value}/></Overlay>}
      {book&&<Importer file={book} study={home.study} close={()=>importFile(undefined)}
        insert={text=>{importFile(undefined);if(text.length+value.length+1>16000)say('文件过长，请导入阅读。');else change([value,text].filter(Boolean).join('\n'))}}
        read={ref=>{importFile(undefined);read(ref)}}/>}
      {reader&&<Reader source={reader} close={()=>read(undefined)} cite={home.study?.topic===reader.topic&&!project&&!pending?ref=>{
        read(undefined)
        if(study)change(value,images,ref)
        else{
          const s=home.study!,target=studyKey(s)
          quote(old=>({...old,[target]:ref}));go({kind:'study',study:s})
        }
      }:undefined}/>}
      {choices&&<Overlay close={()=>pick(undefined)}><div className="candidates">
        <h3>要回到哪个项目？</h3>
        {choices.items.map(p=><button key={p.uid} data-project={p.uid} onClick={()=>choices.select(p)}>{p.workspace||'独立项目'} / {p.name}</button>)}
      </div></Overlay>}
      {room&&notice&&<button className="roomNotice" role="status" onClick={()=>say('')}>{notice}</button>}
      {(panel==='agenda'||panel==='settings')&&<aside className="right">
        <header><b>{panel==='agenda'?'今日安排':'设置'}</b><button title="关闭" onClick={()=>pop(null)}><Icon icon={X}/></button></header>
        {panel==='agenda'?<>
          {home.tasks.map(t=><button key={t.uid} disabled={pending} title="标为完成" onClick={()=>void run(async()=>{
            saved(await request('edit',{uid:t.uid,version:t.version,done:true}));await refresh()
          })}><Icon icon={CircleCheck} size={17}/><strong>{t.time}</strong>{t.title}</button>)}
          {!home.tasks.length&&<small>今天没有安排。</small>}
          <button onClick={()=>{if(project)jump();choose('今天待办');pop(null);input.current?.focus()}}><Icon icon={Plus}/>今天待办</button>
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
