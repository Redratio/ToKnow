import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,cpSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import {databaseName} from '../src/db/database.mjs'
import {openStore} from '../src/store.mjs'
import {checkDatabase} from '../src/maintenance/check.mjs'
import {merge} from '../src/maintenance/merge.mjs'
import {operation} from '../src/modules/approval.mjs'
const topic='国家电网二批电工类考试'
const lesson=(n,next)=>operation({topic,expectedVersion:n,attempt:'模拟练习',nextExercise:next,assistance:'hint',basis:'observed'})
function fixture(t){
  const home=mkdtempSync(join(tmpdir(),'tk-merge-'))
  const root=join(home,'.toknow','v2')
  const old=openStore(root,'learning')
  const {uid}=old.daily.create({category:'task',title:'取件',due:'2031-10-01'})
  old.save(lesson(0,'甲'))
  old.close()
  const name='review-'+randomUUID(),side=join(root,name)
  cpSync(join(root,'learning'),side,{recursive:true})
  const a=openStore(root,'learning'),b=openStore(root,name)
  t.after(()=>{a.close();b.close();rmSync(home,{recursive:true,force:true,maxRetries:4})})
  return {a,b,uid,root,home,side,preview:()=>merge(root,side),apply:({token},choices='')=>merge(root,side,{token,choices})}
}
test('Windows manager protocol preserves Chinese conflict text and deferral across processes',t=>{
  const {a,b,uid,home,side}=fixture(t)
  a.daily.edit({uid,expectedVersion:1,detail:'南门'})
  b.daily.edit({uid,expectedVersion:1,detail:'北门'})
  function invoke(action,...args){
    const file=fileURLToPath(new URL('../src/maintenance/release.mjs',import.meta.url))
    const result=spawnSync(process.execPath,[file,action,side,...args],{
      encoding:'utf8',windowsHide:true,timeout:15000,env:{...process.env,USERPROFILE:home,HOME:home}})
    assert.equal(result.status,0,result.stderr)
    return result.stdout.trim().split(/\r?\n/)
  }
  const [status,token,,question,...extra]=invoke('merge-preview')
  assert.equal(status,'preview')
  assert.deepEqual(extra,[])
  assert.match(Buffer.from(question,'base64').toString(),/本机.*南门\n副本.*北门/)
  assert.equal(invoke('merge',token,'2')[0],'merged')
  assert.equal(a.daily.lookup(uid).detail,'南门')
  assert.equal(invoke('merge',invoke('merge-preview')[1],'1')[0],'merged')
  assert.equal(a.daily.lookup(uid).detail,'北门')
  const repeat=invoke('merge-preview')
  assert.equal(repeat.length,3)
  assert.equal(repeat[1],'-')
  assert.match(repeat[2],/没有可合并的新记录/)
})
test('learning receipt follows the transferred original turn, a restricted source blocks the next step',t=>{
  const {a,b,root,preview,apply}=fixture(t)
  for(const n of [1,2]){
    const change=lesson(n,'题目'+n)
    b.save(change)
    const id='codex:sample:'+n
    b.archive({policy:'record',sourceId:id,conversationId:'sample',user:'练习'+n,assistant:'记录'},new Map(),[change.requestId])
    if(n===2)b.access.classify({uid:b.objects.locate('turn',id).uid,level:'sensitive',expectedEpoch:b.access.epoch()})
    apply(preview())
    assert.equal(a.resume({topic}).nextExercise,'题目1')
    const db=new DatabaseSync(join(root,'learning',databaseName),{readOnly:true})
    try{assert.equal(db.prepare('SELECT source_id FROM learning_receipts').get().source_id,'codex:sample:1')}
    finally{db.close()}
  }
})
test('shared history merges separate edits, new turns, notes and assisted learning once',t=>{
  const {a,b,uid,preview,apply}=fixture(t)
  a.daily.edit({uid,expectedVersion:1,detail:'南门'})
  b.daily.edit({uid,expectedVersion:1,due:'2031-10-03'})
  const note=b.daily.create({category:'note',title:'新笔记'})
  b.archive({policy:'record',sourceId:'t',conversationId:'c',user:'上次的问题',assistant:'模拟回答'})
  b.save(lesson(1,'乙'))
  const plan=preview()
  assert.equal(a.daily.lookup(uid).due,'2031-10-01')
  assert.equal(plan.questions.length,0)
  assert.equal(apply(plan).saved,4)
  assert.equal(a.daily.lookup(uid).detail,'南门')
  assert.equal(a.daily.lookup(uid).due,'2031-10-03')
  assert.equal(a.daily.lookup(note.uid).title,'新笔记')
  assert.equal(a.resume({topic}).nextExercise,'乙')
  assert.equal(a.resume({topic}).assistance,'hint')
  assert.equal(apply(preview()).saved,0)
})
test('conflicting schedules need an explicit decision and a stale preview cannot write',t=>{
  const {a,b,uid,preview,apply}=fixture(t)
  a.daily.edit({uid,expectedVersion:1,done:true})
  b.daily.edit({uid,expectedVersion:1,due:'2031-10-03'})
  const plan=preview()
  assert.equal(plan.questions.length,1)
  assert.throws(()=>apply(plan),/MERGE_STALE/)
  b.daily.edit({uid,expectedVersion:2,title:'取书'})
  assert.throws(()=>apply(plan,'1'),/MERGE_STALE/)
  assert.equal(apply(preview(),'2').held,1)
  assert.equal(a.daily.lookup(uid).done,true)
  assert.equal(apply(preview(),'1').saved,1)
  assert.equal(a.daily.lookup(uid).done,false)
})
test('two different profile statements need a choice, competing attempts stay in separate histories',t=>{
  const {a,b,preview,apply}=fixture(t)
  for(const [db,text,id] of [[a,'我喜欢简短回答','a'],[b,'我喜欢详细回答','b']]){
    db.archive({policy:'record',sourceId:id,conversationId:'test',user:text,assistant:'好。'})
    db.profile.fromTurn(id,text)
    db.save(lesson(1,id))
  }
  const plan=preview()
  assert.equal(plan.questions.length,1)
  assert.ok(apply(plan,'1').held>=1)
  assert.equal(a.resume({topic}).nextExercise,'a')
  assert.equal(a.profile.recall({scope:'通用',facet:'回答详略'}).items[0].statement,'我喜欢详细回答')
})
test('independent same-name tasks and a new personal preference are held for a single review',t=>{
  const {a,b,preview,apply}=fixture(t)
  b.daily.create({category:'task',title:'取件',due:'2032-01-01'})
  const user='我喜欢详细回答'
  b.archive({policy:'record',sourceId:'prefs',conversationId:'test',user,assistant:'收到'})
  b.profile.fromTurn('prefs',user)
  const p=preview()
  assert.equal(p.questions.length,2)
  const result=apply(p,'11')
  assert.equal(result.held,0)
  assert.equal(a.daily.find({category:'task'}).items.length,2)
  assert.equal(a.profile.recall({scope:'通用',facet:'回答详略'}).items[0].statement,user)
  assert.equal(preview().questions.length,0)
})
test('shared row numbers and versions do not hide divergence or changed permissions',t=>{
  const {a,b,uid,preview}=fixture(t)
  for(const [db,text] of [[a,'甲'],[b,'乙']]){
    db.daily.edit({uid,expectedVersion:1,title:text})
    db.archive({policy:'record',sourceId:'common',conversationId:'conversation',user:'同一问',assistant:text})
  }
  const p=preview()
  assert.equal(p.questions.length,1)
  assert.equal(p.heldByKind.turn,1)
  assert.equal(p.stats.daily,1)
  const copy=fixture(t)
  copy.a.access.classify({uid:copy.uid,level:'sensitive',expectedEpoch:copy.a.access.epoch()})
  assert.equal(copy.preview().heldByKind.restricted,1)
})
for(const damage of ['missing head','gap','wrong current']){
  test('broken daily history stays in the review copy: '+damage,t=>{
    const {a,b,uid,side,preview,apply}=fixture(t)
    b.daily.edit({uid,expectedVersion:1,detail:'已撤换的旧备注'})
    b.daily.edit({uid,expectedVersion:2,detail:'替代内容'})
    b.daily.create({category:'note',title:'完好的独立记录'})
    const before=preview()
    const raw=new DatabaseSync(join(side,databaseName))
    try{
      const sql=damage==='wrong current'?'UPDATE daily_entries SET current=0 WHERE version=3':
        'DELETE FROM daily_entries WHERE version='+(damage==='gap'?2:3)
      assert.equal(raw.prepare(sql).run().changes,1)
    }finally{raw.close()}
    assert.throws(()=>apply(before),/MERGE_STALE/)
    assert.equal(a.daily.lookup(uid).version,1)
    const plan=preview()
    assert.equal(plan.heldByKind.daily,1)
    assert.equal(plan.stats.daily,1)
    assert.doesNotMatch(JSON.stringify(plan),/旧备注|替代内容/)
    assert.equal(apply(plan).saved,1)
    assert.equal(a.daily.lookup(uid).version,1)
    assert.equal(a.daily.find({category:'note'}).items[0].title,'完好的独立记录')
  })
}
for(const damage of ['topic','requestId','sourceId','expectedVersion','missing head','non-object']){
  test('inconsistent learning revision cannot be replayed: '+damage,t=>{
    const {a,b,root,side,preview,apply}=fixture(t)
    b.save(lesson(1,'副本下一题'))
    b.save(lesson(2,'副本末题'))
    const before=preview()
    const raw=new DatabaseSync(join(side,databaseName))
    try{
      if(damage==='missing head')raw.exec('DELETE FROM revisions WHERE version=3')
      else if(damage==='non-object')raw.exec("UPDATE revisions SET payload='null' WHERE version=2")
      else{
        const row=raw.prepare('SELECT payload FROM revisions WHERE version=2').get()
        const data=JSON.parse(row.payload)
        if(damage==='topic')Object.assign(data,{topic:'无关课程',expectedVersion:0})
        else data[damage]=damage==='expectedVersion'?0:'different-id'
        raw.prepare('UPDATE revisions SET payload=? WHERE version=2').run(JSON.stringify(data))
      }
    }finally{raw.close()}
    const plan=preview()
    assert.equal(plan.heldByKind.learning,1)
    assert.equal(plan.stats.learning,0)
    assert.throws(()=>apply(before),/MERGE_STALE/)
    assert.equal(apply(plan).saved,0)
    assert.equal(a.resume({topic}).version,1)
    assert.equal(a.resume({topic:'无关课程'}).version,0)
    checkDatabase(join(root,'learning',databaseName))
    assert.throws(()=>checkDatabase(join(side,databaseName)),/INVALID_REVISION_PAYLOAD|MISSING_CONTENT/)
  })
}
for(const existing of [false,true]){
  test('excluded conversation cannot reappear in a preference preview, existing='+existing,t=>{
    const {a,b,preview,apply}=fixture(t)
    if(existing){
      const user='我喜欢简短回答'
      a.archive({policy:'record',sourceId:'prior',conversationId:'keep',user,assistant:'收到'})
      a.profile.fromTurn('prior',user)
    }
    const user='我喜欢详细回答'
    b.archive({policy:'record',sourceId:'excluded-source',conversationId:'skip-thread',user,assistant:'收到'})
    b.profile.fromTurn('excluded-source',user)
    const initial=preview()
    assert.equal(initial.questions.length,1)
    a.exclude('skip-thread')
    const plan=preview()
    assert.ok(!JSON.stringify(plan).includes(user))
    assert.equal(plan.questions.length,0)
    assert.throws(()=>apply(initial,'1'),/MERGE_STALE/)
    assert.equal(apply(plan).saved,0)
    assert.equal(a.profile.recall({scope:'通用',facet:'回答详略'}).items[0]?.statement,existing?'我喜欢简短回答':undefined)
  })
}
test('a malformed transcript stays held without blocking unrelated records',t=>{
  const {a,b,side,preview,apply}=fixture(t)
  b.archive({policy:'record',sourceId:'invalid',conversationId:'demo',user:'模拟内容',assistant:'好。'})
  b.daily.create({category:'note',title:'未受影响的笔记'})
  const raw=new DatabaseSync(join(side,databaseName))
  try{raw.exec("UPDATE transcripts SET messages='[null]' WHERE source_id='invalid'")}finally{raw.close()}
  const plan=preview()
  assert.equal(plan.heldByKind.turn,1)
  assert.equal(apply(plan).saved,1)
  assert.ok(!a.objects.locate('turn','invalid'))
  assert.equal(a.daily.find({category:'note'}).items[0].title,'未受影响的笔记')
})
test('a confirmed desk correction remains selectable without replaying the private excerpt as a turn',t=>{
  const {a,b,preview,apply}=fixture(t)
  const key={scope:'通用',facet:'回答详略'}
  for(const db of [a,b]){
    const user='我喜欢简短回答'
    db.archive({policy:'record',sourceId:'old',conversationId:'chat',user,assistant:'收到'})
    db.profile.fromTurn('old',user)
  }
  const correction='我喜欢详细回答'
  assert.equal(b.profile.revise({...key,layer:'长期',action:'replace',version:1,text:correction}).status,'saved')
  const plan=preview()
  assert.equal(plan.questions.length,1)
  assert.equal(plan.questions[0].incoming,correction)
  assert.equal(plan.stats.turn,0)
  assert.equal(apply(plan,'1').saved,1)
  assert.equal(a.profile.recall(key).items[0].statement,correction)
})
test('excluding a receipt before approval holds the associated study change',t=>{
  const {a,b,preview,apply}=fixture(t)
  const change=lesson(1,'依赖对话的新题')
  b.save(change)
  b.archive({policy:'record',sourceId:'codex:excluded',conversationId:'excluded-lesson',
    user:'记录题面',assistant:'确认'},new Map(),[change.requestId])
  const initial=preview()
  assert.equal(initial.stats.learning,1)
  a.exclude('excluded-lesson')
  const plan=preview()
  assert.equal(plan.stats.learning,0)
  assert.equal(plan.heldByKind.learning,1)
  assert.throws(()=>apply(initial),/MERGE_STALE/)
  assert.equal(apply(plan).saved,0)
  assert.equal(a.resume({topic}).version,1)
})
test('a competing writer prevents approval without leaving receipts or partial edits',t=>{
  const {a,b,uid,root,preview,apply}=fixture(t)
  b.daily.edit({uid,expectedVersion:1,detail:'副本新增说明'})
  const plan=preview()
  const writer=new DatabaseSync(join(root,'learning',databaseName))
  try{
    writer.exec('BEGIN IMMEDIATE')
    assert.throws(()=>apply(plan),error=>error.errcode===5)
    assert.equal(a.daily.lookup(uid).version,1)
    assert.equal(writer.prepare('SELECT count(*) n FROM merge_receipts').get().n,0)
    writer.exec('ROLLBACK')
  }finally{writer.close()}
  a.daily.edit({uid,expectedVersion:1,detail:'本机继续编辑'})
  assert.throws(()=>apply(plan),/MERGE_STALE/)
  assert.equal(a.daily.lookup(uid).detail,'本机继续编辑')
  assert.equal(preview().questions.length,1)
})
test('failed final validation rolls back all writes and receipts and permits a clean retry',t=>{
  const {a,b,uid,root,preview,apply}=fixture(t)
  const project=a.projects.create({kind:'project',name:'模拟项目'}).uid
  const {draft}=a.projectMemory.history({project})
  const value='原稿'
  a.projectMemory.saveDraft({...draft,project,value,start:0,end:2})
  b.daily.edit({uid,expectedVersion:1,detail:'另一端的说明'})
  b.archive({policy:'record',sourceId:'pending',conversationId:'trial',user:'演示问句',assistant:'演示回答'})
  const plan=preview()
  const raw=new DatabaseSync(join(root,'learning',databaseName))
  try{
    raw.exec('UPDATE project_drafts SET tail=3')
    assert.throws(()=>apply(plan),/INVALID_PROJECT_DRAFT/)
    assert.equal(raw.prepare('SELECT count(*) n FROM merge_receipts').get().n,0)
    assert.equal(raw.prepare('SELECT body FROM project_drafts').get().body,value)
    assert.equal(a.daily.lookup(uid).version,1)
    assert.ok(!a.objects.locate('turn','pending'))
    raw.exec('UPDATE project_drafts SET tail=2')
  }finally{raw.close()}
  assert.equal(apply(preview()).saved,2)
  assert.equal(a.daily.lookup(uid).detail,'另一端的说明')
  assert.equal(apply(preview()).saved,0)
  checkDatabase(join(root,'learning',databaseName))
})
test('restrictions and pause prevent disclosure or importing hidden records',t=>{
  const {a,b,uid,preview,apply}=fixture(t)
  b.daily.edit({uid,expectedVersion:1,detail:'不可读取'})
  b.access.classify({uid,level:'sensitive',expectedEpoch:b.access.epoch()})
  const p=preview()
  assert.ok(!JSON.stringify(p).includes('不可读取'))
  assert.equal(apply(p).saved,0)
  a.access.pause(true)
  assert.throws(preview,/MERGE_PAUSED/)
})
