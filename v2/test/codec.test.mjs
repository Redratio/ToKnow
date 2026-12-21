import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync,readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openStore } from '../src/store.mjs'
import { encodeMessages,decodeMessages } from '../src/modules/message-codec.mjs'
import { compactCopy } from '../src/maintenance/snapshots.mjs'
import { exportRecords } from '../src/maintenance/export.mjs'
import { checkDatabase } from '../src/maintenance/check.mjs'
import { pattern } from './pattern.mjs'
import { fingerprint } from '../src/images.mjs'
import { databaseName } from '../src/db/database.mjs'
import { legacy } from './legacy.mjs'

const bytes=pattern(),digest=fingerprint(bytes)
const images=new Map([[digest,{type:'image/png',bytes}]])
const text='\n📘e\u0301内容\r\n'.repeat(70)
const reply='重复\n'.repeat(80)
const messages=[
  {id:'a',role:'user',text,phase:null,parts:[
    {type:'image',digest},{type:'text',text:text.slice(0,4)},{type:'image',digest},
    {type:'text',text:text.slice(4)},{type:'text',text:''}]},
  {id:'b',role:'assistant',text:reply,phase:'commentary'},
  {id:'c',role:'user',text:'',phase:null,parts:[{type:'image',digest}]},
  {id:'d',role:'assistant',text:reply,phase:'final_answer'}
]
const turn={policy:'record',sourceId:'one',conversationId:'c',user:text+'\n',assistant:reply+'\n'+reply,messages}

function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'toknow-codec-'))
  const handles=[]
  t.after(()=>{
    for(const h of handles.reverse()) h.close()
    rmSync(root,{recursive:true,force:true,maxRetries:5})
  })
  const open=name=>{
    const s=openStore(root,name)
    handles.push(s)
    return s
  }
  return {root,open,file:join(root,'study',databaseName)}
}

test('mixed messages preserve UTF-16 offsets, repeated images, roles, empty parts and line endings',async t=>{
  const {root,open,file}=setup(t)
  const s=open('study')
  assert.equal(s.archive(turn,images).status,'saved')
  assert.equal(s.archive(turn,images).status,'duplicate')
  assert.equal(s.archive({...turn,messages:messages.map(m=>({...m,id:'changed'}))},images).status,'key_conflict')
  const uid=s.objects.locate('turn','one').uid
  assert.deepEqual(s.transcripts.read(uid).messages,messages)
  assert.deepEqual(s.transcripts.image(uid,digest).bytes,bytes)
  assert.equal(checkDatabase(file).images,1)
  const {path}=await exportRecords(root,'study',root)
  assert.deepEqual(JSON.parse(readFileSync(join(path,'versions.jsonl'))).data.messages,messages)
  const db=new DatabaseSync(file)
  try {
    const row=db.prepare('SELECT messages,message_digest FROM transcripts').get()
    assert.match(row.message_digest,/^[a-f0-9]{64}$/)
    assert.ok(!row.messages.includes('重复'))
    db.exec("UPDATE transcripts SET user_text=replace(user_text,'内容','错字')")
  } finally {db.close()}
  assert.throws(()=>s.transcripts.read(uid),/INVALID_MESSAGE_LAYOUT/)
  assert.throws(()=>checkDatabase(file),/INVALID_MESSAGE_LAYOUT/)
})

test('unmatched summaries and short text stay verbatim, inconsistent lengths are refused',()=>{
  const plain=encodeMessages('摘要',turn.assistant,messages)
  assert.equal(plain.digest,null)
  assert.deepEqual(JSON.parse(plain.json),messages)
  assert.equal(encodeMessages('','',[]).digest,null)
  const packed=encodeMessages(turn.user,turn.assistant,messages)
  const row={user_text:turn.user,assistant_text:turn.assistant,messages:packed.json,message_digest:packed.digest}
  assert.throws(()=>decodeMessages({...row,message_digest:null}),/INVALID_MESSAGE_LAYOUT/)
  const list=JSON.parse(packed.json)
  list[0].parts[1].text=-1
  assert.throws(()=>decodeMessages({...row,messages:JSON.stringify(list)}),/INVALID_MESSAGE_LAYOUT/)
})

test('v3 upgrade does not rewrite history, explicit compaction is separate, idempotent and export-equivalent',async t=>{
  const {root,open,file}=setup(t)
  const db=legacy(root,3)
  const data=[{id:'a',role:'user',text,phase:null},{id:'b',role:'assistant',text:reply,phase:null}]
  try {
    db.prepare('INSERT INTO transcripts(source_id,conversation_id,user_text,assistant_text,messages) VALUES(?,?,?,?,?)')
      .run('old','thread',text,reply,JSON.stringify(data))
  } finally {db.close()}
  const s=open('study')
  const uid=s.objects.locate('turn','old').uid
  const input={...turn,sourceId:'old',conversationId:'thread',user:text,assistant:reply,messages:data}
  assert.equal(s.archive(input).status,'duplicate')
  const result=await compactCopy(file,root,'review')
  assert.equal(result.repacked,1)
  const other=open('review')
  assert.equal(other.archive(input).status,'duplicate')
  assert.deepEqual(other.transcripts.read(uid),s.transcripts.read(uid))
  const original=await exportRecords(root,'study',root)
  const copy=await exportRecords(root,'review',root)
  for(const name of ['objects','versions','aliases','permissions','images'])
    assert.deepEqual(readFileSync(join(original.path,name+'.jsonl')),readFileSync(join(copy.path,name+'.jsonl')))
  assert.equal((await compactCopy(join(result.path,databaseName),root,'again')).repacked,0)
  const raw=new DatabaseSync(file,{readOnly:true})
  try {assert.equal(raw.prepare('SELECT message_digest FROM transcripts').get().message_digest,null)} finally {raw.close()}
})
