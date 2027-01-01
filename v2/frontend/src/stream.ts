import {key,request,type Result} from './desk'

type Ticket={id:string,project?:string,scene?:string,lesson?:boolean,controls?:number}
const channel=(project?:string)=>project?'studio.turn.'+project:'studio.turn'
export function interrupted(project?:string):Ticket|undefined{
  try{
    const ticket=JSON.parse(sessionStorage.getItem(channel(project))??'null')
    return ticket?.project===project?ticket??undefined:undefined
  }catch{return}
}

export async function follow(ticket:Ticket,data:object|undefined,paint:(text:string)=>void){
  const {id,project}=ticket
  const name=channel(project)
  sessionStorage.setItem(name,JSON.stringify(ticket))
  let text='',timer:number|undefined
  async function receive(action:string):Promise<Result>{
    const res=await fetch('/studioTurn',{method:'POST',headers:{Authorization:'Bearer '+key,
      'Content-Type':'application/json'},body:JSON.stringify({id,project,action,data:action==='resume'?undefined:data})})
    if(!res.ok||!res.body)throw Error('无法接收回复，请检查本机服务。')
    const reader=res.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer=''
    for(;;){
      const chunk=await reader.read()
      if(chunk.done)throw new TypeError('disconnected')
      buffer+=chunk.value
      const lines=buffer.split('\n')
      buffer=lines.pop()!
      for(const line of lines){
        const item=JSON.parse(line)
        if(item.result)return item.result
        if(item.approval){
          const yes=confirm(item.approval.message)
          await request('studioTurn',{id,project,action:'decision',data:{id:item.approval.id,yes}})
        }
        if(item.reset)text=''
        if(item.delta)text+=item.delta
        if(!timer)timer=window.setTimeout(()=>{timer=undefined;paint(text)},65)
      }
    }
  }
  try{
    let result:Result
    try{result=await receive(data?project?'projectAsk':'ask':'resume')}
    catch(e){
      if(!(e instanceof TypeError))throw e
      await new Promise(ok=>setTimeout(ok,450))
      result=await receive('resume')
    }
    if(interrupted(project)?.id===id)sessionStorage.removeItem(name)
    if(result.error)throw Error(result.error)
    return result
  }finally{clearTimeout(timer)}
}
export async function stop(project?:string){
  const ticket=interrupted(project)
  if(ticket)await request('studioTurn',{id:ticket.id,project:ticket.project,action:'stop'})
}
