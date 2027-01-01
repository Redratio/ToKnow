// Only accept complete, bounded series. Never fish numbers out of free prose.
export const components={
  table:{name:'改数',purpose:'查看和试改数据'},
  plot:{name:'绘图',purpose:'绘图看趋势'},
  summary:{name:'统计',purpose:'统计均值、中位数、极值'},
  fit:{name:'线性拟合',purpose:'线性拟合与找偏差（有fit才可选）'}
}
export const parts=Object.keys(components)
export const choices=parts.map(id=>id+' '+components[id].purpose).join('，')
export function plan(value,canFit){
  if(typeof value!=='string'||value.length>24)return
  const ids=value.split('+')
  if(new Set(ids).size!==ids.length||ids.some(id=>!parts.includes(id))||(!canFit&&ids.includes('fit')))return
  return ids
}
export function reading(s){
  if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d{1,2})?$/i.test(s))return
  const n=Number(s)
  if(Number.isFinite(n)&&Math.abs(n)<=1e9)return n
}
export function series(text){
  if(typeof text!=='string'||text.length>16000)return
  const lines=text.trim().split(/\r?\n/).map(s=>s.trim())
  const sets=[]
  for(let i=0;i<lines.length;i++){
    const seq=/^(?:读数|数据|序列|用时|耗时|成绩|销量|温度)[：:]\s*(.+)$/u.exec(lines[i])
    if(seq){
      const values=seq[1].split(/[,，、\s]+/).map(reading)
      if(values.length>=3&&values.length<=64&&values.every(Number.isFinite))
        sets.push({labels:['序号',lines[i].split(/[：:]/)[0]],rows:values.map((v,j)=>[j+1,v])})
      continue
    }
    const cells=s=>s.split(/[,，\t]/).map(v=>v.trim())
    const labels=cells(lines[i])
    if(labels.length!==2||!labels.every(s=>/^[\p{L}][\p{L}\d ()（）%°Ωμ/·._-]{0,15}$/u.test(s)))continue
    const rows=[]
    while(i+1<lines.length&&/^[+\-.\d]/.test(lines[i+1])){
      const pair=cells(lines[++i]).map(reading)
      if(pair.length!==2||!pair.every(Number.isFinite)||rows.length>=64)return
      rows.push(pair)
    }
    if(rows.length>=3)sets.push({labels,rows})
  }
  if(sets.length===1)return sets[0]
}
export function applyEdits(source,edits){
  if(!source||!Array.isArray(edits)||edits.length>64)return
  const rows=source.rows.slice(),seen=new Set()
  for(const e of edits){
    if(!Array.isArray(e)||e.length!==2)return
    const [i,y]=e
    if(!Number.isInteger(i)||!rows[i]||seen.has(i)||!Number.isFinite(y)||Math.abs(y)>1e9)return
    seen.add(i)
    rows[i]=[rows[i][0],y]
  }
  return rows
}
export const fmt=n=>String(Number(n.toPrecision(7)))
