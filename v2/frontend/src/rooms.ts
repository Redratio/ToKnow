import {request,scoped,type History,type Project,type Turn,type Picture,type ToolView,type Ref} from './desk'
import {pictures} from './Attachments'
import type {Activity,Move} from './activities'
import {follow,interrupted} from './stream'

export type Tool='closed'|'shelf'|'book'|'notes'|'output'|'preview'|'image'|'activity'|'work'
export type Cursor={value:string,start:number,end:number}
export type Spot={key:string,start:number,length:number,open:boolean,state?:Activity}
export type Reader={passage:Ref&{length:number,linkRevision:number,figure?:boolean},state?:Activity,apply:(v:ToolView)=>void,clearFigure:()=>void}
type Position={tool:Tool,offer?:string,book?:string,edition?:number,section?:number,offset?:number,top?:number,scroll?:number,head?:number,
  spot?:Spot,wide?:boolean,
  controls?:number,views?:(ToolView&{answer:string})[],
  activity?:Activity,states?:Activity[],imageSet?:string,index?:number,previous?:Tool,output?:string,muted?:boolean,sent?:{uid:string,id:string}[]}
const key=(uid:string)=>'studio.position.'+uid
const activeKey=(uid:string)=>'studio.scene.'+uid
function openScenes(uid:string,history:History){
  try{
    const ids=JSON.parse(sessionStorage.getItem('studio.tabs.'+uid)??'null')
    if(Array.isArray(ids))return ids.filter(id=>typeof id==='string'&&id.length===36).slice(-5) as string[]
  }catch{}
  return history.scenes?.map(s=>s.scene).reverse()??[]
}
function position(uid:string,h:History):Position{
  try{
    const p=JSON.parse(sessionStorage.getItem(key(uid))??'null')
    if(p&&['closed','shelf','book','notes','preview','image','output','activity'].includes(p.tool))return p
  }catch{ /* Discard malformed window hints. */ }
  return h.lastBook?{tool:'book',book:h.lastBook}:{tool:'closed'}
}
const caret=(d:History['draft']):Cursor=>({value:d.value??'',start:d.start??0,end:d.end??0})
const equal=(a:Cursor,b:Cursor)=>a.value===b.value&&a.start===b.start&&a.end===b.end
export const rooms=new Map<string,Room>()
export function resetRooms(){
  for(const r of rooms.values())for(const sub of r.group.values())sub.dispose()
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
export async function activate(uid:string,target?:string){
  const previous=rooms.get(uid)
  const pending=interrupted(uid)
  const id=target??previous?.scene??sessionStorage.getItem(activeKey(uid))??pending?.scene??''
  const old=previous?.group.get(id)
  await previous?.flush()
  if(old!==previous)await old?.flush()
  const h=await scoped<History>(uid,'projectHistory',{scene:id||undefined})
  if(!h.items||!h.draft){
    previous?.group.forEach(r=>r.dispose());rooms.delete(uid)
    throw Error('项目已不可用。')
  }
  const room=old??new Room(uid,h,id,previous?.group)
  if(old&&!old.busy)old.accept(h)
  // Reattach an in-flight answer without switching away from the user's current draft.
  if(!previous&&pending&&(pending.scene??'')!==id){
    const other=await scoped<History>(uid,'projectHistory',{scene:pending.scene})
    if(other.items&&other.draft){
      const background=new Room(uid,other,pending.scene,room.group)
      room.group.set(background.scene,background)
      if(background.position.imageSet)await background.restoreImages()
      void background.ask(true)
    }
  }
  if(!old&&room.position.imageSet){
    if(interrupted(uid))await room.restoreImages()
    else void room.restoreImages()
  }
  rooms.delete(uid);rooms.set(uid,room)
  sessionStorage.setItem(activeKey(uid),id)
  room.group.delete(id);room.group.set(id,room)
  const tabs=previous?.tabs??openScenes(uid,h)
  if(id&&!tabs.includes(id))tabs.push(id)
  room.showTabs(tabs)
  for(const [k,r] of room.group){
    if(room.group.size<=6)break
    if(k!==id&&r.idle&&!r.work&&r!==previous){room.group.delete(k);r.dispose()}
  }
  for(const [id,r] of rooms){
    if(rooms.size<=6)break
    if([...r.group.values()].every(t=>t.idle)&&id!==uid){rooms.delete(id);r.group.forEach(t=>t.dispose())}
  }
  if(!room.busy&&pending&&(pending.scene??'')===id)void room.ask(true)
  return room
}

// Per-project editor and stream. Only the mounted editor subscribes to token updates.
export class Room{
  tabs:string[]=[]
  showTabs(ids:string[]){
    const next=ids.slice(-5)
    sessionStorage.setItem('studio.tabs.'+this.uid,JSON.stringify(next))
    for(const r of this.group.values())r.tabs=next
    this.notify()
  }
  readonly scene:string
  readonly group:Map<string,Room>
  get slot(){return this.uid+(this.scene?'.'+this.scene:'')}
  get idle(){return !this.busy&&!this.staging&&!this.dirty&&!this.idea}
  get siblingBusy(){return [...this.group.values()].some(r=>r!==this&&r.busy)}
  uid:string
  history:History
  cursor:Cursor
  position:Position
  title?:string
  // Local comparisons never enter sessionStorage, attachments or model context.
  work?:import('./work').Work
  appendDraft(line:string){
    const value=[this.cursor.value,line].filter(Boolean).join('\n')
    if(this.busy||this.conflict||value.length>16000){
      this.message='未加入，请检查草稿长度、冲突或等待回复。';this.notify();return
    }
    this.edit({value,start:value.length,end:value.length})
    if(innerWidth<960)this.tool('closed')
    requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('.scene main textarea')?.focus())
  }
  photos:Picture[]=[]
  staging=false
  studying=false
  studyStart=false
  omitControls=false
  idea=''
  reader?:Reader
  localSpot?:Spot
  readingTrials:Spot[]=[]
  busy=false
  dirty=false
  conflict=false
  disposed=false
  message=''
  stream=''
  unread=false
  private saved:Cursor
  private timer?:number
  private savingControls?:number
  private writing?:Promise<void>
  private listeners=new Set<()=>void>()
  private version=0
  constructor(uid:string,h:History,scene='',group=new Map<string,Room>()){
    this.scene=scene;this.group=group
    this.uid=uid;this.history=h;this.cursor=this.saved=caret(h.draft)
    this.position=position(this.slot,h)
    this.title=h.items.find(t=>t.uid===this.position.output)?.outputTitle
    if(this.position.tool==='output'&&!this.title)this.position.tool='shelf'
  }
  get project():Project{return {uid:this.uid,name:this.history.name,workspace:this.history.workspace,state:'active'}}
  subscribe=(fn:()=>void)=>{this.listeners.add(fn);return ()=>{this.listeners.delete(fn)}}
  snapshot=()=>this.version
  notify(){
    if(this.disposed)return
    this.version++
    for(const fn of this.listeners)fn()
  }
  dispose(){this.disposed=true;clearTimeout(this.timer);clearTimeout(this.savingControls);this.listeners.clear()}
  remember(p:Partial<Position>){
    if(this.disposed)return
    clearTimeout(this.savingControls)
    Object.assign(this.position,p)
    sessionStorage.setItem(key(this.slot),JSON.stringify(this.position))
  }
  tool(tool:Tool,automatic=false){
    const p=this.position
    const previous=tool==='activity'&&p.tool==='activity'?p.previous:
      (automatic||tool==='activity')&&tool!==p.tool?p.tool:undefined
    if(tool==='closed'&&p.previous&&(p.previous!=='work'||this.work))tool=p.previous
    const output=tool==='output'?this.history.items.find(t=>t.outputTitle===this.title)?.uid:p.output
    this.remember({tool,previous,output,muted:!automatic,controls:(p.controls??0)+1})
    this.notify()
  }
  launch(activity:Activity,automatic=false){
    this.position.activity=activity
    this.tool('activity',automatic)
  }
  adjust(activity:Activity,action?:Move,replace=false,spot?:Spot){
    const before=spot?spot.state:this.position.activity
    if(before?.kind!==activity.kind||before.turn!==activity.turn)return
    if(activity.kind==='balance'&&before.step!==activity.step){
      const trace=[...(before.trace??[])]
      const prior=replace&&action==='adjust'&&trace.at(-1)?.[0]==='adjust'?trace.pop()![1]:before.step
      if(prior!==activity.step)trace.push([action??'adjust',prior,activity.step])
      activity={...activity,trace:trace.slice(-5)}
    }
    this.position.controls=(this.position.controls??0)+1
    if(spot){
      spot.state=activity
      if(this.reader)this.reader.state=activity
      clearTimeout(this.savingControls)
      this.savingControls=window.setTimeout(()=>this.remember({}),140)
      return
    }
    const states=Array.isArray(this.position.states)?this.position.states:[]
    this.position.activity=activity
    this.position.states=[...states.filter(s=>s&&(s.turn!==activity.turn||s.kind!==activity.kind)).slice(-7),activity]
    clearTimeout(this.savingControls)
    this.savingControls=window.setTimeout(()=>this.remember({}),140)
  }
  private context(){
    const {tool}=this.position
    const s=tool==='book'?this.reader?.state:this.position.activity
    if((tool!=='activity'&&tool!=='book')||this.omitControls||!s||this.photos.length||s.v!==1)return
    const {kind,turn,v,step}=s
    if(tool!=='book'&&!this.history.items.slice(0,8).some(t=>t.uid===turn))return
    if(kind==='offers')return {kind,turn,v,budget:s.budget,days:s.days}
    if(kind==='sheet')return {kind,turn,v,index:s.index,parts:s.parts,edits:s.edits}
    if(kind==='ac')return {kind,turn,v,index:s.index,parts:s.parts,values:s.values,before:s.before,sampleFrom:s.sampleFrom,shortcut:s.shortcut}
    return kind==='balance'?{kind,turn,v,step,plot:!!s.plot,trace:s.trace??[]}:{kind,turn,v,step,index:s.index}
  }
  async restoreImages(){
    this.staging=true
    try{
      const r=await request<{images?:Picture[]}>('readProjectImages',{project:this.uid,id:this.position.imageSet})
      if(r.images){this.photos=r.images;return}
      this.remember({imageSet:undefined})
      if(this.position.tool==='image')this.tool('closed')
      this.message='暂存图片已过期或权限已变化，请重新添加。'
    }catch{this.message='暂存图片读取失败，请刷新或重新添加。'}
    finally{this.staging=false;this.notify()}
  }
  async stage(files:File[],remove?:number){
    if(this.busy||this.staging||this.disposed)return
    this.staging=true;this.notify()
    try{
      const next=remove==null?[...this.photos,...await pictures(files,this.photos)]:this.photos.filter((_,i)=>i!==remove)
      const r=await request<{id?:string,status?:string}>('stageProjectImages',{project:this.uid,previous:this.position.imageSet,images:next.map(p=>p.url)})
      if(this.disposed)return
      if(!r.id&&r.status!=='cleared')throw Error('未能暂存图片，请核对项目。')
      this.photos=next
      this.remember({imageSet:r.id,index:Math.max(0,next.length-1)})
      if(next.length&&remove==null&&this.position.tool==='closed'&&innerWidth>920)this.tool('image',true)
      if(!next.length&&this.position.tool==='image')this.tool('closed')
    }catch(e){this.message=(e as Error).message}
    finally{this.staging=false;this.notify()}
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
    if(!next.value)this.position.muted=false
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
      const r=await scoped<{status:string,revision:number}>(this.uid,'projectDraft',{...next,epoch,revision,scene:this.scene||undefined})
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
    const h=await scoped<History>(this.uid,'projectHistory',{scene:this.scene||undefined})
    if(!h.draft)throw Error('项目不可用。')
    if(keep&&!confirm('将本窗口的输入替换到本机草稿？当前草稿：\n'+(h.draft.value||'空')))return
    const local=this.cursor
    this.dirty=this.conflict=false;this.message=''
    this.accept(h)
    if(keep){this.edit(local);await this.flush()}
  }
  async ask(resume=false){
    if(this.siblingBusy){this.message='同一项目正在回复，输入已保留。';this.notify();return}
    if(this.busy||this.staging||this.disposed||this.conflict||this.position.imageSet&&!this.photos.length&&!resume)return
    const text=this.cursor.value.trim()||(this.photos.length?'请帮我看看附图。':''),project=this.uid
    if(!text&&!resume)return
    const instrument=this.context(),controls=this.position.controls??0
    const reading=this.position.tool==='book'
    const reader=reading&&!this.omitControls&&!this.photos.length?this.reader:undefined
    const passage=reader?.passage
    const canView=this.position.tool==='closed'&&!this.omitControls&&!this.photos.length
    this.busy=true;this.stream='';this.message='';this.notify()
    try{
      await this.flush()
      if(this.disposed||this.conflict||this.dirty)return
      const scene=this.scene||undefined
      const ticket=resume?interrupted(project):{id:crypto.randomUUID(),project,scene,controls}
      if(!ticket)return
      const r=await follow(ticket,resume?undefined:{text,scene,instrument,passage,skipReading:reading&&!passage,canView,head:this.history.head,since:0,draftRevision:this.history.draft.revision,imageSet:this.position.imageSet},
        s=>{this.stream=s;this.notify()})
      if(this.disposed)return
      if(!r.text)throw Error(r.status==='busy'?'已有两个项目正在处理，请稍后再发。':'项目记录已变化，输入已保留。请重新打开项目。')
      if(r.archive==='saved'){
        const next=await scoped<History>(project,'projectHistory',{scene})
        if(!next.items)throw Error('请重新核对项目。')
        this.accept(next)
        for(const other of this.group.values())if(other!==this&&next.head===r.head){
          other.history.head=next.head
          other.history.scenes=next.scenes
        }
      }else{
        this.history.items.unshift({prompt:text,answer:r.text} as Turn)
        this.message='回复未归档，请保留此窗口。'
      }
      if(this.photos.length){
        const uid=r.uid??(r.head===this.history.head?this.history.items[0]?.uid:undefined)
        const id=this.position.imageSet
        const sent=(this.position.sent??[]).slice(-7)
        if(uid&&id&&r.archive==='saved')sent.push({uid,id})
        this.photos=[]
        this.remember({imageSet:undefined,index:undefined,sent})
      }
      const stable=ticket.controls===(this.position.controls??0)
      const allow=stable&&(!this.position.muted||this.position.tool==='preview')
      const answer=this.history.items[0]?.uid
      if(reading&&this.reader?.passage.figure)this.reader.clearFigure()
      if(r.view&&reader){
        if(stable&&reader===this.reader&&r.view.turn===passage?.uid)reader.apply(r.view)
      }else if(answer&&r.view&&r.archive==='saved'&&r.head===this.history.head&&!this.omitControls&&!reading){
        this.remember({views:[...(this.position.views??[]).slice(-7),{answer,...r.view}]})
        if(stable&&((this.position.tool==='activity'&&this.position.activity?.turn===r.view.turn)||this.position.tool==='closed'))
          this.remember({offer:answer})
      }
      this.omitControls=false
      if(this.position.tool==='image'||this.position.tool==='preview'&&!this.cursor.value)this.tool('closed')
      if(allow&&r.archive==='saved'&&r.head===this.history.head&&(this.position.tool==='closed'||this.position.tool==='output'))
        this.remember({offer:this.history.items[0]?.uid})
      if(r.outputTitle&&this.position.tool==='activity'&&this.position.activity?.kind==='offers'&&stable&&innerWidth>920){
        this.title=r.outputTitle;this.tool('output',true)
      }else if(r.outputTitle&&this.position.tool==='work'&&stable&&this.work?.title===r.outputTitle&&innerWidth>920){
        this.title=r.outputTitle;this.tool('output',true)
      }else if(r.outputTitle&&this.position.tool==='closed'&&!this.position.muted&&innerWidth>920){
        this.title=r.outputTitle;this.tool('output',true)
      }
      this.position.muted=false
      this.unread=!this.listeners.size
    }catch(e){this.message=(e as Error).message;this.unread=!this.listeners.size}
    finally{
      this.stream='';this.busy=false;this.notify()
      for(const other of this.group.values())if(other!==this)other.notify()
      if(!this.disposed)window.dispatchEvent(new Event('studio-project-change'))
    }
  }
}
