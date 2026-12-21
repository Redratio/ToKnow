import { randomUUID } from 'node:crypto'
import { z } from 'zod'

const token=z.string().uuid()
const seq=z.number().int().positive().safe()
const code=z.enum(['missing_content','missing_index','bad_image','invalid_reference','io','expired'])
const problem=z.object({seq,code}).strict()
const limit=z.number().int().min(1).max(128)
const leaseMs=30000
const maxAttempts=3

// One consumer has one ordered checkpoint. Work takes place outside the transaction.
// A late worker cannot acknowledge a replacement lease, even after a process restart.
export function deliveries({sql,transaction,view},access,consumer,now=Date.now) {
  if (!/^job:[a-z][a-z0-9_-]{0,48}$/.test(consumer)) throw Error('INVALID_CONSUMER')
  const checkpoint=()=>sql('SELECT seq FROM checkpoints WHERE consumer=?').get(consumer)?.seq??0
  const lease=()=>sql('SELECT * FROM delivery_leases WHERE consumer=?').get(consumer)
  const clear=()=>sql('DELETE FROM delivery_leases WHERE consumer=?').run(consumer)
  const advance=n=>sql(`INSERT INTO checkpoints(consumer,seq) VALUES(?,?)
    ON CONFLICT(consumer) DO UPDATE SET seq=excluded.seq WHERE seq<excluded.seq`).run(consumer,n)
  function isolate(n,reason) {
    sql('INSERT OR REPLACE INTO delivery_issues(consumer,seq,reason,failed_at) VALUES(?,?,?,?)')
      .run(consumer,n,reason,now())
    advance(n)
    clear()
    return {status:'isolated',seq:n}
  }
  function reserve(size=32) {
    limit.parse(size)
    return transaction(()=>{
      const previous=lease()
      const stamp=now()
      const epoch=access.epoch()
      const prior=previous?.epoch===epoch?previous:null
      if (prior && prior.ready_at>stamp) return {status:'busy',until:prior.ready_at}
      if (prior?.attempts===maxAttempts) return isolate(prior.first_seq,'expired')
      const events=sql(`SELECT c.seq,c.version,c.action,o.uid,o.kind,o.head=c.seq AS current
        FROM changes c JOIN objects o ON o.id=c.object_id
        WHERE c.seq>? ORDER BY c.seq LIMIT ?`).all(checkpoint(),prior?1:size)
      if (!events.length) return {status:'empty'}
      const id=randomUUID()
      const attempts=(prior?.attempts??0)+1
      const until=stamp+leaseMs
      sql(`INSERT OR REPLACE INTO delivery_leases(consumer,first_seq,last_seq,token,epoch,attempts,ready_at)
          VALUES(?,?,?,?,?,?,?)`).run(consumer,events[0].seq,events.at(-1).seq,id,epoch,attempts,until)
      return {status:'reserved',id,events,until,attempts}
    })
  }
  function finish(id,failure) {
    token.parse(id)
    const error=failure===undefined?null:problem.parse(failure)
    return transaction(()=>{
      const row=lease()
      if (row?.token!==id || row.ready_at<=now()) return {status:'lost'}
      if (row.epoch!==access.epoch()) {
        clear()
        return {status:'invalidated'}
      }
      if (!error) {
        advance(row.last_seq)
        clear()
        return {status:'done',through:row.last_seq}
      }
      if (error.seq<row.first_seq || error.seq>row.last_seq ||
          !sql('SELECT 1 FROM changes WHERE seq=?').get(error.seq)) throw Error('OUTSIDE_BATCH')
      const attempts=error.seq===row.first_seq?row.attempts:1
      if (error.seq!==row.first_seq) {
        const prior=sql('SELECT max(seq) AS n FROM changes WHERE seq<?').get(error.seq)
        advance(prior.n)
      }
      if(attempts>=maxAttempts) return isolate(error.seq,error.code)
      const readyAt=now()+1000*2**(attempts-1)
      sql(`UPDATE delivery_leases SET first_seq=?,last_seq=?,token=NULL,attempts=?,ready_at=?
        WHERE consumer=?`).run(error.seq,error.seq,attempts,readyAt,consumer)
      return {status:'retry',seq:error.seq,readyAt}
    })
  }
  function state() {
    return view(()=>{
      const after=checkpoint()
      const row=lease()
      const latest=sql('SELECT coalesce(max(seq),0) n FROM changes').get().n
      const issues=sql('SELECT count(*) n FROM delivery_issues WHERE consumer=?').get(consumer).n
      return {after,latest,issues,readyAt:row?.ready_at??null}
    })
  }
  function issues(after=0,size=32) {
    return sql(`SELECT seq,reason,failed_at AS failedAt FROM delivery_issues
      WHERE consumer=? AND seq>? ORDER BY seq LIMIT ?`).all(consumer,z.number().int().nonnegative().safe().parse(after),limit.parse(size))
  }
  return {reserve,finish,state,issues}
}
