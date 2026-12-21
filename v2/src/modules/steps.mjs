// Each slot has its own sparse index. The historical payload remains canonical.
const slots=['assessment','steps[0]','steps[1]','steps[2]']
const historySQL=`SELECT r.version,r.payload,r.created_at,
  (SELECT t.happened FROM event_times t JOIN objects o ON o.id=t.object_id
    WHERE o.kind='learning' AND o.origin=r.topic AND t.version=r.version AND t.current=1
    AND t.basis='explicit' AND t.ends IS NULL AND t.happened<=?) AS happened
  FROM (${slots.map(key=>`SELECT version,payload,created_at,topic FROM revisions
    WHERE topic=? AND json_type(payload,'$.${key}')='object'
    AND json_extract(payload,'$.${key}.node')=?
    AND json_extract(payload,'$.${key}.blockedBy') IS NULL`).join(' UNION ALL ')}) r
  ORDER BY r.version DESC LIMIT 12`

export function assessments(item) {
  return item.assessment?[item.assessment,...item.steps??[]]:[]
}

export function validSteps(item,nodes) {
  if(item.steps && (!item.assessment || !item.exercise)) return false
  const parts=assessments(item)
  if(item.steps && item.assistance!=='none' &&
    parts.every(a=>a.blockedBy || a.assistance==='none')) return false
  const names=new Set(),proof=new Set()
  for(const a of parts) {
    if(!nodes.some(n=>n.name===a.node) || names.has(a.node)) return false
    if(a.support && !item.attempt.includes(a.support)) return false
    if(a.assistedAt && (a.blockedBy || !['hint','solution'].includes(a.assistance??item.assistance))) return false
    if(a.explanation && (!a.support || a.blockedBy || item.basis==='inference')) return false
    if(a.error && a.result==='correct') return false
    if(a.probe==='transfer' && (!a.change || !item.exercise)) return false
    if(a.probe==='recall' && !item.exercise) return false
    if(a.assistance && !item.steps) return false
    if(a.blockedBy) {
      const cause=parts.find(x=>x.node===a.blockedBy)
      if(!names.has(a.blockedBy) || cause.result==='correct' || a.result!=='uncertain' ||
        a.support || a.probe || a.error || a.replaces || a.combines) return false
    } else if(item.steps) {
      if(!a.support || proof.has(a.support)) return false
      proof.add(a.support)
    }
    if(a.combines && (a.probe!=='transfer' || !a.support ||
        new Set(a.combines).size!==a.combines.length || !a.combines.every(n=>names.has(n)))) return false
    names.add(a.node)
  }
  return true
}

export function historyReader(sql,topic,now,allowed,preview) {
  const cache=new Map()
  function rows(node) {
    if(!cache.has(node)) {
      const data=sql(historySQL).all(now,...slots.flatMap(()=>[topic,node]))
      if(preview && assessments(preview).some(a=>a.node===node && !a.blockedBy))
        data.unshift({preview:true,version:preview.expectedVersion+1,payload:JSON.stringify(preview),happened:now})
      cache.set(node,data.slice(0,12).filter(r=>r.preview || allowed(r.version)).map(r=>{
        const item=JSON.parse(r.payload)
        const part=assessments(item).find(a=>a.node===node)
        return {...r,part,help:part.assistance??item.assistance,basis:item.basis}
      }))
    }
    return cache.get(node)
  }
  function supported(r) {
    return r.part.combines?.every(name=>{
      const history=rows(name)
      const other=history.find(x=>x.version===r.version)
      return other?.basis==='observed' && other.help==='none' && other.part.result==='correct' &&
        !history.some(x=>x.part.replaces===r.version && x.basis!=='inference') && supported(other)
    })
    ??true
  }
  return node=>rows(node).map(r=>({...r,combined:supported(r)}))
}
