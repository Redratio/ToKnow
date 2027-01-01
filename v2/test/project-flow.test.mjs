import test from 'node:test'
import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {openStore as reopenDraftStore} from '../src/store.mjs'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

test('a fresh process resumes a draft after the writing store fully closes',t=>{
  const root=mkdtempSync(join(tmpdir(),'toknow-restart-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5}))
  const db=reopenDraftStore(root,'learning')
  try{
    const project=db.projects.create({kind:'project',name:'复核'}).uid
    db.projectMemory.saveDraft({project,value:'草稿 甲',revision:0,epoch:db.access.epoch(),start:0,end:2})
  }finally{db.close()}
  const script="import {openStore} from './src/store.mjs';const db=openStore(process.argv[1],'learning');"+
    "const m=db.projectMemory;console.log(JSON.stringify(m.history({project:m.lastProject().items[0].uid}).draft));db.close()"
  const result=spawnSync(process.execPath,['--input-type=module','-e',script,root],{encoding:'utf8',windowsHide:true})
  assert.equal(result.status,0,result.stderr)
  const d=JSON.parse(result.stdout)
  assert.deepEqual([d.value,d.start,d.end],['草稿 甲',0,2])
})

test('project drafts survive a second connection with selection and clear on successful send only',async t=>{
  const f=trial()
  t.after(()=>f.close())
  const {a,b,call,root,db,calls}=f
  const first=await call('projectHistory',{project:a})
  const q={project:a,...first.draft,value:'草稿 A17',start:3,end:6}
  assert.equal((await call('projectDraft',q)).revision,1)
  const second=reopenDraftStore(root,'learning')
  try{
    const read=project=>second.projectMemory.history({project}).draft
    assert.deepEqual(read(a),{...first.draft,value:q.value,start:3,end:6,revision:1})
    assert.ok(!read(b).value)
    assert.equal(second.projectMemory.lastProject().items[0].uid,a)
    assert.equal(second.projectMemory.saveDraft({...q,value:'另一份草稿 A17'}).status,'conflict')
    const response=await call('projectAsk',{project:a,head:0,since:0,text:q.value,draftRevision:1})
    assert.equal(response.draftRevision,2)
    assert.equal(read(a).value,'')
    assert.doesNotMatch(calls[0].context,/草稿 A17/)
    assert.equal(second.projectMemory.saveDraft({...q,revision:2,value:'/once 私密'}).status,'blocked')
    db.access.pause(true)
    assert.equal(second.projectMemory.history({project:a}).status,'skipped')
    db.access.pause(false)
    assert.equal(second.projectMemory.saveDraft({...q,revision:2}).status,'conflict')
  }finally{second.close()}
})

function setup(t){
  const x=trial()
  t.after(()=>x.close())
  x.ask=(project,text,head=0,since=0)=>x.call('projectAsk',{project,text,head,since})
  return x
}
test('project intent requires an explicit destination and preserves note content',()=>{
  const source=readFileSync(new URL('../src/desk/project-intent.js',import.meta.url),'utf8')
  const {projectCommand:parse,subjectHint}=runInNewContext(source+'\nprojectIntent')
  assert.equal(subjectHint('我想备考国家电网二批电工类考试。'),'国家电网二批电工类考试')
  assert.equal(subjectHint('我在考虑国家电网二批电工类，先看要求'),'国家电网二批电工类')
  assert.equal(subjectHint('我在考虑换个键盘。'),'')
  assert.equal(parse('继续上次的项目').last,true)
  assert.equal(parse('打开选材项目').name,'选材')
  assert.equal(parse('继续项目「电路」').resume,true)
  assert.equal(parse('帮我找上次备考的那个项目').name,'备考')
  assert.equal(parse('上次做实验报告那个，接着来').name,'做实验报告')
  assert.equal(parse('引用选材的波形',true).source,'选材')
  assert.equal(parse('引用「选材」的波形').keyword,'波形')
  assert.equal(parse('引用书里的原话解释一下'),undefined)
  assert.equal(parse('全局助手，明天有什么安排？').global,'明天有什么安排？')
  assert.equal(parse('记到选材，波形，比较两种材料').note,'波形，比较两种材料')
  assert.equal(parse('如果我说“记到选材，比较线材”呢？'),undefined)
  assert.equal(parse('继续'),undefined)
  assert.equal(parse('我以后可能要备考'),undefined)
  assert.equal(parse('我可能要准备国家电网二批电工类考试，暂时不建项目'),undefined)
  assert.equal(parse('那就正式建项').create,'')
  assert.equal(parse('建项目吗'),undefined)
  assert.equal(parse('新建项目「老街相册」').create,'老街相册')
  assert.equal(parse('切回去').back,true)
})
test('starting a project requires confirmation, respects pause and never duplicates or schedules',async t=>{
  const f=trial({empty:true})
  t.after(()=>f.close())
  const {db,call}=f
  const name='国家电网二批电工类考试'
  const create=q=>call('createProject',{name,...q})
  await assert.rejects(create({}))
  await assert.rejects(create({confirmed:false}))
  await assert.rejects(create({confirmed:true,purpose:'未确认的目标'}))
  assert.equal(db.projectMemory.exists(),false)
  db.access.pause(true)
  assert.equal((await create({confirmed:true})).paused,true)
  db.access.pause(false)
  const [a,b]=await Promise.all([create({confirmed:true}),create({confirmed:true})])
  assert.equal(a.status,'saved')
  assert.equal(b.status,'duplicate')
  assert.equal((await call('projectList',{})).items.length,1)
  assert.equal((await call('projectHistory',{project:a.uid})).head,0)
  assert.equal(db.recent({kind:'daily'}).items.length,0)
  assert.equal(f.calls.length,0)
})
test('a side note never takes over the last conversation and is reversible',async t=>{
  const {db,a,c,call,calls,ask}=setup(t)
  assert.deepEqual((await call('lastProject',{})).items,[])
  await ask(a,'第一轮')
  const requestId=randomUUID()
  const q={project:c,revision:1,text:'比较波形标色',requestId}
  for(let i=0;i<2;i++)assert.equal((await call('projectNote',q)).status,'saved')
  assert.equal((await call('projectNote',{...q,project:a})).status,'conflict')
  assert.equal((await call('lastProject',{})).items[0].uid,a)
  assert.equal((await call('projectNotes',{project:a})).items.length,0)
  assert.equal((await call('projectNotes',{project:c})).items.length,1)
  assert.equal((await call('projectHistory',{project:c})).head,0)
  assert.equal(calls.length,1)
  assert.equal(db.recent({kind:'daily'}).items.length,0)
  await ask(c,'请继续')
  assert.doesNotMatch(calls.at(-1).context,/波形标色|第一轮/)
  assert.equal((await call('withdrawNote',{project:a,requestId})).status,'conflict')
  assert.equal((await call('withdrawNote',{project:c,requestId})).status,'withdrawn')
  assert.equal((await call('projectNote',q)).status,'conflict')
  assert.equal((await call('projectNotes',{project:c})).items.length,0)
  db.projects.edit({uid:c,state:'paused',expectedRevision:1})
  assert.deepEqual((await call('lastProject',{})).items,[])
  assert.equal((await call('projectNote',{...q,requestId:randomUUID()})).status,'skipped')
})
test('local notes paginate without disclosure on pause or stale write',async t=>{
  const {db,a,call}=setup(t)
  const q={project:a,revision:1,text:'想法',requestId:randomUUID()}
  await assert.rejects(call('projectNote',{...q,text:'/once 不记录'}))
  for(let i=0;i<10;i++)await call('projectNote',{...q,text:'想法'+i,requestId:randomUUID()})
  const first=await call('projectNotes',{project:a})
  assert.equal(first.items.length,8)
  assert.equal((await call('projectNotes',{project:a,before:first.before})).items.length,2)
  db.projects.edit({uid:a,name:'新名',expectedRevision:1})
  assert.equal((await call('projectNote',q)).status,'conflict')
  db.access.pause(true)
  assert.equal((await call('projectNotes',{project:a})).paused,true)
})
test('extra services are disabled before injection and stay disabled on the next turn',async t=>{
  const {a,ask,calls,control}=setup(t)
  control.servers=opts=>[opts.includes('mcp_servers.other.enabled=false')?
    {name:'other',runtimeStatus:'disabled',tools:{}}:{name:'other',runtimeStatus:'connected',tools:{read:{}}}]
  const r=await ask(a,'隔离')
  assert.equal(r.archive,'saved')
  assert.equal(calls[0].context,undefined)
  assert.equal(calls[0].closed,true)
  const next=await ask(a,'继续',r.head)
  assert.equal(calls.length,3)
  control.servers=()=>[{name:'other',runtimeStatus:'disabled',tools:{read:{}}}]
  const denied=await ask(a,'再次确认',next.head)
  assert.match(denied.error,/未发送/)
  assert.equal(calls.at(-1).context,undefined)
})
test('same name, separate tools, history and bounded context',async t=>{
  const {db,ask,call,a,b,calls}=setup(t)
  const list=await call('projectList',{name:'电路'})
  assert.deepEqual(list.items.map(i=>i.uid).sort(),[a,b].sort())
  let {head,archive}=await ask(a,'首次问题')
  assert.equal(archive,'saved')
  assert.ok(calls[0].options.includes('mcp_servers.toknow.env.TOKNOW_PROJECT_UID='+JSON.stringify(a)))
  assert.equal(calls[0].thread.ephemeral,true)
  assert.equal(calls[0].thread.sandbox,'read-only')
  assert.equal(calls[0].turn.model,'gpt-6.1-sol')
  assert.equal(calls[0].closed,true)
  await ask(b,'另一个问题')
  assert.doesNotMatch(calls[1].context,/模拟备考|首次问题/)
  assert.match(calls[1].context,/模拟实验报告/)
  assert.equal(db.recent({kind:'turn'}).items.length,0)
  head=(await ask(a,'再次打开',head,head)).head
  assert.doesNotMatch(calls.at(-1).context,/首次问题/)
  head=(await ask(a,'接上次',head)).head
  assert.match(calls.at(-1).context,/首次问题/)
  assert.doesNotMatch(calls.at(-1).context,/另一个问题/)
  for(let i=0;i<7;i++)head=(await ask(a,'备考'+i+'甲'.repeat(500),head)).head
  assert.doesNotMatch(calls.at(-1).context,/备考2/)
  assert.match(calls.at(-1).context,/备考3/)
  const page=await call('projectHistory',{project:a})
  assert.equal(page.items.length,8)
  const older=await call('projectHistory',{project:a,before:page.before})
  assert.equal(older.items.length,2)
  assert.equal(older.items.at(-1).prompt,'首次问题')
})
test('a corrected decision fences earlier suggestions without erasing evidence',async t=>{
  const {call,ask,a,calls}=setup(t)
  const decide=(text,head)=>call('projectDecision',{project:a,text,head})
  let {head}=await decide('先讲理论',0)
  head=(await ask(a,'先学定义',head)).head
  assert.match(calls.at(-1).context,/先讲理论/)
  assert.equal((await decide('过期修改',0)).status,'conflict')
  head=(await decide('先看题目',head)).head
  head=(await ask(a,'继续',head)).head
  assert.match(calls.at(-1).context,/先看题目/)
  assert.doesNotMatch(calls.at(-1).context,/先讲理论|先学定义/)
  head=(await ask(a,'不要参考历史',head)).head
  assert.doesNotMatch(calls.at(-1).context,/先看题目|recent/)
  head=(await decide('',head)).head
  await ask(a,'继续',head)
  assert.doesNotMatch(calls.at(-1).context,/decision|recent/)
  assert.equal((await call('projectHistory',{project:a})).items.at(-1).prompt,'先讲理论')
})
test('only linked date is projected locally and authorized reading pointer goes to model',async t=>{
  const {db,a,b,call,calls,ask}=setup(t)
  const {uid}=db.daily.create({category:'task',title:'私人任务',due:'2030-01-01'})
  db.projects.link({project:a,uid,version:1,enabled:true,expectedRevision:0})
  const list=await call('projectList',{name:'电路'})
  assert.equal(list.items.find(i=>i.uid===a).linkedDue,'2030-01-01')
  assert.equal(list.items.find(i=>i.uid===b).linkedDue,undefined)
  assert.doesNotMatch(JSON.stringify(list),/私人任务/)
  const topic='国家电网二批电工类考试'
  const book=db.library.put({key:'one',title:'模拟记录',source:'隔离样本',format:'text',topics:[topic],body:'# 记录一\n原文样本',share:true})
  const ref={project:a,uid:book.uid,topic,version:1,expectedRevision:0}
  db.projects.attach({...ref,excerpts:true})
  db.projects.checkpoint({...ref,section:1,note:'私人标注',linkRevision:1})
  await ask(a,'接着读')
  assert.match(calls[0].context,/reading/)
  assert.doesNotMatch(calls[0].context,/原文样本|私人标注|私人任务|2030/)
  await ask(b,'接着读')
  assert.doesNotMatch(calls[1].context,/reading/)
})
test('bound concurrent requests, discard result after project pause',async t=>{
  const {db,ask,a,b,c,control,calls}=setup(t)
  const gate=Promise.withResolvers(),started=Promise.withResolvers()
  control.wait=()=>{if(calls.length===2)started.resolve();return gate.promise}
  const first=ask(a,'问题甲'),second=ask(b,'问题乙')
  await started.promise
  assert.equal((await ask(a,'重复')).status,'busy')
  assert.equal((await ask(c,'过载')).status,'busy')
  db.projects.edit({uid:a,state:'paused',expectedRevision:1})
  gate.resolve()
  for(const r of await Promise.all([first,second]))assert.equal(r.status,'conflict')
  assert.ok(calls.every(c=>c.closed))
  assert.equal((await ask(a,'已暂停')).status,'skipped')
  assert.equal(calls.length,2)
})
test('no send on recording opt-out or pause, no silent model downgrade',async t=>{
  const {db,ask,a,control,calls}=setup(t)
  await ask(a,'/once 临时问题')
  assert.equal(calls.length,0)
  control.model='bad'
  assert.match((await ask(a,'问题')).error,/6\.1/)
  assert.equal(calls[0].turn,undefined)
  control.model=undefined
  control.extraTools={read_profile:{}}
  assert.match((await ask(a,'问题')).error,/未发送/)
  assert.equal(calls[1].context,undefined)
  assert.equal(calls[1].turn,undefined)
  db.access.pause(true)
  assert.equal((await ask(a,'问题')).paused,true)
  assert.equal(calls.length,2)
})

test('a suspended most recent draft never falls back to an older same-name project',async t=>{
  const {a,b,db,ask,call,calls}=setup(t)
  assert.equal((await ask(b,'较早的同名项目')).archive,'saved')
  const {draft}=await call('projectHistory',{project:a})
  const value='最近未发送的草稿'
  const q={project:a,...draft,value,start:1,end:2}
  const saved=await call('projectDraft',q)
  const last=()=>call('lastProject',{})
  assert.equal((await last()).items[0].uid,a)
  assert.equal(db.projects.edit({uid:a,state:'paused',expectedRevision:1}).status,'saved')
  assert.deepEqual((await last()).items,[])
  assert.equal((await call('projectHistory',{project:a})).draft,undefined)
  assert.equal((await call('projectHistory',{project:b})).draft.value,undefined)
  assert.equal(db.projects.edit({uid:a,state:'active',expectedRevision:2}).status,'saved')
  assert.equal((await last()).items[0].uid,a)
  assert.equal((await call('projectHistory',{project:a})).draft.value,value)
  assert.equal((await call('projectDraft',{...q,revision:saved.revision,value:'先前窗口'})).status,'conflict')
  assert.doesNotMatch(JSON.stringify(calls),/最近未发送的草稿/)
})
test('an in-flight answer cannot clear a later draft from a second writer',async t=>{
  const {a,b,root,call,control,calls}=setup(t)
  const second=reopenDraftStore(root,'learning')
  try{
    const {draft}=await call('projectHistory',{project:a})
    const prompt='第一窗口的问题'
    const q={project:a,...draft,value:prompt,start:0,end:0}
    const saved=await call('projectDraft',q)
    assert.equal(saved.status,'saved')
    const latest={...q,value:'第二窗口的新输入',start:2,end:6,revision:saved.revision}
    control.wait=()=>{
      assert.equal(second.projectMemory.saveDraft(latest).status,'saved')
    }
    const reply=await call('projectAsk',{project:a,head:0,since:0,text:prompt,draftRevision:saved.revision})
    assert.equal(reply.archive,'saved')
    assert.equal(reply.draftRevision,undefined)
    const {project,...expected}=latest
    assert.deepEqual((await call('projectHistory',{project})).draft,{...expected,revision:saved.revision+1})
    assert.equal((await call('projectHistory',{project:b})).draft.value,undefined)
    assert.doesNotMatch(JSON.stringify(calls),/第二窗口的新输入/)
    assert.equal((await call('projectDraft',{...latest,value:'',start:0,end:0})).status,'conflict')
  }finally{second.close()}
})
