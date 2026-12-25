const commands=new Map([
  ['帮我备课','launch'],['做备好的题','question'],['备课提示','hint'],
  ['再给一点备课提示','secondHint'],['查看备课解析','solution'],['取消备课','cancel']
])
export const prepCommand=input=>commands.get(input.trim().replace(/[。！!]$/u,''))
export function prepMessage(status) {
  return ({
    waiting:'复习题已备好，间隔还没到。可以问“我该复习什么”。',
    queued:'已排队，检查订阅额度后再备课。',running:'正在备课。',ready:'已备好，可以说“做备好的题”。',
    quota:'额度不足或无法确认，本次跳过备课。',busy:'已有其他备课任务，稍后再试。',
    invalid:'题目没有通过检查，已丢弃。',failed:'这次备课未成功。',empty:'还没有可用的预备题。'
  })[status]??'当前进度暂不适合备课。'
}
export async function prepShortcut(store,command,topic,active,launch) {
  if(!topic && command==='question') topic=store.conversation().resume({}).topic
  if(!topic) return {text:'请先指定学习主题。'}
  if(command==='launch') return {text:prepMessage(await launch(topic))}
  if(command==='cancel') return {text:store.prep.cancel(topic)?'已取消，不再接收本次结果。':'没有待取消的备课。'}
  if(command!=='question' && active?.topic!==topic) return {text:'请先说“做备好的题”。'}
  const item=store.prep.read(topic,command,command==='question'?undefined:active)
  if(item.status!=='ready') return {text:prepMessage(item.status)}
  const tip=command==='question'?'\n需要帮助可以说“备课提示”。':command==='hint'?'\n还可以说“再给一点备课提示”。':
    command==='secondHint'?'\n需要完整解答可以说“查看备课解析”。':''
  return {topic,active:{topic,version:item.version,question:active && command!=='question'?active.question:item.text},
    text:topic+' · '+item.node+'\n'+item.text+tip}
}
