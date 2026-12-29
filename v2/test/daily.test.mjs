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
import {agendaShortcuts} from '../src/agenda.mjs'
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
test('day lookup includes reminders and deadlines once each, across pages and keyword searches',t=>{
  const {daily}=fixture(t)
  const today='2031-04-12',tomorrow='2031-04-13'
  const early=daily.create({...task,due:tomorrow,remindAt:today+'T08:00:00+08:00'})
  const both=daily.create({...task,title:'收资料',due:today,remindAt:today+'T12:00:00+08:00'})
  const q={category:'task',day:today,text:'资料',limit:1}
  const first=daily.find(q)
  assert.equal(first.items[0].uid,both.uid)
  const second=daily.find({...q,before:first.before})
  assert.equal(second.items[0].uid,early.uid)
  assert.equal(second.before,null)
  assert.deepEqual(daily.agenda(tomorrow).items.map(x=>x.uid),[early.uid])
  assert.equal(daily.agenda(today).items.length,2)
})
test('local agenda distinguishes two dates, linked reminders and a reminder without a deadline',async t=>{
  const {daily,owner}=fixture(t)
  const today='2031-04-12',tomorrow='2031-04-13'
  t.mock.method(Date,'now',()=>new Date(2031,3,12,6).getTime())
  const at=today+'T09:00:00+08:00'
  const first=daily.create({...task,remindAt:at,due:tomorrow})
  const second=daily.create({...task,title:'领取文件',due:null,remindAt:today+'T10:00:00+08:00'})
  daily.create({...task,title:'带书',due:today})
  const approvals=[]
  const ui=agendaShortcuts(owner,q=>{approvals.push(q);return true},()=>true,async()=>({background:'unavailable'}))
  const page=await ui.handle('今天有什么安排？')
  assert.match(page,/1\. 寄资料 · 09:00 提醒，2031-04-13 截止/)
  assert.match(page,/2\. 领取文件 · 10:00 提醒/)
  assert.match(page,/3\. 带书 · 当日截止，未定时刻/)
  assert.match(await ui.handle('第1项改到后天'),/不同/)
  assert.equal(approvals.length,0)
  assert.match(await ui.handle('第2项改到明天'),/后台未启动/)
  assert.equal(daily.lookup(second.uid).due,null)
  assert.equal(daily.lookup(second.uid).remindAt,tomorrow+'T10:00:00+08:00')
  assert.match(await ui.handle('撤销刚才的日程修改'),/已撤销/)
  assert.equal(daily.lookup(second.uid).remindAt,today+'T10:00:00+08:00')
  await ui.handle('今天的待办')
  await ui.handle('完成第1项')
  await ui.handle('撤销刚才的日程修改')
  assert.equal(daily.lookup(first.uid).done,false)
  assert.equal(daily.lookup(first.uid).remindAt,null)
})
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
  const open=direct('add_daily',{category:'task',title:'核对未定清单'})
  const query={skip:[uid],minutes:10}
  const {ticket,issued,constraints,tasks}=JSON.parse((await client.callTool({name:'suggest_action',arguments:query})).content[0].text)
  assert.equal(tasks[0].uid,open.uid)
  assert.equal(direct('resume_action',{ticket,issued,constraints}).status,'ready')
  assert.equal(direct('suggest_action',query).tasks[0].uid,open.uid)
  assert.equal(direct('edit_daily',{uid:open.uid,expectedVersion:1,done:true}).status,'saved')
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
