import {useMemo,useRef,useState} from 'react'
import {scaleLinear} from 'd3-scale'
import {acParts,bounds,type AC} from '../../src/core/ac.mjs'
import {solve} from '../../src/desk/alternating.mjs'
import type {PanelProps} from './activities'
import {Block} from './Message'
import './sheet.css'
import './ac.css'

const blue='#1859cc',red='#ae3e20',rad=Math.PI/180
const f=(v:number)=>String(Number(v.toPrecision(5)))
const x=scaleLinear([0,360],[22,382])
const ordinate=(v:number)=>69-48*v
const path=(a:number)=>Array.from({length:121},(_,i)=>(i?'L':'M')+x(i*3)+' '+ordinate(Math.sin(i*3*rad+a)).toFixed(2)).join(' ')
type Result=ReturnType<typeof solve>
function Scope({phase,index,phasor,wave,move}:{phase:number,index:number,phasor:boolean,wave:boolean,move:(angle:number)=>void}){
  const voltage=useMemo(()=>wave?path(0):'',[wave])
  const current=useMemo(()=>wave?path(phase):'',[phase,wave])
  const angles=[index*rad,index*rad+phase]
  const both=wave&&phasor
  const span=both?158:0
  const onWave=useRef(false)
  function seek(e:React.PointerEvent<SVGSVGElement>){
    const matrix=e.currentTarget.getScreenCTM()
    if(!matrix)return
    const point=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse())
    if(e.type==='pointerdown')onWave.current=wave&&point.x>=span
    const degree=onWave.current?x.invert(point.x-span):
      (Math.atan2(69-point.y,point.x-74)/rad+360)%360
    move(Math.round(Math.max(0,Math.min(360,degree))))
  }
  return <svg className="scope" viewBox={'0 0 '+(wave?405+span:148)+' 148'} aria-label="蓝色电压，橙色虚线电流，按各自峰值归一化"
    onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);seek(e)}}
    onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))seek(e)}}>
    {phasor&&<g transform="translate(74 69)">
      <circle r="48" fill="none" stroke="#a6bdd6"/>
      <path d="M-64 0H64M0 -60V60" stroke="#a6bdd6"/>
      {Math.abs(phase)>.015&&<path transform={'rotate('+(-index)+')'}
        d={'M0 0H32 A32 32 0 0 '+(phase>0?0:1)+' '+32*Math.cos(phase)+' '+(-32*Math.sin(phase))+'Z'}
        fill="#1859cc22" stroke="#1859cc55"/>}
      {angles.map((a,i)=><g key={i} transform={'rotate('+(-a/rad)+')'} stroke={i?red:blue} strokeWidth={i?2.5:3.5}>
        <path d="M0 0H46" strokeDasharray={i?'5 3':undefined}/>
        <path d="M39 -4L48 0L39 4" fill="none"/>
      </g>)}
      <circle r="3" fill="#123157"/>
    </g>}
    {wave&&<g transform={'translate('+span+' 0)'}>
      {[0,90,180,270,360].map(t=><g key={t}>
        <path d={'M'+x(t)+' 14v108'} stroke="#c2d3e5"/>
        <text x={x(t)} y={143} textAnchor="middle">{t}°</text></g>)}
      <path d="M22 21H382M22 117H382M22 69H382" stroke="#a6bdd6"/>
      {[voltage,current].map((d,i)=><path key={i} d={d} stroke={i?red:blue} strokeDasharray={i?'6 4':undefined} fill="none" strokeWidth="2.6"/>)}
      <path d={'M'+x(index)+' 12v112'} stroke="#132f56" strokeWidth="1.4"/>
    </g>}
    {angles.map((a,i)=>{
      const y=ordinate(Math.sin(a)),cx=74+48*Math.cos(a),end=wave?span+x(index):cx
      return <g key={i} stroke={i?red:blue}>
        {both&&<line x1={cx} x2={end} y1={y} y2={y} strokeDasharray="2 4"/>}
        <circle cx={end} cy={y} r={i?3:5} fill={i?red:'#eef5fc'} strokeWidth="2"/>
      </g>
    })}
  </svg>
}

const keys=['Hz','R','L','C','V'] as const
const labels={Hz:'频率',R:'电阻',L:'电感',C:'电容',V:'电压'}
const units={Hz:'Hz',R:'Ω',L:'mH',C:'μF',V:'V'}
const factors={Hz:1,R:1,L:1000,C:1e6,V:1}
function Derivation({p,r}:{p:AC,r:Result}){
  return <div className="derivation">
    <div><Block text={'$X = '+(p.L?'2\\pi f L':'')+(p.C?'-\\frac{1}{2\\pi f C}':'')+'$'}/><span>{f(r.xL)} − {f(r.xC)} ≈ {f(r.x)} Ω</span></div>
    <div><Block text="$Z = R + jX$"/><span>{f(p.R)} {r.x<0?'−':'+'} j{f(Math.abs(r.x))} Ω</span></div>
    <div><Block text="$I = U / |Z|$"/><span>{f(p.V)} / {f(r.impedance)} ≈ {f(r.amps)} A</span></div>
    <div><Block text={'$\\varphi_I = -\\arctan(X/R)$'}/><span>{f(r.phaseDeg)}°</span></div>
    <div><Block text={'$i(t) = \\sqrt{2}\\, I \\sin(2\\pi f t + \\varphi_I)$'}/><span>{f(r.ampsAt)} A</span></div>
  </div>
}

export default function Alternating({inputs,state,change}:PanelProps){
  const source=inputs.ac!,p=state.values!,angle=state.index
  const ids=state.parts!.split('+')
  const has=(id:string)=>ids.includes(id)
  const r=solve(p,angle)
  const [error,warn]=useState('')
  const drag=useRef<AC|undefined>(undefined)
  function set(k:keyof AC,value:number,shortcut?:'resonance'){
    const [lo,hi]=bounds[k]
    if(!Number.isFinite(value)||value<lo||value>hi){warn(labels[k]+'超出范围，保留原值。');return}
    warn('')
    if(value!==p[k])change({...state,before:drag.current??p,values:{...p,[k]:value},sampleFrom:undefined,shortcut})
  }
  const start=useRef<number|undefined>(undefined)
  const move=(index:number)=>{if(angle!==index)change({...state,index,sampleFrom:start.current??angle})}
  const release=()=>{start.current=undefined;drag.current=undefined}
  const linked=has('wave')||has('phasor')
  return <div className="toolscroll acLab" onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release}>
    <div className="sheetParts">{Object.entries(acParts).map(([id,label])=><button key={id} aria-pressed={has(id)}
      disabled={has(id)&&ids.length===1} onClick={()=>change({...state,parts:(has(id)?ids.filter(v=>v!==id):[...ids,id]).join('+')})}>{label}</button>)}</div>
    <div className="acPaper" onPointerDownCapture={()=>{start.current=angle}}>
      <div className="acHead"><strong>{r.x===0?'同相':'电流'+(r.x>0?'滞后 ':'超前 ')+f(Math.abs(r.phaseDeg))+'°'}</strong><span>功率因数 {f(r.pf)}</span></div>
      <div className="acLegend"><b>━ U　{f(p.V)} V</b><b>┄ I　{f(r.amps)} A</b><span>有效值</span></div>
      {linked&&<>
        <Scope phase={r.phase} index={angle} phasor={has('phasor')} wave={has('wave')} move={move}/>
        <input className={has('wave')?(has('phasor')?'bothAxes':'waveAxis'):''} aria-label="取样角度" type="range" min={0} max={360} value={angle} onChange={e=>move(+e.target.value)}/>
        <div className="acLegend"><b>u　{f(r.voltsAt)} V</b><b>i　{f(r.ampsAt)} A</b><span>{angle}° · {f(r.ms)} ms</span></div>
        <div className="acCaption">图按各自峰值归一化 · 电压为正弦参考</div>
      </>}
    </div>
    {has('tune')&&keys.filter(k=>source[k]).map(k=>{
      const factor=factors[k],value=p[k],base=source[k]
      const min=Math.max(bounds[k][0],Math.min(base/4,value)),max=Math.min(bounds[k][1],Math.max(base*2,value))
      return <div className="acParam" key={k}>
        <span>{labels[k]}</span>
        <input aria-label={'调节'+labels[k]} type="range" min={min} max={max} step={base/200} value={value}
          onPointerDown={()=>{drag.current=p}}
          onChange={e=>set(k,Number(Number(e.target.value).toPrecision(10)))}/>
        <input key={value} type="text" inputMode="decimal" aria-label={labels[k]} defaultValue={f(value*factor)}
          onFocus={e=>e.target.select()} onBlur={e=>{const v=e.target.value;e.target.value=f(value*factor);if(v!==e.target.value)set(k,Number(v)/factor)}}
          onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();e.currentTarget.value=f(value*factor)}if(['Enter','Escape'].includes(e.key))e.currentTarget.blur()}}/>
        <span>{units[k]}</span>
      </div>
    })}
    {error&&<div role="alert">{error}</div>}
    <div className="acActions">
      {has('tune')&&!!r.resonance&&r.resonance>=bounds.Hz[0]&&r.resonance<=bounds.Hz[1]&&
        <button className="resonate" disabled={r.x===0} onClick={()=>set('Hz',r.resonance!,'resonance')}>{r.x===0?'已达谐振':'一键调到谐振'}</button>}
      <button onClick={()=>{warn('');change({...state,index:0,values:source,before:p,sampleFrom:undefined,shortcut:undefined})}}>还原题设</button>
    </div>
    {has('derive')&&<Derivation p={p} r={r}/>}
  </div>
}
