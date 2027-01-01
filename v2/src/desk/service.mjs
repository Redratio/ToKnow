import {randomUUID} from 'node:crypto'
import {watch,closeSync,openSync} from 'node:fs'
import {codexAvailable} from '../rpc.mjs'
import {Worker} from 'node:worker_threads'
import {z} from 'zod'
import {openStore,services} from '../store.mjs'
import {join} from 'node:path'
import {databaseName,wrapDatabase} from '../db/database.mjs'
import {readDatabase} from '../maintenance/check.mjs'
import {workspace} from '../paths.mjs'
import {chat} from '../chat.mjs'
import {projectRunner} from './project-runner.mjs'
import {projectImages} from './project-images.mjs'
import {backgroundReads} from './background-reads.mjs'
import {bookTarget} from './book-target.mjs'
import {projectAsk,projectDecision,projectHistory,projectNote,withdrawNote,projectDraft} from '../modules/project-memory.mjs'
import {dailyTurn} from '../core/continuity.mjs'
import {materialQuery,materialRef} from '../modules/library.mjs'
import {recall,recallDaily,preview,wantsFresh,keys,noteRecall} from './recall.mjs'
import {idleIndex} from './idle.mjs'
import {projectIdle,combinedQueue} from './project-idle.mjs'
import {classifyImage} from './classify-image.mjs'
import {inferRecall,resolveRecall} from './semantic-recall.mjs'
import {semanticBudget} from '../semantic-budget.mjs'
import {expandProject,projectHints} from './project-hints.mjs'
import {nextInput} from '../modules/next-action.mjs'
import {investigate,openingSubject} from './research.mjs'
import {captureImage,imageInput} from '../images.mjs'
import {describeUpdate} from '../confirmation.mjs'
import {agendaLine} from '../agenda.mjs'
import {withWorker} from '../background.mjs'
import {inferPreference} from '../semantic.mjs'
import {operation} from '../modules/approval.mjs'
import {likelySensitive,recordingIntent} from '../core/privacy.mjs'

const day=z.string().date()
const uid=z.string().uuid()
const version=z.number().int().positive()
const line=z.string().trim().min(1)
const allowed=text=>recordingIntent(text)==='normal'&&!likelySensitive(text)
const digest=z.string().regex(/^[a-f0-9]{64}$/)
const clock=z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
const reminder=z.union([z.literal('due'),z.object({day,time:clock}).strict(),z.null()])
const schedule=z.object({day:day.nullable(),time:clock.optional(),reminder}).strict()
const profileKey=line.max(48)
const profileRef=z.object({scope:profileKey,facet:profileKey,layer:profileKey,version}).strict()
const profileQuestion=text=>/^(?:你)?(?:最近记了我什么|最近记住了我什么|记得我什么|查看个人档案|我的个人档案|核对个人档案)[？?。]?$/.test(text)?'recent':
  /^(?:你)?(?:刚才|这次|上次)?(?:参考了哪些档案|参考了什么档案|为什么觉得我喜欢这样|(?:是)?根据什么判断我的偏好|(?:是)?根据什么形成这些判断的)[？?。]?$/.test(text)?'used':null
const checkpoint=z.object({
  revision:z.number().int().nonnegative().safe(),text:z.string().max(16000),omitRecall:z.boolean().optional(),
  topic:line.max(120).refine(allowed).optional(),version:version.optional(),
  anchor:uid.optional(),picture:uid.optional(),reader:materialRef.optional(),folded:z.boolean().optional(),citation:materialRef.optional(),
  images:z.array(z.union([z.object({digest}),z.object({url:z.string()})])).max(4).default([])
})
const pinKey=z.object({project:uid,uid}).strict()
const schema={
  projectHints:z.object({text:line.max(120).refine(allowed)}).strict(),
  globalAgenda:z.object({day,next:z.boolean().default(false)}).strict(),
  nextAction:nextInput,
  startAction:z.object({ticket:digest,constraints:nextInput,project:uid.optional()}).strict(),
  advanceReading:materialRef.required().extend({project:uid,revision:version,linkRevision:version}),
  projectPriority:z.object({project:uid,revision:version,priority:z.boolean()}).strict(),
  projectSources:z.object({project:uid,source:uid,before:version.optional(),text:line.max(120).refine(allowed).optional()}).strict(),
  pinSource:z.object({project:uid,source:uid,revision:version,ref:materialRef.required()}).strict(),
  projectPins:projectHistory,readPin:pinKey,pinFigure:pinKey,removePin:pinKey,
  projectList:z.object({name:line.max(120).refine(allowed).optional(),before:version.optional()}).strict(),
  createProject:z.object({name:line.max(120).refine(allowed),confirmed:z.literal(true),exploration:uid.optional()}).strict(),
  projectHistory,projectScenes:projectHistory,projectDecision,projectAsk:projectAsk.extend({imageSet:uid.optional()}),projectNote,withdrawNote,projectDraft,projectNotes:projectHistory,
  stageProjectImages:z.object({project:uid,images:z.array(z.string()).max(4),previous:uid.optional()}).strict(),
  readProjectImages:z.object({project:uid,id:uid}).strict(),
  lastProject:z.object({}).strict(),
  projectTabs:z.object({ids:z.array(uid).max(6)}).strict(),
  ignorePractice:z.object({project:uid,uid}).strict(),
  projectShelf:z.object({project:uid,topic:line.max(120).refine(allowed).optional(),stepOnly:z.literal(true).optional()}).strict(),
  projectReader:z.object({project:uid,book:uid}).strict(),
  projectOutput:z.object({project:uid,title:line.max(42).refine(allowed)}).strict(),
  projectKit:z.object({project:uid,revision:version,grant:uid.optional(),enabled:z.boolean(),topic:line.max(60).refine(allowed).optional()}).strict(),
  projectPrepare:z.object({project:uid,revision:version,enabled:z.boolean(),year:z.string().regex(/^20\d\d$/).optional(),
    degree:z.enum(['本科','硕士','博士','专科','研究生']).optional()}).strict(),
  projectPassage:materialRef.extend({project:uid,linkRevision:version,expectedRevision:z.number().int().nonnegative()}),
  projectPreview:materialRef.extend({project:uid}),
  projectFigure:materialRef.extend({project:uid}),
  projectCourse:z.object({project:uid,revision:version,confirmed:z.literal(true)}).strict().or(
    z.object({project:uid,revision:version,confirmed:z.literal(true),proposal:uid}).strict()).or(
    z.object({project:uid,revision:version,confirmed:z.literal(true),source:uid,topic:line.max(120).refine(allowed),edition:version}).strict()),
  projectBook:z.object({project:uid,uid,topic:line.max(120).refine(allowed),version,expectedRevision:z.number().int().nonnegative(),
    excerpts:z.boolean(),confirmed:z.literal(true)}).strict(),
  removeProjectBook:z.object({project:uid,uid,topic:line.max(120).refine(allowed),expectedRevision:version}).strict(),
  detachExploration:z.object({project:uid,uid,version,expectedRevision:version}).strict(),
  profileReview:z.object({refs:z.array(profileRef).max(8).optional()}).strict(),
  profileHistory:profileRef,
  profileEdit:profileRef.extend({action:z.enum(['end','reject','replace']),text:line.max(360).optional()}),
  visualMode:z.object({enabled:z.boolean().optional()}),
  rejectVisual:z.object({digest}),
  similar:z.object({url:z.string(),topic:line.max(120).refine(allowed).optional()}),
  thumbnail:z.union([z.object({uid,digest}),z.object({ref:materialRef})]),
  recallMode:z.object({mode:z.enum(['auto','smart','off','ask']).optional()}),
  suggest:z.object({text:z.string().trim().max(16000),topic:line.max(120).optional(),version:version.optional(),
    submitted:checkpoint.pick({reader:true,folded:true}).optional()}),
  restore:z.object({}),checkpoint,recent:z.object({before:version.optional()}),
  home:z.object({day}),
  availability:z.object({}),
  agenda:z.object({day}),
  add:z.object({day:day.nullable(),title:line.max(180),time:clock.optional(),reminder:reminder.optional()}),
  note:z.object({text:line.max(1500)}).strict(),
  notes:z.object({text:line.max(180).optional(),before:version.optional()}).strict(),
  backlog:z.object({before:version.optional()}).strict(),
  agendaOffer:z.object({}).strict(),
  reschedule:schedule.extend({uid,version,title:line.max(180).optional()}),
  completed:z.object({before:version.optional()}).strict(),
  edit:z.object({uid,version,done:z.boolean().optional(),day:day.optional()})
    .refine(x=>('done' in x)!==('day' in x)||x.done===false),
  search:z.object({text:line.max(256).refine(allowed),before:version.optional()}),
  read:z.object({uid}),
  image:z.object({uid,digest:z.string().regex(/^[a-f0-9]{64}$/)}),
  materials:materialQuery,material:materialRef,original:materialRef,figure:materialRef,allowExcerpts:materialRef,
  importBook:z.object({topic:line.max(120).refine(allowed),version:version.optional(),share:z.boolean().default(false),project:uid.optional(),
    projectConsent:z.enum(['text','pages']).optional(),
    name:line.max(180).regex(/^[^\\/:\x00-\x1f]+\.(?:pdf|txt|md)$/i),bytes:z.instanceof(Buffer).refine(b=>b.length>0&&b.length<=128*1024*1024)}).strict(),
  draft:z.object({topic:line.max(120),version,question:line.max(2000),attempt:line.max(2000).refine(allowed)}),
  reconnect:z.object({requestId:uid}).strict(),
  ask:z.object({requestId:uid.optional(),text:z.string().trim().max(16000),topic:line.max(120).optional(),version:version.optional(),
    visibleTurns:z.array(uid).max(6).optional(),
    pick:z.string().regex(/^[a-f0-9]{20}$/).optional(),skipRecall:z.boolean().optional(),
    previewed:z.string().max(20).optional(),
    submitted:checkpoint.pick({revision:true,picture:true,reader:true,folded:true}).optional(),
    images:z.array(z.string()).max(4).default([]),material:materialRef.optional(),previous:uid.optional()}).refine(q=>q.text||q.images.length||q.material),
  answer:z.object({id:uid,yes:z.boolean()})
}
function dated(day,time){
  if(!time) return day
  const stamp=day+'T'+time+':00',d=new Date(stamp),offset=-d.getTimezoneOffset()
  // A spring-forward gap can move the minutes without changing the hour.
  if(!Number.isFinite(offset)||d.getHours()!==Number(time.slice(0,2))||
    d.getMinutes()!==Number(time.slice(3,5))||d.getDate()!==Number(day.slice(-2)))throw Error('Invalid clock time')
  return stamp+(offset>=0?'+':'-')+[Math.floor(Math.abs(offset)/60),Math.abs(offset)%60].map(x=>String(x).padStart(2,'0')).join(':')
}

// Round-tripping a calendar entry must not change a saved offset, seconds or delivery receipt.
function scheduleFor(q,old){
  function stamp(date,time,previous){
    if(!date)return null
    if(previous?.slice(0,10)===date&&(previous.slice(11,16)||undefined)===time)return previous
    return dated(date,time)
  }
  if(!q.day&&(q.time||q.reminder==='due'))return {status:'missing_deadline'}
  const due=stamp(q.day,q.time,old?.due)
  if(q.reminder==='due'&&!q.time)return {status:'missing_time'}
  const remindAt=q.reminder==='due'?due:q.reminder?stamp(q.reminder.day,q.reminder.time,old?.remindAt):null
  if(!due&&!remindAt)return {status:'missing_deadline'}
  if(remindAt&&remindAt!==old?.remindAt&&Date.parse(remindAt)<=Date.now())return {status:'past_reminder'}
  return {due,remindAt}
}

// One browser conversation. Resolve approvals in the same turn, never by repeating a write.
const inspectionReads=new Set(['home','agenda','restore','recent','read','search','image','thumbnail','materials','material','original','figure'])
// Only use fixed hints. An upstream error can include private paths, account
// details or parts of the user's original prompt.
function turnFailure(e){
  if(e?.message==='CODEX_NOT_FOUND')return '未找到 Codex。请安装 Codex 并登录 ChatGPT，再回这里手动发送。教材、随手记和日程仍可用。'
  switch(e?.code){
    case 'PROJECT_SCOPE_UNAVAILABLE':return '未能确认只有本项目的四个资料工具可用，项目内容未发送。请检查 Codex 工具配置。'
    case 'CODEX_ACCOUNT_AUTHENTICATION':
    case 'CODEX_LOGIN_REQUIRED':return '请在本机 Codex 中登录 ChatGPT，再回来发送。教材、历史和日程仍可用。'
    case 'CODEX_ACCOUNT_LIMITED':return 'Codex 的账户请求暂时受限，请稍后再发。仍可查教材、看历史或改日程。'
    case 'CODEX_ACCOUNT_TRANSIENT':
    case 'CODEX_ACCOUNT_ROUTING':
    case 'CODEX_ACCOUNT_UNKNOWN':return '暂时无法连接 Codex 账户。请检查网络后再发，仍可使用本机资料。'
    case 'CONTENT_MODEL_UNAVAILABLE':return '当前账号没有可用的 GPT-6.1 Sol 或更高档内容模型。请核对 Codex 账号和可用型号。'
    default:return '对话未完成。教材、历史和日程仍可用。若已确认保存，请先核对进度再重试。'
  }
}
export function desk(dataDir,{demo=false,review=false,transport,onStage,backupNotice,classifier=demo||transport?null:inferRecall,researcher=demo||transport?null:investigate,budget=semanticBudget(),expand=demo||transport?null:expandProject}={}){
  const store=review?services(wrapDatabase(readDatabase(join(dataDir,databaseName)))):openStore(dataDir,workspace)
  const api=store.conversation()
  const reads=backgroundReads(join(dataDir,workspace,databaseName),store.readStamp)
  const runner=projectRunner(store,dataDir,transport,reads)
  const trays=projectImages(store)
  let session,pending,deliver,importer,flight,busy=false,closed=false
  const life=q=>session?session.isDaily(q):!q.material&&!q.previous&&dailyTurn(q.text)
  function related(q,daily){
    const plan=(daily?recallDaily:recall)(store,original,q)
    if(plan?.choices?.length)return plan
    return noteRecall(store,q)??plan
  }
  let lastProfile=[]
  const refOf=({scope,facet,layer,version})=>({scope,facet,layer,version})
  function history({scope,facet}){
    return store.profile.recall({scope,facet,history:true,limit:8}).items??[]
  }
  function reviewProfile(refs){
    if(!refs)return store.profile.recall({scope:'近期变化',limit:8}).items??[]
    return refs.flatMap(ref=>history(ref).filter(r=>r.layer===ref.layer&&r.version===ref.version))
  }
  const idle=review?{touch(){},close:async()=>{}}:idleIndex(store.visual,()=>busy||runner.active(),12000,undefined,demo||transport?undefined:{infer:classifyImage,budget})
  const planning=review||demo||transport?null:projectIdle(combinedQueue(store.projectReady,store.projectKit),()=>busy||runner.active()||!!importer||!!pending)
  function confirm(message){
    if(closed || pending || !deliver) return false
    return new Promise(resolve=>{
      const id=randomUUID()
      const timer=setTimeout(()=>{if(pending?.id===id) pending.accept(false)},120000)
      pending={id,message,accept(value){clearTimeout(timer);pending=undefined;resolve(value)}}
      deliver({approval:{id,message}})
      deliver=undefined
    })
  }
  function turn(run,requestId){
    busy=true
    const reply=new Promise(ok=>{
      deliver=ok
      Promise.resolve().then(run).then(result=>{
        if(!result.local||result.privateMode)lastProfile=result.profileRefs??[]
        const changes=result.profile?.status==='saved'?result.profile.changes.map(refOf):undefined
        return {text:result.text,local:result.local,archive:result.archive,uid:result.archivedUid,investigation:result.investigation,
        profileRefs:result.profileRefs,profileChanges:changes,offered:result.offered,
        keepLesson:result.keepLesson,checkpointRevision:result.checkpointRevision,used:result.used,sources:(result.reads??[]).flatMap(value=>{
          const ref=materialRef.safeParse(value)
          if(!ref.success)return []
          const r=store.library.forAssistant().read(ref.data)
          return r.quote?[{...ref.data,title:r.title,heading:r.heading,page:r.page}]:[]
        }),privateMode:result.privateMode,once:result.once}}).catch(e=>({error:demo?'演示环境只开放本地操作。':turnFailure(e)}))
        .then(result=>{busy=false;flight=undefined;if(!closed)idle.touch();deliver?.(result);deliver=undefined})
    })
    if(requestId)flight={requestId,reply,epoch:store.access.epoch()}
    return reply
  }
  function original(id){
    let access
    try{access=store.access.inspect({uid:id})}catch{return}
    if(!access.visible || access.level!=='ordinary') return
    const r=store.transcripts.read(id)
    if(r && allowed(r.user) && allowed(r.assistant)) return {user:r.user,assistant:r.assistant,recordedAt:r.recordedAt,
      uid:id,reusable:store.deskState.reusable(id),
      images:(r.messages??[]).flatMap(m=>m.role==='user'?(m.parts??[]).filter(p=>p.type==='image').map(p=>p.digest):[])}
  }
  function summary(uid){
    const r=original(uid)
    if(!r)return
    return {uid:r.uid,user:r.user.slice(0,400),images:r.images,reusable:r.reusable,recordedAt:r.recordedAt}
  }
  function agenda(date){
    const tasks=(store.localDaily.agenda(date).items??[]).map(t=>agendaLine(t,date))
      .sort((a,b)=>a.key.localeCompare(b.key))
      .map(({item:t,key,text})=>({uid:t.uid,version:t.version,title:t.title,due:t.due,remindAt:t.remindAt,
        time:key==='25'?'全天':key,description:text.slice(t.title.length+3)}))
    return {tasks,demo,...(review?{review:true}:{}),paused:store.access.paused()}
  }
  async function handle(action,input,io){
    if(closed || !Object.hasOwn(schema,action)) throw Error('invalid')
    if(review&&!inspectionReads.has(action))return {status:'readonly',error:'恢复核对仅可查看。'}
    const q=schema[action].parse(input)
    if(action==='availability')return {missing:!demo&&!transport&&!await codexAvailable()}
    planning?.touch()
    idle.touch()
    if(action==='answer'){
      if(!pending || pending.id!==q.id) return {error:'确认已过期，请核对当前进度。'}
      const reply=new Promise(ok=>{deliver=ok;pending.accept(q.yes)})
      if(flight)flight.reply=reply
      return reply
    }
    const paused=store.access.paused()
    if(paused)trays.clear()
    if(paused && action!=='ask') return {paused,demo,...(review?{review:true}:{})}
    if(action==='projectList')return store.projectMemory.overview(q)
    if(action==='createProject')return store.projects.start(q.name,q.exploration)
    const bridge=store.projectBridge
    if(action==='nextAction'||action==='startAction'||action==='projectShelf')return reads.run(action,q)
    if(action==='advanceReading')return store.projects.advance(q)
    if(action==='projectPriority')return store.projectMemory.prioritize(q)
    if(action==='projectHints')return projectHints(store,q.text,busy||runner.active()?null:expand,budget,()=>closed)
    if(action==='globalAgenda'){
      let tasks
      if(q.next){
        const first=store.localDaily.firstDue(q.day)
        tasks=first?[{...first,description:'截止 '+first.due.replace('T',' ')}]:[]
      }else tasks=agenda(q.day).tasks
      return {day:q.day,tasks:tasks.map(t=>({title:t.title,description:t.description,
        projects:bridge.labels(t.uid).map(({uid,name,workspace})=>({uid,name,workspace}))}))}
    }
    if(action==='projectSources')return bridge.search(q)
    if(action==='pinSource')return bridge.pin(q)
    if(action==='projectPins')return bridge.list(q)
    if(action==='readPin')return bridge.read(q)
    if(action==='removePin')return bridge.remove(q)
    if(action==='pinFigure'){
      const r=bridge.read(q,'figure')
      return r.bytes?{url:imageInput(Buffer.from(r.bytes)).url}:{status:'skipped'}
    }
    if(action==='lastProject')return store.projectMemory.lastProject()
    if(action==='projectTabs')return store.projectMemory.tabs(q.ids)
    if(action==='projectReader')return store.projects.materials({...q,limit:1})
    if(action==='ignorePractice')return store.projectMemory.ignorePractice(q)
    if(action==='projectOutput')return {items:store.projectMemory.results(q.project,q.title)}
    if(action==='projectKit'){
      const result=store.projectKit.enable(q)
      planning?.touch()
      return result
    }
    if(action==='projectPrepare'){
      const result=store.projectReady.enable(q)
      planning?.touch()
      return result
    }
    if(action==='projectFigure'){
      return reads.run('projectFigure',q)
    }
    if(action==='projectPassage'||action==='projectPreview'){
      const {project,linkRevision,expectedRevision,...ref}=q
      const hit=store.projects.local(project).read(ref)
      if(!hit.quote)return {status:'skipped'}
      const passage={section:hit.section,offset:hit.offset,heading:hit.heading,quote:hit.quote,nextOffset:hit.nextOffset,nextSection:hit.nextSection,
        page:hit.page,hasImage:!!(hit.page&&(hit.sharePages||hit.fileHash)),canQuote:!!store.projects.forAssistant(project).read(ref).quote}
      if(action==='projectPreview')return passage
      const result=store.projects.checkpoint(q)
      if(result.revision)return {...result,...passage}
      return result
    }
    if(action==='projectCourse'){
      const result=store.projectStudy.select(q)
      planning?.touch()
      return result
    }
    if(action==='projectBook'||action==='removeProjectBook'){
      const {confirmed,...link}=q
      const previous=store.access.epoch()
      const result=action==='projectBook'?store.projects.attach(link):store.projects.detach(link)
      planning?.touch()
      return {...result,previous,epoch:store.access.epoch()}
    }
    if(action==='detachExploration'){
      const ref=store.projectMemory.history({project:q.project}).exploration
      if(!ref||ref.uid!==q.uid||ref.revision!==q.expectedRevision)return {status:'conflict'}
      return store.projects.link({...q,enabled:false})
    }
    if(action==='projectNotes')return store.projectMemory.notes(q)
    if(action==='projectNote')return store.projectMemory.note(q)
    if(action==='withdrawNote')return store.projectMemory.withdraw(q)
    if(action==='projectHistory')return store.projectMemory.history(q)
    if(action==='projectScenes')return store.projectMemory.scenes(q)
    if(action==='projectDraft'){
      if(importer?.saving)await importer.saving
      return closed?{status:'closed'}:store.projectMemory.saveDraft(q)
    }
    if(action==='projectDecision'){
      const result=store.projectMemory.decide(q)
      planning?.touch()
      return result
    }
    if(action==='stageProjectImages')return trays.stage(q)
    if(action==='readProjectImages')return {images:trays.get(q.project,q.id)}
    if(action==='projectAsk'){
      if(recordingIntent(q.text)==='pause'){
        store.access.pause(true)
        return {paused:true}
      }
      if(demo)return {error:'演示仅开放本地操作。'}
      if(busy)return {status:'busy'}
      const {imageSet,...query}=q
      const images=imageSet?trays.get(q.project,imageSet,true):[]
      if(!images)return {error:'暂存图片或权限已变化，未发送。请重新添加。'}
      try{
        const result=await runner.run({...query,fresh:q.fresh||wantsFresh(q.text)},io,images.map(({type,url})=>({type,url})))
        if(imageSet&&result.text)trays.sent(imageSet)
        return result
      }catch(e){return {error:turnFailure(e)}}
      finally{planning?.touch()}
    }
    if(action==='reconnect'){
      if(!flight||flight.requestId!==q.requestId||flight.epoch!==store.access.epoch())return {status:'inactive'}
      const current=flight
      if(!pending)await current.reply
      if(closed||current.epoch!==store.access.epoch()||store.access.paused())return {status:'inactive'}
      if(current===flight&&pending)return {approval:{id:pending.id,message:pending.message}}
      return {status:'inactive'}
    }
    if(action==='profileReview')return {items:reviewProfile(q.refs)}
    if(action==='profileHistory')return {items:history(q)}
    if(action==='profileEdit'){
      if(busy)return {status:'busy'}
      const result=store.profile.revise(q)
      if(result.status!=='saved')return result
      session?.invalidateProfile()
      const scope=result.changes.at(-1).scope
      const active=store.profile.recall({scope,facet:q.facet}).items?.[0]
      return {status:'saved',active}
    }
    if(action==='visualMode'){
      if(demo||transport)return {enabled:false,offline:true}
      const result=store.visual.concepts.configure(q.enabled)
      idle.touch()
      return result
    }
    if(action==='rejectVisual')return store.visual.concepts.reject(q.digest)
    if(action==='recallMode')return q.mode?store.deskState.setMode(q.mode):{mode:store.deskState.mode()}
    if(action==='suggest'){
      if(profileQuestion(q.text))return {}
      const subject=openingSubject(q.text)
      if(subject&&!store.objects.locate('learning',subject))
        return !demo&&researcher&&!life(q)&&api.guide({topic:subject}).status!=='skipped'?{publicTopic:subject}:{}
      if(life(q))return preview(related(q,true))
      if(q.topic&&api.resume({topic:q.topic}).version!==q.version)return {}
      return preview(related(q,false))
    }
    if(action==='checkpoint'){
      if(q.topic){
        const obj=store.objects.locate('learning',q.topic)
        if(!obj || !store.forAssistant('local').resume({topic:q.topic}).version)return {status:'skipped'}
        q.learningUid=obj.uid
      }
      return store.deskState.save(q)
    }
    if(action==='restore'){
      const {revision,draft}=store.deskState.load()
      if(!draft)return {revision}
      if(draft.topic && (store.objects.locate('learning',draft.topic)?.uid!==draft.learningUid ||
        !store.forAssistant('local').resume({topic:draft.topic}).version))return {revision,restricted:true}
      const last=draft.anchor&&summary(draft.anchor)
      const picture=draft.picture && draft.picture!==last?.uid?summary(draft.picture):undefined
      // A damaged locator must not prevent recovery of the rest of the draft.
      const position=draft.reader&&materialRef.safeParse(draft.reader).data
      const reader=position&&store.library.read(position).quote?position:undefined
      const ref=draft.citation&&materialRef.safeParse(draft.citation).data
      const r=ref&&store.library.forAssistant().read(ref)
      const citation=r?.quote?{...ref,title:r.title,heading:r.heading,page:r.page}:undefined
      return {revision,last,picture,draft:{text:draft.text,images:draft.images,reader,folded:draft.folded,citation,omitRecall:draft.omitRecall,
        topic:draft.topic,version:draft.version},unavailable:!!((draft.citation!=null&&!citation)||(draft.reader!=null&&!reader))}
    }
    if(action==='recent'){
      const items=[],rows=store.deskState.recent(q.before)
      let before
      for(const {uid,head} of rows){
        if(items.length===10 || head===rows[40]?.head)break
        before=head
        const r=summary(uid)
        if(r)items.push({uid,snippet:(r.user||'图片').slice(0,120),count:r.images.length,recordedAt:r.recordedAt})
      }
      return {items,before:before===rows.at(-1)?.head?undefined:before}
    }
    if(action==='thumbnail'){
      const epoch=store.access.epoch()
      const bytes=q.ref?store.library.figure(q.ref).bytes:original(q.uid)?.images.includes(q.digest)&&store.transcripts.image(q.uid,q.digest)?.bytes
      if(!bytes)return {}
      const url=await (await import('./pixels.mjs')).thumbnail(bytes).catch(()=>null)
      return closed||store.access.paused()||epoch!==store.access.epoch()?{}:{url}
    }
    if(action==='similar'){
      const buffer={size:0,images:new Map()}
      if(!captureImage(q,buffer))return {items:[]}
      const [digest,{bytes}]=buffer.images.entries().next().value
      const features=await (await import('./pixels.mjs')).describePixels(bytes).catch(()=>null)
      if(closed||store.access.paused())return {items:[]}
      const items=[]
      for(const {uid,ref,reason,digest:key,prediction} of store.visual.lookup({digest,signature:features?.signature,topic:q.topic})){
        if(ref){
          const r=store.library.read(ref)
          if(r.current)items.push({ref,label:r.title+' · 第 '+r.page+' 页',reason,prediction})
        }else{
          if(store.deskState.linked(uid,q.topic).other)continue
          const r=original(uid)
          if(r?.images.includes(key))items.push({uid,digest:key,label:r.user.slice(0,75)||'题图',reason,when:r.recordedAt,prediction})
        }
        if(items.length===6)break
      }
      return {items,pending:store.visual.pending()}
    }
    if(action==='allowExcerpts'){
      if(busy||demo||api.resume({}).version||store.objects.locate('learning',q.topic)||
        openingSubject('我想学习'+q.topic)!==q.topic)return {status:'skipped'}
      return store.library.allowExcerpts(q)
    }
    if(action==='importBook'){
      if(importer||busy)return {status:'busy'}
      if(!q.version&&q.share&&openingSubject('我想学习'+q.topic)!==q.topic)return {status:'private_topic'}
      const epoch=store.access.epoch()
      const valid=()=>!closed&&bookTarget(store,q,epoch)
      if(!valid())return {status:'stale'}
      try{
        return await new Promise((resolve,reject)=>{
          importer=new Worker(new URL('./book-worker.mjs',import.meta.url),{workerData:{root:dataDir,request:q,epoch},execArgv:[]})
          const worker=importer
          const timer=setTimeout(()=>{worker.terminate();resolve({status:'invalid_file'})},120000)
          worker.once('message',value=>{
            clearTimeout(timer)
            if(!value.ready)return resolve(value)
            worker.saving=new Promise(done=>worker.once('exit',done))
            worker.once('message',resolve)
            try{worker.postMessage(valid())}catch{worker.postMessage(false)}
          })
          importer.once('error',error=>{clearTimeout(timer);reject(error)})
          importer.once('exit',()=>clearTimeout(timer))
          importer.once('exit',()=>resolve({status:'invalid_file'}))
        })
      }catch{return {status:'invalid_file'}}
      finally{importer=undefined}
    }
    if(action==='materials'){
      const page=store.library.find(q)
      if(!q.text||q.after||q.before||q.page||!page.items)return page
      const extra=[]
      for(const {ref,reason} of store.visual.lookup({text:q.text,keys:keys(q.text),topic:q.topic})){
        if(!ref||q.uid&&ref.uid!==q.uid)continue
        const r=store.library.read(ref)
        if(r.current&&!page.items.some(x=>x.uid===r.uid&&x.page===r.page))extra.push({...r,quote:reason,visual:true})
        if(extra.length===4)break
      }
      return {...page,items:[...extra,...page.items]}
    }
    if(action==='original')return store.library.original(q)
    if(action==='material'){
      const r=store.library.read(q)
      return {...r,canQuote:!!r.quote && !!store.library.forAssistant().read(q).quote}
    }
    if(action==='figure'){
      const r=store.library.figure(q)
      return r.bytes?{url:imageInput(Buffer.from(r.bytes)).url}:{status:'skipped'}
    }
    if(action==='image'){
      const r=original(q.uid)?.images.includes(q.digest) && store.transcripts.image(q.uid,q.digest)
      return r?{url:imageInput(r.bytes).url}:{status:'skipped'}
    }
    if(action==='agenda')return agenda(q.day)
    if(action==='note'){
      if(!allowed(q.text))return {status:'skipped'}
      const title=Array.from(q.text.split(/\r?\n/,1)[0]).slice(0,90).join('').trim()
      return store.localDaily.create({category:'note',title,detail:title===q.text?'':q.text})
    }
    if(action==='notes'){
      if(q.text&&!allowed(q.text))return {status:'skipped'}
      return store.localDaily.find({category:'note',limit:8,...q})
    }
    if(action==='agendaOffer')return busy?{}:store.attention.agendaOffer()
    if(action==='backlog'){
      const now=new Date()
      const today=new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10)
      const {items,before}=store.localDaily.backlog(today,q.before)
      return {items:items.map(({uid,version,title,due,remindAt})=>({uid,version,title,due,remindAt})),before}
    }
    if(action==='completed'){
      const {items,before}=store.localDaily.find({category:'task',state:'done',before:q.before,limit:12})
      return {items:items.map(({uid,version,title,due})=>({uid,version,title,due})),before}
    }
    if(action==='home'){
      const s=api.resume({})
      const plan=s.version?api.guide({topic:s.topic}):undefined
      const active=session?.preparedQuestion(s.topic)
      const study=s.version && plan?.status!=='skipped'?{topic:s.topic,version:s.version,
        references:plan?.sources,
        sources:active?[]:(store.forAssistant('local').resume({topic:s.topic}).sources??[])
          .filter(x=>x.role==='nextExercise').map(x=>({...x.original,topic:s.topic})),
        assessed:!!api.review({topic:s.topic,limit:10}).entries?.some(r=>r.assessment),
        node:active?.node??plan.next,question:active?.text??s.nextExercise,draft:s.inProgress?s.attempt:undefined,needsCheck:s.needsCheck,
        prepared:!active && !s.inProgress && store.prep.read(s.topic).status==='ready'}:undefined
      const warning=!demo&&!review&&backupNotice?.(dataDir)
      return {study,...agenda(q.day),...(!review&&store.projectMemory.exists()?{hasProjects:true}:{}),...(warning?{backupNotice:warning}:{})}
    }
    if(action==='search'){
      const page=store.search({kind:'turn',text:q.text,before:q.before,limit:10})
      const matches=new Map()
      if(!q.before)for(const {uid,digest,reason} of store.visual.lookup({text:q.text,keys:keys(q.text)})){
        const r=original(uid)
        if(r?.images.includes(digest))matches.set(uid,{uid,digest,recordedAt:r.recordedAt,snippet:reason+' · '+r.user.slice(0,60),count:r.images.length})
        if(matches.size===5)break
      }
      return {before:page.before,items:[...matches.values(),...page.items.flatMap(({uid})=>{
        if(matches.has(uid))return []
        const r=original(uid)
        if(!r) return []
        const body=r.user+'\n'+r.assistant
        const pos=Math.max(0,body.toLowerCase().indexOf(q.text.toLowerCase())-35)
        return [{uid,recordedAt:r.recordedAt,snippet:body.slice(pos,pos+120)}]
      })]}
    }
    if(action==='read') return original(q.uid)??{error:'原文当前不可用。'}
    if(action==='ask' && q.text==='/pause' && !busy && paused) return {local:true,privateMode:true}
    if(action==='add'||action==='reschedule'){
      if(q.title&&!allowed(q.title))return {status:'skipped'}
      const old=action==='reschedule'?store.localDaily.lookup(q.uid):undefined
      if(action==='reschedule'&&(old?.version!==q.version||old.category!=='task'||old.done))return {status:'conflict'}
      let times
      try{times=!q.day&&!q.time&&!q.reminder&&!old?.remindAt?{due:null,remindAt:null}:scheduleFor(q,old)}catch{return {status:'invalid_time'}}
      if(times.status)return times
      const result=old?store.localDaily.edit({uid:q.uid,expectedVersion:q.version,...times,...(q.title?{title:q.title}:{})})
        :store.localDaily.create({category:'task',title:q.title,...times})
      planning?.touch()
      if(!old?.remindAt&&!times.remindAt)return result
      if(demo)return {...result,background:'demo'}
      return withWorker(store,result,dataDir,workspace)
    }
    if(action==='edit'){
      const item=store.localDaily.lookup(q.uid)
      if(item?.version!==q.version || item.category!=='task') return {status:'conflict'}
      const patch=q.day?{due:q.day+(item.due?.slice(10)??'')}:{done:q.done}
      if(q.day&&q.done===false){
        if(!item.done||item.due)return {status:'conflict'}
        patch.done=false
      }
      if(q.day && item.remindAt && item.due!==item.remindAt) return {status:'clarify_reminder'}
      if(q.day && item.remindAt && Date.parse(patch.due)<=Date.now()) return {status:'invalid_request'}
      const result=store.localDaily.edit({uid:q.uid,expectedVersion:q.version,...patch})
      planning?.touch()
      return item.remindAt && !demo?withWorker(store,result,dataDir,workspace):result
    }
    if(busy) return {error:'请先处理当前对话。'}
    if(action==='draft'){
      const s=api.resume({topic:q.topic})
      const active=session?.preparedQuestion(q.topic)
      if((active?.text??s.nextExercise)!==q.question || s.version!==q.version || s.needsCheck) return {status:'conflict'}
      const result=api.save(operation({topic:s.topic,expectedVersion:s.version,attempt:q.attempt,
        basis:'observed',inProgress:true,nextExercise:q.question,assistance:active?.assistance??(s.inProgress?s.assistance:'unknown')}))
      if(result.status==='saved')session?.releaseQuestion()
      return result
    }
    if(action==='ask'){
      if(!paused&&!demo&&!q.skipRecall&&!q.pick&&!q.topic&&!q.previous&&!q.material&&!q.images.length&&!wantsFresh(q.text)){
        const r=store.projectMemory.report({text:q.text})
        if(r)return r.text?{local:true,privateMode:false,keepLesson:true,text:r.text,archive:r.archive}:{error:r.error??'进度未更新，请核对项目。'}
      }
      const check=profileQuestion(q.text)
      if(check){
        if(paused)return {error:'停记期间不读取档案。'}
        if(q.previous||q.material||q.images.length)return {error:'核查档案不需要附件，请先移除引用或图片。'}
        const refs=check==='used'?lastProfile:undefined
        return {local:true,privateMode:false,profileCheck:check,refs,text:check==='used'?
          (refs.length?'可核对提供给这段对话的自述，无法确认每条如何影响了回答。':'没有可核对的档案引用。回答还可能来自当前对话。'):
          '仅在本机核对最近的档案变化。'}
      }
      const buffer={size:0,images:new Map()}
      const images=q.images.map(url=>({type:'image',url}))
      if(q.previous && (paused||!original(q.previous)?.reusable))return {error:'这轮对话已不可引用，请移除后重试。'}
      if(images.some(part=>!captureImage(part,buffer)))return {error:'请检查图片格式与大小。'}
      const subject=!paused&&!demo&&!q.previous&&!images.length&&!q.pick&&!q.skipRecall&&!life(q)&&
        (!q.material||!q.topic)?openingSubject(q.text):undefined
      const start=subject&&!store.objects.locate('learning',subject)&&api.guide({topic:subject}).status!=='skipped'?subject:undefined
      if(q.material && (paused || (q.topic??start)!==q.material.topic || !store.library.forAssistant().read(q.material).quote))
        return {error:'该段当前仅可本机阅读，请移除引用。'}
      const daily=!paused&&life(q)
      const s=q.topic && !paused&&!daily&&!start?api.resume({topic:q.topic}):undefined
      if(s && (!s.version || s.version!==q.version)) return {error:'学习进度已变化，请刷新后核对。'}
      let plan=!start&&!paused&&!q.skipRecall?related(q,daily):undefined
      // A visible exchange still in the same live model thread needs no retrieval,
      // consent to attach history or extra model call. Never inject anything here.
      const here=!daily&&!q.pick&&!q.previous&&!q.material&&!q.images.length&&
        plan?.choices?.length===1&&plan.choices[0]
      const continuing=here?.previous&&!here.material&&!here.note&&!here.prediction&&
        q.visibleTurns?.includes(here.previous)&&session?.inContext(here.previous)&&
        (!here.image||original(here.previous)?.images.length===1)
      if(continuing){onStage?.('already_in_thread');plan=undefined}
      if(plan?.pending)plan=undefined
      if(!continuing && !start && !daily && !paused && !q.skipRecall && classifier && store.deskState.mode()==='smart' && !plan?.auto&&!plan?.visual&&!plan?.notes){
        if(q.pick){
          if(!plan?.choices.some(c=>c.id===q.pick))plan=recall(store,original,q,true)
        }else{
          busy=true
          try{
            plan=await resolveRecall({store,original,q,local:plan,infer:classifier,budget,closed:()=>closed})
          }catch{return {error:'学习进度或权限变化，请重新核对。本轮未发送给对话模型。'}}
          finally{busy=false}
        }
      }
      if(plan?.auto&&!q.pick&&q.previewed!==undefined&&q.previewed!==plan.choices[0].id&&!(plan.semantic&&!q.previewed))
        return {recall:preview({...plan,auto:false})}
      const choice=q.pick?plan?.choices.find(c=>c.id===q.pick):plan?.auto?plan.choices[0]:undefined
      if(q.pick&&!choice)return {error:'接续依据已变化，请重新核对。'}
      if(plan&&!choice)return {recall:preview(plan)}
      if(demo&&choice)return {error:'演示仅本机匹配，未发送。已找到 '+choice.label}
      const ref=choice?.material??q.material
      const automatic=!!choice&&!q.pick
      const aside=daily||!!choice?.note&&!/学习|练习|教材|复习|题目|习题|解题|课程|备考/.test(q.text)&&
        !(q.topic&&q.text.includes(q.topic))
      const epoch=store.access.epoch()
      return turn(async()=>{
        let opening
        if(start){
          const ticket=researcher&&budget.begin(true)
          let sources=[]
          if(ticket?.finish){
            try{sources=await researcher(start);ticket.finish(true)}
            catch{ticket.finish(false)}
          }
          if(closed||epoch!==store.access.epoch()||store.objects.locate('learning',start)||
            (ref&&!store.library.forAssistant().read(ref).quote))throw Error('stale')
          const draft={scope:start,nodes:[{name:'起点'}],sources}
          const report=api.guide({topic:start,draft})
          if(report.status==='skipped')throw Error('restricted')
          opening={topic:start,sources:report.sources??[]}
        }
        session??=await chat({dataDir,onStage,archive:!demo,infer:demo||transport?undefined:inferPreference,budget,
          ...(demo?{transport:async()=>{throw Error('offline')},prepare:async()=>'skip'}:{transport}),
          confirm:update=>confirm(describeUpdate(update)),
          confirmSensitive:()=>confirm('可能含敏感内容。仅本轮发送至当前模型且不记入 ToKnow？')})
        const result=await session.ask(q.text||(images.length?'请帮我看看这张图。':'请讲解所选段落。'),
          {io,visibleTopic:aside?undefined:s?.topic,images,material:ref,previousUid:choice?.previous??q.previous,
            recall:choice?{daily:aside,automatic,note:choice.note,image:choice.image,digest:choice.digest,word:choice.word,semantic:plan.semantic}:undefined,
            opening,freshContext:!!opening||q.skipRecall||wantsFresh(q.text)})
        if(opening&&!result.privateMode&&!result.local)result.investigation=opening
        if(aside&&q.topic)result.keepLesson=true
        if(choice&&!result.local)result.used={label:choice.label,book:choice.book,reason:choice.reason,automatic}
        const linked=aside?undefined:s?.topic??(!closed&&start&&api.resume({topic:start}).version?start:undefined)
        if(result.archivedUid && linked && !closed){
          const read=materialRef.safeParse(result.reads?.find(v=>v?.topic===linked))
          try{store.deskState.link(result.archivedUid,linked,ref??(read.success?read.data:undefined))}
          catch{ /* Optional index. The original conversation is already saved. */ }
        }
        // Advance before replying to HTTP. A concurrent editor owns its newer revision.
        if(q.submitted && result.archivedUid && !closed && !store.access.paused()){
          try{
            const current=result.keepLesson?store.deskState.position():api.resume({})
            const cursor=await handle('checkpoint',{...q.submitted,text:'',anchor:result.keepLesson?current.anchor:result.archivedUid,
              picture:result.keepLesson?current.picture:images.length?result.archivedUid:q.submitted.picture,
              ...(current.version?{topic:current.topic,version:current.version}:{})})
            if(cursor.status==='saved')result.checkpointRevision=cursor.revision
          }catch{ /* The conversation is already archived. The browser can retry its checkpoint. */ }
        }
        return result
      },q.requestId)
    }
  }
  function watchAgenda(signal){
    const file=join(dataDir,workspace,databaseName)+'.agenda'
    let timer,watcher
    const stop=()=>{clearTimeout(timer);watcher?.close()}
    try{
      closeSync(openSync(file,'a'))
      watcher=watch(file,{persistent:false},()=>{
        planning?.touch()
        clearTimeout(timer)
        timer=setTimeout(signal,120)
      })
      watcher.on('error',stop)
    }catch{stop()} // Focus refresh remains available on unsupported volumes.
    return stop
  }
  function streamGuard(){
    const epoch=store.access.epoch()
    return ()=>!closed&&!store.access.paused()&&epoch===store.access.epoch()
  }
  return {handle,streamGuard,watchAgenda:review?undefined:watchAgenda,active:()=>busy||runner.active()||!!importer||!!pending,async close(){
    if(closed)return
    closed=true
    runner.close()
    trays.clear()
    planning?.close()
    await reads.close()
    if(importer)await (importer.saving??importer.terminate())
    await idle.close()
    pending?.accept(false)
    await session?.close()
    store.close()
  }}
}
