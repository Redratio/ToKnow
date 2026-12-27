import {terms} from '../core/index.mjs'
import {containsSecret,likelySensitive,recordingIntent} from '../core/privacy.mjs'
import {fingerprint} from '../images.mjs'
import {conceptIndex} from './visual-concepts.mjs'

const safe=s=>!containsSecret(s)&&!likelySensitive(s)&&recordingIntent(s)==='normal'
const aliases=[['红色',/红/],['蓝色',/蓝/],['绿色',/绿/],['黄色',/黄/],['表格',/表格|网格|表里|那张表|数据表/],
  ['曲线',/曲线|折线|波形|波浪线/],['横版',/横版|横向|横着/],['竖版',/竖版|竖着/],['交叉线',/坐标轴|十字线|横竖线/]]
export const descriptors=text=>aliases.filter(([,re])=>re.test(text)).map(([word])=>word)
const quote=w=>'"'+terms(w).replaceAll('"','""')+'"'

// Eight interleaved difference hashes shortlist similar layouts. Compare actual ink
// densities and colour afterwards, since blank margins often collide.
function bands(s){
  return Array.from({length:8},(_,i)=>{
    let code=i
    for(let j=i;j<128;j+=8){
      const k=(j*17+(j>>3))%64
      code=code*2+Number(s[k]>s[(k+(j<64?1:8))%64]+3)
    }
    return code
  })
}
function distance(a,b){
  let n=0
  for(let i=0;i<64;i++)n+=Math.abs(a[i]-b[i])
  return n/64+Math.abs(a[64]-b[64])+Math.abs(a[65]-b[65])+Math.abs(a[66]-b[66])+Math.abs(a[67]-b[67])
}

export function visualIndex({sql,view,transaction},policy){
  const g=policy.guard
  const concepts=conceptIndex({sql,view,transaction},policy,sources)
  function sources(digest,topic,first=false,external=false){
    const hits=[]
    for(const r of sql("SELECT o.id,o.uid,t.user_text,t.assistant_text FROM transcript_images i CROSS JOIN transcripts t ON t.source_id=i.source_id CROSS JOIN available o ON o.origin=i.source_id AND o.kind='turn' WHERE i.digest=? AND t.daily_only=0 AND NOT EXISTS(SELECT 1 FROM excluded_threads WHERE id=t.conversation_id) LIMIT 24").all(digest)){
      if((g.level(r.id)??'ordinary')!=='ordinary'||!policy.receiptAllowed(r.uid,'local')||!safe(r.user_text)||!safe(r.assistant_text))continue
      if(external&&(!policy.receiptAllowed(r.uid,'external')||!sql("SELECT 1 FROM transcripts t JOIN objects o ON o.kind='turn' AND o.origin=t.source_id, json_each(t.messages) m, json_each(m.value,'$.parts') p WHERE o.id=? AND json_extract(m.value,'$.role')='user' AND json_extract(p.value,'$.type')='image' AND json_extract(p.value,'$.digest')=?").get(r.id,digest)))continue
      hits.push({uid:r.uid,digest})
      if(first)return hits
    }
    if(first||topic){
      for(const r of sql("SELECT o.id,o.uid,o.version,p.page FROM book_pages p CROSS JOIN available o ON o.id=p.book AND o.version=p.edition JOIN books b ON b.object_id=p.book AND b.version=p.edition WHERE p.image=? AND b.shared=1 LIMIT 24").all(digest)){
        if(!g.permitted(r.id,undefined,'reference')||!policy.projectBook(r.uid))continue
        if(external&&(g.level(r.id)??'ordinary')!=='ordinary')continue
        if(first)return [r]
        const part=sql("SELECT ordinal FROM book_sections s JOIN book_topics t USING(object_id,version) WHERE object_id=? AND version=? AND page=? AND topic=? ORDER BY ordinal LIMIT 1").get(r.id,r.version,r.page,topic)
        if(part)hits.push({ref:{uid:r.uid,version:r.version,section:part.ordinal,topic},page:r.page})
      }
    }
    return hits
  }
  const pending=()=>!g.paused()&&!!sql('SELECT 1 FROM visuals WHERE state=0 LIMIT 1').get()
  async function prepare(analyze){
    const job=view(()=>{
      if(g.paused())return
      const r=sql('SELECT id,digest FROM visuals WHERE state=0 ORDER BY id LIMIT 1').get()
      if(!r)return
      r.epoch=g.epoch()
      if(sources(r.digest,null,true).length){
        const row=sql('SELECT bytes FROM images WHERE digest=? UNION ALL SELECT bytes FROM page_images WHERE digest=? LIMIT 1').get(r.digest,r.digest)
        if(row)r.bytes=Buffer.from(row.bytes)
      }
      return r
    })
    if(!job)return 'empty'
    const {id,digest,bytes,epoch}=job
    let result
    if(bytes&&fingerprint(bytes)===digest){
      try{result=await analyze(bytes)}catch{ /* Skip damaged files without blocking the queue. */ }
    }
    return transaction(()=>{
      if(g.paused()||g.epoch()!==epoch||!sql('SELECT 1 FROM visuals WHERE id=? AND digest=? AND state=0').get(id,digest))return 'stale'
      if(!result||!safe(result.text)||!sources(digest,null,true).length){
        sql('UPDATE visuals SET state=? WHERE id=?').run(!bytes?-1:-2,id)
        return 'skipped'
      }
      const {signature,labels,text}=result
      sql('UPDATE visuals SET state=1,signature=?,labels=? WHERE id=?').run(signature,labels.join(' · '),id)
      for(const bucket of bands(signature))sql('INSERT INTO visual_bands VALUES(?,?)').run(bucket,id)
      sql('INSERT INTO visual_words(rowid,words) VALUES(?,?)').run(id,terms(labels.join(' ')+' '+text))
      return 'ready'
    })
  }
  function lookup({text='',keys=[],topic,digest,signature}){
    return view(()=>{
      if(g.paused()||!safe(text))return []
      const found=new Map(),hitsFromTurn=[]
      function add(r,score,reason,predicted=false){
        if(!found.has(r.id)||found.get(r.id).score<score)found.set(r.id,{...r,score,reason,predicted})
      }
      if(digest){
        const exact=sql('SELECT * FROM visuals WHERE digest=? AND state>=0').get(digest)
        if(exact)add(exact,100,'相同原图')
        if(exact){
          concepts.related(digest,add)
          for(const row of sources(digest)){
            for(const r of sql("SELECT v.* FROM objects o JOIN transcript_images i ON o.origin=i.source_id JOIN visuals v ON v.digest=i.digest WHERE o.uid=? AND o.kind='turn' AND i.digest<>? AND v.state=1 LIMIT 8").all(row.uid,digest)){
              hitsFromTurn.push({uid:row.uid,digest:r.digest,score:95,reason:'同一轮上传'})
            }
          }
        }
        if(signature)for(const bucket of bands(signature)){
          for(const r of sql('SELECT v.* FROM visual_bands b CROSS JOIN visuals v ON v.id=b.feature WHERE b.bucket=? ORDER BY b.feature DESC LIMIT 64').all(bucket)){
            const delta=distance(signature,r.signature)
            if(delta<=12)add(r,90-delta,'构图相似')
          }
        }
      }else{
        const labels=descriptors(text)
        concepts.match(text,labels,add)
        const shape=labels.map(quote).join(' AND ')
        const tokens=new Set([...(text.match(/[a-z0-9]{3,}/gi)??[]).map(w=>w.toLowerCase()),...keys])
        const probes=[...tokens].filter(k=>k.length>=2&&/^[\p{L}\p{N}]+$/u.test(k)&&!labels.includes(k)).slice(0,6)
          .map(k=>[[shape,quote(k)].filter(Boolean).join(' AND '),20+Math.min(12,k.length),'图中文字匹配'])
        if(labels.length)probes.unshift([shape,10+labels.length,'外观匹配'])
        const order=/很久|以前|早期|最早|当初|去年/.test(text)?'ASC':'DESC'
        for(const [query,score,reason] of probes){
          for(const r of sql('SELECT v.* FROM visual_words f CROSS JOIN visuals v ON v.id=f.rowid WHERE visual_words MATCH ? ORDER BY f.rowid '+order+' LIMIT 20').all(query)){
            if(labels.every(l=>r.labels.includes(l)))add(r,score,reason)
          }
        }
      }
      const hits=[]
      for(const r of [...found.values()].sort((a,b)=>b.score-a.score).slice(0,24)){
        for(const source of sources(r.digest,topic,false,r.predicted))hits.push({...source,reason:[r.reason,r.labels].filter(Boolean).join(' · '),score:r.score,...(r.predicted?{prediction:r.digest}:{})})
      }
      if(!hitsFromTurn.length)return hits
      const seen=new Set()
      return [...hits,...hitsFromTurn].sort((a,b)=>b.score-a.score).filter(hit=>{
        if(!hit.uid)return true
        const key=hit.uid+hit.digest
        if(seen.has(key))return false
        seen.add(key)
        return true
      })
    })
  }
  function rebuild(){
    return transaction(()=>{
      if(g.paused())return false
      sql("INSERT INTO visual_words(visual_words) VALUES('delete-all')").run()
      sql('DELETE FROM visual_bands').run()
      sql('UPDATE visuals SET state=0,signature=NULL,labels=NULL').run()
      return true
    })
  }
  return {pending,prepare,lookup,rebuild,concepts}
}
