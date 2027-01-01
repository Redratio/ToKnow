import {useState} from 'react'
import {scoped} from './desk'
import type {PanelProps} from './activities'
import {evaluate,validLimits} from '../../src/core/offers.mjs'
import './work.css'

export default function Offers({inputs,state,change,insert,project,revision}:PanelProps){
  const source=inputs.offers!,budget=state.budget!,days=state.days!
  const [error,warn]=useState('')
  const [saving,wait]=useState(false),[saved,keep]=useState('')
  const {rows,tradeoffs}=evaluate(source,budget,days)!
  const trial=budget!==source.budget||days!==source.days
  const count=rows.filter(r=>r.margin>=0&&r.slack>=0).length
  const idea='备选条件（未采用） · '+budget+' 元 / '+days+' 天。'+rows.map(r=>r.name+' '+r.total+' 元、'+r.lead+' 天').join('；')+'。符合两项的有 '+count+' 家。'
  async function save(){
    wait(true)
    try{
      const r=await scoped(project,'projectNote',{revision,text:idea,requestId:crypto.randomUUID()})
      if(r.status!=='saved')throw Error()
      keep(idea);warn('')
    }catch{warn('未记下，请核对项目状态。')}finally{wait(false)}
  }
  function field(key:'budget'|'days',label:string,n:number){
    return <label>{label}<input key={n} aria-label={label} type="number" step={key==='days'?1:0.01} min={key==='days'?1:0.01}
      defaultValue={n} onFocus={e=>e.target.select()} onBlur={e=>{
        const next={...state,[key]:e.currentTarget.valueAsNumber}
        e.currentTarget.value=String(n)
        if(!validLimits(next.budget,next.days)){warn('预算须为正数，最多两位小数，上限一亿元。交期为 1 至 3650 整天。');return}
        warn('');change(next)
      }} onKeyDown={e=>{
        if(e.key==='Escape'){e.stopPropagation();e.currentTarget.value=String(n)}
        if(e.key==='Enter'||e.key==='Escape')e.currentTarget.blur()
      }}/></label>
  }
  return <div className="toolscroll workbench offers">
    <section className="ledger">
      <div>原条件　{source.budget} 元 / {source.days} 天</div>
      <div><span>满足预算与交期</span><strong>{count} / {rows.length}</strong></div>
      <div>{trial?'仅试算，项目要求未改动':'另需核对质量和验收要求'}</div>
      {tradeoffs&&<div className="gaps">达标还差　{tradeoffs.map(g=>g.name+' '+[g.extraBudget&&g.extraBudget+' 元',g.extraDays&&g.extraDays+' 天'].filter(Boolean).join(' 和 ')).join(' / ')}</div>}
    </section>
    <div className="limits">{field('budget','预算上限（元）',budget)}{field('days','最长交期（天）',days)}</div>
    {error&&<small role="alert">{error}</small>}
    {trial&&<div className="workActions"><button className="resetLimits" onClick={()=>{warn('');change({...state,budget:source.budget,days:source.days})}}>恢复原条件</button>
      <button className="saveIdea" disabled={saving||saved===idea} onClick={save}>{saved===idea?'已记入项目想法':'留作点子'}</button></div>}
    {rows.map(r=>{
      const ok=r.margin>=0&&r.slack>=0
      return <section key={r.name} className="offer" data-fit={ok}>
        <div><b>{r.name}</b><span>{r.total} 元　{r.lead} 天</span></div>
        {!!r.extra&&<small>报价 {r.price} 元 ＋ 附加 {r.extra} 元</small>}
        <div><span>{r.margin<0?'超支 '+(-r.margin):'余 '+r.margin} 元 · {r.slack<0?'晚 '+(-r.slack)+' 天':r.slack?'提前 '+r.slack+' 天':'刚好到期'}</span>
        {ok&&!trial&&<button onClick={()=>insert?.('选定'+r.name+'，总价 '+r.total+' 元（报价 '+r.price+' 元，附加 '+r.extra+' 元），交期 '+r.lead+' 天。请'+(inputs.title?'修订「'+inputs.title+'」':'起草交付方案')+'，保留项目约束与验收条件，注明待确认事项，给完整版本。')}>拟选此项 ↗</button>}</div>
      </section>
    })}
    <small>{trial?'恢复原条件后再拟选。':'拟选只写入输入框，发送后生成草稿。'}</small>
  </div>
}
