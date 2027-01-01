// Only display assistant text. Tool calls, reasoning and project annotations stay off the wire.
export function textEvents(emit){
  let item,hidden=false,tail=''
  return (method,p)=>{
    if(!emit)return
    if(method==='item/started'&&p.item?.type==='agentMessage'){
      item=p.item.id;hidden=p.item.phase==='commentary';tail=''
      if(!hidden)emit({reset:true})
    }
    if(method!=='item/agentMessage/delta'||hidden||typeof p.delta!=='string'||!p.itemId)return
    if(item&&p.itemId!==item)return
    item=p.itemId
    const text=tail+p.delta
    const start=text.search(/(?:^|\n)\s*TK_/)
    if(start>=0){hidden=true;if(start)emit({delta:text.slice(0,start)});return}
    tail=text.match(/(?:^|\n)[ \t]*(?:T|TK)?$/)?.[0]??''
    if(text.length>tail.length)emit({delta:text.slice(0,text.length-tail.length)})
  }
}
