import {bookToken} from './chapters.mjs'
import {nameKey,terms} from '../core/index.mjs'

// FTS retrieves bounded candidates. Rerank locally, without treating overlap as correctness.
function grams(text) {
  const out=new Set()
  for(const word of nameKey(text).match(/[\p{L}\p{N}]+/gu)??[]) {
    const chars=Array.from(word)
    for(let i=1;i<chars.length;i++) out.add(chars[i-1]+chars[i])
  }
  return [...out]
}
function sample(items,n) {
  if(items.length<=n) return items
  return Array.from({length:n},(_,i)=>items[Math.floor(i*(items.length-1)/(n-1))])
}
function windowAt(text,at) {
  let left=Math.max(0,at-65)
  if(/[\uDC00-\uDFFF]/.test(text[left])) left--
  let end=left+210
  if(/[\uDC00-\uDFFF]/.test(text[end])) end--
  return {left,excerpt:text.slice(left,end)}
}
export function replacements(sql,r,original,chunk,read) {
  const {quote,offset,uid,heading}=original
  const pos=offset-r.base
  const nearby=chunk.slice(Math.max(0,pos-100),pos+quote.length+100)
  const keys=grams(quote),context=grams(nearby)
  const seeds=new Set([...sample(keys,5),...sample(context,4)])
  const rows=new Map()
  const lookup=sql('SELECT ordinal,heading,page,start,byte_start,bytes FROM book_sections WHERE object_id=? AND version=? AND ordinal=?')
  if(r.candidate) rows.set(r.candidate,lookup.get(r.book,r.checked,r.candidate))
  const query=sql('SELECT s.ordinal,s.heading,s.page,s.start,s.byte_start,s.bytes FROM book_fts CROSS JOIN book_sections s ON s.id=book_fts.rowid WHERE book_fts MATCH ? AND s.object_id=? AND s.version=? ORDER BY book_fts.rowid LIMIT 8')
  const search=text=>{
    const match='scope:'+bookToken(r.book)+' AND words:"'+terms(text).replaceAll('"','""')+'"'
    for(const row of query.iterate(match,r.book,r.checked)) rows.set(row.ordinal,row)
  }
  if(/[\p{L}\p{N}]/u.test(quote) && quote.length>1) search(quote)
  for(const seed of seeds) search(seed)
  const ranked=[]
  for(const row of rows.values()) {
    const text=read(row),at=text.indexOf(quote)
    const tokens=new Set(grams(text))
    const hits=keys.filter(x=>tokens.has(x)),around=context.filter(x=>tokens.has(x))
    const same=!!heading && heading===row.heading
    if(at<0 && !same && hits.length<2 && around.length<4) continue
    const score=(at>=0?10:0)+(same?1:0)+4*hits.length/(keys.length||1)+2*around.length/(context.length||1)
    const anchor=at>=0?at:Math.max(0,nameKey(text).indexOf(hits[0]??around[0]??''))
    const {left,excerpt}=windowAt(text,anchor)
    ranked.push({score,uid,version:r.checked,section:row.ordinal,page:row.page,heading:row.heading,
      offset:row.start+left,excerpt,match:at>=0?'literal':same?'heading':'overlap'})
  }
  return ranked.sort((a,b)=>b.score-a.score||a.section-b.section).slice(0,3).map(({score,...x})=>x)
}
