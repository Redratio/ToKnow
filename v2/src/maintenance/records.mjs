import { decodeMessages } from '../modules/message-codec.mjs'

// Logical records use stable IDs. No rowid, SQLite tokenizer or reader implementation
// is needed by a future importer. Each historical version has its own source.
export function objects(db) {
  return db.prepare(`SELECT o.uid,o.kind,o.origin,o.version,l.level AS sensitivity,
    EXISTS(SELECT 1 FROM hidden h WHERE h.object_id=o.id) AS withdrawn
    FROM objects o LEFT JOIN privacy_labels l ON l.object_id=o.id ORDER BY o.id`).iterate()
}

export function aliases(db) {
  return db.prepare('SELECT o.uid,a.name FROM aliases a JOIN objects o ON o.id=a.object_id ORDER BY a.name,a.object_id').iterate()
}

export function* versions(db) {
  const edits=db.prepare(`SELECT position,revision,exercise,reason,edition AS version,section,start AS offset,length,
    quote_hash AS quoteHash,context_hash AS contextHash,bundle,dependencies FROM exercise_edits WHERE topic=? AND progress=? ORDER BY position,revision`)
  const pages=db.prepare('SELECT page,digest,image FROM book_pages WHERE book=? AND edition=? ORDER BY page')
  const decisions=db.prepare(`SELECT position,revision,checked,decision,recorded_at AS recordedAt
    FROM citation_reviews WHERE topic=? AND progress=? ORDER BY position,revision`)
  const study=db.prepare(`SELECT r.position,o.uid,r.edition AS version,r.section,r.start AS offset,r.length,r.role,r.kind,
    r.quote_hash AS quoteHash,r.context_hash AS contextHash FROM study_refs r JOIN objects o ON o.id=r.book
    WHERE r.topic=? AND r.progress=? ORDER BY r.position`)
  const learning=db.prepare(`SELECT r.payload,t.uid AS receipt FROM revisions r
    LEFT JOIN learning_receipts b ON b.revision=r.seq
    LEFT JOIN objects t ON t.kind='turn' AND t.origin=b.source_id
    WHERE r.topic=? AND r.version=?`)
  const turn=db.prepare(`SELECT conversation_id AS conversationId,user_text,
    assistant_text,messages,message_digest,daily_only FROM transcripts WHERE source_id=?`)
  const resource=db.prepare('SELECT title,body FROM resources WHERE object_id=? AND version=?')
  const book=db.prepare('SELECT metadata,digest,shared FROM books WHERE object_id=? AND version=?')
  const topics=db.prepare('SELECT topic FROM book_topics WHERE object_id=? AND version=?')
  const chapters=db.prepare('SELECT ordinal,heading,page,start,stop,outline FROM book_sections WHERE object_id=? AND version=? ORDER BY ordinal')
  const daily=db.prepare('SELECT category,title,detail,due,done,remindAt,adaptive FROM daily_entries WHERE object_id=? AND version=?')
  const link=db.prepare(`SELECT a.uid AS subject,l.predicate,b.uid AS target,p.uid AS proof,
    l.proof_version AS proofVersion,l.basis,l.state,l.valid_until AS validUntil
    FROM links l JOIN objects a ON a.id=l.subject JOIN objects b ON b.id=l.target
    JOIN objects p ON p.id=l.proof WHERE l.object_id=? AND l.version=?`)
  const claim=db.prepare(`SELECT request_id AS requestId,facet,scope,statement,basis,state,
    valid_from AS validFrom,valid_until AS validUntil FROM claims WHERE object_id=? AND version=?`)
  const evidence=db.prepare(`SELECT s.uid,e.source_version AS version,e.stance,e.part,
    e.start_offset AS start,e.end_offset AS end FROM claim_evidence e JOIN objects s ON e.source_id=s.id
    WHERE e.claim_id=? AND e.claim_version=? ORDER BY e.source_id`)
  const changes=db.prepare(`SELECT o.id,o.origin,o.uid,o.kind,c.version,c.action,c.seq,
    c.occurred AS recordedAt,coalesce(c.source,o.origin) AS source
    FROM changes c JOIN objects o ON o.id=c.object_id ORDER BY c.seq`)
  for(const {id,origin,...event} of changes.iterate()) {
    const {kind,version}=event
    let data
    switch(kind) {
      case 'forgotten': data=null;break
      case 'learning': {
        const {payload,receipt}=learning.get(origin,version)
        data={progress:JSON.parse(payload),receipt}
        const citations=study.all(origin,version)
        const byPosition=new Map(citations.map(c=>[c.position,c]))
        if(citations.length) data.citations=citations
        if(citations.length) for(const {position,...review} of decisions.iterate(origin,version))
          (byPosition.get(position).reviews??=[]).push(review)
        if(citations.length) for(const {position,dependencies,bundle,...edit} of edits.iterate(origin,version)) {
          if(bundle) Object.assign(edit,{bundle,dependencies:JSON.parse(dependencies).map(({book,...p})=>({...p,uid:byPosition.get(p.position).uid}))})
          const citation=byPosition.get(position)
          citation.edits??=[]
          citation.edits.push(edit)
        }
        break
      }
      case 'turn': {
        const row=turn.get(origin)
        data={conversationId:row.conversationId,user:row.user_text,assistant:row.assistant_text,messages:decodeMessages(row)}
        if(row.daily_only)data.dailyOnly=true
        break
      }
      case 'resource': {
        data=resource.get(id,version)
        const info=book.get(id,version)
        if(info) data.book={metadata:JSON.parse(info.metadata),digest:info.digest,previouslyShared:!!info.shared,
          topics:topics.all(id,version).map(t=>t.topic),sections:chapters.all(id,version)}
        if(data.book?.metadata.pageCount) data.book.pages=pages.all(id,version)
        break
      }
      case 'daily': data=daily.get(id,version);break
      case 'link': data=link.get(id,version);break
      case 'claim':
        data={...claim.get(id,version),evidence:evidence.all(id,version)}
        break
      default: throw Error('UNSUPPORTED_KIND')
    }
    yield {...event,data}
  }
}

export function* permissions(db,policy) {
  if(policy.guard.paused()) yield {type:'recording_paused'}
  for(const rule of policy.kindRules()) yield {type:'effective',...rule}
  for(const row of db.prepare('SELECT * FROM access_rules ORDER BY revision').iterate()) {
    yield {type:'rule',scope:row.scope,revision:row.revision,recordedAt:row.recorded_at,
      allow:{store:!!row.can_store,assist:!!row.can_assist,send:!!row.can_send}}
  }
  for(const {id} of db.prepare('SELECT id FROM excluded_threads ORDER BY id').iterate())
    yield {type:'excluded',conversationId:id}
  for(const row of db.prepare(`SELECT o.uid,w.mode,w.since,w.deadline FROM withdrawals w
      JOIN objects o ON o.id=w.object_id ORDER BY w.object_id`).iterate())
    yield {type:'withdrawal',...row}
  for(const row of db.prepare(`SELECT o.uid,r.uid AS cause FROM hidden h JOIN objects o ON o.id=h.object_id
      JOIN objects r ON r.id=h.root ORDER BY h.object_id,h.root`).iterate())
    yield {type:'suppression',...row}
  for(const row of db.prepare(`SELECT o.uid,c.provider,c.model,c.purpose FROM consents c
      JOIN objects o ON o.id=c.object_id ORDER BY c.object_id,c.provider,c.model,c.purpose`).iterate())
    yield {type:'prior_consent',...row,transferable:false}
}

export function* annotations(db) {
  for(const row of db.prepare(`SELECT c.uid,t.uid AS target,s.uid AS source,o.uid AS book,c.topic,c.edition,c.section,
    c.position,c.link_revision,c.created FROM project_citations c JOIN project_nodes t ON t.id=c.target
    JOIN project_nodes s ON s.id=c.source JOIN objects o ON o.id=c.book ORDER BY c.id`).iterate())
    yield {type:'project_citation',...row}
  for(const row of db.prepare(`SELECT p.uid AS project,l.uid,l.created,l.body,l.withdrawn
    FROM project_notes l JOIN project_nodes p ON p.id=l.project ORDER BY l.id`).iterate())
    yield {type:'project_note',...row}
  for(const row of db.prepare(`SELECT p.uid AS project,l.uid AS proposal,o.uid AS source,c.edition,c.limits
    FROM project_courses c JOIN project_nodes p ON p.id=c.project LEFT JOIN project_log l ON l.id=c.proposal
    LEFT JOIN objects o ON o.id=c.source ORDER BY c.project`).iterate())
    yield {type:'project_course',...row}
  for(const row of db.prepare(`SELECT p.uid AS project,l.uid,l.scene,l.created,l.epoch,l.kind,l.prompt,l.answer,l.practice,l.route,l.progress_subject,l.progress_left,l.progress_skip,l.progress_guess
    ,l.output_title,l.output_state,s.uid AS output_source,b.uid AS output_base,c.uid AS output_checked FROM project_log l JOIN project_nodes p ON p.id=l.project
    LEFT JOIN project_log s ON s.id=l.output_source LEFT JOIN project_log b ON b.id=l.output_base
    LEFT JOIN project_log c ON c.id=l.output_checked ORDER BY l.id`).iterate())
    yield {type:'project_log',...row}
  for(const row of db.prepare(`SELECT l.uid AS turn,o.uid AS task,f.revision,f.version,f.state,f.remaining,f.deferred_day
    FROM project_feedback f JOIN project_log l ON l.id=f.turn JOIN project_items i ON i.id=f.link
    JOIN objects o ON o.id=i.object_id ORDER BY f.turn`).iterate())
    yield {type:'project_feedback',...row}
  for(const row of db.prepare(`SELECT p.uid AS project,o.uid AS object,l.version,l.revision,l.enabled,l.exploration
    FROM project_items l JOIN project_nodes p ON p.id=l.project JOIN objects o ON o.id=l.object_id ORDER BY l.id`).iterate())
    yield {type:'project_item',...row}
  for(const row of db.prepare(`SELECT n.uid,n.kind,w.uid AS parent,n.name,n.purpose,n.state,n.revision,n.priority
    FROM project_nodes n LEFT JOIN project_nodes w ON w.id=n.parent ORDER BY n.id`).iterate())
    yield {type:'project_node',...row}
  for(const row of db.prepare(`SELECT p.uid AS project,o.uid AS book,l.edition,l.topic,l.revision,l.enabled,l.excerpts,l.figures
    FROM project_books l JOIN project_nodes p ON p.id=l.project JOIN objects o ON o.id=l.book ORDER BY l.id`).iterate())
    yield {type:'project_book',...row,transferable:false}
  for(const row of db.prepare(`SELECT p.uid AS project,o.uid AS book,r.topic,r.edition,r.section,r.position,r.note,r.revision,r.touched
    FROM project_reading r JOIN project_nodes p ON p.id=r.project JOIN objects o ON o.id=r.book
    ORDER BY r.project,r.book,r.topic,r.edition`).iterate())
    yield {type:'project_reading',...row}
  for(const row of db.prepare(`SELECT o.uid,r.at_ms AS scheduled,r.sent,r.failures,r.delivery FROM reminders r
      JOIN objects o ON r.object_id=o.id ORDER BY r.object_id`).iterate()) yield {type:'reminder',...row}
  for(const row of db.prepare(`SELECT o.uid,a.version,a.shown FROM attention a
      JOIN objects o ON a.object_id=o.id ORDER BY a.object_id`).iterate()) yield {type:'suggestion',...row}
  for(const row of db.prepare('SELECT quiet_until,last_offer FROM attention_settings WHERE quiet_until>0 OR last_offer>0').iterate())
    yield {type:'attention_settings',...row}
  for(const {object_id,...row} of db.prepare(`SELECT o.uid,t.* FROM event_times t JOIN objects o ON o.id=t.object_id
      ORDER BY t.object_id,t.version,t.revision`).iterate()) yield {type:'time',...row}
  for(const row of db.prepare(`SELECT o.uid,h.revision,h.snapshot FROM plan_history h
      JOIN objects o ON o.id=h.topic ORDER BY h.topic,h.revision`).iterate())
    yield {type:'plan',uid:row.uid,revision:row.revision,data:JSON.parse(row.snapshot)}
  for(const row of db.prepare(`SELECT o.uid,p.revision,p.baseline,p.pending FROM study_plans p
      JOIN objects o ON o.id=p.topic ORDER BY p.topic`).iterate())
    yield {type:'plan_state',uid:row.uid,revision:row.revision,baseline:JSON.parse(row.baseline),pending:JSON.parse(row.pending)}
}
