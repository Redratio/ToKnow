import {hash} from './chapters.mjs'

export function storePages(sql,id,version,pages) {
  const put=sql('INSERT INTO book_pages VALUES(?,?,?,?,?)')
  const image=sql('INSERT OR IGNORE INTO page_images VALUES(?,?)')
  pages.forEach(({digest,bytes},i)=>{
    if(bytes) {
      if(hash(bytes)!==digest || bytes.toString('hex',0,8)!=='89504e470d0a1a0a') throw Error('BAD_PAGE')
      image.run(digest,bytes)
    }
    put.run(id,version,i+1,digest,bytes?digest:null)
  })
}

export function visualStatus(sql,r,oldPage,newPage) {
  if(!oldPage && !newPage) return
  const lookup=sql('SELECT digest,image IS NOT NULL AS available FROM book_pages WHERE book=? AND edition=? AND page=?')
  const a=lookup.get(r.book,r.edition,oldPage??null),b=lookup.get(r.book,r.checked,newPage??null)
  if(!a && !b) {
    const meta=sql("SELECT json_extract(metadata,'$.fileHash') AS file FROM books WHERE object_id=? AND version=?")
    const old=meta.get(r.book,r.edition)?.file,latest=meta.get(r.book,r.checked)?.file
    if(!old && !latest) return
    if(old && old===latest) return {status:'identicalFile',canRead:false}
  }
  return {status:!a || !b?'unknown':a.digest===b.digest?'same':'changed',canRead:!!(a?.available && b?.available)}
}
