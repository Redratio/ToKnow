import { lstatSync } from 'node:fs'
import { readDatabase } from './check.mjs'

// Report fixed categories only. Do not surface source IDs, topic names, image
// digests or arbitrary schema/table names in diagnostics.
const groups={
  projects:['project_nodes','project_books','project_reading','project_items','project_log','project_notes','project_terms','project_citations','project_drafts','project_courses','project_ready','project_kits'],
  originals:['originals','book_originals'],
  registry:['objects','changes','aliases'],
  transcripts:['transcripts','excluded_threads'],
  images:['images','transcript_images','book_pages','page_images','desk_images','visuals','visual_bands','visual_words','visual_tasks','visual_settings','visual_tags'],
  learning:['revisions','learning_receipts','study_refs','citation_reviews','exercise_edits'],
  daily:['daily_entries','reminders','attention','attention_settings'],resources:['resources','books','book_topics','book_sections'],
  evidence:['links','claims','claim_evidence'],
  topics:['topic_entries','chronology','event_times'],
  plans:['study_plans','plan_history','lesson_jobs','lesson_help','lesson_spend'],
  privacy:['policy_clock','recording_pause','privacy_labels','consents','withdrawals','hidden'],
  operations:['checkpoints','delivery_leases','delivery_issues','access_rules','desk_state','desk_context','desk_recall']
}
const category=new Map(Object.entries(groups).flatMap(([key,names])=>names.map(name=>[name,key])))
function size(path) {
  try {
    const stat=lstatSync(path)
    return stat.isFile()?stat.size:null
  } catch(error) {
    if(error.code==='ENOENT') return 0
    throw error
  }
}

export function storageUsage(file) {
  const db=readDatabase(file)
  try {
    db.exec('BEGIN')
    const get=sql=>db.prepare(sql).get()
    const pageSize=get('PRAGMA page_size').page_size
    const logicalBytes=get('PRAGMA page_count').page_count*pageSize
    const freeBytes=get('PRAGMA freelist_count').freelist_count*pageSize
    const buckets={}
    const available=!!get("SELECT 1 FROM pragma_module_list WHERE name='dbstat'")
    let classified=0
    if(available) {
      const pages=db.prepare(`SELECT coalesce(s.tbl_name,b.name) AS owner,
        s.type,b.pgsize,b.unused,b.payload FROM dbstat b LEFT JOIN sqlite_schema s ON b.name=s.name
        WHERE b.aggregate=TRUE`)
      for(const row of pages.iterate()) {
        const group=/^(terms|book_fts|visual_words)_/.test(row.owner)?'fullText':category.get(row.owner)??'other'
        const bucket=buckets[group]??={bytes:0,indexBytes:0,payload:0,unused:0}
        bucket.bytes+=row.pgsize
        bucket.payload+=row.payload
        bucket.unused+=row.unused
        if(row.type==='index') bucket.indexBytes+=row.pgsize
        classified+=row.pgsize
      }
    }
    const media=get(`SELECT count(*) AS originals,coalesce(sum(length(bytes)),0) AS bytes FROM images`)
    const bindings=get(`SELECT count(*) AS attachments,coalesce(sum(length(i.bytes)),0) AS referenced
      FROM transcript_images t JOIN images i ON t.digest=i.digest`)
    const messages=get(`SELECT count(*) AS turns,count(messages) AS detailed,
      count(message_digest) AS compact FROM transcripts`)
    return {logicalBytes,pageSize,freeBytes,buckets:available?buckets:null,
      otherPageBytes:available?logicalBytes-classified-freeBytes:null,
      disk:{main:size(file),wal:size(file+'-wal'),shared:size(file+'-shm')},
      messages,media:{...media,...bindings,reusedBytes:Math.max(0,bindings.referenced-media.bytes)}}
  } finally {db.close()}
}
