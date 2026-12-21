import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {openStore} from '../src/store.mjs'
import {bookFile} from '../src/book-file.mjs'
import {databaseName,migrationSQL} from '../src/db/database.mjs'
import {checkDatabase} from '../src/maintenance/check.mjs'
import {versions} from '../src/maintenance/records.mjs'
import {contentTurn} from '../src/content-model.mjs'
import {first} from './fixture.mjs'

const topic='国家电网二批电工类考试'
const sample={key:'synthetic',title:'电路定位样本',source:'自建检索样本',category:'notes',edition:'A',format:'pdf',
  topics:[topic,'电路'],body:'第一章 电路\n1.1 参考方向\n符号🔍abc\n\f第二节 等效电路\n示例检索点甲\n\f第三节 其他\n资料末尾'}
function fixture(t,legacy=false) {
  const root=mkdtempSync(join(tmpdir(),'toknow-library-'))
  const path=join(root,'example',databaseName)
  if(legacy) {
    mkdirSync(join(root,'example'))
    const db=new DatabaseSync(path)
    for(let i=1;i<=13;i++) db.exec(migrationSQL(i))
    db.exec('PRAGMA user_version=13')
    db.close()
  }
  const s=openStore(root,'example')
  t.after(()=>{s.close();rmSync(root,{recursive:true,force:true,maxRetries:3})})
  return {s,root,path,lib:s.library,assistant:s.library.forAssistant()}
}
test('v13 upgrade, topic-specific FTS, PDF physical pages and pinned passages',t=>{
  const {s,path,lib}=fixture(t,true)
  const result=lib.put(sample)
  const {uid}=result
  assert.equal(result.sections,4)
  assert.equal(lib.put(sample).status,'duplicate')
  assert.equal(lib.find({topic:'无关'}).items.length,0)
  assert.equal(lib.find({topic:'电路'}).items[0].uid,uid)
  const {items,after}=lib.find({topic,uid,limit:2})
  assert.deepEqual(items.map(i=>i.section),[1,2])
  assert.equal(lib.find({topic,uid,after}).items[0].page,2)
  const row=lib.find({topic,uid,page:2,text:'检索点'}).items[0]
  assert.equal(row.heading,'第一章 电路 / 第二节 等效电路')
  assert.equal(row.page,2)
  const ref={topic,uid,section:row.section,version:1,offset:row.offset}
  const hit=lib.read(ref)
  assert.equal(hit.quote,row.quote)
  assert.equal(s.passages.read({uid,version:1,offset:row.offset,quote:row.quote,part:'body'}).current,true)
  assert.equal(s.provenance.inspect({uid}).current,true)
  assert.equal(lib.read({...ref,offset:0}).status,'invalid_offset')
  assert.equal(lib.put({...sample,body:'另一本'}).status,'conflict')
  const next=lib.put({...sample,expectedVersion:1,body:'第二章 新版\n新版定位词',edition:'B'})
  assert.equal(next.version,2)
  assert.equal(lib.find({topic,text:'检索点'}).items.length,0)
  assert.equal(lib.find({topic,text:'新版定位词'}).items[0].version,2)
  assert.deepEqual(lib.read(ref),{...hit,current:false})
  s.documents.rebuild()
  assert.equal(lib.find({topic,text:'检索点'}).items.length,0)
  assert.equal(lib.find({topic,text:'新版定位词'}).items.length,1)
  checkDatabase(path)
  const raw=new DatabaseSync(path,{readOnly:true})
  try {
    const books=[...versions(raw)].map(x=>x.data.book)
    assert.equal(books[0].sections[2].page,2)
    assert.equal(books[1].metadata.edition,'B')
  } finally {raw.close()}
})
test('local-only editions, consent changes, fixed topics, withdrawal and forget',t=>{
  const {s,lib,path,assistant}=fixture(t)
  const {uid}=lib.put(sample)
  const ref={topic,uid,version:1,section:2}
  assert.equal(assistant.find({topic}).items.length,0)
  assert.equal(assistant.read(ref).status,'skipped')
  lib.put({...sample,share:true,expectedVersion:1})
  assert.equal(assistant.read(ref).status,'skipped')
  ref.version=2
  assert.equal(assistant.read(ref).page,1)
  s.save({...first,topic})
  const pinned=lib.forAssistant({topicUid:s.objects.locate('learning',topic).uid})
  assert.equal(pinned.find({topic}).items.length,1)
  assert.equal(pinned.find({topic:'电路'}).status,'skipped')
  s.access.pause(true)
  assert.equal(pinned.read(ref).status,'skipped')
  s.access.pause(false)
  for(const level of ['sensitive','ordinary']) {
    s.access.classify({uid,level,expectedEpoch:s.access.epoch()})
    assert.equal(assistant.find({topic,text:'参考方向'}).items.length,level==='ordinary'?1:0)
  }
  s.access.configure({target:{uid},expectedVersion:0,allow:{store:true,assist:true,send:false}})
  assert.equal(assistant.read(ref).status,'skipped')
  s.retention.change({uid,mode:'trash',expectedEpoch:s.access.epoch()})
  assert.equal(lib.read(ref).status,'skipped')
  assert.equal(s.retention.forget(uid,s.retention.inspect(uid).confirmation).status,'removed_from_live_store')
  assert.equal(lib.find({topic,text:'参考方向'}).items.length,0)
  checkDatabase(path)
})
test('local markdown, exact Unicode slices and safe failure without a text layer',t=>{
  const {lib,root}=fixture(t)
  const f=join(root,'文件.md')
  const body='# 第一部分\n## 电路基础\n'+'🔌'.repeat(2400)+'定位词'
  writeFileSync(f,body)
  const {uid}=lib.put(bookFile(f,{topics:[topic]}))
  assert.equal(lib.find({topic,uid}).items.length,2)
  assert.equal(lib.read({topic,uid,section:2,version:1}).nextSection,3)
  const hit=lib.find({topic,text:'定位词'}).items[0]
  assert.ok(hit.quote.endsWith('定位词'))
  assert.equal(hit.page,null)
  assert.equal(hit.quote,body.slice(hit.offset,hit.offset+hit.quote.length))
  assert.equal(hit.heading,'第一部分 / 电路基础')
  assert.ok(!JSON.stringify(hit).includes(root))
  assert.equal(lib.read({topic,uid,version:1,section:hit.section,offset:hit.offset}).quote,hit.quote)
  writeFileSync(f,'\f\n')
  assert.throws(()=>bookFile(f,{}),/NO_TEXT_LAYER/)
})
test('authoring chooses reviewed models only and refuses a low-only account',()=>{
  const available=new Set(['gpt-6-luna','gpt-6.1-sol','gpt-6.2-sol','gpt-6.3-astra'])
  assert.equal(contentTurn('定位章节',available).model,'gpt-6.1-sol')
  assert.equal(contentTurn('出题',available).model,'gpt-6.2-sol')
  assert.equal(contentTurn('再来一道',available).model,'gpt-6.2-sol')
  assert.equal(contentTurn('讲解综合题',available).model,'gpt-6.3-astra')
  assert.equal(contentTurn('按新版修订这道练习',available).model,'gpt-6.2-sol')
  assert.equal(contentTurn('跨教材交叉核对',available).model,'gpt-6.3-astra')
  assert.throws(()=>contentTurn('出题',new Set(['gpt-6-luna'])))
})
