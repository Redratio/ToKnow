import {scaleLinear} from 'd3-scale'
import type {Point} from '../../src/core/series.mjs'

export default function SeriesPlot({rows,selected,pick,predicted}:{rows:Point[],selected:number,pick:(i:number)=>void,predicted?:number[]}){
  const xs=rows.map(p=>p[0]),ys=rows.map(p=>p[1]).concat(predicted??[])
  const lo=xs.indexOf(Math.min(...xs)),hi=xs.indexOf(Math.max(...xs))
  const x=scaleLinear([xs[lo],xs[hi]],[64,346]).nice(4)
  const y=scaleLinear([Math.min(...ys),Math.max(...ys)],[166,16]).nice(4)
  const [a,b]=rows[selected]
  return <svg viewBox="0 0 380 198" aria-label="点击数据点核对原始行">
    {y.ticks(4).map(t=><g key={t}><path d={'M58 '+y(t)+'h300'} stroke="#c2d3e5"/><text x="54" y={y(t)+5} textAnchor="end">{Number(t.toPrecision(5))}</text></g>)}
    {x.ticks(4).map(t=><g key={t}><path d={'M'+x(t)+' 12v159'} stroke="#c2d3e5"/><text x={x(t)} y="189" textAnchor="middle">{Number(t.toPrecision(5))}</text></g>)}
    {predicted?<line x1={x(xs[lo])} x2={x(xs[hi])} y1={y(predicted[lo])} y2={y(predicted[hi])} stroke="#2359c8" strokeWidth="2"/>:
      xs.every((v,i)=>!i||v>xs[i-1])&&<polyline points={rows.map(([a,b])=>x(a)+','+y(b)).join(' ')} fill="none" stroke="#2359c8" strokeWidth="2"/>}
    <line x1={x(a)} x2={x(a)} y1={y(b)} y2={predicted?y(predicted[selected]):166} stroke="#ac3d21" strokeWidth="2" strokeDasharray="4 3"/>
    {rows.map(([a,b],i)=><circle key={i} cx={x(a)} cy={y(b)} r={selected===i?6:4} fill={selected===i?'#ac3d21':'#123157'}
      stroke="transparent" strokeWidth="10" tabIndex={0} role="button" aria-label={'第 '+(i+1)+' 行，'+a+'，'+b}
      onClick={()=>pick(i)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pick(i)}}}/>)}
  </svg>
}
