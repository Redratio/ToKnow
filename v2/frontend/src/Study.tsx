import {useEffect,useState} from 'react'
import {scoped,saved,type History,type Turn} from './desk'
import type {Room} from './rooms'
import './study.css'

type Lesson={node?:string,due?:boolean,reviewAt?:string,reviewNode?:string,reviewRequest?:string,
  schedule?:{minutes:number,paused?:boolean,mode:string}}
export type StudyShelf={topic:string,revision:number,lesson?:Lesson,selected?:string,stale?:boolean,
  candidate?:{source:string,edition:number,scope:string},
  audit?:{gaps:string[],outdated:string[],hits:{name:string,title:string,section:number}[]},
  preparation?:{enabled:boolean,state:string,subject?:string,exam?:{missing:string[],clarify:string[],sources:{title:string,usable:boolean,host:string}[]}}}

const locked=(room:Room)=>room.busy||room.siblingBusy||room.studying||room.conflict
async function change(room:Room,action:'projectCourse'|'ignorePractice'|'projectPrepare'|'detachExploration',data:object,reload?:()=>void){
  if(locked(room))return
  room.studying=true;room.notify()
  try{
    const result=await scoped(room.uid,action,data)
    saved(result)
    if(action==='projectPrepare'){reload?.();return}
    const h=await scoped<History>(room.uid,'projectHistory',{scene:room.scene||undefined})
    if(!h.draft)throw Error('请重新打开项目。')
    // Keep locally paged history, drafts and selection intact.
    for(const other of room.group.values()){
      const old=other.history
      if(old.head!==h.head||old.revision>h.revision)continue
      if(action==='ignorePractice'){
        const t=old.items.find(t=>t.uid===(data as {uid:string}).uid)
        if(t)t.skill=undefined
      }
      other.history={...old,course:h.course,revision:h.revision,exploration:h.exploration}
      other.notify()
    }
  }catch(e){room.message=(e as Error).message}
  finally{room.studying=false;room.notify()}
}
function adopt(room:Room,params:object){
  if(room.history.course&&!confirm('更换或解除课程会清除原时间设置和备课缓存。保留历史讨论和练习记录，继续吗？'))return
  void change(room,'projectCourse',{confirmed:true,revision:room.history.revision,...params})
}
export function Evidence({room,turn:t}:{room:Room,turn:Turn}){
  const route=t.route
  if(route)return <div className="studyRoute">
    <details><summary>{route.scope} · {route.nodes.length} 个知识点</summary>
      {route.nodes.map(n=><div key={n.name}>{n.name}{!!n.requires.length&&<small>　先学 {n.requires.join('、')}</small>}</div>)}
    </details>
    {room.history.course?.proposal===t.uid?<small>已采用</small>:
      <button className="adopt" disabled={locked(room)} onClick={()=>adopt(room,{proposal:t.uid})}>{room.history.course?'改用这条路线':'采用为项目课程'}</button>}
  </div>
  return <details className="practice"><summary>已计入练习 · {t.skill}</summary>
    <button disabled={locked(room)} onClick={()=>void change(room,'ignorePractice',{uid:t.uid})}>本次不计入学习，保留对话</button>
  </details>
}

const modes:Record<string,string>={review:'复习',repair:'再试一次',probe:'试一题',learn:'开始学习',isolate:'辨别条件',fade:'撤去提示',transfer:'做一道变式'}
export function Step({room}:{room:Room}){
  const h=room.history
  const [result,set]=useState<{history:History,lesson?:Lesson}>()
  useEffect(()=>{
    if(!h.course||room.busy)return
    let live=true
    void scoped<StudyShelf>(room.uid,'projectShelf',{stepOnly:true}).then(r=>{
      if(live)set({history:h,lesson:r.lesson})
    }).catch(()=>{if(live)set(undefined)})
    return ()=>{live=false}
  },[room,h,room.busy])
  if(locked(room)||room.staging||room.cursor.value||room.photos.length||room.position.imageSet||
    room.position.tool!=='closed'&&!(h.course&&room.position.tool==='book'))return null
  function send(value:string){
    if(locked(room)||room.cursor.value||room.photos.length||room.disposed)return
    if(room.position.tool==='book')room.tool('closed')
    room.edit({value,start:value.length,end:value.length})
    void room.ask()
  }
  if(!h.course)return <div className="studyStep">
    <button className="studyNext" onClick={()=>send('给我一条可以试学的学习路线，标明先修关系和待核实的范围。')}>拟一条试学路线 ↗</button>
    {h.exploration&&<button onClick={()=>room.tool('shelf')}>查看引用片段</button>}
  </div>
  const lesson=result?.history===h?result.lesson:undefined
  const s=lesson?.schedule
  if(!lesson?.node||!s)return null
  const label=(lesson.due?'复习':modes[s.mode]??'继续学习')+' · '+lesson.node
  const request=lesson.reviewRequest??'继续学习'
  const waiting=h.items[0]?.prompt===request
  const date=lesson.reviewAt&&new Date(lesson.reviewAt)
  return <div className="studyStep">
    {s.paused?<small>今天暂停学习</small>:waiting?<small>{lesson.node}</small>:
      <button className="studyNext" title={room.position.tool==='book'?'收起教材，按课程安排继续':undefined} onClick={()=>send(request)}>{label}　{s.minutes} 分钟 ↗</button>}
    <button onClick={()=>room.tool('shelf')}>{date&&!lesson.due?'下次复习 '+date.toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'})+' · '+lesson.reviewNode:'课程与资料'}</button>
  </div>
}

const preparationLabel:Record<string,string>={
  ready:'练习已备好',started:'已开始练习',running:'正在准备',waiting:'等待闲时准备',
  quota:'额度暂不可用，稍后重试',blocked:'准备暂停，请核对课程和权限',
  failed:'准备未完成，稍后重试',invalid:'结果未通过核对，稍后重试'
}
export function Course({room,shelf:r,reload}:{room:Room,shelf:StudyShelf,reload:()=>void}){
  const {exploration:x}=room.history
  const {candidate:c,preparation:p,audit:a}=r
  const degrees=['本科','硕士','博士','专科','研究生']
  const disabled=locked(room)||room.history.revision!==r.revision
  return <>
    {x&&<details className="course"><summary>建项时的探索片段</summary>
      <p>{x.question}</p><p>{x.reply}</p>
      <button disabled={disabled} onClick={()=>void change(room,'detachExploration',{uid:x.uid,version:x.version,expectedRevision:x.revision})}>解除引用</button>
    </details>}
    {c&&<button disabled={disabled} onClick={()=>adopt(room,{source:c.source,edition:c.edition,topic:r.topic})}>关联已有课程 · {c.scope}</button>}
    {(r.selected||r.stale)&&<details className="course" open>
      <summary>{r.selected??'原课程待核对'}</summary>
      {r.lesson?.node&&<p>{r.lesson.due?'复习':'接下来'} · {r.lesson.node}</p>}
      {!!a?.gaps.length&&<p>尚缺资料依据 · {a.gaps.join('、')}</p>}
      {!!a?.outdated.length&&<p>版本待核对 · {a.outdated.join('、')}</p>}
      {a?.hits.map(hit=><p key={hit.name}>{hit.name} · {hit.title} 第 {hit.section} 节</p>)}
      {p&&<details key={p.subject} onToggle={e=>{if(e.currentTarget.open&&p.enabled)reload()}}>
        <summary>{p.enabled?preparationLabel[p.state]??'已开启闲时准备':p.subject?'调查考纲与备题':'闲时备题'}</summary>
        {p.exam?.clarify.length?<p>待补充 · {p.exam.clarify.join('、')}</p>:null}
        {!!p.exam?.missing.length&&<p>尚未核实 · {p.exam.missing.map(x=>x==='notice'?'招聘公告':'考试大纲').join('、')}</p>}
        {p.exam?.sources.map((s,i)=><p key={i}>{s.usable?'可用':'待核对'} · {s.title}（{s.host}）</p>)}
        <form onSubmit={e=>{
          e.preventDefault()
          const fields=new FormData(e.currentTarget)
          void change(room,'projectPrepare',{revision:r.revision,enabled:true,year:fields.get('year')||undefined,degree:fields.get('degree')||undefined},reload)
        }}>
          <p>{p.subject?'联网查询公开考试名称和所选范围。':''}备题发送知识点和教学策略，会使用模型额度。</p>
          {p.subject&&<label><input aria-label="考试年份" name="year" placeholder="年份可选" maxLength={4} pattern="20[0-9]{2}" defaultValue={p.subject.match(/^20\d\d/)?.[0]}/>
            <select aria-label="学历" name="degree" defaultValue={degrees.find(d=>p.subject?.endsWith(d))??''}><option value="">学历待定</option>{degrees.map(d=><option key={d}>{d}</option>)}</select></label>}
          {(!p.enabled||p.subject)&&<button disabled={disabled}>{p.enabled?'更新调查范围':'允许闲时准备'}</button>}
        </form>
        {p.enabled&&<button disabled={disabled} onClick={()=>void change(room,'projectPrepare',{revision:r.revision,enabled:false},reload)}>停止并清除准备结果</button>}
      </details>}
      <button disabled={disabled} onClick={()=>adopt(room,{})}>解除课程关联</button>
    </details>}
  </>
}
