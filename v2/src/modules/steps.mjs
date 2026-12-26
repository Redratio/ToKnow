// Each slot has its own sparse index. The historical payload remains canonical.
const slots=['assessment','steps[0]','steps[1]','steps[2]']
const historySQL=`SELECT r.version,r.part,r.exercise,r.basis,r.help,r.created_at,
  r.source_id LIKE 'codex:%' OR EXISTS(SELECT 1 FROM learning_receipts WHERE revision=r.seq) AS needsSource,
  (SELECT t.happened FROM event_times t JOIN objects o ON o.id=t.object_id
    WHERE o.kind='learning' AND o.origin=r.topic AND t.version=r.version AND t.current=1
    AND t.basis='explicit' AND t.ends IS NULL) AS happened
  FROM (${slots.map(key=>`SELECT seq,source_id,version,created_at,topic,json_extract(payload,'$.${key}') part,
    json_extract(payload,'$.exercise') exercise,json_extract(payload,'$.basis') basis,
    json_extract(payload,'$.assistance') help FROM revisions
    WHERE topic=? AND json_type(payload,'$.${key}')='object'
    AND json_extract(payload,'$.${key}.node')=?
    AND json_extract(payload,'$.${key}.blockedBy') IS NULL`).join(' UNION ALL ')}) r
  ORDER BY r.version DESC`

export function assessments(item) {
  return item.assessment?[item.assessment,...item.steps??[]]:[]
}

// A formula repeated inside a longer quote is not a second independent error.
export function overlappingErrors(item) {
  const failed=assessments(item).filter(a=>a.support && !a.blockedBy &&
    ['incorrect','partial'].includes(a.result))
  const parts=failed.map(a=>a.support.normalize('NFKC').replace(/\s+/gu,''))
  return failed.some((a,i)=>failed.slice(0,i).some((b,j)=>
    (a.difficulty && a.difficulty===b.difficulty || a.error && a.error===b.error) &&
    (parts[i].includes(parts[j]) || parts[j].includes(parts[i]))))
}

export function validSteps(item,nodes) {
  if(item.steps && (!item.assessment || !item.exercise || overlappingErrors(item))) return false
  const parts=assessments(item)
  if(item.steps && item.assistance!=='none' &&
    parts.every(a=>a.blockedBy || a.assistance==='none')) return false
  const names=new Set(),proof=new Set()
  for(const a of parts) {
    if(!nodes.some(n=>n.name===a.node) || names.has(a.node)) return false
    if(a.difficulty && (!a.support || a.blockedBy || a.probe==='explore' || item.basis==='inference' ||
      !(a.error || ['partial','incorrect'].includes(a.result) || ['hint','solution'].includes(a.assistance??item.assistance)))) return false
    if(a.component && (!a.support || a.blockedBy || a.component===a.node || a.combines)) return false
    if(a.probe==='explore' && (a.result!=='uncertain' || !a.component || a.error ||
        (a.replaces && item.basis!=='correction'))) return false
    if(a.support && !item.attempt.includes(a.support)) return false
    if(a.assistedAt && (a.blockedBy || !['hint','solution'].includes(a.assistance??item.assistance))) return false
    if(a.explanation && (!a.support || a.blockedBy || item.basis==='inference')) return false
    if(a.error && a.result==='correct') return false
    if(a.probe==='transfer' && (!a.change || !item.exercise)) return false
    if(a.probe==='recall' && !item.exercise) return false
    if(a.assistance && !item.steps && a.assistance!==item.assistance) return false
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
  const cache=new Map(),byVersion=new Map(),replaced=new Map()
  const permissions=new Map()
  let reusable=!preview
  function rows(node) {
    if(!cache.has(node)) {
      const data=[]
      const part=preview && assessments(preview).find(a=>a.node===node && !a.blockedBy)
      if(part) data.push({preview:true,version:preview.expectedVersion+1,part,happened:now,
        exercise:preview.exercise,basis:preview.basis,help:part.assistance??preview.assistance})
      // Stream only this node's indexed assessments. Never discard a still-valid
      // explanation just because many routine attempts followed it.
      for(const r of sql(historySQL).iterate(...slots.flatMap(()=>[topic,node]))) {
        if(r.needsSource || r.happened>now || Date.parse(r.created_at)>now) reusable=false
        if(r.happened>now) r.happened=null
        if(!permissions.has(r.version)) permissions.set(r.version,allowed(r.version,r.needsSource))
        if(!permissions.get(r.version)) continue
        r.part=JSON.parse(r.part)
        r.help=r.part.assistance??r.help
        data.push(r)
      }
      cache.set(node,data)
      byVersion.set(node,new Map(data.map(r=>[r.version,r])))
      replaced.set(node,new Set(data.filter(r=>r.part.replaces && r.basis!=='inference').map(r=>r.part.replaces)))
    }
    return cache.get(node)
  }
  function supported(r) {
    return r.part.combines?.every(name=>{
      rows(name)
      const other=byVersion.get(name).get(r.version)
      return other?.basis==='observed' && !other.part.component && other.help==='none' && other.part.result==='correct' &&
        !replaced.get(name).has(r.version) && supported(other)
    })
    ??true
  }
  const read=node=>rows(node).map(r=>({...r,combined:supported(r)}))
  read.reusable=()=>reusable
  return read
}
