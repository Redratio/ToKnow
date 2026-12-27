const profileStatus={active:'当前适用',candidate:'待核实，不用于回答',expired:'已过期',overridden:'暂时让位',
  superseded:'已更新',corrected:'已纠正',ended:'已不适用',rejected:'当时记错'}
const profileSource={archived_turn:'对话自述',codex_excerpt:'Codex 短摘',desk_review:'本人在工作区核对'}
const profileRefOf=({scope,facet,layer,version})=>({scope,facet,layer,version})
function profileLinks(reply,r){
  if(r.profileCheck){
    const used=r.profileCheck==='used'
    if(!used||r.refs?.length){
      reply.append(button('查看依据',()=>profileReview(r.refs,used)))
      profileReview(r.refs,used)
    }
    return
  }
  if(r.profileChanges?.length)reply.append(button('档案已更新 · 核对',()=>profileReview(r.profileChanges),'source'))
  if(r.profileRefs?.length)reply.append(button('档案依据 · '+r.profileRefs.length,()=>profileReview(r.profileRefs,true),'source'))
}
function profileLine(r){
  const status=r.overriddenBy?'暂由「'+r.overriddenBy+'」覆盖':profileStatus[r.usage]
  return [r.scope,r.facet,r.layer,status].join(' · ')
}
async function profileReview(refs,used=false){
  if(paused)return
  if(refs?.length===1)return profileDetail(refs[0],null,used)
  const list=node('div','正在核对…','hits')
  open(used?'提供给这段对话的档案':refs?'档案变化':'最近记了什么',list)
  const result=await api('profileReview',{refs})
  if(!list.isConnected)return
  list.replaceChildren()
  if(!result.items?.length){list.textContent='当前没有可核对的记录。';return}
  if(result.items.length===1)return profileDetail(result.items[0],null,used)
  list.append(node('small',used?'这些短句曾提供给模型。无法确定每条对回答的实际影响。':'点一条查看出处、变化或纠正。仅在本机查看。'))
  for(const r of result.items){
    const b=button(r.statement,()=>profileDetail(r,()=>profileReview(refs,used)))
    b.prepend(node('small',profileLine(r)))
    list.append(b)
  }
}
async function profileDetail(selected,back,used=false){
  const ref=profileRefOf(selected)
  const box=node('div','正在核对…','hits')
  open('判断依据',...(back?[button('← 返回',back)]:[]),box)
  const {items}=await api('profileHistory',ref)
  if(!box.isConnected)return
  const r=items?.find(x=>x.version===ref.version&&x.layer===ref.layer)
  if(!r){box.textContent='当前无法核对该版本。';return}
  const date=n=>new Date(n).toLocaleString('zh-CN')
  box.replaceChildren(node('strong',profileLine(r)),node('pre',r.statement),
    node('small',profileSource[r.source]+' · '+date(r.recordedAt)+(r.expires?' · 有效至 '+date(r.expires):'')))
  if(r.qualifier)box.append(node('pre','后来限定了范围 · '+r.qualifier))
  if(used)box.append(node('small','这条记录曾提供给模型，无法确定它对回答的实际影响。'))
  const effects={'回答详略':'回答的篇幅','回答顺序':'讲解的先后顺序','学习方式':'讲解和练习方式','可用时间':'学习时长和日程安排','精力':'学习强度','操作系统':'设备操作建议'}
  if(r.current)box.append(node('small','相关问题中可参考这条记录调整'+(effects[r.facet]??'回答')+'。'+(r.verify?'使用前需核实。':'')+'本次要求优先。'))
  if(['active','candidate','overridden'].includes(r.usage)){
    box.append(button('纠正这条',()=>editProfile(r)))
  }
  if(items.length>1){
    box.append(node('small','同一项的其他记录'))
    for(const other of items)if(other!==r){
      const b=button(other.statement,()=>profileDetail(other,back??(()=>profileDetail(selected,null,used))))
      b.prepend(node('small',date(other.recordedAt)+' · '+other.layer+' · '+profileStatus[other.usage]))
      box.append(b)
    }
  }
}
function editProfile(r){
  const [label,input]=field('写一句新的自述，也可以说「这只适用于电路」。','text','')
  input.maxLength=360
  const error=node('small','','warn')
  const save=button('保存新说法',()=>commit('replace'),'primary')
  const end=button('以前适用，现在不用了',()=>commit('end'))
  const reject=button('这条从一开始就记错了',()=>commit('reject'))
  async function commit(action){
    const text=input.value.trim()
    if(action==='replace'&&!text){input.focus();return}
    for(const b of [end,reject,save])b.disabled=true
    let result
    try{result=await api('profileEdit',{...profileRefOf(r),action,text:action==='replace'?text:undefined})}
    catch{error.textContent='未能核实保存结果，请重新查看。';return}
    finally{for(const b of [end,reject,save])b.disabled=false}
    if(!error.isConnected)return
    if(result.status!=='saved'){
      error.textContent=({conflict:'这条已变化，请重新核对。',different_scope:'没改动。新说法需要与原记录的范围、主题和时段一致。也可关闭后直接在对话里说明。',unchanged:'和原记录一样。',busy:'请等当前回答结束。'})[result.status]??'当前无法安全更新，未保存。'
      return
    }
    const a=result.active
    open('已纠正',node('p',a?a.scope+' · 目前参考「'+a.statement+'」'+(a.qualifier?'，限定为「'+a.qualifier+'」':''):'这个范围目前没有生效的同项记录。'),
      node('small','保留历史依据。下次发送给模型时重新建立上下文，旧对话仍可查阅。'),
      button('查看变化',()=>profileDetail({...r,version:r.version+1},()=>profileReview())),button('继续对话',()=>modal.close(),'primary'))
  }
  open('纠正记录',node('small',profileLine(r)),node('pre',r.statement),label,save,error,end,reject)
  input.focus()
}
