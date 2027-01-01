import {parseEquation} from './experiment.mjs'
import {series} from './series.mjs'
import {acSource} from './ac.mjs'

// Keep all offsets in the original UTF-16 string. Normalize only the solver input.
export function tableText(text){
  return text.replace(/^\s*\|?[\t ]*:?-{3,}:?[\t ]*\|[\t ]*:?-{3,}:?[\t ]*\|?[\t ]*$/gm,'')
    .replace(/^[ \t]*\|?([^|\n]+)\|([^|\n]+)\|?[ \t]*$/gm,(_,a,b)=>a.trim()+'\t'+b.trim())
    .replace(/\n{2,}/g,'\n')
}
export function detect(text){
  const ac=acSource(text),circuit=parseEquation(text),sheet=series(tableText(text))
  const kinds=[ac&&'ac',circuit&&'balance',sheet&&'sheet'].filter(Boolean)
  return {ac,circuit,sheet,kind:kinds.length===1?kinds[0]:undefined}
}
export function blocks(quote,heading){
  const start=quote.match(/^#{1,6}[ \t]+([^\r\n]+)\r?\n/)
  const skip=start&&start[1].trim()===heading?start[0].length:0
  const groups=[]
  for(const part of quote.slice(skip).matchAll(/.+(?:\r?\n(?![ \t]*\r?\n|(?:例题?|习题|题)\s*\d)[^\r\n]+)*/g)){
    const text=part[0].trim()
    if(!text)continue
    const offset=skip+part.index+part[0].indexOf(text)
    groups.push({text,offset,kind:detect(text).kind})
  }
  return groups
}
