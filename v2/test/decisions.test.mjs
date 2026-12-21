import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openStore } from '../src/store.mjs'
import { checkDatabase } from '../src/maintenance/check.mjs'
import { databaseName } from '../src/db/database.mjs'
import { first,corrected } from './fixture.mjs'
import { chooseTopic,matchEnvironment } from '../src/core/continuity.mjs'

function setup(t) {
  const root=mkdtempSync(join(tmpdir(),'toknow-decisions-'))
  const s=openStore(root,'study')
  t.after(()=>{s.close();rmSync(root,{recursive:true,force:true,maxRetries:5})})
  const sourceId='codex:test:one'
  s.archive({policy:'record',sourceId,conversationId:'one',user:'练习',assistant:'完成'})
  const turn=s.objects.locate('turn',sourceId).uid
  s.save({...first,sourceId})
  const topic=s.objects.locate('learning','Rust').uid
  const resource=s.resources.put({key:'demo',source:'fixture',title:'借用规则',body:'借用规则',expectedVersion:0}).uid
  const mode=(uid,mode)=>s.retention.change({uid,mode,expectedEpoch:s.access.epoch()})
  const check=()=>checkDatabase(join(root,'study',databaseName))
  return {s,turn,topic,resource,mode,check,root}
}

test('source grants bind the provider, model and purpose, revoke live and cannot bypass category denial',t=>{
  const {s,turn}=setup(t)
  const agent={provider:'provider',model:'model'}
  const a=s.access
  const label={uid:turn,level:'sensitive',expectedEpoch:a.epoch()}
  assert.equal(a.classify(label).status,'saved')
  assert.equal(a.classify(label).status,'conflict')
  const grant={...agent,uid:turn,purpose:'learning'}
  const read=(identity=agent)=>s.forAssistant('external',{agent:identity}).resume({}).version
  assert.equal(read(),0)
  a.authorize({...grant,expectedEpoch:a.epoch()})
  assert.equal(read(),0)
  a.configure({target:{kind:'turn'},expectedVersion:0,allow:{assist:true,send:true,store:true}})
  assert.equal(read(),1)
  assert.equal(read({...agent,model:'other'}),0)
  assert.equal(read({...agent,provider:'other'}),0)
  assert.equal(s.forAssistant('external').resume({}).version,0)
  a.revoke({...grant,expectedEpoch:a.epoch()})
  assert.equal(read(),0)
})

test('withdrawals propagate across receipts, evidence, topic links, and overlapping causes',t=>{
  const {s,turn,topic,resource,mode,check}=setup(t)
  const claim=s.memory.record({scope:'Rust',facet:'测试',requestId:'c',expectedVersion:0,basis:'observation',
    state:'accepted',statement:'练过',evidence:[{uid:topic,version:1,part:'progress',stance:'supports',quote:'独立完成'}]})
  s.relations.set({subject:topic,predicate:'uses',target:resource,proof:claim.uid,proofVersion:1,basis:'explicit',expectedVersion:0})
  assert.equal(mode(turn,'inactive').status,'saved')
  assert.equal(s.retention.inspect(turn).count,4)
  assert.deepEqual(s.retention.affected(turn).map(o=>o.kind).sort(),['claim','learning','link','turn'])
  assert.equal(s.resume({topic:'Rust'}).version,0)
  assert.equal(s.transcripts.read(turn),undefined)
  assert.equal(s.recent({kind:'turn'}).items.length,0)
  assert.equal(s.search({kind:'learning',text:'借用'}).items.length,0)
  assert.equal(s.resolveAlias('Rust').length,0)
  assert.equal(s.memory.active({scope:'Rust',facet:'测试'}).items.length,0)
  assert.equal(s.timeline.browse({kind:'resource',topic:'Rust'}).items.length,0)
  mode(topic,'trash')
  mode(turn,'restore')
  assert.equal(s.resume({}).version,0)
  mode(topic,'restore')
  assert.equal(s.resume({}).version,1)
  mode(turn,'trash')
  const preview=s.retention.inspect(turn)
  assert.equal(preview.deadline-preview.since,30*86400000)
  assert.equal(s.retention.forget(turn,'wrong').status,'review_required')
  assert.equal(s.retention.forget(turn,preview.confirmation).count,4)
  assert.equal(s.resume({}).version,0)
  assert.equal(s.resources.read(resource).title,'借用规则')
  assert.equal(s.memory.inspect(claim.uid),undefined)
  check()
})

test('time annotations keep estimates and known revisions separate',t=>{
  const {s,turn}=setup(t)
  const q={uid:turn,version:1,expectedRevision:0,basis:'estimated',description:'上周',
    happened:'2025-01-01T00:00:00Z',ends:'2025-01-08T00:00:00Z'}
  assert.equal(s.time.annotate(q).revision,1)
  assert.equal(s.time.rebuild(),1)
  assert.equal(s.time.annotate(q).status,'conflict')
  const range={kind:'turn',from:'2025-01-06T00:00:00Z',until:'2025-01-07T00:00:00Z'}
  assert.equal(s.time.recall(range).items[0].description,'上周')
  assert.equal(s.timeline.browse(range).items.length,0)
  s.time.annotate({...q,expectedRevision:1,basis:'explicit',ends:undefined})
  assert.equal(s.time.recall(range).items.length,0)
  assert.equal(s.time.history(turn,1).length,2)
})

test('plan automation guards cumulative impact, pending decisions and late acceptance',t=>{
  const {s,topic,resource}=setup(t)
  const plan={route:['A',corrected.nextExercise,'C'],resources:[resource],intervalDays:8}
  const q={topic,expectedVersion:0,sourceVersion:1,plan}
  assert.equal(s.plans.propose(q).status,'saved')
  s.save(corrected)
  const p=s.plans.read(topic)
  assert.equal(p.plan.intervalDays,4)
  assert.equal(p.plan.route[0],corrected.nextExercise)
  s.save({...corrected,requestId:'again',expectedVersion:2})
  const proposed=s.plans.read(topic)
  assert.equal(proposed.plan.intervalDays,4)
  assert.equal(proposed.pending.plan.intervalDays,2)
  assert.equal(s.plans.decide(topic,proposed.revision,true).status,'saved')
  const big=s.plans.propose({...q,sourceVersion:3,expectedVersion:4,plan:{...plan,route:['new']}})
  assert.equal(big.status,'review_required')
  s.save({...corrected,requestId:'later',expectedVersion:3})
  assert.equal(s.plans.decide(topic,big.revision,true).status,'stale_evidence')
  assert.equal(s.plans.decide(topic,big.revision,false).status,'declined')
})

test('context hints stay bounded and clarify only consequential ambiguity',()=>{
  const rules=[{app:'editor',field:'file',contains:'.rs',topic:'Rust'}]
  const event={app:'editor',file:'demo.rs'}
  assert.deepEqual(matchEnvironment(event,rules),[])
  assert.deepEqual(matchEnvironment({...event,authorized:true},rules),['Rust'])
  assert.deepEqual(matchEnvironment({...event,authorized:true,app:'other'},rules),[])
  const q={environment:['Rust','English'],interrupted:'notes',recent:'math'}
  assert.equal(chooseTopic(q).topic,'notes')
  assert.equal(chooseTopic({...q,consequential:true}).via,'clarify')
  assert.equal(chooseTopic({...q,active:'课本',explicit:'Rust'}).topic,'Rust')
  assert.throws(()=>chooseTopic({windowTitle:'not authorized'}))
})

test('narrow private excerpts and personalization respect sensitive evidence permissions independently',t=>{
  const {s,turn}=setup(t)
  const access=s.access
  const tag=(uid,level)=>access.classify({uid,level,expectedEpoch:access.epoch()})
  const ref={uid:turn,part:'user',version:1,offset:0,quote:'练习'}
  const scope={scope:'日常',facet:'节奏'}
  const claim=s.memory.record({...scope,requestId:'claim',expectedVersion:0,statement:'练习',
    state:'accepted',basis:'self_report',evidence:[{...ref,stance:'supports'}]})
  const agent={provider:'test',model:'local-test'}
  const receiver=s.context.forRecipient(agent)
  assert.equal(receiver.quote(ref),undefined)
  tag(turn,'private')
  tag(claim.uid,'private')
  assert.equal(receiver.quote(ref).quote,'练习')
  assert.equal(receiver.preferences(scope)[0].verify,false)
  assert.equal(receiver.preferences({...scope,important:true})[0].verify,true)
  tag(turn,'sensitive')
  assert.equal(receiver.quote(ref),undefined)
  assert.equal(receiver.preferences(scope).length,0)
  const grant={uid:turn,...agent,purpose:'personalization'}
  access.authorize({...grant,expectedEpoch:access.epoch()})
  assert.equal(receiver.preferences(scope).length,1)
  assert.equal(receiver.quote(ref),undefined)
  access.revoke({...grant,expectedEpoch:access.epoch()})
  assert.equal(receiver.preferences(scope).length,0)
})

test('pattern exploration returns counterexamples, deduplicates origins and honors corrections',t=>{
  const {s,topic}=setup(t)
  const add=(id,sourceId,assistance)=>s.save({...first,expectedVersion:id,sourceId,assistance,
    basis:'observed',requestId:'exercise-'+id})
  add(1,'example','hint')
  add(2,'example','hint')
  assert.equal(s.context.explore(topic),undefined)
  add(3,'another','solution')
  add(4,'third','none')
  const guess=s.context.explore(topic)
  assert.equal(guess.supports.length,2)
  assert.equal(guess.opposes.length,1)
  assert.equal(guess.verify,true)
  s.save({...corrected,expectedVersion:5})
  assert.equal(s.context.explore(topic),undefined)
})
