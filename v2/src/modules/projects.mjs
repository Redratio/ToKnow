import {activeProject} from './project-state.mjs'
import {randomUUID} from 'node:crypto'
import {z} from 'zod'
import {nameKey} from '../core/index.mjs'
import {containsSecret,likelySensitive,recordingIntent} from '../core/privacy.mjs'
import {materialQuery,materialRef} from './library.mjs'

const uid=z.string().uuid(),pos=z.number().int().positive().safe(),revision=z.number().int().nonnegative().safe()
const safe=s=>s.isWellFormed()&&!containsSecret(s)&&!likelySensitive(s)&&recordingIntent(s)==='normal'&&!/[\p{Cc}\p{Cf}]/u.test(s)
const label=z.string().trim().min(1).max(120).refine(safe)
const detail=z.string().trim().max(2000).refine(safe)
const kind=z.enum(['workspace','project'])
const state=z.enum(['active','paused','archived'])
const page={before:pos.default(Number.MAX_SAFE_INTEGER),limit:pos.max(40).default(12)}
const createInput=z.object({kind,name:label,purpose:detail.default(''),parent:uid.optional()}).strict()
const editInput=z.object({uid,expectedRevision:pos,name:label.optional(),purpose:detail.optional(),
  state:state.optional(),parent:uid.nullable().optional()}).strict()
const listing=z.object({kind,parent:uid.nullable().optional(),name:label.optional(),...page}).strict()
const key=materialRef.pick({uid:true,version:true,topic:true})
const bind=key.extend({project:uid,expectedRevision:revision,excerpts:z.boolean().default(false),figures:z.boolean().default(false)})
const unbind=z.object({project:uid,uid,topic:label,expectedRevision:pos}).strict()
const mark=materialRef.extend({project:uid,linkRevision:pos,expectedRevision:revision,note:detail.optional()})
const shelf=z.object({project:uid,book:uid.optional(),topic:label.optional(),detached:z.boolean().default(false),...page}).strict()
const membership=z.object({project:uid,uid,version:pos,enabled:z.boolean(),expectedRevision:revision}).strict()
const contents=z.object({project:uid,detached:z.boolean().default(false),...page}).strict()
export const projectQuery=materialQuery.extend({bookBefore:pos.optional()})
const skipped={status:'skipped'},conflict={status:'conflict'}
const fields='n.uid,n.kind,n.name,n.purpose,n.state,n.revision,n.priority,w.uid AS parent,w.name AS workspace,w.state AS workspaceState'
const nodes='project_nodes n LEFT JOIN project_nodes w ON w.id=n.parent'
const projectSQL="SELECT n.id FROM "+nodes+" WHERE n.uid=? AND "+activeProject('n')

// Only the local owner receives mutation capabilities. A reader captures a
// stable project UUID, never a mutable active-tab pointer or a model argument.
export function projects({sql,transaction,view},policy,library){
  const paused=policy.guard.paused
  const project=id=>sql(projectSQL).get(id)?.id
  const workspace=id=>sql("SELECT id FROM project_nodes WHERE uid=? AND kind='workspace' AND state='active'").get(id)?.id
  const lookup=id=>sql('SELECT n.id,'+fields+' FROM '+nodes+' WHERE n.uid=?').get(id)
  function write(fn){return transaction(()=>paused()?skipped:fn())}
  function change(input,edit,exploration){
    const q=(edit?editInput:createInput).parse(input)
    return write(()=>{
      const prev=edit?lookup(q.uid):null
      if(edit&&(!prev||prev.revision!==q.expectedRevision))return conflict
      const type=prev?.kind??q.kind
      const parent=q.parent===undefined?prev?.parent:q.parent
      const parentId=parent?workspace(parent):null
      if(parent&&(type!=='project'||!parentId))return skipped
      const title=q.name??prev.name,purpose=q.purpose??prev.purpose,status=q.state??prev?.state??'active'
      const key=nameKey(title)
      const same=sql('SELECT id FROM project_nodes WHERE kind=? AND coalesce(parent,0)=? AND name_key=?')
        .get(type,parentId??0,key)
      if(same&&same.id!==prev?.id)return {status:'duplicate'}
      const source=exploration&&explore(uid.parse(exploration))
      if(exploration&&!source)return skipped
      const id=prev?.uid??randomUUID()
      if(prev){
        if(prev.name===title&&prev.purpose===purpose&&prev.parent===parent&&prev.state===status)return {status:'unchanged'}
        sql('UPDATE project_nodes SET parent=?,name=?,name_key=?,purpose=?,state=?,revision=revision+1 WHERE uid=?')
          .run(parentId,title,key,purpose,status,id)
        if(prev.state!==status||parent!==prev.parent)policy.guard.bump()
      }else sql('INSERT INTO project_nodes(uid,kind,parent,name,name_key,purpose,state,revision) VALUES(?,?,?,?,?,?,?,1)')
        .run(id,type,parentId,title,key,purpose,status)
      if(source)sql('INSERT INTO project_items(project,object_id,version,enabled,revision,exploration) VALUES(?,?,?,1,1,1)')
        .run(project(id),source.id,source.version)
      return {status:'saved',uid:id,revision:(prev?.revision??0)+1}
    })
  }
  function explore(key){
    const row=sql("SELECT o.id,o.version,t.user_text AS question,t.assistant_text AS reply FROM available o JOIN transcripts t ON t.source_id=o.origin WHERE o.uid=? AND o.kind='turn' AND t.daily_only=0 AND NOT EXISTS (SELECT 1 FROM transcript_images WHERE source_id=o.origin)").get(key)
    if(row&&!paused()&&(policy.guard.level(row.id)??'ordinary')==='ordinary'&&policy.guard.permitted(row.id,undefined,'reference')&&
      policy.receiptAllowed(key,'external')&&[row.question,row.reply].every(s=>s&&!likelySensitive(s)&&!containsSecret(s)&&recordingIntent(s)==='normal'))return row
  }
  function explorationFor(id){
    const link=sql('SELECT o.uid,i.version,i.revision FROM project_items i JOIN available o ON o.id=i.object_id AND o.version=i.version WHERE i.project=? AND i.exploration=1 AND i.enabled=1').get(id)
    const row=link&&explore(link.uid)
    if(row)return {...link,question:row.question.slice(0,220),reply:row.reply.slice(0,480)}
  }
  function list(input){
    const q=listing.parse(input)
    return view(()=>{
      if(paused())return skipped
      const where=['n.kind=?','n.id<?'],args=[q.kind,q.before]
      if(q.parent!==undefined){
        where.push('n.parent IS ?')
        const p=q.parent?lookup(q.parent):null
        if(q.parent&&p?.kind!=='workspace')return skipped
        args.push(p?.id??null)
      }
      if(q.name){where.push('n.name_key=?');args.push(nameKey(q.name))}
      const rows=sql('SELECT n.id,'+fields+' FROM '+nodes+' WHERE '+where.join(' AND ')+' ORDER BY n.id DESC LIMIT ?')
        .all(...args,q.limit+1)
      return {items:rows.slice(0,q.limit).map(({id,...r})=>r),before:rows.length>q.limit?rows[q.limit-1].id:null}
    })
  }
  function link(input){
    const q=membership.parse(input)
    return write(()=>{
      const p=project(q.project)
      if(!p)return skipped
      const obj=sql("SELECT id,version FROM available WHERE uid=? AND kind IN ('turn','learning','daily')").get(q.uid)
      if(!obj||!policy.guard.permitted(obj.id,undefined,'reference'))return skipped
      const old=sql('SELECT version,revision,enabled FROM project_items WHERE project=? AND object_id=?').get(p,obj.id)
      if((old?.revision??0)!==q.expectedRevision||(q.enabled?obj.version:old?.version)!==q.version)return conflict
      if(old?.enabled===+q.enabled&&old.version===q.version)return {status:'unchanged'}
      sql('INSERT INTO project_items(project,object_id,version,enabled,revision) VALUES(?,?,?,?,1) '+
        'ON CONFLICT(project,object_id) DO UPDATE SET version=excluded.version,enabled=excluded.enabled,revision=revision+1,exploration=0')
        .run(p,obj.id,q.version,+q.enabled)
      return {status:'saved',revision:q.expectedRevision+1}
    })
  }
  function items(input){
    const q=contents.parse(input)
    return view(()=>{
      const p=!paused()&&project(q.project)
      if(!p)return skipped
      const rows=sql('SELECT i.id,i.object_id,o.uid,o.kind,i.version,o.version AS latest,i.revision,c.occurred '+
        'FROM project_items i CROSS JOIN available o ON o.id=i.object_id JOIN changes c ON c.object_id=i.object_id AND c.version=i.version '+
        'WHERE i.project=? AND i.enabled=? AND i.id<? ORDER BY i.id DESC LIMIT ?').all(p,+!q.detached,q.before,q.limit+1)
      return {items:rows.slice(0,q.limit).filter(r=>policy.guard.permitted(r.object_id,undefined,'reference'))
        .map(({id,object_id,...r})=>r),before:rows.length>q.limit?rows[q.limit-1].id:null}
    })
  }
  const linkSQL='SELECT l.*,o.version AS latest FROM project_books l JOIN available o ON o.id=l.book WHERE l.project=? AND o.uid=? AND l.topic=?'
  function attach(input){
    const q=bind.parse(input)
    return write(()=>{
      const p=project(q.project)
      if(!p)return skipped
      const ref={uid:q.uid,topic:q.topic,version:q.version,section:1}
      const source=library.read(ref)
      if(!source.quote||q.excerpts&&!library.forAssistant().read(ref).quote||
        q.figures&&(!q.excerpts||!source.sharePages))return skipped
      const old=sql(linkSQL).get(p,q.uid,q.topic)
      if((old?.revision??0)!==q.expectedRevision)return conflict
      if(old?.enabled&&old.edition===q.version&&old.excerpts===+q.excerpts&&old.figures===+q.figures)return {status:'unchanged'}
      const book=sql('SELECT id FROM available WHERE uid=?').get(q.uid).id
      sql('INSERT INTO project_books(project,book,edition,topic,excerpts,figures,revision,enabled) VALUES(?,?,?,?,?,?,1,1) '+
        'ON CONFLICT(project,book,topic) DO UPDATE SET edition=excluded.edition,excerpts=excluded.excerpts,figures=excluded.figures,revision=revision+1,enabled=1')
        .run(p,book,q.version,q.topic,+q.excerpts,+q.figures)
      // A first local-only link neither grants model access nor revokes any
      // prior link. Don't invalidate unrelated in-flight answers or drafts.
      if(old||q.excerpts||q.figures)policy.guard.bump()
      return {status:'saved',revision:q.expectedRevision+1}
    })
  }
  function detach(input){
    const q=unbind.parse(input)
    return write(()=>{
      const p=project(q.project)
      if(!p)return skipped
      const row=sql(linkSQL).get(p,q.uid,q.topic)
      if(!row?.enabled||row.revision!==q.expectedRevision)return conflict
      sql('UPDATE project_books SET enabled=0,excerpts=0,figures=0,revision=revision+1 WHERE project=? AND book=? AND topic=?')
        .run(p,row.book,q.topic)
      policy.guard.bump()
      return {status:'saved',revision:row.revision+1}
    })
  }
  function checkpoint(input){
    return write(()=>savePosition(input))
  }
  function savePosition(input){
    const {project:id,expectedRevision,note,linkRevision,...q}=mark.parse(input)
    const p=project(id)
    if(!p)return skipped
    const link=sql(linkSQL).get(p,q.uid,q.topic)
    if(!link?.enabled||link.edition!==q.version||link.revision!==linkRevision)return conflict
    const section=library.read(q)
    if(!section.quote)return skipped
    const args=[p,link.book,q.topic,q.version]
    const old=sql('SELECT revision,note FROM project_reading WHERE project=? AND book=? AND topic=? AND edition=?').get(...args)
    if((old?.revision??0)!==expectedRevision)return conflict
    const last=sql('SELECT touched FROM project_reading WHERE project=? ORDER BY touched DESC LIMIT 1').get(p)
    sql('INSERT INTO project_reading VALUES(?,?,?,?,?,?,?,1,?) ON CONFLICT(project,book,topic,edition) DO UPDATE SET '+
      'section=excluded.section,position=excluded.position,note=excluded.note,revision=revision+1,touched=excluded.touched')
      .run(...args,q.section,section.offset,note??old?.note??'',Math.max(Date.now(),(last?.touched??0)+1))
    return {status:'saved',revision:expectedRevision+1}
  }
  function advance({project,revision,linkRevision,...ref}){
    return write(()=>{
      const saved=open({uid:project}).resume
      if(!saved?.current||saved.revision!==revision||saved.linkRevision!==linkRevision||
          ['uid','topic','version','section','offset'].some(k=>ref[k]!==saved[k]))return conflict
      const local=reader(project,false),r=local.read(ref)
      if(!r.current||!r.quote||r.nextOffset==null&&!r.nextSection)return skipped
      const next=r.nextOffset!=null?{...ref,offset:r.nextOffset}:{...ref,section:r.nextSection,offset:undefined}
      const hit=local.read(next)
      if(!hit.current||!hit.quote)return skipped
      const result=savePosition({...next,project,linkRevision,expectedRevision:revision})
      if(result.status!=='saved')return result
      return {...result,passage:{title:hit.title,section:hit.section,page:hit.page,quote:hit.quote,note:saved.note,
        cursor:{...next,offset:hit.offset,project,linkRevision,revision:result.revision},
        more:!!(hit.nextOffset!=null||hit.nextSection)}}
    })
  }

  // No bulk reassignment on upgrade. Owners can browse the existing topic
  // catalog, including unfiled books, without creating a project per topic.
  function unassigned(input){
    const q=z.object({topic:label,...page}).strict().parse(input)
    return view(()=>{
      if(paused())return skipped
      const rows=sql('SELECT t.object_id AS id,t.version,o.uid,b.metadata FROM book_topics t '+
        'JOIN available o ON o.id=t.object_id AND o.version=t.version JOIN books b USING(object_id,version) '+
        'WHERE t.topic=? AND t.object_id<? AND NOT EXISTS(SELECT 1 FROM project_books l '+
        'WHERE l.book=t.object_id AND l.topic=t.topic AND l.enabled=1) ORDER BY t.object_id DESC LIMIT ?')
        .all(q.topic,q.before,q.limit+1)
      const items=rows.slice(0,q.limit).filter(r=>policy.guard.permitted(r.id,undefined,'reference'))
        .map(r=>({uid:r.uid,topic:q.topic,version:r.version,title:JSON.parse(r.metadata).title}))
      return {items,before:rows.length>q.limit?rows[q.limit-1].id:null}
    })
  }
  function materials(input,external=false){
    const q=shelf.parse(input)
    return view(()=>{
      if(paused()||external&&q.detached)return skipped
      const p=project(q.project)
      if(!p)return skipped
      const rows=sql('SELECT l.id,l.book,l.topic,l.edition,l.revision,l.excerpts,l.figures,o.uid,o.version AS latest,b.metadata '+
        'FROM project_books l CROSS JOIN available o ON o.id=l.book CROSS JOIN books b ON b.object_id=l.book AND b.version=l.edition '+
        'WHERE l.project=? AND l.enabled=? AND l.id<? '+(q.topic?'AND l.topic=? ':'')+(external?'AND l.excerpts=1 ':'')+
        (q.book?'AND l.book=(SELECT id FROM available WHERE uid=?) ':'')+
        'ORDER BY l.id DESC LIMIT ?').all(p,+!q.detached,q.before,...(q.topic?[q.topic]:[]),...(q.book?[q.book]:[]),q.limit+1)
      const items=[]
      for(const row of rows.slice(0,q.limit)){
        if(!policy.guard.permitted(row.book,undefined,'reference'))continue
        const ref={uid:row.uid,topic:row.topic,version:row.edition}
        const title=JSON.parse(row.metadata).title
        if(external){
          if(library.forAssistant().read({...ref,section:1}).quote)items.push({...ref,title,current:row.edition===row.latest})
          continue
        }
        const reading=sql('SELECT revision,section,position AS offset,note FROM project_reading WHERE project=? AND book=? AND topic=? AND edition=?')
          .get(p,row.book,row.topic,row.edition)
        items.push({...ref,title,latest:row.latest,revision:row.revision,excerpts:!!row.excerpts,figures:!!row.figures,reading})
      }
      return {items,before:rows.length>q.limit?rows[q.limit-1].id:null}
    })
  }
  // Owner-only. Resolve names before fetching any material or private note.
  function open(input){
    const q=z.union([z.object({uid}).strict(),z.object({name:label,parent:uid.nullable().optional()}).strict()]).parse(input)
    return view(()=>{
      if(paused())return skipped
      let id=q.uid
      if(!id){
        const result=list({kind:'project',...q,limit:8})
        if(!result.items?.length)return skipped
        if(result.items.length>1)return {status:'choose_project',...result}
        id=result.items[0].uid
      }
      const p=project(id)
      if(!p)return skipped
      const {id:internal,...info}=lookup(id)
      const rows=sql('SELECT o.uid,r.topic,r.edition AS version,r.section,r.position AS offset,r.note,r.revision,l.revision AS linkRevision '+
        'FROM project_reading r CROSS JOIN project_books l ON l.project=r.project AND l.book=r.book AND l.topic=r.topic AND l.edition=r.edition '+
        'CROSS JOIN available o ON o.id=r.book WHERE r.project=? AND l.enabled=1 ORDER BY r.touched DESC LIMIT 16').all(p)
      for(const {note,revision,linkRevision,...ref} of rows){
        const section=library.read(ref)
        if(section.quote)return {project:info,resume:{...ref,title:section.title,current:section.current,note,revision,linkRevision}}
      }
      return {project:info}
    })
  }
  function reader(id,external){
    uid.parse(id)
    const source=external?library.forAssistant():library
    function scoped(input,action){
      const q=materialRef.parse(input)
      return view(()=>{
        const p=!paused()&&project(id)
        if(!p)return skipped
        const row=sql(linkSQL).get(p,q.uid,q.topic)
        if(!row?.enabled||row.edition!==q.version||external&&(!row.excerpts||action==='figure'&&!row.figures))return skipped
        return source[action](q)
      })
    }
    function find(input){
      const {bookBefore,...q}=projectQuery.parse(input)
      return view(()=>{
        const p=!paused()&&project(id)
        if(!p)return skipped
        if(q.uid){
          const row=sql(linkSQL).get(p,q.uid,q.topic)
          if(!row?.enabled||external&&!row.excerpts)return skipped
          if(row.latest!==row.edition){
            if(!source.read({topic:q.topic,uid:q.uid,version:row.edition,section:1}).quote)return skipped
            return {status:'edition_changed',version:row.edition}
          }
          return source.find(q)
        }
        if(q.page||q.after||q.before&&!bookBefore)return {status:'invalid_request'}
        // Start with the project's index, then use existing book-specific
        // postings. Sparse searches have a bounded continuation even on zero hits.
        const rows=sql('SELECT l.id,l.edition,o.uid,o.version FROM project_books l CROSS JOIN available o ON o.id=l.book '+
          'WHERE l.project=? AND l.enabled=1 AND l.topic=? AND l.id<=? '+(external?'AND l.excerpts=1 ':'')+
          'ORDER BY l.id DESC LIMIT 33').all(p,q.topic,bookBefore??Number.MAX_SAFE_INTEGER)
        const items=[],pinned=[]
        const resultPage=cursor=>({items,...cursor,...(pinned.length?{pinned}:{})})
        for(const [i,r] of rows.slice(0,32).entries()){
          if(!q.text){
            const ref={topic:q.topic,uid:r.uid,version:r.edition}
            const hit=source.read({...ref,section:1})
            if(hit.quote)items.push({...ref,title:hit.title,current:hit.current})
          }else if(r.edition===r.version){
            const result=source.find({...q,uid:r.uid,before:r.id===bookBefore?q.before:undefined,limit:q.limit-items.length})
            items.push(...(result.items??[]))
            if(result.before)return resultPage({bookBefore:r.id,before:result.before})
          }else{
            // Never silently substitute a newer edition, even for a keyword hit.
            const ref={topic:q.topic,uid:r.uid,version:r.edition}
            if(source.read({...ref,section:1}).quote)pinned.push(ref)
          }
          if(items.length===q.limit)return resultPage({bookBefore:rows[i+1]?.id??null})
        }
        return resultPage({bookBefore:rows[32]?.id??null})
      })
    }
    return {find,read:q=>scoped(q,'read'),figure:q=>scoped(q,'figure'),
      ...(external?{list:q=>materials({...q,project:id},true)}:{original:q=>scoped(q,'original')})}
  }
  return {create:q=>change(q,false),start:(name,turn)=>change({kind:'project',name},false,turn),explorationFor,
    edit:q=>change(q,true),open,list,link,items,attach,detach,checkpoint,advance,materials,unassigned,
    local:id=>reader(id,false),forAssistant:id=>reader(id,true)}
}
