import test from 'node:test'
import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,rmSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fingerprint} from '../src/images.mjs'
import {checkDatabase} from '../src/maintenance/check.mjs'
import {DatabaseSync} from 'node:sqlite'
import {databaseName} from '../src/db/database.mjs'
import {desk} from '../src/desk/service.mjs'
import {openStore} from '../src/store.mjs'
import {saveSnapshot,restoreSnapshot} from '../src/maintenance/snapshots.mjs'
import {backupDue,recoveryKey,recoverPoint} from '../src/maintenance/vault.mjs'

const day='2032-01-05',topic='模拟电路',text='我还没想好符号'
const url='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
function fresh(t){
  const root=mkdtempSync(join(tmpdir(),'tk-resume-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5}))
  return root
}
async function setup(root){
  const db=openStore(root,'learning')
  db.archive({policy:'record',sourceId:'earlier',conversationId:'demo',user:'旧问题',assistant:'模拟回答'})
  db.close()
  const app=desk(root,{transport:async()=>{throw Error('offline')}})
  const {uid,version}=await app.handle('importBook',{topic,name:'模拟电路.md',bytes:Buffer.from('# 方向\n第一段\n\n# 节点\n模拟节选乙')})
  const reader={uid,version,topic,section:2}
  assert.equal((await app.handle('checkpoint',{revision:0,text,reader,images:[{url}]})).status,'saved')
  assert.equal((await app.handle('add',{day,title:'模拟取件',reminder:null})).status,'saved')
  return app
}
async function check(app,expectedRevision=1,expectedText=text){
  const {draft,revision}=await app.handle('restore',{})
  assert.equal(revision,expectedRevision)
  assert.equal(draft.text,expectedText)
  assert.equal(draft.images[0].url,url)
  assert.equal(draft.reader.section,2)
  assert.match((await app.handle('material',draft.reader)).quote,/模拟节选乙/)
  assert.equal((await app.handle('materials',{topic,text:'节点'})).items[0].section,2)
  assert.equal((await app.handle('search',{text:'旧问题'})).items.length,1)
  const home=await app.handle('home',{day})
  assert.deepEqual(home.tasks.map(t=>t.title),['模拟取件'])
  return home
}
for(const field of ['reader','citation']){
  test('unreadable '+field+' cannot block restoring text and images',async t=>{
    const root=fresh(t),app=await setup(root)
    try{
      const raw=new DatabaseSync(join(root,'learning',databaseName))
      try{
        const damaged=JSON.parse(raw.prepare('SELECT payload FROM desk_state').get().payload)
        damaged[field]={...damaged.reader,section:-1}
        raw.prepare('UPDATE desk_state SET payload=?').run(JSON.stringify(damaged))
        const result=await app.handle('restore',{})
        assert.equal(result.unavailable,true)
        assert.equal(result.draft.text,text)
        assert.equal(result.draft.images[0].url,url)
        assert.equal(result.draft[field],undefined)
        if(field==='citation')assert.equal(result.draft.reader.section,2)
        assert.equal(raw.prepare('SELECT payload FROM desk_state').get().payload,JSON.stringify(damaged))
      }finally{raw.close()}
    }finally{await app.close()}
  })
}
test('invalid desk checkpoints fail closed without reporting any unsent text',async t=>{
  const root=fresh(t)
  const store=openStore(root,'learning')
  const file=join(root,'learning',databaseName)
  const raw=new DatabaseSync(file)
  try{
    const update=raw.prepare('UPDATE desk_state SET payload=?')
    for(const damaged of ['', 'LOCAL_PRIVATE_MARKER bad JSON',JSON.stringify({text:'x'.repeat(16001),images:[]}),
      JSON.stringify({text:'LOCAL_PRIVATE_MARKER',images:[null]})]){
      update.run(damaged)
      for(const read of [()=>checkDatabase(file),()=>store.deskState.load(),()=>store.deskState.position()]){
        assert.throws(read,e=>e.message==='INVALID_DESK_STATE')
      }
      await assert.rejects(saveSnapshot(root,'learning',root),e=>e.message==='INVALID_DESK_STATE')
      assert.equal(raw.prepare('SELECT payload FROM desk_state').get().payload,damaged)
    }
  }finally{raw.close();store.close()}
})
test('repeated attachment references count toward the size limit even when stored once',t=>{
  const root=fresh(t),store=openStore(root,'learning')
  const file=join(root,'learning',databaseName)
  const raw=new DatabaseSync(file)
  try{
    const bytes=Buffer.alloc(8*1024*1024+1)
    Buffer.from(url.split(',')[1],'base64').copy(bytes)
    const digest=fingerprint(bytes)
    raw.prepare('INSERT INTO desk_images VALUES(?,?)').run(digest,bytes)
    const set=raw.prepare('UPDATE desk_state SET payload=?')
    set.run(JSON.stringify({text,images:Array(3).fill(digest)}))
    checkDatabase(file)
    const before=store.deskState.load()
    assert.equal(before.draft.images.length,3)
    const images=Array(4).fill({digest})
    assert.throws(()=>store.deskState.save({revision:before.revision,text:'下一稿',images}),/INVALID_DRAFT_SIZE/)
    assert.equal(store.deskState.load().draft.text,text)
    assert.equal(store.deskState.load().revision,before.revision)
    set.run(JSON.stringify({text,images:Array(4).fill(digest)}))
    assert.throws(()=>checkDatabase(file),/INVALID_DRAFT_SIZE/)
    assert.throws(()=>store.deskState.load(),/INVALID_DRAFT_SIZE/)
  }finally{raw.close();store.close()}
})
test('failed image replacement rolls back both added and discarded attachments; reattaching repairs a corrupt copy',t=>{
  const root=fresh(t),store=openStore(root,'learning')
  const raw=new DatabaseSync(join(root,'learning',databaseName))
  try{
    const original=store.deskState.save({revision:0,text,images:[{url},{url}]})
    const before=store.deskState.load()
    assert.equal(before.draft.images.length,2)
    assert.equal(raw.prepare('SELECT count(*) AS n FROM desk_images').get().n,1)
    const other='data:image/png;base64,'+Buffer.concat([Buffer.from(url.split(',')[1],'base64'),Buffer.from([1])]).toString('base64')
    raw.exec("CREATE TRIGGER fail_save BEFORE UPDATE ON desk_state BEGIN SELECT RAISE(ABORT,'TEST_SAVE_FAILED'); END;")
    assert.throws(()=>store.deskState.save({revision:1,text:'第二稿',images:[{url:other}]}),/TEST_SAVE_FAILED/)
    raw.exec('DROP TRIGGER fail_save')
    assert.deepEqual(store.deskState.load(),before)
    assert.equal(raw.prepare('SELECT count(*) AS n FROM desk_images').get().n,1)
    raw.exec("UPDATE desk_images SET bytes=x'00'")
    assert.throws(()=>store.deskState.load(),/INVALID_DRAFT_IMAGE/)
    assert.equal(store.deskState.save({revision:0,text:'旧窗口',images:[{url}]}).status,'conflict')
    assert.throws(()=>store.deskState.load(),/INVALID_DRAFT_IMAGE/)
    const saved=store.deskState.save({revision:original.revision,text,images:[{url},{digest:original.images[0]}]})
    assert.equal(saved.status,'saved')
    assert.deepEqual(store.deskState.load().draft,before.draft)
  }finally{raw.close();store.close()}
})
test('offline work survives abrupt process loss in a pending turn, no automatic replay', {timeout:20000},async t=>{
  const root=fresh(t),app=await setup(root)
  try{
    assert.match((await app.handle('ask',{text})).error,/教材/)
    await check(app)
  }finally{await app.close()}
  const child=fork(new URL('./desk-crash-child.mjs',import.meta.url),[root],{execArgv:[],windowsHide:true})
  const requestId=crypto.randomUUID()
  const exit=once(child,'exit')
  try{
    const waiting=once(child,'message',{signal:AbortSignal.timeout(10000)})
    child.send({requestId,text:'中断前最后一行'})
    assert.equal((await waiting)[0],'waiting')
  }finally{child.kill('SIGKILL');await exit}
  let called=false
  const reopened=desk(root,{transport:async()=>{called=true;throw Error()}})
  try{
    assert.equal((await reopened.handle('reconnect',{requestId})).status,'inactive')
    const home=await check(reopened,2,'中断前最后一行')
    const {uid,version}=home.tasks[0]
    assert.equal((await reopened.handle('edit',{uid,version,done:true})).status,'saved')
    assert.equal(called,false)
  }finally{await reopened.close()}
})
test('both backup formats reopen in an isolated, read-only desk with working history and attachments',async t=>{
  const root=fresh(t),app=await setup(root)
  const vault=join(root,'vault.sqlite'),key=recoveryKey()
  try{
    const {path}=await saveSnapshot(root,'learning',join(root,'copies'))
    const point=await backupDue(root,'learning',vault,key)
    await app.handle('checkpoint',{revision:1,text:'后来的草稿'})
    await restoreSnapshot(path,root,'plain')
    await recoverPoint(vault,key,'learning',point.id,root,'encrypted')
    for(const name of ['plain','encrypted']){
      const folder=join(root,name),file=join(folder,databaseName)
      const before=readFileSync(file)
      const copy=desk(folder,{review:true})
      try{
        assert.equal((await check(copy)).review,true)
        for(const action of ['ask','allowExcerpts','checkpoint','add','edit','importBook','visualMode'])
          assert.equal((await copy.handle(action,{})).status,'readonly')
      }finally{await copy.close()}
      assert.deepEqual(readFileSync(file),before)
    }
    assert.equal((await app.handle('restore',{})).draft.text,'后来的草稿')
  }finally{await app.close()}
})
test('backup detects lost and corrupted draft images before publishing a snapshot',async t=>{
  const root=fresh(t),app=await setup(root)
  await app.close()
  const db=new DatabaseSync(join(root,'learning',databaseName))
  try{
    db.exec("UPDATE desk_images SET bytes=x'00'")
    await assert.rejects(saveSnapshot(root,'learning',join(root,'copies')),/INVALID_DRAFT_IMAGE/)
    db.exec('DELETE FROM desk_images')
    await assert.rejects(saveSnapshot(root,'learning',join(root,'copies')),/MISSING_DRAFT_IMAGE/)
  }finally{db.close()}
})
