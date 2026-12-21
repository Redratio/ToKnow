import { deliveries } from '../core/delivery.mjs'
import { fingerprint } from '../images.mjs'
import { z } from 'zod'

const consumer='job:integrity'

// Checks only current versions. This is not a replacement for SQLite integrity_check.
export function audit(db,access,now=Date.now) {
  const {sql,view,transaction}=db
  const queue=deliveries(db,access,consumer,now)
  function inspect(n) {
    const row=sql(`SELECT o.id,o.origin,o.kind,o.version,o.head FROM objects o
      JOIN changes c ON c.object_id=o.id WHERE c.seq=?`).get(n)
    if (!row) return 'missing_content'
    if (row.head!==n) return
    if (['resource','learning','turn','daily'].includes(row.kind) &&
        !sql('SELECT rowid FROM terms WHERE rowid=?').get(n)) return 'missing_index'
    if (row.kind==='turn') {
      if (!sql('SELECT 1 FROM transcripts WHERE source_id=?').get(row.origin)) return 'missing_content'
      for (const image of sql(`SELECT t.digest,i.bytes FROM transcript_images t
          LEFT JOIN images i ON i.digest=t.digest WHERE t.source_id=?`).iterate(row.origin)) {
        if(!image.bytes || fingerprint(image.bytes)!==image.digest) return 'bad_image'
      }
    } else if (row.kind==='daily') {
      if (!sql('SELECT 1 FROM daily_entries WHERE object_id=? AND version=? AND current=1').get(row.id,row.version))
        return 'missing_content'
    } else if (row.kind==='resource') {
      if (!sql('SELECT 1 FROM resources WHERE object_id=? AND version=?').get(row.id,row.version))
        return 'missing_content'
    } else if (row.kind==='learning') {
      if (!sql('SELECT 1 FROM revisions WHERE topic=? AND version=?').get(row.origin,row.version))
        return 'missing_content'
    } else if (row.kind==='link') {
      if (!sql('SELECT 1 FROM links WHERE object_id=? AND version=? AND current=1').get(row.id,row.version))
        return 'invalid_reference'
    } else if (row.kind==='claim') {
      if (!sql(`SELECT 1 FROM claims c JOIN claim_evidence e
          ON c.object_id=e.claim_id AND c.version=e.claim_version
          WHERE c.object_id=? AND c.version=? AND c.current=1 AND e.stance='supports'`).get(row.id,row.version))
        return 'invalid_reference'
    }
  }
  function run(size) {
    const task=queue.reserve(size)
    if(task.status!=='reserved') return task
    let checked=0
    for (const event of task.events) {
      if(!event.current) continue
      const code=view(()=>inspect(event.seq))
      if(code) return queue.finish(task.id,{seq:event.seq,code})
      checked++
    }
    return {...queue.finish(task.id),checked}
  }
  function recheck(seq) {
    z.number().int().positive().safe().parse(seq)
    const ticket=sql('SELECT failed_at FROM delivery_issues WHERE consumer=? AND seq=?').get(consumer,seq)
    if(!ticket) return {status:'not_found'}
    const code=view(()=>inspect(seq))
    if (code) return {status:'unresolved',code}
    const removed=transaction(()=>sql('DELETE FROM delivery_issues WHERE consumer=? AND seq=? AND failed_at=?')
      .run(consumer,seq,ticket.failed_at).changes)
    return {status:removed?'resolved':'not_found'}
  }
  return {run,recheck,state:queue.state,issues:queue.issues}
}
