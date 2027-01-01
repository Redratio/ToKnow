import {Suspense,useLayoutEffect,useMemo,useReducer,useState,type RefObject} from 'react'
import {blocks,detect,type Kind} from '../../src/core/passage-tools.mjs'
import {catalog,initial,valid} from './activities'
import {scoped,type ToolView} from './desk'
import type {Room,Spot,Reader} from './rooms'
import type {Page,Book} from './Tools'
import {Block} from './Message'
import './reading.css'

type Props={room:Room,page:Page,book:Book,body:RefObject<HTMLDivElement|null>}
const labels={ac:'相量与波形',balance:'节点实验',sheet:'分析读数'}
export function ReadingLab({room,book,page,body}:Props){
  const {uid,topic,version,revision}=book
  const {section,offset,quote}=page
  const shared=!!(book.excerpts&&page.canQuote)
  const key=JSON.stringify([uid,topic,version,revision,section,offset])
  const groups=useMemo(()=>blocks(quote,page.heading),[page])
  const [spot,setSpot]=useState<Spot|undefined>(()=>{
    const saved=shared?room.position.spot:room.localSpot
    if(saved?.key===key&&saved.start>=0&&saved.length>0&&saved.start+saved.length<=quote.length)return saved
  })
  const [figure,setFigure]=useState('')
  const [zoom,magnify]=useState(false)
  const [attach,setAttach]=useState(false)
  const [,draw]=useReducer(n=>n+1,0)
  const text=spot?quote.slice(spot.start,spot.start+spot.length):''
  const data=useMemo(()=>detect(text),[text])
  const state=spot?.open&&spot.state?.turn===uid&&data.kind===spot.state.kind&&valid(spot.state,data)?spot.state:undefined
  function save(next?:Spot){
    if(spot?.state)room.readingTrials=[spot,...room.readingTrials.filter(s=>s.key!==key||s.start!==spot.start||s.length!==spot.length)].slice(0,6)
    if(!shared)room.localSpot=next
    room.remember({spot:shared?next:undefined,controls:(room.position.controls??0)+1})
    setSpot(next)
    setAttach(false)
  }
  function choose(start:number,length:number,open?:Kind){
    const excerpt=quote.slice(start,start+length)
    const prior=[spot,...room.readingTrials].find(s=>s?.key===key&&s.start===start&&s.length===length&&s.state?.kind===open)?.state
    const next=open?(valid(prior,detect(excerpt))?prior:initial({uid,prompt:excerpt,answer:excerpt},open)):undefined
    save({key,start,length,open:!!open,state:next})
  }
  function launch(view:ToolView){
    if(!spot||!data.kind)return
    const next=view.snapshot??initial({uid,prompt:text,answer:text},data.kind)
    if(next.kind!==data.kind||next.turn!==uid||!valid(next,data))return
    save({...spot,open:true,state:{...next,plot:view.mode==='curve'}})
  }
  useLayoutEffect(()=>{
    if(body.current&&!state&&!figure)body.current.scrollTop=room.position.top??0
  },[!!state,!!figure])
  useLayoutEffect(()=>{
    if(!shared||(!spot&&!attach))return
    const reader:Reader={passage:{uid,topic,version,section,offset:offset+(spot?.start??0),length:spot?.length??quote.length,
      linkRevision:revision,figure:attach},state,apply:launch,clearFigure:()=>setAttach(false)}
    room.reader=reader
    room.notify()
    return ()=>{if(room.reader===reader){room.reader=undefined;room.notify()}}
  },[spot,shared,attach,key])
  function select(){
    const selection=window.getSelection()
    if(!selection?.rangeCount||selection.isCollapsed)return
    const range=selection.getRangeAt(0)
    const locate=(node:Node,n:number)=>{
      const p=(node instanceof Element?node:node.parentElement)?.closest<HTMLElement>('[data-start]')
      if(!p||!body.current?.contains(p))return
      if(node===p)return Number(p.dataset.start)+(n?p.textContent?.length??0:0)
      if(node.nodeType===Node.TEXT_NODE)return Number(p.dataset.start)+n
    }
    const a=locate(range.startContainer,range.startOffset),b=locate(range.endContainer,range.endOffset)
    if(a!==undefined&&b!==undefined&&b>a&&quote.slice(a,b).trim())choose(a,b-a)
  }
  async function viewImage(){
    if(figure){setFigure('');setAttach(false);return}
    setFigure('loading')
    try{
      const hit=await scoped<{url?:string}>(room.uid,'projectFigure',{uid,topic,version,section,offset})
      setFigure(hit.url??'missing')
    }catch{setFigure('missing')}
  }
  if(state&&spot){
    const Panel=catalog[state.kind].Panel
    return <>
      <div className="sourceStrip"><button onClick={()=>save({...spot,open:false})}>← 回原文</button><span title={text}>{text}</span></div>
      <Suspense fallback={<small>正在准备…</small>}>
        <Panel inputs={data} state={state} project={room.uid} change={(next,action,replace)=>{
          if(next.kind===state.kind&&next.turn===uid&&valid(next,data)){room.adjust(next,action,replace,spot);draw()}
        }} insert={!shared||room.busy||room.conflict?undefined:line=>{
          const {value,end}=room.cursor,at=end+line.length
          if(value.length+line.length<=16000)room.edit({value:value.slice(0,end)+line+value.slice(end),start:at,end:at})
          else{room.message='草稿过长，未插入。';room.notify()}
        }}/>
      </Suspense>
    </>
  }
  return <>
    {page.hasImage&&<div className="sourceStrip">
      <button onClick={()=>void viewImage()}>{figure?'返回文字':'查看原图 · 第 '+page.page+' 页'}</button>
      {figure.startsWith('data:')&&shared&&book.figures&&<button aria-pressed={attach} disabled={room.busy||!!room.photos.length}
        onClick={()=>setAttach(!attach)}>{attach?'取消附图':'本次附上整页图'}</button>}
    </div>}
    {figure?<div className="toolscroll bookFigure">
      {figure.startsWith('data:')?<button aria-label="缩放图页" aria-pressed={zoom} onClick={()=>magnify(!zoom)}><img alt={'第 '+page.page+' 页'} src={figure}/></button>:
        <small>{figure==='loading'?'正在打开…':'图页不可用，请重新打开资料。'}</small>}
    </div>:<>
      <div ref={body} className="toolscroll passage" onScroll={e=>{room.position.top=e.currentTarget.scrollTop}}
        onMouseUp={select} onKeyUp={select}>
        <h3>{page.heading}</h3>
        {groups.map(g=><div key={g.offset} className="readingBlock"
          data-picked={!!spot&&spot.start<g.offset+g.text.length&&spot.start+spot.length>g.offset}>
          {/\$|\\\[|\\\(|\|[ \t]*:?-{3}/.test(g.text)?
            <><Block text={g.text}/><button className="selectBlock" onClick={()=>choose(g.offset,g.text.length)}>选中这段</button></>:
            <p data-start={g.offset}>{g.text}</p>}
          {g.kind&&<button className="openLab" onClick={()=>choose(g.offset,g.text.length,g.kind)}>{labels[g.kind]} ↗</button>}
        </div>)}
      </div>
      {spot&&<div className="sourceStrip">
        <span title={text}>{text}</span>
        {data.kind&&<button className="pickedLab" onClick={()=>choose(spot.start,spot.length,data.kind)}>{labels[data.kind]} ↗</button>}
        <button onClick={()=>save()} aria-label="清除选段">×</button>
      </div>}
    </>}
  </>
}
