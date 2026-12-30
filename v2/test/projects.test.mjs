import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,rmSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {openStore,services} from '../src/store.mjs'
import {databaseName,migrationSQL,wrapDatabase} from '../src/db/database.mjs'
import {prepareUpgrade,exportMove,importMove} from '../src/maintenance/transfer.mjs'
import {hash} from '../src/modules/chapters.mjs'
import {checkDatabase} from '../src/maintenance/check.mjs'
import {annotations} from '../src/maintenance/records.mjs'

const topic='国家电网二批电工类考试'
const sample={key:'one',title:'模拟波形记录',source:'隔离样本',format:'text',topics:[topic,'实验'],
  body:'# 记录一\n旧图位置\n# 记录二\n读数甲',share:true}
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'tk-projects-'))
  const store=openStore(root,'learning')
  const file=join(root,'learning',databaseName)
  t.after(()=>{store.close();rmSync(root,{recursive:true,force:true,maxRetries:5})})
  const p=store.projects
  const w=p.create({kind:'workspace',name:'备考'})
  const a=p.create({kind:'project',name:'电路',parent:w.uid}).uid
  const b=p.create({kind:'project',name:'电路'}).uid
  const {uid}=store.library.put(sample)
  const ref={uid,version:1,topic}
  const attach=(project,excerpts=false)=>p.attach({...ref,project,expectedRevision:0,excerpts})
  return {root,file,store,p,w,a,b,ref,attach}
}
test('folder membership is explicit, archived parents suspend live handles, stale owner changes fail',t=>{
  const {store,p,a,b,w,attach,ref}=fixture(t)
  assert.notEqual(a,b)
  assert.equal(p.list({kind:'project',parent:w.uid}).items[0].uid,a)
  assert.equal(p.list({kind:'project',parent:null}).items[0].uid,b)
  assert.equal(p.create({kind:'project',name:' 电路 ',parent:w.uid}).status,'duplicate')
  assert.equal(p.create({kind:'project',name:'嵌套',parent:b}).status,'skipped')
  const r=p.local(a)
  assert.equal(attach(a).status,'saved')
  const edit={uid:w.uid,expectedRevision:1,state:'archived'}
  assert.equal(p.edit(edit).status,'saved')
  assert.equal(p.edit(edit).status,'conflict')
  assert.equal(r.find({topic}).status,'skipped')
  assert.equal(p.edit({...edit,expectedRevision:2,state:'active'}).status,'saved')
  assert.equal(r.find({topic}).items.length,1)
  assert.equal(p.edit({uid:b,expectedRevision:1,parent:w.uid}).status,'duplicate')
  store.access.pause(true)
  assert.equal(p.materials({project:a}).status,'skipped')
  assert.equal(p.list({kind:'project'}).status,'skipped')
  assert.equal(r.read({...ref,section:1}).status,'skipped')
  assert.equal(p.create({kind:'project',name:'停记测试'}).status,'skipped')
})
test('project history pins existing objects without pulling them into material search or moving originals',t=>{
  const {p,store,file,a,b,ref}=fixture(t)
  const {uid}=store.daily.create({category:'note',title:'模拟记录'})
  const request={project:a,uid,version:1,enabled:true,expectedRevision:0}
  assert.equal(p.link({...request,uid:ref.uid}).status,'skipped')
  assert.equal(p.link(request).status,'saved')
  assert.equal(p.link(request).status,'conflict')
  assert.deepEqual(p.items({project:b}).items,[])
  assert.deepEqual(p.forAssistant(a).list({}).items,[])
  store.daily.edit({uid,expectedVersion:1,title:'已更正记录'})
  const item=p.items({project:a}).items[0]
  assert.equal(item.version,1)
  assert.equal(item.latest,2)
  assert.equal(p.link({...request,enabled:false,expectedRevision:1}).status,'saved')
  assert.equal(store.daily.lookup(uid).title,'已更正记录')
  assert.equal(p.items({project:a,detached:true}).items[0].revision,2)
  store.retention.change({uid,mode:'trash',expectedEpoch:store.access.epoch()})
  store.retention.forget(uid,store.retention.inspect(uid).confirmation)
  assert.deepEqual(p.items({project:a,detached:true}).items,[])
  checkDatabase(file)
})
test('one source, two distinct checkpoints, explicit edition adoption and reversible removal',t=>{
  const {p,store,file,a,b,attach,ref}=fixture(t)
  assert.equal(p.unassigned({topic}).items[0].uid,ref.uid)
  assert.equal(attach(a,true).status,'saved')
  assert.equal(attach(b).status,'saved')
  assert.deepEqual(p.unassigned({topic}).items,[])
  assert.equal(p.unassigned({topic:'实验'}).items.length,1)
  const save={...ref,section:2,project:a,note:'复习标注',linkRevision:1,expectedRevision:0}
  assert.equal(p.checkpoint(save).status,'saved')
  assert.equal(p.checkpoint(save).status,'conflict')
  assert.equal(p.checkpoint({...save,section:1,note:'工程标注',project:b}).status,'saved')
  const row=project=>p.materials({project}).items[0]
  assert.equal(row(a).reading.section,2)
  assert.equal(row(b).reading.note,'工程标注')
  assert.equal(store.library.put({...sample,expectedVersion:1,body:'# 新版\n更新位置'}).version,2)
  assert.equal(row(a).latest,2)
  assert.equal(p.forAssistant(a).find({topic,uid:ref.uid}).status,'edition_changed')
  const search=p.forAssistant(a).find({topic,text:'更新位置'})
  assert.deepEqual(search.items,[])
  assert.deepEqual(search.pinned,[ref])
  assert.equal(p.forAssistant(b).find({topic,text:'更新位置'}).pinned,undefined)
  assert.match(p.local(a).read({...ref,section:2}).quote,/读数甲/)
  assert.equal(p.local(a).read({...ref,version:2,section:1}).status,'skipped')
  assert.equal(p.attach({...ref,version:2,project:a,expectedRevision:1}).status,'saved')
  assert.equal(row(a).reading,undefined)
  assert.equal(row(a).excerpts,false)
  assert.equal(row(b).version,1)
  assert.equal(p.attach({...ref,project:a,expectedRevision:2}).status,'saved')
  assert.equal(row(a).reading.note,'复习标注')
  assert.equal(p.detach({project:a,uid:ref.uid,topic,expectedRevision:3}).status,'saved')
  assert.equal(row(a),undefined)
  assert.equal(p.materials({project:a,detached:true}).items[0].revision,4)
  assert.equal(p.attach({...ref,project:a,expectedRevision:4}).status,'saved')
  assert.equal(p.checkpoint({...save,expectedRevision:1}).status,'conflict')
  assert.equal(row(a).reading.note,'复习标注')
  checkDatabase(file)
  const db=new DatabaseSync(file,{readOnly:true})
  try{
    assert.equal(db.prepare('SELECT count(*) n FROM books').get().n,2)
    assert.equal([...annotations(db)].filter(x=>x.type==='project_reading').length,2)
  }finally{db.close()}
})
test('project permission only narrows source consent and retention cascades',t=>{
  const {a,b,ref,p,store,file,attach}=fixture(t)
  const r=p.forAssistant(a),s=p.forAssistant(b),q={...ref,section:1}
  attach(a,true);attach(b)
  assert.ok(r.read(q).quote)
  assert.equal(s.read(q).status,'skipped')
  assert.equal(s.figure(q).status,'skipped')
  assert.deepEqual(s.find({topic,text:'旧图'}).items,[])
  assert.equal(r.read({...q,topic:'实验'}).status,'skipped')
  assert.equal(p.attach({...ref,project:b,excerpts:true,expectedRevision:1}).revision,2)
  assert.ok(s.read(q).quote)
  assert.equal(p.attach({...ref,project:b,expectedRevision:2}).revision,3)
  assert.equal(s.read(q).status,'skipped')
  const other=store.library.put({...sample,key:'two',share:false})
  assert.equal(p.attach({...ref,uid:other.uid,project:a,excerpts:true,expectedRevision:0}).status,'skipped')
  assert.equal(p.checkpoint({...q,project:a,note:'测试',expectedRevision:0,linkRevision:1}).status,'saved')
  store.access.configure({target:{uid:ref.uid},expectedVersion:0,allow:{store:true,assist:true,send:false}})
  assert.equal(r.read(q).status,'skipped')
  assert.deepEqual(r.list({}).items,[])
  store.retention.change({uid:ref.uid,mode:'trash',expectedEpoch:store.access.epoch()})
  assert.deepEqual(p.materials({project:a}).items,[])
  assert.equal(store.retention.forget(ref.uid,store.retention.inspect(ref.uid).confirmation).status,'removed_from_live_store')
  checkDatabase(file)
})
test('restore validation checks project caret bounds using UTF-16 units',t=>{
  const {store,file,a}=fixture(t)
  const {draft}=store.projectMemory.history({project:a})
  const value='📘'.repeat(8000)
  assert.equal(store.projectMemory.saveDraft({project:a,...draft,value,start:15998,end:16000}).status,'saved')
  checkDatabase(file)
  const raw=new DatabaseSync(file)
  try{
    // Keep the table constraints valid but move the selection beyond a shortened body.
    raw.prepare('UPDATE project_drafts SET body=?').run('📘')
    assert.throws(()=>checkDatabase(file),/INVALID_PROJECT_DRAFT/)
    raw.prepare('UPDATE project_drafts SET body=?,caret=0,tail=0').run(value+'a')
    assert.throws(()=>checkDatabase(file),/INVALID_PROJECT_DRAFT/)
  }finally{raw.close()}
})
test('same-name handoff across a full move restores only the selected project and position',async t=>{
  const {root,p,w,a,b,ref,attach,store}=fixture(t)
  attach(a,true);attach(b)
  const mark={...ref,section:2,expectedRevision:0,linkRevision:1,note:'停在读数旁'}
  assert.equal(p.checkpoint({...mark,project:a}).status,'saved')
  const ambiguous=p.open({name:'电路'})
  assert.equal(ambiguous.status,'choose_project')
  assert.deepEqual(ambiguous.items.map(x=>x.workspace),[null,'备考'])
  assert.ok(!JSON.stringify(ambiguous).includes(mark.note))
  const selected=p.open({name:'电路',parent:w.uid})
  assert.equal(selected.resume.section,2)
  assert.equal(p.open({name:'电路',parent:null}).resume,undefined)
  const {draft}=store.projectMemory.history({project:a})
  const body={project:a,...draft,value:'选区 📚 未发内容',start:3,end:5}
  assert.equal(store.projectMemory.saveDraft(body).status,'saved')
  const vault=join(root,'copy'),key=join(root,'keys','recovery'),next=join(root,'new')
  mkdirSync(join(root,'keys'))
  await exportMove(root,vault,key)
  assert.equal((await importMove(next,vault,key)).status,'installed')
  const restored=openStore(next,'learning')
  try{
    assert.deepEqual(restored.projects.open({uid:a}),selected)
    const saved=restored.projectMemory.history({project:a}).draft
    assert.equal(saved.value,body.value)
    assert.equal(saved.value.slice(saved.start,saved.end),'📚')
    assert.equal(restored.projectMemory.history({project:b}).draft.value,undefined)
    assert.equal(restored.projectMemory.lastProject().items[0].uid,a)
    assert.equal(restored.projectMemory.saveDraft({...body,epoch:saved.epoch,value:'过期写入 A17'}).status,'conflict')
    assert.equal(restored.projects.forAssistant(b).read({...ref,section:1}).status,'skipped')
    assert.equal(restored.projects.forAssistant(a).read({...ref,section:2}).quote.includes(mark.note),false)
  }finally{restored.close()}
})
test('excerpt permission alone never projects a PDF image into a model',t=>{
  const {store,p,a}=fixture(t)
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64')
  const {uid}=store.library.put({...sample,key:'img',format:'pdf',sharePages:true,pages:[{bytes,digest:hash(bytes)}]})
  const link={project:a,topic,uid,version:1,excerpts:true}
  const ref={topic,uid,version:1,section:1}
  assert.equal(p.attach({...link,expectedRevision:0}).status,'saved')
  const assistant=p.forAssistant(a)
  assert.equal(assistant.figure(ref).status,'skipped')
  assert.equal(p.attach({...link,expectedRevision:1,figures:true}).status,'saved')
  assert.deepEqual(Buffer.from(assistant.figure(ref).bytes),bytes)
})
test('search continues past unrelated and empty pages without skipping sections',t=>{
  const {p,store,a,attach}=fixture(t)
  attach(a,true)
  for(let i=0;i<35;i++){
    const {uid}=store.library.put({...sample,key:'s'+i,body:i===34?'# 第一\n读数甲\n# 第二\n读数甲':'不同的内容'})
    p.attach({uid,version:1,topic,project:a,excerpts:true,expectedRevision:0})
  }
  store.library.put({...sample,key:'outside'})
  const r=p.forAssistant(a)
  let cursor={},hits=[]
  for(let i=0;i<10;i++){
    const page=r.find({topic,text:'读数甲',limit:1,...cursor})
    hits.push(...page.items)
    if(!page.bookBefore)break
    cursor={bookBefore:page.bookBefore,before:page.before}
  }
  assert.equal(hits.length,3)
  assert.equal(new Set(hits.map(h=>h.uid+'-'+h.section)).size,3)
})
test('v32 upgrade rolls back on failed validation and retains the old book without guessing a scope',async t=>{
  const root=mkdtempSync(join(tmpdir(),'tk-upgrade-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5}))
  mkdirSync(join(root,'learning'))
  const file=join(root,'learning',databaseName)
  const legacy=new DatabaseSync(file)
  for(let i=1;i<=32;i++)legacy.exec(migrationSQL(i))
  legacy.exec('PRAGMA user_version=32')
  const ref=services(wrapDatabase(legacy)).library.put(sample)
  legacy.close()
  await assert.rejects(prepareUpgrade(root,()=>{throw Error('interrupt')}),/interrupt/)
  const original=new DatabaseSync(file,{readOnly:true})
  assert.equal(original.prepare('PRAGMA user_version').get().user_version,32)
  original.close()
  const result=await prepareUpgrade(root)
  assert.equal(result.status,'upgraded')
  const old=new DatabaseSync(join(result.folder,databaseName),{readOnly:true})
  assert.equal(old.prepare('PRAGMA user_version').get().user_version,32)
  old.close()
  const s=openStore(root,'learning')
  try{
    assert.deepEqual(s.projects.list({kind:'project'}).items,[])
    assert.equal(s.projects.unassigned({topic}).items[0].uid,ref.uid)
    assert.equal(s.projects.local(randomUUID()).find({topic}).status,'skipped')
  }finally{s.close()}
  assert.equal((await prepareUpgrade(root)).status,'current')
})
test('a pinned MCP process has no ambient workspace, personal or write tools',async t=>{
  const {root,p,a,b,ref,attach,store}=fixture(t)
  attach(a,true)
  const other=store.library.put({...sample,key:'other'})
  p.attach({uid:other.uid,version:1,topic,project:b,excerpts:true,expectedRevision:0})
  const client=new Client({name:'scope-test',version:'1'})
  try{
    await client.connect(new StdioClientTransport({command:process.execPath,args:[resolve('src/server.mjs')],
      env:{TOKNOW_MODE:'assistant',TOKNOW_PROJECT_UID:a,TOKNOW_DATA_DIR:root,TOKNOW_WORKSPACE:'learning'}}))
    assert.deepEqual((await client.listTools()).tools.map(x=>x.name).sort(),['find_material','list_project_materials','read_figure','read_material'])
    const call=async(name,args)=>JSON.parse((await client.callTool({name,arguments:args})).content[0].text)
    assert.equal((await call('list_project_materials',{})).items.length,1)
    assert.equal((await call('find_material',{topic,text:'读数甲'})).items[0].uid,ref.uid)
    assert.equal((await call('read_material',{...ref,uid:other.uid,section:1})).status,'skipped')
    p.detach({project:a,uid:ref.uid,topic,expectedRevision:1})
    assert.equal((await call('read_material',{...ref,section:1})).status,'skipped')
  }finally{await client.close()}
})
