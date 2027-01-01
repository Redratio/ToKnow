// A narrow equation grammar, never a general expression evaluator.
// Two resistors, one fixed source and one signed injection at A.
export function parseEquation(raw){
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

export function measure({source,left,ground,injection},step){
  const current=injection*step/10
  const voltage=(source/left+current)/(1/left+1/ground)
  return {amps:+current.toPrecision(9),volts:+voltage.toPrecision(9)}
}
