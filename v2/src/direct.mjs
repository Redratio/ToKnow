// One bounded operation for a Study chat that started without MCP.
// Read JSON from stdin only. No raw SQL, path, export, deletion or consent interface.
import {root,workspace} from './learning.mjs'
import {openStore} from './store.mjs'
import {operation} from './modules/approval.mjs'
import {recordingIntent,likelySensitive} from './core/privacy.mjs'
import {ZodError} from 'zod'
import {withWorker} from './background.mjs'

const actions=new Map([
  ['find_material',(s,q)=>s.library.forAssistant().find(q)],
  ['read_material',(s,q)=>s.library.forAssistant().read(q)],
  ['capture_profile',(s,q)=>s.profile.capture(q)],
  ['read_profile',(s,q)=>s.profile.recall(q)],
  ['offer_next',(s,q)=>s.attention.offer(q)],
  ['suggest_action',(s,q)=>s.codexActions.suggest(q)],
  ['resume_action',(s,q)=>s.codexActions.start(q)],
  ['quiet_suggestions',(s,q)=>s.attention.silence(q)],
  ['find_daily',(s,q)=>s.daily.find(q)],
  ['add_daily',(s,q)=>s.daily.create(q)],
  ['edit_daily',(s,q)=>s.daily.edit(q)],
  ['resume_learning',(s,q)=>s.conversation().resume(q)],
  ['review_learning',(s,q)=>s.conversation().review(q)],
  ['guide_learning',(s,q)=>s.conversation().guide(q)],
  ['resolve_citations',(s,q)=>s.conversation().resolveReview(q)],
  ['revise_exercise',(s,q)=>s.conversation().reviseExercise(q)],
  ['save_learning',(s,q)=>{
    const change=operation(q)
    if([change.topic,change.attempt,change.nextExercise].some(v=>recordingIntent(v)!=='normal'||likelySensitive(v)))
      return {status:'skipped'}
    return s.conversation().save(change)
  }]
])
async function main() {
  const action=actions.get(process.argv[2])
  if(!action || process.argv.length!==3 || process.stdin.isTTY) return {status:'invalid_request'}
  process.stdin.setEncoding('utf8')
  let data=''
  for await(const chunk of process.stdin) {
    data+=chunk
    if(data.length>32768) return {status:'invalid_request'}
  }
  const q=JSON.parse(data.replace(/^\uFEFF/,''))
  const store=openStore(root,workspace)
  try {
    const result=action(store,q)
    return process.argv[2].endsWith('_daily')?await withWorker(store,result,root,workspace):result
  } finally {store.close()}
}
try {console.log(JSON.stringify(await main()))}
catch(error) {
  console.log(JSON.stringify({status:error instanceof ZodError || error instanceof SyntaxError?'invalid_request':'unavailable'}))
  process.exitCode=1
}
