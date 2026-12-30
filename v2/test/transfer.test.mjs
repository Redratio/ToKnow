import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,mkdirSync,rmSync,renameSync,readdirSync,existsSync,readFileSync,writeFileSync} from 'node:fs'
import {DatabaseSync} from 'node:sqlite'
import {legacy} from './legacy.mjs'
import {data} from './sample-pdf.mjs'
import {openStore} from '../src/store.mjs'
import {operation} from '../src/modules/approval.mjs'
import {desk} from '../src/desk/service.mjs'
import {serve} from '../src/desk/http.mjs'
import {prepareUpgrade,exportMove,inspectMove,importMove,reviewCopy} from '../src/maintenance/transfer.mjs'
import {databaseName,schemaVersion} from '../src/db/database.mjs'
import {pending,recover} from '../src/recover.mjs'
import {dispatch} from '../src/notifications.mjs'
import {checkDatabase} from '../src/maintenance/check.mjs'
import {recoverSwitch,switchLibrary} from '../src/maintenance/transfer.mjs'
import {basename} from 'node:path'
import {randomUUID} from 'node:crypto'
import {backupDue,verifyTransfer,recoveryKey} from '../src/maintenance/vault.mjs'

const topic='国家电网二批电工类考试'
const file=root=>join(root,'learning',databaseName)
function setup(t){
  const base=mkdtempSync(join(tmpdir(),'tk-transfer-'))
  t.after(()=>rmSync(base,{recursive:true,force:true,maxRetries:5}))
  const a=join(base,'旧 机器'),b=join(base,'新 机器')
  mkdirSync(a)
  return {a,b,base,key:join(a,'单独保管.toknow-key'),vault:join(base,'迁移包.toknow-vault')}
}
function oldWorkspace(root){
  const db=legacy(root,3)
  const row={topic,policy:'record',sourceId:'sample',requestId:'sample',expectedVersion:0,basis:'self_report',
    assistance:'unknown',attempt:'模拟起点',nextExercise:'上次的题'}
  db.prepare('INSERT INTO revisions(topic,version,request_id,source_id,payload) VALUES(?,1,?,?,?)')
    .run(topic,row.requestId,row.sourceId,JSON.stringify(row))
  db.close()
  renameSync(join(root,'study'),join(root,'learning'))
}
test('an open writer blocks setup before a copy is started; WAL changes abort a stale migration',async t=>{
  const {a}=setup(t)
  oldWorkspace(a)
  const db=new DatabaseSync(file(a))
  try{
    db.exec('PRAGMA journal_mode=WAL; BEGIN IMMEDIATE')
    await assert.rejects(prepareUpgrade(a),/WORKSPACE_BUSY/)
    assert.deepEqual(readdirSync(a),['learning'])
    db.exec('ROLLBACK')
    const upgrade=prepareUpgrade(a)
    db.exec("INSERT INTO transcripts(source_id,conversation_id,user_text,assistant_text) VALUES('late','qa','刚写入','已保存')")
    await assert.rejects(upgrade,/WORKSPACE_CHANGED/)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,3)
    assert.equal(db.prepare('SELECT count(*) AS n FROM transcripts').get().n,1)
  }finally{db.close()}
  assert.equal((await prepareUpgrade(a)).status,'upgraded')
})
test('rollback-journal migrations still work once the index backfill exceeds the page cache',async t=>{
  const {a}=setup(t)
  oldWorkspace(a)
  const db=new DatabaseSync(file(a))
  try{
    db.exec("PRAGMA journal_mode=DELETE; WITH RECURSIVE g(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM g WHERE i<2200) "+
      "INSERT INTO transcripts(source_id,conversation_id,user_text,assistant_text) "+
      "SELECT 'sample-'||i,'thread','迁移样本 '||i,hex(zeroblob(550)) FROM g")
  }finally{db.close()}
  assert.equal((await prepareUpgrade(a)).status,'upgraded')
  assert.ok(checkDatabase(file(a)).objects>=2200)
})
test('a matching version number cannot conceal a missing trigger during installation',async t=>{
  const {a}=setup(t)
  openStore(a,'learning').close()
  const db=new DatabaseSync(file(a))
  try{
    const {name}=db.prepare("SELECT name FROM sqlite_schema WHERE type='trigger' LIMIT 1").get()
    db.exec('DROP TRIGGER "'+name+'"')
  }finally{db.close()}
  await assert.rejects(prepareUpgrade(a),/MISSING_SCHEMA_OBJECT/)
})
test('migration validates in-transaction and keeps original progress and schema on failure',async t=>{
  const {a}=setup(t)
  assert.equal((await prepareUpgrade(a)).status,'new')
  assert.ok(!existsSync(file(a)))
  oldWorkspace(a)
  await assert.rejects(prepareUpgrade(a,db=>{
    assert.equal(db.isTransaction,true)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version,schemaVersion)
    throw Error('rehearsal failure')
  }),/rehearsal failure/)
  function expectOld(path){
    const old=new DatabaseSync(path,{readOnly:true})
    try{
      assert.equal(old.prepare('PRAGMA user_version').get().user_version,3)
      assert.equal(old.prepare('SELECT topic FROM revisions').get().topic,topic)
      assert.equal(old.prepare("SELECT name FROM sqlite_schema WHERE name='objects'").get(),undefined)
    }finally{old.close()}
  }
  expectOld(file(a))
  const result=await prepareUpgrade(a)
  expectOld(join(result.folder,databaseName))
  assert.equal(checkDatabase(file(a)).schema,schemaVersion)
  const count=readdirSync(a).length
  assert.equal((await prepareUpgrade(a)).status,'current')
  assert.equal(readdirSync(a).length,count)
  const db=openStore(a,'learning')
  try{assert.equal(db.resume({}).nextExercise,'上次的题')}finally{db.close()}
})

test('future and incomplete workspaces fail closed without replacing data',async t=>{
  const {a}=setup(t)
  mkdirSync(join(a,'learning'))
  await assert.rejects(prepareUpgrade(a),/INCOMPLETE_WORKSPACE/)
  openStore(a,'learning').close()
  const db=new DatabaseSync(file(a))
  db.exec('PRAGMA user_version='+(schemaVersion+1));db.close()
  const before=readFileSync(file(a))
  await assert.rejects(prepareUpgrade(a),/UNSUPPORTED_DATABASE/)
  assert.deepEqual(readFileSync(file(a)),before)
})

test('wrong key and damaged transfer never publish, another import preserves destination and source',async t=>{
  const {a,b,base,key,vault}=setup(t)
  const db=openStore(a,'learning')
  try{
    const user='我喜欢先看例子'
    db.archive({sourceId:'prefs',conversationId:'test',policy:'record',user,assistant:'好。'})
    const {changes:[{scope,facet,version,layer}]}=db.profile.fromTurn('prefs',user)
    assert.equal(db.profile.revise({scope,facet,version,layer,action:'replace',text:'这只适用于电路'}).status,'saved')
    await assert.rejects(exportMove(a,vault,join(base,'key')),/SEPARATE_KEY_REQUIRED/)
    await exportMove(a,vault,key)
    await assert.rejects(exportMove(a,vault,key),/DESTINATION_EXISTS/)
    const wrong=join(a,'wrong')
    writeFileSync(wrong,Buffer.alloc(32))
    await assert.rejects(importMove(b,vault,wrong))
    assert.ok(!existsSync(file(b)))
    const broken=join(base,'broken')
    writeFileSync(broken,readFileSync(vault).subarray(0,100))
    await assert.rejects(importMove(b,broken,key))
    assert.equal(existsSync(b),false)
    assert.equal((await importMove(b,vault,key)).status,'installed')
    const dest=openStore(b,'learning')
    try{
      assert.equal(dest.profile.forQuestion('继续学习','电路')[0].statement,user)
      assert.equal(dest.profile.forQuestion('继续学习','数学').length,0)
      dest.deskState.save({revision:0,text:'新电脑上的草稿',images:[]})
      const again=await importMove(b,vault,key)
      assert.equal(again.status,'separate')
      assert.deepEqual(reviewCopy(b,again.path).inventory,again.inventory)
      assert.throws(()=>reviewCopy(a,again.path),/INVALID_REVIEW/)
      assert.throws(()=>reviewCopy(b,join(b,'learning')),/INVALID_REVIEW/)
      assert.ok(Number.isSafeInteger(again.stamp))
      assert.ok(again.path.startsWith(join(b,'review-')))
      assert.equal(dest.deskState.load().draft.text,'新电脑上的草稿')
      assert.equal(db.deskState.load().draft,undefined)
    }finally{dest.close()}
  }finally{db.close()}
})

test('the confirmation is bound to one export and exposes counts without creating a library',async t=>{
  const {a,b,key,vault}=setup(t)
  const store=openStore(a,'learning')
  store.archive({policy:'record',sourceId:'q',conversationId:'example',user:'模拟题目原文',assistant:'回答'})
  store.close()
  await exportMove(a,vault,key)
  const preview=inspectMove(b,vault,key)
  assert.equal(preview.status,'fresh')
  assert.equal(preview.inventory.turns,1)
  assert.ok(preview.bytes>0)
  assert.ok(!JSON.stringify(preview).includes('模拟题目原文'))
  assert.equal(existsSync(b),false)
  const second=vault+'.second',another=key+'.second'
  await exportMove(a,second,another)
  await assert.rejects(importMove(b,second,another,preview.id),/TRANSFER_CHANGED/)
  assert.equal(existsSync(b),false)
  const result=await importMove(b,vault,key,preview.id)
  assert.deepEqual(result.inventory,preview.inventory)
  assert.equal(inspectMove(b,vault,key).status,'separate')
})
test('read-back checks the stored data blocks even when the point list is intact',async t=>{
  const {a,b,vault,key}=setup(t)
  openStore(a,'learning').close()
  const bytes=recoveryKey()
  writeFileSync(key,bytes)
  const point=await backupDue(a,'learning',vault,bytes)
  verifyTransfer(vault,bytes,'learning',point)
  const db=new DatabaseSync(vault)
  try{db.exec('UPDATE chunks SET body=substr(body,1,length(body)-1) WHERE rowid=(SELECT max(rowid) FROM chunks)')}
  finally{db.close()}
  assert.throws(()=>verifyTransfer(vault,bytes,'learning',point),/DAMAGED_VAULT/)
  await assert.rejects(importMove(b,vault,key),/DAMAGED_VAULT/)
  assert.ok(!existsSync(file(b)))
})
test('an inconsistent learning payload cannot publish a replacement move package',async t=>{
  const {a,b,base,vault,key}=setup(t)
  const store=openStore(a,'learning')
  try{
    assert.equal(store.save(operation({topic,expectedVersion:0,basis:'observed',attempt:'合成作答',
      assistance:'none',nextExercise:'下一题'})).status,'saved')
  }finally{store.close()}
  await exportMove(a,vault,key)
  const raw=new DatabaseSync(file(a))
  try{raw.exec("UPDATE revisions SET payload=json_set(payload,'$.topic','损坏的主题')")}finally{raw.close()}
  const second=join(base,'second.vault'),other=join(a,'second.key')
  await assert.rejects(exportMove(a,second,other),/INVALID_REVISION_PAYLOAD/)
  assert.equal(existsSync(second),false)
  assert.equal(existsSync(other),false)
  assert.ok(!readdirSync(base).some(n=>n.startsWith('.toknow-move-')))
  assert.equal((await importMove(b,vault,key)).status,'installed')
  const restored=openStore(b,'learning')
  try{assert.equal(restored.resume({topic}).nextExercise,'下一题')}finally{restored.close()}
})
test('a hinted answer keeps its assessment, both editions and pending citation checks after a move',async t=>{
  const {a,b,vault,key}=setup(t)
  const old=openStore(a,'learning')
  const book={key:'grid-example',title:'参考方向样本',format:'pdf',topics:[topic],source:'合成验收',share:true}
  const body='第一章 电路\n第一节 参考方向\n样本标记甲\n条件 A\n\f第二节 等效电路\n样本标记乙\n'
  const node='参考方向'
  let uid,pins
  try{
    uid=old.library.put({...book,expectedVersion:0,body,edition:'第一版'}).uid
    const citations=[
      {uid,version:1,section:2,role:'exercise',kind:'adapted',quote:'样本标记甲'},
      {uid,version:1,section:3,role:'nextExercise',kind:'reference',quote:'样本标记乙'}]
    assert.equal(old.save(operation({topic,expectedVersion:0,exercise:'原练习',nextExercise:'后续练习',
      attempt:'提示后完成',assistance:'hint',basis:'observed',course:{scope:'模拟',nodes:[{name:node}],sources:[]},
      assessment:{node,result:'correct',support:'提示后完成'},citations})).status,'saved')
    assert.equal(old.library.put({...book,expectedVersion:1,body:body.replace('条件 A','条件 B'),edition:'第二版'}).version,2)
    pins=old.conversation().review({topic,needsCheck:true}).entries
    assert.deepEqual(pins[0].sources.map(s=>s.outcome),['changed','unchanged'])
    await exportMove(a,vault,key)
  }finally{old.close()}
  assert.equal((await importMove(b,vault,key)).inventory.editions,2)
  const dest=openStore(b,'learning')
  try{
    const restored=dest.conversation().review({topic,needsCheck:true}).entries
    assert.deepEqual(restored,pins)
    assert.equal(restored[0].sources[0].original.version,1)
    assert.equal(dest.resume({topic}).assistance,'hint')
    for(const version of [1,2]){
      const r=dest.library.read({uid,version,topic,section:2})
      assert.ok(r.quote.includes(version===1?'条件 A':'条件 B'))
    }
  }finally{dest.close()}
})
test('light move omits only originals; safe selection and interrupted exchange preserve both drafts',async t=>{
  const {a,b,vault,key}=setup(t)
  const app=desk(a,{demo:true})
  let ref
  try{
    const bytes=Buffer.from('# 第一节\n模拟内容')
    for(const name of ['甲.md','乙.md']){
      const r=await app.handle('importBook',{topic,name,bytes})
      assert.equal(r.status,'saved')
      ref={topic,uid:r.uid,version:r.version,section:1}
      assert.deepEqual((await app.handle('original',ref)).bytes,bytes)
    }
    await app.handle('checkpoint',{revision:0,text:'迁入的草稿',reader:ref})
    await exportMove(a,vault,key,{light:true})
    assert.equal(inspectMove(b,vault,key).inventory.originals,0)
    assert.deepEqual((await app.handle('original',ref)).bytes,bytes)
    await exportMove(a,vault+'.full',key+'.full')
    assert.equal(inspectMove(b,vault+'.full',key+'.full').inventory.originals,1)
  }finally{await app.close()}
  const dest=openStore(b,'learning')
  dest.deskState.save({revision:0,text:'原草稿',images:[]})
  dest.close()
  const copy=await importMove(b,vault,key)
  const old='review-'+randomUUID()
  writeFileSync(join(b,'.switch.json'),JSON.stringify({old,selected:basename(copy.path)}))
  renameSync(join(b,'learning'),join(b,old))
  assert.throws(()=>openStore(b,'learning'),/SWITCH_PENDING/)
  assert.equal(recoverSwitch(b).status,'recovered')
  const previous=switchLibrary(b,copy.path)
  const active=openStore(b,'learning')
  try{
    assert.equal(active.deskState.load().draft.text,'迁入的草稿')
    assert.match(active.library.read(ref).quote,/模拟内容/)
    assert.equal(active.library.original(ref).status,'skipped')
  }finally{active.close()}
  switchLibrary(b,previous.path)
  const restored=openStore(b,'learning')
  try{assert.equal(restored.deskState.load().draft.text,'原草稿')}finally{restored.close()}
})
test('login after transfer delivers only outstanding reminders and remains idle once acknowledged',async t=>{
  const {a,b,key,vault}=setup(t)
  const old=openStore(a,'learning')
  const first=Date.parse('2098-03-07T10:00:00+08:00')
  const second=first+3600000
  const task=(title,time)=>({title,category:'task',due:new Date(time).toISOString(),remindAt:new Date(time).toISOString()})
  try{
    old.daily.create(task('已经提醒',first))
    old.daily.create(task('尚未提醒',second))
    assert.equal(await dispatch(old.attention,()=>{},()=>first),'submitted')
    await exportMove(a,vault,key)
  }finally{old.close()}
  assert.equal(inspectMove(b,vault,key).inventory.reminders,1)
  await importMove(b,vault,key)
  const sent=[]
  const deliver=options=>sent.push(options)
  const start=async(dir,name)=>{
    const dest=openStore(dir,name),other=openStore(dir,name)
    try{
      assert.equal(dest.attention.next(),second)
      assert.equal(await dispatch(dest.attention,deliver,()=>second-1),'idle')
      await Promise.all([dest,other].map(client=>dispatch(client.attention,deliver,()=>second)))
      return true
    }finally{other.close();dest.close()}
  }
  assert.equal(await recover(b,'learning',{start}),'running')
  assert.deepEqual(sent,[{center:false}])
  assert.equal(await recover(b,'learning',{start:assert.fail}),'idle')
  // The old machine is independent; the UI must advise disabling it.
  assert.equal(pending(a,'learning'),true)
})
test('damaged local PDF bytes are distinguishable from revoked access and repairable by exact reimport',async t=>{
  const {a}=setup(t)
  const app=desk(a,{demo:true})
  const server=await serve(app)
  const {origin,hash}=new URL(server.url)
  const headers={origin,authorization:'Bearer '+hash.slice(1)}
  const upload=async body=>(await fetch(origin+'/importBook',{method:'POST',body,
    headers:{...headers,'content-type':'application/octet-stream','x-book':encodeURIComponent(JSON.stringify({
      topic,name:'测试教材.pdf',share:false}))}})).json()
  const original=ref=>fetch(origin+'/original',{method:'POST',body:JSON.stringify(ref),
    headers:{...headers,'content-type':'application/json'}})
  try{
    const item=await upload(data)
    assert.equal(item.status,'saved')
    const ref={topic,uid:item.uid,version:item.version,section:2}
    const raw=new DatabaseSync(file(a))
    try{raw.exec('UPDATE originals SET bytes=substr(bytes,1,50)')}finally{raw.close()}
    assert.throws(()=>checkDatabase(file(a)),/INVALID_ORIGINAL_DIGEST/)
    assert.equal((await original({...ref,topic:'其他课程'})).status,404)
    assert.equal((await original(ref)).status,422)
    assert.match((await app.handle('material',ref)).quote,/sample2/)
    assert.equal((await upload(data.replaceAll('sample','edited'))).status,'conflict')
    assert.equal((await original(ref)).status,422)
    const restored=await upload(data)
    assert.equal(restored.status,'duplicate')
    assert.equal(restored.uid,item.uid)
    assert.equal(restored.version,item.version)
    const repaired=await original(ref)
    assert.equal(repaired.status,200)
    assert.deepEqual(Buffer.from(await repaired.arrayBuffer()),Buffer.from(data))
    assert.equal((await app.handle('material',ref)).canQuote,false)
    checkDatabase(file(a))
  }finally{await server.close()}
})
test('PDF original streams only with the local session and permitted edition; pausing blocks the same link',async t=>{
  const {a}=setup(t)
  const app=desk(a,{demo:true})
  const server=await serve(app)
  const {origin,hash}=new URL(server.url)
  const post=(ref,token=hash.slice(1))=>fetch(origin+'/original',{method:'POST',body:JSON.stringify(ref),
    headers:{origin,authorization:'Bearer '+token,'content-type':'application/json'}})
  try{
    const result=await app.handle('importBook',{topic,name:'例题.pdf',bytes:Buffer.from(data)})
    const ref={topic,uid:result.uid,version:result.version,section:1}
    const response=await post(ref)
    assert.equal(response.status,200)
    assert.equal(response.headers.get('cache-control'),'no-store')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),Buffer.from(data))
    assert.equal((await post(ref,'wrong')).status,403)
    assert.equal((await post({...ref,version:2})).status,404)
    assert.equal((await post({...ref,topic:'其他课程'})).status,404)
    const other=openStore(a,'learning')
    try{other.access.pause(true)}finally{other.close()}
    assert.equal((await post(ref)).status,404)
  }finally{await server.close()}
})
test('a new computer keeps reading position, local-only PDF text, reminder and paused state',async t=>{
  const {a,b,key,vault}=setup(t)
  const app=desk(a,{demo:true})
  const original=process.env.PATH
  const day='2099-09-01'
  let reader,reminder
  try{
    // Worker inherits a PATH with no pdftotext or pdftoppm.
    process.env.PATH=join(a,'empty')
    const r=await app.handle('importBook',{topic,name:'模拟资料.pdf',bytes:Buffer.from(data)})
    assert.equal(r.status,'saved')
    reader={topic,uid:r.uid,version:r.version,section:2}
    assert.equal((await app.handle('material',reader)).page,2)
    await app.handle('checkpoint',{revision:0,reader,text:'本机草稿'})
    reminder=await app.handle('add',{title:'核对模拟样例',day,time:'09:00',reminder:'due'})
    assert.equal(reminder.status,'saved')
  }finally{process.env.PATH=original;await app.close()}
  const db=openStore(a,'learning')
  db.visual.concepts.configure(true)
  db.deskState.setMode('smart')
  db.access.pause(true)
  db.close()
  await exportMove(a,vault,key)
  const result=await importMove(b,vault,key)
  assert.deepEqual(result.inventory,{turns:0,progress:0,editions:1,daily:1,attachments:0,reminders:1,originals:1})
  const local=openStore(b,'learning')
  try{
    assert.equal(local.access.paused(),true)
    local.access.pause(false)
    assert.equal(local.visual.concepts.configure().enabled,false)
    assert.equal(local.deskState.mode(),'auto')
    assert.equal(local.attention.next(),Date.parse(reminder.remindAt))
    assert.ok(pending(b,'learning'))
    assert.deepEqual(local.deskState.load().draft.reader,reader)
    assert.equal(local.library.read(reader).quote.trim(),'sample2')
    assert.deepEqual(local.library.original(reader).bytes,Buffer.from(data))
    assert.equal(local.library.forAssistant().original,undefined)
    assert.equal(local.library.forAssistant().read(reader).quote,undefined)
  }finally{local.close()}
})
