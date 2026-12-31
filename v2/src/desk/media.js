// A pending selection belongs only to this tab. A turn gets a snapshot on Send.
let pictures=[],citation,loadingImages=false
const hasAttachments=()=>!!(pictures.length||citation||loadingImages||previousTurn)
const locator=({topic,uid,version,section,offset})=>({topic,uid,version,section,offset})
const attachmentPayload=()=>({images:pictures.map(p=>p.url),material:citation?locator(citation):undefined,previous:previousTurn?.uid})
function picture(url){
  const img=node('img')
  img.src=url;img.alt='图片'
  return img
}
function thumbnail(url){
  const b=button('',()=>open('查看图片',picture(url)),'thumb')
  b.append(picture(url))
  return b
}
async function previewImage(target,query){
  const r=await api('thumbnail',query).catch(()=>null)
  if(r?.url&&target.isConnected){
    const img=picture(r.url)
    img.className='matchPreview'
    target.prepend(img)
  }
}
function rejectButton(group,candidate,digest){
  const undo=button('这张图分类有误，移除它的模型标签',async()=>{
    const r=await api('rejectVisual',{digest})
    if(r.removed){candidate.remove();undo.replaceWith(node('small','已移除，保留原图和本机外观检索。'));suggest()}
  })
  group.append(undo)
}
async function similar(p){
  if(paused||busy||modal.open)return
  const hits=node('div','正在本机比对…','hits')
  open('找相似图',hits)
  const r=await api('similar',{url:p.url,topic:study?.topic}).catch(()=>null)
  if(!hits.isConnected)return
  hits.replaceChildren()
  if(!r?.items?.length)hits.textContent=!r?.items?'本次未完成比对。':r.pending?'暂时没找到，还有图片等待闲时处理。':'没有找到相似的题图或当前课程页图。'
  for(const h of r?.items??[]){
    const b=button(h.label,async()=>{
      if(h.ref){modal.close();return readSection(h.ref)}
      const old=await api('read',{uid:h.uid})
      const img=await api('image',{uid:h.uid,digest:h.digest})
      if(!img.url||!old.images?.includes(h.digest)){b.textContent='原图当前不可用';return}
      const body=[button('← 返回结果',()=>open('找相似图',hits)),picture(img.url),node('pre',old.user),node('pre',old.assistant)]
      if(old.reusable)body.push(button('移除比对图，带上这轮问答和全部题图',()=>{
        pictures=pictures.filter(item=>item!==p)
        modal.close();selectPrevious(old);changed()
      }))
      open('原始题图',...body)
    })
    b.prepend(node('small',h.reason+(h.when?' · '+new Date(h.when).toLocaleDateString('zh-CN'):'')))
    hits.append(b)
    previewImage(b,h.ref?{ref:h.ref}:{uid:h.uid,digest:h.digest})
    if(h.prediction)rejectButton(hits,b,h.prediction)
  }
}
function showSent(block){
  if(!block)return
  const strip=node('div',null,'strip')
  for(const p of pictures)strip.append(thumbnail(p.url))
  if(citation)sourceLinks(strip,[citation])
  if(previousTurn)strip.append(node('small','已带上所选的上一轮'))
  block.prepend(strip)
}
function drawTray(){
  const tray=$('tray')
  tray.replaceChildren()
  if(review){
    for(const p of pictures)tray.append(thumbnail(p.url))
    if(citation)sourceLinks(tray,[citation])
    updateButtons()
    return
  }
  for(const [i,p] of pictures.entries()){
    const remove=button('×',()=>{if(!busy){pictures.splice(i,1);drawTray();changed()}})
    remove.setAttribute('aria-label','移除图片 '+(i+1))
    const cell=node('span')
    cell.append(thumbnail(p.url),remove);tray.append(cell)
  }
  if(pictures.length&&!paused&&!busy&&!loadingImages)tray.append(button(pictures.length>1?'用最后一张找相似图':'找相似图',()=>similar(pictures.at(-1))))
  if(citation)tray.append(button('引用 · '+labelOf(citation)+' ×',()=>{if(!busy){citation=null;drawTray();changed()}}))
  if(previousTurn)tray.append(button('附上这轮原话'+(previousTurn.images.length?'和图片':'')+' ×',()=>{if(!busy){previousTurn=null;drawTray()}}))
  if(hasAttachments())tray.append(node('small',loadingImages?'读取中…':demo?'仅本机预览':paused?'发送给模型 · 停记中':'发送给模型并记录 · 请先遮挡隐私'))
  suggest()
  updateButtons()
}
function clearAttachments(){pictures=[];citation=null;previousTurn=null;drawTray()}
async function attach(files){
  if(review)return notice('当前只读，未导入。')
  if(busy||loadingImages||restoring||!ready&&!paused||modal.open||$('globalHelper')||!files.length)return
  if(files.some(f=>/\.(pdf|txt|md)$/i.test(f.name))){
    if(files.length!==1)return notice('每次导入一本教材，图片请单独发送。')
    return importBook(files[0])
  }
  const epoch=privacyGeneration
  const all=[...pictures,...files]
  if(all.length>4||all.reduce((n,p)=>n+p.size,0)>32*1024*1024)return notice('每次最多 4 张，合计不超过 32 MB。')
  loadingImages=true;drawTray()
  try{
    const fresh=[]
    for(const file of files){
      if(!/^image\/(png|jpeg|webp|gif)$/.test(file.type)||file.size>16*1024*1024)throw Error()
      const url=await new Promise((ok,fail)=>{
        const reader=new FileReader()
        reader.onload=()=>ok(reader.result);reader.onerror=fail;reader.readAsDataURL(file)
      })
      await picture(url).decode()
      fresh.push({url,size:file.size})
    }
    if(epoch!==privacyGeneration)return
    pictures.push(...fresh);notice();text.focus();changed()
  }catch{notice('未添加。请选择有效的 PNG、JPEG、WebP 或 GIF，单张不超过 16 MB。')}
  finally{loadingImages=false;drawTray();if(dirty)flushDesk()}
}
$('attach').onclick=()=>$('files').click()
$('files').onchange=e=>{attach([...e.target.files]);e.target.value=''}
document.addEventListener('paste',e=>{
  if(!modal.open&&!$('globalHelper')&&e.clipboardData.files.length){e.preventDefault();attach([...e.clipboardData.files])}
})
document.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()})
document.addEventListener('drop',e=>{
  if(e.dataTransfer.files.length){e.preventDefault();attach([...e.dataTransfer.files])}
})

const panel=$('reader'),pages=$('pages')
let generation=0,pdf,docHash
function labelOf(r){return r.title+(r.page?' · 第 '+r.page+' 页':' · '+(r.heading||'第 '+r.section+' 节'))}
function sourceLinks(box,sources){
  if(!sources?.length)return
  const seen=new Set()
  for(const r of sources){
    const key=JSON.stringify(locator(r))
    if(seen.has(key))continue
    seen.add(key)
    box.append(button('查看原文 · '+labelOf(r),()=>readSection(r),'source'))
  }
}
function publicLinks(box,sources){
  if(!sources?.length)return
  const list=node('details')
  list.append(node('summary','公开资料 · '+sources.length))
  for(const s of sources){
    const link=node('a',s.title)
    link.href=s.url;link.target='_blank';link.rel='noopener noreferrer'
    const state=s.usable?'原文已定位':s.issue==='excerpt'?'仅摘要':s.tier==='reference'?'教学参考':'待核对'
    list.append(node('small',[state,s.host,s.checked].join(' · ')),link,node('p',[s.locator,s.finding].filter(Boolean).join(' · ')))
  }
  box.append(list)
}
function foldReader(){
  panel.hidden=true;document.body.classList.remove('reading')
  changed()
  text.focus()
}
function resetReader(){
  readingRef=undefined
  generation++;foldReader();pages.replaceChildren()
  pdf?.destroy();pdf=docHash=null
  citation=null;drawTray()
}
function reveal(){
  panel.hidden=false;document.body.classList.add('reading')
  panel.scrollTop=0
  return ++generation
}
$('fold').onclick=foldReader
$('books').onclick=()=>{
  if(!panel.hidden)return foldReader()
  if(!pages.childElementCount)return readingRef?readSection(readingRef):browse()
  panel.hidden=false;document.body.classList.add('reading')
  changed()
}
$('shelf').onclick=()=>browse()
function pickBook(){
  if(review)return
  const file=node('input')
  file.type='file';file.accept='.pdf,.md,.txt'
  file.onchange=()=>{if(file.files.length)importBook(file.files[0])}
  file.click()
}
function startBook(ref){
  if(busy||paused||study)return
  return ask('我想学习'+ref.topic,false,ref)
}
async function importBook(file){
  if(!file||busy||paused||modal.open)return notice('请在恢复记录、结束当前操作后再导入。')
  if(!file.size||file.size>128*1024*1024)return notice('请选择不超过 128 MB 的非空教材。')
  const {topic:current,version}=study??{}
  const [label,input]=field('学习主题','text',file.name.replace(/\.[^.]+$/,''))
  input.maxLength=120
  const permissions=node('select')
  permissions.setAttribute('aria-label','教材使用范围')
  permissions.append(new Option('仅本机阅读','local'))
  if(!demo||current)permissions.append(new Option(current?'允许模型按需读取书名、来源和文字摘录':'导入并备课 · 允许摘录和主题联网','share'))
  const submit=button('导入并打开',async()=>{
    if(busy||paused||study?.topic!==current||study?.version!==version)return
    const topic=current??input.value.trim()
    if(!topic||topic.length>120){input.focus();return}
    const meta={topic,version,name:file.name,share:permissions.value==='share'}
    modal.close()
    notice('正在本机整理教材…')
    try{
      const res=await fetch('/importBook',{method:'POST',body:file,headers:{
        Authorization:'Bearer '+key,'Content-Type':'application/octet-stream','X-Book':encodeURIComponent(JSON.stringify(meta))}})
      const r=await res.json()
      if(paused||study?.topic!==current||study?.version!==version||modal.open||busy||text.value.trim())return
      if(!['saved','duplicate'].includes(r.status)){
        notice(({private_topic:'请改用简短的公开学习主题，或选择仅本机阅读。',PDF_READER_MISSING:'本机缺少 PDF 读取组件，可先导入 TXT 或 Markdown。',
          NO_TEXT_LAYER:'未找到可读文字，请选择有文字层的 PDF。',conflict:'已有同名教材，保留了原版本。',
          stale:'进度或权限已变化，请重新选择教材。',busy:'正在处理其他内容，请稍后重试。',skipped:'当前权限或内容不允许导入。'})[r.status]||
          '未导入。请检查 PDF 是否可以打开，文本是否为 UTF-8。')
        return
      }
      notice(r.status==='saved'?'已导入 '+r.sections+' 段':'已打开现有教材，未重复导入。')
      const ref={topic,uid:r.uid,version:r.version,section:1}
      await readSection(ref)
      if(!current&&meta.share&&readingRef?.uid===ref.uid)await startBook(ref)
    }catch{notice('连接中断，请先在教材目录核对是否已导入。')}
  },'primary')
  permissions.onchange=()=>{submit.textContent=!current&&permissions.value==='share'?'导入并备课':'导入并打开'}
  open('导入教材',node('strong',file.name),current?node('p','用于「'+current+'」'):label,
    node('small','原件存入个人库，完整换机会携带。'+(current?'':'备课会允许模型按需读取书名、来源和文字摘录。联网查询只用上方主题，请去掉个人信息。')),permissions,submit)
}
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!e.isComposing&&!e.defaultPrevented&&!panel.hidden&&!document.querySelector('dialog[open]'))foldReader()
})
function browse(uid,title){
  if(paused)return
  const topic=study?.topic??readingRef?.topic
  if(!topic)return pickBook()
  if(study){readingRef=undefined;changed()}
  reveal()
  const input=node('input'),hits=node('div',null,'hits')
  input.type='search';input.placeholder=uid?'在本书中查找':'搜索当前课程教材'
  input.setAttribute('aria-label',input.placeholder);input.maxLength=180
  pages.replaceChildren()
  if(uid)pages.append(button('← 全部教材',()=>browse()),node('strong',title))
  else if(!review)pages.append(button('导入教材',pickBook))
  pages.append(input,hits)
  async function run(cursor={},id=++generation){
    const term=input.value.trim()
    const r=await api('materials',{topic,uid,text:term||undefined,limit:8,...cursor}).catch(()=>null)
    if(id!==generation)return
    hits.replaceChildren()
    for(const item of r?.items??[]){
      const b=item.section?button(labelOf(item),()=>readSection({...item,topic})):button(item.title,()=>browse(item.uid,item.title))
      if(item.quote)b.append(node('small',item.quote))
      hits.append(b)
      if(item.visual)previewImage(b,{ref:locator({...item,topic})})
    }
    if(r?.after||r?.before)hits.append(button('查看更多',()=>run({after:r.after??undefined,before:r.before??undefined})))
    if(!hits.childElementCount)hits.textContent=!r?'查询未完成，请检查关键词。':term?'没有找到对应段落。':review?'没有可查看的教材。':'可直接拖入 PDF、Markdown 或 TXT，默认仅本机阅读。'
  }
  let timer
  input.oninput=()=>{
    clearTimeout(timer)
    const id=++generation
    timer=setTimeout(()=>{if(id===generation)run({},id)},240)
  }
  run();input.focus()
}
async function readSection(target){
  if(paused)return
  const id=reveal(),ref=locator(target)
  pages.textContent='正在定位…'
  const r=await api('material',ref).catch(()=>null)
  if(id!==generation)return
  if(!r?.quote){pages.textContent='原文当前不可用，请从目录重新选择。';return}
  const item={...r,topic:ref.topic}
  readingRef=locator(item);changed();suggest()
  const body=node('pre'),controls=node('div',null,'controls'),surface=node('div')
  if(target.length){
    const mark=node('mark',r.quote.slice(0,target.length))
    body.append(mark,r.quote.slice(target.length))
  }else body.textContent=r.quote
  const heading=node('div',null,'agendaHead')
  heading.append(node('h3',r.heading||r.title))
  pages.replaceChildren(node('small',[r.source,r.edition||'版本 '+r.version,!r.current?'历史版本':'',r.page?'第 '+r.page+' 页':''].filter(Boolean).join(' · ')),
    heading,surface,body,controls)
  if(review)heading.append(node('small','只读'))
  else if(r.canQuote&&study?.topic===ref.topic)heading.append(button('引用提问',()=>{
    if(busy)return
    citation=item;drawTray();changed()
    if(matchMedia('(max-width:740px)').matches)foldReader()
    text.focus()
  },'primary'))
  else if(!study&&r.canQuote&&!demo)heading.append(button('按主题联网备课',()=>startBook(ref)))
  else if(!study&&r.current&&r.fileHash&&!demo)heading.append(button('用这本书备课',async()=>{
    if(busy||paused||!await confirmAction('允许读取本版摘录？',
      '允许模型今后按需读取「'+r.title+'」本版的书名、来源和文字摘录，并按「'+ref.topic+'」联网查公开资料。原文件和整页图片留在本机。','允许并备课'))return
    const res=await api('allowExcerpts',ref)
    if(res.status!=='saved')return notice('未授权。请核对公开主题、教材版本与权限。')
    await readSection(ref)
    await startBook(ref)
  }))
  else heading.append(node('small','仅本机阅读'))
  if(r.offset>0&&target.offset!=null)controls.append(button('本节开头',()=>readSection({...ref,offset:undefined})))
  if(r.section>1)controls.append(button('上一节',()=>readSection({...ref,section:r.section-1,offset:undefined})))
  if(r.nextOffset!=null)controls.append(button('继续阅读',()=>readSection({...ref,offset:r.nextOffset})))
  else if(r.nextSection)controls.append(button('下一节',()=>readSection({...ref,section:r.nextSection,offset:undefined})))
  if(!r.page)return
  surface.onclick=e=>{
    if(!e.target.matches('canvas,img'))return
    open(labelOf(r),picture(e.target.src||e.target.toDataURL()))
  }
  if(r.sharePages){
    const img=await api('figure',ref).catch(()=>null)
    if(id!==generation)return
    if(img?.url){surface.append(picture(img.url));return}
  }
  if(!r.fileHash)return
  const file=node('input'),hint=node('small','仅在此窗口核对原件，不上传。')
  file.type='file';file.accept='.pdf';file.hidden=true
  surface.append(button('定位 PDF 原页',()=>file.click()),file,hint)
  async function render(selected){
    try{
      hint.textContent='正在读取原页…'
      if(selected){
        if(selected.size>128*1024*1024){hint.textContent='文件超过教材导入上限，请重选原件。';return}
        const data=new Uint8Array(await selected.arrayBuffer())
        const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),n=>n.toString(16).padStart(2,'0')).join('')
        if(id!==generation)return
        if(digest!==r.fileHash){hint.textContent='文件与这一版不符，请重选原件。';return}
        const lib=await import('/pdf.mjs')
        lib.GlobalWorkerOptions.workerSrc='/pdf.worker.mjs'
        const task=lib.getDocument({data,useSystemFonts:true,isEvalSupported:false,useWasm:false,
          cMapUrl:new URL('/cmaps/',location.origin).href,cMapPacked:true})
        let doc
        try{doc=await task.promise}catch(err){await task.destroy();throw err}
        if(id!==generation){await doc.destroy();return}
        pdf?.destroy();pdf=doc;docHash=digest
      }
      const page=await pdf.getPage(r.page)
      if(id!==generation)return
      const view=page.getViewport({scale:1})
      const viewport=page.getViewport({scale:Math.min(1800/view.width,2600/view.height,3)})
      const canvas=node('canvas')
      canvas.width=viewport.width;canvas.height=viewport.height
      await page.render({canvasContext:canvas.getContext('2d'),viewport}).promise
      page.cleanup()
      if(id===generation)surface.replaceChildren(canvas)
    }catch{hint.textContent='无法显示此页，可继续阅读提取的正文。'}
  }
  file.onchange=()=>{if(file.files[0])render(file.files[0]);file.value=''}
  if(docHash===r.fileHash)render()
  else try{
    const saved=await fetch('/original',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(ref)})
    if(saved.status===503)hint.textContent='原件在外接盘。可继续读正文，接回后重开本节。'
    if(saved.status===422)hint.textContent='原件未通过校验。可重新导入同版原件或核对备份，正文仍可阅读。'
    if(saved.ok&&id===generation){
      const blob=await saved.blob()
      if(id===generation)await render(blob)
    }
  }catch{ /* Existing editions can still be opened with a selected file. */ }
}
