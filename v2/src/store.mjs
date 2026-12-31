import { connectDatabase } from './db/database.mjs'
import {dirname} from 'node:path'
import {coldBytes} from './maintenance/tiering.mjs'
import { catalog } from './core/catalog.mjs'
import { queries } from './core/index.mjs'
import { timeline } from './core/timeline.mjs'
import { relations } from './core/relations.mjs'
import { learning,publishLearning } from './modules/learning.mjs'
import { guidance } from './modules/course.mjs'
import { archiveModule,publishTurn } from './modules/archive.mjs'
import {deskState} from './modules/desk-state.mjs'
import {visualIndex} from './modules/visual.mjs'
import { resources } from './modules/resources.mjs'
import { library } from './modules/library.mjs'
import { documents } from './modules/documents.mjs'
import { memory } from './modules/memory.mjs'
import { profile } from './modules/profile.mjs'
import { provenance } from './modules/provenance.mjs'
import { passages } from './modules/passages.mjs'
import { audit } from './maintenance/audit.mjs'
import { access } from './core/access.mjs'
import { retention } from './core/retention.mjs'
import { eventTime } from './core/time.mjs'
import { plans } from './modules/plans.mjs'
import { contextService } from './modules/context.mjs'
import { conversation } from './modules/conversation.mjs'
import { daily } from './modules/daily.mjs'
import { attention } from './modules/attention.mjs'
import { preparation } from './modules/prep.mjs'
import { projects } from './modules/projects.mjs'
import { projectMemory } from './modules/project-memory.mjs'
import {projectStudy} from './modules/project-study.mjs'
import {projectReady} from './modules/project-ready.mjs'
import {projectKit} from './modules/project-kit.mjs'
import {projectFeedback} from './modules/project-feedback.mjs'
import { projectBridge } from './modules/project-bridge.mjs'
import { nextActions } from './modules/next-action.mjs'
export { change,query } from './modules/contracts.mjs'

// Version 3 held the canonical data but no object IDs. Stream it without loading images.
function backfill(db) {
  const registry=catalog(db)
  for (const row of db.sql('SELECT version,payload,created_at FROM revisions ORDER BY seq').iterate())
    publishLearning(registry,JSON.parse(row.payload),row.version,row.created_at)
  for (const row of db.sql('SELECT source_id AS sourceId,user_text AS user,assistant_text AS assistant,created_at FROM transcripts ORDER BY rowid').iterate())
    publishTurn(registry,row,row.created_at)
}

// Entrypoints share a workspace-scoped service, never a raw SQLite handle.
export function openStore(root,workspace,hooks) {
  return services(connectDatabase(root,workspace,backfill,hooks))
}

export function services(db,{merging=false}={}) {
  const registry=catalog(db)
  const policy=access(db,registry)
  const messages=archiveModule(db,registry,policy)
  const schedule=plans(db,registry,policy)
  const progress=learning(db,registry,messages.canDerive,policy,schedule.onProgress,topic=>prep.read(topic))
  const dates=timeline(db,registry)
  const ledger=memory(db,registry,policy)
  const claims=ledger.public
  const excerpts=passages(db,registry,dates)
  const context=contextService(db,registry,policy,claims,excerpts)
  const time=eventTime(db,registry,policy.guard,obj=>schedule.onDate(obj,()=>
    guidance(db.sql,{topic:obj.origin},progress.historyAccess(obj.origin,'external'))))
  const agenda=daily(db,registry,policy)
  const persona=profile(db,registry,policy,ledger,messages)
  const buildConversation=(scope,prepareAhead)=>conversation(db,registry,policy,progress,schedule.public,time,context,scope,
    {daily:agenda,profile:persona,prepareAhead,get prep(){return prep}})
  const conversations=scope=>buildConversation(scope,false)
  const prep=preparation(db,registry,policy,buildConversation(undefined,true))
  const books=library(db,registry,policy,progress,digest=>coldBytes(dirname(db.location()),digest))
  const directory=projects(db,policy,books)
  const study=projectStudy(db,policy,directory,progress,agenda)
  const ready=projectReady(db,policy,study,directory)
  const bridge=projectBridge(db,policy,directory)
  const localDaily=daily(db,registry,policy,'local')
  // This editor is private to the feedback transaction; task and source commit together.
  const editor=daily({...db,transaction:db.withinWrite},registry,policy,'local')
  const feedback=projectFeedback(db,policy,localDaily,editor)
  const kits=projectKit(db,policy,directory,localDaily,agenda,feedback)
  return {
    ...progress.public,...messages.public,access:policy.public,
    ...(merging?{replay:progress.replay}:{}),
    daily:agenda,localDaily,
    nextActions:nextActions(db,policy,{daily:localDaily,profile:persona,directory,progress,bridge,study,ready,kits,feedback}),
    codexActions:nextActions(db,policy,{daily:agenda,profile:persona,directory,progress,bridge,study,ready,kits,feedback,external:true}),
    attention:attention(db,policy,progress,{daily:agenda,profile:persona}),
    conversation:conversations,prep,deskState:deskState(db,policy),visual:visualIndex(db,policy),
    objects:registry.public,relations:relations(db,registry,policy),
    resources:resources(db,registry,policy),documents:documents(db,registry),...queries(db),
    library:books,projects:directory,projectBridge:bridge,projectStudy:study,projectReady:ready,projectKit:kits,projectMemory:projectMemory(db,policy,directory,bridge,study,ready,kits,feedback,localDaily),
    memory:claims,context,
    profile:persona,
    retention:retention(db,registry,policy.guard),time,
    provenance:provenance(db,registry),
    audit:audit(db,policy.public),
    plans:schedule.public,timeline:dates,passages:excerpts,
    // data_version detects other connections, total_changes covers ours.
    readStamp:()=>db.sql('PRAGMA data_version').get().data_version+'/'+db.sql('SELECT total_changes() AS n').get().n,
    close:db.close
  }
}
