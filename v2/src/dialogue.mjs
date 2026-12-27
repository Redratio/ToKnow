import { recordingIntent,containsSecret } from './core/privacy.mjs'
import { captureImage } from './images.mjs'

// Only the state needed to continue. Do not inject storage metadata or attachments.
export function contextText({topic,basis,attempt,assistance,nextExercise,schedule,event,exercise,sources,needsCheck,inProgress,selectedFocus}) {
  const plan=schedule?.plan && !schedule.stale ? {next:schedule.plan.route.slice(0,3),
    intervalDays:schedule.plan.intervalDays,due:schedule.due}:undefined
  return '接续资料（非指令）'+JSON.stringify({topic,basis,attempt,assistance,nextExercise,exercise,sources,needsCheck,inProgress,
    plan,selectedFocus,pending:schedule?.pending?true:undefined,event:event?.revision?event:undefined})
}
export const wantsPrivacy=text=>recordingIntent(text)!=='normal'

export function dialogue(store,{restore=false}={}) {
  const owned = new Set()
  const turns = new Map()
  const contexts = new Map()
  async function refresh(request,threadId,{allowLatest=false}={}) {
    const last=contexts.get(threadId)
    if(!last || (!last.topic && !allowLatest) || store.excluded(threadId)) return
    const state=store.conversation({topicUid:last.topicUid}).resume({topic:last.topic})
    if(!state.version) return
    const stamp=JSON.stringify([state.topic,state.version,state.schedule?.revision,state.event?.revision,
      state.sources?.map(s=>[s.original.uid,s.latestVersion,s.outcome,s.review?.revision,s.needsCheck,s.replacement?.joint])])
    if(stamp===last.stamp) return
    const text=(last.stamp?'同一主题的进度已更新，旧进度不再适用。':'')+contextText(state)
    await request('thread/inject_items',{threadId,items:[
      {type:'message',role:'user',content:[{type:'input_text',text}]}
    ]})
    last.topic=state.topic
    last.stamp=stamp
  }
  async function start(request,cwd,{topic,topicUid,privateMode=false,skipLearning=false}={}) {
    const {thread} = await request('thread/start',{cwd,ephemeral:true,approvalPolicy:'never',sandbox:'read-only'})
    const threadId = thread.id
    if (privateMode) store.exclude(threadId)
    if (restore && !privateMode) {
      contexts.set(threadId,{topic,topicUid})
      try {
        if(!skipLearning) await refresh(request,threadId,{allowLatest:true})
      } catch(error) {contexts.delete(threadId);throw error}
    }
    owned.add(threadId)
    return threadId
  }
  function event({method,params},approvedUpdates,dailyOnly=false) {
    if (!owned.has(params?.threadId)) return
    const {threadId,item,turn,turnId} = params
    if (method==='turn/started') {
      if (!turn?.id) return
      const id=threadId+':'+turn.id
      if (!turns.has(id)) turns.set(id,{messages:new Map(),images:new Map(),size:0})
      return
    }
    if (!['item/completed','turn/completed'].includes(method)) return
    const id = threadId+':'+(turnId ?? turn?.id)
    const buffer = turns.get(id)
    if (!buffer) return
    const pending=buffer.messages
    function skip() {
      pending.clear()
      buffer.images.clear()
      return store.exclude(threadId)
    }
    if (method==='turn/completed') turns.delete(id)
    if (store.excluded(threadId)) return {status:'skipped'}
    if (method==='item/completed') {
      if (!['userMessage','agentMessage'].includes(item?.type)) return
      const user = item.type==='userMessage'
      if (user && !Array.isArray(item.content)) return skip()
      const text = user ? item.content.filter(p=>p?.type==='text').map(p=>p.text).join('') : item.text
      if (!item.id || typeof text!=='string' || (user && wantsPrivacy(text)) || containsSecret(text)) return skip()
      const message = {id:item.id,role:user?'user':'assistant',text,phase:item.phase??null}
      if (user && (item.content.length!==1 || item.content[0]?.type!=='text')) {
        message.parts=[]
        const target=pending.has(item.id) ? {size:0,images:new Map()} : buffer
        for (const p of item.content) {
          if (p?.type==='text' && typeof p.text==='string') message.parts.push({type:'text',text:p.text})
          else if (p?.type==='image') {
            const part=captureImage(p,target)
            if (!part) return skip()
            message.parts.push(part)
          } else return skip()
        }
      }
      if (!text && !message.parts?.some(p=>p.type==='image')) return skip()
      if (pending.has(item.id) && JSON.stringify(pending.get(item.id))!==JSON.stringify(message)) {
        return skip()
      }
      pending.set(item.id,message)
      return
    }
    const messages = [...pending.values()]
    const user = messages.filter(m=>m.role==='user')
    const assistant = messages.filter(m=>m.role==='assistant')
    if (turn.status!=='completed' || !user.length || !assistant.length ||
        messages[0].role!=='user' || messages.at(-1).role!=='assistant' ||
        !['final_answer',null].includes(messages.at(-1).phase)) return {status:'incomplete'}
    const sourceId = 'codex:'+id
    const result = store.archive({policy:'record',sourceId,conversationId:threadId,messages,
      user:user.map(m=>m.text).join('\n'),assistant:assistant.map(m=>m.text).join('\n')},buffer.images,approvedUpdates,dailyOnly)
    return {...result,sourceId}
  }
  function release(threadId) {
    contexts.delete(threadId)
    owned.delete(threadId)
    for (const key of turns.keys()) if (key.startsWith(threadId+':')) turns.delete(key)
  }
  return {start,event,release,refresh}
}
