import {hash} from './chapters.mjs'
import {replacements} from './replacements.mjs'
import {visualStatus} from './figures.mjs'

// A companion book can be reissued even when the edited source itself did
// not change. Re-evaluate only the last decision and its bounded dependency set.
const expiredJoint=`EXISTS(SELECT 1 FROM exercise_edits e, json_each(e.dependencies) dep
  JOIN study_refs sibling ON sibling.topic=e.topic AND sibling.progress=e.progress
    AND sibling.position=json_extract(dep.value,'$.position')
  WHERE e.topic=d.topic AND e.progress=d.progress AND e.position=d.position AND e.revision=d.revision
    AND sibling.checked<>json_extract(dep.value,'$.edition'))`
export const pendingSQL=`outcome IN ('changed','ambiguous','unlocated') AND COALESCE((
  SELECT d.checked=study_refs.checked AND d.decision!='reopen' AND NOT ${expiredJoint} FROM citation_reviews d
  WHERE d.topic=study_refs.topic AND d.progress=study_refs.progress AND d.position=study_refs.position
  ORDER BY d.revision DESC LIMIT 1),0)=0`

function reviewState(sql,r,uid) {
  const last=sql(`SELECT revision,checked,decision,${expiredJoint} AS expired FROM citation_reviews d
    WHERE topic=? AND progress=? AND position=? ORDER BY revision DESC LIMIT 1`).get(r.topic,r.progress,r.position)
  const active=last?.checked===r.checked && last.decision!=='reopen' && !last.expired
  const group=hash(JSON.stringify([uid,r.edition,r.section,r.start,r.length,r.quote_hash,r.checked]))
  const token=hash(JSON.stringify([group,r.topic,r.progress,r.position,r.outcome,r.candidate,last?.revision??0,last?.expired??0]))
  return {needsCheck:!active,reviewTarget:{progress:r.progress,position:r.position,token},group}
}

// Validate the entire selection under a single write lock before recording anything.
export function reviewSelection(sql,policy,q,allowed,save) {
  const batch=[],seen=new Set()
  let group
  for(const t of q.targets) {
    const r=sql('SELECT * FROM study_refs WHERE topic=? AND progress=? AND position=?').get(q.topic,t.progress,t.position)
    if(!r || r.candidate_start!==null || !allowed(q.topic,t.progress)) return {status:'skipped'}
    const old=readable(sql,policy,q.topic,r,true)
    if(!old || old.latest!==r.checked) return {status:'skipped'}
    const state=reviewState(sql,r,old.uid)
    if(state.reviewTarget.token!==t.token || seen.has(t.token) || (group && group!==state.group) ||
        (q.decision==='reopen' && state.needsCheck)) return {status:'conflict'}
    seen.add(t.token)
    group=state.group
    batch.push(r)
  }
  const first=batch[0]
  if(!save) {
    const old=readable(sql,policy,q.topic,first,true)
    const start=first.start-old.base
    const quote=getChunk(sql,first.book,first.edition,old).slice(start,start+first.length)
    if(hash(quote)!==first.quote_hash) return {status:'skipped'}
    const questions=batch.map(r=>{
      const item=JSON.parse(sql('SELECT payload FROM revisions WHERE topic=? AND version=?').get(q.topic,r.progress).payload)
      const text=r.role==='concept'?item.attempt:item[r.role]
      return {progress:r.progress,role:r.role,text:batch.length>1 && text.length>100?text.slice(0,99)+'…':text}
    })
    return {status:'preview',title:JSON.parse(old.metadata).title,quote,questions,
      edition:first.edition,section:first.section,checked:first.checked}
  }
  const insert=sql(`INSERT INTO citation_reviews(topic,progress,position,revision,checked,decision,recorded_at)
    SELECT ?,?,?,COALESCE(MAX(revision),0)+1,?,?,? FROM citation_reviews WHERE topic=? AND progress=? AND position=?`)
  const now=new Date().toISOString()
  for(const r of batch) insert.run(r.topic,r.progress,r.position,r.checked,q.decision,now,r.topic,r.progress,r.position)
  return {status:'saved',count:batch.length,checked:first.checked,decision:q.decision}
}
export const contextHash=(heading,chunk)=>hash(JSON.stringify([heading,chunk.trimEnd()]))
const originalSQL='SELECT s.start AS base,s.stop,s.heading,s.page,s.byte_start,s.bytes,o.uid,o.version AS latest,'+
  'b.shared,b.metadata,b.digest FROM book_sections s JOIN objects o ON o.id=s.object_id '+
  'JOIN books b ON b.object_id=s.object_id AND b.version=s.version '+
  'JOIN book_topics t ON t.object_id=b.object_id AND t.version=b.version '+
  'WHERE s.object_id=? AND s.version=? AND s.ordinal=? AND t.topic=?'

function getChunk(sql,book,edition,row) {
  const data=sql('SELECT substr(CAST(body AS BLOB),?,?) AS part FROM resources WHERE object_id=? AND version=?')
    .get(row.byte_start+1,row.bytes,book,edition)
  return Buffer.from(data.part).toString('utf8')
}

function readable(sql,policy,topic,ref,external) {
  const r=sql(originalSQL).get(ref.book,ref.edition,ref.section,topic)
  if(!r || policy.guard.paused() || !policy.guard.permitted(ref.book,undefined,'reference')) return
  if(external && (!r.shared || !policy.projectBook(r.uid) ||
      !sql('SELECT shared FROM books JOIN book_topics USING(object_id,version) WHERE object_id=? AND version=? AND topic=?')
        .get(ref.book,r.latest,topic)?.shared)) return
  return r
}

// Called under the progress write lock. Only the host derives offsets and hashes.
export function prepareRefs(sql,catalog,policy,item,external) {
  const {topic,exercise,nextExercise,citations=[],expectedVersion}=item
  const refs=[]
  for(const c of citations) {
    const ref={role:c.role,kind:c.kind,book:catalog.byId(c.uid)?.id,edition:c.version,section:c.section}
    if(!ref.book || (c.role==='exercise' && !exercise)) return
    const row=readable(sql,policy,topic,ref,external)
    if(!row || row.latest!==ref.edition) return
    const chunk=getChunk(sql,ref.book,ref.edition,row)
    const pos=c.offset==null?chunk.indexOf(c.quote):c.offset-row.base
    if(pos<0 || !chunk.startsWith(c.quote,pos) ||
      (c.offset==null && chunk.indexOf(c.quote,pos+1)!==-1)) return
    const start=row.base+pos
    if(refs.some(x=>x.role===c.role && x.book===ref.book && x.start===start)) return
    refs.push({...ref,start,length:c.quote.length,quote_hash:hash(c.quote),
      context_hash:contextHash(row.heading,chunk),checked:ref.edition,outcome:'current',
      candidate:ref.section,candidate_start:start})
  }
  // Carry evidence only for an identical question, never just a similar title.
  if(expectedVersion) {
    const prev=JSON.parse(sql('SELECT payload FROM revisions WHERE topic=? AND version=?').get(topic,expectedVersion).payload)
    for(const [role,prompt] of [['exercise',exercise],['nextExercise',nextExercise]]) {
      if(!prompt || citations.some(c=>c.role===role)) continue
      const edits=sql(`SELECT e.*,r.role AS priorRole FROM exercise_edits e JOIN study_refs r USING(topic,progress,position)
        WHERE e.topic=? AND e.progress=? AND e.exercise=? AND e.edition=r.checked AND e.revision=(
          SELECT MAX(d.revision) FROM citation_reviews d WHERE d.topic=e.topic AND d.progress=e.progress AND d.position=e.position)
        LIMIT 2`).all(topic,expectedVersion,prompt)
      if(edits.length) {
        const e=edits[0]
        if(e.bundle) {
          if(edits.some(x=>x.bundle!==e.bundle)) return
          const pins=jointPins(sql,policy,e,external)
          if(!pins) return
          for(const pin of pins) refs.push({...pin,role,kind:'adapted',checked:pin.edition,
            outcome:'current',candidate:pin.section,candidate_start:pin.start})
          continue
        }
        if(edits.length!==1 || readable(sql,policy,topic,e,external)?.latest!==e.edition ||
            sql('SELECT count(*) AS n FROM study_refs WHERE topic=? AND progress=? AND role=?')
              .get(topic,expectedVersion,e.priorRole).n!==1) return
        refs.push({...e,role,kind:'adapted',checked:e.edition,outcome:'current',candidate:e.section,candidate_start:e.start})
        continue
      }
      const from=prompt===prev.nextExercise?'nextExercise':role==='exercise' && prompt===prev.exercise?'exercise':null
      if(!from) continue
      const earlier=sql('SELECT * FROM study_refs WHERE topic=? AND progress=? AND role=? ORDER BY position')
        .all(topic,expectedVersion,from)
      for(const ref of earlier) if(readable(sql,policy,topic,ref,external)) refs.push({...ref,role})
    }
  }
  return refs
}

export function storeRefs(sql,topic,version,refs) {
  const put=sql('INSERT INTO study_refs(topic,progress,position,role,kind,book,edition,section,start,length,quote_hash,context_hash,checked,outcome,candidate,candidate_start) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
  refs.forEach((r,i)=>put.run(topic,version,i,r.role,r.kind,r.book,r.edition,r.section,r.start,r.length,
    r.quote_hash,r.context_hash,r.checked,r.outcome,r.candidate,r.candidate_start))
}

// All original sources must still be readable and the same decision must be
// current for every changed source. No fragment of a joint prompt may leak.
function jointPins(sql,policy,e,external,historical=false) {
  const pins=JSON.parse(e.dependencies)
  for(const pin of pins) {
    const r=sql('SELECT * FROM study_refs WHERE topic=? AND progress=? AND position=?').get(e.topic,e.progress,pin.position)
    if(!r || r.book!==pin.book || !readable(sql,policy,e.topic,r,external) ||
        !readable(sql,policy,e.topic,pin,external)) return
    if(historical) continue
    const revision=sql('SELECT MAX(revision) v FROM citation_reviews WHERE topic=? AND progress=? AND position=?')
      .get(e.topic,e.progress,pin.position).v??0
    if(r.checked!==pin.edition || revision!==pin.revision) return
  }
  return pins
}

// Verify the complete set before appending any review. Caller owns the transaction.
export function editExercise(sql,catalog,policy,q,allowed,save) {
  const {topic,target,exercise,reason,material}=q
  const {progress,position}=target
  if(!allowed(topic,progress)) return {status:'skipped'}
  const items=[{target,material},...(q.additional??[])]
  const sources=sql(`SELECT * FROM study_refs WHERE topic=? AND progress=? AND role=(
    SELECT role FROM study_refs WHERE topic=? AND progress=? AND position=?) ORDER BY position`)
    .all(topic,progress,topic,progress,position)
  if(!sources.length || sources[0].role==='concept') return {status:'verify_material'}
  if(sources.length!==items.length) return {status:'incomplete_sources'}
  const pins=[],parts=[],changed=[]
  for(const r of sources) {
    const pair=items.find(x=>x.target.position===r.position && x.target.progress===progress)
    if(!pair) return {status:'incomplete_sources'}
    const old=readable(sql,policy,topic,r,true)
    if(!old || old.latest!==r.checked) return {status:'skipped'}
    if(pair.target.token!==reviewState(sql,r,old.uid).reviewTarget.token) return {status:'conflict'}
    const m=pair.material
    if(m.uid!==old.uid || m.version!==r.checked) return {status:'verify_material'}
    const pin=prepareRefs(sql,catalog,policy,{topic,exercise,citations:[{...m,kind:'adapted',role:'exercise'}]},true)?.[0]
    if(!pin || pins.some(p=>p.book===pin.book && p.start===pin.start)) return {status:'verify_material'}
    const affected=r.candidate_start===null
    if(!affected && (pin.start!==r.candidate_start || pin.section!==r.candidate || pin.quote_hash!==r.quote_hash))
      return {status:'verify_material'}
    const revision=(sql('SELECT MAX(revision) v FROM citation_reviews WHERE topic=? AND progress=? AND position=?')
      .get(topic,progress,r.position).v??0)+Number(affected)
    const pos=r.start-old.base
    const quote=getChunk(sql,r.book,r.edition,old).slice(pos,pos+r.length)
    if(hash(quote)!==r.quote_hash) return {status:'verify_material'}
    const entry={...pin,position:r.position,revision}
    pins.push(entry)
    if(affected) changed.push(entry)
    parts.push({title:JSON.parse(old.metadata).title,edition:r.edition,section:r.section,quote,
      checked:r.checked,sectionNew:pin.section,newQuote:m.quote,affected})
  }
  if(!changed.length) return {status:'conflict'}
  if(!save) {
    const item=JSON.parse(sql('SELECT payload FROM revisions WHERE topic=? AND version=?').get(topic,progress).payload)
    return {status:'preview',...parts[0],parts,questions:[{text:item[sources[0].role]}]}
  }
  const bundle=pins.length>1?hash(JSON.stringify([topic,progress,pins])):null
  const now=new Date().toISOString()
  for(const pin of changed) {
    const key=[topic,progress,pin.position,pin.revision]
    sql("INSERT INTO citation_reviews VALUES(?,?,?,?,?,'superseded',?)").run(...key,pin.edition,now)
    sql(`INSERT INTO exercise_edits(topic,progress,position,revision,exercise,reason,book,edition,section,start,length,quote_hash,context_hash,bundle,dependencies)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(...key,exercise,reason,pin.book,pin.edition,pin.section,pin.start,pin.length,
        pin.quote_hash,pin.context_hash,bundle,bundle?JSON.stringify(pins):null)
  }
  const pin=changed[0]
  return {status:'saved',revision:pin.revision,version:pin.edition,section:pin.section,sources:pins.length}
}

function editFor(sql,r,revision) {
  return sql('SELECT * FROM exercise_edits WHERE topic=? AND progress=? AND position=? AND revision=?')
    .get(r.topic,r.progress,r.position,revision)
}

function showEdit(sql,policy,r,d,external,detail,historical=false) {
  if(d.decision!=='superseded') return
  const edit=editFor(sql,r,d.revision)
  if(!edit || edit.book!==r.book || edit.edition!==d.checked) return
  if(edit.bundle && !jointPins(sql,policy,edit,external,historical)) return
  const row=readable(sql,policy,r.topic,edit,external)
  if(!row) return
  const material={uid:row.uid,version:edit.edition,section:edit.section,offset:edit.start,
    length:edit.length,page:row.page,heading:row.heading}
  if(detail) {
    const chunk=getChunk(sql,r.book,edit.edition,row),at=edit.start-row.base
    material.quote=chunk.slice(at,at+edit.length)
    if(hash(material.quote)!==edit.quote_hash || contextHash(row.heading,chunk)!==edit.context_hash)
      throw Error('BROKEN_EDIT_QUOTE')
  }
  return {exercise:edit.exercise,material,...(edit.bundle?{joint:edit.bundle}:{}),...(detail?{reason:edit.reason}:{})}
}

function unique(map,key,value) {
  map.set(key,map.has(key)?null:value)
}

// Read immutable keys in small batches. Do not keep a cursor open on a table
// whose secondary indexes are being changed in the same transaction.
function* dependencies(sql,id) {
  const query=sql(`SELECT r.*,s.heading,s.start AS base,s.page FROM study_refs r
    JOIN book_sections s ON s.object_id=r.book AND s.version=r.edition AND s.ordinal=r.section
    WHERE r.book=? AND (r.edition,r.section,r.topic,r.progress,r.position)>(?,?,?,?,?)
    ORDER BY r.edition,r.section,r.topic,r.progress,r.position LIMIT 256`)
  let key=[0,0,'',0,0]
  for(;;) {
    const page=query.all(id,...key)
    yield* page
    if(page.length<256) return
    const r=page.at(-1)
    key=[r.edition,r.section,r.topic,r.progress,r.position]
  }
}

// Compare directly to the pinned edition, not to a chain of guesses.
// One linear scan per changed book, plus an indexed pass over its citations.
export function compareEdition(sql,id,version,body) {
  if(!sql('SELECT 1 FROM study_refs WHERE book=? LIMIT 1').get(id)) return 0
  const exact=new Map(),titles=new Map(),ordinals=new Map()
  const identical=new Set(sql('SELECT version FROM books WHERE object_id=? AND digest=?').all(id,hash(body)).map(r=>r.version))
  for(const s of sql('SELECT ordinal,start,stop,page,heading FROM book_sections WHERE object_id=? AND version=?').iterate(id,version)) {
    unique(exact,contextHash(s.heading,body.slice(s.start,s.stop)),s)
    ordinals.set(s.ordinal,s)
    if(s.heading) unique(titles,s.heading,s)
  }
  const update=sql('UPDATE study_refs SET checked=?,outcome=?,candidate=?,candidate_start=? WHERE topic=? AND progress=? AND position=?')
  let pending=0
  for(const r of dependencies(sql,id)) {
    const same=identical.has(r.edition)?ordinals.get(r.section):exact.get(r.context_hash)
    const candidate=same===undefined?titles.get(r.heading):same
    let outcome,offset=null
    if(same) {
      const at=same.start+r.start-r.base
      if(at+r.length<=same.stop && hash(body.slice(at,at+r.length))===r.quote_hash) {
        offset=at
        outcome=r.edition===version?'current':same.ordinal===r.section && same.page===r.page && at===r.start?'unchanged':'moved'
      } else outcome='changed'
    } else outcome=candidate===null?'ambiguous':candidate?'changed':'unlocated'
    if(offset!==null && version!==r.edition &&
        ['unknown','changed'].includes(visualStatus(sql,{...r,checked:version},r.page,candidate?.page)?.status)) {
      outcome='changed'
      offset=null
    }
    if(offset===null) pending++
    update.run(version,outcome,candidate?.ordinal??null,offset,r.topic,r.progress,r.position)
  }
  return pending
}

// Bounded, verbatim difference preview, not an inferred correction.
function difference(a,b) {
  const left=Array.from(a),right=Array.from(b)
  let at=0
  while(at<left.length && at<right.length && left[at]===right[at]) at++
  const around=chars=>chars.slice(Math.max(0,at-45),at+95).join('')
  return {previous:around(left),candidate:around(right)}
}

export function studySources(sql,policy,topic,progress,external,detail=false,material,matches) {
  const sources=[]
  for(const r of sql('SELECT * FROM study_refs WHERE topic=? AND progress=? ORDER BY position').iterate(topic,progress)) {
    const old=readable(sql,policy,topic,r,external)
    if(!old || old.latest!==r.checked) continue
    if(material && (old.uid!==material.uid || r.edition!==material.version || r.section!==material.section)) continue
    const {title,edition,source}=JSON.parse(old.metadata)
    const original={uid:old.uid,version:r.edition,section:r.section,offset:r.start,length:r.length,
      title,edition,heading:old.heading,page:old.page}
    let chunk
    if(detail) {
      const pos=r.start-old.base
      chunk=getChunk(sql,r.book,r.edition,old)
      const quote=chunk.slice(pos,pos+r.length)
      if(hash(quote)!==r.quote_hash) throw Error('BROKEN_STUDY_QUOTE')
      Object.assign(original,{source,quote})
    }
    const result={role:r.role,kind:r.kind,original,outcome:r.outcome,latestVersion:r.checked,
      needsCheck:r.candidate_start===null}
    if(r.candidate_start===null) {
      const state=reviewState(sql,r,old.uid)
      result.needsCheck=state.needsCheck
      if(detail) Object.assign(result,state)
    }
    const history=sql(`SELECT d.revision,d.checked,d.decision,d.recorded_at AS recordedAt FROM citation_reviews d
      JOIN books b ON b.object_id=? AND b.version=d.checked
      JOIN book_topics t ON t.object_id=b.object_id AND t.version=b.version AND t.topic=d.topic
      WHERE d.topic=? AND d.progress=? AND d.position=? AND (b.shared=1 OR ?=0)
      ORDER BY d.revision DESC LIMIT ?`).all(r.book,topic,progress,r.position,Number(external),detail?3:1)
    if(history[0]?.checked===r.checked) result.review=history[0]
    if(detail && history.length) result.reviewHistory=history
    if(result.review) {
      const edit=showEdit(sql,policy,r,result.review,external,detail)
      if(edit) result.replacement=edit
    }
    if(detail) for(const d of history) {
      if(d===result.review && !result.needsCheck) continue
      const edit=showEdit(sql,policy,r,d,external,true,true)
      if(edit) d.previousExercise=edit
    }
    if(detail && matches && result.group && (result.needsCheck || result.review?.decision==='superseded')) {
      if(!matches.has(result.group) && matches.size<5)
        matches.set(result.group,replacements(sql,{...r,base:old.base},original,chunk,row=>getChunk(sql,r.book,r.checked,row)))
      if(matches.has(result.group)) result.candidates=matches.get(result.group)
      else result.matchDeferred=true
    }
    if(r.candidate && r.checked!==r.edition) {
      const match=sql('SELECT heading,page,byte_start,bytes FROM book_sections WHERE object_id=? AND version=? AND ordinal=?')
        .get(r.book,r.checked,r.candidate)
      result.latest={uid:old.uid,version:r.checked,section:r.candidate,offset:r.candidate_start??undefined,
        heading:match.heading,page:match.page}
      if(detail && r.outcome==='changed') {
        const newer=getChunk(sql,r.book,r.checked,match)
        if(newer!==chunk) result.difference=difference(chunk,newer)
      }
    }
    const visual=visualStatus(sql,r,old.page,r.edition===r.checked?old.page:result.latest?.page)
    if(visual) result.visual=visual
    if(detail && !result.reviewTarget && r.role!=='concept' && sql(`SELECT 1 FROM study_refs
      WHERE topic=? AND progress=? AND role=? AND candidate_start IS NULL LIMIT 1`).get(topic,progress,r.role))
      result.pinTarget=reviewState(sql,r,old.uid).reviewTarget
    sources.push(result)
  }
  return sources.length?{sources,needsCheck:sources.some(r=>r.needsCheck)}:{}
}
