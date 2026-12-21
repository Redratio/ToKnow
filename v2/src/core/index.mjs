import { z } from 'zod'

// Han characters become adjacent tokens. FTS phrase positions retain their order.
// Punctuation internal to programming identifiers is handled by the tokenizer.
export function terms(text) {
  return text.normalize('NFKC').replace(/\p{Script=Han}/gu,' $& ')
}
export const nameKey=text=>text.normalize('NFKC').trim().toLowerCase()
export function phraseMatch(domain,text) {
  return 'domain:'+domain+' AND words:"'+terms(text).replaceAll('"','""')+'"'
}
const limit=z.number().int().min(1).max(100).default(20)
const before=z.number().int().positive().safe().default(Number.MAX_SAFE_INTEGER)
const kind=z.enum(['learning','turn','resource','daily'])
const page=z.object({kind,before,limit}).strict()
const searchInput=page.extend({text:z.string().trim().min(1).max(256)})
export const feedSQL='SELECT uid,kind,version,head FROM available WHERE kind=? AND head<? ORDER BY head DESC LIMIT ?'
export const searchSQL=`SELECT o.uid,o.kind,o.version,o.head
  FROM terms CROSS JOIN changes c ON c.seq=terms.rowid
  CROSS JOIN available o ON o.id=c.object_id AND o.head=c.seq
  WHERE terms MATCH ? AND terms.rowid<? AND o.kind=?
  ORDER BY terms.rowid DESC LIMIT ?`
function result(rows,limit) {
  return {items:rows.slice(0,limit),before:rows.length>limit?rows[limit-1].head:null}
}
export function queries({sql}) {
  function recent(input) {
    const q=page.parse(input)
    return result(sql(feedSQL).all(q.kind,q.before,q.limit+1),q.limit)
  }
  function search(input) {
    const q=searchInput.parse(input)
    const match=phraseMatch(q.kind,q.text)
    return result(sql(searchSQL).all(match,q.before,q.kind,q.limit+1),q.limit)
  }
  function resolveAlias(name) {
    return sql(`SELECT o.uid,o.kind,o.version FROM aliases a JOIN available o ON o.id=a.object_id
      WHERE a.name=? ORDER BY a.object_id LIMIT 21`).all(nameKey(z.string().min(1).max(256).parse(name)))
  }
  return {recent,search,resolveAlias}
}
