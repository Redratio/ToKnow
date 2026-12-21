import {z} from 'zod'

const request=z.object({
  uid:z.string().uuid(),version:z.number().int().positive().safe().optional(),
  limit:z.number().int().min(1).max(100).default(20)
}).strict()

// Resolution is based on an exact ID or a confirmed tool receipt, never text similarity.
export function original(sql,obj,version) {
  if (obj.kind!=='learning') return {uid:obj.uid,version}
  const row=sql(`SELECT o.uid,o.version FROM revisions r
    LEFT JOIN learning_receipts b ON b.revision=r.seq
    JOIN objects o ON o.kind='turn' AND o.origin=coalesce(b.source_id,
      CASE WHEN r.source_id GLOB 'codex:*' THEN r.source_id END)
    WHERE r.topic=? AND r.version=?`).get(obj.origin,version)
  return row?{uid:row.uid,version:row.version}:{uid:obj.uid,version}
}

// A bounded local preview of references. No recursive expansion or mutation.
export function provenance({sql,view},catalog) {
  function inspect(input) {
    const q=request.parse(input)
    return view(()=>{
      const obj=catalog.byId(q.uid)
      if (!obj) return
      const version=q.version??obj.version
      if(version>obj.version) return
      const n=q.limit+1
      const origin=original(sql,obj,version)
      const derived=[]
      if(obj.kind==='turn') {
        const linked=sql(`SELECT o.uid,r.version FROM learning_receipts b
          JOIN revisions r ON r.seq=b.revision JOIN objects o ON o.kind='learning' AND o.origin=r.topic
          WHERE b.source_id=? LIMIT ?`).all(obj.origin,n)
        derived.push(...linked)
        if(obj.origin.startsWith('codex:') && derived.length<n)
          derived.push(...sql(`SELECT o.uid,r.version FROM revisions r
            JOIN objects o ON o.kind='learning' AND o.origin=r.topic
            WHERE r.source_id=? LIMIT ?`).all(obj.origin,n-derived.length))
      }
      const links=sql(`SELECT o.uid,l.version,l.predicate,l.state,l.current FROM links l
        JOIN objects o ON o.id=l.object_id WHERE l.proof=? AND l.proof_version=? LIMIT ?`)
        .all(obj.id,version,n)
      const claims=sql(`SELECT o.uid,c.version,c.state,c.current,e.stance FROM claim_evidence e
        JOIN claims c ON c.object_id=e.claim_id AND c.version=e.claim_version
        JOIN objects o ON o.id=c.object_id WHERE e.source_id=? AND e.source_version=? LIMIT ?`)
        .all(obj.id,version,n)
      const attachments=obj.kind==='turn'?sql(`SELECT ti.digest,length(i.bytes) AS bytes,EXISTS(
        SELECT 1 FROM transcript_images b WHERE b.digest=ti.digest AND b.source_id<>ti.source_id
      ) AS shared FROM transcript_images ti JOIN images i ON i.digest=ti.digest
        WHERE ti.source_id=? LIMIT ?`).all(obj.origin,n):[]
      const trim=rows=>({items:rows.slice(0,q.limit),truncated:rows.length>q.limit})
      return {uid:q.uid,kind:obj.kind,version,current:version===obj.version,origin,
        derived:trim(derived),proofFor:trim(links),claims:trim(claims),attachments:trim(attachments)}
    })
  }
  return {inspect}
}
