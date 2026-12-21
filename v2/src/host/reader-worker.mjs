import { parentPort, workerData } from 'node:worker_threads'
import { join } from 'node:path'
import { databaseName, workspaceDirectory, wrapDatabase } from '../db/database.mjs'
import { readDatabase } from '../maintenance/check.mjs'
import { services } from '../store.mjs'

// Read-only connection, including at startup. Never create or migrate a workspace.
const {root,workspace}=workerData
const db=readDatabase(join(workspaceDirectory(root,workspace),databaseName))
const store=services(wrapDatabase(db))
const operations=new Map([
  ['recent',store.recent],['search',store.search],['browse',store.timeline.browse],
  ['resolveAlias',store.resolveAlias],['neighbors',store.relations.neighbors],
  ['provenance',store.provenance.inspect],
  ['passages',store.passages.search],['quote',store.passages.read],
  ['recall',store.time.recall],
  ['document',q=>store.documents.read(q.uid,q.version)],
  ['history',q=>store.objects.history(q.uid,q.before)]
])
parentPort.on('message',({operation,input})=>{
  if(operation==='close') {
    store.close()
    parentPort.close()
    return
  }
  try {
    const run=operations.get(operation)
    if(!run) throw Error('UNKNOWN_OPERATION')
    parentPort.postMessage({result:run(input)})
  } catch(error) {
    // Validation errors can contain excerpts of the original query.
    const code=['INVALID_RANGE','INVALID_CURSOR','UNKNOWN_OPERATION'].includes(error.message)
      ?error.message:error.name==='ZodError'?'INVALID_QUERY':'QUERY_FAILED'
    parentPort.postMessage({code})
  }
})
parentPort.postMessage({ready:true})
