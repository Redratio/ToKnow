import {mean,median,linearRegression} from 'simple-statistics'

export function analyze(sheet){
  if(!sheet)return
  const {summary,fit}=statistics(sheet.rows)
  if(!sheet.parts)return {view:'sheet',summary,fit}
  const focus=sheet.parts.split('+').includes('fit')&&fit?.largest[0]
  return {...sheet,summary,fit,selected:sheet.selected||(focus||1)}
}

export function statistics(rows){
  const values=rows.map(r=>r[1])
  const summary={mean:mean(values),median:median(values),min:Math.min(...values),max:Math.max(...values)}
  // Centre large offsets before regression to preserve small differences.
  const [x0,y0]=rows[0]
  if(rows.every(([x])=>x===x0))return {summary}
  const {m,b}=linearRegression(rows.map(([x,y])=>[x-x0,y-y0]))
  const intercept=y0+b-m*x0
  if(!Number.isFinite(intercept))return {summary}
  const predicted=rows.map(([x])=>y0+(b+m*(x-x0)))
  const residuals=values.map((v,i)=>v-predicted[i])
  const peak=Math.max(...residuals.map(Math.abs))
  const tolerance=Number.EPSILON*32*Math.max(...values.map(Math.abs))
  const largest=peak<=tolerance?[]:residuals.flatMap((v,i)=>peak-Math.abs(v)<=tolerance?[i+1]:[])
  return {summary,fit:{slope:m,intercept,largest,peak:largest.length?peak:0},predicted,residuals}
}
