import {memo,useEffect,useRef,useState,type ReactNode} from 'react'
import {X,ArrowLeft,ArrowRight} from 'lucide'
import {Icon} from './parts'
import {key,request,type Picture,type Ref,type Study} from './desk'

export async function pictures(files:File[],current:Picture[]){
  if(files.length+current.length>4||files.some(f=>!/^image\/(png|jpeg|webp|gif)$/.test(f.type)||!f.size||f.size>16*1024*1024)
    ||[...files,...current].reduce((n,f)=>n+f.size,0)>32*1024*1024)
    throw Error('支持 PNG、JPEG、WebP、GIF，最多 4 张，每张 16 MB，合计 32 MB。')
  return Promise.all(files.map(file=>new Promise<Picture>((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve({url:String(reader.result),size:file.size})
    reader.onerror=()=>reject(Error('未能读取这张图片。'))
    reader.readAsDataURL(file)
  })))
}

export function Overlay({close,children}:{close:()=>void,children:ReactNode}){
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{dialog.current?.showModal()},[])
  return <dialog ref={dialog} onCancel={close} onClick={e=>{if(e.target===dialog.current)close()}}>
    <div className="sheet"><button title="关闭预览" onClick={close}><Icon icon={X}/></button>{children}</div>
  </dialog>
}

export const Gallery=memo(function Gallery({items,remove}:{items?:Picture[],remove?:(i:number)=>void}){
  const [zoom,set]=useState<Picture>()
  useEffect(()=>{
    if(!zoom?.source)return
    let live=true
    void request<Picture>('image',{uid:zoom.source,digest:zoom.digest})
      .then(p=>{if(live)set(p.url?p:undefined)}).catch(()=>{if(live)set(undefined)})
    return ()=>{live=false}
  },[zoom])
  if(!items?.length)return null
  return <div className={'gallery '+(remove?'tray':'')}>{items.map((p,i)=><div key={i}>
    <button title="查看大图" onClick={()=>set(p)}><img loading="lazy" decoding="async" src={p.url} alt={'图片 '+(i+1)}/></button>
    {remove&&<button title="移除图片" onClick={()=>remove(i)}><Icon icon={X} size={14}/></button>}</div>)}
    {zoom&&<Overlay close={()=>set(undefined)}><img className="zoom" src={zoom.url} alt="图片预览"/></Overlay>}
  </div>
})

export function Importer({file,study,project,close,read,insert}:{file:File,study?:Study,project?:{uid:string,name:string},close:()=>void,
  read:(r:Ref,receipt:{previous:number,epoch:number})=>void,insert?:(s:string)=>void}){
  const [topic,set]=useState(project?.name??study?.topic??file.name.replace(/\.[^.]+$/,''))
  const [share,allow]=useState(false)
  const [pages,permitPages]=useState(false)
  const [busy,wait]=useState(false)
  const [message,say]=useState('')
  async function save(){
    wait(true)
    try{
      const meta={topic:topic.trim(),version:study?.version,name:file.name,share,project:project?.uid,
        projectConsent:project&&share?(pages?'pages':'text'):undefined}
      const res=await fetch('/importBook',{method:'POST',body:file,headers:{
        Authorization:'Bearer '+key,'Content-Type':'application/octet-stream','X-Book':encodeURIComponent(JSON.stringify(meta))}})
      const result=await res.json()
      if(!['saved','duplicate'].includes(result.status)){
        say(result.status==='unlinked'?'已存入本机库，未重新关联。请在项目资料中查找。':result.status==='NO_TEXT_LAYER'?'当前 PDF 没有文字层，可以截图提问。':'未导入，请核对文件、同名版本或学习进度。')
        return
      }
      read({topic:meta.topic,uid:result.uid,version:result.version,section:1},result)
    }catch{say('连接中断，请先核对是否已经导入。')}finally{wait(false)}
  }
  return <Overlay close={close}><h2>{file.name}</h2>
    <p>将原件存入本机资料库。不会自动发给模型。</p>
    {project?<p>加入「{project.name}」 · {share?'允许按需摘录':'仅本机阅读'}</p>:<input aria-label="资料主题" value={topic} maxLength={120} disabled={!!study||busy} onChange={e=>set(e.target.value)}/>}
    {(study||project)&&<label><input type="checkbox" checked={share} disabled={busy} onChange={e=>{allow(e.target.checked);permitPages(false)}}/>
      允许模型按需读取书名、来源和文字摘录</label>}
    {project&&share&&<small>授权保留在资料库和本项目，对本版生效。</small>}
    {project&&share&&/\.pdf$/i.test(file.name)&&<label><input type="checkbox" checked={pages} disabled={busy} onChange={e=>permitPages(e.target.checked)}/>
      另存图页并允许模型按需读取整页图片（增加导入耗时和占用）</label>}
    {message&&<p role="alert">{message}</p>}
    <button disabled={busy||!topic.trim()} onClick={save}>{busy?'正在本机整理…':'导入并阅读'}</button>
    {insert&&file.size<=64000&&/\.(txt|md)$/i.test(file.name)&&<button disabled={busy} onClick={async()=>{
      try{insert(new TextDecoder('utf8',{fatal:true}).decode(await file.arrayBuffer()))}catch{say('请使用 UTF-8 文本。')}
    }}>仅插入输入框</button>}
  </Overlay>
}

export function Reader({source,close,cite}:{source:Ref,close:()=>void,cite?:(r:Ref)=>void}){
  const [ref,set]=useState(source)
  const [page,show]=useState<{quote:string,heading:string,title:string,canQuote:boolean,nextOffset?:number,nextSection?:number}>()
  const [history,trail]=useState<Ref[]>([])
  useEffect(()=>{
    let live=true
    show(undefined)
    request<NonNullable<typeof page>>('material',ref).then(p=>{if(live)show(p)}).catch(()=>{if(live)show({} as NonNullable<typeof page>)})
    return ()=>{live=false}
  },[ref])
  return <Overlay close={close}><small>{ref.topic} · 第 {ref.section} 节</small>
    <h2>{page?.heading||page?.title}</h2><pre key={history.length}>{page?page.quote||'原文暂不可用。':'正在读取…'}</pre>
    <button disabled={!history.length} onClick={()=>{set(history.at(-1)!);trail(history.slice(0,-1))}}><Icon icon={ArrowLeft}/>上一段</button>
    {cite&&page?.canQuote&&<button onClick={()=>cite(ref)}>引用提问</button>}
    {(page?.nextOffset!=null||page?.nextSection)&&<button onClick={()=>{
      trail([...history,ref]);set({...ref,section:page.nextOffset!=null?ref.section:page.nextSection!,offset:page.nextOffset??undefined})
    }}>下一段<Icon icon={ArrowRight}/></button>}
  </Overlay>
}
