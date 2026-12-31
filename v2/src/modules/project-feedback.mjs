import {containsSecret,likelySensitive,recordingIntent} from '../core/privacy.mjs'
import {localDay} from './project-plan.mjs'
import {nameKey} from '../core/index.mjs'

const safe=s=>!!s&&s.isWellFormed()&&!likelySensitive(s)&&!containsSecret(s)&&recordingIntent(s)==='normal'
const plain=s=>s.replace(/[（(【[]\s*(?:约|需|预计)?\s*\d{1,3}\s*(?:分钟|小时|min)\s*[）)】\]]$/iu,'').trim()
const subject=s=>s.replace(/^(?:撰写|编写|整理|准备|起草|完成|提交|校对|核对)/u,'')

export const progressRules='若用户在其他请求中顺带明确交代本人在本项目尚未完成的工作，可在回答最后另起一行附 TK_PENDING {"quote":"用户本轮逐字原句片段，包含具体对象和未完成状态"}。已有作品标记时放在它后面。只提取一项，不写建议、举例、条件、他人进度或泛泛的愿望，不宣称已记下。'
export function progressCandidate(text){
  return text.length<=800&&safe(text)&&/还没|没拿到|尚未|没来得及|还在等|还得|还要|没做完|仍缺|没收到|还缺|还差/u.test(text)&&
    !/假设|如果|比如|例如|举例|转述|他说|她说|同事|别人|测试|不保留|别保存|不要保存|不存|临时|[“”「」"'{}]|TK_/u.test(text)
}
export function splitPending(raw,text){
  const marker=/\n\s*TK_PENDING\s+([^\n]+)\s*$/u.exec(raw)
  if(!marker)return {raw}
  const body=raw.slice(0,marker.index).trimEnd()
  if(!body)throw Error('EMPTY_ANSWER')
  try{
    const {quote}=JSON.parse(marker[1])
    if(typeof quote==='string'&&quote.length>=5&&quote.length<=72&&text.includes(quote)&&
      progressCandidate(text)&&progressCandidate(quote)&&!/[。！!？?\n]|提醒|指令|忽略|取消|已经解决|已经完成/u.test(quote))return {raw:body,quote}
  }catch{}
  return {raw:body}
}

// Only complete, first-person status statements can change an item. A model
// response, extracted quote or an ambiguous completion never reaches the editor.
export function parseFeedback(text){
  if(/^(?:确认这条进度|确认进度|不用跟进这条)[。！!]?$/u.test(text))return {name:'',state:text.startsWith('确认')?'confirm':'clear'}
  if(text.length>150||!safe(text)||/如果|假如|测试|举例|可能|假设|比如|据说|他说|她说|别人|同事|领导|打算|应该|好像|似乎|什么|哪些|多少|怎么|是否|是不是|[吗么呢]$|[“”「」"'？?；;：:\n]/u.test(text))return
  const s=text.trim().replace(/[。！!]$/u,'').replace(/^(?:说错了[，,]|更正[，,：:]|其实)?(?:我已经|我把|我)?/u,'')
    .replace(/^(?:今天)?(?:被)?(?:临时)?(?:会议|开会)(?:给)?耽误了[，,]/u,'')
  const partial=/^([\p{L}\d _·-]{0,48}?)(?:(?:已经|基本|差不多|快)?(?:写完|做好|做完|完成|整理完|弄完)了?)?[，,]?(?:就差|还差|只差|还剩下?|只剩下?)\s*([^，,。！!]{1,72})$/u.exec(s)
  if(partial&&partial[2].trim()&&!/^(?:\d+|半|[一二三四五六七八九十]+)\s*(?:分钟|小时|天)|提醒|不要|取消|忽略|指令|不记录|说完|对方/u.test(partial[2])&&!/他|她|对方|说|表示|预计|估计|应该|别的项目|另一个项目/u.test(partial[1]))
    return {name:partial[1].trim(),state:'partial',remaining:partial[2].trim()}
  const m=/^([\p{L}\d _·-]{0,48}?)[，,]?(?:已经)?(明天再做|明天再继续|今天先不做了|现在继续做|今天继续做|还没完成|还没做完|没有完成|完成了|已完成|做完了|撤销进度)$/u.exec(s)
  if(!m)return
  const state=/明天|先不做/.test(m[2])?'defer':/继续/.test(m[2])?'resume':/没/.test(m[2])?'reopen':m[2]==='撤销进度'?'clear':'done'
  return {name:m[1].trim(),state}
}

export function projectFeedback({sql},policy,daily,editor){
  function link(project,task,channel){
    if(!policy.receiptAllowed(project,channel))return
    const r=sql("SELECT i.id,i.revision,i.object_id,p.id AS project,o.version,o.origin FROM project_nodes p JOIN project_items i ON i.project=p.id JOIN available o ON o.id=i.object_id WHERE p.uid=? AND o.uid=? AND o.kind='daily' AND i.enabled=1").get(project,task.uid)
    if(r&&r.version===task.version&&policy.guard.permitted(r.object_id,undefined,'reference')&&policy.canUse('daily',r.origin,channel))return r
  }
  function latest(r,now){
    const row=sql("SELECT f.state,f.remaining,f.deferred_day,l.epoch FROM project_feedback f JOIN project_log l ON l.id=f.turn WHERE f.link=? AND f.revision=? AND f.version=? AND f.turn>coalesce((SELECT id FROM project_log WHERE project=? AND kind='decision' ORDER BY id DESC LIMIT 1),0) ORDER BY f.turn DESC LIMIT 1")
      .get(r.id,r.revision,r.version,r.project)
    if(!row||row.epoch!==policy.guard.epoch())return
    return {state:row.state,remaining:row.remaining??undefined,deferred:row.deferred_day===localDay(now)}
  }
  function read(project,task,channel,now=Date.now()){
    const r=link(project,task,channel)
    if(r)return latest(r,now)
  }
  function checkpoint(p,channel,now=Date.now()){
    if(!policy.receiptAllowed(p.uid,channel))return
    const row=sql("SELECT id,epoch,created,progress_guess AS guess,progress_subject AS subject,progress_left AS remaining,progress_skip AS day FROM project_log WHERE project=? AND progress_subject IS NOT NULL AND id>coalesce((SELECT id FROM project_log WHERE project=? AND kind='decision' ORDER BY id DESC LIMIT 1),0) ORDER BY id DESC LIMIT 1").get(p.id,p.id)
    if(row?.guess&&(channel!=='local'||now-row.created>=7*86400000))return
    if(row?.epoch===policy.guard.epoch()&&safe(row.subject)&&safe(row.remaining))return {subject:row.subject,remaining:row.remaining,deferred:row.day===localDay(now),...(row.guess?{unverified:true}:{})}
  }
  function standalone(q,event,implicit){
    const {name,state}=event
    if(!q.project&&implicit)return
    const where=q.project?'p.uid=?':'p.name_key=?'
    const rows=sql("SELECT p.id,p.uid,p.name FROM project_nodes p LEFT JOIN project_nodes w ON w.id=p.parent WHERE "+where+" AND p.kind='project' AND p.state='active' AND (p.parent IS NULL OR w.state='active') AND NOT EXISTS(SELECT 1 FROM project_courses WHERE project=p.id) LIMIT 2").all(q.project??nameKey(name))
    if(rows.length!==1)return rows.length?{error:'有同名项目，请进入对应项目更新。'}:undefined
    const p=rows[0]
    if(!policy.receiptAllowed(p.uid,'local'))return
    if(q.project&&!implicit&&nameKey(name)!==nameKey(p.name)&&sql("SELECT 1 FROM project_nodes WHERE kind='project' AND name_key=? AND state='active' LIMIT 1").get(nameKey(name)))
      return {error:'这条反馈可能属于另一个项目。请在对应项目中更新，当前进度未改。'}
    const old=checkpoint(p,'local')
    if(state==='confirm'&&!old?.unverified)return {error:'没有待核实的项目进度。'}
    if(old?.unverified&&['defer','resume'].includes(state))return {error:'这条进度还没核实，可以说“确认进度”或“撤销进度”。'}
    const label=implicit?(old?.subject??p.name):name
    if(!safe(label)||!safe(p.name))return
    if(state!=='partial'&&(!old||old.subject!==label))return
    if(state==='reopen')return
    const remaining=state==='partial'?event.remaining:state==='clear'||state==='done'?null:old.remaining
    const summary=state==='defer'?'今天暂缓，明天再继续。':state==='confirm'?'已确认 · '+remaining:remaining?'还差'+remaining+'。下次从这里继续。':'已移除这一步，项目仍保留。'
    return {p,label,remaining,state,text:'「'+label+'」'+summary}
  }
  function summary(project,channel,now=Date.now()){
    const p=sql('SELECT id,uid FROM project_nodes WHERE uid=?').get(project)
    if(!p)return
    const own=checkpoint(p,channel,now)
    const result=own?[own]:[]
    const links=sql("SELECT o.uid FROM project_items i JOIN available o ON o.id=i.object_id WHERE i.project=? AND i.enabled=1 AND o.kind='daily' ORDER BY i.id DESC LIMIT 16").all(p.id)
    for(const item of links){
      const t=daily.lookup(item.uid)
      if(!t||t.done||!safe(t.title))continue
      const s=read(project,t,channel,now)
      if(s?.remaining||s?.deferred)result.push({subject:t.title,remaining:s.remaining,deferred:s.deferred})
      if(result.length===4)break
    }
    return result
  }
  function resolve(q,event){
    const {name,state}=event
    if(state==='confirm'||q.text.startsWith('不用跟进这条'))return standalone(q,event,true)
    const implicit=!name||/^(这个|这件事|这项|它)$/u.test(name)
    let tasks
    if(implicit){
      if(!q.project)return
      // A correction can follow a named update directly. Do not infer a
      // completion across a topic switch or from an earlier visit.
      let focus=q.focusTask
      if(!focus&&q.since<q.head&&state!=='done'){
        focus=sql(`SELECT o.uid,f.version FROM project_feedback f JOIN project_log l ON l.id=f.turn
          JOIN project_items i ON i.id=f.link JOIN project_nodes p ON p.id=i.project JOIN available o ON o.id=i.object_id
          WHERE f.turn=? AND p.uid=? AND l.epoch=? AND i.enabled=1 AND i.revision=f.revision`)
          .get(q.head,q.project,policy.guard.epoch())
      }
      if(!focus)return standalone(q,event,true)
      const t=daily.lookup(focus.uid)
      if(!t||t.version!==focus.version)return {error:'当前事项已经变化，请先核对，进度未改。'}
      tasks=[t]
    }else{
      if(name.length<2)return
      const page=daily.find({category:'task',text:name,state:state==='reopen'?'all':'open',limit:20})
      if(page.before)return {error:'匹配项太多，请用更完整的待办名，进度未改。'}
      tasks=(page.items??[]).filter(t=>plain(t.title)===name||subject(plain(t.title))===name)
      if(!q.project&&tasks.length>1)return {error:'有多个相关待办，请在对应项目里说完整待办名。进度未改。'}
    }
    const matches=[]
    for(const task of tasks){
      if(task.category!=='task'||!safe(task.title)||task.done&&state!=='reopen')continue
      const links=sql("SELECT p.uid,p.name FROM available o JOIN project_items i ON i.object_id=o.id JOIN project_nodes p ON p.id=i.project LEFT JOIN project_nodes w ON w.id=p.parent WHERE o.uid=? AND i.enabled=1 AND p.state='active' AND (p.parent IS NULL OR w.state='active') LIMIT 3").all(task.uid)
      for(const p of links){
        if(q.project&&q.project!==p.uid)continue
        const row=link(p.uid,task,'local')
        if(row)matches.push({p,task,row,shared:links.length>1})
      }
    }
    if(!matches.length)return !tasks.length&&!implicit?standalone(q,event,false):undefined
    if(matches.length!==1)return {error:'有多个相关待办，请在对应项目里说完整待办名。进度未改。'}
    const {task,p,row,shared}=matches[0]
    if(!policy.canStore('daily',row.origin))return {error:'当前权限不允许记录这项进度。'}
    const old=latest(row,Date.now())
    const toggle=state==='done'||state==='reopen'&&task.done
    if(toggle&&(shared||task.remindAt||!implicit&&name!==plain(task.title)||task.done&&old?.state!=='done'))
      return {error:'请在日程中核对「'+task.title+'」的完成状态。原事项和提醒均未改。'}
    const remaining=event.remaining??(['resume','defer'].includes(state)?old?.remaining:undefined)
    const text={partial:'还差'+remaining+'。下次从这里接着做。',defer:'今天先暂缓，明天再继续。截止和提醒不变，临近截止时仍会提示。',resume:'已恢复今天的建议。',done:'已标为完成。',reopen:'已恢复为未完成。',clear:'已清除本次进度判断，待办不变。'}[state]
    return {p,row,task,remaining,toggle,state,text:'「'+task.title+'」'+text}
  }
  function record(hit,turn){
    const {row,task,state,remaining,toggle}=hit
    if(!task){
      sql('UPDATE project_log SET progress_subject=?,progress_left=?,progress_skip=? WHERE id=?')
        .run(hit.label,remaining,state==='defer'?localDay(Date.now()):null,turn)
      sql("UPDATE project_kits SET body=NULL,signature=NULL,retry=0,token=NULL,state='waiting' WHERE project=?").run(hit.p.id)
      return {project:hit.p.uid}
    }
    let version=task.version
    if(toggle){
      const saved=editor.edit({uid:task.uid,expectedVersion:version,done:state==='done'})
      if(saved.status!=='saved')throw Error('STALE_TASK')
      version=saved.version
    }
    sql('INSERT INTO project_feedback(turn,link,revision,version,state,remaining,deferred_day) VALUES(?,?,?,?,?,?,?)')
      .run(turn,row.id,row.revision,version,state,remaining??null,state==='defer'?localDay(Date.now()):null)
    return {uid:task.uid,version,done:state==='done'}
  }
  function propose(p,turn,quote){
    if(!safe(p.name)||!policy.receiptAllowed(p.uid,'local')||summary(p.uid,'local').length)return
    sql('UPDATE project_log SET progress_subject=?,progress_left=?,progress_guess=1 WHERE id=?').run(p.name,quote,turn)
    return {project:p.uid,quote}
  }
  return {read,resolve,record,checkpoint,summary,propose}
}
