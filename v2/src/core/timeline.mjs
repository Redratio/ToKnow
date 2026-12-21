import { createHash } from 'node:crypto'
import { z } from 'zod'
import { phraseMatch } from './index.mjs'
import { currentProof } from './eligibility.mjs'

const integer=z.number().int().safe()
const instant=z.string().datetime({offset:true}).refine(s=>Number.isFinite(Date.parse(s)))
const query=z.object({
  kind:z.enum(['learning','resource','turn','daily']),
  topic:z.string().trim().min(1).max(120).optional(),
  text:z.string().trim().min(1).max(256).optional(),
  from:instant.optional(),until:instant.optional(),
  limit:integer.min(1).max(100).default(20),
  cursor:z.object({stamp:integer,head:integer.positive(),ceiling:integer.positive(),
    signature:z.string().regex(/^[a-f0-9]{64}$/)}).strict().optional()
}).strict()
export const candidateLimit=256
const sparseLimit=2048
// Seek along one ordered index. Short FTS hit lists take a different, bounded path.
export const byTimeSQL=`SELECT c.instant AS stamp,c.seq AS head,o.uid,o.version,o.head=c.seq AS valid
  FROM changes c INDEXED BY change_time CROSS JOIN available o ON o.id=c.object_id
  WHERE c.domain=? AND c.instant>=? AND (c.instant,c.seq)<(?,?) AND c.seq<=?
  ORDER BY c.instant DESC,c.seq DESC LIMIT ?`
const edgeJoin=`LEFT JOIN available e ON e.id=t.via
  LEFT JOIN links l ON l.object_id=t.via AND l.version=e.version
  LEFT JOIN available p ON p.id=l.proof`
const live=`(t.via IS NULL OR (l.current=1 AND l.state='active' AND ${currentProof}
    AND (l.valid_until IS NULL OR l.valid_until>?)))`
export const byTopicSQL=`SELECT t.instant AS stamp,t.head,o.uid,o.version,
  (o.head=t.head AND ${live}) AS valid
  FROM topic_entries t INDEXED BY topic_time CROSS JOIN available o ON o.id=t.member
  ${edgeJoin}
  WHERE t.topic=? AND t.domain=? AND t.instant>=? AND (t.instant,t.head)<(?,?) AND t.head<=?
  ORDER BY t.instant DESC,t.head DESC LIMIT ?`
const sparseSQL=`SELECT c.instant AS stamp,c.seq AS head,o.uid,o.version,
  (? IS NULL OR (t.member IS NOT NULL AND ${live})) AS valid
  FROM json_each(?) hit CROSS JOIN changes c ON c.seq=hit.value
  CROSS JOIN available o ON o.id=c.object_id AND o.head=c.seq
  LEFT JOIN topic_entries t ON t.topic=? AND t.member=o.id AND t.head=c.seq
  ${edgeJoin}
  WHERE c.domain=? AND c.instant>=? AND (c.instant,c.seq)<(?,?)
  ORDER BY c.instant DESC,c.seq DESC`

function filterRange(sql,rows,match) {
  if(!rows.length) return rows
  const heads=rows.map(r=>r.head)
  const min=Math.min(...heads),max=Math.max(...heads)
  if(max-min<4096) {
    const candidates=sql('SELECT rowid AS head FROM terms WHERE terms MATCH ? AND rowid BETWEEN ? AND ?')
      .all(match,min,max)
    const hits=new Set(candidates.map(c=>c.head))
    return rows.filter(r=>hits.has(r.head))
  }
  // Avoid traversing unrelated years when a narrow topic has widely spaced updates.
  const exists=sql('SELECT rowid FROM terms WHERE terms MATCH ? AND rowid=?')
  return rows.filter(r=>exists.get(match,r.head))
}

export function timeline({sql,view,transaction},catalog) {
  function browse(input) {
    const q=query.parse(input)
    const from=q.from?Date.parse(q.from):Number.MIN_SAFE_INTEGER
    const until=q.until?Date.parse(q.until):Number.MAX_SAFE_INTEGER
    if(from>=until) throw Error('INVALID_RANGE')
    const signature=createHash('sha256').update(JSON.stringify([q.kind,q.topic,q.text,from,until])).digest('hex')
    const cursor=q.cursor
    if(cursor && (cursor.signature!==signature || cursor.stamp<from || cursor.stamp>=until ||
        cursor.head>cursor.ceiling)) throw Error('INVALID_CURSOR')
    return view(()=>{
      const ceiling=cursor?.ceiling??sql('SELECT coalesce(max(seq),0) n FROM changes').get().n
      const topic=q.topic?sql("SELECT id FROM available WHERE kind='learning' AND origin=?").get(q.topic)?.id:null
      if (!ceiling || (q.topic && !topic)) return {items:[],cursor:null,partial:false}
      const now=new Date().toISOString()
      const bounds=[q.kind,from,cursor?.stamp??until,cursor?.head??0]
      const match=q.text?phraseMatch(q.kind,q.text):null
      const hits=match && sql('SELECT rowid AS head FROM terms WHERE terms MATCH ? AND rowid<=? ORDER BY rowid DESC LIMIT ?')
        .all(match,ceiling,sparseLimit+1)
      const sparse=hits && hits.length<=sparseLimit
      const batch=sparse
        ? sql(sparseSQL).all(topic,now,JSON.stringify(hits.map(h=>h.head)),topic,...bounds)
        : topic?sql(byTopicSQL).all(now,topic,...bounds,ceiling,candidateLimit+1)
          : sql(byTimeSQL).all(...bounds,ceiling,candidateLimit+1)
      const more=batch.length>candidateLimit
      const candidates=batch.slice(0,candidateLimit)
      let rows=candidates.filter(r=>r.valid && r.head<=ceiling)
      if (match && !sparse) rows=filterRange(sql,rows,match)
      const items=rows.slice(0,q.limit).map(r=>({uid:r.uid,version:r.version,kind:q.kind,
        head:r.head,recordedAt:new Date(r.stamp).toISOString()}))
      const partial=more && rows.length<=q.limit
      const last=rows.length>q.limit?rows[q.limit-1]:partial?candidates.at(-1):null
      return {items,partial,cursor:last?{stamp:last.stamp,head:last.head,ceiling,signature}:null}
    })
  }
  function rebuildTopics() {
    return transaction(()=>{
      sql('DELETE FROM topic_entries').run()
      return sql('INSERT INTO topic_entries SELECT * FROM topic_projection').run().changes
    })
  }
  return {browse,rebuildTopics}
}
