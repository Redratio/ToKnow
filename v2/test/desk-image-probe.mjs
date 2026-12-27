import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {PNG} from 'pngjs'
import {imageInput,fingerprint} from '../src/images.mjs'
import {desk} from '../src/desk/service.mjs'
import {openStore} from '../src/store.mjs'
import {workspace} from '../src/paths.mjs'
import {operation} from '../src/modules/approval.mjs'

if(!process.argv.includes('--use-subscription'))throw Error('Subscription opt-in required')
const root=mkdtempSync(join(tmpdir(),'tk-desk-image-'))
const db=openStore(root,workspace)
const topic='图形验收'
const book=db.library.put({key:'probe',topics:[topic],title:'临时样本',source:'合成测试',format:'text',share:true,body:'核对码：TK583'})
db.save(operation({topic,expectedVersion:0,basis:'observed',assistance:'none',attempt:'样本',nextExercise:'核对图形。'}))
db.close()
const {handle,close}=desk(root)
try{
  const png=new PNG({width:240,height:120})
  png.data.fill(255)
  for(let y=20;y<100;y++)for(let x=20;x<220;x++){
    const i=(y*240+x)*4
    if(x<100||x>=140){png.data[i+1]=0;png.data[i+(x<100?0:2)]=0}
  }
  const url=imageInput(PNG.sync.write(png)).url
  const r=await handle('ask',{topic,version:1,material:{topic,uid:book.uid,version:1,section:1},
    text:'图形验收。按从左到右的顺序回答两个方块的颜色，并从引用的段落中读出核对码。仅做只读核对。',images:[url]})
  assert.match(r.text??r.error??'',/蓝.*红/s)
  assert.equal(r.archive,'saved')
  assert.match(r.text,/TK583/)
  assert.equal(r.sources.some(s=>s.uid===book.uid),true)
  const {uid}=(await handle('search',{text:'图形验收'})).items[0]
  const [digest]=(await handle('read',{uid})).images
  assert.equal((await handle('image',{uid,digest})).url===url,true)
  if(process.argv.includes('--restart')){
    assert.equal(r.uid,uid)
    const smart=process.argv.includes('--smart')
    let last=uid
    if(smart){
      const fixture=openStore(root,workspace)
      try{
        for(const user of ['周末去图书馆','明天打印资料','调整书桌高度','买一支笔','查公交时刻']){
          fixture.archive({sourceId:crypto.randomUUID(),conversationId:'misc',policy:'record',user,assistant:'模拟记录'})
        }
        png.data.fill(0)
        for(let i=0;i<png.data.length;i+=4){png.data[i+1]=180;png.data[i+3]=255}
        const bytes=PNG.sync.write(png),key=fingerprint(bytes)
        const user='请看这张单色卡片',assistant='只有绿色。'
        fixture.archive({policy:'record',sourceId:'green',conversationId:'other',user,assistant,messages:[
          {id:'user',role:'user',text:user,phase:null,parts:[{type:'text',text:user},{type:'image',digest:key}]},
          {id:'reply',role:'assistant',text:assistant,phase:'final_answer'}
        ]},new Map([[key,{type:'image/png',bytes}]]))
        last=fixture.objects.locate('turn','green').uid
      }finally{fixture.close()}
    }
    const reader={topic,uid:book.uid,version:1,section:1}
    const saved=await handle('checkpoint',{revision:0,anchor:last,picture:last,reader,topic,version:1,
      text:'两个方块之间的背景是什么颜色？',images:[]})
    assert.equal(saved.status,'saved')
    await close()
    const again=desk(root)
    try{
      const restored=await again.handle('restore',{})
      assert.equal(restored.last.images[0]===digest,!smart)
      assert.deepEqual(restored.draft.reader,reader)
      const auto=smart||process.argv.includes('--auto')
      if(auto)await again.handle('recallMode',{mode:smart?'smart':'auto'})
      const follow=await again.handle('ask',{topic,version:1,previous:auto?undefined:restored.last.uid,
        text:smart?'说回之前那张图，像冰和火并排的那组色块，空隙是什么底色？再从教材读取配套的标识串。':
          '接着上次那张图，'+restored.draft.text+'再从教材核对上一轮的核对码。仅做只读核对。'})
      if(smart){
        assert.equal(follow.used?.reason,'语义接续')
        assert.match(follow.used.label,/图形验收/)
      }
      if(auto){
        assert.equal(follow.used?.automatic,true)
        assert.ok(follow.used.book)
        assert.ok(follow.sources.some(s=>s.uid===book.uid))
      }
      assert.match(follow.text??follow.error??'',/白/)
      assert.match(follow.text,/TK583/)
      console.log('Verified fresh thread with restored image detail and old reply.')
    }finally{await again.close()}
  }
  console.log('Verified vision, referenced material, search and byte-identical retrieval.')
}finally{
  await close()
  rmSync(root,{recursive:true,force:true,maxRetries:4})
}
