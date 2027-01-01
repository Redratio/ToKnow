import {lazy,Suspense,useRef,useState} from 'react'
import type {PanelProps} from './activities'
import {components,parts,plan,fmt,reading,applyEdits,type Part,type Point} from '../../src/core/series.mjs'
import {statistics} from '../../src/desk/statistics.mjs'
import './sheet.css'

const Plot=lazy(()=>import('./SeriesPlot'))

export default function Sheet({inputs,state,change}:PanelProps){
  const source=inputs.sheet!,edits=state.edits!
  const rows=applyEdits(source,edits)!
  const {summary,fit,predicted,residuals}=statistics(rows)
  const active=plan(state.parts,!!fit)!
  const has=(p:Part)=>active.includes(p)
  const line=has('fit')?fit:undefined
  const selected=state.index<0?(line?.largest[0]??1)-1:state.index
  const table=useRef<HTMLTableElement>(null)
  const [error,warn]=useState('')
  function pick(i:number){
    change({...state,index:i})
    table.current?.tBodies[0].rows[i].scrollIntoView({block:'nearest'})
  }
  function edit(i:number,value:string){
    const y=reading(value.trim())
    if(y===undefined){warn('第 '+(i+1)+' 行需要有效数字（绝对值不超过 10⁹），已保留修改前的读数。');return}
    warn('')
    if(rows[i][1]===y)return
    const next=edits.filter(e=>e[0]!==i)
    if(y!==source.rows[i][1])next.push([i,y])
    change({...state,edits:next,index:i})
  }
  const [x,y]=source.labels
  return <div className="toolscroll dataSheet">
    <div className="sheetParts">{parts.map(p=><button key={p} aria-pressed={has(p)}
      disabled={has(p)&&active.length===1||p==='fit'&&!fit} title={p==='fit'&&!fit?'横坐标相同，无法拟合':undefined}
      onClick={()=>change({...state,parts:(has(p)?active.filter(a=>a!==p):[...active,p]).join('+')})}>{components[p].name}</button>)}</div>
    <div className="dataPaper">
      <div className="readout"><span>{x}　{rows[selected][0]}</span><b>{y}　{rows[selected][1]}</b></div>
      {has('plot')&&<Suspense fallback={<small>正在绘图…</small>}><Plot rows={rows} selected={selected} pick={pick} predicted={line?predicted:undefined}/></Suspense>}
      {line&&<div className="fitNote">y = {fmt(line.slope)}x {line.intercept<0?'−':'+'} {fmt(Math.abs(line.intercept))}
        <div>{!line.largest.length?'各点都在拟合线上':<>最大绝对残差 {fmt(line.peak)}　<button onClick={()=>pick(line.largest[0]-1)}>第 {line.largest[0]} 行{line.largest.length>1?' 等 '+line.largest.length+' 行并列':''} ↗</button></>}</div>
      </div>}
      {has('summary')&&<dl>{[ ['均值',summary.mean],['中位数',summary.median],['最低',summary.min],['最高',summary.max] ].map(([name,n])=>
        <div key={name}><dt>{name}</dt><dd>{fmt(Number(n))}</dd></div>)}</dl>}
    </div>
    <div className="sheetCount">{rows.length} 条读数{edits.length>0&&<button onClick={()=>{warn('');change({...state,index:-1,edits:[]})}}>还原 {edits.length} 处试改</button>}</div>
    {error&&<div role="alert">{error}</div>}
    {has('table')&&<div className="gridScroll"><table ref={table}><thead><tr><th>#</th><th>{x}</th><th>{y}</th>{line&&<th>残差</th>}</tr></thead>
      <tbody>{rows.map(([a,b]:Point,i)=><tr key={i} aria-current={selected===i} onClick={()=>{if(selected!==i)change({...state,index:i})}}>
        <td>{i+1}</td><td>{a}</td>
        <td>{b!==source.rows[i][1]&&<del>{source.rows[i][1]}</del>}
          <input key={b} aria-label={'第 '+(i+1)+' 行 '+y} inputMode="decimal" defaultValue={b} maxLength={28}
            onFocus={e=>{e.target.select();change({...state,index:i})}}
            onBlur={e=>{const value=e.target.value;e.target.value=String(b);edit(i,value)}}
            onKeyDown={e=>{if(e.key==='Escape'){e.currentTarget.value=String(b);e.stopPropagation()}
              if(e.key==='Enter'||e.key==='Escape')e.currentTarget.blur()}}/></td>
        {line&&<td>{fmt(line.peak?residuals![i]:0)}</td>}</tr>)}</tbody>
    </table></div>}
  </div>
}
