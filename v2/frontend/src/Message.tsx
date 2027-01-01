import {memo,useEffect,useState} from 'react'
import {Copy,Check} from 'lucide'
import {Icon} from './parts'

export const Message=memo(function Message({text}:{text:string}){
  const [html,set]=useState('')
  const [copied,mark]=useState('')
  useEffect(()=>{
    let live=true
    set('')
    if(text.length<=120000&&/[#*$|_~>\x60\[\]\\]|(?:^|\n)(?:- |\d+\. )/.test(text))
      void import('./format').then(m=>m.format(text)).then(s=>{if(live)set(s)}).catch(()=>{})
    return ()=>{live=false}
  },[text])
  async function copy(value:string,kind:string){
    try{await navigator.clipboard.writeText(value);mark(kind)}
    catch{mark('请选中文字复制')}
    setTimeout(()=>mark(''),1800)
  }
  return <section className="reply">
    {html?<div className="rich" dangerouslySetInnerHTML={{__html:html}}/>:<p>{text}</p>}
    <button title="复制原文" onClick={()=>void copy(text,'已复制')}><Icon icon={copied?Check:Copy} size={15}/>{copied}</button>
    {html&&html.includes('<pre>')&&<button onClick={e=>{
      const blocks=e.currentTarget.parentElement!.querySelectorAll('pre code')
      void copy([...blocks].map(b=>b.textContent).join('\n'),'代码已复制')
    }}>复制代码</button>}
  </section>
})
