import {captureImage,imageInput,fingerprint} from '../images.mjs'
import {recordingIntent,likelySensitive} from '../core/privacy.mjs'

const safe=text=>recordingIntent(text)==='normal'&&!likelySensitive(text)
export function deskState({sql,view,transaction},policy){
  const state=()=>sql('SELECT revision,payload FROM desk_state WHERE id=1').get()
  const enabled=()=>!policy.guard.paused() && policy.kindRules().find(r=>r.kind==='turn').allow.store
  function recent(before=Number.MAX_SAFE_INTEGER){
    return view(()=>{
      if(policy.guard.paused())return []
      return sql("SELECT uid,head FROM available WHERE kind='turn' AND head<? ORDER BY head DESC LIMIT 41").all(before)
    })
  }
  function load(){
    return view(()=>{
      const {revision,payload}=state()
      if(!enabled()||!payload)return {revision}
      const draft=JSON.parse(payload)
      const images=draft.images.map(digest=>{
        const bytes=Buffer.from(sql('SELECT bytes FROM desk_images WHERE digest=?').get(digest).bytes)
        if(fingerprint(bytes)!==digest)throw Error('INVALID_DRAFT_IMAGE')
        return {digest,url:imageInput(bytes).url,size:bytes.length}
      })
      return {revision,draft:{...draft,images}}
    })
  }
  function save({revision,images=[],...data}){
    if(!enabled())return {status:'skipped'}
    const buffer={images:new Map(),size:0}
    const blocked=!safe(data.text)
    const refs=blocked?[]:images.map(p=>{
      if(p.digest)return p.digest
      const item=captureImage(p,buffer)
      if(!item)throw Error('INVALID_IMAGE')
      return item.digest
    })
    return transaction(()=>{
      if(!enabled())return {status:'skipped'}
      if(state().revision!==revision)return {status:'conflict'}
      for(const [digest,img] of buffer.images)
        sql('INSERT OR IGNORE INTO desk_images VALUES(?,?)').run(digest,img.bytes)
      let total=0
      for(const digest of refs){
        const row=sql('SELECT length(bytes) AS size FROM desk_images WHERE digest=?').get(digest)
        if(!row || (total+=row.size)>32*1024*1024)throw Error('INVALID_DRAFT_SIZE')
      }
      sql('DELETE FROM desk_images WHERE digest NOT IN (SELECT value FROM json_each(?))').run(JSON.stringify(refs))
      const next=blocked?{anchor:data.anchor,picture:data.picture,topic:data.topic,version:data.version,
        learningUid:data.learningUid,text:'',images:[]}:{...data,images:refs}
      sql('UPDATE desk_state SET revision=revision+1,payload=? WHERE id=1').run(JSON.stringify(next))
      return {status:blocked?'blocked':'saved',revision:revision+1,images:refs}
    })
  }
  // A one-turn selection or a desk-specific grant. Explicit denies always win.
  function reusable(uid){
    return view(()=>{
      const row=sql("SELECT id FROM available WHERE uid=? AND kind='turn'").get(uid)
      return !!row && !policy.guard.paused() && (policy.guard.level(row.id)??'ordinary')==='ordinary'
        && policy.receiptAllowed(uid,'external')
    })
  }
  const mode=()=>sql("SELECT CASE WHEN semantic=1 AND mode='auto' THEN 'smart' ELSE mode END AS mode FROM desk_recall WHERE id=1").get().mode
  function setMode(value){
    return transaction(()=>{
      if(policy.guard.paused())return {status:'skipped'}
      if(value!==mode()){
        sql('UPDATE desk_recall SET mode=?,semantic=? WHERE id=1').run(value==='smart'?'auto':value,Number(value==='smart'))
        policy.guard.bump()
      }
      return {mode:mode()}
    })
  }
  function position(){
    return view(()=>{
      if(!enabled())return {}
      const {anchor,picture,reader,folded,topic,version}=JSON.parse(state().payload??'{}')
      return {anchor,picture,reader,folded,topic,version}
    })
  }
  function link(uid,topic,ref){
    if(!uid||!topic||policy.guard.paused())return
    sql(`INSERT OR IGNORE INTO desk_context
      SELECT t.id,l.id,b.id,?,?,? FROM available t JOIN available l ON l.kind='learning' AND l.origin=?
      LEFT JOIN available b ON b.kind='resource' AND b.uid=? WHERE t.kind='turn' AND t.uid=?`)
      .run(ref?.version??null,ref?.section??null,ref?.offset??null,topic,ref?.uid??null,uid)
  }
  function linked(uid,topic){
    const row=sql(`SELECT a.daily_only,c.turn,l.origin AS topic,b.uid,c.edition AS version,c.section,c.start AS offset
      FROM available t JOIN transcripts a ON a.source_id=t.origin LEFT JOIN desk_context c ON t.id=c.turn
      LEFT JOIN available l ON l.id=c.learning LEFT JOIN available b ON b.id=c.book
      WHERE t.uid=? AND t.kind='turn'`).get(uid)
    if(row?.daily_only)return {daily:true,other:true}
    if(!row?.turn)return {}
    if(!row.topic||row.topic!==topic)return {other:true}
    const {uid:book,version,section,offset}=row
    return {same:true,material:book?{topic,uid:book,version,section,offset:offset??undefined}:undefined}
  }
  function related(topic){
    if(!topic||policy.guard.paused())return []
    return sql(`SELECT t.uid FROM available l JOIN desk_context c ON c.learning=l.id
      JOIN available t ON c.turn=t.id WHERE l.kind='learning' AND l.origin=? AND t.kind='turn'
      ORDER BY c.turn DESC LIMIT 12`).all(topic)
  }
  return {load,save,recent,reusable,mode,setMode,position,link,linked,related}
}
