import {request,scoped,type Ref,type Picture,type Study,type History,type Turn} from './desk'

export type Snapshot={text:string,images:Picture[],topic?:string,version?:number,citation?:Ref,reader?:Ref,omitRecall?:boolean}
type State={revision:number,draft?:Snapshot,last?:{uid:string},picture?:{uid:string},restricted?:boolean,unavailable?:boolean}
export function locator({topic,uid,version,section,offset}:Ref){return {topic,uid,version,section,offset}}
export function studyKey(s:Pick<Study,'topic'|'version'>){return 'study:'+s.topic+':'+s.version}

export async function original(uid:string):Promise<Turn>{
  const r=await request<{user:string,assistant:string,images:string[]}>('read',{uid})
  const pictures=await Promise.all(r.images.map(async digest=>{
    const {url}=await request<Picture>('image',{uid,digest})
    return {url,digest,size:Math.ceil((url?.length??0)*.75)}
  }))
  return {prompt:r.user,answer:r.assistant,pictures:pictures.filter(p=>p.url)}
}

// The classic desk has one shared, versioned checkpoint. Never silently overwrite
// a draft in a different context, or a change from another open page.
export class Recovery{
  state?:State
  private queue=Promise.resolve()
  private timer?:number
  private queued?:()=>Promise<void>
  async load(){
    const data=await request<State>('restore')
    this.state=data
    return data
  }
  advance(revision:number,uid?:string){
    if(this.state&&revision>this.state.revision)this.state={revision,last:uid?{uid}:undefined}
  }
  schedule(snapshot:Snapshot,fail:(e:unknown)=>void){
    clearTimeout(this.timer)
    this.queued=async()=>{try{await this.store(snapshot)}catch(e){fail(e)}}
    this.timer=window.setTimeout(()=>this.flush(),550)
  }
  flush(){
    clearTimeout(this.timer)
    if(this.queued)this.queue=this.queue.then(this.queued)
    this.queued=undefined
    return this.queue
  }
  async submit(snapshot:Snapshot){
    clearTimeout(this.timer)
    this.queued=undefined
    await this.queue
    const prev=this.state?.draft
    if(prev&&(prev.text||prev.images.length||prev.citation)&&(prev.topic!==snapshot.topic||prev.version!==snapshot.version))
      return
    return this.store(snapshot)
  }
  private async store(d:Snapshot){
    const s=this.state
    if(!s||s.unavailable||s.restricted)return
    const prev=s.draft
    if(prev&&(prev.text||prev.images.length||prev.citation)&&(prev.topic!==d.topic||prev.version!==d.version))
      throw Error('另一处还有未发草稿，本次输入仅保留在窗口内。')
    const reader=d.reader??prev?.reader
    const meta={revision:s.revision,picture:s.picture?.uid,reader:reader&&locator(reader)}
    if(prev&&prev.text===d.text&&prev.topic===d.topic&&prev.version===d.version&&prev.citation===d.citation&&
       prev.images.length===d.images.length&&prev.images.every((p,i)=>p.digest&&p.digest===d.images[i].digest))return meta
    const r=await request<{status:string,revision:number,images:string[]}>('checkpoint',{
      ...d,...meta,anchor:s.last?.uid,citation:d.citation&&locator(d.citation),
      images:d.images.map(p=>p.digest?{digest:p.digest}:{url:p.url})})
    if(r.status==='conflict')throw Error('其他窗口已更新草稿，未覆盖。请复制当前输入后刷新。')
    if(!['saved','blocked'].includes(r.status))return
    s.revision=r.revision
    s.draft=r.status==='saved'?{...d,reader}:undefined
    if(r.status==='saved'){
      d.images.forEach((img,i)=>{img.digest=r.images[i]})
      return {...meta,revision:r.revision}
    }
  }
}

export async function projectCheckpoint(uid:string,history:History,value:string){
  const {epoch,revision}=history.draft
  const r=await scoped<{status:string,revision:number}>(uid,'projectDraft',{epoch,revision,value,start:value.length,end:value.length})
  if(!['saved','unchanged','blocked'].includes(r.status))throw Error('项目草稿已变化，未覆盖。请核对后再发。')
  history.draft={epoch,revision:r.revision,value:r.status==='blocked'?'':value}
  return r.revision
}
