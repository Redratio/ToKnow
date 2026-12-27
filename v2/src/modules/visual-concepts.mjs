import {z} from 'zod'
import {fingerprint} from '../images.mjs'

// Closed vocabulary. A prediction can provide search terms, never instructions or facts.
const concepts={
  电路图:['接线图','线路图','电路原理图'],等效电路:['等效图'],桥式电路:['电桥','桥式'],开关:['闸刀','合闸','断开'],
  电阻:['电阻器'],电容:['电容器'],电感:['线圈'],变压器:[],二极管:[],接地:['地线'],运算放大器:['运放'],
  相量图:['向量图','矢量图'],三相:['三条相线'],相位差:['相位偏移','错开','相位滞后','相位超前'],
  示波器:['示波屏'],正弦波:['正弦曲线','正弦信号'],方波:['矩形波'],三角波:['三角信号'],
  脉冲:['窄脉冲'],阶跃:['跳变'],衰减:['逐渐变小','越来越小','慢慢减小','逐渐减小','越来越低'],
  振荡:['震荡','来回摆动'],双通道:['两路','两个通道','两条波形'],饱和:['削顶'],谐振:['谐振峰'],
  伏安特性:['电压电流关系'],频率响应:['幅频','相频','波特图'],接线实物:['实物接线','接线照片'],
  散点图:['散点'],柱状图:['条形图'],饼图:['扇形图'],流程图:['流程框图'],结构图:['框图'],
  参数表:['参数对照'],比较表:['对比表'],时序图:['时序关系'],手写推导:['手写算式','手写公式'],批注:['圈注','划重点']
}
export const vocabulary=Object.keys(concepts)
const response=z.object({tags:z.array(z.enum(vocabulary)).max(6)}).strict()
export const requestedTags=text=>vocabulary.filter(tag=>[tag,...concepts[tag]].some(w=>text.includes(w))).slice(0,6)

export function conceptIndex({sql,transaction,view},policy,sources){
  const g=policy.guard
  const settings=()=>sql('SELECT enabled,next_at FROM visual_settings WHERE id=1').get()
  function configure(enabled){
    return transaction(()=>{
      if(g.paused())return {}
      if(enabled!==undefined&&!!settings().enabled!==enabled){
        sql('UPDATE visual_settings SET enabled=? WHERE id=1').run(Number(enabled))
        if(!enabled){
          sql('DELETE FROM visual_tags').run()
          sql('UPDATE visual_tasks SET status=0,attempts=0 WHERE status<>-2').run()
        }
        g.bump()
      }
      return {enabled:!!settings().enabled}
    })
  }
  function delay(now=Date.now()){
    if(g.paused())return
    const s=settings()
    if(s.enabled&&sql('SELECT 1 FROM visual_tasks WHERE status=0 AND priority>=2 LIMIT 1').get())return Math.max(0,s.next_at-now)
  }
  function eligible(digest){
    return sources(digest,null,true,true).length>0
  }
  // Reserve before inference across processes and restarts. Never hold a lock during model work.
  async function prepare(infer,budget,now=Date.now,interrupted=()=>false){
    let ticket
    const job=transaction(()=>{
      if(delay(now())!==0||interrupted())return
      const r=sql('SELECT feature,digest FROM visual_tasks t CROSS JOIN visuals v ON v.id=t.feature WHERE status=0 AND priority>=2 ORDER BY priority DESC,feature LIMIT 1').get()
      if(!r)return
      if(!eligible(r.digest)){
        sql('UPDATE visual_tasks SET status=-1 WHERE feature=?').run(r.feature)
        return
      }
      ticket=budget.begin(false)
      sql('UPDATE visual_settings SET next_at=? WHERE id=1').run(now()+(ticket.reason?300000:900000))
      if(ticket.reason)return
      return {...r,epoch:g.epoch()}
    })
    if(!job)return 'skipped'
    const {digest,feature,epoch}=job
    function valid(){
      return !interrupted()&&!g.paused()&&g.epoch()===epoch&&settings().enabled&&
        !!sql('SELECT 1 FROM visual_tasks t JOIN visuals v ON t.feature=v.id WHERE feature=? AND digest=? AND status=0 AND state=1').get(feature,digest)&&eligible(digest)
    }
    let result
    try{
      const bytes=Buffer.from(sql('SELECT bytes FROM images WHERE digest=? UNION ALL SELECT bytes FROM page_images WHERE digest=? LIMIT 1').get(digest,digest).bytes)
      if(fingerprint(bytes)!==digest||!view(valid))return 'stale'
      result=response.parse(await infer(bytes,()=>view(valid)))
    }catch{ /* Bounded retry, never persist model output or errors verbatim. */ }
    finally{ticket.finish(!!result)}
    return transaction(()=>{
      if(!valid())return 'stale'
      if(!result){
        sql('UPDATE visual_tasks SET attempts=attempts+1,status=CASE WHEN attempts>=1 THEN -3 ELSE 0 END WHERE feature=?').run(feature)
        return 'failed'
      }
      for(const tag of new Set(result.tags))sql('INSERT INTO visual_tags VALUES(?,?)').run(tag,feature)
      sql('UPDATE visual_tasks SET status=1 WHERE feature=?').run(feature)
      return 'ready'
    })
  }
  function reject(digest){
    return transaction(()=>{
      if(g.paused()||!settings().enabled||!eligible(digest))return {}
      const id=sql('SELECT id FROM visuals WHERE digest=?').get(digest)?.id
      if(!id)return {}
      sql('DELETE FROM visual_tags WHERE feature=?').run(id)
      sql('UPDATE visual_tasks SET status=-2 WHERE feature=?').run(id)
      return {removed:true}
    })
  }
  function match(text,labels,add){
    const tags=requestedTags(text)
    if(!tags.length||!settings().enabled)return
    const rest=tags.slice(1).map(()=> ' AND EXISTS(SELECT 1 FROM visual_tags x WHERE x.tag=? AND x.feature=t.feature)').join('')
    for(const r of sql('SELECT v.* FROM visual_tags t CROSS JOIN visuals v ON v.id=t.feature WHERE t.tag=?'+rest+' ORDER BY t.feature DESC LIMIT 24').all(...tags)){
      if(labels.every(l=>l==='曲线'||r.labels.includes(l))&&eligible(r.digest))add(r,50+tags.length,'可能相关 · '+tags.join(' · '),true)
    }
  }
  function related(digest,add){
    if(!settings().enabled||!eligible(digest))return
    const tags=sql('SELECT tag FROM visual_tags WHERE feature=(SELECT id FROM visuals WHERE digest=?) LIMIT 6').all(digest)
    const rows=new Map()
    for(const {tag} of tags){
      for(const r of sql('SELECT v.* FROM visual_tags t CROSS JOIN visuals v ON v.id=t.feature WHERE t.tag=? AND v.digest<>? ORDER BY t.feature DESC LIMIT 16').all(tag,digest)){
        if(!rows.has(r.id))rows.set(r.id,{r,common:[]})
        rows.get(r.id).common.push(tag)
      }
    }
    for(const {r,common} of rows.values()){
      if(eligible(r.digest))add(r,40+common.length,'可能相关 · '+common.join(' · '),true)
    }
  }
  return {configure,delay,prepare,match,reject,related}
}
