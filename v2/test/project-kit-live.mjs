import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {prepareProject,combinedQueue} from '../src/desk/project-idle.mjs'

if(process.argv[2]!=='--use-subscription')throw Error('Explicit --use-subscription required')
const f=trial({empty:true})
try{
  const {db}=f
  const project=db.projects.create({kind:'project',name:'设备交接',purpose:'把样机交接给下一班，需要一份可填写的交接单。'}).uid
  for(const [title,done] of [['清点配件',true],['核对抽查比例',false]]){
    const {uid}=db.daily.create({category:'task',title})
    db.projects.link({project,uid,version:1,enabled:true,expectedRevision:0})
    if(done)db.daily.edit({uid,expectedVersion:1,done:true})
  }
  const {uid}=db.library.put({key:'kit',title:'本机样例',source:'合成',topics:['现场'],format:'markdown',share:false,body:'# 抽查比例\n本机标记 E72'})
  db.projects.attach({project,uid,topic:'现场',version:1,expectedRevision:0})
  const queue=combinedQueue(db.projectReady,db.projectKit)
  assert.equal(db.projectKit.enable({project,revision:1,enabled:true}).status,'saved')
  console.log('subscription',await prepareProject(queue))
  const {kit}=await f.call('projectShelf',{project})
  console.log('state',kit.state,'done',kit.done,'next',kit.next,'hits',kit.hits.map(r=>r.text))
  if(kit.draft){
    assert.doesNotMatch(JSON.stringify(kit.draft),/E72/)
    console.log(kit.draft.next,kit.draft.gap,kit.draft.starter.slice(0,500))
  }
}finally{await f.close()}
