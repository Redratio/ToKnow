import { z } from 'zod'
import { original } from './provenance.mjs'
const name=z.string().trim().min(1).max(128)
const receiver=z.object({provider:name,model:name}).strict()
const personalization=z.object({scope:name,facet:name,important:z.boolean().default(false)}).strict()

// Host-only projection. Never pass a client-controlled model ID or issue a raw
// archive search to the model. Revalidate each source before returning fragments.
export function contextService({sql,view},catalog,policy,memory,passages) {
  function forRecipient(identity) {
    const agent=identity===undefined?undefined:receiver.parse(identity)
    function allowed(obj,use) {
      if(!obj || !policy.canUse(obj.kind,obj.origin,'external',agent,use)) return false
      if(obj.kind!=='learning') return true
      const origin=original(sql,obj,obj.version)
      return origin.uid===obj.uid || allowed(catalog.byId(origin.uid),use)
    }
    function quote(reference) {
      return view(()=>{
        const obj=catalog.byId(reference.uid)
        if(!allowed(obj,'reference')) return
        const hit=passages.read({...reference,radius:48})
        if(!hit?.current) return
        return {part:hit.reference.part,before:hit.before,quote:hit.reference.quote,after:hit.after}
      })
    }
    function preferences(input) {
      const {scope,facet,important}=personalization.parse(input)
      return view(()=>{
        const results=[]
        for(const item of memory.active({scope,facet,limit:12}).items) {
          const obj=catalog.byId(item.uid)
          if(!allowed(obj,'personalization')) continue
          const current=memory.inspect(item.uid)
          if(current.needsReview || !current.evidence.every(e=>allowed(catalog.byId(e.uid),'personalization'))) continue
          const roots=new Set(current.evidence.filter(e=>e.stance==='supports').map(e=>e.origin.uid))
          const contested=current.evidence.some(e=>e.stance==='opposes')
          const stated=['self_report','correction'].includes(item.basis)
          const category=stated?'reported':roots.size>=3&&!contested?'supported_inference':'observation'
          results.push({statement:item.statement,category,
            verify:important || contested || (!stated && category==='observation')})
          if(results.length===3) break
        }
        return results
      })
    }
    return Object.freeze({quote,preferences})
  }

  // Examine a small sample of actual exercise records on demand. Never store
  // a diagnosis or treat repeated projections of one turn as independent events.
  function explore(topic,permitted=()=>true) {
    return view(()=>{
      const obj=catalog.byId(topic)
      if(obj?.kind!=='learning' || !policy.guard.visible(obj.id)) return
      const seen=new Set(),supports=[],opposes=[]
      const records=sql('SELECT version,payload FROM revisions WHERE topic=? ORDER BY version DESC LIMIT 24')
      for(const row of records.iterate(obj.origin)) {
        if(!permitted(row.version)) break
        const item=JSON.parse(row.payload)
        if(item.inProgress || item.basis==='inference' || item.assistance==='unknown') continue
        const root=original(sql,obj,row.version)
        const key=root.uid===obj.uid?item.sourceId:root.uid
        if(seen.has(key)) continue
        seen.add(key)
        if(item.basis==='correction') break
        const list=item.assistance==='none'?opposes:supports
        list.push({uid:topic,version:row.version,assistance:item.assistance})
      }
      if(supports.length<2) return
      return {category:'hypothesis',supports,opposes,verify:true,
        statement:'最近几次练习用过帮助，可能需要更多独立尝试。',
        alternative:'也可能是题目变难，或在主动比较不同解法。',
        question:'下次先独立试一小题，还是继续对照例题？'}
    })
  }
  return {forRecipient,explore}
}
