import {lazy} from 'react'
import {parseEquation} from '../../src/core/experiment.mjs'
import {series,plan,applyEdits,type Series,type Point} from '../../src/core/series.mjs'
import type {Turn} from './desk'

// Only validated, local numeric controls survive reload. Source data always comes
// from an authorized turn or an image handle for this project.
export type ActivityId='balance'|'figure'|'sheet'
export type Move='reverse'|'reset'|'adjust'|'pick'
export type Activity={kind:ActivityId,turn:string,v:number,step:number,index:number,plot?:boolean,trace?:[Move,number,number][],parts?:string,edits?:Point[]}
export type Circuit={source:number,left:number,ground:number,injection:number}
export type Inputs={circuit?:Circuit,image?:string,sheet?:Series}
export type PanelProps={inputs:Inputs,state:Activity,change:(s:Activity,action?:Move,replace?:boolean)=>void,insert:(line:string)=>void,project:string}
type Definition={
  title:string,version:number,available:(input:Inputs)=>boolean,
  accepts:(state:Activity)=>boolean,Panel:React.LazyExoticComponent<React.ComponentType<PanelProps>>
}

export const catalog:Record<ActivityId,Definition>={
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
export function inputs(t:Turn,sent?:{uid:string,id:string}[]):Inputs{
  if(!datasets.has(t))datasets.set(t,series(t.prompt)??null)
  return {sheet:datasets.get(t)??undefined,circuit:circuit(t),image:sent?.find(p=>p.uid===t.uid)?.id}
}
export function valid(s:Activity|undefined,data:Inputs):s is Activity{
  if(!s||typeof s.kind!=='string'||!Object.hasOwn(catalog,s.kind)||!Number.isInteger(s.step)||!Number.isInteger(s.index))return false
  const tool=catalog[s.kind]
  if(s.kind==='sheet'){
    const rows=data.sheet&&applyEdits(data.sheet,s.edits)
    if(!rows||s.index>=rows.length||!plan(s.parts,rows.some(r=>r[0]!==rows[0][0])))return false
  }
  return tool.version===s.v&&tool.accepts(s)&&tool.available(data)
}
export function initial(t:Turn,kind:ActivityId):Activity{
  if(kind==='sheet')return {turn:t.uid!,kind,v:1,step:0,index:-1,parts:'plot+table',edits:[]}
  return {turn:t.uid!,kind,v:catalog[kind].version,step:kind==='balance'?10:0,index:0}
}
