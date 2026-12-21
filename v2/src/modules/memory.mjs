import { createHash,randomUUID } from 'node:crypto'
import {z} from 'zod'
import {key} from './contracts.mjs'
import {sourceText} from './passages.mjs'
import {original} from './provenance.mjs'
import {currentEvidence} from '../core/eligibility.mjs'
import {containsSecret} from '../core/privacy.mjs'

const id=z.string().uuid()
const number=z.number().int().positive().safe()
const label=z.string().trim().min(1).max(128)
const date=z.string().datetime({offset:true}).transform(s=>Date.parse(s)).refine(Number.isFinite)
const evidence=z.object({
  uid:id,version:number,stance:z.enum(['supports','opposes']),
  part:z.enum(['user','assistant','progress','body']),
  quote:z.string().max(1000).refine(s=>s.trim().length>0 && s.isWellFormed()),
  offset:z.number().int().nonnegative().safe().optional()
}).strict()
const edit=z.object({
  requestId:key,uid:id.optional(),expectedVersion:z.number().int().nonnegative().safe(),
  facet:label,scope:label,statement:z.string().trim().min(1).max(2000),
  basis:z.enum(['self_report','observation','hypothesis','correction']),
  state:z.enum(['candidate','accepted','rejected','ended']),
  validFrom:date.optional(),validUntil:date.optional(),
  evidence:z.array(evidence).min(1).max(16)
}).strict().refine(q=>q.uid?q.expectedVersion>0:q.expectedVersion===0)
  .refine(q=>q.validFrom==null || q.validUntil==null || q.validFrom<q.validUntil)
  .refine(q=>q.evidence.some(e=>e.stance==='supports'))
  .refine(q=>new Set(q.evidence.map(e=>e.uid)).size===q.evidence.length)
const slice=z.object({
  facet:label,scope:label,at:date.optional(),state:z.enum(['accepted','candidate']).default('accepted'),
  before:number.default(Number.MAX_SAFE_INTEGER),limit:number.max(50).default(10)
}).strict()
const MAX=Number.MAX_SAFE_INTEGER

function position(text,e) {
  if (typeof text!=='string') throw Error('MISSING_EVIDENCE')
  const start=e.offset??text.indexOf(e.quote)
  if (start<0 || !text.startsWith(e.quote,start)) throw Error('QUOTE_NOT_FOUND')
  if (e.offset===undefined && text.indexOf(e.quote,start+1)>=0) throw Error('AMBIGUOUS_QUOTE')
  return [start,start+e.quote.length]
}

export function memory({sql,transaction,view},catalog,policy) {
  function record(input,slot,run=transaction) {
    const q=edit.parse(input)
    if([q.facet,q.scope,q.statement,...q.evidence.map(e=>e.quote)].some(containsSecret)) return {status:'skipped'}
    const hash=createHash('sha256').update(JSON.stringify(q)).digest('hex')
    return run(()=>{
      const old=q.uid?catalog.byId(q.uid):null
      if(!slot && (old?.origin.startsWith('profile:') || q.requestId.startsWith('profile:')))
        return {status:'skipped'}
      if(q.uid && old?.kind!=='claim') throw Error('UNKNOWN_CLAIM')
      const origin=old?.origin??slot??randomUUID()
      if (!policy.canStore('claim',origin)) return {status:'skipped'}
      const replay=sql(`SELECT o.uid,c.version,c.fingerprint FROM claims c
        JOIN objects o ON o.id=c.object_id WHERE c.request_id=?`).get(q.requestId)
      if (replay) return replay.fingerprint===hash
        ? {status:'duplicate',uid:replay.uid,version:replay.version} : {status:'key_conflict'}
      if ((old?.version??0)!==q.expectedVersion) return {status:'conflict',version:old.version}
      if (q.basis==='hypothesis' && (q.state!=='candidate' || old)) return {status:'review_required'}
      if (!old && (q.basis==='correction' || ['rejected','ended'].includes(q.state)))
        return {status:'missing_original'}
      if (['self_report','correction'].includes(q.basis) &&
          !q.evidence.some(e=>e.part==='user' && e.stance==='supports'))
        throw Error('USER_EVIDENCE_REQUIRED')
      const proofs=[]
      const roots=new Set()
      for (const e of q.evidence) {
        const obj=catalog.byId(e.uid)
        if (!obj || !policy.guard.visible(obj.id) || obj.version!==e.version) return {status:'stale_evidence'}
        const root=original(sql,obj,e.version).uid
        if (roots.has(root)) throw Error('DUPLICATE_EVIDENCE')
        roots.add(root)
        const range=position(sourceText(sql,obj,e.version,e.part),e)
        proofs.push({obj,e,range})
      }
      const obj=catalog.publish({origin,kind:'claim',version:q.expectedVersion+1,
        action:'claim.'+q.state,source:q.evidence.find(e=>e.stance==='supports').uid})
      if(old) sql('UPDATE claims SET current=0 WHERE object_id=? AND current=1').run(old.id)
      sql(`INSERT INTO claims(object_id,version,request_id,fingerprint,facet,scope,statement,basis,
        state,valid_from,valid_until,current) VALUES(?,?,?,?,?,?,?,?,?,?,?,1)`)
        .run(obj.id,obj.version,q.requestId,hash,q.facet,q.scope,q.statement,q.basis,q.state,
          q.validFrom??null,q.validUntil??null)
      const put=sql(`INSERT INTO claim_evidence(claim_id,claim_version,source_id,source_version,stance,
        part,start_offset,end_offset) VALUES(?,?,?,?,?,?,?,?)`)
      for(const p of proofs) put.run(obj.id,obj.version,p.obj.id,p.e.version,p.e.stance,p.e.part,...p.range)
      return {status:'saved',uid:obj.uid,version:obj.version}
    })
  }

  // This is an owner-only audit path. It can show retracted material with its status.
  function inspect(uid,{knownThrough=MAX}={}) {
    return view(()=>{
      const obj=catalog.byId(uid)
      if (obj?.kind!=='claim' || !policy.guard.visible(obj.id)) return
      const at=number.parse(knownThrough)
      const row=sql(`SELECT c.seq,c.occurred,r.version,r.facet,r.scope,r.statement,r.basis,r.state,
        r.valid_from AS validFrom,r.valid_until AS validUntil FROM changes c
        JOIN claims r ON r.object_id=c.object_id AND r.version=c.version
        WHERE c.object_id=? AND c.seq<=? ORDER BY c.version DESC LIMIT 1`).get(obj.id,at)
      if (!row) return
      const evidence=sql(`SELECT o.uid,o.kind,o.origin,o.id,e.part,e.stance,e.source_version AS version,
        e.start_offset AS start,e.end_offset AS end FROM claim_evidence e
        JOIN objects o ON o.id=e.source_id WHERE e.claim_id=? AND e.claim_version=?`).all(obj.id,row.version)
        .map(e=>{
          const latest=sql('SELECT version FROM changes WHERE object_id=? AND seq<=? ORDER BY version DESC LIMIT 1')
            .get(e.id,at)
          const quote=sourceText(sql,e,e.version,e.part).slice(e.start,e.end)
          return {uid:e.uid,version:e.version,origin:original(sql,e,e.version),part:e.part,stance:e.stance,
            offset:e.start,quote,stale:latest?.version!==e.version}
        })
      return {uid,...row,evidence,needsReview:evidence.some(e=>e.stale)}
    })
  }

  function active(input) {
    const q=slice.parse(input)
    const at=q.at??Date.now()
    // Bound the number of claims examined even if most proofs have gone stale.
    const rows=sql(`SELECT o.uid,c.object_id AS cursor,c.version,c.statement,c.basis,c.state,
      c.valid_from AS start,c.valid_until AS end,(${currentEvidence}) AS valid
      FROM claims c JOIN available o ON o.id=c.object_id
      WHERE c.current=1 AND c.scope=? AND c.facet=? AND c.state=? AND c.object_id<?
      ORDER BY c.object_id DESC LIMIT ?`).all(q.scope,q.facet,q.state,q.before,q.limit+1)
    const page=rows.slice(0,q.limit)
    const items=page.filter(r=>r.valid&&(r.start==null||r.start<=at)&&(r.end==null||at<r.end))
      .map(({cursor,valid,...item})=>item)
    return {items,before:rows.length>q.limit?page.at(-1).cursor:null}
  }
  return {public:{record:input=>record(input),inspect,active},
    recordInTransaction:(input,slot)=>record(input,slot,fn=>fn())}
}
