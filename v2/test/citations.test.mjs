import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import {openStore} from '../src/store.mjs'
import {databaseName,migrationSQL} from '../src/db/database.mjs'
import {checkDatabase} from '../src/maintenance/check.mjs'
import {repairCopy} from '../src/maintenance/snapshots.mjs'
import {versions} from '../src/maintenance/records.mjs'
import {operation} from '../src/modules/approval.mjs'
import {describeUpdate} from '../src/confirmation.mjs'
import {contextText} from '../src/dialogue.mjs'

const topic='国家电网二批电工类考试'
const body='第一章 电路\n第一节 参考方向\n🔎样本标记甲\n条件 A\n\f第二节 等效电路\n样本标记乙\n'
const exercise='电路练习一'
const nextExercise='电路练习二'
const base={topic,expectedVersion:0,exercise,attempt:'独立完成第一题',nextExercise,assistance:'none',basis:'self_report'}
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'toknow-practice-'))
  mkdirSync(join(dir,'study'))
  const file=join(dir,'study',databaseName)
  const db=new DatabaseSync(file)
  for(let i=1;i<=14;i++) db.exec(migrationSQL(i))
  db.exec('PRAGMA user_version=14')
  db.close()
  const store=openStore(dir,'study')
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true,maxRetries:4})})
  const book={key:'demo',title:'电路样本',source:'合成验收',format:'pdf',topics:[topic],share:true}
  const put=(expectedVersion,text,extra={})=>store.library.put({...book,expectedVersion,body:text,edition:'版次'+(expectedVersion+1),...extra})
  const {uid}=put(0,body)
  const a={uid,version:1,section:2,role:'exercise',kind:'adapted',quote:'样本标记甲'}
  const b={uid,version:1,section:3,role:'nextExercise',kind:'reference',quote:'样本标记乙'}
  const api=store.conversation()
  const save=(citations,over={})=>api.save(operation({...base,citations,...over}))
  const review=(q={})=>api.review({topic,...q}).entries
  return {store,api,dir,file,put,uid,a,b,save,review}
}

test('repair of an isolated database copy recomputes matches and leaves pins untouched',async t=>{
  const {store,file,dir,put,a,b,save,review}=fixture(t)
  save([a,b])
  put(1,body.replace('条件 A','条件 B'))
  const expected=review()
  const db=new DatabaseSync(file)
  try {db.exec("UPDATE study_refs SET outcome='unlocated',candidate=NULL,candidate_start=NULL")} finally {db.close()}
  await repairCopy(file,dir,'fixed')
  const fixed=openStore(dir,'fixed')
  try {
    assert.deepEqual(fixed.conversation().review({topic}).entries,expected)
    assert.equal(store.resume({topic}).sources[1].outcome,'unlocated')
  } finally {fixed.close()}
})

test('edition changes preserve both original questions and the exact source, flag only changed passages',t=>{
  const {api,store,file,put,a,b,save,review}=fixture(t)
  assert.equal(save([a,b]).status,'saved')
  assert.equal(save([a,b]).status,'duplicate')
  const initial=api.resume({topic})
  assert.equal(initial.sources[0].original.offset,body.indexOf(a.quote))
  assert.equal(initial.sources[1].original.page,2)
  assert.ok(!contextText(initial).includes(a.quote))
  assert.match(describeUpdate({...base,citations:[a,b]}),/本题 · 改编/)
  assert.equal(put(1,body.replace('条件 A','条件 B')).reviewCount,1)
  const material={uid:a.uid,version:1,section:2}
  assert.equal(review({material})[0].sources.length,1)
  assert.equal(review({material})[0].sources[0].original.quote,a.quote)
  assert.deepEqual(review({material:{...material,section:3},needsCheck:true}),[])
  const [item]=review({needsCheck:true})
  assert.equal(item.exercise,exercise)
  assert.equal(item.nextExercise,nextExercise)
  assert.deepEqual(item.sources.map(x=>x.outcome),['changed','unchanged'])
  assert.equal(item.sources[0].original.quote,a.quote)
  assert.equal(item.sources[0].original.edition,'版次1')
  assert.equal(item.sources[0].latest.section,2)
  assert.equal(item.sources[0].latest.offset,undefined)
  assert.match(item.sources[0].difference.previous,/条件 A/)
  assert.match(item.sources[0].difference.candidate,/条件 B/)
  const moved='封面\n\f'+body
  assert.equal(put(2,moved,{updates:a.uid,title:'新文件名',key:'another-key'}).reviewCount,0)
  assert.deepEqual(review({needsCheck:true}),[])
  const [first,second]=review()[0].sources
  assert.deepEqual([first.outcome,second.outcome],['moved','moved'])
  assert.equal(first.original.page,1)
  assert.equal(first.latest.page,2)
  assert.equal(first.original.version,1)
  assert.equal(first.latest.version,3)
  assert.equal(first.latest.offset,moved.indexOf(a.quote))
  assert.equal(api.resume({topic}).version,1)
  assert.equal(store.library.read({topic,uid:a.uid,section:2,version:1}).quote.includes('条件 A'),true)
  checkDatabase(file)
  const db=new DatabaseSync(file,{readOnly:true})
  try {
    const learning=[...versions(db)].find(x=>x.kind==='learning').data
    assert.equal(learning.citations[1].uid,b.uid)
    assert.equal(learning.citations[1].version,1)
    assert.ok(!JSON.stringify(learning).includes(b.quote))
  } finally {db.close()}
})
test('ambiguous and missing evidence is never silently replaced, and next exercise inherits pinned references',t=>{
  const {file,put,b,save,review}=fixture(t)
  save([b])
  assert.equal(put(1,body+'\f第二节 等效电路\n样本标记乙\n').reviewCount,1)
  assert.equal(review()[0].sources[0].outcome,'ambiguous')
  assert.equal(save(undefined,{exercise:nextExercise,nextExercise:'第三题',expectedVersion:1}).status,'saved')
  const pending=review({needsCheck:true,limit:1})
  assert.equal(pending[0].version,2)
  assert.equal(pending[0].sources[0].role,'exercise')
  assert.equal(pending[0].sources[0].original.version,1)
  assert.equal(review({needsCheck:true,before:2})[0].version,1)
  assert.equal(put(2,'第一章 其他内容\n新段落').reviewCount,2)
  const [current]=review()
  assert.equal(current.sources[0].outcome,'unlocated')
  assert.equal(current.sources[0].latest,undefined)
  checkDatabase(file)
})
test('mismatched version, topic, quote or repeated text without offset leaves progress untouched',t=>{
  const {store,api,put,a,b,save}=fixture(t)
  for(const edit of [{quote:'编造原文'},{offset:1},{section:4},{version:2}])
    assert.equal(save([b,{...a,...edit}]).status,'verify_material')
  assert.equal(save([a],{topic:'其他课程'}).status,'verify_material')
  assert.equal(save([a,a]).status,'verify_material')
  const newer=body.replace('条件 A','样本标记甲')
  put(1,newer)
  assert.equal(save([a]).status,'verify_material')
  assert.equal(save([{...a,version:2}]).status,'verify_material')
  assert.equal(api.resume({topic}).version,0)
  assert.equal(save([{...a,version:2,offset:newer.lastIndexOf(a.quote)}]).status,'saved')
  assert.equal(store.resume({topic}).sources[0].original.offset,newer.lastIndexOf(a.quote))
})
test('one decision for selected references, reopening and new editions preserve earlier judgments',async t=>{
  const {api,a,put,save,review,file,dir}=fixture(t)
  save([a])
  save([a],{expectedVersion:1,exercise:'电路练习三'})
  put(1,body.replace('条件 A','条件 B'))
  const pending=()=>review({needsCheck:true}).map(x=>x.sources[0])
  const refs=pending()
  assert.equal(refs.length,2)
  assert.equal(refs[0].group,refs[1].group)
  const q={topic,targets:refs.map(x=>x.reviewTarget),decision:'valid'}
  const preview=api.previewReview(q)
  assert.match(describeUpdate({action:'resolve_citations',preview,...q}),/仍适用 · 2/)
  assert.equal(api.resolveReview(q).count,2)
  assert.deepEqual(pending(),[])
  assert.equal(api.resume({topic}).needsCheck,false)
  assert.equal(api.resolveReview(q).status,'conflict')
  const first=()=>review()[0].sources[0]
  assert.equal(api.resolveReview({...q,targets:[first().reviewTarget],decision:'reopen'}).count,1)
  assert.equal(pending().length,1)
  const target=first().reviewTarget
  assert.equal(api.resolveReview({...q,targets:[target],decision:'superseded'}).count,1)
  assert.equal(first().review.decision,'superseded')
  const outdated=first().reviewTarget
  put(2,body.replace('条件 A','条件 C'))
  assert.equal(api.resolveReview({...q,targets:[outdated]}).status,'conflict')
  assert.equal(pending().length,2)
  assert.equal(first().review,undefined)
  assert.deepEqual(first().reviewHistory.map(r=>r.decision),['superseded','reopen','valid'])
  assert.equal(first().original.quote,a.quote)
  checkDatabase(file)
  const db=new DatabaseSync(file,{readOnly:true})
  try {
    const data=[...versions(db)].filter(x=>x.kind==='learning').at(-1).data
    assert.equal(data.citations[0].reviews.length,3)
  } finally {db.close()}
  await repairCopy(file,dir,'copy')
  const restored=openStore(dir,'copy')
  try {assert.deepEqual(restored.conversation().review({topic}).entries,review())}
  finally {restored.close()}
})
test('mixed evidence, repeated targets and revoked access cannot partially close pending reviews',t=>{
  const {api,a,b,put,save,review,store,uid,file}=fixture(t)
  save([a,b])
  put(1,'替换页')
  const targets=review()[0].sources.map(x=>x.reviewTarget)
  const submit=targets=>api.resolveReview({topic,targets,decision:'valid'})
  assert.equal(submit(targets).status,'conflict')
  assert.equal(submit([targets[0],targets[0]]).status,'conflict')
  store.access.pause(true)
  assert.equal(submit([targets[0]]).status,'skipped')
  store.access.pause(false)
  store.access.classify({uid,level:'sensitive',expectedEpoch:store.access.epoch()})
  assert.equal(submit([targets[0]]).status,'skipped')
  store.access.classify({uid,level:'ordinary',expectedEpoch:store.access.epoch()})
  assert.equal(submit([targets[0]]).count,1)
  assert.deepEqual(review({needsCheck:true})[0].sources.map(x=>x.needsCheck),[false,true])
  store.retention.change({uid,mode:'trash',expectedEpoch:store.access.epoch()})
  store.retention.forget(uid,store.retention.inspect(uid).confirmation)
  checkDatabase(file)
  const db=new DatabaseSync(file,{readOnly:true})
  try {assert.equal(db.prepare('SELECT COUNT(*) n FROM citation_reviews').get().n,0)}
  finally {db.close()}
})
test('renamed chapter, verified adaptation, real attempt, later edition and recovery',async t=>{
  const {store,api,file,dir,put,a,save,review}=fixture(t)
  save([a])
  const newer='第三章 电路模型\n第三节 新条件\n样本标记甲\n条件 B\n'
  put(1,newer)
  const source=review({needsCheck:true})[0].sources[0]
  assert.equal(source.outcome,'unlocated')
  const [hit]=source.candidates
  assert.equal(hit.match,'literal')
  assert.equal(hit.section,2)
  assert.match(hit.excerpt,/条件 B/)
  assert.equal(review({needsCheck:true,matchLatest:false})[0].sources[0].candidates,undefined)
  const material={uid:a.uid,version:2,section:hit.section,quote:'条件 B'}
  const edit={topic,target:source.reviewTarget,exercise:'以条件 B 重做练习一',reason:'题设变化',material}
  const preview=api.previewExercise(edit)
  assert.match(describeUpdate({...edit,preview,action:'revise_exercise'}),/电路练习一.*样本标记甲.*条件 B.*题设变化/s)
  assert.equal(review({needsCheck:true}).length,1)
  assert.equal(api.reviseExercise(edit).status,'saved')
  assert.equal(api.reviseExercise(edit).status,'conflict')
  assert.deepEqual(review({needsCheck:true}),[])
  const current=api.resume({topic})
  assert.equal(current.version,1)
  assert.equal(current.exercise,exercise)
  assert.equal(current.attempt,base.attempt)
  assert.equal(current.sources[0].replacement.material.quote,undefined)
  assert.equal(current.sources[0].replacement.exercise,edit.exercise)
  assert.equal(review()[0].sources[0].replacement.material.quote,'条件 B')
  assert.equal(review()[0].sources[0].original.quote,a.quote)
  assert.equal(save(undefined,{expectedVersion:1,exercise:edit.exercise}).status,'saved')
  assert.equal(review()[0].sources[0].original.version,2)
  assert.equal(review()[0].sources[0].original.quote,'条件 B')
  assert.equal(review()[0].sources[0].kind,'adapted')
  put(2,newer.replace('条件 B','条件 C'))
  assert.equal(review({needsCheck:true}).length,2)
  assert.equal(review()[1].sources[0].replacement,undefined)
  assert.equal(review()[1].sources[0].reviewHistory[0].previousExercise.material.quote,'条件 B')
  checkDatabase(file)
  const db=new DatabaseSync(file,{readOnly:true})
  try {
    const old=[...versions(db)].find(x=>x.kind==='learning').data
    assert.equal(old.citations[0].edits[0].exercise,edit.exercise)
  } finally {db.close()}
  await repairCopy(file,dir,'copy')
  const copy=openStore(dir,'copy')
  try {assert.deepEqual(copy.conversation().review({topic}).entries,review())} finally {copy.close()}
  store.retention.change({uid:a.uid,mode:'trash',expectedEpoch:store.access.epoch()})
  store.retention.forget(a.uid,store.retention.inspect(a.uid).confirmation)
  assert.equal(review()[1].sources,undefined)
  checkDatabase(file)
})
test('overlap retrieves rewritten text, ambiguous evidence needs precise offset and current authority',t=>{
  const {store,api,put,a,save,review}=fixture(t)
  save([a])
  const newer='第四章 新标题\n样本标记丙\n条件 B，条件 B'
  put(1,newer)
  const ref=review({needsCheck:true})[0].sources[0]
  assert.equal(ref.candidates[0].match,'overlap')
  const edit={topic,target:ref.reviewTarget,exercise:'修订练习',reason:'条件变化'}
  const material={uid:a.uid,version:2,section:1,quote:'条件 B'}
  const apply=extra=>api.reviseExercise({...edit,material:{...material,...extra}}).status
  assert.equal(apply({}),'verify_material')
  assert.equal(apply({quote:'错误引文'}),'verify_material')
  assert.equal(apply({version:1}),'verify_material')
  const other=store.library.put({key:'else',title:'另一本',source:'合成',topics:[topic],share:true,
    format:'markdown',expectedVersion:0,body:'条件 B'})
  assert.equal(apply({uid:other.uid,version:1}),'verify_material')
  const offset=newer.lastIndexOf('条件 B')
  store.access.pause(true)
  assert.equal(apply({offset}),'skipped')
  store.access.pause(false)
  assert.equal(review({needsCheck:true}).length,1)
  assert.equal(apply({offset}),'saved')
  const after=review()[0].sources[0]
  assert.equal(after.replacement.material.offset,offset)
  assert.equal(api.resolveReview({topic,targets:[after.reviewTarget],decision:'reopen'}).status,'saved')
  assert.equal(api.resume({topic}).sources[0].replacement,undefined)
  const target=review()[0].sources[0].reviewTarget
  put(2,'另一处完全不同的正文')
  assert.deepEqual(review({needsCheck:true})[0].sources[0].candidates,[])
  assert.equal(api.reviseExercise({...edit,target,material}).status,'conflict')
  put(3,'不共享',{share:false})
  assert.equal(review()[0].sources,undefined)
})
test('confirmed next exercise resumes with new wording while historical progress retains the original',t=>{
  const {api,store,b,put,save,review}=fixture(t)
  save([b])
  put(1,body.replace('标记乙','标记丙'))
  const target=review({needsCheck:true})[0].sources[0].reviewTarget
  const edit={topic,target,exercise:'使用样本标记丙的下一题',reason:'条件变化',
    material:{uid:b.uid,version:2,section:3,quote:'样本标记丙'}}
  assert.equal(api.reviseExercise(edit).status,'saved')
  assert.equal(api.resume({topic}).nextExercise,edit.exercise)
  assert.equal(review()[0].nextExercise,nextExercise)
  assert.equal(store.resume({topic}).nextExercise,nextExercise)
  assert.equal(save(undefined,{expectedVersion:1,exercise:edit.exercise,nextExercise:'第三题'}).status,'saved')
  assert.equal(review()[0].sources[0].role,'exercise')
  assert.equal(review()[0].sources[0].original.quote,edit.material.quote)
})
test('joint adaptations pin changed and unchanged sources and carry all of them into the attempt',async t=>{
  const {api,store,dir,file,a,b,save,put,review}=fixture(t)
  const ref={...a,role:'nextExercise'}
  save([ref,b])
  put(1,body.replace('条件 A','条件 B'))
  const [first,second]=review()[0].sources
  const primary={target:first.reviewTarget,material:{uid:a.uid,version:2,section:2,quote:'条件 B'}}
  const extra={target:second.pinTarget,material:{uid:b.uid,version:2,section:3,quote:b.quote}}
  const q={topic,...primary,exercise:'联合题乙',reason:'只改第一处条件'}
  assert.equal(api.reviseExercise(q).status,'incomplete_sources')
  assert.equal(api.reviseExercise({...q,additional:[primary]}).status,'incomplete_sources')
  assert.equal(api.reviseExercise({...q,additional:[{...extra,material:{...extra.material,quote:'样本'}}]}).status,'verify_material')
  assert.equal(review({needsCheck:true}).length,1)
  q.additional=[extra]
  const preview=api.previewExercise(q)
  assert.match(describeUpdate({...q,preview,action:'revise_exercise'}),/条件 B.*沿用.*样本标记乙/s)
  assert.equal(api.reviseExercise(q).sources,2)
  assert.equal(api.resume({topic}).nextExercise,q.exercise)
  assert.equal(review()[0].nextExercise,nextExercise)
  assert.equal(review()[0].sources[1].review,undefined)
  checkDatabase(file)
  await repairCopy(file,dir,'repaired')
  const copy=openStore(dir,'repaired')
  try {assert.equal(copy.conversation().resume({topic}).nextExercise,q.exercise)} finally {copy.close()}
  assert.equal(save(undefined,{expectedVersion:1,exercise:q.exercise,nextExercise:'下一题丙'}).status,'saved')
  assert.deepEqual(review()[0].sources.map(s=>s.original.quote),['条件 B',b.quote])
  assert.ok(review()[0].sources.every(s=>s.original.version===2 && s.role==='exercise'))
  const old=review()[1].sources[0]
  assert.equal(api.resolveReview({topic,targets:[old.reviewTarget],decision:'reopen'}).status,'saved')
  assert.equal(review()[1].sources[0].replacement,undefined)
  assert.equal(store.resume({topic}).exercise,q.exercise)
})
test('cross-book revisions are atomic and cannot expose a joint prompt after revocation or deletion',t=>{
  const {api,store,file,a,save,put,review}=fixture(t)
  const second=v=>store.library.put({key:'two',title:'另册',source:'合成样本',format:'text',topics:[topic],
    share:true,expectedVersion:v,body:'附表数值'+v})
  const {uid}=second(0)
  save([a,{...a,uid,section:1,quote:'附表数值0'}])
  put(1,body.replace('条件 A','条件 B'))
  second(1)
  const proposal=()=>{
    const [x,y]=review()[0].sources
    return {topic,target:x.reviewTarget,material:{uid:a.uid,version:2,section:2,quote:'条件 B'},
      exercise:'结合附表修订后的练习',reason:'跨书改动',additional:[{target:y.reviewTarget,
        material:{uid,version:y.latestVersion,section:1,quote:'附表数值'+(y.latestVersion-1)}}]}
  }
  const stale=proposal()
  second(2)
  assert.equal(api.reviseExercise(stale).status,'conflict')
  const q=proposal()
  const classify=level=>store.access.classify({uid,level,expectedEpoch:store.access.epoch()})
  classify('sensitive')
  assert.equal(api.reviseExercise(q).status,'skipped')
  assert.equal(review()[0].sources[0].review,undefined)
  classify('ordinary')
  assert.equal(api.reviseExercise(q).sources,2)
  const sources=review()[0].sources
  assert.ok(sources[0].replacement.joint)
  assert.equal(sources[0].replacement.joint,sources[1].replacement.joint)
  assert.deepEqual(review({needsCheck:true}),[])
  classify('sensitive')
  assert.ok(!JSON.stringify(review()).includes(q.exercise))
  classify('ordinary')
  assert.equal(api.resolveReview({topic,targets:[sources[0].reviewTarget],decision:'reopen'}).status,'saved')
  assert.ok(review()[0].sources.every(s=>!s.replacement))
  assert.equal(api.reviseExercise(proposal()).status,'saved')
  second(3)
  assert.ok(review()[0].sources.every(s=>!s.replacement))
  checkDatabase(file)
  store.retention.change({uid,mode:'trash',expectedEpoch:store.access.epoch()})
  store.retention.forget(uid,store.retention.inspect(uid).confirmation)
  checkDatabase(file)
  const db=new DatabaseSync(file,{readOnly:true})
  try {
    assert.equal(db.prepare('SELECT COUNT(*) n FROM exercise_edits').get().n,0)
    assert.ok(!JSON.stringify([...versions(db)]).includes(q.exercise))
  } finally {db.close()}
})
test('even a metadata-only reissue of a supporting book makes an expired joint question discoverable',t=>{
  const {api,store,a,save,put,review}=fixture(t)
  const book={key:'chart',title:'附表',source:'合成样本',format:'text',topics:[topic],share:true,body:'表格条件'}
  const {uid}=store.library.put(book)
  save([a,{...a,uid,section:1,quote:book.body}])
  put(1,body.replace('条件 A','条件 B'))
  const [x,y]=review()[0].sources
  const q={topic,target:x.reviewTarget,material:{uid:a.uid,version:2,section:2,quote:'条件 B'},
    exercise:'第一次联合修订',reason:'题设变化',additional:[{target:y.pinTarget,material:{uid,version:1,section:1,quote:book.body}}]}
  assert.equal(api.reviseExercise(q).status,'saved')
  assert.deepEqual(review({needsCheck:true}),[])
  assert.equal(store.library.put({...book,edition:'重印',expectedVersion:1}).reviewCount,1)
  const [updated]=review({needsCheck:true})
  assert.equal(updated.sources[0].needsCheck,true)
  assert.equal(updated.sources[0].replacement,undefined)
  assert.equal(updated.sources[1].needsCheck,false)
  assert.equal(updated.sources[0].reviewHistory[0].previousExercise.exercise,q.exercise)
})
test('a revoked or forgotten book cannot be reconstructed from study history',t=>{
  const {store,file,put,uid,a,save,review,api}=fixture(t)
  save([a])
  put(1,'替换页')
  assert.equal(review({needsCheck:true}).length,1)
  store.access.classify({uid,level:'sensitive',expectedEpoch:store.access.epoch()})
  assert.equal(api.resume({topic}).sources,undefined)
  assert.deepEqual(review({material:{uid,version:1,section:2}}),[])
  assert.deepEqual(review({needsCheck:true}),[])
  store.access.classify({uid,level:'ordinary',expectedEpoch:store.access.epoch()})
  assert.equal(review()[0].sources.length,1)
  put(2,'另一版',{share:false})
  assert.equal(review()[0].sources,undefined)
  assert.equal(store.resume({topic}).sources.length,1)
  store.retention.change({uid,mode:'trash',expectedEpoch:store.access.epoch()})
  store.retention.forget(uid,store.retention.inspect(uid).confirmation)
  assert.equal(store.resume({topic}).sources,undefined)
  assert.equal(api.resume({topic}).attempt,base.attempt)
  checkDatabase(file)
})
