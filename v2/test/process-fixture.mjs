// Only forked from resilience.test.mjs, using a temporary workspace.
import { join,basename,dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { databaseName,connectDatabase,wrapDatabase } from '../src/db/database.mjs'
import { openStore,services } from '../src/store.mjs'
import { first,corrected } from './fixture.mjs'

const [mode,root]=process.argv.slice(2)
if(!root || dirname(root)!==tmpdir() || !basename(root).startsWith('toknow-resilience-'))
  throw Error('TEMP_WORKSPACE_REQUIRED')
if(mode==='migrate') {
  connectDatabase(root,'study',db=>{
    db.sql("INSERT INTO objects(uid,kind,origin,version,head) VALUES('x','learning','partial',1,0)").run()
    process.exit(78)
  })
} else if(mode==='before') {
  const db=new DatabaseSync(join(root,'study',databaseName))
  db.exec('PRAGMA cache_size=1')
  db.function('stop_here',()=>process.exit(79))
  db.exec(`CREATE TEMP TRIGGER halt AFTER UPDATE OF head ON objects
    WHEN NEW.kind='learning' AND NEW.version=2 BEGIN SELECT stop_here(); END`)
  services(wrapDatabase(db)).save(corrected)
} else if(mode==='after') {
  const s=openStore(root,'study')
  s.save(corrected)
  process.exit(80)
} else if(mode==='race' && process.send) {
  process.once('message',index=>{
    const s=openStore(root,'study')
    let result
    try {
      const same=s.save(first)
      const competing=s.save({...corrected,requestId:'competing-'+index,attempt:'解题 '+index})
      const rule=s.access.configure({target:{kind:'learning'},expectedVersion:0,
        allow:{store:true,assist:false,send:false}})
      result=[same.status,competing.status,rule.status]
    } finally {s.close()}
    process.send(result,()=>process.disconnect())
  })
  process.send('ready')
} else throw Error('INVALID_FIXTURE')
