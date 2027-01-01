import {useEffect,useState} from 'react'
import {request,type Picture} from './desk'
import type {PanelProps} from './activities'
import './activity.css'

export default function Figure({project,inputs,state,change}:PanelProps){
  const [images,set]=useState<Picture[]>()
  useEffect(()=>{
    let live=true
    request<{images?:Picture[]}>('readProjectImages',{project,id:inputs.image})
      .then(r=>{if(live)set(r.images??[])}).catch(()=>{if(live)set([])})
    return ()=>{live=false}
  },[project,inputs.image])
  if(!images)return <small>正在读取本机原图…</small>
  if(!images[state.index])return <small>本机暂存已过期或不可用。需要对照时请重新添加图片。</small>
  return <>
    <div className="toolscroll lens" key={state.index}>
      <img className={'zoom'+state.step} src={images[state.index].url} alt={'本轮原图 '+(state.index+1)}/>
    </div>
    <div className="ruler">
      {images.length>1&&images.map((_,index)=><button key={index} aria-pressed={state.index===index} onClick={()=>change({...state,index})}>图 {index+1}</button>)}
      <button disabled={!state.step} aria-label="缩小" onClick={()=>change({...state,step:state.step-1})}>−</button>
      <button onClick={()=>change({...state,step:0})}>{100+state.step*50}%</button>
      <button disabled={state.step>=3} aria-label="放大" onClick={()=>change({...state,step:state.step+1})}>＋</button>
    </div>
    <small>仅在本机对照，追问时不会自动重发。</small>
  </>
}
