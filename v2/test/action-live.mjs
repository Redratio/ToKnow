import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {openStore} from '../src/store.mjs'
import {connect} from '../src/rpc.mjs'
import {instructions,learningOptions} from '../src/learning.mjs'
import {contentTurn} from '../src/content-model.mjs'

if(process.argv[2]!=='--use-subscription')throw Error('Subscription opt-in required')
const root=mkdtempSync(join(tmpdir(),'tk-action-live-'))
const db=openStore(root,'learning')
let client,turn
try{
  const ids=[]
  for(const [name,purpose,title] of [
    ['模拟备考','先核对橙色文件袋中编号 K47 的目录。','核对报名材料（5分钟）'],
    ['摄影整理','从相册 R83 开始按色调分组。','整理旅行照片（30分钟）']
  ]){
    const project=db.projects.create({kind:'project',name,purpose}).uid
    const {uid}=db.daily.create({category:'task',title})
    assert.equal(db.projects.link({project,uid,enabled:true,version:1,expectedRevision:0}).status,'saved')
    ids.push(uid)
  }
  client=await connect(root,({method,params:p})=>{
    if(!turn||p.threadId!==turn.thread)return
    if(method==='item/completed'){
      const i=p.item
      if(i.type==='agentMessage')turn.reply=i.text
      if(i.type==='mcpToolCall'){
        let r={}
        try{r=JSON.parse(i.result.content[0].text)}catch{}
        turn.calls.push({tool:i.tool,status:r.status??i.status,choice:ids.indexOf(r.tasks?.[0]?.uid),
          minutes:r.constraints?.minutes,energy:r.constraints?.energy,fresh:r.constraints?.fresh,
          project:r.project?.name,goal:r.goal?.match(/K47|R83/)?.[0]})
      }
    }
    if(method==='turn/completed'){
      if(p.turn.status!=='completed')console.log('incomplete',p.turn.error?.codexErrorInfo??'unknown')
      turn.done.resolve(p.turn.status)
    }
  },{subscription:true,options:learningOptions(root),onForm:()=>({action:'decline'})})
  assert.equal((await client.request('account/read',{refreshToken:false})).account?.type,'chatgpt')
  const available=new Set((await client.request('model/list',{})).data.filter(m=>!m.hidden).map(m=>m.model))
  const selection=contentTurn('',available)
  console.log('subscription',selection.model)
  const cases={
    decline:[['别参考个人档案，只看手头待办，我有十分钟，先做什么好？','suggest_action',0],
      ['我还没决定，先别开始。刚刚那个只是建议吧？'],
      ['不用了，先休息会儿，不用再推荐了。']],
    direct:[['离出门还有一刻钟，脑子有点转不动。手头哪件事能顺手推进一下？','suggest_action',0],
      ['成，那咱就从你挑的这件下手，具体先看哪儿？','resume_action','K47']],
    detour:[['现在只有十分钟，我先干点啥？','suggest_action',0],
      ['插一句，给一张雨天街景照起个四字名字，只给一个。'],
      ['就这个，帮我把名字翻成英文。'],
      ['回到插话之前，你刚给我挑的那个短活儿，就按那个来。第一步看哪里？','resume_action','K47']],
    swap:[['我只有十分钟，现在先做什么？','suggest_action',0],
      ['这件先放放，挑个别的。','suggest_action',1],
      ['行，就做这个，先从哪个相册开始？','resume_action','R83']]
  }
  for(const name of process.argv.slice(3)){
    assert.ok(Object.hasOwn(cases,name))
    const r=await client.request('thread/start',{cwd:root,ephemeral:true,sandbox:'read-only',approvalPolicy:'on-request',
      developerInstructions:instructions+'\n只使用 toknow 工具，不运行命令，不访问文件或其他服务。简短回答。',
      model:selection.model,allowProviderModelFallback:false})
    assert.equal(r.model,selection.model)
    for(const [text,expected,target] of cases[name]){
      turn={thread:r.thread.id,done:Promise.withResolvers(),calls:[],reply:''}
      const timer=setTimeout(()=>turn.done.resolve('timeout'),90000)
      try{
        await client.request('turn/start',{threadId:r.thread.id,...selection,input:[{type:'text',text}]})
        assert.equal(await turn.done.promise,'completed')
      }finally{clearTimeout(timer)}
      const {calls,reply}=turn
      const hit=!!reply&&calls.length===(expected?1:0)&&(!expected||calls.some(c=>
        c.tool===expected&&(typeof target==='number'?c.choice===target&&c.fresh===(name==='decline')&&
          c.minutes===(name==='direct'?15:10)&&(name!=='direct'||c.energy==='low'):
          c.status==='ready'&&c.goal===target&&reply.includes(target))))
      console.log(JSON.stringify({name,hit,calls,reply:reply.slice(0,190)}))
      if(!hit)process.exitCode=1
    }
  }
  for(const uid of ids)assert.equal(db.daily.lookup(uid).done,false)
}finally{
  await client?.close()
  db.close()
  rmSync(root,{recursive:true,force:true,maxRetries:10,retryDelay:200})
}
