import {randomUUID} from 'node:crypto'
import {captureImage,imageInput} from '../images.mjs'

// Window handles, never project history or library permissions. Keep only original bytes.
export function projectImages(store){
  const sets=new Map()
  const limit=64*1024*1024
  let total=0
  function drop(id){
    const row=sets.get(id)
    if(!row)return
    clearTimeout(row.timer)
    total-=row.size
    sets.delete(id)
  }
  function active(project){
    return !!store.projectMemory.tabs([project]).items.length
  }
  function touch(id,row){
    clearTimeout(row.timer)
    row.timer=setTimeout(()=>drop(id),2*60*60*1000)
    row.timer.unref()
  }
  function stage({project,images,previous}){
    if(!active(project))return {status:'skipped'}
    const buffer={size:0,images:new Map()}
    const refs=images.map(url=>captureImage({url},buffer))
    if(refs.some(r=>!r))return {error:'请核对图片格式和大小。'}
    const replace=sets.get(previous)?.project===project&&!sets.get(previous).sent?previous:undefined
    for(const [key,row] of sets){
      if(key!==replace&&(row.epoch!==store.access.epoch()||row.sent&&total+buffer.size-(sets.get(replace)?.size??0)>limit))drop(key)
    }
    if(total+buffer.size-(sets.get(replace)?.size??0)>limit)return {error:'本机暂存已满，请先移除其他项目的待发图片。'}
    if(replace)drop(replace)
    if(!refs.length)return {status:'cleared'}
    const id=randomUUID()
    const row={project,size:buffer.size,epoch:store.access.epoch(),files:refs.map(r=>buffer.images.get(r.digest).bytes)}
    total+=row.size
    sets.set(id,row)
    touch(id,row)
    return {id}
  }
  function get(project,id,send=false){
    const row=sets.get(id)
    if(!row||row.project!==project||send&&row.sent||row.epoch!==store.access.epoch()||!active(project))return
    touch(id,row)
    return row.files.map(bytes=>({...imageInput(bytes),size:bytes.length}))
  }
  return {stage,get,sent(id){const row=sets.get(id);if(row)row.sent=true},clear(){for(const id of sets.keys())drop(id)}}
}
