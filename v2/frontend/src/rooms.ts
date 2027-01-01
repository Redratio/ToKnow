import {scoped,type History,type Project,type Turn} from './desk'
import {follow,interrupted} from './stream'

export type Tool='closed'|'shelf'|'book'|'notes'|'output'|'preview'
export type Cursor={value:string,start:number,end:number}
type Position={tool:Tool,book?:string,edition?:number,section?:number,offset?:number,top?:number,from?:number,to?:number,scroll?:number,head?:number}
const key=(uid:string)=>'studio.position.'+uid
function position(uid:string,h:History):Position{
  try{
    const p=JSON.parse(sessionStorage.getItem(key(uid))??'null')
    if(p&&['closed','shelf','book','notes','preview'].includes(p.tool))return p
  }catch{ /* Discard malformed window hints. */ }
  return h.lastBook?{tool:'book',book:h.lastBook}:{tool:'closed'}
}
const caret=(d:History['draft']):Cursor=>({value:d.value??'',start:d.start??0,end:d.end??0})
const equal=(a:Cursor,b:Cursor)=>a.value===b.value&&a.start===b.start&&a.end===b.end
export const rooms=new Map<string,Room>()
export function resetRooms(){
  for(const r of rooms.values())r.dispose()
  rooms.clear()
  sessionStorage.removeItem('studio.projects')
  sessionStorage.removeItem('studio.active')
}
export function storedIds():string[]{
  try{
    const keys=JSON.parse(sessionStorage.getItem('studio.projects')??'[]')
    return Array.isArray(keys)?keys.filter(k=>typeof k==='string').slice(-6):[]
  }catch{return []}
}
export async function activate(uid:string){
  const old=rooms.get(uid)
  await old?.flush()
  const h=await scoped<History>(uid,'projectHistory')
  if(!h.items||!h.draft){
    old?.dispose();rooms.delete(uid)
    throw Error('项目已不可用。')
  }
  const room=old??new Room(uid,h)
  if(old&&!old.busy)old.accept(h)
  rooms.delete(uid);rooms.set(uid,room)
  for(const [id,r] of rooms){
    if(rooms.size<=6)break
    if(!r.busy&&!r.dirty&&!r.idea&&id!==uid){rooms.delete(id);r.dispose()}
  }
  if(!room.busy&&interrupted(uid))void room.ask(true)
  return room
}

// Per-project editor and stream. Only the mounted editor subscribes to token updates.
export class Room{
  uid:string
  history:History
  cursor:Cursor
  position:Position
  title?:string
  idea=''
  busy=false
  dirty=false
  conflict=false
  disposed=false
  message=''
  stream=''
  unread=false
  private saved:Cursor
  private timer?:number
  private writing?:Promise<void>
  private listeners=new Set<()=>void>()
  private version=0
  constructor(uid:string,h:History){
    this.uid=uid;this.history=h;this.cursor=this.saved=caret(h.draft)
    this.position=position(uid,h)
  }
  get project():Project{return {uid:this.uid,name:this.history.name,workspace:this.history.workspace,state:'active'}}
  subscribe=(fn:()=>void)=>{this.listeners.add(fn);return ()=>{this.listeners.delete(fn)}}
  snapshot=()=>this.version
  notify(){
    if(this.disposed)return
    this.version++
    for(const fn of this.listeners)fn()
  }
  dispose(){this.disposed=true;clearTimeout(this.timer);this.listeners.clear()}
  remember(p:Partial<Position>){
    if(this.disposed)return
    Object.assign(this.position,p)
    const tool=this.position.tool==='output'?'shelf':this.position.tool
    sessionStorage.setItem(key(this.uid),JSON.stringify({...this.position,tool}))
  }
  tool(tool:Tool){
    this.remember({tool})
    this.notify()
  }
  accept(h:History){
    if(this.disposed)return
    if(this.dirty&&(this.history.draft.revision!==h.draft.revision||this.history.draft.epoch!==h.draft.epoch)){
      this.conflict=true
      this.message='其他窗口已修改草稿，本窗口的输入已保留。'
    }
    if(!this.dirty)this.cursor=this.saved=caret(h.draft)
    this.history=h
    this.notify()
  }
  edit(next:Cursor){
    if(this.busy||this.disposed||equal(this.cursor,next))return
    this.cursor=next;this.dirty=true;clearTimeout(this.timer)
    if(!this.conflict)this.timer=window.setTimeout(()=>void this.flush(),400)
    this.notify()
  }
  flush():Promise<void>{
    clearTimeout(this.timer)
    if(this.writing)return this.writing
    if(!this.dirty||this.conflict||this.disposed)return Promise.resolve()
    this.writing=this.save().catch(()=>{
      this.message='草稿尚未保存，请保留本窗口。'
    }).finally(()=>{this.writing=undefined;this.notify()})
    return this.writing
  }
  private async save(){
    while(!this.disposed&&!this.conflict){
      const next=this.cursor
      if(equal(next,this.saved)){this.dirty=false;return}
      const {epoch,revision}=this.history.draft
      const r=await scoped<{status:string,revision:number}>(this.uid,'projectDraft',{...next,epoch,revision})
      if(this.disposed)return
      if(r.status==='conflict'){
        this.conflict=true;this.message='草稿或权限已变化，未覆盖其他窗口。';return
      }
      if(r.revision==null)throw Error()
      this.history.draft={epoch,revision:r.revision,...(r.status==='blocked'?{}:next)}
      if(r.status==='blocked'){
        this.saved=caret(this.history.draft)
        this.message='这段输入只保留在本窗口。'
        if(next===this.cursor)return
      }else{
        this.saved=next
        if(next===this.cursor){this.dirty=false;this.message='';return}
      }
    }
  }
  async reconcile(keep:boolean){
    const h=await scoped<History>(this.uid,'projectHistory')
    if(!h.draft)throw Error('项目不可用。')
    if(keep&&!confirm('将本窗口的输入替换到本机草稿？当前草稿：\n'+(h.draft.value||'空')))return
    const local=this.cursor
    this.dirty=this.conflict=false;this.message=''
    this.accept(h)
    if(keep){this.edit(local);await this.flush()}
  }
  async ask(resume=false){
    if(this.busy||this.disposed||this.conflict)return
    const text=this.cursor.value.trim(),project=this.uid
    if(!text&&!resume)return
    this.busy=true;this.stream='';this.message='';this.notify()
    try{
      await this.flush()
      if(this.disposed||this.conflict||this.dirty)return
      const ticket=resume?interrupted(project):{id:crypto.randomUUID(),project}
      if(!ticket)return
      const r=await follow(ticket,resume?undefined:{text,head:this.history.head,since:0,draftRevision:this.history.draft.revision},
        s=>{this.stream=s;this.notify()})
      if(this.disposed)return
      if(!r.text)throw Error(r.status==='busy'?'已有两个项目正在处理，请稍后再发。':'项目记录已变化，输入已保留。请重新打开项目。')
      if(r.archive==='saved'){
        const next=await scoped<History>(project,'projectHistory')
        if(!next.items)throw Error('请重新核对项目。')
        this.accept(next)
      }else{
        this.history.items.unshift({prompt:text,answer:r.text} as Turn)
        this.message='回复未归档，请保留此窗口。'
      }
      this.unread=!this.listeners.size
    }catch(e){this.message=(e as Error).message;this.unread=!this.listeners.size}
    finally{
      this.stream='';this.busy=false;this.notify()
      if(!this.disposed)window.dispatchEvent(new Event('studio-project-change'))
    }
  }
}
