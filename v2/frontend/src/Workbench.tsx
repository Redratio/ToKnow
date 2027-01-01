import {memo,useMemo,useState} from 'react'
import {statistics} from '../../src/desk/statistics.mjs'
import {analyze,changes,number,quantity,type Work} from './work'
import type {Room} from './rooms'
import './work.css'

export const Changes=memo(function Changes({a,b,compact=false}:{a:string,b:string,compact?:boolean}){
  const parts=changes(a,b)
  if(!parts)return <small>差异太多，已停止逐行比较。请分段核对。</small>
  const changed=parts.filter(p=>p.added||p.removed)
  if(!changed.length)return <small>两份文字相同</small>
  const count=(add:boolean)=>changed.reduce((sum,p)=>sum+(!!p.added===add?p.count:0),0)
  const body=parts.map((p,i)=>p.added?<ins key={i}>{p.value}</ins>:p.removed?<del key={i}>{p.value}</del>:
    <details key={i}><summary>相同的 {p.count} 行</summary>{p.value}</details>)
  const summary='新增 '+count(true)+' 行　删去 '+count(false)+' 行'
  return compact?<details className="redline"><summary>对照上一版 · {summary}</summary>{body}</details>:
    <div className="redline"><b>{summary}</b>{body}</div>
})

function Scenario({work,room}:{work:Work,room:Room}){
  const [error,warn]=useState('')
  const {rows,biggest,original,proposed,current,quote,columns}=useMemo(()=>analyze(work),[work,work.edits])
  const ties=rows.filter(r=>Math.abs(r.delta)===Math.abs(biggest.delta))
  const stats=useMemo(()=>quote?undefined:statistics(rows.filter(r=>r.now).map(r=>[0,r.to])).summary,[rows,quote])
  const format=(n:number)=>quote?(n<0?'-':'')+Math.floor(Math.abs(n)/100)+'.'+String(Math.abs(n)%100).padStart(2,'0'):
    (n/10000).toFixed(4).replace(/\.?0+$/,'')
  const delta=(n:number)=>(n>0?'+':'')+format(n)
  const edits=work.edits
  const [page,go]=useState(0)
  const start=page*20
  const multiple=work.files.length>1
  const label=quote?'总价':columns[1]+'合计'
  const distribution=stats?'均值 '+format(stats.mean)+'，中位数 '+format(stats.median):''
  const summary=(quote?'总价':'数值合计')+'，基准 '+format(original)+(multiple?'，候选 '+format(proposed):'')+
    (edits.size?'，试算 '+format(current)+'（试改 '+edits.size+' 项）':'')+'，相对基准 '+delta(current-original)+'。'+distribution
  function edit(i:number,key:'units'|'rate',input:HTMLInputElement){
    const {name,now,source}=rows[i]
    if(!now||!source)return
    const value=key==='units'?quantity(input.value.trim()):number(input.value.trim(),quote)
    input.value=key==='units'?String(now.units):format(now.rate)
    if(value===undefined){warn('已保留原值。'+(key==='units'?'数量须为 0 至 99999 的整数。':quote?'单价须在 0 至 999999.99 之间，最多两位小数。':'最多九位整数、四位小数。'));return}
    warn('')
    if(now[key]===value)return
    const next={...now,[key]:value}
    work.edits=new Map(edits)
    if(source.units===next.units&&source.rate===next.rate)work.edits.delete(name)
    else work.edits.set(name,next)
    room.notify()
  }
  return <>
    <section className="ledger">
      <div>基准 {format(original)} {multiple&&<>　候选 {format(proposed)}</>}</div>
      <div><span>{edits.size?'试算':''}{label}</span><strong>{format(current)}</strong></div>
      <div>较基准 {delta(current-original)} {original>0&&'（'+((current-original)*100/original).toFixed(1)+'%）'}</div>
      {distribution&&<div>{distribution}</div>}
      {!!biggest.delta&&<button onClick={()=>go(Math.floor(rows.indexOf(biggest)/20))}>最大变动　{biggest.name}　{delta(biggest.delta)}{ties.length>1?'（'+ties.length+' 项并列）':''} ↘</button>}
    </section>
    <div className="workActions"><span>{rows.length} 项 · {quote?'试改数量或单价':'试改数值'}</span>
      {!!edits.size&&<button onClick={()=>{work.edits=new Map();warn('');room.notify()}}>还原 {edits.size} 项</button>}</div>
    {error&&<small role="alert">{error}</small>}
    <table><thead><tr><th>{columns[0]} / 基准</th>{quote&&<th>数量</th>}<th>{columns.at(-1)}</th><th>变动</th></tr></thead>
      <tbody>{rows.slice(start,start+20).map(({name,old,source,now,delta:d,from,to},j)=>
        <tr key={name} aria-current={!!d&&Math.abs(d)===Math.abs(biggest.delta)}>
          <td>{name}<small>{old?(quote?old.units+' × ':'')+format(old.rate):'新增'}</small></td>
          {now&&source?(quote?['units','rate'] as const:['rate'] as const).map(k=>
            <td key={k}>{source[k]!==now[k]&&<del>{k==='units'?source[k]:format(source[k])}</del>}
              <input key={now[k]} aria-label={name+' '+(k==='units'?'数量':columns.at(-1))} inputMode="decimal" maxLength={16}
                defaultValue={k==='units'?now[k]:format(now[k])} onFocus={e=>e.target.select()}
                onBlur={e=>edit(start+j,k,e.currentTarget)}
                onKeyDown={e=>{
                  if(e.nativeEvent.isComposing)return
                  if(e.key==='Escape'){e.stopPropagation();e.currentTarget.value=e.currentTarget.defaultValue}
                  if(e.key==='Enter'||e.key==='Escape')e.currentTarget.blur()
                }}/></td>):<td colSpan={quote?2:1}>移除</td>}
          <td>{delta(d)}{quote&&now&&<small>{format(to)}</small>}</td>
        </tr>)}</tbody></table>
    {rows.length>20&&<div className="workActions"><button disabled={!page} onClick={()=>go(page-1)}>上一页</button>
      {page+1} / {Math.ceil(rows.length/20)}<button disabled={start+20>=rows.length} onClick={()=>go(page+1)}>下一页</button></div>}
    <button className="take" disabled={room.busy||room.conflict} onClick={()=>room.appendDraft((work.title?'请修订「'+work.title+'」，保留其余内容，给出完整新版。':'')+'本机对照（仅汇总）：'+summary)}>
      {work.title?'用汇总修订「'+work.title+'」':'将汇总放入草稿'} ↗</button>
  </>
}

export default function Workbench({room,work}:{room:Room,work:Work}){
  const [a,b]=work.flip?[...work.files].reverse():work.files
  return <div className="toolscroll workbench">
    <small>仅本机临时保留 · 不发送文件</small>
    <div className="workActions"><span>{a.name}{b&&<> → {b.name}</>}</span>
      {b&&<button disabled={!!work.edits.size} title="试改后请先还原" onClick={()=>{work.flip=!work.flip;room.notify()}}>互换</button>}</div>
    {work.tables?<Scenario key={String(work.flip)+work.id} room={room} work={work}/>:<Changes a={a.text} b={b.text}/>}
    <button className="clearWork" onClick={()=>{room.work=undefined;room.tool('closed')}}>清除此对照</button>
  </div>
}
