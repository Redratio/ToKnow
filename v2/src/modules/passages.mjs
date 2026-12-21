import { z } from 'zod'
import { learningText } from './learning.mjs'

const kinds={user:'turn',assistant:'turn',progress:'learning',body:'resource'}
const part=z.enum(Object.keys(kinds))
const natural=z.number().int().nonnegative().safe()
const radius=natural.max(256).default(64)
const reference=z.object({
  uid:z.string().uuid(),version:natural.positive(),part,offset:natural,
  quote:z.string().min(1).max(1000).refine(s=>s.isWellFormed()),radius
}).strict()
const searchInput=z.object({
  part,text:z.string().trim().min(1).max(256).refine(s=>s.isWellFormed()),radius,
  from:z.string().optional(),until:z.string().optional(),topic:z.string().optional(),
  limit:natural.positive().max(20).default(10),
  cursor:z.object({part,position:z.object({}).passthrough()}).strict().optional()
}).strict()

export function sourceText(sql,obj,version,part) {
  if(obj.kind==='turn' && (part==='user'||part==='assistant') && version===1) {
    const row=sql('SELECT user_text,assistant_text FROM transcripts WHERE source_id=?').get(obj.origin)
    return part==='user'?row?.user_text:row?.assistant_text
  }
  if(obj.kind==='resource' && part==='body')
    return sql('SELECT body FROM resources WHERE object_id=? AND version=?').get(obj.id,version)?.body
  if(obj.kind==='learning' && part==='progress') {
    const r=sql('SELECT payload FROM revisions WHERE topic=? AND version=?').get(obj.origin,version)
    if(r) return learningText(JSON.parse(r.payload))
    return
  }
  throw Error('INVALID_EVIDENCE_PART')
}

function excerpt(text,ref,radius) {
  const end=ref.offset+ref.quote.length
  let left=Math.max(0,ref.offset-radius),right=Math.min(text.length,end+radius)
  // Stay on Unicode scalar boundaries, even when a radius splits an emoji.
  if(left>0 && /[\uDC00-\uDFFF]/.test(text[left])) left--
  if(right<text.length && /[\uDC00-\uDFFF]/.test(text[right])) right++
  return {reference:ref,before:text.slice(left,ref.offset),after:text.slice(end,right),
    clippedStart:left>0,clippedEnd:right<text.length}
}

// Owner only. FTS suggests documents, but only literal text in the specified role
// can become a quote. A normalized hit or a title alone is not evidence.
export function passages({sql,view},catalog,timeline) {
  function read(input) {
    const {radius,...ref}=reference.parse(input)
    return view(()=>{
      const obj=catalog.byId(ref.uid)
      if(!obj || !sql("SELECT 1 FROM available WHERE id=?").get(obj.id) || obj.kind!==kinds[ref.part] || ref.version>obj.version) return
      const text=sourceText(sql,obj,ref.version,ref.part)
      if(!text?.startsWith(ref.quote,ref.offset)) return
      return {...excerpt(text,ref,radius),current:obj.version===ref.version}
    })
  }
  function search(input) {
    const {part,text,radius,cursor,...filter}=searchInput.parse(input)
    if(cursor && cursor.part!==part) throw Error('INVALID_CURSOR')
    return view(()=>{
      const page=timeline.browse({...filter,kind:kinds[part],text,cursor:cursor?.position})
      const items=[]
      for(const hit of page.items) {
        const obj=catalog.byId(hit.uid)
        const body=sourceText(sql,obj,hit.version,part)
        if(body===undefined) throw Error('MISSING_EVIDENCE')
        const offset=body.indexOf(text)
        if(offset===-1) continue
        const ref={uid:hit.uid,version:hit.version,part,quote:text,offset}
        items.push({...excerpt(body,ref,radius),recordedAt:hit.recordedAt})
      }
      return {items,cursor:page.cursor?{part,position:page.cursor}:null,
        partial:!!page.cursor && (page.partial || items.length<filter.limit)}
    })
  }
  return {read,search}
}
