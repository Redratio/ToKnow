import {lazy,Suspense,useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react'
import {ArrowLeft,ArrowUp,BookOpen,ChevronDown,PanelsTopLeft,Paperclip,Plus,Square,X} from 'lucide'
import {Gallery,Importer} from './Attachments'
import {Icon} from './parts'
import {Block,Message} from './Message'
import {catalog,inputs,initial,valid,type ActivityId,type Activity} from './activities'
import {scoped,type History} from './desk'
import {stop} from './stream'
import type {Room} from './rooms'
import './scene.css'

const Tools=lazy(()=>import('./Tools').then(m=>({default:m.Tools})))
const Step=lazy(()=>import('./Study').then(m=>({default:m.Step})))
const Evidence=lazy(()=>import('./Study').then(m=>({default:m.Evidence})))

export function ProjectScene({room,back,projects,global,demo,navigate,switchScene}:{room:Room,back:()=>void,projects:()=>void,global:()=>void,demo:boolean,navigate:(text:string)=>Promise<boolean>,switchScene:(id:string,copy?:boolean)=>void}){
  useSyncExternalStore(room.subscribe,room.snapshot)
  const editor=useRef<HTMLTextAreaElement>(null),article=useRef<HTMLElement>(null)
  const picker=useRef<HTMLInputElement>(null)
  const [file,setFile]=useState<File>()
  const sticky=useRef(true)
  const lastTop=useRef(0)
  const [above,setAbove]=useState(false)
  const [loading,wait]=useState(false)
  const {history:h,cursor,position,busy}=room
  const tool=position.tool
  const scenes=new Map([['','主讨论']])
  for(const id of room.tabs)scenes.set(id,h.scenes?.find(s=>s.scene===id)?.label||room.group.get(id)?.history.items.at(-1)?.prompt.slice(0,28)||'独立草稿')
  function hideScene(id:string){
    const r=room.group.get(id)
    if(r?.busy||r?.conflict||r?.staging){room.message='请先处理这处讨论中的回复或保存冲突。';room.notify();return}
    room.showTabs(room.tabs.filter(s=>s!==id))
    if(id===room.scene)switchScene('')
  }
  const wide=position.wide&&tool!=='closed'&&tool!=='shelf'&&tool!=='notes'
  function nextScene(copy=false){
    if(room.staging||room.conflict)return
    switchScene(crypto.randomUUID(),copy)
  }
  function launch(turn:string,kind:ActivityId,auto=false,plot?:boolean,snapshot?:Activity){
    const t=h.items.find(v=>v.uid===turn)
    if(!t)return
    const data=inputs(t,position.sent)
    const prior=Array.isArray(position.states)?position.states.find(s=>s?.turn===turn&&s.kind===kind):undefined
    const state=snapshot??(valid(prior,data)?prior:initial(t,kind))
    if(state.kind!==kind||state.turn!==turn)return
    if(valid(state,data)){
      const chosen=plot===undefined?state:{...state,plot}
      room.launch(chosen,auto)
      if(plot!==undefined)room.adjust(chosen)
    }
  }
  useEffect(()=>{
    if(!position.offer||busy)return
    const t=h.items[0]?.uid===position.offer?h.items[0]:undefined
    room.remember({offer:undefined})
    if(!t?.uid||cursor.value||!article.current||innerWidth<960)return
    if(inputs(t).offers&&(tool==='closed'||tool==='output'&&room.title&&t.prompt.includes(room.title))){
      launch(t.uid,'offers',true);return
    }
    const view=position.views?.find(v=>v.answer===t.uid)
    if(view&&(tool==='closed'||tool==='activity'&&position.activity?.turn===view.turn)){
      if(view.mode==='sheet'||view.mode==='ac')launch(view.turn,view.mode,true,undefined,view.snapshot)
      else launch(view.turn,'balance',true,view.mode==='curve',view.snapshot)
      return
    }
    if(tool!=='closed'||article.current.clientWidth<660)return
    const data=inputs(t,position.sent)
    // An equation in ordinary prose makes a lab available, not an instruction to open it.
    if(data.circuit&&data.image)launch(t.uid,'balance',true)
    else if(data.image)launch(t.uid,'figure',true)
  },[room,busy,h.head])
  function add(files:File[]){
    if(!files.length||busy||room.staging)return
    if(files.some(f=>/\.csv$/i.test(f.name))||files.length===2&&files.every(f=>/\.(txt|md)$/i.test(f.name))){
      const title=tool==='output'?room.title:undefined
      room.staging=true
      room.notify()
      void import('./work').then(m=>m.prepare(files,title)).then(work=>{
        room.work=work;room.message='';room.tool('work')
      }).catch(report).finally(()=>{room.staging=false;room.notify()})
      return
    }
    if(files.length===1&&/\.(md|txt|pdf)$/i.test(files[0].name)){
      if(!files[0].size||files[0].size>128*1024*1024)return report(Error('请选用不超过 128 MB 的非空文件。'))
      setFile(files[0])
    }else void room.stage(files)
  }
  useEffect(()=>{
    if(tool!=='closed'||position.muted||busy||!cursor.value||innerWidth<920)return
    const timer=setTimeout(()=>{
      if(!position.muted&&position.tool==='closed'&&!room.busy&&/\$[^$\n]+\$|\\\[.+\\\]|^\|.+\|\s*\n\|[- :|]+\|/m.test(cursor.value))
        room.tool('preview',true)
    },350)
    return ()=>clearTimeout(timer)
  },[room,cursor.value,tool,busy])
  function bottom(){
    const a=article.current
    if(a){a.scrollTop=a.scrollHeight;lastTop.current=a.scrollTop}
    sticky.current=true;setAbove(false)
  }
  function report(e:unknown){room.message=(e as Error).message;room.notify()}
  function keep(){
    const field=editor.current
    if(field&&!room.busy&&field.value===room.cursor.value)change()
    const a=article.current
    if(a)room.remember({scroll:sticky.current?undefined:a.scrollTop,head:room.history.head})
    void room.flush()
  }
  useLayoutEffect(()=>{
    room.unread=false
    const el=editor.current!
    el.focus({preventScroll:true})
    el.setSelectionRange(cursor.start,cursor.end)
    if(position.scroll!=null&&position.head===h.head){
      sticky.current=false;setAbove(true);article.current!.scrollTop=position.scroll
    }else bottom()
    const hide=()=>{if(document.hidden)keep()}
    const capture=()=>{if(!room.busy&&el.value===room.cursor.value)change()}
    el.addEventListener('selectionchange',capture)
    el.addEventListener('blur',capture)
    document.addEventListener('visibilitychange',hide)
    window.addEventListener('pagehide',keep)
    return ()=>{
      el.removeEventListener('selectionchange',capture)
      el.removeEventListener('blur',capture)
      keep();document.removeEventListener('visibilitychange',hide)
      window.removeEventListener('pagehide',keep)
    }
  },[room])
  useLayoutEffect(()=>{if(sticky.current)bottom()},[room.stream,h.head,busy])
  useLayoutEffect(()=>{
    // Both lazy message content and a delayed course step can move the bottom.
    const a=article.current!
    const resize=new ResizeObserver(()=>{if(sticky.current)bottom()})
    resize.observe(a)
    if(a.lastElementChild)resize.observe(a.lastElementChild)
    return ()=>resize.disconnect()
  },[room,h.head,busy])
  useEffect(()=>{
    const keys=(e:KeyboardEvent)=>{
      if(e.isComposing||document.querySelector('dialog[open]'))return
      if(e.altKey&&e.code==='KeyR'){e.preventDefault();room.tool(tool==='closed'?'shelf':'closed')}
      if(e.altKey&&e.code==='KeyN'){e.preventDefault();nextScene()}
      if(e.altKey&&e.code==='KeyW'&&tool!=='closed'){e.preventDefault();room.remember({wide:!position.wide});room.notify()}
      if(e.key==='Escape'&&tool!=='closed'&&!document.querySelector('.mask,.quiet'))room.tool('closed')
    }
    window.addEventListener('keydown',keys)
    return ()=>window.removeEventListener('keydown',keys)
  },[room,tool])
  async function earlier(){
    wait(true)
    try{
      const page=await scoped<History>(room.uid,'projectHistory',{before:h.before,scene:room.scene||undefined})
      if(!page.items||room.history!==h)return
      const a=article.current,old=a?.scrollHeight??0
      h.items.push(...page.items);h.before=page.before;room.notify()
      if(a)requestAnimationFrame(()=>{a.scrollTop+=a.scrollHeight-old})
    }catch(e){report(e)}finally{wait(false)}
  }
  function change(){
    const el=editor.current!
    room.edit({value:el.value,start:el.selectionStart,end:el.selectionEnd})
  }
  async function submit(){
    const text=cursor.value.trim()
    if(!room.photos.length){
      if(/^(?:另开|新开)(?:一个)?(?:独立)?(?:讨论|对话|现场)[。！!]?$/u.test(text)){
        room.edit({value:'',start:0,end:0});nextScene();return
      }
      const kind=/^(?:打开|看看|调出)?节点电压实验[。！!]?$/u.test(text)?'balance':
        /^(?:打开|对照|查看)(?:上次的?)?(?:原图|题图)[。！!]?$/u.test(text)?'figure':undefined
      if(kind){
        const turn=h.items.find(t=>t.uid&&catalog[kind].available(inputs(t,position.sent)))
        if(!turn?.uid){report(Error('最近的对话里没有可用的'+catalog[kind].title+'。'));return}
        room.edit({value:'',start:0,end:0})
        launch(turn.uid,kind);return
      }
      const action=/^(?:打开|查看)?项目想法[。！!]?$/u.test(text)?'notes':
        /^(?:接着读|继续读|打开|查看)(?:上次的?)?(?:教材|讲义|资料)[。！!]?$/u.test(text)?
          (position.book||h.lastBook?'book':'shelf'):undefined
      if(action){
        room.edit({value:'',start:0,end:0})
        if(action==='book'&&!position.book)room.remember({book:h.lastBook})
        room.tool(action);return
      }
    }
    try{if(await navigate(text))return}catch(e){report(e);return}
    if(room.cursor.value.trim()!==text||!editor.current)return
    if(demo){room.message='演示仅支持本机操作。';room.notify();return}
    bottom();void room.ask()
  }
  const ready=!room.conflict&&!busy&&!room.staging&&!!(cursor.value.trim()||room.photos.length)
  return <div className="sceneStack">
    {scenes.size>1&&<div className="sceneTabs" aria-label="项目内的讨论">
      {[...scenes].map(([id,title],i)=>{
        const r=room.group.get(id)
        const label=r?.position.tool==='book'?(r.position.spot?.open?'教材实验':'阅读'):r?.position.tool==='activity'&&r.position.activity?catalog[r.position.activity.kind]?.title:title
        return <div key={id} aria-current={room.scene===id}>
          <button title={title} onClick={()=>{if(room.scene!==id)switchScene(id)}}>
            <small>{String(i+1).padStart(2,'0')}</small><span>{label}</span>{r?.busy?' …':r?.unread?' ●':''}</button>
          {id&&<button className="hideScene" title="收起讨论，可从项目资料找回" onClick={()=>hideScene(id)}><Icon icon={X} size={13}/></button>}
        </div>
      })}
    </div>}
    <div className={'scene '+(tool!=='closed'?'split':'')+(wide?' contentFirst':'')} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();add([...e.dataTransfer.files])}}>
    {file&&<Importer file={file} project={room.project} close={()=>setFile(undefined)} read={(ref,r)=>{
      setFile(undefined)
      if(room.history.draft.epoch===r.previous)room.history.draft.epoch=r.epoch
      room.remember({book:ref.uid,top:0});room.tool('book')
    }}/>}
    <main>
      <article ref={article} onScroll={e=>{
        const a=e.currentTarget
        // Layout and scroll anchoring also dispatch scroll events. Only an
        // upward move should detach an already pinned transcript.
        const near=a.scrollHeight-a.scrollTop-a.clientHeight<64
        if(near||a.scrollTop<lastTop.current)sticky.current=near
        lastTop.current=a.scrollTop
        setAbove(!sticky.current)
      }}>
        <div className="threadHead">
          <button onClick={back}><Icon icon={ArrowLeft} size={16}/>首页</button>
          <h1 title={h.name}>{h.name}</h1>
          <button className="newScene" disabled={room.staging||room.conflict} title="同项目另开讨论 Alt+N" onClick={()=>nextScene()}><Icon icon={Plus} size={17}/></button>
          <button className="original" title="项目资料 Alt+R" aria-expanded={tool!=='closed'}
            onClick={()=>room.tool(tool==='closed'?'shelf':'closed')}><Icon icon={BookOpen} size={17}/>{tool==='closed'?'资料与工具':'收起'}</button>
        </div>
        {h.before&&<button disabled={loading} onClick={earlier}>更早的讨论</button>}
        {!h.items.length&&!busy&&<div className="startHere">
          {h.workspace&&<small>{h.workspace}</small>}
          <p>{h.lastBook?'上次读到的资料已保留。':h.exploration?h.exploration.question:'在这里讨论这个项目。'}</p>
          {tool==='closed'&&<button onClick={()=>room.tool(h.lastBook?'book':'shelf')}>{h.lastBook?'接着读':'查看资料'}</button>}
        </div>}
        {h.items.slice().reverse().map((t,i)=><div key={t.uid??h.items.length-i}>
          {t.prompt.includes('$')?<div className="mine"><Block text={t.prompt}/></div>:<p className="mine">{t.prompt}</p>}
          {t.answer&&<Message compactQuotes={!!inputs(t).offers&&tool==='activity'&&position.activity?.turn===t.uid}
            text={t.uid&&inputs(t).offers?t.answer.slice(0,t.answer.lastIndexOf('试算上限 · ')).trim()||'报价已整理。':t.answer}/>}
          {t.uid&&inputs(t).offers&&!(tool==='activity'&&position.activity?.kind==='offers'&&position.activity.turn===t.uid)&&
            <button className="experiment" onClick={()=>launch(t.uid!,'offers')}>试改预算和交期 ↗</button>}
          {t.uid&&(t.route||t.skill)&&<Suspense fallback={null}><Evidence room={room} turn={t}/></Suspense>}
          {t.outputTitle&&<button className="experiment" onClick={()=>{room.title=t.outputTitle;room.tool('output')}}>查看成果 · {t.outputTitle} ↗</button>}
          {t.uid&&inputs(t,position.sent).ac&&(position.states?.some(s=>s.turn===t.uid&&s.kind==='ac')||!position.views?.some(v=>v.answer===t.uid&&v.mode==='ac'))&&
            <button className="experiment" onClick={()=>launch(t.uid!,'ac')}>交流实验 ↗</button>}
          {t.uid&&inputs(t,position.sent).sheet&&(position.states?.some(s=>s.turn===t.uid&&s.kind==='sheet')||!position.views?.some(v=>v.answer===t.uid&&v.mode==='sheet'))&&
            <button className="experiment" onClick={()=>launch(t.uid!,'sheet')}>{position.states?.some(s=>s.turn===t.uid&&s.kind==='sheet')?'继续分析':'查看数据'} ↗</button>}
          {t.uid&&inputs(t,position.sent).circuit&&<button className="experiment" onClick={()=>launch(t.uid!,'balance')}>调整电流方向 ↗</button>}
          {t.uid&&position.sent?.some(p=>p.uid===t.uid)&&<button className="experiment" onClick={()=>launch(t.uid!,'figure')}>对照原图 ↗</button>}
          {position.views?.filter(v=>v.answer===t.uid&&h.items.some(row=>row.uid===v.turn)).map(v=>
            <button key={v.answer} className="experiment viewLink" onClick={()=>v.mode==='sheet'||v.mode==='ac'?launch(v.turn,v.mode,false,undefined,v.snapshot):launch(v.turn,'balance',false,v.mode==='curve',v.snapshot)}>
              {v.mode==='ac'?'查看当时的相位':v.mode==='sheet'?'查看当时的数据':v.mode==='curve'?'查看当时的曲线':'查看当时的电路'} ↗</button>)}
        </div>)}
        {busy&&<div className="live"><p className="mine">{cursor.value}</p><Message streaming text={room.stream||'正在等待回复…'}/></div>}
      </article>
      <div className="dock">
        {(h.course||(h.exploration||room.studyStart)&&!h.items.length)&&<Suspense fallback={null}><Step room={room}/></Suspense>}
        {above&&!room.message&&<button className="latest" onClick={bottom}>回到最新 ↓</button>}
        {room.message&&<div className="draftStatus" role="status">{room.message}
          {room.conflict?<><button onClick={()=>void room.reconcile(false).catch(report)}>读取本机版本</button>
            <button onClick={()=>void room.reconcile(true).catch(report)}>保留我的版本</button></>:
            <button onClick={()=>{room.message='';room.notify()}}><Icon icon={X} size={15}/></button>}</div>}
        <div className="composer">
          <input hidden ref={picker} type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,.pdf,.md,.txt,.csv"
            onChange={e=>{add([...(e.target.files??[])]);e.target.value=''}}/>
          {!busy&&<Gallery items={room.photos} remove={i=>void room.stage([],i)}/>}
          {room.staging?<small>正在本机整理文件…</small>:!!room.photos.length&&<small>{busy?'本轮附图':'发送时仅随本轮附图 · 本机临时保留'}</small>}
          <textarea ref={editor} rows={1} aria-label="输入内容" maxLength={16000} value={busy?'':cursor.value}
            readOnly={busy} placeholder={busy?'可以切到其他项目，回复会在这里继续…':'聊聊这个项目…'}
            onPaste={e=>{if(e.clipboardData.files.length){e.preventDefault();add([...e.clipboardData.files])}}}
            onChange={change} onSelect={()=>{if(!busy&&editor.current?.value===room.cursor.value)change()}}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();if(ready)submit()}}}/>
          <footer>
            <button title="全局助手 Alt+G" onClick={global}><Icon icon={PanelsTopLeft} size={18}/></button>
            <button title="添加图片或资料 · 可对照两份文本或分析 CSV" disabled={busy||room.staging} onClick={()=>picker.current?.click()}><Icon icon={Paperclip} size={17}/></button>
            <button className="context" onClick={projects}><span>{h.name}</span><Icon icon={ChevronDown} size={14}/></button>
            <div className="fill"/>
            {!busy&&!room.photos.length&&tool==='book'&&room.reader&&<button className="linkControls" aria-pressed={!room.omitControls}
              onClick={()=>{room.omitControls=!room.omitControls;room.notify()}}>
              {room.omitControls?'本次不带教材':room.reader.passage.figure?'带上整页图':'带上选段'}</button>}
            {!busy&&!room.photos.length&&tool==='activity'&&<button className="linkControls"
              aria-pressed={!room.omitControls} title="随问题附上当前读数和最近操作，不发送原图。点击可单次关闭。"
              onClick={()=>{room.omitControls=!room.omitControls;room.notify()}}>
              {room.omitControls?'本次不带操作':'带上操作'}</button>}
            {!busy&&cursor.value&&<button className="preview" onClick={()=>room.tool(tool==='preview'?'closed':'preview')}>预览</button>}
            {busy?<button className="stop" title="停止回答" onClick={()=>void stop(room.uid).catch(report)}><Icon icon={Square} size={16}/></button>:
              <button className="send" title="发送 Enter" disabled={!ready} onClick={submit}><Icon icon={ArrowUp} size={21}/></button>}
          </footer>
        </div>
      </div>
    </main>
    {tool!=='closed'&&<Suspense fallback={<aside className="toolbox">正在打开…</aside>}><Tools room={room} branch={()=>nextScene(true)} switchScene={switchScene}/></Suspense>}
  </div></div>
}
