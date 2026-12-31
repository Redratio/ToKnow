import {z} from 'zod'
import {terms} from '../core/index.mjs'
import {containsSecret,likelySensitive,recordingIntent} from '../core/privacy.mjs'
import {hash,topicToken,bookToken,indexBook} from './chapters.mjs'
import {compareEdition} from './citations.mjs'
import {storePages} from './figures.mjs'

const safe=s=>s.isWellFormed() && !containsSecret(s) && !likelySensitive(s) && !/[\p{Cc}\p{Cf}]/u.test(s)
const label=z.string().trim().min(1).max(180).refine(safe)
const topic=z.string().trim().min(1).max(120).refine(s=>safe(s)&&recordingIntent(s)==='normal')
const n=z.number().int().positive().safe()
const uid=z.string().uuid()
export const materialQuery=z.object({topic,uid:uid.optional(),text:label.optional(),page:n.optional(),
  before:n.optional(),after:n.optional(),limit:n.max(8).default(4)}).strict()
export const materialRef=z.object({topic,uid,version:n,section:n,offset:z.number().int().nonnegative().safe().optional()}).strict()
const book=z.object({
  key:label,updates:uid.optional(),title:label,source:label,author:label.optional(),edition:label.optional(),
  format:z.enum(['pdf','markdown','text']),category:z.enum(['textbook','official','notes','exercise','other']).default('other'),
  rights:label.default('未核验'),topics:z.array(topic).min(1).max(12),
  expectedVersion:z.number().int().nonnegative().safe().default(0),share:z.boolean().default(false),
  fileHash:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  sharePages:z.boolean().optional(),
  pages:z.array(z.object({digest:z.string().regex(/^[a-f0-9]{64}$/),bytes:z.instanceof(Buffer).optional()}).strict()).min(1).max(50000).optional(),
  body:z.string().min(1).max(8000000).refine(s=>s.isWellFormed()&&!s.includes('\0'))
}).strict()
const skipped={status:'skipped'}
const cols='o.uid,o.id,o.version AS latest,b.version,b.metadata,b.digest,b.shared,h.occurred AS imported'
const joins='JOIN available o ON o.id=b.object_id AND o.kind=\'resource\' JOIN changes h ON h.object_id=b.object_id AND h.version=b.version'
const sectionCols='s.ordinal AS section,s.heading,s.page,s.start,s.stop,s.byte_start,s.bytes'
function describe(row) {
  return {uid:row.uid,version:row.version,current:row.version===row.latest,...JSON.parse(row.metadata),
    digest:row.digest,imported:row.imported}
}
function snippet(sql,row,offset,length,original) {
  const {id,version,start,stop,section,page,heading}=row
  const chunk=original??Buffer.from(sql('SELECT substr(CAST(body AS BLOB),?,?) AS chunk FROM resources WHERE object_id=? AND version=?')
    .get(row.byte_start+1,row.bytes,id,version).chunk).toString('utf8')
  if(chunk.length!==stop-start) throw Error('INVALID_SECTION')
  let left=offset-start
  if(left<0 || left>=chunk.length || /[\uDC00-\uDFFF]/.test(chunk[left])) return
  let right=Math.min(left+length,chunk.length)
  if(right<chunk.length && /[\uDC00-\uDFFF]/.test(chunk[right])) right--
  return {...describe(row),section,page,heading,offset,quote:chunk.slice(left,right),
    nextOffset:right<chunk.length?start+right:null}
}

export function library({sql,transaction,view},catalog,policy,progress,readCold) {
  function put(input,original,prepared,valid) {
    const {key,updates,body,share,expectedVersion,topics,pages,sharePages,...meta}=book.parse(input)
    if(original!==undefined&&(!Buffer.isBuffer(original)||hash(original)!==meta.fileHash))return skipped
    function retain(id,version){
      if(!original)return
      sql('DELETE FROM cold_refs WHERE book=? AND edition=?').run(id,version)
      // Incoming bytes were verified above. Reimport can replace a corrupt
      // local copy of this exact file without changing editions or grants.
      sql(`INSERT INTO originals(digest,bytes) VALUES(?,?)
        ON CONFLICT(digest) DO UPDATE SET bytes=excluded.bytes
        WHERE originals.bytes<>excluded.bytes`).run(meta.fileHash,original)
      sql('INSERT OR IGNORE INTO book_originals VALUES(?,?,?)').run(id,version,meta.fileHash)
    }
    if(sharePages && (!share || !pages) || pages && (meta.format!=='pdf' ||
        pages.some(p=>!!p.bytes!==!!sharePages))) return skipped
    if(pages) Object.assign(meta,{pageCount:pages.length,sharePages:!!sharePages,pageDigest:hash(pages.map(p=>p.digest).join(''))})
    if(!body.trim() || containsSecret(body) || (share && likelySensitive(body))) return skipped
    if(share && Object.values(meta).some(v=>/^(?:[a-z]:[\\/]|\\\\|\/|file:)/i.test(v))) return skipped
    const digest=hash(body),metadata=JSON.stringify(meta)
    return transaction(()=>{
      if(valid&&!valid())return {status:'stale'}
      if(policy.guard.paused()) return skipped
      const target=updates?catalog.byId(updates):undefined
      if(updates && (target?.kind!=='resource' || !expectedVersion)) return skipped
      const origin=target?.origin??'book:'+hash(key)
      if(policy.guard.paused() || !policy.canStore('resource',origin)) return skipped
      const old=catalog.find('resource',origin)
      const labels=target?sql('SELECT topic FROM book_topics WHERE object_id=? AND version=? ORDER BY topic')
        .all(target.id,target.version).map(t=>t.topic):[...new Set(topics)].sort()
      if(target && (!topics.every(t=>labels.includes(t)) || target.version!==expectedVersion)) return {status:'conflict'}
      const fingerprint=hash(JSON.stringify([digest,metadata,labels,share]))
      if(old) {
        const row=sql('SELECT fingerprint FROM books WHERE object_id=? AND version=?').get(old.id,old.version)
        if(!row || !policy.guard.permitted(old.id,undefined,'reference')) return skipped
        if(row.fingerprint===fingerprint){
          retain(old.id,old.version)
          return {status:'duplicate',uid:old.uid,version:old.version}
        }
      }
      if((old?.version??0)!==expectedVersion) return {status:'conflict',version:old?.version??0}
      if(old) sql('DELETE FROM book_fts WHERE rowid IN (SELECT id FROM book_sections WHERE object_id=? AND version=?)').run(old.id,old.version)
      const version=expectedVersion+1
      const {id,uid}=catalog.publish({kind:'resource',origin,version,source:meta.source,
        action:'resource.imported',text:meta.title,alias:meta.title})
      sql('INSERT INTO resources VALUES(?,?,?,?)').run(id,version,meta.title,body)
      sql('INSERT INTO books VALUES(?,?,?,?,?,?)').run(id,version,metadata,digest,fingerprint,Number(share))
      retain(id,version)
      if(pages) storePages(sql,id,version,pages)
      for(const t of labels) sql('INSERT INTO book_topics VALUES(?,?,?)').run(id,version,t)
      const paged=meta.format==='pdf'
      const rows=prepared?.digest===digest&&prepared.paged===paged?prepared.rows:undefined
      const count=indexBook(sql,id,version,body,labels,paged,rows)
      let reviewCount=old?compareEdition(sql,id,version,body):0
      if(old) {
        // Changes in this book can invalidate a joint edit anchored in another.
        reviewCount+=sql(`SELECT count(*) AS n FROM (SELECT DISTINCT e.topic,e.progress,e.position
          FROM study_refs p JOIN exercise_edits e ON e.topic=p.topic AND e.progress=p.progress
          JOIN study_refs r ON r.topic=e.topic AND r.progress=e.progress AND r.position=e.position
          JOIN json_each(e.dependencies) dep ON json_extract(dep.value,'$.position')=p.position
          WHERE p.book=? AND e.book<>p.book AND e.bundle IS NOT NULL AND e.edition=r.checked
          AND json_extract(dep.value,'$.edition')=? AND e.revision=(SELECT MAX(d.revision) FROM citation_reviews d
            WHERE d.topic=e.topic AND d.progress=e.progress AND d.position=e.position))`).get(id,expectedVersion).n
      }
      if(old) policy.guard.bump()
      return {status:'saved',uid,version,sections:count,digest,...(old?{reviewCount}:{})}
    })
  }

  function reader({external=false,topicUid}={}) {
    function permittedTopic(q) {
      if(policy.guard.paused()) return false
      const obj=catalog.find('learning',q.topic)
      if(topicUid!==undefined && (!obj || topicUid!==obj.uid)) return false
      return !external || progress.accessible(q.topic,'external')
    }
    function allowed(r,t) {
      if(!r || !policy.guard.permitted(r.id,undefined,'reference')) return false
      if(!external) return true
      if(!r.shared || !policy.projectBook(r.uid)) return false
      return r.version===r.latest || !!sql(`SELECT shared FROM books JOIN book_topics USING(object_id,version)
        WHERE object_id=? AND version=? AND topic=?`).get(r.id,r.latest,t)?.shared
    }
    function find(input) {
      const q=materialQuery.parse(input)
      if(q.page && !q.uid) return {status:'specify_book'}
      return view(()=>{
        if(!permittedTopic(q)) return skipped
        const t=q.topic,before=q.before??Number.MAX_SAFE_INTEGER
        const outline=!!q.uid && !q.text
        if(outline?q.before:q.after) return {status:'invalid_request'}
        const obj=q.uid?catalog.byId(q.uid):undefined
        if(q.uid && obj?.kind!=='resource') return {items:[],before:null}
        let rows
        // Section IDs are allocated in ordinal order inside a single import.
        // Bound the posting scan before intersecting very common words.
        let floor,ceiling=before
        if(obj&&q.text){
          const ends=sql('SELECT (SELECT id FROM book_sections WHERE object_id=? AND version=? ORDER BY ordinal LIMIT 1) lo,'+
            '(SELECT id FROM book_sections WHERE object_id=? AND version=? ORDER BY ordinal DESC LIMIT 1) hi')
            .get(obj.id,obj.version,obj.id,obj.version)
          if(!ends.lo||before<=ends.lo)return {items:[],before:null}
          floor=ends.lo
          ceiling=Math.min(before,ends.hi+1)
        }
        const args=[t,...(obj?[obj.id]:[]),...(q.page?[q.page]:[]),...(floor?[floor]:[]),outline?(q.after??0):ceiling,41]
        const where='bt.topic=? AND b.version=o.version'+(obj?' AND b.object_id=?':'')+
          (q.page?' AND s.page=?':outline?' AND s.outline=1':'')+(external?' AND b.shared=1':'')
        if(q.text || obj) {
          const match=q.text?'scope:'+(obj?bookToken(obj.id):topicToken(t))+
            ' AND words:"'+terms(q.text).replaceAll('"','""')+'"':null
          rows=sql('SELECT '+cols+','+(outline?'s.ordinal':'s.id')+' AS cursor,'+sectionCols+' FROM '+
            (match?'book_fts CROSS JOIN book_sections s NOT INDEXED ON s.id=book_fts.rowid ':'book_sections s ')+
            'JOIN books b ON b.object_id=s.object_id AND b.version=s.version JOIN book_topics bt ON bt.object_id=b.object_id AND bt.version=b.version '+
            joins+' WHERE '+(match?'book_fts MATCH ? AND ':'')+where+
            (floor?' AND book_fts.rowid>=?':'')+
            (match?' AND book_fts.rowid<? ORDER BY book_fts.rowid DESC LIMIT ?':' AND s.ordinal>? ORDER BY s.ordinal LIMIT ?'))
            .all(...(match?[match]:[]),...args)
        } else {
          rows=sql('SELECT '+cols+',b.object_id AS cursor FROM book_topics bt JOIN books b ON b.object_id=bt.object_id AND b.version=bt.version '+
            joins+' WHERE '+where+' AND bt.object_id<? ORDER BY bt.object_id DESC LIMIT ?').all(...args)
        }
        const items=[]
        let cursor=null
        for(const r of rows.slice(0,40)) {
          cursor=r.cursor
          if(!allowed(r,t)) continue
          if(!q.text) items.push({...describe(r),...(obj?{section:r.section,heading:r.heading,page:r.page,offset:r.start}:{})})
          else {
            const chunk=snippet(sql,r,r.start,1600)
            const pos=chunk.quote.indexOf(q.text)
            let left=Math.max(0,pos-70)
            if(/[\uDC00-\uDFFF]/.test(chunk.quote[left])) left--
            const hit=snippet(sql,r,r.start+left,280,chunk.quote)
            if(hit) items.push({...hit,match:pos>=0?'literal':r.heading.includes(q.text)?'heading':'indexed'})
          }
          if(items.length===q.limit) break
        }
        return {items,[outline?'after':'before']:rows.length && cursor!==rows.at(-1).cursor?cursor:null}
      })
    }
    function read(input) {
      const q=materialRef.parse(input)
      return view(()=>{
        if(!permittedTopic(q)) return skipped
        const row=sql('SELECT '+cols+','+sectionCols+' FROM books b '+joins+
          ' JOIN book_sections s ON s.object_id=b.object_id AND s.version=b.version JOIN book_topics bt ON bt.object_id=b.object_id AND bt.version=b.version '+
          'WHERE o.uid=? AND b.version=? AND bt.topic=? AND s.ordinal=?').get(q.uid,q.version,q.topic,q.section)
        if(!allowed(row,q.topic)) return skipped
        const hit=snippet(sql,row,q.offset??row.start,800)
        if(!hit) return {status:'invalid_offset'}
        const next=sql('SELECT ordinal FROM book_sections WHERE object_id=? AND version=? AND ordinal=?')
          .get(row.id,q.version,q.section+1)
        return {...hit,nextSection:next?.ordinal??null}
      })
    }
    function figure(input) {
      const q=materialRef.parse(input)
      return view(()=>{
        const section=read(q)
        if(!section.page || !section.sharePages) return skipped
        const row=sql(`SELECT i.digest,i.bytes FROM objects o JOIN book_pages p ON p.book=o.id
          JOIN page_images i ON i.digest=p.image JOIN books b ON b.object_id=o.id AND b.version=o.version
          WHERE o.uid=? AND p.edition=? AND p.page=? AND json_extract(b.metadata,'$.sharePages')=1`)
          .get(q.uid,q.version,section.page)
        if(!row || hash(row.bytes)!==row.digest) return skipped
        return {uid:q.uid,version:q.version,section:q.section,page:section.page,digest:row.digest,bytes:row.bytes}
      })
    }
    return {find,read,figure}
  }
  // Desk-only explicit consent, scoped to a single current edition and topic.
  // Keep the original bytes, version, citations and page permissions intact.
  function allowExcerpts(input){
    const q=materialRef.parse(input)
    return transaction(()=>{
      if(!policy.projectBook(q.uid)||!progress.accessible(q.topic,'external'))return skipped
      const row=sql(`SELECT o.id,b.digest,b.metadata,r.body FROM available o
        JOIN books b ON b.object_id=o.id AND b.version=o.version
        JOIN resources r ON r.object_id=o.id AND r.version=o.version
        JOIN book_topics t ON t.object_id=o.id AND t.version=o.version
        WHERE o.uid=? AND o.version=? AND t.topic=? AND b.shared=0
          AND (SELECT count(*) FROM book_topics WHERE object_id=o.id AND version=o.version)=1`).get(q.uid,q.version,q.topic)
      if(!row||!policy.guard.permitted(row.id,undefined,'reference')||!reader().read(q).quote||
        likelySensitive(row.body)||containsSecret(row.body))return skipped
      const meta=JSON.parse(row.metadata)
      if(!meta.fileHash||meta.sharePages||Object.values(meta).some(v=>/^(?:[a-z]:[\\/]|\\\\|\/|file:)/i.test(v)))return skipped
      const fingerprint=hash(JSON.stringify([row.digest,row.metadata,[q.topic],true]))
      sql('UPDATE books SET shared=1,fingerprint=? WHERE object_id=? AND version=?').run(fingerprint,row.id,q.version)
      policy.guard.bump()
      return {status:'saved'}
    })
  }
  const local=reader()
  function original(input){
    return view(()=>{
      const item=local.read(input)
      if(!item.quote||!item.fileHash)return skipped
      const row=sql('SELECT f.bytes FROM objects o JOIN book_originals a ON a.book=o.id JOIN originals f ON f.digest=a.digest WHERE o.uid=? AND a.edition=? AND a.digest=?')
        .get(item.uid,item.version,item.fileHash)
      const cold=!row&&sql('SELECT 1 FROM cold_refs a JOIN objects o ON o.id=a.book WHERE o.uid=? AND a.edition=? AND a.digest=?')
        .get(item.uid,item.version,item.fileHash)
      if(!row&&!cold)return skipped
      let bytes=row?.bytes
      if(cold){
        try{bytes=readCold(item.fileHash)}
        catch(e){return {status:e.message==='TIER_OFFLINE'?'offline':'damaged'}}
      }
      if(hash(bytes)!==item.fileHash)return {status:'damaged'}
      if(!sql('PRAGMA query_only').get().query_only){
        const now=Date.now()
        try{sql('INSERT INTO original_usage VALUES(?,?) ON CONFLICT(digest) DO UPDATE SET seen=excluded.seen WHERE seen<?')
          .run(item.fileHash,now,now-86400000)}catch{ /* Contention must not prevent reading. */ }
      }
      return {bytes:Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)}
    })
  }
  return {put,allowExcerpts,original,...local,forAssistant:scope=>reader({...scope,external:true})}
}
