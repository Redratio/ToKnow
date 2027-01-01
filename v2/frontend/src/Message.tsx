import {memo,useEffect,useState} from 'react'
import {Copy,Check} from 'lucide'
import {Icon} from './parts'

export const Block=memo(function Block({text}:{text:string}){
  const [html,set]=useState('')
  useEffect(()=>{
    let live=true
    set('')
    if(text.length<=120000&&/[#*$|_~>\x60\[\]\\]|(?:^|\n)(?:- |\d+\. )/.test(text))
      void import('./format').then(m=>m.format(text)).then(s=>{if(live)set(s)}).catch(()=>{})
    return ()=>{live=false}
  },[text])
  return html?<div className="rich" dangerouslySetInnerHTML={{__html:html}}/>:<p>{text}</p>
})

// A completed section can be read while the next one is still arriving.
// Keep fenced code, reference definitions and oversized documents intact.
function sections(text:string){
  if(text.length>24000||/^\s*(?:\x60{3}|~~~|\[[^\]]+\]:)/m.test(text))return [text]
  const parts=text.split(/\n+(?=#{1,4} )/)
  if(parts.length>18||(text.match(/\$|\\[[(]/g)?.length??0)>100)return [text]
  return parts
}

export const Message=memo(function Message({text,streaming=false,compactQuotes=false}:{text:string,streaming?:boolean,compactQuotes?:boolean}){
  const [copied,mark]=useState('')
  const table=compactQuotes&&!text.includes('```')?text.match(/^\|[^\n]*\|[ \t]*\n\|[-: |]+\|[ \t]*(?:\n\|[^\n]+\|[ \t]*)+/m):null
  const blocks=sections(table?text.replace(table[0],'').trim():text)
  async function copy(value:string,kind:string){
    try{await navigator.clipboard.writeText(value);mark(kind)}
    catch{mark('请选中文字复制')}
    setTimeout(()=>mark(''),1800)
  }
  return <section className="reply">
    {blocks.map((block,i)=>streaming&&i===blocks.length-1?<p key={i}>{block}</p>:<Block key={i} text={block}/>)}
    {table&&<details className="recentWork"><summary>查看原回答对照表</summary><Block text={table[0]}/></details>}
    {!streaming&&<>
    <button title="复制原文" onClick={()=>void copy(text,'已复制')}><Icon icon={copied?Check:Copy} size={15}/>{copied}</button>
    {/^\s*(?:\x60{3}|~~~)/m.test(text)&&<button onClick={e=>{
      const blocks=e.currentTarget.parentElement!.querySelectorAll('pre code')
      void copy([...blocks].map(b=>b.textContent).join('\n'),'代码已复制')
    }}>复制代码</button>}
    </>}
  </section>
})
