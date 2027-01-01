import Papa from 'papaparse'
import {diffLines} from 'diff'

type Row={name:string,units:number,rate:number}
type Document={name:string,text:string}
type Grid={columns:string[],rows:Row[],quote:boolean}
export type Work={id:string,files:Document[],tables?:Grid[],flip:boolean,edits:Map<string,Row>,title?:string}
export function changes(a:string,b:string){
  return diffLines(a.replace(/\r\n/g,'\n'),b.replace(/\r\n/g,'\n'),{maxEditLength:400,timeout:35})
}
function grid(file:Document):Grid{
  const result=Papa.parse<string[]>(file.text,{delimiter:',',skipEmptyLines:'greedy',preview:502})
  const [head,...data]=result.data
  if(result.errors.length||!data.length||data.length>500)throw Error('请检查 CSV 格式，每份支持 1 至 500 行数据。')
  const columns=head.map(s=>s.trim())
  const quote=columns.length===3&&columns[1]==='数量'&&/^单价(?:（元）|\(元\))?$/.test(columns[2])
  if(!columns.every(c=>c&&c.length<=40)||new Set(columns).size!==columns.length||(!quote&&columns.length!==2))
    throw Error('支持两列「名称,数值」或三列「名称,数量,单价」，请保留表头。')
  const seen=new Set<string>()
  const rows=data.map((cells,i)=>{
    const [name,...values]=cells.map(s=>s.trim())
    if(!name||name.length>80||seen.has(name))throw Error('第 '+(i+1)+' 条名称为空、过长或重复，无法唯一匹配。')
    seen.add(name)
    const units=quote?quantity(values[0]):1
    const rate=number(values.at(-1),quote)
    if(cells.length!==columns.length||units===undefined||rate===undefined)
      throw Error('第 '+(i+1)+' 条格式有误。数量限整数，单价限两位小数，普通数值限四位小数。')
    return {name,units,rate}
  })
  return {columns,quote,rows}
}
export function quantity(s:string){
  if(/^\d{1,5}$/.test(s))return Number(s)
}
export function number(s:string|undefined,quote:boolean){
  if(s&&(quote?/^\d{1,6}(?:\.\d{1,2})?$/:/^-?\d{1,9}(?:\.\d{1,4})?$/).test(s))
    return Math.round(Number(s)*(quote?100:10000))
}
export async function prepare(files:File[],title?:string):Promise<Work>{
  const csv=files.every(f=>/\.csv$/i.test(f.name))
  if(!(csv&&(files.length===1||files.length===2))&&!(files.length===2&&files.every(f=>/\.(txt|md)$/i.test(f.name))))
    throw Error('请选一至两份 CSV，或两份 TXT / Markdown。')
  const docs=await Promise.all(files.map(async file=>{
    if(!file.size||file.size>128*1024)throw Error('本机对照支持每份不超过 128 KB 的非空文件。')
    let text
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())}catch{throw Error('读取失败，请使用 UTF-8 文本。')}
    if(!text.trim()||text.includes('\0'))throw Error('请使用非空的纯文本。')
    return {name:file.name,text}
  }))
  const tables=csv?docs.map(grid):undefined
  if(tables?.length===2&&JSON.stringify(tables[0].columns)!==JSON.stringify(tables[1].columns))
    throw Error('两表的列名或单位不同，请先核对。')
  return {id:crypto.randomUUID(),files:docs,tables,flip:false,edits:new Map(),title}
}
export function analyze(work:Work){
  const tables=work.tables!
  const base=tables[work.flip?1:0],target=tables.length===1?base:tables[work.flip?0:1]
  const before=new Map(base.rows.map(r=>[r.name,r]))
  const after=new Map(target.rows.map(r=>[r.name,r]))
  const value=(r?:Row)=>r?r.units*r.rate:0
  let original=0,proposed=0,current=0
  const rows=Array.from(new Set([...after.keys(),...before.keys()]),name=>{
    const old=before.get(name),source=after.get(name),now=work.edits.get(name)??source
    original+=value(old);proposed+=value(source);current+=value(now)
    return {name,old,source,now,delta:value(now)-value(old),from:value(old),to:value(now)}
  })
  const biggest=rows.reduce((a,b)=>Math.abs(b.delta)>Math.abs(a.delta)?b:a)
  return {rows,biggest,original,proposed,current,quote:base.quote,columns:base.columns}
}
