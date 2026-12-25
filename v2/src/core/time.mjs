import {z} from 'zod'
const date=z.string().datetime({offset:true}).transform(s=>Date.parse(s)).refine(Number.isFinite)
const num=z.number().int().safe()
const annotation=z.object({
  uid:z.string().uuid(),version:num.positive(),expectedRevision:num.nonnegative(),
  happened:date,ends:date.optional(),validFrom:date.optional(),validUntil:date.optional(),
  basis:z.enum(['explicit','estimated']),description:z.string().trim().min(1).max(256)
}).strict().refine(q=>(q.ends===undefined || q.ends>q.happened) &&
  (q.basis!=='estimated'||q.ends!==undefined) &&
  (q.validUntil===undefined || q.validFrom===undefined || q.validFrom<q.validUntil))
const filters=z.object({kind:z.enum(['learning','turn','resource','daily','claim','link']),
  from:date.optional(),until:date.optional(),limit:num.min(1).max(100).default(20),
  cursor:z.object({stamp:num,head:num.positive()}).optional()}).strict()

export function eventTime({sql,transaction,view},catalog,guard,onDate) {
  function annotate(input,allowed=()=>true) {
    const q=annotation.parse(input)
    return transaction(()=>{
      if(!allowed()) return {status:'skipped'}
      const obj=catalog.byId(q.uid)
      if(!obj || !guard.visible(obj.id) || obj.version!==q.version) return {status:'stale_evidence'}
      const old=sql('SELECT revision FROM event_times WHERE object_id=? AND version=? AND current=1').get(obj.id,q.version)
      if((old?.revision??0)!==q.expectedRevision) return {status:'conflict'}
      sql('UPDATE event_times SET current=0 WHERE object_id=? AND version=? AND current=1').run(obj.id,q.version)
      sql('INSERT INTO event_times VALUES(?,?,?,?,?,?,?,?,?,?,1)').run(obj.id,q.version,q.expectedRevision+1,
        q.happened,q.ends??null,q.validFrom??null,q.validUntil??null,q.basis,q.description,Date.now())
      sql('INSERT OR REPLACE INTO chronology VALUES(?,?,?,?)').run(obj.id,obj.kind,q.happened,obj.head)
      onDate?.(obj)
      return {status:'saved',revision:q.expectedRevision+1}
    })
  }
  function recall(input) {
    const q=filters.parse(input)
    const from=q.from??Number.MIN_SAFE_INTEGER,until=q.until??Number.MAX_SAFE_INTEGER
    if(from>=until) throw Error('INVALID_RANGE')
    const end=Math.min(until,q.cursor?.stamp??until)
    const tie=q.cursor?.head??0
    const limit=q.limit+1
    // The existing time index covers unannotated records. Keep only exceptions
    // in the secondary order, and merge at most two short pages.
    const rows=sql(`SELECT o.uid,o.version,c.seq AS head,c.instant AS stamp,NULL AS ends,c.occurred AS recordedAt,
      'recorded' AS basis,NULL AS description,NULL AS revised,NULL AS validFrom,NULL AS validUntil
      FROM changes c INDEXED BY change_time CROSS JOIN available o ON o.id=c.object_id AND o.head=c.seq
      WHERE c.domain=? AND c.instant>=? AND c.instant<? AND (c.instant,c.seq)<(?,?)
      AND NOT EXISTS(SELECT 1 FROM chronology x WHERE x.object_id=o.id)
      ORDER BY c.instant DESC,c.seq DESC LIMIT ?`).all(q.kind,from,until,end,tie,limit)
    const columns=`SELECT o.uid,o.version,x.head,x.stamp,t.ends,c.occurred AS recordedAt,
      t.basis,t.description,t.revised,t.valid_from AS validFrom,t.valid_until AS validUntil `
    rows.push(...sql(columns+`FROM chronology x INDEXED BY recall_order CROSS JOIN available o ON o.id=x.object_id
      CROSS JOIN changes c ON c.seq=x.head CROSS JOIN event_times t ON t.object_id=o.id AND t.version=o.version AND t.current=1
      WHERE x.domain=? AND x.stamp>=? AND x.stamp<? AND (x.stamp,x.head)<(?,?)
      ORDER BY x.stamp DESC,x.head DESC LIMIT ?`).all(q.kind,from,until,end,tie,limit))
    rows.sort((a,b)=>b.stamp-a.stamp||b.head-a.head)
    if(q.from!==undefined && rows.length<limit) {
      rows.push(...sql(columns+`FROM event_times t INDEXED BY overlapping_events
        CROSS JOIN chronology x ON x.object_id=t.object_id CROSS JOIN available o ON o.id=x.object_id AND o.version=t.version
        CROSS JOIN changes c ON c.seq=x.head WHERE t.current=1 AND t.ends>? AND x.domain=?
        AND x.stamp<? AND (x.stamp,x.head)<(?,?) ORDER BY x.stamp DESC,x.head DESC LIMIT ?`)
        .all(from,q.kind,from,end,tie,limit-rows.length))
    }
    const items=rows.slice(0,q.limit)
    const last=items.at(-1)
    return {items,cursor:rows.length>q.limit?{stamp:last.stamp,head:last.head}:null}
  }
  function history(uid,version,before=Number.MAX_SAFE_INTEGER) {
    return sql(`SELECT t.* FROM event_times t JOIN available o ON o.id=t.object_id
      WHERE o.uid=? AND t.version=? AND revision<? ORDER BY revision DESC LIMIT 50`)
      .all(z.string().uuid().parse(uid),num.positive().parse(version),num.positive().parse(before))
  }
  function rebuild() {
    return transaction(()=>{
      sql('DELETE FROM chronology').run()
      return sql(`INSERT INTO chronology SELECT o.id,o.kind,t.happened,o.head FROM event_times t
        JOIN objects o ON o.id=t.object_id AND o.version=t.version WHERE t.current=1`).run().changes
    })
  }
  return {annotate,recall:q=>view(()=>recall(q)),history,rebuild}
}
