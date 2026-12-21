import {operation} from './modules/approval.mjs'

// Only explicit, verbatim requests belong here. Leave interpretation to the conversation.
export async function practiceShortcut(store,text,topic,confirm,active) {
  const input=text.trim()
  const save=/^保存草稿[：:]\s*([\s\S]+)$/u.exec(input)
  if(!save && !/^(?:只看题目|只看题面|接着上次那题|继续上次那题)[。！!]?$/u.test(input)) return
  if(save && !topic) return {text:'请先打开要接着做的题目。'}
  const api=store.conversation()
  const current=api.resume(topic?{topic}:{})
  if(!current.version) return {text:'没有可接续的题目。'}
  const refs=current.sources?.filter(s=>s.role==='nextExercise')??[]
  const changed=refs.some(s=>s.needsCheck || s.review?.decision==='superseded' || s.replacement)
  const lines=[current.topic,current.nextExercise]
  if(changed) lines.push('教材依据有变化，请先核对题目版本。')
  else if(save) {
    const attempt=save[1].trim()
    if(!attempt || attempt.length>2000) return {text:'草稿需在 1 到 2000 个字符之间，未保存。'}
    const q={topic:current.topic,expectedVersion:current.version,inProgress:true,attempt,
      assistance:current.inProgress?current.assistance:'unknown',basis:'observed',nextExercise:current.nextExercise}
    const epoch=store.access.epoch()
    if(!confirm || await confirm(q)!==true) return {text:'未保存草稿。'}
    if(!active() || epoch!==store.access.epoch()) return {text:'权限或会话已改变，未保存草稿。'}
    const result=api.save(operation(q))
    if(result.status!=='saved') return {text:'题目或权限可能已变化，未保存。请重新查看题目。'}
    return {topic:q.topic,text:'草稿已保存。下次说“接着上次那题”就能继续。'}
  } else if(current.inProgress && !input.startsWith('只看')) lines.push('上次写到这里（未批改）',current.attempt)
  return {topic:current.topic,text:lines.join('\n')}
}
