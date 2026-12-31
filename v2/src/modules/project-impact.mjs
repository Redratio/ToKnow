// Match evidence, not just project-wide subject words. A match is a review
// suggestion, never authority to rewrite a decision or an accepted deliverable.
const lines=s=>s.split(/[\n。；！？]+/u).map(x=>x.trim()).filter(Boolean)
const terms=s=>new Set(Array.from(s.matchAll(/(?=([\p{Script=Han}]{2}))|[A-Za-z0-9][A-Za-z0-9._%-]+/gu),m=>m[1]??m[0])
  .filter(t=>!['要求','改为','调整','项目','需要','必须','可以','所有','改成','使用','取消','不得','不再','统一','采用','原来','改用','现在'].includes(t)))
function contentLines(body,title){
  const rows=lines(body)
  const heading=rows[0]?.replace(/^[#* ]+|\*+$/gu,'').trim()
  if(heading&&heading.length>=2&&title.includes(heading))rows.shift()
  return rows
}
function suggestion(title,body,now,before){
  const old=terms(before),next=terms(now)
  const changed=new Set([...old,...next].filter(t=>old.has(t)!==next.has(t)))
  // A quantity or polarity can change while the relevant noun stays the same.
  const prior=new Set(lines(before))
  for(const s of lines(now))if(!prior.has(s))for(const t of terms(s))changed.add(t)
  let best=0,quote
  for(const line of [title,...lines(body)]){
    let score=0
    for(const t of terms(line))if(changed.has(t))score++
    if(score>best){best=score;quote=line.slice(0,140)}
  }
  if(quote)return '核对“'+quote+'”，按新约定“'+now.slice(0,160)+'”调整相关表述。'
}

export function projectImpact(sql,outputs){
  const cache=new Map()
  function inspect(id,epoch,rule){
    const rows=outputs.latest(id,epoch,0)
    if(!rows.length)return []
    const check=sql('SELECT id FROM project_log WHERE project=? AND epoch=? AND output_checked IS NOT NULL ORDER BY id DESC LIMIT 1').get(id,epoch)
    const key=[id,epoch,rule?.id,rows[0].id,check?.id].join('/')
    if(cache.has(key))return cache.get(key)
    const heads=new Map(),hits=new Map(),links=[]
    for(const row of rows)if(!heads.has(row.title))heads.set(row.title,row)
    for(const ref of heads.values()){
      if(ref.state==='retired')continue
      if(rule?.prompt&&ref.id<rule.id){
        const original=outputs.read(id,epoch,0,ref)
        if(original){
          const prior=sql("SELECT prompt FROM project_log WHERE project=? AND epoch=? AND kind='decision' AND id<? ORDER BY id DESC LIMIT 1").get(id,epoch,ref.id)
          const hint=suggestion(ref.title,original.answer,rule.prompt,prior?.prompt??'')
          if(hint)hits.set(ref.title,{ref,hint})
        }
      }
      if(!ref.base)continue
      const base=sql('SELECT output_title AS title,output_source AS source,output_state AS state FROM project_log WHERE id=? AND project=? AND epoch=?').get(ref.base,id,epoch)
      if(!base)continue
      const current=sql("SELECT id,output_state AS state,output_source AS source FROM project_log WHERE project=? AND epoch=? AND output_title=? AND id>? AND output_state IN ('accepted','retired') ORDER BY id DESC LIMIT 1").get(id,epoch,base.title,ref.base)
      if(current&&(current.source!==base.source||current.state==='retired')){
        const retired=current.state==='retired'
        let hint='依据「'+base.title+'」'+(retired?'已停用，请移除或替换相关引用。':'已换版，请核对沿用的条目和数值。')
        // Only compare readable sources in the same uninterrupted lifecycle.
        if(!retired&&current.id>(rule?.id??0)&&!sql("SELECT 1 FROM project_log WHERE project=? AND epoch=? AND output_title=? AND id>? AND output_state='retired' LIMIT 1").get(id,epoch,base.title,ref.base)){
          const old=outputs.read(id,epoch,0,base),updated=outputs.read(id,epoch,0,current)
          if(old&&updated){
            const was=new Set(contentLines(old.answer,base.title)),now=new Set(contentLines(updated.answer,base.title))
            const removed=[...was].find(s=>!now.has(s)),added=[...now].find(s=>!was.has(s))
            // Only suppress a simple form if every populated field is copied
            // verbatim and still present. Keep free prose and formulas for review.
            const form=outputs.read(id,epoch,0,ref)
            if(form){
              const fields=contentLines(form.answer,ref.title).filter(s=>!/^[^:：]{1,20}[:：][ _＿]*$/u.test(s))
              if(fields.length&&fields.every(s=>/^[^:：]{1,20}[:：]\s*\S+/u.test(s)&&was.has(s)&&now.has(s)))continue
            }
            if(removed||added)hint='依据「'+base.title+'」已换版。'+(removed?'核对旧条目“'+removed.slice(0,90)+'”。':'')+(added?'新版出现“'+added.slice(0,90)+'”。':'')
          }
        }
        hits.set(ref.title,{ref,hint,change:current.id,upstream:retired?null:{...current,title:base.title}})
      }
      links.push({ref,parent:base.title})
    }
    for(const [title,hit] of hits){
      if(check&&sql('SELECT 1 FROM project_log WHERE output_checked=? AND id>? LIMIT 1').get(hit.ref.id,Math.max(rule?.id??0,hit.change??0)))hits.delete(title)
    }
    // Propagate only over actual version links. A visited title terminates cycles.
    for(let n=0;n<links.length;n++){
      const size=hits.size
      for(const {ref,parent} of links)if(!hits.has(ref.title)&&hits.has(parent)){
        hits.set(ref.title,{ref,hint:'先核对「'+parent+'」，再检查这份成果中沿用的内容。',wait:true})
      }
      if(size===hits.size)break
    }
    const result=[...hits.values()].sort((a,b)=>Number(!!a.wait)-Number(!!b.wait))
    if(cache.size>=8)cache.delete(cache.keys().next().value)
    cache.set(key,result)
    return result
  }
  return inspect
}
