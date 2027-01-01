import type {PanelProps} from './activities'
import {lazy,Suspense,useRef} from 'react'
import {measure} from '../../src/core/experiment.mjs'
import {Block} from './Message'
import './activity.css'

const fmt=(n:number)=>String(+n.toPrecision(7))
const Transfer=lazy(()=>import('./Transfer'))
export default function Balance({inputs,state,change,insert}:PanelProps){
  const drag=useRef<number|undefined>(undefined)
  const {source,left,ground,injection}=inputs.circuit!
  const {amps:current,volts:v}=measure(inputs.circuit!,state.step)
  const base=measure(inputs.circuit!,10).volts,delta=v-base
  const trace=state.trace??[]
  const path=trace.length?[trace[0][1],...trace.map(t=>t[2])]:[]
  const equation='\\frac{U_A-'+source+'}{'+left+'}+\\frac{U_A}{'+ground+'}='+fmt(current)
  return <div className="toolscroll balance">
    <small>取自本轮方程 · 流入 A 为正</small>
    <div className="meter">
      {state.plot?<Suspense fallback={<small>加载曲线…</small>}><Transfer circuit={inputs.circuit!} state={state}
        pick={step=>change({...state,step},'pick')}/></Suspense>:<svg viewBox="0 0 380 174" role="img" aria-label="节点 A 连接两个电阻与电流源，电流方向随参数改变">
        <g fill="none" stroke="currentColor" strokeWidth="2.2">
          <path d="M42 75V36H90M156 36H330V69M330 117V150H42V117M206 36V64M206 119V150"/>
          <rect x="90" y="24" width="66" height="24"/><rect x="194" y="64" width="24" height="55"/>
          <circle cx="42" cy="96" r="21"/><circle cx="330" cy="93" r="24" stroke="#cb382d"/>
          <path d="M36 88H48M42 82V94M36 105H48M206 150V156M190 156H222M196 162H216M201 168H211"/>
          <circle cx="206" cy="36" r="3.6" fill="currentColor"/>
          {current!==0&&<path transform={current<0?'rotate(180 330 93)':undefined} stroke="#cb382d" strokeWidth="3" d="M330 109V78M322 87L330 78L338 87"/>}
        </g>
        <g fill="currentColor" textAnchor="middle" fontSize="16">
          <text x="123" y="18">{left} Ω</text><text x="206" y="23">A</text>
          <text x="51" y="64" textAnchor="start">{source} V</text><text x="250" y="97">{ground} Ω</text>
          <text x="321" y="61" textAnchor="end" fill="#b02d28">{fmt(Math.abs(current))} A</text>
        </g>
      </svg>}
      <div className="measure"><span>U<sub>A</sub></span><output>{fmt(v)} V</output><span>{delta===0?'原条件':'较原条件 '+(delta>0?'+':'')+fmt(delta)+' V'}</span></div>
    </div>
    <div className="ruler"><span>电流源　{fmt(current)} A</span>
      <button disabled={!current} onClick={()=>change({...state,step:-state.step},'reverse')}>反向</button>
      <button disabled={state.step===10} onClick={()=>change({...state,step:10},'reset')}>复位</button>
      <button className="togglePlot" onClick={()=>change({...state,plot:!state.plot})}>{state.plot?'电路':'曲线'}</button>
    </div>
    <input type="range" aria-label="调整电流源" min="-20" max="20" step="1" value={state.step*Math.sign(injection)}
      aria-valuetext={fmt(current)+' A'} onPointerDown={()=>{drag.current=state.step}}
      onPointerUp={()=>{drag.current=undefined}} onPointerCancel={()=>{drag.current=undefined}}
      onChange={e=>{
        const step=e.currentTarget.valueAsNumber*Math.sign(injection)
        change({...state,step},'adjust',drag.current!==undefined&&drag.current!==state.step)
      }}/>
    <div className="scale"><span>{fmt(-2*Math.abs(injection))} A</span><span>0</span><span>{fmt(2*Math.abs(injection))} A</span></div>
    <Block text={'\\['+equation+'\\]'}/>
    <small>原条件 {fmt(injection)} A · {fmt(base)} V　{state.plot?'点击图中取点':'图按方程重绘'}</small>
    {path.length>0&&<div className="trail" aria-label="最近操作">{path.map((step,i)=>{
      const point=measure(inputs.circuit!,step)
      return <button key={i} title={'回到 '+point.amps+' A'} disabled={step===state.step}
        onClick={()=>change({...state,step},'pick')}>{fmt(point.amps)} A · {fmt(point.volts)} V</button>
    })}</div>}
    {insert&&<button className="useResult" onClick={()=>insert('按节点方程 $'+equation+'$，我得到 $U_A='+fmt(v)+'\\,\\mathrm{V}$。')}>把当前结果带入草稿</button>}
  </div>
}
