import {z} from 'zod'
import {eligible,excerptInput,extract,correctionTarget,narrowTarget} from './profile-rules.mjs'

export const areas=new Map([['回答顺序','通用'],['回答详略','通用'],['学习方式','学习']])
const fields={
  action:['skip','narrow','past','reject','report'],
  target:[-1,0,1,2],
  facet:['',...areas.keys(),'可用时间','精力','当前阶段','操作系统'],
  subject:null
}
export const semanticSchema={type:'object',additionalProperties:false,required:Object.keys(fields),
  properties:Object.fromEntries(Object.entries(fields).map(([name,options])=>[name,
    {type:name==='target'?'integer':'string',...(options?{enum:options}:{})}]))}
export const semanticInput=z.object({
  text:z.string().min(1).max(240),
  targets:z.array(excerptInput.shape.narrow.unwrap().extend({version:z.number().int().positive().safe()})).max(3)
}).strict()

export function shouldResolve({text,targets}) {
  const compact=text.replace(/[\s\p{P}]/gu,'')
  if(/^(?:好的?|可以|谢谢你?|嗯|明白了?|知道了|收到|继续吧?|没问题|了解了?|行|ok|thanks)+$/iu.test(compact)) return false
  if(!eligible(text) || /[?？]|帮我|提醒我|记一笔|待办|请你|不要记录|不记|总结|分析一下/.test(text) ||
     extract(text,Date.now()).length || narrowTarget(text) || correctionTarget(text)!==undefined) return false
  if(targets.some(({scope,facet,layer})=>!fields.facet.includes(facet) ||
      !eligible(scope) || !eligible(layer))) return false
  return (targets.length>0 && text.length>=4) || (text.length>=9 && /我|\bI\b/iu.test(text))
}

export function validateDecision(raw,{text,targets}) {
  const parsed=z.object({action:z.enum(fields.action),target:z.number().int(),facet:z.enum(fields.facet),
    subject:z.string().max(24)}).strict().safeParse(raw)
  if(!parsed.success) return
  const {action,target,facet,subject}=parsed.data
  if(!facet || action==='skip' || (action!=='narrow' && subject)) return
  if(action==='report') {
    if(target!==-1 || !areas.has(facet)) return
    return {action,scope:areas.get(facet),facet,layer:'长期'}
  }
  const ref=targets[target]
  if(!ref || ref.facet!==facet) return
  if(action==='narrow') {
    if(areas.get(facet)!==ref.scope || !text.includes(subject) ||
      !/^[\p{L}\p{N}][\p{L}\p{N}+#. -]{0,23}$/u.test(subject) ||
      narrowTarget('这只适用于'+subject)?.scope!==subject) return
  }
  return {action,...ref,subject}
}
