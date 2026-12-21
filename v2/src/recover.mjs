import {DatabaseSync} from 'node:sqlite'
import {lstatSync} from 'node:fs'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {applicationId,databaseName,schemaVersion,workspaceDirectory} from './db/database.mjs'
import {startWorker} from './background.mjs'

// The login path never initializes, migrates or repairs a database.
export function pending(dir,name) {
  const file=join(workspaceDirectory(dir,name),databaseName)
  const info=lstatSync(file,{throwIfNoEntry:false})
  if(!info) return false
  if(!info.isFile()) throw Error('INVALID_DATABASE_FILE')
  const db=new DatabaseSync(file,{readOnly:true})
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=1500; BEGIN')
    const value=stmt=>Object.values(db.prepare(stmt).get())[0]
    if(value('PRAGMA application_id')!==applicationId) throw Error('UNKNOWN_DATABASE')
    const version=value('PRAGMA user_version')
    if(version<13) return false
    if(version>schemaVersion) throw Error('UNSUPPORTED_DATABASE')
    return !!db.prepare('SELECT 1 FROM reminders WHERE wake IS NOT NULL ORDER BY wake LIMIT 1').get()
  } finally {db.close()}
}

export async function recover(dir,name,{start=startWorker,sleep=wait}={}) {
  for(const delay of [0,2000,8000,30000]) {
    if(delay) await sleep(delay)
    try {
      if(!pending(dir,name)) return 'idle'
      if(await start(dir,name)) return 'running'
    } catch(error) {
      if(!['ERR_SQLITE_ERROR','EACCES','EBUSY','EPERM'].includes(error.code)) throw error
    }
  }
  throw Error('REMINDER_START_FAILED')
}
