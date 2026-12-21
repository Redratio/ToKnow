import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,mkdirSync,readFileSync,existsSync} from 'node:fs'
import {tmpdir,homedir} from 'node:os'
import {join,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {DatabaseSync} from 'node:sqlite'
import {openStore} from '../src/store.mjs'
import {databaseName,migrationSQL} from '../src/db/database.mjs'
import {checkDatabase} from '../src/maintenance/check.mjs'
import {versions} from '../src/maintenance/records.mjs'

const task={category:'task',title:'寄资料',due:'2027-01-03T00:01:00+08:00'}
function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'toknow-daily-'))
  const owner=openStore(root,'learning')
  t.after(()=>{owner.close();rmSync(root,{recursive:true,force:true,maxRetries:5})})
  return {owner,file:join(root,'learning',databaseName),daily:owner.daily,root}
}
test('daily revisions keep local dates, undo completion and survive index rebuild and export',t=>{
  const {daily,file,owner}=fixture(t)
  const {uid}=daily.create(task)
  assert.equal(daily.create(task).status,'duplicate')
  assert.equal(daily.find({category:'task',day:'2027-01-03'}).items[0].uid,uid)
  assert.equal(daily.edit({uid,expectedVersion:1,due:'2027-01-04'}).status,'saved')
  assert.equal(daily.edit({uid,expectedVersion:1,done:true}).status,'conflict')
  assert.equal(daily.find({category:'task',day:'2027-01-03'}).items.length,0)
  assert.equal(daily.find({category:'task',day:'2027-01-04'}).items.length,1)
  daily.edit({uid,expectedVersion:2,done:true})
  assert.equal(daily.find({category:'task',state:'done'}).items.length,1)
  daily.edit({uid,expectedVersion:3,done:false,due:null,title:'取书'})
  owner.documents.rebuild()
  assert.equal(daily.find({category:'task',text:'寄资料'}).items.length,0)
  assert.equal(daily.find({category:'task',text:'取书'}).items[0].due,null)
  checkDatabase(file)
  const db=new DatabaseSync(file,{readOnly:true})
  try {assert.deepEqual([...versions(db)].map(e=>e.data.done),[0,0,1,0])} finally {db.close()}
})
test('daily search paginates within the requested category and original calendar day',t=>{
  const {daily}=fixture(t)
  daily.create({category:'note',title:'修改资料',detail:'第二页'})
  daily.create(task)
  daily.create({...task,title:'更新资料',due:'2027-01-03'})
  daily.create({...task,title:'准备资料',due:'2027-01-04'})
  const q={category:'task',day:'2027-01-03',text:'资料',limit:1}
  const a=daily.find(q)
  assert.equal(a.items[0].title,'更新资料')
  assert.ok(a.before)
  const b=daily.find({...q,before:a.before})
  assert.equal(b.items[0].title,'寄资料')
  assert.equal(b.before,null)
  assert.equal(daily.find({category:'note',text:'第二页'}).items[0].title,'修改资料')
})
test('notes cannot be completed, and stop, sensitivity, withdrawal and forgetting apply',t=>{
  const {owner,daily,file}=fixture(t)
  const note={category:'note',title:'项目想法',detail:'晚些再讨论'}
  assert.throws(()=>daily.create({...note,detail:'这段不记录'}))
  assert.throws(()=>daily.create({...note,detail:'我的病历'}))
  const {uid}=daily.create(note)
  assert.equal(daily.edit({uid,expectedVersion:1,done:true}).status,'invalid_request')
  owner.access.pause(true)
  assert.equal(daily.find({category:'note'}).status,'skipped')
  assert.equal(daily.create(task).status,'skipped')
  owner.access.pause(false)
  owner.access.classify({uid,level:'sensitive',expectedEpoch:owner.access.epoch()})
  assert.equal(daily.lookup(uid),undefined)
  assert.equal(daily.edit({uid,expectedVersion:1,title:'更新'}).status,'skipped')
  assert.deepEqual(daily.find({category:'note'}).items,[])
  owner.retention.change({uid,mode:'trash',expectedEpoch:owner.access.epoch()})
  assert.equal(owner.retention.forget(uid,owner.retention.inspect(uid).confirmation).status,'removed_from_live_store')
  checkDatabase(file)
})
test('Study config, direct JSON fallback and ToKnow share a temporary home and honor revocation',async t=>{
  const {root}=fixture(t)
  const env={...process.env,USERPROFILE:root,HOME:root}
  const run=(script,...args)=>spawnSync(process.execPath,[...script],{env,encoding:'utf8',input:JSON.stringify(args[0])})
  const home=run(['-p','require("node:os").homedir()']).stdout.trim()
  assert.equal(home,root)
  assert.notEqual(home,homedir())
  const direct=(name,args)=>JSON.parse(run([resolve('src/direct.mjs'),name],args).stdout)
  const project=resolve('..')
  const toml=readFileSync(join(project,'.codex','config.toml'),'utf8')
  const args=JSON.parse(toml.match(/^args = (.+)$/m)[1])
  const client=new Client({name:'project-probe',version:'1'})
  t.after(()=>client.close())
  await client.connect(new StdioClientTransport({command:process.execPath,args,cwd:project,env}))
  assert.ok((await client.listTools()).tools.some(t=>t.name==='toknow_status'))
  assert.equal(JSON.parse((await client.callTool({name:'toknow_status',arguments:{}})).content[0].text).bridge,'toknow')
  assert.equal(existsSync(join(root,'.toknow')),false)
  const {uid}=direct('add_daily',task)
  const reply=await client.callTool({name:'find_daily',arguments:{category:'task'}})
  assert.equal(JSON.parse(reply.content[0].text).items[0].uid,uid)
  await client.close()
  const other=openStore(join(root,'.toknow','v2'),'learning')
  try {
    assert.equal(other.daily.lookup(uid).title,task.title)
    other.access.configure({target:{uid},expectedVersion:0,allow:{store:true,assist:true,send:false}})
    assert.deepEqual(direct('find_daily',{category:'task'}).items,[])
    assert.equal(direct('edit_daily',{uid,expectedVersion:1,done:true}).status,'skipped')
    assert.equal(direct('forget',{}).status,'invalid_request')
  } finally {other.close()}
})
test('v11 opens with the daily schema and existing records untouched',t=>{
  const {root}=fixture(t)
  mkdirSync(join(root,'legacy'))
  const file=join(root,'legacy',databaseName)
  const db=new DatabaseSync(file)
  try {
    for(let n=1;n<=11;n++) db.exec(migrationSQL(n))
    db.exec('PRAGMA user_version=11; INSERT INTO recording_pause VALUES(1)')
  } finally {db.close()}
  const owner=openStore(root,'legacy')
  try {
    assert.equal(owner.daily.create(task).status,'skipped')
    owner.access.pause(false)
    assert.equal(owner.daily.create(task).status,'saved')
  } finally {owner.close()}
})
