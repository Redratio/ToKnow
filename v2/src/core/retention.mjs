import { z } from 'zod'
import { createHash } from 'node:crypto'
const day=86400000
const uid=z.string().uuid()
const update=z.object({uid,mode:z.enum(['inactive','trash','restore']),expectedEpoch:z.number().int().nonnegative()}).strict()

// Reversible exclusions are keyed by cause, so restoring one cause cannot clear another.
// Learning records are versioned per topic: suppress the whole dependent topic conservatively.
export function retention({sql,transaction,view},catalog,guard,now=Date.now) {
  const state=id=>sql('SELECT mode,since,deadline FROM withdrawals WHERE object_id=?').get(id)
  function change(input) {
    const q=update.parse(input)
    return transaction(()=>{
      if(q.expectedEpoch!==guard.epoch()) return {status:'conflict'}
      const obj=catalog.byId(q.uid)
      if(!obj || obj.kind==='forgotten') return {status:'missing'}
      const {id,kind,origin}=obj
      const old=state(id)
      const stamp=now()
      if(old?.deadline && old.deadline<=stamp) return {status:'expired'}
      if(q.mode==='restore') {
        if(!old) return {status:'unchanged'}
        sql('DELETE FROM withdrawals WHERE object_id=?').run(id)
      } else {
        if(old?.mode===q.mode || old?.mode==='trash') return {status:'unchanged'}
        sql('INSERT OR REPLACE INTO withdrawals VALUES(?,?,?,?)')
          .run(id,q.mode,stamp,q.mode==='trash'?stamp+30*day:null)
        sql('INSERT INTO hidden VALUES(?,?)').run(id,id)
        if(kind==='turn') {
          sql(`INSERT OR IGNORE INTO hidden SELECT o.id,? FROM revisions r
            JOIN objects o ON o.kind='learning' AND o.origin=r.topic
            WHERE r.source_id=? AND r.source_id GLOB 'codex:*'`).run(id,origin)
          sql(`INSERT OR IGNORE INTO hidden SELECT o.id,? FROM learning_receipts b
            JOIN revisions r ON b.revision=r.seq JOIN objects o ON o.kind='learning' AND o.origin=r.topic
            WHERE b.source_id=?`).run(id,origin)
        }
        sql(`INSERT OR IGNORE INTO hidden SELECT e.claim_id,? FROM hidden h
          JOIN claim_evidence e ON e.source_id=h.object_id WHERE h.root=?`).run(id,id)
        for(const col of ['subject','target','proof'])
          sql(`INSERT OR IGNORE INTO hidden SELECT l.object_id,? FROM hidden h
            JOIN links l ON l.${col}=h.object_id WHERE h.root=?`).run(id,id)
      }
      guard.bump()
      return {status:'saved',epoch:guard.epoch(),visible:guard.visible(id)}
    })
  }
  function inspect(key) {
    return view(()=>{
      const obj=catalog.byId(uid.parse(key))
      if(!obj) return
      const row=state(obj.id)
      const result={...row,visible:guard.visible(obj.id),epoch:guard.epoch()}
      if(!row) return result
      const hash=createHash('sha256')
      let count=0
      for(const ref of sql(`SELECT o.uid,o.version FROM hidden h JOIN objects o ON o.id=h.object_id
         WHERE root=? ORDER BY h.object_id`).iterate(obj.id)) {
        count++
        hash.update(JSON.stringify(ref))
      }
      return {...result,count,confirmation:hash.update(JSON.stringify([key,row,result.epoch])).digest('hex')}
    })
  }
  function forget(key,confirmation) {
    return transaction(()=>{
      const info=inspect(key)
      if(info?.mode!=='trash' || confirmation!==info.confirmation) return {status:'review_required'}
      const id=catalog.byId(key).id
      const ids='SELECT object_id FROM hidden WHERE root=?'
      sql(`DELETE FROM project_items WHERE object_id IN (${ids})`).run(id)
      sql(`DELETE FROM project_courses WHERE source IN (${ids})`).run(id)
      sql(`DELETE FROM book_fts WHERE rowid IN (SELECT id FROM book_sections WHERE object_id IN (${ids}))`).run(id)
      const refs='SELECT origin FROM objects WHERE kind=\'turn\' AND id IN ('+ids+')'
      const topics='SELECT origin FROM objects WHERE kind=\'learning\' AND id IN ('+ids+')'
      // Keep event positions and opaque identities so old cursors cannot point to new content.
      sql(`DELETE FROM terms WHERE rowid IN (SELECT head FROM objects WHERE id IN (${ids}))`).run(id)
      sql(`DELETE FROM learning_receipts WHERE source_id IN (${refs}) OR revision IN
        (SELECT seq FROM revisions WHERE topic IN (${topics}))`).run(id,id)
      sql(`DELETE FROM transcripts WHERE source_id IN (${refs})`).run(id)
      sql(`DELETE FROM images WHERE NOT EXISTS(SELECT 1 FROM transcript_images t WHERE t.digest=images.digest)`).run()
      sql(`DELETE FROM revisions WHERE topic IN (${topics})`).run(id)
      sql(`DELETE FROM topic_entries WHERE topic IN (${ids}) OR member IN (${ids}) OR via IN (${ids})`).run(id,id,id)
      for(const [table,col] of [['claim_evidence','claim_id'],['claims'],['links'],['resources'],['reminders'],['attention'],['daily_entries'],['aliases'],
        ['consents'],['privacy_labels'],['chronology'],['event_times'],['study_plans','topic'],['plan_history','topic']])
        sql(`DELETE FROM ${table} WHERE ${col??'object_id'} IN (${ids})`).run(id)
      sql(`UPDATE changes SET source=NULL,action='forgotten.removed' WHERE object_id IN (${ids})`).run(id)
      sql(`UPDATE objects SET origin=uid,kind='forgotten' WHERE id IN (${ids})`).run(id)
      sql("DELETE FROM withdrawals WHERE object_id IN (SELECT id FROM objects WHERE kind='forgotten')").run()
      guard.bump()
      return {status:'removed_from_live_store',count:info.count,backups:'separate_review'}
    })
  }
  function affected(key,after=0) {
    const obj=catalog.byId(uid.parse(key))
    if(!obj) return []
    return sql(`SELECT o.uid,o.kind,o.version AS revisions,h.object_id AS cursor
      FROM hidden h JOIN objects o ON o.id=h.object_id
      WHERE h.root=? AND h.object_id>? ORDER BY h.object_id LIMIT 50`)
      .all(obj.id,z.number().int().nonnegative().safe().parse(after))
  }
  return {change,inspect,affected,forget,expired:()=>sql(`SELECT o.uid FROM withdrawals w JOIN objects o ON o.id=w.object_id
    WHERE deadline<=? ORDER BY deadline LIMIT 50`).all(now())}
}
