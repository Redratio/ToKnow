import {createHash} from 'node:crypto'
import {nameKey} from '../core/index.mjs'
import {eligible} from '../modules/profile-rules.mjs'
import {likelySensitive,recordingIntent} from '../core/privacy.mjs'
import {materialRef} from '../modules/library.mjs'
import {descriptors} from '../modules/visual.mjs'
import {requestedTags} from '../modules/visual-concepts.mjs'

const past=/上次|上回|之前|刚才|昨天|前天|前面|先前|当时|那道|那张|那个|那本|那段|那页|说过|提过|聊过|讲过|还记得|接着|继续|再看|再讲|再解释|上一轮|上轮|last time|earlier|previous|continue/i
const picture=/截图|题图|张图|图里|图上|图中|图片|照片|电路图|原图|图形|image|screenshot/i
const visualPointer=/[那这]张题?图|上次的图|原图|图中|图里|图上/
const book=/教材|课本|书里|原文|那页|这页|这段|那段|这一节|章节|第\s*\d+\s*页|右侧|textbook/i
const fresh=/(别|不|无需|不要|不用|忽略|跳过|忘掉).{0,8}(上次|之前|原话|历史|接续|旧|参考|引用|关联|回顾|带上|沿用|再用|那张图|那道题|教材)|换(一?个)?(话题|主题|问题)|从头来|重新开始|新话题|单独分析|start over/i
const commands=/^(?:\/|保存草稿|存草稿|做备好的题|继续学习[。！!？?]?$|上次怎么判的|给点提示|查原话)|提醒我|添加待办|帮我记下|改期|创建日程/
const omitNotes=/(?:别|不|不用|无需|禁止|忽略|跳过).{0,8}(?:笔记|随手记)/
export const wantsFresh=text=>fresh.test(text)||omitNotes.test(text)
const stop=/上次|上回|之前|昨天|前天|接着|继续|想问|我想|我们|帮我|请你|那个|这道|那道|那张|这张|那本|那段|这段|这页|那页|当时|问题|为什么|怎么|可以|一下|说过|讲过|再讲|再看|解释|刚才|前面|里面|截图|图片|题图|教材|课本|原文|图里|图上|图中|记得|能否|还是|上一轮|的|在|和|吗|了|[，。？、：！\s]/gu
const segmenter=new Intl.Segmenter('zh',{granularity:'word'})
const generic=new Set('the last time previous continue image screenshot earlier 原来 上面 这个 什么 哪个 不是 再次 一个 还有 那个 现在 方块 根据 里面 需要 觉得 确认 讨论 这个 解释 对照 相关'.split(' '))
export function keys(text){
  const words=nameKey(text).replace(stop,' ').match(/[\p{Script=Han}]{2,}|[a-z][a-z0-9_+#-]{2,}/gu)??[]
  const terms=new Set()
  for(const w of words.slice(0,6)){
    if(w.length<=14)terms.add(w)
  }
  for(const w of words.slice(0,6)){
    if(w.length>=4)for(const {segment} of segmenter.segment(w)){
      if(segment.length>=2&&segment.length<=14)terms.add(segment)
    }
  }
  for(const w of words.slice(0,6)){
    if(w.length>=4&&/^\p{Script=Han}/u.test(w)){
      for(let i=0;i<Math.min(w.length-2,5);i++)terms.add(w.slice(i,i+3))
    }
  }
  return [...terms].filter(w=>!generic.has(w)).slice(0,8)
}
const keyFor=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0,20)
const locate=({topic,uid,version,section,offset})=>({topic,uid,version,section,offset})
const plain=s=>s.split('\n请用 read_material 核对所选段落')[0]
function match(terms,user,reply=''){
  const a=nameKey(user),b=nameKey(reply)
  let score=0,word=''
  for(const w of terms){
    const n=a.includes(w)?w.length*3:b.includes(w)?w.length*2:0
    if(n>score){score=n;word=w}
  }
  const extra=word&&terms.some(w=>!word.includes(w)&&!w.includes(word)&&a.includes(w))
  return {score:Math.min(score+(extra?3:0),21),word}
}

// Recency corroborates a weak text match only for an explicit immediate follow-up.
function immediate(store,q,choices){
  if(choices.length!==1||q.topic||q.material||q.previous||q.images?.length||
     !/刚才|上一轮|上轮/.test(q.text)||/昨天|前天|上周|之前|以前/.test(q.text))return false
  const c=choices[0]
  if(!c.previous||c.image||c.material||!c.word||!c.label.includes(c.word))return false
  const age=Date.now()-new Date(c.when).getTime()
  if(!(age>=0&&age<=30*60*1000))return false
  const anchor=q.submitted?.anchor??store.deskState.position().anchor
  return (!anchor||anchor===c.previous)&&store.deskState.recent()[0]?.uid===c.previous
}

// Bounded FTS lookups, never a scan of every transcript or image. A cursor is a hint, not permission.
export function recallDaily(store,original,q){
  const mode=store.deskState.mode()
  if(q.images?.length||mode==='off'||!past.test(q.text)||wantsFresh(q.text)||commands.test(q.text)||q.text.length>600||
    recordingIntent(q.text)!=='normal'||likelySensitive(q.text)||store.access.paused())return
  const choices=[],seen=new Set(),image=picture.test(q.text)||/那张|原图/.test(q.text)
  for(const word of keys(q.text)){
    for(const {uid} of store.search({kind:'turn',text:word,limit:6}).items){
      if(seen.has(uid)||!store.deskState.linked(uid).daily)continue
      seen.add(uid)
      const r=original(uid)
      if(!r?.reusable||store.profile.retiredEvidence(uid)||!r.user.includes(word))continue
      for(const digest of image?r.images:[undefined]){
        choices.push({id:keyFor([uid,'daily',digest]),previous:uid,image,visual:image,digest,
          label:r.user.slice(0,75),word,when:r.recordedAt,reason:(image?'生活图片':'生活对话')+' · '+word})
        if(choices.length===4)return {mode,auto:false,choices}
      }
    }
  }
  if(!choices.length)return
  const precise=image?/快递|取件单|购物小票|外卖订单/.test(choices[0].word):choices[0].word.length>=3
  return {mode,auto:mode!=='ask'&&choices.length===1&&(precise||mode==='smart'&&immediate(store,q,choices)),choices}
}

export function recall(store,original,q,expand=false){
  const {text,topic}=q
  const mode=store.deskState.mode()
  if(!text||text.length>600||store.access.paused()||recordingIntent(text)!=='normal'||likelySensitive(text)||
    wantsFresh(text)||commands.test(text)||q.previous||q.material||q.images?.length)return
  const indirect=mode==='smart'&&/先前|前几|还没说完|说回|回到|回头|当初|提到过|没弄明白的|那(?:个|回|件|次|套|份|种|组|块|条|边|一步|会儿|时候)|它们?|咱们聊|前一阵|上周|earlier|that one/i.test(text)
  const paired=/同一(?:次|轮|组|批)|一起(?:发|传|拍)|另一张/.test(text)&&/图|张|波形|照片/.test(text)
  const reading=book.test(text),history=paired||past.test(text)||indirect||/很久|以前|当初|去年|上个月|前几天/.test(text)
  const visualHint=/图|表格|波形|曲线|折线|那张表|坐标轴|截图|照片|那张/.test(text)
  const semanticHint=history&&requestedTags(text).length>0
  const image=(picture.test(text)||visualHint)&&(history||visualPointer.test(text))
  if(!history&&!reading&&!image)return
  const pos=store.deskState.position()
  const same=topic===pos.topic && (!topic||pos.version===q.version)
  const terms=keys(text)
  const date=/昨天|前天/.test(text)?new Date():null
  if(date)date.setDate(date.getDate()-(text.includes('前天')?2:1))
  const shelf=store.library.forAssistant()
  const choices=[]
  const broaden=expand&&mode==='smart'
  function material(ref){
    const input=materialRef.safeParse(ref)
    if(!input.success||!topic||input.data.topic!==topic)return
    const r=shelf.read(input.data)
    if(!r.quote || !r.current)return
    return {ref:input.data,title:r.title+(r.page?' · 第 '+r.page+' 页':' · '+(r.heading||'第 '+r.section+' 节'))}
  }
  const reader=q.submitted?.reader??(same?pos.reader:undefined)
  let current=reading&&material(reader)
  const direct=/这页|这段|这一节|右侧|当前页|刚才那页/.test(text)
  const page=Number(/第\s*(\d+)\s*页/.exec(text)?.[1])
  if(paired&&!reading&&mode!=='off'&&same&&pos.picture&&!store.deskState.linked(pos.picture,topic).other){
    const r=original(pos.picture)
    if(r?.reusable&&r.images.length>1&&!store.profile.retiredEvidence(pos.picture)&&(!date||new Date(r.recordedAt).toDateString()===date.toDateString())){
      const choices=r.images.slice(0,4).map((digest,i)=>({
        previous:r.uid,image:true,digest,label:'第 '+(i+1)+' 张 · '+(r.user||'题图').slice(0,60),
        reason:'同一轮上传 · 请核对是否同一次实验',when:r.recordedAt,visual:true,id:keyFor([r.uid,null,digest])
      }))
      return {mode,auto:false,visual:true,choices}
    }
  }
  if(!page&&!direct&&(visualHint||semanticHint)&&(reading||mode!=='off')){
    const seen=new Set()
    for(const hit of store.visual.lookup({text,keys:terms,topic})){
      const {uid,digest,ref,reason,prediction}=hit
      if(!visualHint&&!prediction)continue
      if(ref){
        if(date&&!reading)continue
        const m=material(ref)
        if(!m)continue
        choices.push({material:ref,label:m.title,reason,visual:true,prediction})
      }else{
        if(reading||mode==='off'||seen.has(digest)||store.deskState.linked(uid,topic).other)continue
        const r=original(uid)
        if(!r?.reusable||!r.images.includes(digest)||store.profile.retiredEvidence(uid))continue
        if(date&&new Date(r.recordedAt).toDateString()!==date.toDateString())continue
        seen.add(digest)
        choices.push({previous:uid,image:true,digest,label:'题图 · '+(r.user||'图片').slice(0,75),reason,when:r.recordedAt,visual:true,prediction})
      }
      if(choices.length===3)break
    }
    if(choices.length){
      for(const c of choices)c.id=keyFor([c.previous,c.material,c.digest])
      return {mode,auto:false,visual:true,choices}
    }
    if(descriptors(text).length)return
  }
  if(page && (!Number.isSafeInteger(page)||!current))return
  if(page){
    const [found]=shelf.find({topic,uid:reader.uid,page,limit:1}).items??[]
    if(!found)return
    current=material(locate({...found,topic}))
  }
  const needTurn=mode!=='off' && (history||image) && (!reading||image||/回答|原话|聊过|说过|讲过|讨论/.test(text))
  if(needTurn){
    const ids=new Set()
    if(same){
      if(image&&pos.picture)ids.add(pos.picture)
      if(pos.anchor)ids.add(pos.anchor)
    }
    for(const term of terms){
      for(const r of store.search({kind:'turn',text:term,limit:6}).items){
        if(ids.size<26)ids.add(r.uid)
      }
    }
    if(broaden){
      for(const row of store.deskState.related(topic))ids.add(row.uid)
      for(const row of store.deskState.recent().slice(0,12))ids.add(row.uid)
    }
    const ranked=[]
    for(const uid of ids){
      const linked=store.deskState.linked(uid,topic)
      if(linked.other)continue
      const r=original(uid)
      if(!r?.reusable||image&&!r.images.length||store.profile.retiredEvidence(uid))continue
      if(date&&new Date(r.recordedAt).toDateString()!==date.toDateString())continue
      const user=plain(r.user)
      // A repeated unresolved question is not evidence for its own referent.
      if(mode==='smart'&&!image&&nameKey(user)===nameKey(text))continue
      const hit=match(terms,user,r.assistant)
      const pinned=same&&uid===(image?pos.picture:pos.anchor)
      const hint=pinned&&(/上次|上回|刚才|上一轮|接着|继续|那张|那道|那段|再看|再讲|last time|continue/i.test(text)||image&&visualPointer.test(text))
      if(!hit.score&&!hint&&!broaden)continue
      if(mode==='smart'&&!broaden&&!hit.score&&terms.length&&!image)continue
      const score=hit.score+(hint?2:0)
      const source=reading?(direct||page?current:linked.material?material(linked.material):current):undefined
      const label=(image?'题图 · ':'')+(user||'图片').slice(0,75)
      ranked.push({score,word:hit.word,previous:uid,image,material:source?.ref,label,
        when:r.recordedAt,book:source?.title,reason:hit.word?'匹配「'+hit.word+'」':image?'上次的题图':'上次的问答',
        strong:!!(hit.score>=9 || hint && (!terms.length||image&&visualPointer.test(text)||hit.score)) &&
          !(mode==='smart'&&hit.score<9&&terms.length&&(!image||!/(?:上次|刚才)那张题?图/.test(text)))})
    }
    ranked.sort((a,b)=>b.score-a.score)
    const top=ranked[0]
    if(top)choices.push(...(broaden?ranked.slice(0,8):ranked.filter(r=>r.score>=top.score-2).slice(0,3)))
  }
  if(!choices.length&&reading&&topic&&!image){
    const picks=new Map()
    function add(ref,reason,score){
      const found=material(ref)
      if(!found)return
      const id=ref.uid+'/'+ref.section
      if(!picks.has(id)||score>picks.get(id).score)picks.set(id,{label:found.title,material:found.ref,reason,score,strong:score>=9})
    }
    if(current && !page && (direct||!terms.length||/上次|那页|那段/.test(text)))add(current.ref,'上次阅读的位置',direct?40:9)
    if(current && page)add(current.ref,'当前教材指定页',30)
    const exercise=/这道题|这题|本题|当前题/.test(text)
    if(exercise&&!direct&&!page){
      const s=store.conversation().resume({topic})
      if(!s.needsCheck)for(const item of s.sources??[]){
        if(item.role==='nextExercise')add(locate({...item.original,topic}),'本题已核实的依据',32)
      }
    }
    if(!page&&!direct&&!exercise)for(const term of terms.slice(0,5)){
      for(const r of shelf.find({topic,text:term,limit:3}).items??[]){
        const hit=match(terms,r.heading+' '+r.quote)
        if(hit.score)add(locate({...r,topic}),'教材匹配「'+hit.word+'」',hit.score)
      }
    }
    const ranked=[...picks.values()].sort((a,b)=>b.score-a.score)
    choices.push(...ranked.filter(r=>r.score>=ranked[0].score-2).slice(0,3))
  }
  if(!choices.length){
    if(needTurn&&mode==='smart'&&!expand)return {mode,auto:false,choices:[],pending:true}
    return
  }
  for(const c of choices)c.id=keyFor([c.previous,c.material,c.image])
  const pick=choices[0]
  const auto=choices.length===1&&pick.strong&&(!pick.previous||mode==='auto'||mode==='smart')||
    !expand&&!reading&&mode==='smart'&&immediate(store,q,choices)
  return {auto,mode,choices}
}

// Let the existing picker handle ambiguity. A lone common noun is not enough
// to interrupt somebody who did not ask to look up a note.
const filler=new Set('今天 明天 这次 周末 最近 下次 打算 有点 想要 有什么 什么 想法 灵感 建议 帮忙 简短 给我 之前 记下 笔记 随手 随手记 准备 推荐 可以 计划 新意'.split(' '))
export function noteRecall(store,q){
  const {text}=q
  const mode=store.deskState.mode()
  if(mode==='off'||!text||text.length>400||q.previous||q.material||q.images?.length||
    !eligible(text)||wantsFresh(text)||commands.test(text)||store.access.paused()||
    /(?:别|不|不用|无需|禁止).{0,8}(?:查|参考|联想|笔记|随手记)|专心|专注|只回答|只讲|只翻译|提醒我/.test(text))return
  const explicit=/笔记|随手记|记下的|记过的/.test(text)
  if(!explicit&&!/怎么|如何|有没有|有什么|建议|灵感|思路|想法|推荐|出主意/.test(text))return
  const words=keys(text).filter(w=>!filler.has(w))
  const hits=new Map()
  for(const word of words){
    for(const item of store.daily.find({category:'note',text:word,limit:5}).items??[]){
      if(!hits.has(item.uid))hits.set(item.uid,new Set())
      hits.get(item.uid).add(word)
    }
  }
  const choices=[]
  for(const [uid,matched] of hits){
    const unique=[...matched]
    const query=nameKey(text)
    const strong=unique.some(w=>w.length>=4)||unique.some((a,i)=>unique.slice(i+1).some(b=>
      query.indexOf(a)+a.length<=query.lastIndexOf(b)||query.indexOf(b)+b.length<=query.lastIndexOf(a)))
    if(!strong&&!explicit)continue
    const n=store.daily.reusableNote(uid)
    if(!n)continue
    const note={uid,version:n.version,word:unique[0]}
    choices.push({id:keyFor(['note',uid,n.version]),note,strong,label:'随手记 · '+n.title.slice(0,65),reason:'匹配 '+unique.slice(0,2).join('、')})
    if(choices.length===3)break
  }
  if(choices.length)return {mode,notes:true,auto:mode!=='ask'&&choices.length===1&&choices[0].strong,choices}
}

export function preview(plan){
  if(!plan)return {}
  if(plan.pending)return {pending:true,mode:plan.mode}
  const [one]=plan.choices
  const inline=plan.mode==='ask'&&plan.choices.length===1&&one.previous&&!one.image&&!one.material&&!one.visual
  return {auto:plan.auto,mode:plan.mode,...(inline?{inline:true}:{}),...(plan.notes?{notes:true}:{}),choices:plan.choices.map(({id,label,reason,when,book,previous,visual,digest,material,prediction})=>
    ({id,label,reason,when,book,history:!!previous,...(visual?{prediction,preview:previous?{uid:previous,digest}:{ref:material}}:{})}))}
}
