import {DatabaseSync} from 'node:sqlite'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {existsSync} from 'node:fs'
import {databaseName,wrapDatabase} from '../db/database.mjs'
import {services} from '../store.mjs'
import {readDatabase,checkConnection,matchesRevision} from './check.mjs'
import {reviewCopy} from './transfer.mjs'
import {decodeMessages} from '../modules/message-codec.mjs'
import {likelySensitive,containsSecret} from '../core/privacy.mjs'

const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const safe=text=>!containsSecret(text)&&!likelySensitive(text)
const groups=[['title'],['detail'],['due','done','remindAt','adaptive']]
const names=['标题','备注','日期、完成状态和提醒']
const pick=(r,fields)=>fields.map(f=>r[f]??null)
const describe=(r,i)=>i===2?[r.done?'已完成':'未完成',r.due??'无截止日期',r.remindAt?'提醒 '+r.remindAt:'无提醒',r.adaptive?'弹性':''].join(' '):r[groups[i][0]]||'空'

// Both replicas retain their initial revisions. Only a contiguous shared
// history proves a common base. Delivery state is never replayed as a new alarm.
function dailyPlan(local,remote,origin){
  const fields='category,title,detail,due,done,remindAt,adaptive'
  function history(db){
    const rows=db.sql('SELECT o.version AS head,d.version,d.current,'+fields+
      ' FROM objects o LEFT JOIN daily_entries d ON o.id=d.object_id WHERE o.kind=? AND o.origin=? ORDER BY d.version').all('daily',origin)
    if(rows.some((r,i)=>r.head!==rows.length||r.version!==i+1||r.current!==Number(r.version===r.head)))return
    // Keep the original payload shape so prior merge receipts still match.
    return rows.map(({head,version,current,...entry})=>entry)
  }
  const a=history(local),b=history(remote)
  if(!a||!b)return
  const left=a.at(-1),right=b.at(-1)
  if(!right||!safe(right.title+'\n'+right.detail))return
  if(!left){
    if(right.done||right.remindAt)return
    const {done,...entry}=right
    const matches=local.sql("SELECT o.uid,d.* FROM daily_entries d JOIN available o ON o.id=d.object_id WHERE current=1 AND title=? AND category=? LIMIT 8").all(right.title,right.category)
    if(matches.some(m=>!eligible(local,{...m,id:m.object_id,kind:'daily'})||!safe(m.detail)))return
    if(matches.some(m=>groups.every(g=>same(pick(m,g),pick(right,g)))))return false
    const prompts=matches.length?[{label:right.title+' · 同名但没有共同历史',
      local:'仅保留本机已有记录',incoming:'另存一条 · '+(right.due??'')+' '+right.detail}]:[]
    return {key:digest(b),prompts,apply:(api,obj,choices)=>prompts.length&&choices[0]!=='1'?
      {status:'unchanged'}:api.localDaily.create({...entry,adaptive:!!entry.adaptive})}
  }
  let n=0
  while(n<Math.min(a.length,b.length)&&same(a[n],b[n]))n++
  if(!n)return
  if(n===b.length||same(left,right))return false
  const base=a[n-1],patch={},prompts=[],optional=[]
  for(const [i,group] of groups.entries()){
    const l=pick(left,group),r=pick(right,group),old=pick(base,group)
    if(same(l,r)||same(r,old))continue
    const change=Object.fromEntries(group.map(k=>[k,['done','adaptive'].includes(k)?!!right[k]:right[k]]))
    if(!same(l,old)||i===2&&(left.remindAt||right.remindAt)){
      if(right.remindAt&&Date.parse(right.remindAt)<=Date.now())return
      prompts.push({label:left.title+' · '+names[i],local:describe(left,i),incoming:describe(right,i)})
      optional.push(change)
    }else Object.assign(patch,change)
  }
  if(!prompts.length&&!Object.keys(patch).length)return false
  return {key:digest(b),prompts,apply(api,obj,choices){
    for(const [i,p] of optional.entries())if(choices[i]==='1')Object.assign(patch,p)
    if(!Object.keys(patch).length)return {status:'unchanged'}
    return api.localDaily.edit({uid:obj.uid,expectedVersion:obj.version,...patch})
  }}
}

function learningPlan(local,remote,origin){
  function rows(db){
    const records=db.sql(`SELECT o.version AS head,r.topic,r.version,r.request_id,r.source_id,r.payload,r.created_at,l.source_id receipt
      FROM objects o LEFT JOIN revisions r ON r.topic=o.origin LEFT JOIN learning_receipts l ON l.revision=r.seq
      WHERE o.kind='learning' AND o.origin=? ORDER BY r.version`).all(origin)
    if(records.some((r,i)=>r.head!==records.length||r.version!==i+1||!matchesRevision(r)))return
    return records.map(({payload,created_at,receipt})=>({payload,created_at,receipt}))
  }
  const a=rows(local),b=rows(remote)
  if(!a||!b)return
  if(a.some((r,i)=>i<b.length&&(r.payload!==b[i].payload||r.receipt!==b[i].receipt)))return
  if(a.length>=b.length)return false
  const tail=b.slice(a.length)
  if(remote.sql('SELECT 1 FROM study_refs WHERE topic=? AND progress>? LIMIT 1').get(origin,a.length))return
  for(const row of tail){
    const q=JSON.parse(row.payload)
    if(q.citationDigest||!safe(q.attempt+' '+q.nextExercise))return
    row.link=row.receipt??(q.sourceId.startsWith('codex:')?q.sourceId:null)
    if(row.link&&!transferableTurn(local,remote,row.link))return
  }
  return {key:digest(b),prompts:[],apply(api){
    for(const row of tail){
      if(row.link&&!transferableTurn(local,remote,row.link,{applied:true}))return {status:'skipped'}
      const item=JSON.parse(row.payload)
      const result=api.replay(item,row.created_at)
      if(result.status!=='saved')return result
      if(row.receipt)local.sql('INSERT INTO learning_receipts SELECT seq,? FROM revisions WHERE request_id=?').run(row.receipt,item.requestId)
    }
    return {status:'saved'}
  }}
}

function turnPlan(local,remote,origin){
  const get=db=>db.sql('SELECT * FROM transcripts WHERE source_id=?').get(origin)
  const r=get(remote)
  if(!r||!r.assistant_text)return
  if([local,remote].some(db=>db.sql('SELECT 1 FROM excluded_threads WHERE id=?').get(r.conversation_id)))return
  const prior=get(local)
  let messages
  try{
    messages=decodeMessages(r)
    if(prior)return prior.user_text===r.user_text&&prior.assistant_text===r.assistant_text&&
      prior.conversation_id===r.conversation_id&&prior.daily_only===r.daily_only&&same(decodeMessages(prior),messages)?false:undefined
  }catch{ return } // A damaged conversation cannot be used as evidence either.
  if(!safe(r.user_text+'\n'+r.assistant_text))return
  if(messages?.some(m=>!safe(m.text)))return
  return {key:digest(r),prompts:[],apply(api){
    const images=new Map()
    for(const row of remote.sql('SELECT i.* FROM transcript_images t JOIN images i USING(digest) WHERE t.source_id=?').iterate(origin))
      images.set(row.digest,{type:row.mime,bytes:Buffer.from(row.bytes)})
    return api.archive({policy:'record',sourceId:origin,conversationId:r.conversation_id,user:r.user_text,
      assistant:r.assistant_text,...(messages?{messages}:{})},images,[],!!r.daily_only,r.created_at)
  }}
}

// Derived records must not disclose a conversation that either side excluded.
// A matching local turn is usable, but a divergent or unreadable one is not.
function transferableTurn(local,remote,origin,{reviewExcerpt=false,applied=false}={}){
  const find=db=>db.sql("SELECT * FROM objects WHERE kind='turn' AND origin=?").get(origin)
  const source=find(remote),prior=find(local)
  if(!source||!eligible(remote,source)||!eligible(local,prior))return false
  if(!prior&&local.sql("SELECT 1 FROM access_rules WHERE scope='turn'").get())return false
  const sameId=local.sql('SELECT id FROM objects WHERE uid=?').get(source.uid)
  if(sameId&&sameId.id!==prior?.id)return false
  // A desk correction deliberately stores an excerpt without an assistant
  // reply. Only the explicit conflict decision can carry the correction over.
  if(reviewExcerpt&&origin.startsWith('excerpt:desk:')){
    const get=db=>db.sql("SELECT user_text FROM transcripts WHERE source_id=? AND conversation_id=? AND assistant_text=''").get(origin,origin)
    const excerpt=get(remote)
    return !!excerpt&&(!prior||get(local)?.user_text===excerpt.user_text)&&
      ![local,remote].some(db=>db.sql('SELECT 1 FROM excluded_threads WHERE id=?').get(origin))
  }
  const plan=turnPlan(local,remote,origin)
  return applied?plan===false:plan!==undefined
}

function profilePlan(local,remote,origin){
  if(!origin.startsWith('profile:长期:'))return
  const get=db=>db.sql("SELECT c.* FROM claims c JOIN objects o ON o.id=c.object_id WHERE o.kind='claim' AND o.origin=? AND c.current=1").get(origin)
  const a=get(local),b=get(remote)
  if(a?.fingerprint===b?.fingerprint)return false
  if(!b||b.state!=='accepted'||!['self_report','correction'].includes(b.basis)||!safe(b.statement)||a&&(a.state!=='accepted'||!safe(a.statement)))return
  if(a?.statement===b.statement)return false
  const scope=b.scope.replace(/^profile:/,'')
  if(a&&local.sql('SELECT 1 FROM claims WHERE object_id=? AND fingerprint=?').get(a.object_id,b.fingerprint))return false
  for(const [db,row] of [[local,a],[remote,b]]){
    if(!row)continue
    const proof=services(db).profile.recall({scope,facet:b.facet}).items?.find(r=>r.layer==='长期')
    if(proof?.statement!==row.statement||proof.qualifier)return
  }
  const proof=remote.sql(`SELECT o.kind,o.origin,t.user_text,e.part FROM claim_evidence e
    LEFT JOIN objects o ON o.id=e.source_id LEFT JOIN transcripts t ON t.source_id=o.origin
    WHERE e.claim_id=? AND e.claim_version=?`).all(b.object_id,b.version)
  const canUseProof=applied=>proof.length&&proof.every(row=>row.kind==='turn'&&row.part==='user'&&
    transferableTurn(local,remote,row.origin,{reviewExcerpt:!!a&&b.basis==='correction',applied}))
  if(!canUseProof(false))return
  if(!a){
    if(proof.length!==1||proof[0].user_text!==b.statement||b.basis!=='self_report')return
    return {key:b.fingerprint,prompts:[{label:scope+' · '+b.facet,local:'不增加偏好',incoming:b.statement}],
      apply(api,obj,choices){
        if(choices[0]!=='1')return {status:'unchanged'}
        if(!canUseProof(true))return {status:'skipped'}
        const saved=api.profile.fromTurn(proof[0].origin,b.statement)
        if(saved.changes?.length!==1||saved.changes[0].facet!==b.facet)throw Error('INELIGIBLE')
        return saved
      }}
  }
  return {key:b.fingerprint,prompts:[{label:scope+' · '+b.facet,local:a.statement,incoming:b.statement}],
    apply(api,obj,choices){
      if(choices[0]!=='1')return {status:'unchanged'}
      if(!canUseProof(true))return {status:'skipped'}
      return api.profile.revise({scope,facet:b.facet,layer:'长期',version:obj.version,action:'replace',text:b.statement})
    }}
}

const planners={turn:turnPlan,daily:dailyPlan,learning:learningPlan,claim:profilePlan}
function eligible(db,obj){
  return !obj||(!db.sql('SELECT 1 FROM hidden WHERE object_id=?').get(obj.id)&&
    !db.sql("SELECT 1 FROM privacy_labels WHERE object_id=? AND level<>'ordinary'").get(obj.id)&&
    !db.sql('SELECT 1 FROM access_rules WHERE scope IN (?,?) LIMIT 1').get(obj.uid,obj.kind))
}

// A cloned library usually shares almost every row. Compare exact payloads in
// SQLite before crossing into JS. Equal version numbers alone prove nothing.
// Both snapshots are read-only here. On apply, peer is already write-locked
// by the primary connection. Only skip rows, never authorize a write here.
function candidates(source,stats){
  const allowed=(schema,id)=>`
    NOT EXISTS(SELECT 1 FROM ${schema}.hidden WHERE object_id=${id}.id)
    AND NOT EXISTS(SELECT 1 FROM ${schema}.privacy_labels WHERE object_id=${id}.id AND level<>'ordinary')
    AND NOT EXISTS(SELECT 1 FROM ${schema}.access_rules WHERE scope=${id}.uid)
    AND NOT EXISTS(SELECT 1 FROM ${schema}.access_rules WHERE scope=${id}.kind)`
  const sameTurn=`EXISTS(SELECT 1 FROM main.transcripts t JOIN peer.transcripts u USING(source_id)
    WHERE t.source_id=o.origin AND t.assistant_text<>'' AND t.conversation_id=u.conversation_id
    AND t.daily_only=u.daily_only AND t.user_text=u.user_text AND t.assistant_text=u.assistant_text
    AND t.messages IS u.messages AND t.message_digest IS u.message_digest
    AND NOT EXISTS(SELECT 1 FROM main.excluded_threads WHERE id=t.conversation_id)
    AND NOT EXISTS(SELECT 1 FROM peer.excluded_threads WHERE id=t.conversation_id))`
  const sameDaily=`EXISTS(SELECT 1 FROM main.daily_entries d JOIN peer.daily_entries e
    ON e.object_id=p.id AND e.version=p.version
    WHERE d.object_id=o.id AND d.version=o.version AND d.current=1 AND e.current=1
    AND d.category=e.category AND d.title=e.title AND d.detail=e.detail AND d.due IS e.due
    AND d.done=e.done AND d.remindAt IS e.remindAt AND d.adaptive=e.adaptive)`
  const kinds="o.kind IN ('turn','daily','learning','claim')"
  stats.unchanged=source.prepare('SELECT count(*) n FROM main.objects o WHERE '+kinds).get().n
  return source.prepare(`SELECT o.* FROM main.objects o LEFT JOIN peer.objects p ON p.id=o.id
    WHERE ${kinds} AND CASE
      WHEN p.uid IS NOT o.uid OR p.kind<>o.kind OR p.origin<>o.origin THEN 1
      WHEN NOT (${allowed('main','o')} AND ${allowed('peer','p')}) THEN 1
      WHEN o.kind='turn' THEN NOT ${sameTurn}
      WHEN o.kind='daily' THEN NOT ${sameDaily}
      ELSE 1 END ORDER BY o.id`).iterate()
}

// A preview is read-only. Recompute it under a write lock before applying any
// decision. Individual validation failures leave that item in the side copy.
export function merge(root,path,approval){
  if(existsSync(join(root,'.switch.json')))throw Error('SWITCH_PENDING')
  reviewCopy(root,path)
  const file=join(root,'learning',databaseName)
  readDatabase(file).close()
  const db=approval?new DatabaseSync(file):readDatabase(file)
  let source
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1500; '+(approval?'BEGIN IMMEDIATE':'BEGIN'))
    source=readDatabase(join(path,databaseName))
    source.prepare('ATTACH DATABASE ? AS peer').run(file)
    source.exec('BEGIN')
    const a=wrapDatabase(db),b=wrapDatabase(source)
    if([a,b].some(d=>d.sql('SELECT 1 FROM recording_pause').get()))throw Error('MERGE_PAUSED')
    const api=services({...a,transaction:fn=>fn()},{merging:true})
    const questions=[],actions=[],stamp=createHash('sha256'),heldByKind={turn:0,daily:0,learning:0,claim:0,restricted:0}
    const stats={turn:0,daily:0,claim:0,learning:0,unchanged:0,held:0}
    for(const d of [a,b])stamp.update(JSON.stringify([d.sql('SELECT max(seq) n FROM changes').get(),d.sql('SELECT * FROM policy_clock').get()]))
    for(const obj of candidates(source,stats)){
      stats.unchanged--
      const local=a.sql('SELECT * FROM objects WHERE kind=? AND origin=?').get(obj.kind,obj.origin)
      const match=a.sql('SELECT * FROM objects WHERE uid=?').get(obj.uid)
      if(match&&match.id!==local?.id||!eligible(b,obj)||!eligible(a,local)||
        (!local&&a.sql('SELECT 1 FROM access_rules WHERE scope=?').get(obj.kind))){stats.held++;heldByKind.restricted++;continue}
      const plan=planners[obj.kind](a,b,obj.origin)
      if(!plan){
        if(plan===false)stats.unchanged++
        else{stats.held++;heldByKind[obj.kind]++}
        continue
      }
      const id=digest([obj.uid,plan.key])
      if(a.sql('SELECT 1 FROM merge_receipts WHERE fingerprint=?').get(id)){stats.unchanged++;continue}
      const offset=questions.length
      questions.push(...plan.prompts)
      stamp.update(JSON.stringify([id,local?.uid,local?.version,plan.prompts]))
      stats[obj.kind]++
      actions.push({id,offset,obj,local,plan})
    }
    const token=stamp.digest('hex')
    if(!approval)return {status:'preview',stats,questions,token,heldByKind}
    if(approval.token!==token||typeof approval.choices!=='string'||approval.choices.length!==questions.length||
       /[^012]/.test(approval.choices))throw Error('MERGE_STALE')
    let saved=0
    actions.sort((x,y)=>Number(y.obj.kind==='turn')-Number(x.obj.kind==='turn'))
    for(const {id,offset,obj,local,plan} of actions){
      const choices=approval.choices.slice(offset,offset+plan.prompts.length)
      if(choices.includes('2')){stats.held++;continue}
      db.exec('SAVEPOINT apply_item')
      try{
        const result=plan.apply(api,local,choices)
        if(!['saved','unchanged','duplicate'].includes(result.status))throw Error('INELIGIBLE')
        if(!local&&result.status==='saved'){
          const created=a.sql('SELECT * FROM objects WHERE kind=? AND origin=?').get(obj.kind,obj.origin)
          if(obj.kind==='daily')a.sql('UPDATE objects SET origin=?,uid=? WHERE uid=?').run(obj.origin,obj.uid,result.uid)
          else a.sql('UPDATE objects SET uid=? WHERE id=?').run(obj.uid,created.id)
        }
        a.sql('INSERT INTO merge_receipts VALUES(?,?,?)').run(id,choices||'auto',Date.now())
        db.exec('RELEASE apply_item')
        if(result.status==='saved')saved++
      }catch(e){
        db.exec('ROLLBACK TO apply_item; RELEASE apply_item')
        if(e.code?.startsWith('ERR_SQLITE'))throw e
        stats.held++
      }
    }
    if(actions.length)checkConnection(db)
    db.exec('COMMIT')
    return {status:'merged',saved,held:stats.held}
  }finally{source?.close();db.close()}
}
