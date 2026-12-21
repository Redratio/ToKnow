import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { terms,nameKey } from './index.mjs'

const consumer=z.string().regex(/^[a-z][a-z0-9._-]{0,63}$/)
const seq=z.number().int().nonnegative().safe()
const uuid=z.string().uuid()
export const lookupSQL='SELECT id,uid,kind,version,head FROM objects WHERE kind=? AND origin=?'
export function catalog({sql,transaction}) {
  const find=(kind,origin)=>sql(lookupSQL).get(kind,origin)
  const byId=uid=>sql('SELECT * FROM objects WHERE uid=?').get(uuid.parse(uid))

  // Internal only. Called inside the same transaction as the domain mutation.
  function publish({kind,origin,version,source,action,at=new Date().toISOString(),text,alias}) {
    const prev=find(kind,origin)
    if ((prev?.version??0)+1!==version) throw Error('NON_CONTIGUOUS_REVISION')
    const uid=prev?.uid??randomUUID()
    const id=prev?.id??sql('INSERT INTO objects(uid,kind,origin,version,head) VALUES(?,?,?,?,0)')
      .run(uid,kind,origin,version).lastInsertRowid
    const head=sql('INSERT INTO changes(object_id,version,action,source,occurred) VALUES(?,?,?,?,?)')
      .run(id,version,action,source===origin?null:source,at).lastInsertRowid
    sql('UPDATE objects SET version=?,head=? WHERE id=?').run(version,head,id)
    if (alias) sql('INSERT OR IGNORE INTO aliases(name,object_id) VALUES(?,?)').run(nameKey(alias),id)
    if (prev && text!==undefined) sql('DELETE FROM terms WHERE rowid=?').run(prev.head)
    if (text!==undefined) sql('INSERT INTO terms(rowid,domain,words) VALUES(?,?,?)').run(head,kind,terms(text))
    return {uid,id,version,head}
  }

  function history(uid,before=Number.MAX_SAFE_INTEGER) {
    return sql(`SELECT c.seq,c.version,c.action,coalesce(c.source,o.origin) AS source,c.occurred FROM objects o
      JOIN changes c ON c.object_id=o.id WHERE o.uid=? AND c.version<? ORDER BY c.version DESC LIMIT 50`)
      .all(uuid.parse(uid),seq.parse(before))
  }
  const offset=name=>sql('SELECT seq FROM checkpoints WHERE consumer=?').get(consumer.parse(name))?.seq??0
  function poll(name,limit=50) {
    const after=offset(name)
    const events=sql(`SELECT c.seq,o.uid,o.kind,c.version,c.action,c.occurred FROM changes c
      JOIN objects o ON o.id=c.object_id WHERE c.seq>? ORDER BY c.seq LIMIT ?`)
      .all(after,z.number().int().min(1).max(500).parse(limit))
    return {after,events}
  }
  // Acknowledgements cannot skip an event or move a consumer backwards.
  function ack(name,next) {
    return transaction(()=>{
      const last=offset(name)
      if(seq.parse(next)<=last) return false
      if (sql('SELECT seq FROM changes WHERE seq>? ORDER BY seq LIMIT 1').get(last)?.seq!==next)
        throw Error('OUT_OF_ORDER')
      sql('INSERT INTO checkpoints(consumer,seq) VALUES(?,?) ON CONFLICT(consumer) DO UPDATE SET seq=excluded.seq')
        .run(name,next)
      return true
    })
  }
  function locate(kind,origin) {
    const row=find(z.enum(['learning','turn','resource','daily']).parse(kind),z.string().min(1).max(256).parse(origin))
    if (row && sql('SELECT 1 FROM available WHERE id=?').get(row.id))
      return {uid:row.uid,kind:row.kind,version:row.version}
  }
  return {publish,find,byId,public:{locate,history,poll,ack}}
}
