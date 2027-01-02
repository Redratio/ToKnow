export const key=location.hash.slice(1)||sessionStorage.getItem('desk')
if(key)sessionStorage.setItem('desk',key)
history.replaceState(null,'',location.pathname)

export type Task={uid:string,title:string,time:string,version:number}
export type Study={topic:string,node?:string,question?:string,draft?:string,version:number,needsCheck?:boolean}
export type Home={study?:Study,tasks:Task[],demo:boolean,paused:boolean,hasProjects?:boolean,managed?:boolean}
export type Project={uid:string,name:string,state:string,workspace?:string,workspaceState?:string}
export type List={items:Project[],before?:number}
export type Picture={url:string,size:number,digest?:string,source?:string}
export type Ref={uid:string,version:number,section:number,topic:string,offset?:number}
type Fragment={uid:string,question:string,reply:string}
export type Seed={name:string,study?:boolean,origin?:Fragment,followup?:Fragment}
export type Turn={uid?:string,prompt:string,answer:string,pictures?:Picture[],sources?:Ref[],outputTitle?:string,outputState?:string,
  seed?:Seed,route?:{scope:string,nodes:{name:string,requires:string[]}[]},skill?:string}
export type History={items:Turn[],head:number,name:string,goal?:string,decision?:string,workspace?:string,revision:number,lastBook?:string,before?:number,
  scenes?:{scene:string,label?:string,touched:number}[],
  course?:{proposal?:string},exploration?:{uid:string,version:number,revision:number,question:string,reply:string},
  draft:{revision:number,epoch:number,value?:string,start?:number,end?:number}}
export type ToolView={turn:string,mode:'curve'|'circuit'|'sheet'|'ac',snapshot?:import('./activities').Activity}
export type Result={status?:string,uid?:string,text?:string,head?:number,archive?:string,error?:string,outputTitle?:string,
  view?:ToolView,
  used?:unknown,profileRefs?:unknown[],
  checkpointRevision?:number,sources?:Ref[],privateMode?:boolean,once?:boolean,
  approval?:{id:string,message:string},recall?:{choices?:{id:string,label:string}[]}}

export async function request<T=Result>(action:string,data:object={}):Promise<T>{
  const response=await fetch('/'+action,{method:'POST',headers:{Authorization:'Bearer '+key,
    'Content-Type':'application/json'},body:JSON.stringify(data)})
  if(response.status===403)throw Error('连接已过期，请重新打开 ToKnow。')
  const value=await response.json()
  if(value.error||!response.ok)throw Error(value.error||'请求失败，请检查本机连接。')
  if(value.paused&&action!=='home')throw Error('当前已停记，请返回首页。')
  return value
}

type Operation='projectHistory'|'projectScenes'|'projectDraft'|'projectShelf'|'projectReader'|'projectNotes'|'projectNote'|'projectOutput'|'projectPreview'|'projectPassage'|'projectBook'|'projectFigure'
  |'projectCourse'|'projectPrepare'|'ignorePractice'|'detachExploration'
export async function scoped<T=Result>(project:string,action:Operation,data:object={}){
  const id=crypto.randomUUID()
  const reply=await request<{id:string,project:string,action:string,result:T&{error?:string,paused?:boolean}}>(
    'projectRequest',{id,action,project,data})
  if(reply.id!==id||reply.project!==project||reply.action!==action||reply.result.paused)
    throw Error('项目连接已变化，请返回首页。')
  if(reply.result.error)throw Error(reply.result.error)
  return reply.result
}

export const pad=(n:number)=>String(n).padStart(2,'0')
export const day=(d:Date)=>[d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-')
export const time=(d:Date)=>pad(d.getHours())+':'+pad(d.getMinutes())
export function saved(r:Result){
  if(r.status!=='saved')throw Error(r.status==='conflict'?'内容已更新，请重新打开核对。':'没有保存，请检查内容和记录权限。')
}

// One authenticated event stream. Coalesce writes, never poll or reload the lesson on a task edit.
export function watchAgenda(change:(tasks:Task[])=>void,paused:()=>void){
  const controller=new AbortController()
  const {signal}=controller
  let dirty=false,reading=false
  async function sync(){
    if(signal.aborted||reading||!dirty||document.hidden)return
    reading=true
    dirty=false
    try{
      const {tasks}=await request<Home>('agenda',{day:day(new Date())})
      if(!signal.aborted)change(tasks)
    }catch(e){
      if(!signal.aborted&&(e as Error).message.includes('停记'))paused()
    }finally{reading=false;if(dirty)void sync()}
  }
  async function listen(){
    const stream=await fetch('/presence',{method:'POST',body:'{}',signal,
      headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'}})
    if(!stream.ok||!stream.body)return
    const reader=stream.body.getReader()
    while(!signal.aborted){
      const {done}=await reader.read()
      if(done)break
      dirty=true
      void sync()
    }
  }
  void listen().catch(()=>{}) // Window focus also refreshes after service interruption.
  document.addEventListener('visibilitychange',sync)
  return ()=>{controller.abort();document.removeEventListener('visibilitychange',sync)}
}
