import {createHash,randomUUID} from 'node:crypto'
import {eligible,extract,excerptInput,profileQuery,correctionTarget,narrowTarget} from './profile-rules.mjs'
import {areas as broadScope,semanticInput,shouldResolve,validateDecision} from './profile-semantic.mjs'

const digest=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex')
const slotOf=({scope,facet,layer})=>'profile:'+layer+':'+digest([scope,facet])
const skipped={status:'skipped'}
const priority=['当前','今天','本周','近期','阶段','长期']

// A historical assertion can remain true of its time after it stops being usable.
function usageOf(row,latest,next,now) {
  if(row.state==='rejected'||row.state==='ended') return row.state
  if(row.version!==latest) {
    if(next?.version===row.version+1 && next.basis==='correction') {
      if(next.state==='ended') return 'ended'
      return next.state==='rejected'?'rejected':'corrected'
    }
    return 'superseded'
  }
  if(row.expires!==null && row.expires<=now) return 'expired'
  if(row.state==='candidate') return 'candidate'
  return 'active'
}

// Each facet and lifetime has its own evidence-backed revision chain.
// Only the small verbatim self-report can leave the adapter, never a full turn.
export function profile({sql,transaction,view},catalog,policy,ledger,messages) {
  function visible(obj,version) {
    if(!policy.projectProfile('claim',obj)) return false
    const proofs=sql(`SELECT s.uid,s.id,s.kind,s.origin,s.version,e.source_version FROM claim_evidence e
      LEFT JOIN objects s ON s.id=e.source_id WHERE e.claim_id=? AND e.claim_version=?
      AND e.part='user' AND e.stance='supports'`).all(obj.id,version)
    if(!proofs.length || !proofs.every(p=>p.kind==='turn' && p.version===p.source_version &&
      policy.projectProfile('turn',p) && messages.canDerive(p.origin))) return false
    let qualifier
    if(proofs.length>1) {
      const {facet,scope}=sql('SELECT facet,scope FROM claims WHERE object_id=? AND version=?').get(obj.id,version)
      const origin=obj.origin??catalog.byId(obj.uid)?.origin
      if(!origin) return false
      const slot=slotOf({scope:broadScope.get(facet),facet,layer:origin.split(':')[1]})
      const parent=catalog.find('claim',slot)
      if(!parent || !policy.projectProfile('claim',parent)) return false
      const closed=sql(`SELECT c.statement FROM claim_evidence e JOIN claims c
        ON c.object_id=e.claim_id AND c.version=e.claim_version
        WHERE e.source_id=? AND e.source_version=1 AND e.claim_id=? AND c.state='ended'`)
      for(const proof of proofs) {
        qualifier=closed.get(proof.id,parent.id)?.statement
        if(qualifier) break
      }
      if(!eligible(qualifier) || !qualifier.includes(scope.slice('profile:'.length))) return false
    }
    const source=proofs.some(p=>p.origin.startsWith('excerpt:')&&!p.origin.startsWith('excerpt:desk:'))?'codex_excerpt':
      proofs.some(p=>p.origin.startsWith('excerpt:desk:'))?'desk_review':'archived_turn'
    return {source,qualifier}
  }
  function recall(input) {
    const q=profileQuery.parse(input)
    const recent=q.scope==='近期变化'
    if(recent && (q.facet || q.history)) return {status:'invalid_request'}
    if(q.history && !q.facet) return {status:'specify_facet'}
    return view(()=>{
      if(policy.guard.paused()) return skipped
      const now=Date.now()
      const rows=recent?sql(`SELECT id,origin,uid,kind,version FROM available WHERE kind='claim'
        AND origin GLOB 'profile:*' ORDER BY head DESC LIMIT 40`).all():
        sql(`SELECT o.id,o.origin,o.uid,o.kind,o.version FROM claims c JOIN available o ON o.id=c.object_id
        WHERE c.current=1 AND c.scope=? ${q.facet?'AND c.facet=?':''}
        AND o.origin GLOB 'profile:*' ORDER BY c.object_id DESC LIMIT 40`)
        .all('profile:'+q.scope,...(q.facet?[q.facet]:[]))
      const results=[]
      for(const obj of rows) {
        const layer=obj.origin.split(':')[1]
        const latestSource=visible(obj,obj.version)
        if(!latestSource) continue
        const versions=sql(`SELECT c.version,c.scope,c.statement,c.facet,c.basis,c.state,c.valid_until AS expires,
          h.occurred AS recordedAt,h.seq FROM claims c JOIN changes h ON h.object_id=c.object_id AND h.version=c.version
          WHERE c.object_id=? AND c.request_id GLOB 'profile:*' ORDER BY c.version DESC LIMIT ?`)
          .all(obj.id,q.history?q.limit:1)
        let next
        for(const row of versions) {
          const proof=row.version===obj.version?latestSource:visible(obj,row.version)
          if(!proof || !eligible(row.statement)) continue
          const {source,qualifier}=proof
          const usage=usageOf(row,obj.version,next,now)
          next=row
          const current=usage==='active'
          if(!q.history && !recent && !current) continue
          results.push({...row,scope:row.scope.slice('profile:'.length),layer,source,qualifier,current,usage,
            verify:source==='codex_excerpt'||row.state==='candidate'})
        }
      }
      results.sort((a,b)=>b.seq-a.seq)
      // A more specific time window can be outside the bounded recent list.
      // Check only that facet's indexed slots, never scan the archive.
      const winners=new Map()
      const complete=!!q.facet || rows.length<40
      if(complete) for(const r of results) {
        if(!r.current) continue
        const key=JSON.stringify([r.scope,r.facet])
        if(!winners.has(key) || priority.indexOf(r.layer)<priority.indexOf(winners.get(key)))
          winners.set(key,r.layer)
      }
      for(const r of results) {
        if(!r.current) continue
        const key=JSON.stringify([r.scope,r.facet])
        if(!winners.has(key)) {
          const candidates=sql(`SELECT o.id,o.uid,o.kind,o.version,o.origin,c.statement FROM claims c
            JOIN available o ON c.object_id=o.id WHERE c.current=1 AND c.scope=? AND c.facet=?
            AND c.state='accepted' AND (c.valid_until IS NULL OR c.valid_until>?)
            AND o.kind='claim' AND o.origin GLOB 'profile:*'`).all('profile:'+r.scope,r.facet,now)
          const best=candidates.map(c=>({...c,layer:c.origin.split(':')[1]}))
            .sort((a,b)=>priority.indexOf(a.layer)-priority.indexOf(b.layer))
            .find(c=>eligible(c.statement) && (c.layer===r.layer||visible(c,c.version)))
          winners.set(key,best?.layer)
        }
        if(winners.get(key)!==r.layer) {
          r.current=false
          r.usage='overridden'
          r.overriddenBy=winners.get(key)
        }
      }
      const items=results.filter(r=>recent||q.history||r.current).slice(0,q.limit)
        .map(({seq,usage,...item})=>recent||q.history?{...item,usage}:item)
      return {items}
    })
  }

  // The original statement and the later qualifier are independent sources.
  // Retiring the broad claim and issuing a narrower one must commit together.
  function narrow(text,source,now,target,expectedVersion,restriction=narrowTarget(text),desk=false) {
    if(!restriction || !eligible(text) || !expectedVersion || !priority.includes(target.layer) ||
       !policy.projectProfile('turn',source) || !policy.projectProfile('claim')) return skipped
    const {facet,layer,scope}=target
    const key=slotOf(target)
    const prev=catalog.find('claim',key)
    if(!prev || !visible(prev,prev.version) || !policy.canStore('claim',key)) return skipped
    if(prev.version!==expectedVersion || (source && source.head<=prev.head)) return {status:'conflict'}
    const old=ledger.public.inspect(prev.uid)
    if(old.state!=='accepted' || old.needsReview || !eligible(old.statement) ||
        (old.validUntil!=null && old.validUntil<=now)) return skipped
    const dest=restriction.scope
    let newKey
    if(dest) {
      if(scope!==broadScope.get(facet) || old.evidence.length!==1) return {status:'clarify',facets:[facet]}
      newKey=slotOf({scope:dest,facet,layer})
      if(!policy.canStore('claim',newKey)) return skipped
      if(catalog.find('claim',newKey)) return {status:'conflict'}
    }
    if(!source) {
      const origin=(desk?'excerpt:desk:':'excerpt:')+randomUUID()
      if(!policy.canStore('turn',origin)) return skipped
      messages.excerpt(origin,text)
      source=catalog.find('turn',origin)
    }
    const qualifier={uid:source.uid,version:1,part:'user',stance:'supports',quote:text,offset:0}
    const changes=[]
    function write(slot,area,fields) {
      const result=ledger.recordInTransaction({requestId:'profile:'+digest([source.uid,slot]),
        scope:'profile:'+area,facet,validFrom:new Date(now).toISOString(),...fields},slot)
      if(result.status!=='saved') throw Error('PROFILE_WRITE_FAILED')
      changes.push({scope:area,facet,layer,state:fields.state,version:result.version})
    }
    write(key,scope,{uid:prev.uid,expectedVersion,basis:'correction',state:'ended',statement:text,evidence:[qualifier]})
    if(dest) {
      const {uid,version,part,stance,quote,offset}=old.evidence[0]
      write(newKey,dest,{expectedVersion:0,basis:'self_report',state:'accepted',statement:old.statement,
        validUntil:old.validUntil==null?undefined:new Date(old.validUntil).toISOString(),
        evidence:[{uid,version,part,stance,quote,offset},qualifier]})
    }
    return {status:'saved',changes}
  }

  function save(text,source,now,expectedVersion,reject,reviewed,desk=false) {
    const target=correctionTarget(text)
    if(reject && (!eligible(text) || (!reviewed && target===undefined) || (target && target!==reject.facet) ||
        !expectedVersion || !priority.includes(reject.layer))) return skipped
    const facts=reject?[{...reject,statement:text,offset:0,correction:true}]:
      reviewed?[{...reviewed,statement:text,offset:0}]:extract(text,now)
    const native=!source
    if(!facts.length || !policy.projectProfile('turn',source) || !policy.projectProfile('claim')) return skipped
    if(native && facts.length>1) {
      // Only allow one intact general/specific contrast. Check both destinations
      // before recording any excerpt, and never blanket-overwrite two versions.
      const [a,b]=facts
      if(facts.length!==2 || expectedVersion || a.ended || b.ended ||
          a.scope!==broadScope.get(a.facet) || a.facet!==b.facet || a.scope===b.scope ||
          !/^[，,]$/u.test(text.slice(a.statement.length,b.offset)) ||
          a.offset!==0 || b.offset+b.statement.length!==text.replace(/[。！!]$/u,'').length) return skipped
      for(const fact of facts) {
        const key=slotOf(fact)
        if(!policy.canStore('claim',key)) return skipped
        const previous=catalog.find('claim',key)
        if(!previous) continue
        if(!visible(previous,previous.version)) return skipped
        const active=sql('SELECT statement,valid_until FROM claims WHERE object_id=? AND current=1').get(previous.id)
        if(active.statement!==fact.statement || (active.valid_until!==null && active.valid_until<=now))
          return {status:'conflict',scope:fact.scope,facet:fact.facet,layer:fact.layer}
      }
    } else if(native && !reviewed && !reject && !facts[0].contrast && facts[0].statement!==text.replace(/[。！!]$/u,'')) return skipped
    const changes=[]
    for(const fact of facts) {
      const slot=slotOf(fact)
      const prev=catalog.find('claim',slot)
      if(!policy.canStore('claim',slot) || (prev && !visible(prev,prev.version))) continue
      const old=prev && sql('SELECT statement,state,valid_until FROM claims WHERE object_id=? AND current=1').get(prev.id)
      // A delayed extraction must not put an earlier turn back on top of a correction.
      if(source && prev && source.head<=prev.head) continue
      if((fact.ended || reject) && !old) continue
      if(reject && prev.version!==expectedVersion) return {status:'conflict'}
      if(old?.statement===fact.statement && (old.valid_until===null || old.valid_until>now)) continue
      if(native && (expectedVersion??0)!==(prev?.version??0)) return {status:'conflict',version:prev?.version??0,
        scope:fact.scope,facet:fact.facet,layer:fact.layer}
      if(!source) {
        const origin=(desk?'excerpt:desk:':'excerpt:')+randomUUID()
        if(!policy.canStore('turn',origin)) return skipped
        messages.excerpt(origin,text)
        source=catalog.find('turn',origin)
      }
      const state=reject?'rejected':fact.ended?'ended':fact.scope==='兴趣'?'candidate':'accepted'
      const result=ledger.recordInTransaction({
        uid:prev?.uid,expectedVersion:prev?.version??0,requestId:'profile:'+digest([source.uid,slot]),
        facet:fact.facet,scope:'profile:'+fact.scope,statement:fact.statement,
        basis:prev&&fact.correction?'correction':'self_report',state,
        validFrom:new Date(now).toISOString(),validUntil:fact.end?new Date(fact.end).toISOString():undefined,
        evidence:[{uid:source.uid,version:1,part:'user',stance:'supports',quote:fact.statement,offset:fact.offset}]
      },slot)
      if(result.status==='saved') changes.push({scope:fact.scope,facet:fact.facet,layer:fact.layer,state,version:result.version})
      else if(result.status!=='duplicate' && result.status!=='key_conflict') throw Error('PROFILE_WRITE_FAILED')
    }
    return changes.length?{status:'saved',changes}:{status:'unchanged'}
  }
  function fromTurn(sourceId,expectedText,previous=[]) {
    return transaction(()=>{
      const source=catalog.find('turn',sourceId)
      if(!source || !messages.canDerive(sourceId) || !policy.projectProfile('turn',source)) return skipped
      const row=sql('SELECT user_text,created_at FROM transcripts WHERE source_id=?').get(sourceId)
      if(row.user_text!==expectedText) return skipped
      const target=correctionTarget(expectedText)
      if(narrowTarget(expectedText)) {
        if(previous.length!==1) return {status:'clarify',facets:previous.map(x=>x.facet)}
        return narrow(expectedText,source,Date.parse(row.created_at),previous[0],previous[0].version)
      }
      if(target!==undefined) {
        const matches=previous.filter(x=>!target||x.facet===target)
        if(matches.length!==1) return {status:'clarify',facets:previous.map(x=>x.facet)}
        const {scope,facet,layer,version}=matches[0]
        return save(expectedText,source,Date.parse(row.created_at),version,{scope,facet,layer})
      }
      return save(row.user_text,source,Date.parse(row.created_at))
    })
  }
  function capture(input) {
    const q=excerptInput.parse(input)
    if(q.narrow && q.reject) return {status:'invalid_request'}
    if(q.narrow) return transaction(()=>narrow(q.text,null,Date.now(),q.narrow,q.expectedVersion))
    return transaction(()=>save(q.text,null,Date.now(),q.expectedVersion,q.reject))
  }
  // A desk correction targets exactly the version shown, never the latest lookalike.
  function revise({scope,facet,layer,version,action,text}){
    return transaction(()=>{
      if(policy.guard.paused())return skipped
      const ref={scope,facet,layer}
      const row=recall({scope,facet,history:true,limit:8}).items?.find(r=>r.layer===layer)
      if(!row||row.version!==version||!['active','overridden','candidate'].includes(row.usage))return {status:'conflict'}
      const now=Date.now()
      if(action==='reject')return save('这条记录记错了',null,now,version,ref,ref,true)
      if(action==='end')return save('这条记录已不适用',null,now,version,null,{...ref,ended:true,correction:true},true)
      if(action!=='replace'||!eligible(text))return skipped
      const restriction=narrowTarget(text)
      if(restriction?.scope)return narrow(text,null,now,ref,version,restriction,true)
      const facts=extract(text,now)
      const fact=facts[0]
      if(facts.length!==1||fact.ended||fact.statement!==text.replace(/[。！!]$/u,'')||
        fact.scope!==scope||fact.layer!==layer||fact.facet!==facet)return {status:'different_scope'}
      return save(text,null,now,version,null,{...fact,correction:true},true)
    })
  }
  // Retired user evidence stays inspectable but must not return via automatic history recall.
  function retiredEvidence(uid){
    return !!sql(`SELECT 1 FROM objects o JOIN claim_evidence e ON e.source_id=o.id
      JOIN claims c ON c.object_id=e.claim_id AND c.version=e.claim_version
      WHERE o.uid=? AND c.request_id GLOB 'profile:*' AND
        (c.current=0 OR c.state IN ('ended','rejected') OR c.valid_until<=?) LIMIT 1`).get(uid,Date.now())
  }
  function forQuestion(text,topic) {
    if(!eligible(text) || /开发|调试|代码审查|改代码|测试|软件架构|数据库|前端|后端/.test(text)) return []
    const scopes=[]
    if(/规划|安排|有(?:点|一会儿)?空|日程|今天做什么|空档/.test(text)) scopes.push('日程')
    if(/操作系统|电脑|装软件|安装环境/.test(text)) scopes.push('设备')
    if(/学|练习|继续|复习|讲解|教我|讲讲/.test(text)) {
      const named=/^(?:请|帮我)?(?:教我|讲讲|讲解|学习|复习|练习|继续学习|继续学|接着学|继续)\s*([\p{L}\p{N}+#.-]{1,24}?)(?:的|[，,。？?！!\s]|$)/u.exec(text.trim())
      if(!topic && named) topic=named[1]
      if(topic && topic.length<=48 && topic!=='近期变化') scopes.push(topic)
      scopes.push('学习')
    }
    if(!scopes.length && !/解释|讲讲|回答|介绍一下|总结一下/.test(text)) return []
    scopes.push('通用')
    return view(()=>{
      const items=[],seen=new Set()
      for(const scope of scopes) {
        const relevant=scope==='通用'
          ? ['回答详略','回答顺序'].flatMap(facet=>recall({scope,facet,limit:1}).items??[])
          : recall({scope}).items??[]
        for(const r of relevant) {
          if(seen.has(r.facet)) continue
          seen.add(r.facet)
          items.push({scope,facet:r.facet,statement:r.statement,qualifier:r.qualifier,layer:r.layer,verify:r.verify,version:r.version})
          if(items.length===4) return items
        }
      }
      return items
    })
  }
  // No transaction spans inference or human review. Keep evidence and versions
  // inside the closure and revalidate both before display and under the write lock.
  function prepareSemantic({sourceId,...input}) {
    const parsed=semanticInput.safeParse(input)
    if(!parsed.success || !shouldResolve(parsed.data)) return
    const {text,targets}=parsed.data
    const epoch=policy.guard.epoch()
    function snapshot() {
      if(epoch!==policy.guard.epoch() || !policy.projectProfile('claim')) return
      const source=sourceId===undefined?null:catalog.find('turn',sourceId)
      if(!policy.projectProfile('turn',source)) return
      if(sourceId!==undefined && (!source || !messages.canDerive(sourceId) ||
        sql('SELECT user_text FROM transcripts WHERE source_id=?').get(sourceId)?.user_text!==text)) return
      const rows=[]
      for(const ref of targets) {
        const obj=catalog.find('claim',slotOf(ref))
        if(!obj || obj.version!==ref.version || !visible(obj,obj.version) ||
          (source && source.head<=obj.head)) return
        const old=ledger.public.inspect(obj.uid)
        if(old.state!=='accepted' || old.needsReview || !eligible(old.statement) ||
          (old.validUntil!=null && old.validUntil<=Date.now())) return
        rows.push(old.statement)
      }
      return {source,rows}
    }
    if(!view(snapshot)) return
    const packet={text,targets:targets.map(({scope,facet,layer})=>({scope,facet,layer}))}
    return {packet,review(raw) {
      const plan=validateDecision(raw,parsed.data)
      if(!plan) return
      const {action,scope,facet,layer,subject,version}=plan
      function check() {
        const state=snapshot()
        if(!state) return
        if(action==='report' || action==='narrow') {
          const key=slotOf({scope:subject||scope,facet,layer})
          if(catalog.find('claim',key) || !policy.canStore('claim',key)) return
        }
        return state
      }
      const before=view(check)
      if(!before) return {status:'conflict'}
      const preview={action:'profile_proposal',operation:action,scope,facet,layer,subject,text,
        previous:before.rows[raw.target]}
      return {preview,commit:()=>transaction(()=>{
        const after=check()
        if(!after || after.source?.uid!==before.source?.uid || digest(after.rows)!==digest(before.rows))
          return {status:'conflict'}
        const now=Date.now(),ref={scope,facet,layer}
        if(action==='report') return save(text,after.source,now,0,null,ref)
        if(action==='reject') return save(text,after.source,now,version,ref,ref)
        return narrow(text,after.source,now,ref,version,subject?{scope:subject}:{past:true})
      })}
    }}
  }
  return {fromTurn,capture,recall,forQuestion,prepareSemantic,revise,retiredEvidence}
}
