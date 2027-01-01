import {Component,lazy,Suspense,useEffect,useReducer,useRef,useState,type ReactNode} from 'react'
import {catalog,inputs,valid} from './activities'
import {ArrowLeft,ArrowRight,Maximize2,Minimize2,X} from 'lucide'
import {scoped,type Turn} from './desk'
import {Icon} from './parts'
import {Message} from './Message'
import type {Room} from './rooms'
import {ReadingLab} from './ReadingLab'

type Mark={revision:number,section:number,offset:number}
export type Book={title:string,uid:string,topic:string,version:number,revision:number,latest?:number,excerpts?:boolean,figures?:boolean,reading?:Mark}
export type Page={quote:string,heading?:string,revision?:number,section:number,offset:number,nextOffset?:number,nextSection?:number,page?:number,hasImage?:boolean,canQuote?:boolean}
import {Course,type StudyShelf} from './Study'
type Shelf=StudyShelf&{books:Book[],loose:Book[],outputs?:{title:string,state:string}[]}
type Props={room:Room}
const label={shelf:'项目资料',notes:'项目想法',book:'阅读',output:'成果版本',preview:'实时预览',image:'对照图片',activity:'本轮工具',closed:'',work:'本机对照'}
const Workbench=lazy(()=>import('./Workbench'))
const Changes=lazy(()=>import('./Workbench').then(m=>({default:m.Changes})))

class ToolBoundary extends Component<{children:ReactNode}>{
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  render(){return this.state.failed?<p role="alert">工具暂不可用，可以继续查看原回答。</p>:this.props.children}
}

function ActivityView({room}:Props){
  const [,redraw]=useReducer(n=>n+1,0)
  const s=room.position.activity
  const source=room.history.items.find(t=>t.uid&&t.uid===s?.turn)
  const data=source&&inputs(source,room.position.sent)
  if(!data||!valid(s,data))return <small>原对话不在当前记录中或工具已换版，请从原回答重新打开。</small>
  const Panel=catalog[s.kind].Panel
  if(s.kind==='offers'){
    const title=/「([^」]+)」/.exec(source!.prompt)?.[1]
    const latest=title&&room.history.items.find(t=>t.outputTitle===title)
    if(latest&&latest.outputState!=='retired')data.title=title
  }
  function insert(line:string){
    const {value,end}=room.cursor
    const text=value.slice(0,end)+line+value.slice(end)
    if(room.busy||room.conflict||text.length>16000){
      room.message='当前无法插入，请先检查草稿长度、冲突或等待回复。';room.notify();return
    }
    const at=end+line.length
    room.edit({value:text,start:at,end:at})
    requestAnimationFrame(()=>{
      if(room.position.activity!==s||room.cursor.value!==text)return
      const field=document.querySelector<HTMLTextAreaElement>('.scene main textarea')
      if(field?.value===text){field.focus();field.setSelectionRange(at,at)}
    })
  }
  return <ToolBoundary key={s.kind+s.turn}><Suspense fallback={<small>正在打开…</small>}>
    <Panel inputs={data} state={s} project={room.uid} revision={room.history.revision} change={(next,action,replace)=>{
      if(next.kind===s.kind&&next.turn===s.turn&&valid(next,data)){room.adjust(next,action,replace);redraw()}
    }} insert={s.kind==='offers'?line=>room.appendDraft(line):insert}/>
  </Suspense></ToolBoundary>
}

function Preview({value}:{value:string}){
  const [text,set]=useState(value)
  useEffect(()=>{
    const timer=setTimeout(()=>set(value),150)
    return ()=>clearTimeout(timer)
  },[value])
  return <div className="toolscroll"><Message text={text||'在对话框输入公式或 Markdown，即可在这里预览。'}/></div>
}

export function Tools({room,branch,switchScene}:Props&{branch:()=>void,switchScene:(id:string)=>void}){
  const tool=room.position.tool
  const [shelf,set]=useState<Shelf>()
  const [book,select]=useState<Book>()
  const picked=useRef<Book|undefined>(undefined)
  const [notes,list]=useState<{body:string}[]>()
  const [result,versions]=useState<{title:string,head:number,items:Turn[]}>()
  const outputs=result&&result.title===room.title&&result.head===room.history.head?result.items:undefined
  const [query,search]=useState('')
  const [filter,find]=useState('')
  const [error,warn]=useState('')
  const [refresh,tick]=useState(0)
  useEffect(()=>{
    let live=true
    warn('')
    if(tool==='work'||tool==='activity'||tool==='preview'||tool==='image'||tool==='closed'||(tool==='book'&&book&&book.uid===room.position.book))return
    async function load(){
      if(tool==='notes'){
        const r=await scoped<{items:{body:string}[]}>(room.uid,'projectNotes')
        if(live)list(r.items)
      }else if(tool==='output'){
        const title=room.title!,head=room.history.head
        const r=await scoped<{items:Turn[]}>(room.uid,'projectOutput',{title})
        if(live)versions({title,head,items:r.items})
      }else if(tool==='book'){
        const r=await scoped<{items?:Book[]}>(room.uid,'projectReader',{book:room.position.book})
        if(!live)return
        if(r.items?.length)select(r.items[0])
        else room.tool('shelf')
      }else{
        const r=await scoped<Shelf>(room.uid,'projectShelf',{topic:filter||undefined})
        if(!live)return
        if(!r.books)throw Error('资料已变化，请重新打开。')
        set(r)
      }
    }
    void load().catch(e=>{if(live)warn(e.message)})
    return ()=>{live=false}
  },[room,tool,filter,refresh,room.history.head,room.history.revision,room.position.book,room.title])
  async function add(b:Book){
    try{
      await room.flush()
      if(room.dirty||room.busy)throw Error('请先处理草稿或等待当前回复。')
      const {uid,topic,version,revision}=b
      const r=await scoped<{status:string,previous:number,epoch:number}>(room.uid,'projectBook',
        {uid,topic,version,expectedRevision:revision,confirmed:true,excerpts:false})
      if(r.status!=='saved')throw Error('未加入，资料或权限已变更。')
      if(room.history.draft.epoch===r.previous)room.history.draft.epoch=r.epoch
      select(undefined);room.remember({book:uid,top:0});room.tool('book');tick(n=>n+1)
    }catch(e){warn((e as Error).message)}
  }
  if(tool==='closed')return null
  return <aside className={tool==='preview'?'toolbox previewPane':'toolbox'}>
    <header>{tool!=='shelf'&&<button title="返回资料" onClick={()=>room.tool('shelf')}><Icon icon={ArrowLeft} size={17}/></button>}
      <b>{tool==='activity'&&room.position.activity&&Object.hasOwn(catalog,room.position.activity.kind)?catalog[room.position.activity.kind].title:label[tool]}</b>
      <div className="fill"/>
      {tool==='book'&&book&&<button className="branch" title="保留原稿，从当前页另开讨论" onClick={branch}>另开讨论</button>}
      {tool!=='shelf'&&tool!=='notes'&&<button className="expandWork" title={room.position.wide?'恢复对话布局 Alt+W':'放大工作内容 Alt+W'} aria-pressed={!!room.position.wide}
        onClick={()=>{room.remember({wide:!room.position.wide});room.notify()}}><Icon icon={room.position.wide?Minimize2:Maximize2} size={16}/></button>}
      <button title="收起工具" onClick={()=>room.tool('closed')}><Icon icon={X}/></button></header>
    {tool==='activity'&&<ActivityView room={room}/>}
    {tool==='work'&&room.work&&<ToolBoundary><Suspense fallback={<small>正在比较…</small>}><Workbench room={room} work={room.work}/></Suspense></ToolBoundary>}
    {error&&<p role="alert">{error}</p>}
    {tool==='preview'&&<Preview value={room.cursor.value}/>}
    {tool==='image'&&<div className="toolscroll compare">
      <img src={room.photos[room.position.index??0]?.url} alt="待发送的图片"/>
      {room.photos.length>1&&room.photos.map((_,i)=><button key={i} aria-pressed={room.position.index===i}
        onClick={()=>{room.remember({index:i});room.notify()}}>图 {i+1}</button>)}
    </div>}
    {tool==='notes'&&<Ideas room={room} notes={notes} reload={()=>tick(n=>n+1)}/>}
    {tool==='output'&&<div className="toolscroll"><h3>{room.title}</h3>
      {!!outputs?.length&&<button className="experiment revise" disabled={room.busy} onClick={()=>room.appendDraft('请修订「'+room.title+'」，保留其余内容，给出完整新版。修改要求：')}>修改这份成果 ↗</button>}
      {outputs&&outputs.length>1&&<Suspense fallback={null}><Changes a={outputs[1].answer} b={outputs[0].answer} compact/></Suspense>}
      {outputs?.map((v,i)=>i?<details key={i}><summary>较早版本 · {i}</summary><Message text={v.answer}/></details>:<Message key={i} text={v.answer}/>)}
      {outputs?.length===0&&<small>该成果已不可用。</small>}</div>}
    {tool==='book'&&book&&book.uid===room.position.book&&<Passage key={book.uid+book.version} room={room} book={book} explicit={picked.current===book}/>}
    {tool==='shelf'&&<div className="toolscroll shelf">
      {room.history.goal&&<p><small>项目目标</small><br/>{room.history.goal}</p>}
      {room.history.decision&&<p><small>当前约定</small><br/>{room.history.decision}</p>}
      <Recent room={room}/>
      {!!room.history.scenes?.length&&<SceneHistory room={room} open={switchScene}/>}
      {shelf&&<Course room={room} shelf={shelf} reload={()=>tick(n=>n+1)}/>}
      <button onClick={()=>room.tool('notes')}>项目想法</button>
      {room.work&&<button onClick={()=>room.tool('work')}>继续本机对照<small>仅本次打开</small></button>}
      {room.photos.length>0&&<button onClick={()=>room.tool('image')}>对照图片</button>}
      {room.cursor.value&&<button onClick={()=>room.tool('preview')}>实时预览</button>}
      {shelf?.outputs?.map(o=><button key={o.title} onClick={()=>{versions(undefined);room.title=o.title;room.tool('output')}}>{o.title}<small>{o.state==='accepted'?'已采用':'草稿'}</small></button>)}
      <h3>已关联资料</h3>
      {shelf?.books.map(b=><button key={b.uid+b.topic} className="book" onClick={()=>{
        picked.current=b;select(b);room.remember({book:b.uid,top:0});room.tool('book')
      }}>{b.title}<small>{b.reading?'第 '+b.reading.section+' 节':'开始阅读'} · {b.excerpts?'已授权摘录':'仅本机'}</small></button>)}
      {shelf?.books.length===0&&<p>暂无关联资料。可以按主题从本机库中选择。</p>}
      <label><input placeholder="按主题查找资料" value={query} maxLength={120} onChange={e=>search(e.target.value)}
        onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)find(query.trim())}}/>
        <button onClick={()=>find(query.trim())}>查找</button></label>
      {shelf?.loose.map(b=><button key={b.uid} disabled={room.busy} onClick={()=>void add(b)}>{b.title}<small>加入 · 仅本机</small></button>)}
    </div>}
  </aside>
}

function SceneHistory({room,open}:Props&{open:(id:string)=>void}){
  type Item={scene:string,label:string|null,touched:number}
  const [items,set]=useState<Item[]>([]),[more,page]=useState<number>()
  const [busy,wait]=useState(false)
  async function load(){
    wait(true)
    try{
      const r=await scoped<{items:Item[],before?:number}>(room.uid,'projectScenes',{before:more})
      set(old=>[...old,...r.items]);page(r.before)
    }catch{room.message='暂时无法读取讨论。';room.notify()}finally{wait(false)}
  }
  return <details className="recentWork sceneHistory" onToggle={e=>{if(e.currentTarget.open&&!items.length&&!busy)void load()}}>
    <summary>全部讨论</summary>
    {items.map(item=><div key={item.scene}><button disabled={room.scene===item.scene} onClick={()=>open(item.scene)}>
      {item.label||'独立草稿'} · {new Date(item.touched).toLocaleString()}</button></div>)}
    {more&&<button disabled={busy} onClick={()=>void load()}>更早的讨论</button>}
  </details>
}

function Recent({room}:Props){
  const events=room.history.items.slice(0,8).filter(t=>t.outputTitle||inputs(t).offers).slice(0,4)
  if(!events.length)return null
  return <details className="recentWork"><summary>最近动态 · {events.length}</summary>
    {events.map(t=><div key={t.uid}>{t.outputTitle?
      (t.outputState==='accepted'?'采用':t.outputState==='retired'?'停用':'草拟')+' · '+t.outputTitle:
      '比较报价 · '+inputs(t).offers!.rows.map(([name])=>name).join('、')}</div>)}
  </details>
}

function Ideas({room,notes,reload}:Props&{notes?:{body:string}[],reload:()=>void}){
  const [value,set]=useState(room.idea)
  const [busy,wait]=useState(false)
  const [error,warn]=useState('')
  async function save(){
    wait(true)
    try{
      const result=await scoped(room.uid,'projectNote',{revision:room.history.revision,requestId:crypto.randomUUID(),text:value.trim()})
      if(result.status!=='saved')throw Error('未保存，请核对项目或权限。')
      room.idea='';set('');reload()
    }catch(e){warn((e as Error).message)}finally{wait(false)}
  }
  return <div className="toolscroll">
    <textarea rows={3} maxLength={2000} disabled={busy} value={value} placeholder="记在这个项目里…" onChange={e=>{room.idea=e.target.value;set(room.idea)}}/>
    <button disabled={busy||!value.trim()} onClick={save}>记下想法</button>
    {error&&<p>{error}</p>}{notes?.map((n,i)=><p key={i}>{n.body}</p>)}
  </div>
}

function Passage({room,book,explicit}:Props&{book:Book,explicit:boolean}){
  const [page,show]=useState<Page>()
  const [error,warn]=useState('')
  const [busy,wait]=useState(false)
  const [stack,set]=useState<Mark[]>([])
  const body=useRef<HTMLDivElement>(null)
  const seq=useRef(0)
  const mark=book.reading&&page?{...book.reading,section:page.section,offset:page.offset}:book.reading
  async function load(section:number,offset?:number,preview=false,back=false){
    const token=++seq.current
    wait(true);warn('')
    try{
      const {topic,uid,version,revision}=book
      const ref={topic,uid,version,section,offset}
      const r=preview?await scoped<Page>(room.uid,'projectPreview',ref):
        await scoped<Page>(room.uid,'projectPassage',{...ref,linkRevision:revision,expectedRevision:mark?.revision??0})
      if(seq.current!==token)return
      if(!r.quote)throw Error('资料版本或阅读位置已变化，请返回资料重新打开。')
      offset=r.offset
      if(!preview){
        if(mark&&(mark.section!==section||mark.offset!==offset))set(back?stack.slice(0,-1):[...stack.slice(-31),mark])
        room.history.lastBook=uid
        book.reading={section,offset,revision:r.revision!}
      }
      const same=preview&&room.position.edition===version&&room.position.section===section&&room.position.offset===offset
      room.remember({book:uid,edition:version,section,offset,top:same?room.position.top:0})
      show(r)
    }catch(e){if(seq.current===token)warn((e as Error).message)}
    finally{if(seq.current===token)wait(false)}
  }
  useEffect(()=>{
    const pos=room.position
    if(!explicit&&pos.book===book.uid&&pos.edition===book.version&&pos.section)
      void load(pos.section,pos.offset,true)
    else void load(mark?.section??1,mark?.offset,!!mark&&(!explicit||room.history.lastBook===book.uid))
    return ()=>{seq.current++}
  },[book.uid,book.version])
  useEffect(()=>{if(body.current)body.current.scrollTop=room.position.top??0},[page])
  return <>
    <h3>{book.title}</h3>
    <small>第 {book.version} 版 · {book.excerpts&&page?.canQuote?'选中文字可随问题发送':'仅本机阅读'}{book.latest!>book.version?' · 已有新版':''}</small>
    {error&&<p role="alert">{error}</p>}
    {page&&!busy&&<ToolBoundary key={page.section+'-'+page.offset}><ReadingLab room={room} page={page} book={book} body={body}/></ToolBoundary>}
    <footer><button title="上一段" disabled={busy||!mark||(!stack.length&&mark.section<=1&&!mark.offset)}
      onClick={()=>{const last=stack.at(-1);void load(last?.section??Math.max(1,mark!.section-1),last?.offset,false,true)}}><Icon icon={ArrowLeft}/></button>
      <small>第 {mark?.section??1} 节</small>
      <button title="下一段" disabled={busy||(!page?.nextSection&&page?.nextOffset==null)}
        onClick={()=>void load(page?.nextOffset!=null?mark!.section:page!.nextSection!,page?.nextOffset??undefined)}><Icon icon={ArrowRight}/></button></footer>
  </>
}
