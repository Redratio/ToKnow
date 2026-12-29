import {randomUUID} from 'node:crypto'
import {nameKey} from '../core/index.mjs'
import {materialRef} from './library.mjs'

const skipped={status:'skipped'}
const active="p.kind='project' AND p.state='active' AND (p.parent IS NULL OR w.state='active')"
const joins='project_nodes p LEFT JOIN project_nodes w ON w.id=p.parent'
const label='p.uid,p.name,p.revision,p.state,p.priority,w.name AS workspace'
const pairs=text=>{
  const letters=Array.from(nameKey(text)),out=new Set()
  for(let i=1;i<letters.length;i++){
    const s=letters[i-1]+letters[i]
    if(/^[\p{L}\p{N}]{2}$/u.test(s))out.add(s)
  }
  return [...out].slice(0,24)
}
export function projectBridge({sql,view,transaction},policy,directory){
  const node=uid=>!policy.guard.paused()&&sql('SELECT p.id,'+label+' FROM '+joins+' WHERE p.uid=? AND '+active).get(uid)
  function suggest(words){
    return view(()=>{
      if(policy.guard.paused())return skipped
      const ids=new Set(),terms=pairs(words)
      const hits=sql('SELECT node FROM project_terms WHERE term=? ORDER BY node DESC LIMIT 32')
      for(const term of terms)for(const {node} of hits.all(term))ids.add(node)
      const scores=new Map()
      const match=sql('SELECT p.id,'+label+',substr(p.purpose,1,160) AS goal FROM '+joins+
        ' WHERE p.id=? AND '+active)
      const children=sql("SELECT id FROM project_nodes WHERE parent=? AND kind='project' AND state='active' ORDER BY id DESC LIMIT 8")
      function rate(id){
        if(scores.has(id))return
        const p=match.get(id)
        if(!p)return
        const parts=[p.name,p.workspace??'',p.goal].map(nameKey)
        const clues=terms.filter(t=>parts.some(s=>s.includes(t)))
        if(!clues.length)return
        const score=clues.reduce((v,t)=>v+(parts[0].includes(t)?4:parts[1].includes(t)?2:1),0)
        const {goal,...item}=p
        scores.set(id,{score,item:{...item,clue:clues.slice(0,3).join('、')}})
      }
      for(const id of ids){
        rate(id)
        if(!scores.has(id))for(const row of children.all(id))rate(row.id)
      }
      const items=[...scores.values()].sort((a,b)=>b.score-a.score||b.item.id-a.item.id)
        .slice(0,5).map(({item:{id,...item}})=>item)
      return {items,suggested:true}
    })
  }
  function labels(uid){
    if(policy.guard.paused())return []
    const item=sql("SELECT id,origin FROM available WHERE uid=? AND kind='daily'").get(uid)
    if(!item||!policy.guard.permitted(item.id,undefined,'reference')||!policy.canUse('daily',item.origin,'local'))return []
    return sql('SELECT '+label+' FROM available o CROSS JOIN project_items i ON i.object_id=o.id '+
      'JOIN project_nodes p ON p.id=i.project LEFT JOIN project_nodes w ON w.id=p.parent '+
      "WHERE o.kind='daily' AND o.uid=? AND i.enabled=1 AND "+active+' LIMIT 4').all(uid)
  }
  function search({project,source,text,before}){
    return view(()=>{
      if(project===source||!node(project)||!node(source))return skipped
      const page=directory.materials({project:source,before,limit:12})
      const reader=directory.local(source),items=[]
      for(const book of page.items??[]){
        const {topic,uid,version,revision}=book
        const pinned=book.latest!==version
        let hits=text&&!pinned?reader.find({topic,uid,text,limit:3}).items:[]
        if(!hits?.length&&(!text||pinned||book.title.includes(text)))
          hits=[{section:book.reading?.section??1,offset:book.reading?.offset}]
        for(const hit of hits??[]){
          const r=reader.read({topic,uid,version,section:hit.section,offset:hit.offset})
          if(!r.quote||text&&pinned&&!r.title.includes(text)&&!r.quote.includes(text))continue
          items.push({source,revision,ref:{topic,uid,version,section:r.section,offset:r.offset},
            title:r.title,heading:r.heading,page:r.page,current:r.current})
        }
      }
      return {items,before:page.before}
    })
  }
  const link=(id,ref)=>sql('SELECT l.book,l.revision FROM project_books l JOIN available o ON o.id=l.book '+
    'WHERE l.project=? AND o.uid=? AND l.topic=? AND l.edition=? AND l.enabled=1').get(id,ref.uid,ref.topic,ref.version)
  function pin({project,source,ref,revision}){
    return transaction(()=>{
      const to=node(project),from=node(source)
      if(!to||!from||project===source)return skipped
      const l=link(from.id,ref)
      if(!l||l.revision!==revision||!directory.local(source).read(ref).quote)return skipped
      const old=sql('SELECT uid,link_revision FROM project_citations WHERE target=? AND source=? AND book=? AND topic=? AND edition=? AND section=? AND position=?')
        .get(to.id,from.id,l.book,ref.topic,ref.version,ref.section,ref.offset)
      if(old?.link_revision===revision)return {status:'saved',uid:old.uid}
      const uid=randomUUID()
      sql('INSERT INTO project_citations(uid,target,source,book,topic,edition,section,position,link_revision,created) VALUES(?,?,?,?,?,?,?,?,?,?) '+
        'ON CONFLICT(target,source,book,topic,edition,section,position) DO UPDATE SET uid=excluded.uid,link_revision=excluded.link_revision,created=excluded.created')
        .run(uid,to.id,from.id,l.book,ref.topic,ref.version,ref.section,ref.offset,revision,Date.now())
      return {status:'saved',uid}
    })
  }
  function resolve(target,uid){
    const r=sql('SELECT p.uid AS source,o.uid AS book,c.topic,c.edition,c.section,c.position,c.link_revision FROM project_citations c '+
      'JOIN project_nodes p ON p.id=c.source JOIN available o ON o.id=c.book WHERE c.target=? AND c.uid=?').get(target,uid)
    if(!r)return
    const from=node(r.source)
    const ref=materialRef.parse({uid:r.book,topic:r.topic,version:r.edition,section:r.section,offset:r.position})
    if(!from||link(from.id,ref)?.revision!==r.link_revision)return
    return {from,ref}
  }
  function list({project,before}){
    return view(()=>{
      const p=node(project)
      if(!p)return skipped
      const rows=sql('SELECT id,uid FROM project_citations WHERE target=? AND id<? ORDER BY id DESC LIMIT 9').all(p.id,before??Number.MAX_SAFE_INTEGER)
      const items=rows.slice(0,8).map(({uid})=>{
        const r=resolve(p.id,uid)
        if(!r)return {uid,stale:true}
        const book=directory.local(r.from.uid).read(r.ref)
        if(!book.quote)return {uid,stale:true}
        return {uid,source:r.from.name,workspace:r.from.workspace,title:book.title,version:r.ref.version,
          section:r.ref.section,page:book.page,current:book.current}
      })
      return {items,before:rows.length>8?rows[7].id:null}
    })
  }
  function read({project,uid},mode='local'){
    return view(()=>{
      const p=node(project),r=p&&resolve(p.id,uid)
      if(!r)return skipped
      const {from,ref}=r
      if(mode==='assistant'){
        if(!directory.forAssistant(from.uid).read(ref).quote||!directory.forAssistant(project).read(ref).quote)return skipped
        return {ref}
      }
      if(mode==='figure')return directory.local(from.uid).figure(ref)
      const book=directory.local(from.uid).read(ref)
      if(!book.quote)return skipped
      return {quote:book.quote,title:book.title,section:book.section,page:book.page,version:book.version,
        source:from.name,workspace:from.workspace,
        current:book.current,figure:!!book.page&&book.sharePages,shared:!!read({project,uid},'assistant').ref}
    })
  }
  function remove({project,uid}){
    return transaction(()=>{
      const p=node(project)
      if(!p||!sql('DELETE FROM project_citations WHERE uid=? AND target=?').run(uid,p.id).changes)return skipped
      return {status:'removed'}
    })
  }
  function rebuild(){
    transaction(()=>{
      sql('DELETE FROM project_terms').run()
      sql('INSERT OR IGNORE INTO project_terms SELECT * FROM project_words').run()
    })
  }
  return {suggest,labels,search,pin,list,read,remove,rebuild}
}
