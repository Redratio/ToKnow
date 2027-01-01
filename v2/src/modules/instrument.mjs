import {z} from 'zod'
import {measure,parseEquation} from '../core/experiment.mjs'

const step=z.number().int().min(-20).max(20)
const base={turn:z.string().uuid(),v:z.literal(1)}
export const instrument=z.discriminatedUnion('kind',[
  z.object({...base,kind:z.literal('balance'),step,plot:z.boolean(),
    trace:z.array(z.tuple([z.enum(['reverse','reset','adjust','pick']),step,step])).max(5)}).strict(),
  z.object({...base,kind:z.literal('figure'),index:z.number().int().min(0).max(3),step:z.number().int().min(0).max(3)}).strict()
])

// Only the owner's eligible turn supplies the circuit. Never trust client readings.
export function instrumentData(answer,state){
  if(state?.kind==='figure')return {view:'figure',number:state.index+1,zoomPercent:100+50*state.step}
  const circuit=parseEquation(answer)
  if(!circuit)return
  if(!state)return {view:'available',circuit}
  const trail=[]
  let last
  for(const [action,from,to] of state.trace){
    if((last!==undefined&&last!==from)||(action==='reverse'&&to!==-from)||(action==='reset'&&to!==10)||from===to)return
    if(!trail.length)trail.push(measure(circuit,from))
    trail.push({action,...measure(circuit,to)})
    last=to
  }
  if(last!==undefined&&last!==state.step)return
  return {view:state.plot?'curve':'circuit',circuit,original:measure(circuit,10),trail,now:measure(circuit,state.step)}
}

export const instrumentRules='experiment 是本项目的工具数据。available 仅代表上轮可用方程。figure 只有图序号和缩放，没有重新看图。电路参数为电压源V、两电阻Ω和注入A点的电流A。original 是原条件，trail 是最近实际调节的有序读数，now 是提问时的读数。区分最后一步、前面变化和原条件；仅相关时使用，意图不清先简短核实，不从调参推断掌握。用户希望看变化关系、图形或回到电路时，在正常回答末尾另起一行写 TK_VIEW curve 或 TK_VIEW circuit；只切换本题视图，不承诺已执行。普通解释不标。'
export function splitView(raw,experiment){
  const matches=[...raw.matchAll(/^[ \t]*TK_VIEW\b([^\n]*)/gm)]
  if(!matches.length)return {raw}
  const requested=matches[0][1].trim()
  const view=experiment?.circuit&&matches.length===1&&matches[0].index>0&&
    ['curve','circuit'].includes(requested)&&!raw.slice(matches[0].index+matches[0][0].length).trim()?requested:undefined
  return {raw:raw.replace(/^[ \t]*TK_VIEW\b[^\n]*/gm,'').trim(),view}
}
