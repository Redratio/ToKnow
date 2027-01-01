import {scaleLinear} from 'd3-scale'
import {measure} from '../../src/core/experiment.mjs'
import type {Circuit,Activity} from './activities'

export default function Transfer({circuit,state,pick}:{circuit:Circuit,state:Activity,pick:(step:number)=>void}){
  const bound=Math.abs(circuit.injection)*2
  const x=scaleLinear([-bound,bound],[48,365]).clamp(true)
  const reading=(step:number)=>measure(circuit,step)
  const edge=Math.sign(circuit.injection)*20
  const low=reading(-edge),high=reading(edge)
  const y=scaleLinear([low.volts,high.volts],[152,17]).nice(4)
  const point=(s:number)=>[x(reading(s).amps),y(reading(s).volts)]
  const steps=[...new Set([10,...(state.trace??[]).flatMap(([,from,to])=>[from,to])])]
  const [cx,cy]=point(state.step)
  return <svg viewBox="0 0 380 184" className="transfer" role="img" aria-label="横轴为注入电流，纵轴为节点电压。点击曲线或使用下方滑块取点。"
    onClick={e=>{
      const m=e.currentTarget.getScreenCTM()
      if(!m)return
      const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(m.inverse())
      pick(Math.round(x.invert(p.x)*10/circuit.injection))
    }}>
    <g fontSize="11" fill="currentColor">
      <text x="4" y="12">V</text><text x="370" y="177">A</text>
      {y.ticks(4).map(t=><g key={t}><path stroke="#c6d8eb" d={'M48 '+y(t)+'H365'}/>
        <text x="42" y={y(t)+4} textAnchor="end">{t}</text></g>)}
      {x.ticks(6).map(t=><g key={t}><path stroke={t?'#d2dfee':'#758eaa'} d={'M'+x(t)+' 17V153'}/>
        <text x={x(t)} y="171" textAnchor="middle">{t}</text></g>)}
    </g>
    <line x1="48" x2="365" y1={y(low.volts)} y2={y(high.volts)} stroke="#125cc2" strokeWidth="2.5"/>
    {steps.map(s=><circle key={s} cx={point(s)[0]} cy={point(s)[1]} r="4" stroke="#125cc2" strokeWidth="2" fill="white"/>)}
    <path d={'M48 '+cy+'H'+cx+'V153'} fill="none" stroke="#ca382d" strokeDasharray="4 3"/>
    <circle cx={cx} cy={cy} r="6" fill="#ca382d" stroke="white" strokeWidth="1.5"/>
  </svg>
}
