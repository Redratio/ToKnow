import {mkdtempSync} from 'node:fs'
import {rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStore} from '../src/store.mjs'
import {desk} from '../src/desk/service.mjs'
import {serve} from '../src/desk/http.mjs'

export function trial(){
  const root=mkdtempSync(join(tmpdir(),'toknow-project-flow-'))
  const db=openStore(root,'learning'),calls=[]
  const p=db.projects
  const workspace=p.create({kind:'workspace',name:'模拟备考'}).uid
  const a=p.create({kind:'project',parent:workspace,name:'电路',purpose:'模拟试学'}).uid
  const b=p.create({kind:'project',name:'电路',purpose:'模拟实验报告'}).uid
  const c=p.create({kind:'project',name:'选材'}).uid
  const control={}
  async function transport(_dir,emit,options){
    const call={options:[...options.options]}
    calls.push(call)
    const threadId='thread'+calls.length,turnId='turn1'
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
      call.turn=args
      send('turn/started',{turn:{id:turnId}})
      await control.wait?.()
      send('item/completed',{item:{type:'agentMessage',phase:'final_answer',text:'模拟回答 · '+args.input[0].text}})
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
  const server=await serve(fixture.app)
  console.log(server.url)
  process.once('SIGINT',async()=>{await server.close();await fixture.close()})
}
