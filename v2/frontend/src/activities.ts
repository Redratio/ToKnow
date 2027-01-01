import {lazy} from 'react'
import {parseEquation} from '../../src/core/experiment.mjs'
import {acSource,validAC,acPlan,allAC,type AC} from '../../src/core/ac.mjs'
import {series,plan,applyEdits,type Series,type Point} from '../../src/core/series.mjs'
import type {Turn} from './desk'
import {offersFrom,validLimits,type Offers} from '../../src/core/offers.mjs'

// Only validated, local numeric controls survive reload. Source data always comes
// from an authorized turn or an image handle for this project.
export type ActivityId='balance'|'figure'|'sheet'|'ac'|'offers'
export type Move='reverse'|'reset'|'adjust'|'pick'
export type Activity={kind:ActivityId,turn:string,v:number,step:number,index:number,budget?:number,days?:number,plot?:boolean,trace?:[Move,number,number][],parts?:string,edits?:Point[],values?:AC,before?:AC,sampleFrom?:number,shortcut?:'resonance'}
export type Circuit={source:number,left:number,ground:number,injection:number}
export type Inputs={circuit?:Circuit,image?:string,sheet?:Series,ac?:AC,offers?:Offers,title?:string}
export type PanelProps={inputs:Inputs,state:Activity,change:(s:Activity,action?:Move,replace?:boolean)=>void,insert?:(line:string)=>void,project:string,revision?:number}
type Definition={
  title:string,version:number,available:(input:Inputs)=>boolean,
  accepts:(state:Activity)=>boolean,Panel:React.LazyExoticComponent<React.ComponentType<PanelProps>>
}

export const catalog:Record<ActivityId,Definition>={
  offers:{title:'报价推演',version:1,available:i=>!!i.offers,accepts:s=>validLimits(s.budget,s.days),
    Panel:lazy(()=>import('./Offers'))},
  ac:{title:'交流电路',version:1,available:i=>!!i.ac,accepts:s=>s.step===0&&s.index>=0&&s.index<=360&&acPlan(s.parts),
    Panel:lazy(()=>import('./Alternating'))},
  sheet:{title:'数据分析',version:1,available:i=>!!i.sheet,accepts:s=>s.step===0&&s.index>=-1,
    Panel:lazy(()=>import('./Sheet'))},
  balance:{title:'节点电压实验',version:1,available:i=>!!i.circuit,
    accepts:s=>Math.abs(s.step)<=20&&s.index===0,Panel:lazy(()=>import('./Balance'))},
  figure:{title:'原图对照',version:1,available:i=>!!i.image,
    accepts:s=>s.step>=0&&s.step<=3&&s.index>=0&&s.index<4,Panel:lazy(()=>import('./Figure'))}
}

const parsed=new WeakMap<Turn,Circuit|null>()
export function circuit(t:Turn){
  if(parsed.has(t))return parsed.get(t)??undefined
  const c=parseEquation(t.answer)
  parsed.set(t,c??null)
  return c
}

const datasets=new WeakMap<Turn,Series|null>()
const quotes=new WeakMap<Turn,Offers|null>()
const sources=new WeakMap<Turn,AC|null>()
export function inputs(t:Turn,sent?:{uid:string,id:string}[]):Inputs{
  if(!quotes.has(t))quotes.set(t,offersFrom(t.prompt,t.answer)??null)
  if(!sources.has(t))sources.set(t,acSource(t.prompt)??null)
  if(!datasets.has(t))datasets.set(t,series(t.prompt)??null)
  return {offers:quotes.get(t)??undefined,ac:sources.get(t)??undefined,sheet:datasets.get(t)??undefined,circuit:circuit(t),image:sent?.find(p=>p.uid===t.uid)?.id}
}
export function valid(s:Activity|undefined,data:Inputs):s is Activity{
  if(!s||typeof s.kind!=='string'||!Object.hasOwn(catalog,s.kind)||!Number.isInteger(s.step)||!Number.isInteger(s.index))return false
  const tool=catalog[s.kind]
  if(s.kind==='ac'&&(!validAC(s.values,data.ac)||s.before!==undefined&&!validAC(s.before,data.ac)))return false
  if(s.kind==='sheet'){
    const rows=data.sheet&&applyEdits(data.sheet,s.edits)
    if(!rows||s.index>=rows.length||!plan(s.parts,rows.some(r=>r[0]!==rows[0][0])))return false
  }
  return tool.version===s.v&&tool.accepts(s)&&tool.available(data)
}
export function initial(t:Turn,kind:ActivityId):Activity{
  if(kind==='offers'){
    const o=inputs(t).offers!
    return {turn:t.uid!,kind,v:1,step:0,index:0,budget:o.budget,days:o.days}
  }
  if(kind==='ac')return {turn:t.uid!,kind,v:1,step:0,index:0,parts:allAC,values:inputs(t).ac}
  if(kind==='sheet')return {turn:t.uid!,kind,v:1,step:0,index:-1,parts:'plot+table',edits:[]}
  return {turn:t.uid!,kind,v:catalog[kind].version,step:kind==='balance'?10:0,index:0}
}
