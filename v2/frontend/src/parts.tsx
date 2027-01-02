import {createElement,useEffect,useState} from 'react'
import {ArrowUpRight,CalendarDays,ChevronRight,Pin,PinOff,Plus,Search,X} from 'lucide'
import {day,pad,request,saved,time,type Home,type List,type Project} from './desk'

export function Icon({icon,size=19}:{icon:typeof X,size?:number}){
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
    {icon.map(([tag,attrs],i)=>createElement(tag,{...attrs,key:i}))}
  </svg>
}

export function useClock(){
  const [now,set]=useState(new Date())
  useEffect(()=>{
    let timer:number
    function tick(){
      clearTimeout(timer)
      if(document.hidden)return
      set(new Date())
      timer=window.setTimeout(tick,60010-Date.now()%60000)
    }
    tick()
    document.addEventListener('visibilitychange',tick)
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',tick)}
  },[])
  return now
}

export function Landing({now,home,last,resume,agenda,focus}:{now:Date,home:Home,last?:Project,
  resume:()=>void,agenda:()=>void,focus:()=>void}){
  const s=home.study
  const next=home.tasks.find(t=>t.time!=='全天'&&t.time>=time(now))??home.tasks.find(t=>t.time==='全天')??home.tasks[0]
  return <section className="landing">
    <div className="clock">
      <time dateTime={day(now)+'T'+time(now)}>{pad(now.getHours())}<i/>{pad(now.getMinutes())}</time>
      <div className="date">{now.getMonth()+1} 月 {now.getDate()} 日<small>星期{'日一二三四五六'[now.getDay()]}</small></div>
    </div>
    <div className="subject">{s?.topic||last?.workspace||(last?'最近项目':'ToKnow')}</div>
    <h1>{s?.node||s?.topic||last?.name||'今天想做点什么？'}</h1>
    {s||last?<button className="primary" onClick={resume}>{s?s.needsCheck?'核对依据':s.question?'继续练习':'继续学习':'继续项目'}<Icon icon={ArrowUpRight} size={21}/></button>:
      <button className="primary" onClick={focus}>开始对话<Icon icon={ArrowUpRight}/></button>}
    {next&&<button className="next" onClick={agenda}><Icon icon={CalendarDays} size={17}/>
      <strong>{next.time}</strong><span>{next.title}</span><Icon icon={ChevronRight} size={16}/></button>}
  </section>
}

export function Projects({pin,toggle,close,open,active,global,seed}:{pin:boolean,toggle:()=>void,seed?:import('./desk').Seed,
  close:()=>void,open:(p:Project,studyStart?:boolean)=>void,active?:string,global:()=>void}){
  const [query,search]=useState(seed?.name??'')
  const [share,allow]=useState(!!seed?.origin)
  const [latest,useLatest]=useState(false)
  const fragment=latest?seed?.followup:seed?.origin
  const [list,set]=useState<List>()
  const [before,page]=useState<number>()
  const [message,say]=useState('')
  const [creating,create]=useState(!!seed)
  const [saving,save]=useState(false)
  useEffect(()=>{
    let live=true
    if(creating)return
    const id=setTimeout(async()=>{
      try{
        const result=await request<List>('projectList',{name:query.trim()||undefined,before})
        if(live)set(old=>before?{...result,items:[...old!.items,...result.items]}:result)
      }catch(e){if(live)say((e as Error).message)}
    },query?160:0)
    return ()=>{live=false;clearTimeout(id)}
  },[query,before,creating])
  function change(value:string){allow(false);search(value);page(undefined);set(undefined);say('')}
  async function submit(){
    const name=query.trim()
    if(!name||saving)return
    save(true)
    try{
      const r=await request('createProject',{name,confirmed:true,exploration:share?fragment?.uid:undefined})
      if(r.status==='duplicate'){create(false);change(name);say('同名项目已存在，可以直接打开。');return}
      saved(r)
      if(!r.uid)throw Error('请在项目列表中核对。')
      change('');create(false);open({uid:r.uid,name,state:'active'},seed?.study&&seed.name===name)
    }catch(e){say((e as Error).message)}finally{save(false)}
  }
  return <aside className="projects">
    <header><b>项目</b><button className="pin" title={pin?'取消固定':'固定侧栏'} onClick={toggle}><Icon icon={pin?PinOff:Pin}/></button>
    <button title="关闭项目栏" onClick={close}><Icon icon={X}/></button></header>
    <label><Icon icon={creating?Plus:Search} size={16}/><input value={query} maxLength={120} disabled={saving}
      onChange={e=>change(e.target.value)} placeholder={creating?'项目名称':'查找项目'}
      onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){
        if(creating)void submit()
        else if(list?.items.length===1)open(list.items[0])
      }}}/></label>
    {message&&<p role="alert">{message}</p>}
    {creating&&seed?.origin&&query.trim()===seed.name&&<div className="origin">
      <label><input type="checkbox" checked={share} disabled={saving} onChange={e=>allow(e.target.checked)}/>允许项目参考{seed.followup?(latest?'补充':'最初'):'上一轮'}片段</label>
      <details open={!!seed.followup&&share}><summary>查看引用范围</summary>{fragment?.question}<p>{fragment?.reply}</p>
        {seed.followup&&<button disabled={saving} onClick={()=>useLatest(!latest)}>改用{latest?'最初':'补充'}那轮</button>}
      </details>
    </div>}
    {creating?<div className="row"><button disabled={saving} onClick={()=>{create(false);change('')}}>取消</button>
      <button disabled={saving||!query.trim()} onClick={submit}>确认创建</button></div>:<>
      <button onClick={global}>全局助手</button>
      {list?.items.map(p=><button className="entry" key={p.uid} aria-current={p.uid===active}
        disabled={p.state!=='active'||!!p.workspaceState&&p.workspaceState!=='active'}
        onClick={()=>open(p)}>{p.name}{p.workspace&&<small>{p.workspace}</small>}</button>)}
      {list?.before&&<button onClick={()=>page(list.before)}>更多项目</button>}
      {list?.items.length===0&&<small>{query?'没有匹配的项目':'还没有项目，直接对话也可以。'}</small>}
      <button onClick={()=>{create(true);page(undefined);say('')}}><Icon icon={Plus} size={17}/>新建项目</button>
    </>}
  </aside>
}
