// Scope is captured at dispatch, never inferred from whichever panel is
// visible when a reply arrives. Request IDs correlate replies, not retries.
function projectChannel(project){
  return async(action,input={})=>{
    const {project:scope,...data}=input
    if(scope!==undefined&&scope!==project)throw Error('PROJECT_MISMATCH')
    const id=crypto.randomUUID()
    const reply=await api('projectRequest',{id,project,action,data})
    if(reply.id!==id||reply.project!==project||reply.action!==action)throw Error('UNEXPECTED_REPLY')
    return reply.result
  }
}

// One visible view, independent in-flight turns. Tool state contains only
// navigation hints. Text, quotes and authorizations are read again on return.
const projectWindow=(()=>{
  const tools=new Map(),turns=new Map()
  let front,current,previous
  function enter(project){
    // A saved writer may retain its caret, never the inactive DOM tree.
    if(current)projectDrafts.get(current)?.onWarning(()=>{})
    if(current!==project){previous=current;current=project}
    const view={project,call:projectChannel(project),busy:true,switching:false,
      live:()=>front===view&&modal.open&&!paused&&view.connected?.()}
    front=view
    return view
  }
  function state(project,epoch){
    let value=tools.get(project)
    if(value?.epoch!==epoch)value={epoch}
    tools.delete(project)
    tools.set(project,value)
    if(tools.size>16){
      const oldest=tools.keys().next().value
      tools.delete(oldest)
      if(!projectDrafts.get(oldest)?.unsaved)projectDrafts.delete(oldest)
    }
    return value
  }
  function submit(view,data){
    const {project}=view
    if(!view.live())return Promise.resolve({status:'conflict'})
    if(turns.has(project))return Promise.resolve({status:'busy'})
    const note=result=>{
      if(turns.get(project)===task&&!view.live()&&tools.has(project))
        tools.get(project).notice=result?.archive==='saved'?'已收到回复':'未确认处理结果，请核对原稿。'
    }
    const task=view.call('projectAsk',data).then(result=>{
      note(result)
      return result
    },error=>{note();throw error}).finally(()=>{
      if(turns.get(project)===task)turns.delete(project)
    })
    turns.set(project,task)
    return task
  }
  function reset(privacy=false){
    front=current=previous=undefined
    tools.clear()
    if(privacy)turns.clear()
  }
  function canLeave(view,target){
    if(!view)return !modal.open
    return view===front&&view.live()&&!view.switching&&
      (!view.busy||view.answering&&target!==view.project)
  }
  return {enter,state,submit,reset,canLeave,pending:project=>turns.get(project),
    notice:project=>tools.get(project)?.notice,
    get previous(){return previous},
    get active(){return front?.live()?front:undefined}}
})()

const projectDrafts=new Map()
// Serialize writes per project. The database revision also protects against
// a different window editing while this one is waiting for a response.
function draftWriter(project,initial,warn){
  let {revision,epoch}=initial
  let saved={value:initial.value??'',start:initial.start??0,end:initial.end??0}
  let local=saved,timer,pending,blocked=false,conflict=false
  const writer={
    get data(){return local},
    matches(draft){return revision===draft.revision&&epoch===draft.epoch},
    bookChanged(result){
      if(epoch===result.previous&&result.epoch===epoch+1&&!writer.unsaved)epoch=result.epoch
    },
    onWarning(handler){warn=handler},
    get revision(){return conflict||blocked||saved!==local?undefined:revision},
    change(next,immediate){
      if(local.value!==next.value||local.start!==next.start||local.end!==next.end){
        local=next
        clearTimeout(timer)
        timer=setTimeout(flush,350)
      }
      if(immediate)return flush()
    },
    sent(version){
      if(version!==undefined){
        revision=version
        saved=local={value:'',start:0,end:0}
      }else writer.change({value:'',start:0,end:0},true)
    },
    flush,
    get unsaved(){return conflict||blocked||saved!==local}
  }
  function flush(){
    clearTimeout(timer)
    if(pending)return pending
    if(conflict||saved===local||paused||projectDrafts.get(project)!==writer)return
    pending=(async()=>{
      while(local!==saved&&!paused&&projectDrafts.get(project)===writer){
        const data=local
        const r=await projectChannel(project)('projectDraft',{revision,epoch,...data})
        if(r.status==='conflict'){
          conflict=true
          warn('草稿或权限已变化，已暂停保存。',true)
          break
        }
        if(r.revision==null)throw Error()
        revision=r.revision
        saved=data
        blocked=r.status==='blocked'
        if(blocked)warn('这段输入仅保留在当前窗口。')
      }
    })().catch(()=>warn('草稿尚未保存到本机，请在关闭前保留文字。')).finally(()=>{pending=null})
    return pending
  }
  return writer
}
// The same dialog can host many project views before it closes. Register a
// single listener and release each saved writer without retaining those views.
function releaseProjectDrafts(){
  if(modal.open){
    modal.addEventListener('close',releaseProjectDrafts,{once:true})
    return
  }
  forgetProjectNavigation()
  for(const [project,writer] of projectDrafts){
    writer.onWarning(()=>{})
    Promise.resolve(writer.flush()).then(()=>{
      if(!writer.unsaved&&projectDrafts.get(project)===writer)projectDrafts.delete(project)
    })
  }
}
window.addEventListener('pagehide',()=>{for(const writer of projectDrafts.values())writer.flush()})
window.addEventListener('visibilitychange',()=>{
  if(document.hidden)for(const writer of projectDrafts.values())writer.flush()
})
