import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync, existsSync, utimesSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

export const schemaVersion=47
export const applicationId=0x544b5031
export const databaseName='toknow-probe.sqlite'
export function migrationSQL(n) {
  if(!Number.isInteger(n) || n<1 || n>schemaVersion) throw Error('UNKNOWN_MIGRATION')
  return readFileSync(new URL('./'+String(n).padStart(3,'0')+'.sql',import.meta.url),'utf8')
}
export function workspaceDirectory(root,workspace) {
  if (!root || !isAbsolute(root) || typeof workspace!=='string' ||
      !/^[a-z][a-z0-9_-]{0,47}$/.test(workspace) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(workspace)) throw Error('INVALID_WORKSPACE')
  return join(root,workspace)
}
export function connectDatabase(root,workspace,backfill,hooks) {
  const dir=workspaceDirectory(root,workspace)
  if(workspace==='learning'&&existsSync(join(root,'.switch.json')))throw Error('SWITCH_PENDING')
  mkdirSync(dir,{recursive:true,mode:0o700})
  // Concurrent first opens can hit SQLITE_BUSY when switching journal modes,
  // even with busy_timeout. Only retry connection setup, never a user mutation.
  const started=performance.now()
  for(let attempt=0;;attempt++) {
    try {return initialize(dir,backfill,hooks)}
    catch(error) {
      if((error.errcode&255)!==5 || attempt>=4 || performance.now()-started>=5000) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,10*2**attempt)
    }
  }
}
function initialize(dir,backfill,{beforeUpgrade,validateUpgrade}={}) {
  const db=new DatabaseSync(join(dir,databaseName))
  const connection=wrapDatabase(db)
  const {sql,transaction}=connection
  try {
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF')
    // Ordinary opens must not queue behind an unrelated writer.
    const current=sql('PRAGMA application_id').get().application_id===applicationId &&
      sql('PRAGMA user_version').get().user_version===schemaVersion
    if (!current) transaction(()=>{
      const {user_version:v}=sql('PRAGMA user_version').get()
      const {application_id:app}=sql('PRAGMA application_id').get()
      const empty=!app && !v && !sql('SELECT 1 FROM sqlite_master LIMIT 1').get()
      if (!empty && (app!==applicationId || v<1 || v>schemaVersion)) throw Error('UNKNOWN_DATABASE')
      if(v>0&&v<schemaVersion)beforeUpgrade?.()
      for(let n=v+1;n<=schemaVersion;n++){
        db.exec(migrationSQL(n))
        if(n===4) backfill(connection)
        db.exec('PRAGMA user_version='+n)
      }
      if(v>0&&v<schemaVersion)validateUpgrade?.(db)
    })
    db.exec('PRAGMA journal_mode=WAL')
    return connection
  } catch(error) {db.close();throw error}
}

export function wrapDatabase(db) {
  const statements=new Map()
  function sql(text) {
    if (!statements.has(text)) statements.set(text,db.prepare(text))
    return statements.get(text)
  }
  function atomic(fn,begin) {
    db.exec(begin)
    try {
      const result=fn()
      if (result?.then) throw Error('ASYNC_WRITE')
      db.exec('COMMIT')
      return result
    } catch(error) {
      if(db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
  }
  const transaction=fn=>atomic(fn,'BEGIN IMMEDIATE')
  const withinWrite=fn=>{
    if(!db.isTransaction)throw Error('WRITE_TRANSACTION_REQUIRED')
    return fn()
  }
  // Compose synchronous read services on the same snapshot.
  const view=fn=>db.isTransaction?fn():atomic(fn,'BEGIN')
  function agendaChanged(){
    const now=new Date()
    try{utimesSync(db.location()+'.agenda',now,now)}catch{ /* Optional local listener. */ }
  }
  return {sql,transaction,withinWrite,view,agendaChanged,location:()=>db.location(),close:()=>db.close()}
}
