import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {trial} from './project-flow.mjs'
import {legacy} from './legacy.mjs'
import {openStore} from '../src/store.mjs'

test('v46 main draft migrates with selection and history; archived scenes remain pageable',async t=>{
  const f=trial({empty:true})
  t.after(()=>f.close())
  const project=randomUUID(),old=legacy(f.root,46)
  try{
    old.prepare("INSERT INTO project_nodes(id,uid,kind,name,name_key,purpose,state,revision) VALUES(1,?,'project','样机','样机','','active',1)").run(project)
    old.prepare("INSERT INTO project_drafts VALUES(1,7,'待核对',1,3,12)").run()
    old.prepare("INSERT INTO project_log(project,uid,created,epoch,kind,prompt,answer) VALUES(1,?,1,1,'dialogue','前一版','原回复')").run(randomUUID())
  }finally{old.close()}
  const db=openStore(f.root,'study')
  try{
    const m=db.projectMemory,h=m.history({project})
    assert.deepEqual([h.draft.value,h.draft.start,h.draft.end,h.draft.revision],['待核对',1,3,7])
    assert.equal(h.items[0].answer,'原回复')
    for(let i=0;i<22;i++)assert.equal(m.saveDraft({project,scene:randomUUID(),epoch:h.draft.epoch,revision:0,value:'02',start:0,end:1}).status,'saved')
    const page=m.scenes({project})
    assert.equal(page.items.length,20)
    assert.equal(m.scenes({project,before:page.before}).items.length,2)
    assert.equal(m.history({project}).draft.value,'待核对')
  }finally{db.close()}
})

test('project scenes independently resume drafts, replies and references',async t=>{
  const f=trial()
  t.after(()=>f.close())
  const project=f.a,scene=randomUUID()
  const history=s=>f.db.projectMemory.history({project,scene:s})
  const save=(s,value)=>f.call('projectDraft',{project,scene:s,value,start:0,end:1,epoch:history(s).draft.epoch,revision:0})
  assert.equal((await save(undefined,'主稿')).status,'saved')
  assert.equal((await save(scene,'分稿')).status,'saved')
  assert.equal((await save(scene,'冲突')).status,'conflict')
  const ask=(s,text)=>f.call('projectAsk',{project,scene:s,text,head:history(s).head,since:0,draftRevision:history(s).draft.revision})
  f.control.reply='独立内容'
  await ask(scene,'分稿')
  assert.equal(history(scene).draft.value,'')
  assert.equal(history().draft.value,'主稿')
  assert.equal(history().items.length,0)
  assert.equal((await ask(undefined,'把这版保存为「采购清单」')).outputTitle,undefined)
  f.control.reply='主内容'
  await ask(undefined,'主稿')
  assert.doesNotMatch(f.calls.at(-1).context,/分稿|独立内容/)
  await ask(scene,'继续')
  assert.match(f.calls.at(-1).context,/独立内容/)
  assert.doesNotMatch(f.calls.at(-1).context,/主内容|主稿/)
  assert.equal(history().scenes[0].scene,scene)
  assert.equal(history(scene).items.length,2)
  assert.equal(f.db.projectMemory.history({project:f.b,scene}).items.length,0)
})
