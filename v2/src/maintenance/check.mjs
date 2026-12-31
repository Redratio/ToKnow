import { DatabaseSync } from 'node:sqlite'
import {validPractice,proposedCourse} from '../modules/project-practice.mjs'
import {validReady} from '../modules/project-ready.mjs'
import {validKit} from '../modules/project-kit.mjs'
import {titleOK} from '../modules/project-outputs.mjs'
import {limitsSchema} from '../modules/project-plan.mjs'
import { lstatSync } from 'node:fs'
import { applicationId,schemaVersion,wrapDatabase } from '../db/database.mjs'
import { fingerprint,imageInput } from '../images.mjs'
import { parseDeskDraft } from '../modules/desk-state.mjs'
import { decodeMessages } from '../modules/message-codec.mjs'
import { checkSchema } from './schema.mjs'
import { sourceText } from '../modules/passages.mjs'
import { hash } from '../modules/chapters.mjs'
import { contextHash } from '../modules/citations.mjs'

// No migrations, repair actions or personal content in reports.
export function readDatabase(file,{allowOlder=false}={}) {
  if (!lstatSync(file).isFile()) throw Error('NOT_A_REGULAR_FILE')
  const db=new DatabaseSync(file,{readOnly:true})
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000')
    const v=db.prepare('PRAGMA user_version').get().user_version
    if (db.prepare('PRAGMA application_id').get().application_id!==applicationId ||
        v>schemaVersion || v<(allowOlder?1:schemaVersion))
      throw Error('UNSUPPORTED_DATABASE')
    return db
  } catch (error) { db.close();throw error }
}

// Only replay payloads that identify the same revision as their storage row.
export function matchesRevision(row){
  let item
  try{item=JSON.parse(row.payload)}catch{return false}
  return item?.topic===row.topic&&item.expectedVersion===row.version-1&&
    item.requestId===row.request_id&&item.sourceId===row.source_id
}

export function checkDatabase(file) {
  const db=readDatabase(file)
  try {
    // All checks see the same snapshot, including when a writer is active.
    db.exec('BEGIN')
    return checkConnection(db)
  } finally {db.close()}
}

// The caller owns the read snapshot and may stream data after validation.
export function checkConnection(db) {
  checkSchema(db)
  if(db.prepare(`SELECT 1 FROM citation_reviews d JOIN study_refs r USING(topic,progress,position)
    LEFT JOIN books b ON b.object_id=r.book AND b.version=d.checked
    WHERE b.object_id IS NULL OR d.checked<=r.edition OR d.checked>r.checked LIMIT 1`).get())
    throw Error('INVALID_CITATION_REVIEW')
  const get=sql=>db.prepare(sql).get()
  if (get('PRAGMA integrity_check').integrity_check!=='ok') throw Error('SQLITE_INTEGRITY')
  if (get('PRAGMA foreign_key_check')) throw Error('BROKEN_REFERENCE')
  if(get(`SELECT 1 FROM project_log WHERE (progress_subject IS NOT NULL AND kind<>'dialogue')
    OR (progress_guess=1 AND instr(prompt,progress_left)=0)
    OR (progress_left IS NOT NULL AND progress_subject IS NULL)
    OR (progress_skip IS NOT NULL AND (progress_left IS NULL OR length(progress_skip)<>10)) LIMIT 1`))throw Error('INVALID_PROJECT_HANDOFF')
  if(get(`SELECT 1 FROM project_feedback f JOIN project_log l ON l.id=f.turn JOIN project_items i ON i.id=f.link
    LEFT JOIN daily_entries d ON d.object_id=i.object_id AND d.version=f.version
    WHERE l.kind<>'dialogue' OR i.project<>l.project OR i.revision<f.revision OR d.category IS NOT 'task'
      OR (f.state='done')<>d.done LIMIT 1`))throw Error('INVALID_PROJECT_FEEDBACK')
  if(get(`SELECT 1 FROM project_log l JOIN project_log c ON c.id=l.output_checked
    WHERE c.project<>l.project OR c.epoch<>l.epoch OR c.id>=l.id OR c.output_title IS NULL
    OR l.kind<>'dialogue' OR l.output_title IS NOT NULL LIMIT 1`))throw Error('INVALID_OUTPUT_CHECK')
  if(get(`SELECT 1 FROM project_log l JOIN project_log b ON b.id=l.output_base
    WHERE b.project<>l.project OR b.epoch<>l.epoch OR b.id>=l.id OR b.output_title IS NULL
    OR l.output_title IS NULL OR b.output_title=l.output_title OR b.output_state='retired' LIMIT 1`))throw Error('INVALID_OUTPUT_BASE')
  if(get(`SELECT 1 FROM project_log l LEFT JOIN project_log s ON s.id=l.output_source
    WHERE (l.output_title IS NULL)<>(l.output_source IS NULL) OR (l.output_title IS NULL)<>(l.output_state IS NULL)
    OR (l.output_title IS NOT NULL AND (l.kind<>'dialogue' OR s.kind<>'dialogue' OR s.project<>l.project
      OR s.epoch<>l.epoch OR s.id>l.id OR s.practice IS NOT NULL OR s.route IS NOT NULL)) LIMIT 1`))throw Error('INVALID_PROJECT_OUTPUT')
  for(const r of db.prepare('SELECT output_title FROM project_log WHERE output_title IS NOT NULL').iterate())
    if(!titleOK(r.output_title))throw Error('INVALID_OUTPUT_TITLE')
  for(const r of db.prepare('SELECT k.*,p.kind,c.project AS course FROM project_kits k JOIN project_nodes p ON p.id=k.project LEFT JOIN project_courses c ON c.project=k.project').iterate()){
    if(r.kind!=='project'||r.course||!validKit(r))throw Error('INVALID_PROJECT_KIT')
  }
  for(const row of db.prepare('SELECT limits FROM project_courses WHERE limits IS NOT NULL').iterate()){
    if(!limitsSchema.safeParse(JSON.parse(row.limits)).success)throw Error('INVALID_COURSE_LIMITS')
  }
  for(const row of db.prepare('SELECT subject,sources,exercise FROM project_ready').iterate()){
    if(!validReady(row))throw Error('INVALID_PROJECT_READY')
  }
  for(const row of db.prepare('SELECT route FROM project_log WHERE route IS NOT NULL').iterate()){
    if(!proposedCourse(JSON.parse(row.route)))throw Error('INVALID_PROJECT_ROUTE')
  }
  if(get(`SELECT 1 FROM project_courses c JOIN project_nodes p ON p.id=c.project
    LEFT JOIN project_log l ON l.id=c.proposal LEFT JOIN objects o ON o.id=c.source
    WHERE p.kind<>'project' OR (c.proposal IS NOT NULL AND (l.project<>c.project OR l.route IS NULL))
    OR (c.source IS NOT NULL AND (o.kind<>'learning' OR c.edition>o.version)) LIMIT 1`))throw Error('INVALID_PROJECT_COURSE')
  for(const row of db.prepare('SELECT prompt,practice FROM project_log WHERE practice IS NOT NULL').iterate()){
    if(!validPractice(row.practice,row.prompt))throw Error('INVALID_PROJECT_PRACTICE')
  }
  if(get("SELECT 1 FROM project_items i JOIN objects o ON o.id=i.object_id WHERE i.exploration=1 AND (i.enabled=0 OR o.kind<>'turn') LIMIT 1"))
    throw Error('INVALID_PROJECT_EXPLORATION')
  // Textarea offsets count UTF-16 units. SQLite length(text) counts code points.
  for(const draft of db.prepare('SELECT d.body,d.tail,p.kind FROM project_drafts d JOIN project_nodes p ON p.id=d.project').iterate()){
    if(draft.kind!=='project'||draft.body.length>16000||draft.tail>draft.body.length)
      throw Error('INVALID_PROJECT_DRAFT')
  }
  if(get("SELECT 1 FROM project_citations c JOIN project_nodes p ON p.id=c.target WHERE p.kind<>'project' LIMIT 1")||
    get("SELECT 1 FROM project_notes l JOIN project_nodes p ON p.id=l.project WHERE p.kind<>'project' LIMIT 1")||
    get("SELECT 1 FROM project_log l JOIN project_nodes p ON p.id=l.project WHERE p.kind<>'project' LIMIT 1"))
    throw Error('INVALID_PROJECT_LOG')
  if(get("SELECT 1 FROM project_items i JOIN project_nodes p ON p.id=i.project JOIN objects o ON o.id=i.object_id WHERE p.kind<>'project' OR o.kind NOT IN ('turn','learning','daily') LIMIT 1")||
    get("SELECT 1 FROM project_nodes n JOIN project_nodes w ON w.id=n.parent WHERE w.kind<>'workspace' LIMIT 1")||
    get("SELECT 1 FROM project_books l JOIN project_nodes p ON p.id=l.project WHERE p.kind<>'project' OR (l.enabled=0 AND l.excerpts=1) LIMIT 1")||
    get('SELECT 1 FROM project_reading r JOIN book_sections s ON s.object_id=r.book AND s.version=r.edition AND s.ordinal=r.section WHERE r.position<s.start OR r.position>=s.stop LIMIT 1'))
    throw Error('INVALID_PROJECT_REFERENCE')
  if(get("SELECT 1 FROM cold_refs a JOIN books b ON b.object_id=a.book AND b.version=a.edition WHERE json_extract(b.metadata,'$.fileHash') IS NOT a.digest OR EXISTS(SELECT 1 FROM book_originals h WHERE h.book=a.book AND h.edition=a.edition) LIMIT 1"))
    throw Error('INVALID_COLD_REFERENCE')
  if(get("SELECT 1 FROM book_originals a JOIN books b ON b.object_id=a.book AND b.version=a.edition WHERE json_extract(b.metadata,'$.fileHash') IS NOT a.digest LIMIT 1")||
    get('SELECT 1 FROM originals f WHERE NOT EXISTS(SELECT 1 FROM book_originals a WHERE a.digest=f.digest) LIMIT 1'))throw Error('INVALID_ORIGINAL_REFERENCE')
  for(const row of db.prepare('SELECT digest,bytes FROM originals').iterate())
    if(hash(row.bytes)!==row.digest)throw Error('INVALID_ORIGINAL_DIGEST')
  for(const p of db.prepare('SELECT digest,bytes FROM page_images').iterate())
    if(hash(p.bytes)!==p.digest) throw Error('INVALID_PAGE_DIGEST')
  if(get('SELECT 1 FROM page_images i WHERE NOT EXISTS(SELECT 1 FROM book_pages p WHERE p.image=i.digest) LIMIT 1'))
    throw Error('ORPHAN_PAGE')
  if(get(`SELECT 1 FROM book_sections s JOIN objects o ON s.object_id=o.id
    LEFT JOIN book_fts f ON f.rowid=s.id WHERE o.version=s.version AND f.rowid IS NULL LIMIT 1`) ||
    get(`SELECT 1 FROM book_fts f LEFT JOIN book_sections s ON s.id=f.rowid LEFT JOIN objects o ON s.object_id=o.id
    WHERE s.id IS NULL OR s.version<>o.version LIMIT 1`)) throw Error('BOOK_INDEX_MISMATCH')
  for(const b of db.prepare('SELECT b.*,r.body FROM books b JOIN resources r USING(object_id,version)').iterate()) {
    if(hash(b.body)!==b.digest) throw Error('BOOK_DIGEST_MISMATCH')
    const meta=JSON.parse(b.metadata)
    const pages=db.prepare('SELECT page,digest,image FROM book_pages WHERE book=? AND edition=? ORDER BY page').all(b.object_id,b.version)
    if(pages.length!==(meta.pageCount??0) || pages.some((p,i)=>p.page!==i+1 || !!p.image!==!!meta.sharePages) ||
       (pages.length && hash(pages.map(p=>p.digest).join(''))!==meta.pageDigest)) throw Error('INVALID_BOOK_PAGES')
    for(const e of db.prepare(`SELECT e.*,s.start AS base,s.stop,s.heading,r.book AS originalBook,r.role,d.checked,d.decision
      FROM exercise_edits e JOIN study_refs r USING(topic,progress,position)
      JOIN citation_reviews d ON d.topic=e.topic AND d.progress=e.progress AND d.position=e.position AND d.revision=e.revision
      JOIN book_sections s ON s.object_id=e.book AND s.version=e.edition AND s.ordinal=e.section
      WHERE e.book=? AND e.edition=?`).iterate(b.object_id,b.version)) {
      if(e.originalBook!==e.book || e.role==='concept' || e.checked!==e.edition || e.decision!=='superseded' ||
         e.start<e.base || e.start+e.length>e.stop || hash(b.body.slice(e.start,e.start+e.length))!==e.quote_hash ||
         contextHash(e.heading,b.body.slice(e.base,e.stop))!==e.context_hash) throw Error('INVALID_EXERCISE_EDIT')
      if(e.bundle || e.dependencies) {
        const pins=JSON.parse(e.dependencies)
        if(!Array.isArray(pins) || pins.length<2 || pins.length>4 || hash(JSON.stringify([e.topic,e.progress,pins]))!==e.bundle ||
          !pins.some(p=>p.position===e.position && p.revision===e.revision && p.quote_hash===e.quote_hash) ||
          pins.some(p=>!db.prepare('SELECT 1 FROM study_refs WHERE topic=? AND progress=? AND position=? AND role=? AND book=?')
            .get(e.topic,e.progress,p.position,e.role,p.book))) throw Error('INVALID_JOINT_EDIT')
      }
    }
    let count=0,stop=0,bytes=0,priorId=0
    for(const s of db.prepare('SELECT * FROM book_sections WHERE object_id=? AND version=? ORDER BY ordinal').iterate(b.object_id,b.version)) {
      const gap=b.body.slice(stop,s.start)
      bytes+=Buffer.byteLength(gap)
      if(s.id<=priorId || s.ordinal!==++count || s.start<stop || s.stop>b.body.length || gap.trim() || s.byte_start!==bytes ||
        Buffer.byteLength(b.body.slice(s.start,s.stop))!==s.bytes) throw Error('BOOK_SECTION_MISMATCH')
      bytes+=s.bytes
      priorId=s.id
      stop=s.stop
    }
    if(!count || b.body.slice(stop).trim()) throw Error('BOOK_SECTION_MISMATCH')
    for(const r of db.prepare(`SELECT r.*,s.heading,s.start AS base,s.stop,o.version AS latest
      FROM study_refs r JOIN book_sections s ON s.object_id=r.book AND s.version=r.edition AND s.ordinal=r.section
      JOIN objects o ON o.id=r.book WHERE r.book=? AND r.edition=?`).iterate(b.object_id,b.version)) {
      if(r.start<r.base || r.start+r.length>r.stop || r.checked!==r.latest ||
        hash(b.body.slice(r.start,r.start+r.length))!==r.quote_hash ||
        contextHash(r.heading,b.body.slice(r.base,r.stop))!==r.context_hash) throw Error('INVALID_STUDY_SOURCE')
    }
    for(const r of db.prepare(`SELECT r.*,s.start AS base,s.stop,s.heading FROM study_refs r
      LEFT JOIN book_sections s ON s.object_id=r.book AND s.version=r.checked AND s.ordinal=r.candidate
      WHERE r.book=? AND r.checked=?`).iterate(b.object_id,b.version)) {
      if(r.candidate!==null && r.base===null) throw Error('INVALID_STUDY_TARGET')
      const matched=['current','moved','unchanged'].includes(r.outcome)
      if(matched!==(r.candidate_start!==null) || (matched && (r.candidate===null || r.candidate_start<r.base ||
        r.candidate_start+r.length>r.stop || contextHash(r.heading,b.body.slice(r.base,r.stop))!==r.context_hash ||
        hash(b.body.slice(r.candidate_start,r.candidate_start+r.length))!==r.quote_hash))) throw Error('INVALID_STUDY_MATCH')
    }
  }
  if(get(`SELECT 1 FROM daily_entries d LEFT JOIN reminders r ON d.object_id=r.object_id
      WHERE d.current=1 AND ((d.remindAt IS NULL)<>(r.object_id IS NULL)
      OR (r.object_id IS NOT NULL AND (d.done OR d.category<>'task'
      OR (r.sent IS NULL)=(r.wake IS NULL)))) LIMIT 1`) ||
    get(`SELECT 1 FROM reminders r WHERE NOT EXISTS(SELECT 1 FROM daily_entries d
      WHERE d.object_id=r.object_id AND d.current=1) LIMIT 1`)) throw Error('BROKEN_REMINDER')
  if(get(`SELECT 1 FROM chronology x JOIN objects o ON o.id=x.object_id
      LEFT JOIN event_times t ON t.object_id=x.object_id AND t.version=o.version AND t.current=1
      WHERE x.head<>o.head OR x.domain<>o.kind OR t.happened IS NULL OR t.happened<>x.stamp LIMIT 1`) ||
     get(`SELECT 1 FROM event_times t JOIN objects o ON o.id=t.object_id AND o.version=t.version
       LEFT JOIN chronology x ON x.object_id=o.id WHERE t.current=1 AND x.head IS NULL LIMIT 1`))
    throw Error('BROKEN_CHRONOLOGY')
  if(get(`SELECT 1 FROM withdrawals w WHERE NOT EXISTS
      (SELECT 1 FROM hidden h WHERE h.object_id=w.object_id AND h.root=w.object_id) LIMIT 1`))
    throw Error('BROKEN_WITHDRAWAL')
  if (get(`SELECT 1 FROM objects o LEFT JOIN changes c ON c.seq=o.head
     WHERE c.seq IS NULL OR o.id<>c.object_id OR o.version<>c.version LIMIT 1`))
    throw Error('BROKEN_HEAD')
  // The current version alone cannot tell us whether an older, cited revision disappeared.
  if (get(`SELECT 1 FROM changes c JOIN objects o ON o.id=c.object_id
     WHERE c.version>o.version OR c.version<1 OR c.domain<>o.kind OR c.instant IS NULL OR
     (c.version>1 AND NOT EXISTS (SELECT 1 FROM changes prev
      WHERE prev.object_id=c.object_id AND prev.version=c.version-1 AND prev.seq<c.seq)) LIMIT 1`))
    throw Error('BROKEN_HISTORY')
  if (get(`SELECT 1 FROM links l JOIN objects o ON l.object_id=o.id
     WHERE (l.version=o.version)<>l.current LIMIT 1`)) throw Error('BROKEN_LINK')
  if (get(`SELECT 1 FROM claims q JOIN objects o ON q.object_id=o.id
     WHERE (q.version=o.version)<>q.current OR NOT EXISTS (
      SELECT 1 FROM claim_evidence p WHERE p.claim_id=q.object_id
        AND p.claim_version=q.version AND p.stance='supports'
     ) LIMIT 1`)) throw Error('BROKEN_CLAIM')
  const {sql}=wrapDatabase(db)
  // Offsets use UTF-16 code units, not SQLite length() or byte counts.
  for (const e of db.prepare(`SELECT o.id,o.kind,o.origin,p.source_version AS version,
      p.part,p.start_offset AS start,p.end_offset AS end FROM claim_evidence p
      JOIN objects o ON o.id=p.source_id`).iterate()) {
    const text=sourceText(sql,e,e.version,e.part)
    if(text===undefined || e.end>text.length || !text.slice(e.start,e.end).trim() ||
        !text.slice(e.start,e.end).isWellFormed()) throw Error('BROKEN_QUOTE')
  }
  for(const row of db.prepare('SELECT topic,version,request_id,source_id,payload FROM revisions').iterate())
    if(!matchesRevision(row))throw Error('INVALID_REVISION_PAYLOAD')
  if (get(`SELECT 1 FROM learning_receipts b JOIN revisions r ON r.seq=b.revision
      WHERE r.request_id<>r.source_id OR r.request_id NOT GLOB 'update:*' LIMIT 1`))
    throw Error('BROKEN_RECEIPT')
  if (get(`SELECT 1 FROM objects o WHERE
     (o.kind='learning' AND NOT EXISTS (SELECT 1 FROM revisions r WHERE r.topic=o.origin AND r.version=o.version)) OR
     (o.kind='turn' AND NOT EXISTS (SELECT 1 FROM transcripts t WHERE t.source_id=o.origin)) OR
     (o.kind='daily' AND NOT EXISTS (SELECT 1 FROM daily_entries r WHERE r.object_id=o.id AND r.version=o.version AND current=1)) OR
     (o.kind='resource' AND NOT EXISTS (SELECT 1 FROM resources r WHERE r.object_id=o.id AND r.version=o.version)) OR
     (o.kind='claim' AND NOT EXISTS (SELECT 1 FROM claims r WHERE r.object_id=o.id AND r.version=o.version)) OR
     (o.kind='link' AND NOT EXISTS (SELECT 1 FROM links l WHERE l.object_id=o.id AND l.version=o.version))
     LIMIT 1`)) throw Error('MISSING_CONTENT')
  if (get(`SELECT 1 FROM changes c JOIN objects o ON o.id=c.object_id WHERE c.seq<>o.head AND (
     (o.kind='learning' AND NOT EXISTS (SELECT 1 FROM revisions r WHERE r.topic=o.origin AND r.version=c.version)) OR
     (o.kind='daily' AND NOT EXISTS (SELECT 1 FROM daily_entries r WHERE r.object_id=o.id AND r.version=c.version AND current=0)) OR
     (o.kind='resource' AND NOT EXISTS (SELECT 1 FROM resources r WHERE r.object_id=o.id AND r.version=c.version)) OR
     (o.kind='claim' AND NOT EXISTS (SELECT 1 FROM claims r WHERE r.object_id=o.id AND r.version=c.version)) OR
     (o.kind='link' AND NOT EXISTS (SELECT 1 FROM links l WHERE l.object_id=o.id AND l.version=c.version)) OR
     o.kind='turn') LIMIT 1`)) throw Error('MISSING_HISTORY')
  if (get(`SELECT 1 FROM transcripts t WHERE NOT EXISTS
     (SELECT 1 FROM objects o WHERE o.kind='turn' AND o.origin=t.source_id) LIMIT 1`))
    throw Error('UNREGISTERED_TURN')
  if (get(`SELECT 1 FROM revisions r WHERE NOT EXISTS
     (SELECT 1 FROM objects o JOIN changes c ON c.object_id=o.id
       WHERE o.kind='learning' AND o.origin=r.topic AND c.version=r.version) LIMIT 1`))
    throw Error('UNREGISTERED_REVISION')
  if (get(`SELECT 1 FROM images i WHERE NOT EXISTS
     (SELECT 1 FROM transcript_images ti WHERE ti.digest=i.digest) LIMIT 1`))
    throw Error('UNREFERENCED_IMAGE')
  // Repeated uses of an image in one message have a single attachment mapping.
  const bindings=db.prepare('SELECT digest FROM transcript_images WHERE source_id=?')
  for (const row of db.prepare(`SELECT source_id,messages,message_digest,user_text,assistant_text FROM transcripts
      WHERE messages IS NOT NULL OR EXISTS
        (SELECT 1 FROM transcript_images i WHERE i.source_id=transcripts.source_id)`).iterate()) {
    const expected=new Set()
    for(const message of decodeMessages(row)??[])
      for(const part of message.parts??[]) if(part.type==='image') expected.add(part.digest)
    for(const {digest} of bindings.iterate(row.source_id))
      if(!expected.delete(digest)) throw Error('UNEXPECTED_ATTACHMENT')
    if(expected.size) throw Error('MISSING_ATTACHMENT')
  }
  if (get('SELECT * FROM project_words EXCEPT SELECT * FROM project_terms LIMIT 1') ||
      get('SELECT * FROM project_terms EXCEPT SELECT * FROM project_words LIMIT 1'))
    throw Error('PROJECT_INDEX_MISMATCH')
  if (get(`SELECT * FROM topic_projection EXCEPT SELECT * FROM topic_entries LIMIT 1`) ||
      get(`SELECT * FROM topic_entries EXCEPT SELECT * FROM topic_projection LIMIT 1`))
    throw Error('TOPIC_INDEX_MISMATCH')
  if (get(`SELECT 1 FROM objects o LEFT JOIN terms ON terms.rowid=o.head
     WHERE o.kind IN ('turn','resource','learning','daily') AND terms.rowid IS NULL LIMIT 1`))
    throw Error('MISSING_SEARCH_ROW')
  if (get(`SELECT 1 FROM terms t LEFT JOIN changes c ON c.seq=t.rowid
     LEFT JOIN objects o ON o.id=c.object_id
     WHERE o.id IS NULL OR t.rowid<>o.head OR o.kind NOT IN ('turn','learning','resource','daily') LIMIT 1`))
    throw Error('STALE_SEARCH_ROW')
  for (const row of db.prepare('SELECT digest,bytes FROM images').iterate()) {
    if (fingerprint(row.bytes)!==row.digest) throw Error('INVALID_IMAGE_DIGEST')
  }
  // Unsent screenshots are not in the transcript attachment tables.
  const state=get('SELECT revision,payload FROM desk_state WHERE id=1')
  if(!state||state.revision<0)throw Error('INVALID_DESK_STATE')
  const draft=parseDeskDraft(state.payload)
  const expected=new Set(draft.images)
  let total=0
  for(const {digest,bytes} of db.prepare('SELECT digest,bytes FROM desk_images').iterate()){
    if(!expected.delete(digest)||fingerprint(bytes)!==digest)throw Error('INVALID_DRAFT_IMAGE')
    total+=bytes.length*draft.images.filter(id=>id===digest).length
    if(total>32*1024*1024)throw Error('INVALID_DRAFT_SIZE')
    imageInput(Buffer.from(bytes))
  }
  if(expected.size)throw Error('MISSING_DRAFT_IMAGE')
  return {
    schema:schemaVersion,
    objects:get('SELECT count(*) n FROM objects').n,
    changes:get('SELECT count(*) n FROM changes').n,
    images:get('SELECT count(*) n FROM (SELECT digest FROM images UNION SELECT digest FROM page_images UNION SELECT digest FROM desk_images)').n,
    lastEvent:get('SELECT coalesce(max(seq),0) n FROM changes').n
  }
}
