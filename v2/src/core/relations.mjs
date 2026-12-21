import { z } from 'zod'
import { currentProof,claimUsable } from './eligibility.mjs'

// This registry belongs to application code. Model tools cannot add predicates.
const predicates={
  uses:{subject:'learning',target:'resource',inference:true},
  cites:{subject:'resource',target:'turn',inference:false}
}
const type=z.enum(Object.keys(predicates))
const uid=z.string().uuid()
const revision=z.number().int().nonnegative().safe()
const assertion=z.object({
  subject:uid,predicate:type,target:uid,proof:uid,proofVersion:revision.positive(),
  expectedVersion:revision,basis:z.enum(['explicit','inference','correction']),
  state:z.enum(['active','rejected','ended']).default('active'),
  validUntil:z.string().datetime().optional()
}).strict()
const traversal=z.object({
  uid,predicate:type,direction:z.enum(['in','out']).default('out'),
  after:revision.default(0),limit:revision.positive().max(100).default(20)
}).strict()

export function linksSQL(direction) {
  const [start,end]=direction==='out'?['subject','target']:['target','subject']
  return `SELECT l.object_id AS cursor, edge.uid AS relation,l.version,l.basis,
    other.uid, other.kind, p.uid AS proof,l.proof_version AS proofVersion,
    (${currentProof} AND (l.valid_until IS NULL OR l.valid_until>?)) AS valid
    FROM links l JOIN available other ON other.id=l.${end}
    JOIN available edge ON edge.id=l.object_id JOIN available p ON p.id=l.proof
    WHERE l.${start}=? AND l.predicate=? AND l.current=1 AND l.state='active' AND l.object_id>?
    ORDER BY l.object_id LIMIT ?`
}
export function relations({sql,transaction},catalog,policy) {
  function set(input) {
    const r=assertion.parse(input)
    const def=predicates[r.predicate]
    return transaction(()=>{
      const a=catalog.byId(r.subject), b=catalog.byId(r.target), proof=catalog.byId(r.proof)
      if (a?.kind!==def.subject || b?.kind!==def.target || !proof || proof.kind==='link')
        throw Error('INVALID_ENDPOINT')
      if(![a,b,proof].every(x=>policy.guard.visible(x.id))) return {status:'stale_evidence'}
      if (proof.version!==r.proofVersion ||
          (r.state==='active' && proof.kind==='claim' && !claimUsable(sql,proof))) return {status:'stale_evidence'}
      const origin=[a.uid,r.predicate,b.uid].join(':')
      if (!policy.canStore('link',origin)) return {status:'skipped'}
      const old=catalog.find('link',origin)
      const version=old?.version??0
      if (version!==r.expectedVersion) return {status:'conflict',version}
      if (r.basis==='inference' && (!def.inference || r.state!=='active' || old))
        return {status:'review_required'}
      const rel=catalog.publish({kind:'link',origin,version:version+1,
        action:'link.'+r.state,source:proof.uid})
      if (old) sql('UPDATE links SET current=0 WHERE object_id=? AND version=?').run(old.id,version)
      sql(`INSERT INTO links(object_id,version,subject,predicate,target,proof,proof_version,basis,state,valid_until,current)
        VALUES(?,?,?,?,?,?,?,?,?,?,1)`).run(rel.id,rel.version,a.id,r.predicate,b.id,proof.id,
          proof.version,r.basis,r.state,r.validUntil?new Date(r.validUntil).toISOString():null)
      return {status:'saved',uid:rel.uid,version:rel.version}
    })
  }
  function neighbors(input) {
    const q=traversal.parse(input)
    const obj=catalog.byId(q.uid)
    if (!obj) return {items:[],after:null}
    // Bound work even when a hot node has thousands of obsolete assertions.
    const rows=sql(linksSQL(q.direction)).all(new Date().toISOString(),obj.id,q.predicate,q.after,q.limit+1)
    const page=rows.slice(0,q.limit)
    return {items:page.filter(r=>r.valid).map(({valid,cursor,...item})=>item),
      after:rows.length>q.limit?page.at(-1).cursor:null}
  }
  function history(relation,before=Number.MAX_SAFE_INTEGER) {
    return sql(`SELECT l.version,l.predicate,l.basis,l.state,l.valid_until AS validUntil,
      c.occurred AS recordedAt,a.uid AS subject,b.uid AS target,
      p.uid AS proof,l.proof_version AS proofVersion
      FROM objects o JOIN links l ON l.object_id=o.id
      JOIN changes c ON c.object_id=l.object_id AND c.version=l.version
      JOIN objects a ON a.id=l.subject JOIN objects b ON b.id=l.target JOIN objects p ON p.id=l.proof
      WHERE o.uid=? AND l.version<? ORDER BY l.version DESC LIMIT 50`)
      .all(uid.parse(relation),revision.parse(before))
  }
  return {set,neighbors,history}
}
