import {lazy} from 'react'
import type {Turn} from './desk'

// Only validated, local numeric controls survive reload. Source data always comes
// from an authorized turn or an image handle for this project.
export type ActivityId='balance'|'figure'
export type Activity={kind:ActivityId,turn:string,v:number,step:number,index:number}
export type Circuit={source:number,left:number,ground:number,injection:number}
export type Inputs={circuit?:Circuit,image?:string}
export type PanelProps={inputs:Inputs,state:Activity,change:(s:Activity)=>void,insert:(line:string)=>void,project:string}
type Definition={
  title:string,version:number,available:(input:Inputs)=>boolean,
  accepts:(state:Activity)=>boolean,Panel:React.LazyExoticComponent<React.ComponentType<PanelProps>>
}

export const catalog:Record<ActivityId,Definition>={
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

// A narrow equation grammar, never a general expression evaluator.
// Two resistors, one fixed source and one signed injection at A.
function parseEquation(raw:string){
  if(!raw||raw.length>16000||!raw.includes('frac')||raw.includes('\x60\x60\x60'))return
  const s=raw.replace(/\\(?:left|right|,|;|!|quad|qquad)|\s/g,'').replace(/−/g,'-')
    .replace(/_?\{A\}/g,'_A').replace(/\\[dt]frac/g,'\\frac')
  const re=/(?:\\\[|\\\(|\${1,2}|^)(?:\\displaystyle)?\\frac\{([UV]_?A)-(\d+(?:\.\d+)?)\}\{(\d+(?:\.\d+)?)\}\+\\frac\{\1\}\{(\d+(?:\.\d+)?)\}(?:=([+-]?\d+(?:\.\d+)?)|([+-]\d+(?:\.\d+)?)=0)(?=\\(?:Rightarrow|implies|Longrightarrow|therefore|\]|\)|text\{A\}|mathrm\{A\})|⇒|，|。|,|\$|$)/g
  const m=re.exec(s)
  if(!m||re.exec(s))return
  const source=Number(m[2]),left=Number(m[3]),ground=Number(m[4])
  const injection=m[5]===undefined?-Number(m[6]):Number(m[5])
  if(![source,left,ground,Math.abs(injection)].every(v=>v>=.001&&v<=10000))return
  return {source,left,ground,injection}
}
export function inputs(t:Turn,sent?:{uid:string,id:string}[]):Inputs{
  return {circuit:circuit(t),image:sent?.find(p=>p.uid===t.uid)?.id}
}
export function valid(s:Activity|undefined,data:Inputs):s is Activity{
  if(!s||typeof s.kind!=='string'||!Object.hasOwn(catalog,s.kind)||!Number.isInteger(s.step)||!Number.isInteger(s.index))return false
  const tool=catalog[s.kind]
  return tool.version===s.v&&tool.accepts(s)&&tool.available(data)
}
export function initial(t:Turn,kind:ActivityId):Activity{
  return {turn:t.uid!,kind,v:catalog[kind].version,step:kind==='balance'?10:0,index:0}
}
