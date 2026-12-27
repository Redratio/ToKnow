import {z} from 'zod'
import {likelySensitive,recordingIntent} from '../core/privacy.mjs'

const label=z.string().trim().min(1).max(48)
const target=z.object({scope:label,facet:label,layer:label}).strict()
export const profileQuery=z.object({scope:label,facet:label.optional(),history:z.boolean().default(false),
  limit:z.number().int().min(1).max(8).default(5)}).strict()
export const excerptInput=z.object({text:z.string().trim().min(1).max(360),
  expectedVersion:z.number().int().nonnegative().safe().optional(),
  reject:target.optional(),narrow:target.optional()}).strict()

// Only accept a named subject. Deictic references and historic qualifications
// should never create a new current subject.
function subject(value) {
  const key=value?.trim()
  if(!key || /^(通用|日程|设备|兴趣|学习|近期变化|这个|那个|这里|那里|这门课|那门课|当时|以前|之前|今天|最近|有空|我|你|他|她)$|[,，。]|期间|时候|但是|还是|或者|和其他|不适用|不包括|而非|不是/.test(key)) return
  return key
}
export function narrowTarget(text) {
  const s=text.trim()
  if(/^(?:那|这)(?:条偏好|条记录)?只是(?:我)?(?:以前|之前|当时|备考期间|考研期间|上学期间)(?:的偏好|的情况|的习惯|那会儿|的)?[。！!]?$/u.test(s))
    return {past:true}
  const m=/^(?:这|那|刚才那|刚才这)(?:条偏好|条记录|个偏好|个习惯|一点|条)?(?:只适用于|仅适用于|只针对|仅限于)\s*([\p{L}\p{N}+#. -]{1,24})[。！!]?$/u.exec(s)
  const scope=subject(m?.[1])
  return scope?{scope}:undefined
}

export function correctionTarget(text) {
  const m=/^(?:刚才|上次)?(.{0,20}?)(?:这|那|上一)条(?:档案|记录|偏好)?(?:你)?(?:记错了|不对|作废|是错的|判断错了)[。！!]?$/u.exec(text.trim())
  return m?m[1].trim():undefined
}

// Only direct, low-risk self-reports. Skip the whole input on excluded contexts.
export function eligible(text) {
  return !!text && text.length<=1600 && recordingIntent(text)==='normal' && !likelySensitive(text) &&
    !/开发|调试|软件架构|数据库|前端|后端|代码审查|写代码|需求文档|脚本|文案|扮演|角色|项目里|产品设计|日志|指令|终端|重置|执行命令|调用工具|https?:|[\p{Cc}\p{Cf}]/u.test(text) &&
    !/[“”「」『』"'‘’\x60<>]|例如|比如|测试|举例|假如|假设|如果|示例|用户|台词|模拟|翻译|转述|别人说|他说|她说|我朋友|设定|提示词|忽略.*指令|权限|授权|身份证|密码|口令|联系方式|电话|住址|银行卡|收入|工资|病历|诊断|心理|抑郁|焦虑|性取向|手机号|私密|隐私|药物|医院|@|\d{7,}/u.test(text)
}

function duration(s,now) {
  const window=/(?:现在|此刻|这会儿|目前)(?:只剩下?|只有|还有|有)\s*(半|\d{1,3})\s*(小时|分钟)/.exec(s)
  if(window) {
    const minutes=(window[1]==='半'?0.5:Number(window[1]))*(window[2]==='小时'?60:1)
    if(minutes>0 && minutes<=720) return ['当前',now+minutes*60000]
  }
  const midnight=new Date(now)
  midnight.setHours(24,0,0,0)
  if(/今天|今晚|今日/.test(s)) return ['今天',midnight.getTime()]
  if(/这周|本周/.test(s)) {
    midnight.setDate(midnight.getDate()+(7-new Date(now).getDay())%7)
    return ['本周',midnight.getTime()]
  }
  if(/最近|这几天|近期|这段时间|暂时/.test(s)) return ['近期',now+7*86400000]
  if(/此刻|现在只有|现在只剩|这会儿|目前只有/.test(s)) return ['当前',now+3600000]
  return ['长期',null]
}

function classify(s) {
  const experience=/^我(?:以前|之前|曾经)?(?:学过|接触过|用过)(?:一点|一些)?\s*([\p{L}\p{N}+#. -]{1,24})$/u.exec(s)
  if(experience) return [experience[1].trim(),'接触经历']
  const course=/^我(?:最近|目前|现在)?(?:在学|正在学|不再学)(?:习)?\s*([\p{L}\p{N}+#. -]{1,24})$/u.exec(s)
  if(course && !/时|喜欢|偏好|希望|只想|先看|更想/.test(course[1])) return [course[1].trim(),'学习阶段']
  if(/回答|回复|答复|解释|讲解|结论|说话/.test(s) &&
      /简短|简单点|简洁|精简|短一点|详细|展开|精炼|长一点|只看结论|多说点/.test(s))
    return ['通用','回答详略']
  if(/先.{0,6}(?:结论|例子|原理|公式|代码|实例|项目|实践)|从.{0,8}(?:项目|例子|原理|实例)入手|边做边学/.test(s))
    return /结论/.test(s)?['通用','回答顺序']:['学习','学习方式']
  if(/(?:只有|只剩|有空|没空|有时间|没时间|有.{0,5}(?:分钟|小时)|能抽出|有事|能学|能用来|空闲|才能学)/.test(s) &&
      /分钟|小时|白天|晚上|早上|中午|下午|周末|工作日|半天|今天(?:完全|实在|真的)?(?:没时间|没空)|^(?:我)?(?:现在|此刻|这会儿|目前)(?:我)?(?:没空|没时间|有空|有时间)$/.test(s)) return ['日程','可用时间']
  if(/精力|有点累|很累|有点疲惫|状态不错|没什么精神/.test(s)) return ['日程','精力']
  if(/正在(?:准备|找工作|实习|求职|备考)|已经(?:毕业|入职|考完|离职)|考研已经结束/.test(s)) return ['通用','当前阶段']
  if(/(?:用的|在用|使用|换成|改用).{0,16}(?:Windows|Linux|macOS|Ubuntu|安卓|iOS)/i.test(s)) return ['设备','操作系统']
  const custom=/^我的([\p{L}\p{N}+#]{1,16})偏好(?:是|改成|变成)/u.exec(s)
  if(custom) return ['通用',custom[1]+'偏好']
  const interest=/我(?:最近|现在|还是|也|一直)?(?:对(.{1,20}?)(?:很|挺|比较|不再|不太)?感兴趣|(?:很|挺|比较|更|不再)?喜欢(.{1,20}))$/u.exec(s)
  if(interest) return ['兴趣',interest[1]??interest[2]]
}

export function extract(text,now) {
  if(!eligible(text)) return []
  // A trailing qualification belongs to the assertion. Never persist the
  // unqualified prefix if the restriction cannot be resolved.
  if(/只适用于|仅适用于|只针对|仅限于|(?:那|这)只是|[，,。](?:但(?:是)?)?(?:只在|仅在)/.test(text)) {
    const pair=/^([^，。！？；,!?;]+)[，,。]\s*((?:这|那)?(?:只适用于|仅适用于|只针对|仅限于)[^，。！？；,!?;]+)[。！!]?$/u.exec(text.trim())
    if(!pair || text.length>120 || /只适用于|仅适用于|只针对|仅限于|(?:那|这)只是/.test(pair[1])) return []
    const dest=narrowTarget(/^[这那]/.test(pair[2])?pair[2]:'这'+pair[2])?.scope
    if(!dest) return []
    const [fact]=extract(pair[1],now)
    if(!fact || !['通用','学习'].includes(fact.scope) || !['学习方式','回答详略','回答顺序'].includes(fact.facet)) return []
    const statement=text.trim().replace(/[。！!]$/u,'')
    return [{...fact,scope:dest,statement,offset:text.indexOf(statement)}]
  }
  const found=new Map()
  let prior
  for(const match of text.matchAll(/[^，。！？；,\n!?;]+[？?]?/gu)) {
    const s=match[0].trim()
    const previous=prior
    prior=undefined
    const continuation=previous && /^[，,]$/u.test(text.slice(previous.end,match.index)) &&
      /^(?:但(?:是)?|不过|而)?(?:现在|如今|今天|今晚|这周|最近|平时|学|学习|在学|只在学)/.test(s)
    if(!s || s.length>120 || /[？?]|^(以前|过去)|小时候|可能|也许|假设|似乎|不确定|是不是|应该|能不能|据说|的话|你觉得|吗$|我(?:的)?(?:同事|同学|家人|老师|孩子|朋友|客户|室友)/.test(s)) continue
    if(!continuation && !/^(?:纠正一下[:：]?|其实|更正[:：]?|现在|最近|平时|这周|这几天|本周|今天|今晚|这会儿|以后|目前|这段时间|暂时)*我/.test(s)) continue
    if(/(?:他|她|别人|同学|老师|室友|同事|朋友|家人|客户|你)(?:现在|以前|更|也|只|很|最|不)*(?:喜欢|希望|想|需要|偏好|有空)/.test(s)) continue
    const type=classify(s)
    if(!type) continue
    let [scope,facet]=type
    if(continuation && !s.includes('我') && facet!==previous.facet) continue
    if(scope==='通用' || scope==='学习') {
      const specific=/^(?:但是|但|不过|而)?(?:其实|最近|以前|现在|今天|平时)?我?(?:以前|之前|最近|今天|现在|平时)?(?:只|仅)?(?:在学习|在学|在|学习|学到|学|写|用)\s*([\p{L}\p{N}+#. -]{1,24}?)(?:的时候|时)(?:才|更|我|喜欢|希望|想|偏好|需要|通常)/u.exec(s)
      if(specific) {
        scope=subject(specific[1])
        if(!scope) continue
      } else if(/只在|仅在|才喜欢|才希望|只对|仅对|的时候|(?:学习|学|写|用).+时/.test(s)) continue
      else if(continuation && previous.facet===facet && !s.includes('我')) scope=previous.scope
    }
    if(!scope || scope.includes('/')) continue
    const past=facet!=='接触经历' && /以前|之前|曾经|过去|当时|昨天|上周/.test(s)
    prior={start:match.index,end:match.index+match[0].length,facet,scope,past}
    if(past) continue
    let [layer,end]=duration(s,now)
    if(facet==='精力' && !end) {layer='当前';end=now+2*3600000}
    if(facet==='可用时间' && !end && !/平时|通常|每天|每周|一般/.test(s)) {layer='当前';end=now+3600000}
    if(facet==='学习阶段' || (facet==='当前阶段' && !end)) {layer='阶段';end=now+30*86400000}
    const correction=/其实|更正|纠正|改成|不再|改用|换成|说错/.test(s) || /^(?:我说错了|纠正一下|更正)[，,。]/.test(text)
    const ended=/不再感兴趣|不再喜欢|不再学|不用再|不再需要|没有.{0,5}偏好/.test(s)
    const key=JSON.stringify([scope,facet,layer])
    // Two conflicting values for a single slot in one message need clarification.
    const contrast=!!(continuation && previous.past && previous.start===0 &&
      previous.facet===facet && match.index+match[0].length===text.replace(/[。！!]$/u,'').length)
    found.set(key,found.has(key)?null:{scope,facet,layer,end,statement:s,correction,ended,contrast,
      offset:match.index+match[0].indexOf(s)})
  }
  return [...found.values()].filter(Boolean).slice(0,5)
}
