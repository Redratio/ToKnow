function subjectHint(value){
  const exam=/^(?:我)?(?:最近)?(?:在考虑|考虑|想了解一下)([\p{L}\d ]{2,56}(?:考试|电工类))(?=[，,。！？?!]|$)/u.exec(value.trim())
  if(exam)return exam[1].trim()
  return /^(?:我)?(?:最近|以后)?(?:可能|打算|想|准备)?(?:要)?(?:准备|备考|学习|学)([\p{L}\d +#.-]{2,60})(?:[，,。！？?!]|$)/u.exec(value.trim())?.[1]?.trim()??''
}
function projectCommand(value,projectAction=false){
  const s=value.trim()
  if(/^(?:切回去|切回来|(?:回到|切回|返回|继续)(?:刚才的?|上一个)项目)[。！!]?$/.test(s))return {back:true,last:true,resume:true}
  const create=/^(?:请)?(?:帮我)?(?:就把这个|把这个|那就|就)?(?:正式)?(?:(?:新建|创建|建立|建)(?:一个|个)?项目|立项|建项)(?:[：:\s]*(?:「([^」]+)」|([^，。！？?!、\n]+?)))?[。！!]?$/u.exec(s)
  if(create&&!/(?:吗|么|呢|如何|怎么)[。！!]?$/.test(s))return {create:(create[1]??create[2]??'').trim()}
  const global=/^全局(?:助手)?(?:[，,：:\s]+(.+))?[。！!]?$/u.exec(s)
  if(global)return {global:global[1]??''}
  const source=/^(?:引用|借用|查看原文)[：:\s]*(?:「([^」]+)」|([^，,：:的\n]+?))(?:项目)?(?:[，,：:的]\s*(.+))?$/u.exec(s)
  if(source&&(projectAction||source[1]||s.includes('项目')||/[，,：:]/.test(s)))return {source:(source[1]||source[2]).trim(),keyword:source[3]?.trim()}
  const fuzzy=/^(?:帮我)?(?:找找|找一下|找|回到|接着做|继续)(?:上次|之前|那个|刚才)(.{2,90}?)(?:的)?(?:那个)?(?:项目|工作区)[。！!？?]?$/u.exec(s)
  if(fuzzy)return {name:fuzzy[1],resume:true}
  const recall=/^(?:上次|之前|刚才)(.{2,64}?)(?:的)?那个(?:项目)?[，, ]+(?:接着来|继续|接着做|继续做|打开看看)[。！!？?]?$/u.exec(s)
  if(recall)return {name:recall[1],resume:true}
  const idea=/^(?:帮我)?(?:记到|记在|存到)(?:项目[：:\s]*)?(?:「([^」]+)」|【([^】]+)】|([^，,：:\n]+?))\s*[，,：:]\s*([\s\S]*)$/.exec(s)
  if(idea)return {name:(idea[1]||idea[2]||idea[3]).trim(),note:idea[4].trim()}
  if(/^(?:继续|接着做|回到)(?:上次|刚才|之前)的?项目[。！!]?$/.test(s))return {last:true,resume:true}
  if(/^(?:项目概览|打开项目|查看项目)[。！!]?$/.test(s))return {}
  const match=/^(打开|继续|进入|回到|切到|接着做)(?:项目[：:\s]*(?:「([^」]+)」|【([^】]+)】|([^，。！？、\n]+))|「([^」]+)」(?:项目)?|([^，。！？、\n]+?)项目)[。！!]?$/.exec(s)
  if(match)return {name:match.slice(2).find(Boolean).trim(),resume:/继续|回到|接着做/.test(match[1])}
}
// Shared with the module-based Studio renderer.
globalThis.projectIntent={subjectHint,projectCommand}
