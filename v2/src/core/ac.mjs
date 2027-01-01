export const acParts={phasor:'相量',wave:'波形',tune:'调参',derive:'推导'}
export const allAC=Object.keys(acParts).join('+')
export function acPlan(value){
  if(typeof value!=='string'||value.length>32)return false
  const ids=value.split('+')
  return ids.every(id=>Object.hasOwn(acParts,id))&&new Set(ids).size===ids.length
}

// SI internally. A missing reactive component is absent, never a shorted capacitor.
export const bounds={V:[.001,1e6],Hz:[.01,1e7],R:[.001,1e9],L:[1e-9,1e4],C:[1e-12,10]}
export function validAC(p,source){
  return !!p&&typeof p==='object'&&Object.keys(p).length===5&&
    Object.entries(bounds).every(([k,[lo,hi]])=>{
      const v=p[k]
      if(source&&(v===0)!==(source[k]===0))return false
      return (v===0&&(k==='L'||k==='C'))||(Number.isFinite(v)&&v>=lo&&v<=hi)
    })&&!!(p.L||p.C)
}
const dimensions={V:'V',伏:'V',Hz:'Hz',赫兹:'Hz','Ω':'R',欧姆:'R',H:'L',亨:'L',F:'C',法:'C'}
const factors={'':1,k:1e3,m:1e-3,μ:1e-6,µ:1e-6,u:1e-6,n:1e-9,p:1e-12}
export function acSource(prompt){
  if(typeof prompt!=='string'||prompt.length>16000||!prompt.includes('串联')||
    /并联|峰值|峰峰|最大值|幅值|三相|非正弦|方波|谐波|直流|互感|非串联|不是串联|[−-]\s*\d|\d,\d{3}\s*[VAΩ]/u.test(prompt))return
  const p={V:0,Hz:0,R:0,L:0,C:0}
  const text=prompt.replaceAll('Ω','Ω').replace(/hz/gi,'Hz')
  for(const match of text.matchAll(/(?<![\w.+-])(\d+(?:\.\d+)?|\.\d+)\s*([kmμµunp]?)(Hz|Ω|V|H|F|赫兹|欧姆|伏|亨|法)(?![A-Za-z])/gu)){
    const [,amount,prefix,unit]=match,k=dimensions[unit]
    if(p[k]||!Number(amount))return
    p[k]=Number((Number(amount)*factors[prefix]).toPrecision(15))
  }
  if((/电感|[RCL]*L[RC]*\s*串联|串联\s*[RC]*L|(?:^|[^A-Za-z])L\s*=/iu.test(text)&&!p.L)||
    (/电容|[RCL]*C[RL]*\s*串联|串联\s*[RL]*C|(?:^|[^A-Za-z])C\s*=/iu.test(text)&&!p.C))return
  return validAC(p)?p:undefined
}
export function acData(prompt,state){
  const original=acSource(prompt)
  if(!original)return
  if(!state)return {view:'ac',original}
  if(!acPlan(state.parts)||!validAC(state.values,original)||state.before&&!validAC(state.before,original))return
  if(state.shortcut){
    const {values:p,before}=state
    if(!before||!p.L||!p.C||['V','R','L','C'].some(k=>p[k]!==before[k])||
      p.Hz===before.Hz||Math.abs(2*Math.PI*p.Hz*Math.sqrt(p.L*p.C)-1)>1e-12)return
  }
  return {view:'ac',original,values:state.values,before:state.before,angle:state.index,sampleFrom:state.sampleFrom,parts:state.parts,shortcut:state.shortcut}
}
