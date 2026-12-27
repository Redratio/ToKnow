import {z} from 'zod'

const dayText=z.string().date()
const datePart='(今天|明天|后天|\\d{4}-\\d{2}-\\d{2})'
const show=new RegExp('^'+datePart+'(?:的|有什么|有啥|有哪些|还有哪些|还有什么)?(?:安排|日程|待办)(?:有哪些|有什么)?$','u')
const move=new RegExp('^第?(\\d{1,4})项(?:改到|挪到|移到)'+datePart+'$','u')
const complete=/^完成第?(\d{1,4})项$/u
function dayOf(value) {
  const offset=['今天','明天','后天'].indexOf(value)
  if(offset<0) return dayText.safeParse(value).success?value:null
  const d=new Date(Date.now())
  d.setDate(d.getDate()+offset)
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
}
// Preserve the entered calendar date and offset; never turn a date into midnight.
export function displayDate(value) {
  return value.replace('T',' ').replace(/:00(Z|[+-]\d\d:\d\d)$/u,' $1')
    .replace(/(\d)(Z|[+-]\d\d:\d\d)$/u,'$1 $2').replace(/Z$/u,'UTC')
}
const titleOf=item=>item.title.replace(/[\p{Cc}\u2028-\u202e\u2066-\u2069]/gu,' ')
export function agendaLine(item,day) {
  const {due,remindAt,reminder}=item
  const events=[]
  function add(when,label) {
    if(!when) return
    const same=when.slice(0,10)===day
    const time=when.slice(11,16)
    const printed=same&&!time?'当日截止，未定时刻':
      [same?'':when.slice(0,10),time,label].filter(Boolean).join(' ')
    events.push({printed,key:same?time||'25':'26'})
  }
  const status=reminder?.sent!=null?(reminder.delivery==='center'?'仅发通知中心':'已发提醒'):
    reminder?.failures?'提醒待重试':item.adaptive?'有空才弹窗':'提醒'
  if(due && due===remindAt) add(due,'截止并'+status)
  else {add(due,'截止');add(remindAt,status)}
  events.sort((a,b)=>a.key.localeCompare(b.key))
  return {item,key:events[0].key,text:titleOf(item)+' · '+events.map(e=>e.printed).join('，')}
}

// Numbers are scoped to the last displayed list. No implicit retargeting after
// an edit in another window. Only explicit, self-contained shortcuts stay local.
export function agendaShortcuts(store,confirm,active,notify) {
  let visible,undo
  function clear(){visible=undo=undefined}
  function valid(context) {
    return context && context.epoch===store.access.epoch() && Date.now()<context.expires
  }
  async function handle(input) {
    const s=input.trim().replace(/[。？！!?]$/u,'')
    const request=show.exec(s)
    if(request) {
      clear()
      const day=dayOf(request[1])
      if(!day) return '日期无效，请核对年月日。'
      const {items}=store.localDaily.agenda(day)
      if(!items) return '当前无法读取日程。'
      if(!items.length) return day+' 没有安排在这天的未完成待办或提醒。'
      const rows=items.map(item=>agendaLine(item,day)).sort((a,b)=>a.key.localeCompare(b.key))
      visible={rows,epoch:store.access.epoch(),expires:Date.now()+10*60000}
      return [day+' · 未完成 '+rows.length+' 项',...rows.map((r,i)=>(i+1)+'. '+r.text),
        '可以说“完成第1项”或“第1项改到明天”。'].join('\n')
    }
    const done=complete.exec(s),change=move.exec(s)
    const revert=s==='撤销刚才的日程修改'
    if(!done && !change && !revert) {clear();return}
    if(!revert && !visible) return
    const context=revert?undo:visible
    if(!valid(context)) {clear();return '这份日程操作已过期，请重新查看日程。'}
    const item=revert?undo.item:visible.rows[Number((done??change)[1])-1]?.item
    if(!item) return '没有这个编号，请核对刚才的日程。'
    const previous=store.localDaily.lookup(item.uid)
    if(previous?.version!==item.version) {clear();return '该事项已变化，请重新查看日程。'}
    let patch=revert?undo.patch:{done:true}
    if(change) {
      const day=dayOf(change[2])
      if(!day) return '日期无效，请核对年月日。'
      if(item.remindAt && item.due && item.due!==item.remindAt)
        return '提醒和截止时间不同。请说出事项名称，以及只改截止时间还是一起改提醒。'
      const value=item.due??item.remindAt
      const moved=day+value.slice(10)
      if(value===moved) return '已经安排在这一天。'
      patch={...(item.due?{due:moved}:{}),...(item.remindAt?{remindAt:moved}:{})}
    }
    if(patch.remindAt && Date.parse(patch.remindAt)<=Date.now())
      return '目标提醒时间已过，未修改。请另选未来时间。'
    const edit={uid:item.uid,expectedVersion:item.version,...patch}
    if(!confirm || await confirm({action:'edit_daily',previous,...edit})!==true) return '未修改。'
    if(!active() || !valid(context)) {clear();return '权限或会话已变化，未修改。'}
    const saved=store.localDaily.edit(edit)
    clear()
    if(saved.status!=='saved') return '未修改，请重新查看日程。'
    if(!revert) undo={item:{uid:item.uid,version:saved.version},epoch:context.epoch,
      expires:Date.now()+10*60000,patch:done?{done:false}:{due:item.due,remindAt:item.remindAt}}
    let response=titleOf(previous)+' · '+(revert?'已撤销刚才的修改':done?'已完成':'已改到 '+displayDate(patch.due??patch.remindAt))
    if(previous.remindAt || saved.remindAt) {
      const result=await notify(saved)
      if(saved.remindAt) response+=result.background==='running'?'，提醒已排入后台':'，提醒已保存但后台未启动'
      else if(done) response+='，已取消提醒，重新打开不会恢复提醒'
    }
    return response+(revert?'':'。可说“撤销刚才的日程修改”。')
  }
  return {handle,clear}
}
