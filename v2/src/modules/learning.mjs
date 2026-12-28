import { change,query } from './contracts.mjs'
import {acceptable,guidance,selectedFocus} from './course.mjs'
import { containsSecret,likelySensitive,recordingIntent } from '../core/privacy.mjs'
import { hash } from './chapters.mjs'
import { digest } from './prep.mjs'
import { prepareRefs,storeRefs,studySources } from './citations.mjs'

export const learningText=({topic,attempt,nextExercise,exercise})=>[topic,attempt,nextExercise,exercise].filter(Boolean).join('\n')
export function publishLearning(catalog,item,version,at) {
  const {topic,sourceId,basis}=item
  catalog.publish({kind:'learning',origin:topic,alias:topic,version,source:sourceId,
    action:'learning.'+basis,at,text:learningText(item)})
}
export function learning({sql,transaction,view},catalog,canDerive,policy,onProgress,prepared) {
  function resume(input,external=false,agent) {
    const {topic} = query.parse(input)
    const row = topic
      ? sql('SELECT * FROM revisions WHERE topic=? ORDER BY version DESC LIMIT 1').get(topic)
      : sql('SELECT * FROM revisions ORDER BY seq DESC LIMIT 1').get()
    if (!row || !policy.guard.visible(catalog.find('learning',row.topic)?.id)) return {version:0}
    const {basis,attempt,assistance,nextExercise,exercise,inProgress,returnToDraft} = JSON.parse(row.payload)
    const pick=selectedFocus(sql,row.topic,historyAccess(row.topic,external?'external':'local',agent))
    const selection=pick?{selectedFocus:pick}:{}
    if(returnToDraft && accessible(row.topic,external?'external':'local',agent,returnToDraft)) {
      const draft=JSON.parse(sql('SELECT payload FROM revisions WHERE topic=? AND version=?').get(row.topic,returnToDraft).payload)
      if(draft.inProgress && draft.nextExercise===nextExercise)
        return {topic:row.topic,...selection,version:row.version,draftVersion:returnToDraft,inProgress:true,nextExercise,
          basis:draft.basis,attempt:draft.attempt,assistance:draft.assistance,updated:row.created_at,
          ...studySources(sql,policy,row.topic,row.version,external)}
    }
    return {topic:row.topic,...selection,version:row.version, basis, attempt, assistance, nextExercise, updated:row.created_at,
      ...(inProgress?{inProgress}:{}),...(exercise?{exercise}:{}),...studySources(sql,policy,row.topic,row.version,external)}
  }

  function accessible(topic,channel,agent,version) {
    const row=version!==undefined
      ?sql('SELECT seq,topic,source_id FROM revisions WHERE topic=? AND version=?').get(topic,version)
      :topic
      ?sql('SELECT seq,topic,source_id FROM revisions WHERE topic=? ORDER BY version DESC LIMIT 1').get(topic)
      :sql('SELECT seq,topic,source_id FROM revisions ORDER BY seq DESC LIMIT 1').get()
    if (version!==undefined && !row) return false
    if (!policy.canUse('learning',row?.topic??topic??'',channel,agent)) return false
    if(row) {
      const receipt=sql(`SELECT o.id,o.uid FROM learning_receipts b JOIN objects o ON o.kind='turn'
        AND o.origin=b.source_id WHERE b.revision=?`).get(row.seq)
      if(receipt && !policy.guard.permitted(receipt.id,agent,'learning')) return false
      if(receipt && !policy.receiptAllowed(receipt.uid,channel)) return false
    }
    if (!row?.source_id.startsWith('codex:')) return true
    // Pausing future recording does not revoke a completed earlier turn.
    return !!catalog.find('turn',row.source_id) && policy.canUse('turn',row.source_id,channel,agent)
  }
  // Only for indexed rows from the same read snapshot. Direct revisions have
  // no additional per-turn grants. Receipts and Codex turns always get the full check.
  function historyAccess(topic,channel,agent) {
    const permitted=policy.canUse('learning',topic,channel,agent)
    return (version,needsSource)=>permitted && (needsSource===0 || accessible(topic,channel,agent,version))
  }
  function write(input,channel,agent,recordedAt) {
    if (input?.policy === 'skip') return {status:'skipped'}
    const item = change.parse(input)
    if(!item.nextExercise && ((!item.assessment && item.continueWith===undefined) || item.inProgress || item.returnToDraft ||
        item.citations?.some(c=>c.role==='nextExercise'))) return {status:'verify_course'}
    if([item.topic,item.attempt,item.nextExercise].some(containsSecret)) return {status:'skipped'}
    if(item.exercise && (recordingIntent(item.exercise)!=='normal' || likelySensitive(item.exercise))) return {status:'skipped'}
    const {citations,...progress}=item
    // Idempotent retries include the citations, but never duplicate the quoted source in the snapshot.
    const payload = JSON.stringify(citations?{...progress,citationDigest:hash(JSON.stringify(citations))}:progress)
    return transaction(() => {
      if (policy.guard.paused() || !policy.canStore('learning',item.topic) || (channel && !accessible(item.topic,channel,agent)))
        return {status:'skipped'}
      if (item.sourceId.startsWith('codex:') && !canDerive(item.sourceId)) return {status:'skipped'}
      if (channel && item.sourceId.startsWith('codex:') && !policy.canUse('turn',item.sourceId,channel,agent))
        return {status:'skipped'}
      const prior = sql('SELECT version,payload FROM revisions WHERE request_id=?').get(item.requestId)
      if (prior) return prior.payload === payload
        ? {status:'duplicate',version:prior.version} : {status:'key_conflict'}
      const previous=resume({topic:item.topic},false,agent)
      const {version}=previous
      if (version !== item.expectedVersion) return {status:'conflict',version}
      if (!version && item.basis === 'correction') return {status:'missing_original'}
      if(previous.inProgress && item.continueWith!==undefined && (!item.assessment || item.exercise!==previous.nextExercise)) return {status:'verify_course'}
      if(!acceptable(sql,item,v=>accessible(item.topic,channel??'local',agent,v))) return {status:'verify_course'}
      const inherit=!version || !channel || accessible(item.topic,channel,agent,version)
      if(item.exercise && item.assessment && item.basis!=='correction') {
        const shown=sql('SELECT help FROM lesson_help WHERE topic=? AND digest=?').get(item.topic,digest(item.exercise))
        if(shown && [item.assistance,item.assessment.assistance,...(item.steps??[]).map(a=>a.assistance)]
          .some(h=>h && h!==shown.help && h!=='solution')) return {status:'verify_course'}
      }
      if(item.inProgress && inherit && version && item.nextExercise!==previous.nextExercise) {
        const lesson=prepared?.(item.topic)
        if(previous.inProgress || lesson?.status!=='ready' || lesson.version!==version ||
          lesson.text!==item.nextExercise || lesson.assistance!==item.assistance) return {status:'verify_course'}
      }
      if(item.inProgress && (!inherit || !version ||
          item.course || item.assessment || item.exercise || item.citations ||
          !['observed','self_report'].includes(item.basis))) return {status:'verify_course'}
      if(item.returnToDraft && (!inherit || !previous.inProgress || item.inProgress || !item.assessment ||
          !accessible(item.topic,channel??'local',agent,item.returnToDraft) ||
          !item.exercise || item.exercise===previous.nextExercise || item.nextExercise!==previous.nextExercise ||
          item.returnToDraft!==(previous.draftVersion??version) || item.citations?.some(c=>c.role==='nextExercise')))
        return {status:'verify_course'}
      if((item.inProgress || item.returnToDraft) && previous.sources?.some(r=>r.role==='nextExercise' &&
          (r.needsCheck || r.review?.decision==='superseded' || r.replacement))) return {status:'verify_material'}
      if(inherit && previous.inProgress && (item.inProgress || item.exercise===previous.nextExercise) &&
        item.basis!=='correction' && ['hint','solution'].includes(previous.assistance)) {
        const weaker=h=>h!==previous.assistance && h!=='solution'
        if(weaker(item.assistance) || [item.assessment,...item.steps??[]].some(a=>a?.assistance && weaker(a.assistance)))
          return {status:'verify_course'}
      }
      const refs=prepareRefs(sql,catalog,policy,inherit?item:{...item,expectedVersion:0},channel==='external')
      if(!refs) return {status:'verify_material'}
      sql('INSERT INTO revisions(topic,version,request_id,source_id,payload) VALUES(?,?,?,?,?)')
        .run(item.topic,version+1,item.requestId,item.sourceId,payload)
      if(recordedAt)sql('UPDATE revisions SET created_at=? WHERE request_id=?').run(recordedAt,item.requestId)
      publishLearning(catalog,item,version+1,recordedAt)
      storeRefs(sql,item.topic,version+1,refs)
      const adaptive=(item.course || item.assessment) && guidance(sql,{topic:item.topic},
        historyAccess(item.topic,channel??'local',agent))
      if(!item.inProgress && (item.continueWith===undefined || adaptive)) onProgress(item,adaptive)
      return {status:'saved',version:version+1}
    })
  }

  function forAssistant(channel,{topicUid,agent}={}) {
    if (!['local','external'].includes(channel)) throw Error('UNKNOWN_CHANNEL')
    // Scope is fixed by the host. Unknown IDs and non-learning objects must never
    // fall back to the most recent topic or grant a right to create a new one.
    const bound=topicUid!==undefined
    const subject=bound && topicUid!=='none'?catalog.byId(topicUid):undefined
    const selected=subject?.kind==='learning'?subject.origin:undefined
    return Object.freeze({
      resume:input=>view(()=>{
        const requested=query.parse(input).topic
        if(bound && (!selected || (requested && requested!==selected))) return {version:0}
        const topic=bound?selected:requested
        return accessible(topic,channel,agent)?resume({topic},channel==='external',agent):{version:0}
      }),
      save:input=>bound && (!selected || input?.topic!==selected)?{status:'skipped'}:write(input,channel,agent)
    })
  }
  return {accessible,historyAccess,public:{save:input=>write(input),resume,forAssistant},replay:(input,at)=>write(input,'local',undefined,at)}
}
