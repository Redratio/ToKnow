import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync,readdirSync,readFileSync,writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { gunzipSync } from 'node:zlib'
import { openStore } from '../src/store.mjs'
import { fingerprint } from '../src/images.mjs'
import { exportRecords,verifyRecords } from '../src/maintenance/export.mjs'
import { pattern } from './pattern.mjs'
import { first,corrected } from './fixture.mjs'

function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'toknow-export-test-'))
  const parent=join(root,'资料 导出')
  const s=openStore(root,'study')
  t.after(()=>{s.close();rmSync(root,{recursive:true,force:true,maxRetries:5})})
  s.save(first)
  return {s,root,parent,save:options=>exportRecords(root,'study',parent,options)}
}
const rows=(path,name)=>readFileSync(join(path,name+'.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)

test('logical exports include project identity without unsent local draft contents',async t=>{
  const {s,save}=setup(t)
  const project=s.projects.create({kind:'project',name:'隔离导出'}).uid
  const {draft}=s.projectMemory.history({project})
  const value='LOCAL_UNSENT_MARKER_703'
  assert.equal(s.projectMemory.saveDraft({project,...draft,value,start:1,end:3}).status,'saved')
  for(const gzip of [false,true]){
    const {path}=await save({gzip})
    let found=false
    for(const name of readdirSync(path).filter(n=>n.includes('.jsonl'))){
      const file=readFileSync(join(path,name))
      const text=(name.endsWith('.gz')?gunzipSync(file):file).toString('utf8')
      assert.ok(!text.includes(value),name)
      if(name.startsWith('annotations'))found=text.includes(project)
    }
    assert.ok(found)
  }
  assert.equal(s.projectMemory.history({project}).draft.value,value)
})
test('portable history has stable references, evidence, receipts, restrictions and single-copy media',async t=>{
  const {s,save}=setup(t)
  const bytes=pattern(),digest=fingerprint(bytes)
  const id='update:'+'a'.repeat(64)
  s.save({...corrected,requestId:id,sourceId:id})
  const user='我看过解析\n📘'
  for(const sourceId of ['original','another']) {
    s.archive({sourceId,policy:'record',conversationId:'c',user,assistant:'ok',messages:[
      {id:'u',role:'user',text:user,phase:null,parts:[{type:'text',text:user},{type:'image',digest}]},
      {id:'a',role:'assistant',text:'ok',phase:null}
    ]},new Map([[digest,{type:'image/png',bytes}]]),[id])
  }
  s.exclude('off')
  s.archive({policy:'skip',user:'not for export'})
  const uid=s.objects.locate('turn','original').uid
  const topic=s.objects.locate('learning','Rust').uid
  s.access.configure({target:{uid:topic},allow:{store:true,assist:false,send:false},expectedVersion:0})
  const proof=[{uid,version:1,quote:'看过解析',part:'user',stance:'supports'}]
  const claim=s.memory.record({requestId:'one',expectedVersion:0,scope:'study',facet:'attempt',
    statement:'提示',basis:'self_report',state:'accepted',evidence:proof})
  const resource=s.resources.put({key:'../CON',source:'file:../outside',title:'../title',body:'一\n二',expectedVersion:0})
  s.relations.set({subject:topic,predicate:'uses',target:resource.uid,basis:'explicit',expectedVersion:0,
    proof:topic,proofVersion:2})
  const {path,stats}=await save()
  assert.equal(stats.objects,6)
  assert.deepEqual(await verifyRecords(path),stats)
  assert.deepEqual(readdirSync(join(path,'images')),[digest])
  assert.deepEqual(readFileSync(join(path,'images',digest)),bytes)
  assert.ok(!readFileSync(join(path,'manifest.json'),'utf8').includes(user))
  const history=rows(path,'versions')
  assert.equal(history.length,stats.changes)
  assert.ok(!JSON.stringify(history).includes('not for export'))
  const progress=history.filter(x=>x.uid===topic)
  assert.deepEqual(progress.map(x=>x.data.progress.basis),['inference','correction'])
  assert.equal(progress[1].data.receipt,uid)
  const original=history.find(x=>x.uid===uid).data
  assert.equal(original.user,user)
  assert.equal(original.messages[0].parts[1].digest,digest)
  const evidence=history.find(x=>x.uid===claim.uid).data.evidence[0]
  assert.equal(evidence.uid,uid)
  assert.equal(original.user.slice(evidence.start,evidence.end),proof[0].quote)
  assert.equal(history.find(x=>x.kind==='link').data.target,resource.uid)
  assert.equal(rows(path,'objects').find(x=>x.uid===resource.uid).origin,'../CON')
  assert.ok(rows(path,'aliases').some(a=>a.uid===topic))
  const rules=rows(path,'permissions')
  assert.ok(rules.some(r=>r.type==='rule' && r.scope===topic && !r.allow.assist))
  assert.ok(rules.some(r=>r.type==='excluded' && r.conversationId==='off'))
  const changed=Buffer.from(bytes)
  changed[0]^=1
  writeFileSync(join(path,'images',digest),changed)
  await assert.rejects(verifyRecords(path),/EXPORT_HASH_MISMATCH/)
})

test('live writes do not split the export across versions and retries use fresh paths',async t=>{
  const {s,save}=setup(t)
  const pending=save()
  s.save(corrected)
  const one=await pending
  const two=await save()
  assert.notEqual(one.path,two.path)
  assert.equal(rows(one.path,'objects')[0].version,1)
  assert.equal(rows(one.path,'versions').length,1)
  assert.equal(rows(two.path,'versions').length,2)
  assert.deepEqual(await verifyRecords(one.path),one.stats)
  writeFileSync(join(two.path,'permissions.jsonl'),'')
  await assert.rejects(verifyRecords(two.path),/EXPORT_SIZE_MISMATCH/)
})

test('cancelled export never publishes a partial directory or blocks the writer',async t=>{
  const {save,parent,s}=setup(t)
  const controller=new AbortController()
  const pending=save({signal:controller.signal})
  controller.abort()
  await assert.rejects(pending,{name:'AbortError'})
  assert.deepEqual(readdirSync(parent),[])
  assert.equal(s.save(corrected).status,'saved')
})

test('manual export and file-only verification keep output free of user text',t=>{
  const {root,parent}=setup(t)
  const cli=(...args)=>spawnSync(process.execPath,['src/maintenance/cli.mjs',...args],{encoding:'utf8',windowsHide:true})
  const result=cli('export','--root',root,'--workspace','study','--path',parent)
  assert.equal(result.status,0,result.stderr)
  const {path}=JSON.parse(result.stdout)
  const verify=cli('verify-export','--path',path)
  assert.equal(verify.status,0,verify.stderr)
  assert.ok(!verify.stdout.includes(first.topic))
  assert.equal(JSON.parse(verify.stdout).changes,1)
})

test('compressed export is byte-equivalent after streaming multilingual text across chunk boundaries',async t=>{
  const {s,save}=setup(t)
  s.resources.put({title:'笔记',key:'book',source:'local',expectedVersion:0,body:'😀中文\n'.repeat(18000)})
  const plain=await save()
  const compressed=await save({gzip:true})
  assert.deepEqual(await verifyRecords(compressed.path),plain.stats)
  for(const name of ['objects','versions','permissions','aliases']) {
    const data=readFileSync(join(compressed.path,name+'.jsonl.gz'))
    assert.deepEqual(gunzipSync(data),readFileSync(join(plain.path,name+'.jsonl')))
  }
})
