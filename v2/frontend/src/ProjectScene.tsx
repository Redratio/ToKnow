import {lazy,Suspense,useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react'
import {ArrowLeft,ArrowUp,BookOpen,ChevronDown,PanelsTopLeft,Square,X} from 'lucide'
import {Icon} from './parts'
import {Message} from './Message'
import {scoped,type History} from './desk'
import {stop} from './stream'
import type {Room} from './rooms'
import './scene.css'

const Tools=lazy(()=>import('./Tools').then(m=>({default:m.Tools})))

export function ProjectScene({room,back,projects,global,demo}:{room:Room,back:()=>void,projects:()=>void,global:()=>void,demo:boolean}){
  useSyncExternalStore(room.subscribe,room.snapshot)
  const editor=useRef<HTMLTextAreaElement>(null),article=useRef<HTMLElement>(null)
  const sticky=useRef(true)
  const [above,setAbove]=useState(false)
  const [loading,wait]=useState(false)
  const {history:h,cursor,position,busy}=room
  const tool=position.tool
  function bottom(){
    const a=article.current
    if(a)a.scrollTop=a.scrollHeight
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
  useEffect(()=>{if(sticky.current)bottom()},[room.stream,h.head,busy])
  useEffect(()=>{
    const keys=(e:KeyboardEvent)=>{
      if(e.isComposing||document.querySelector('dialog[open]'))return
      if(e.altKey&&e.code==='KeyR'){e.preventDefault();room.tool(tool==='closed'?'shelf':'closed')}
      if(e.key==='Escape'&&tool!=='closed'&&!document.querySelector('.mask,.quiet'))room.tool('closed')
    }
    window.addEventListener('keydown',keys)
    return ()=>window.removeEventListener('keydown',keys)
  },[room,tool])
  async function earlier(){
    wait(true)
    try{
      const page=await scoped<History>(room.uid,'projectHistory',{before:h.before})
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
  function submit(){
    if(demo){room.message='演示仅支持本机操作。';room.notify();return}
    bottom();void room.ask()
  }
  return <div className={'scene '+(tool!=='closed'?'split':'')}>
    <main onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();room.tool('shelf');room.message='请从本机资料库选择要关联的资料。';room.notify()}}>
      <article ref={article} onScroll={e=>{
        const a=e.currentTarget
        sticky.current=a.scrollHeight-a.scrollTop-a.clientHeight<64
        setAbove(!sticky.current)
      }}>
        <div className="threadHead">
          <button onClick={back}><Icon icon={ArrowLeft} size={16}/>首页</button>
          <h1 title={h.name}>{h.name}</h1>
          <button className="original" title="项目资料 Alt+R" aria-expanded={tool!=='closed'}
            onClick={()=>room.tool(tool==='closed'?'shelf':'closed')}><Icon icon={BookOpen} size={17}/>{tool==='closed'?'资料与工具':'收起'}</button>
        </div>
        {h.before&&<button disabled={loading} onClick={earlier}>更早的讨论</button>}
        {!h.items.length&&!busy&&<div className="startHere">
          {h.workspace&&<small>{h.workspace}</small>}
          <p>{h.lastBook?'上次读到的资料已保留。':'在这里讨论这个项目。'}</p>
          {tool==='closed'&&<button onClick={()=>room.tool(h.lastBook?'book':'shelf')}>{h.lastBook?'接着读':'查看资料'}</button>}
        </div>}
        {h.items.slice().reverse().map((t,i)=><div key={h.items.length-i}>
          <p className="mine">{t.prompt}</p>{t.answer&&<Message text={t.answer}/>}
        </div>)}
        {busy&&<div className="live"><p className="mine">{cursor.value}</p><Message streaming text={room.stream||'正在等待回复…'}/></div>}
      </article>
      <div className="dock">
        {above&&!room.message&&<button className="latest" onClick={bottom}>回到最新 ↓</button>}
        {room.message&&<div className="draftStatus" role="status">{room.message}
          {room.conflict?<><button onClick={()=>void room.reconcile(false).catch(report)}>读取本机版本</button>
            <button onClick={()=>void room.reconcile(true).catch(report)}>保留我的版本</button></>:
            <button onClick={()=>{room.message='';room.notify()}}><Icon icon={X} size={15}/></button>}</div>}
        <div className="composer">
          <textarea ref={editor} rows={1} aria-label="输入内容" maxLength={16000} value={busy?'':cursor.value}
            readOnly={busy} placeholder={busy?'可以切到其他项目，回复会在这里继续…':'聊聊这个项目…'}
            onChange={change} onSelect={()=>{if(!busy&&editor.current?.value===room.cursor.value)change()}}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();if(!room.conflict&&!busy&&cursor.value.trim())submit()}}}/>
          <footer>
            <button title="全局助手 Alt+G" onClick={global}><Icon icon={PanelsTopLeft} size={18}/></button>
            <button className="context" onClick={projects}><span>{h.name}</span><Icon icon={ChevronDown} size={14}/></button>
            <div className="fill"/>
            {!busy&&cursor.value&&<button className="preview" onClick={()=>room.tool(tool==='preview'?'closed':'preview')}>预览</button>}
            {busy?<button className="stop" title="停止回答" onClick={()=>void stop(room.uid).catch(report)}><Icon icon={Square} size={16}/></button>:
              <button className="send" title="发送 Enter" disabled={room.conflict||!cursor.value.trim()} onClick={submit}><Icon icon={ArrowUp} size={21}/></button>}
          </footer>
        </div>
      </div>
    </main>
    {tool!=='closed'&&<Suspense fallback={<aside className="toolbox">正在打开…</aside>}><Tools room={room}/></Suspense>}
  </div>
}
