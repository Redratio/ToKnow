import {mkdtempSync} from 'node:fs'
import {rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStore} from '../src/store.mjs'
import {desk} from '../src/desk/service.mjs'
import {serve} from '../src/desk/http.mjs'

export function trial({empty=false}={}){
  const root=mkdtempSync(join(tmpdir(),'toknow-project-flow-'))
  const db=openStore(root,'learning'),calls=[]
  const p=db.projects
  const workspace=!empty&&p.create({kind:'workspace',name:'模拟备考'}).uid
  const a=!empty&&p.create({kind:'project',parent:workspace,name:'电路',purpose:'模拟试学'}).uid
  const b=!empty&&p.create({kind:'project',name:'电路',purpose:'模拟实验报告'}).uid
  const c=!empty&&p.create({kind:'project',name:'选材'}).uid
  const control={}
  async function transport(_dir,emit,options){
    const call={options:[...options.options]}
    calls.push(call)
    const threadId='thread'+calls.length
    let turnId,sequence=0
    const send=(method,data)=>emit({method,params:{threadId,turnId,...data}})
    return {async close(){call.closed=true},async request(method,args){
      if(method==='account/read')return {account:{type:'chatgpt'}}
      if(method==='mcpServerStatus/list')return {data:[...(control.servers?.(call.options)??[]),{name:'toknow',tools:{
        find_material:{},list_project_materials:{},read_figure:{},read_material:{},...control.extraTools
      }}]}
      if(method==='model/list')return {data:[{model:'gpt-6.1-sol'},{model:'gpt-6.2-sol'}]}
      if(method==='thread/start'){call.thread=args;return {thread:{id:threadId},model:control.model??args.model}}
      if(method==='thread/inject_items'){call.context=args.items[0].content[0].text;return {}}
      if(method!=='turn/start')throw Error('UNEXPECTED_REQUEST')
      turnId='turn'+(++sequence)
      call.turn=args
      send('turn/started',{turn:{id:turnId}})
      control.stream?.(send,args)
      await control.wait?.()
      send('item/completed',{item:{type:'userMessage',id:'input',content:args.input}})
      send('item/completed',{item:{type:'agentMessage',id:'output',phase:'final_answer',text:control.reply??'模拟回答 · '+args.input[0].text}})
      send('turn/completed',{turn:{id:turnId,status:'completed'}})
      return {}
    }}
  }
  const app=desk(root,{transport})
  return {db,root,a,b,c,calls,control,app,call:app.handle,async close(){
    await app.close();db.close()
    await rm(root,{recursive:true,force:true,maxRetries:5})
  }}
}
if(process.argv[2]==='--preview'){
  const fixture=trial()
  if(process.argv.includes('--reading')){
    const {db,a}=fixture
    const topic='国家电网二批电工类考试'
    const book=db.library.put({key:'resume-demo',title:'波形记录',source:'模拟',format:'text',topics:[topic],
      body:'# 第一节\n旧位置\n# 采样记录\n模拟记录 A17\n# 检查结果\n模拟记录 B28'})
    const ref={project:a,topic,uid:book.uid,version:1,expectedRevision:0}
    db.projects.attach(ref)
    db.projects.checkpoint({...ref,section:2,note:'从 A17 接着看',linkRevision:1})
  }
  if(process.argv.includes('--advice')){
    const {db,a,c}=fixture
    db.projectMemory.prioritize({project:a,revision:1,priority:true})
    for(const [project,title] of [[a,'整理实验报告（30分钟）'],[c,'核对材料清单（5分钟）']]){
      const {uid}=db.daily.create({category:'task',title})
      db.projects.link({project,uid,version:1,enabled:true,expectedRevision:0})
    }
  }
  if(process.argv.includes('--bridge')){
    const {db,a,c}=fixture
    const topic='国家电网二批电工类考试'
    const book=db.library.put({key:'demo',title:'波形实验',source:'模拟',format:'text',topics:[topic],
      body:'# 采样记录\n波形标记为 A17',share:true})
    for(const project of [a,c])db.projects.attach({project,topic,uid:book.uid,version:1,excerpts:true,expectedRevision:0})
    const tomorrow=new Date()
    tomorrow.setDate(tomorrow.getDate()+1)
    const due=new Date(tomorrow-tomorrow.getTimezoneOffset()*60000).toISOString().slice(0,10)
    const {uid}=db.daily.create({category:'task',title:'核对实验记录',due})
    for(const project of [a,c])db.projects.link({project,uid,version:1,enabled:true,expectedRevision:0})
  }
  const server=await serve(fixture.app)
  console.log(server.url)
  process.once('SIGINT',async()=>{await server.close();await fixture.close()})
}
