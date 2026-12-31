import {createHash} from 'node:crypto'
import {terms,nameKey} from '../core/index.mjs'

export const hash=text=>createHash('sha256').update(text).digest('hex')
export const topicToken=topic=>'t'+hash(nameKey(topic))
export const bookToken=id=>'b'+id

function heading(line) {
  const s=line.trim()
  if(!s || s.length>96 || /[。；！？]|(?:\.{3,}|…{2,})\s*\d+$/.test(s)) return
  let m=/^(#{1,6})\s+(.+)$/.exec(s)
  if(m) return [m[1].length,m[2]]
  m=/^第[零〇一二三四五六七八九十百千两\d]+(章|节|篇|部分)/.exec(s)
  if(m) return [m[1]==='节'?2:1,s]
  m=/^(\d+(?:\.\d+){1,4})\s+\S/.exec(s)
  if(m) return [m[1].split('.').length,s]
}

// Keep exact UTF-16 offsets for evidence and UTF-8 offsets for SQLite BLOB slices.
export function* sections(text,paged) {
  const path=[]
  let page=paged?1:null,base=0,byteStart=0,start=0,ordinal=0,outline=true
  function* flush(stop) {
    while(start<stop) {
      let end=Math.min(start+1600,stop)
      if(end<stop) {
        const newline=start+text.slice(start,end).lastIndexOf('\n')
        if(newline>start+900) end=newline+1
        if(/[\uDC00-\uDFFF]/.test(text[end])) end--
      }
      const chunk=text.slice(start,end),bytes=Buffer.byteLength(chunk)
      if(chunk.trim()) {
        yield {ordinal:++ordinal,heading:path.filter(Boolean).join(' / '),page,
          start,stop:end,byteStart,bytes,chunk,outline:Number(outline||!path.length)}
        outline=false
      }
      start=end
      byteStart+=bytes
    }
  }
  for(const match of text.matchAll(/[^\n\f]*[\n\f]|[^\n\f]+$/gu)) {
    const line=match[0],title=heading(line)
    if(title) {
      yield* flush(match.index)
      path.length=title[0]-1
      path.push(title[1])
      outline=true
    }
    base=match.index+line.length
    if(line.endsWith('\f')) {
      yield* flush(base)
      if(paged) page++
    }
  }
  yield* flush(base)
}

function* postings(text,paged){
  for(const part of sections(text,paged)){
    if(part.ordinal>50000)throw Error('TOO_MANY_SECTIONS')
    const {chunk,...position}=part
    yield {...position,words:terms(part.heading+'\n'+chunk)}
  }
}

// Private desktop import path. Only the parser worker produces this data.
// Do not accept prepared indexes in the book schema or over HTTP.
export function prepareIndex(text,paged){
  if(text.length>8000000)throw Error('INVALID_BOOK_FILE')
  return {digest:hash(text),paged,rows:Array.from(postings(text,paged))}
}

export function indexBook(sql,id,version,text,topics,paged,prepared) {
  const scope=[bookToken(id),...topics.map(topicToken)].join(' ')
  const insert=sql('INSERT INTO book_sections(object_id,version,ordinal,heading,page,start,stop,byte_start,bytes,outline) VALUES(?,?,?,?,?,?,?,?,?,?)')
  const posting=sql('INSERT INTO book_fts(rowid,scope,words) VALUES(?,?,?)')
  let count=0
  for(const part of prepared??postings(text,paged)) {
    const {ordinal,heading,page,start,stop,byteStart,bytes,words}=part
    const row=insert.run(id,version,ordinal,heading,page,start,stop,byteStart,bytes,part.outline)
    posting.run(row.lastInsertRowid,scope,words)
    if(++count>50000) throw Error('TOO_MANY_SECTIONS')
  }
  if(!count) throw Error('EMPTY_BOOK')
  return count
}

export function rebuildBooks(sql,recheck) {
  sql("INSERT INTO book_fts(book_fts) VALUES('delete-all')").run()
  const post=sql('INSERT INTO book_fts(rowid,scope,words) VALUES(?,?,?)')
  for(const row of sql('SELECT b.object_id,b.version,r.body FROM books b JOIN objects o ON o.id=b.object_id AND o.version=b.version JOIN resources r ON r.object_id=b.object_id AND r.version=b.version').iterate()) {
    const args=[row.object_id,row.version]
    const topics=sql('SELECT topic FROM book_topics WHERE object_id=? AND version=?').all(...args)
    const scope=[bookToken(row.object_id),...topics.map(t=>topicToken(t.topic))].join(' ')
    for(const s of sql('SELECT id,heading,start,stop FROM book_sections WHERE object_id=? AND version=?').iterate(...args))
      post.run(s.id,scope,terms(s.heading+'\n'+row.body.slice(s.start,s.stop)))
    recheck?.(sql,row.object_id,row.version,row.body)
  }
}
