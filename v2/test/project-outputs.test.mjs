import test from 'node:test'
import assert from 'node:assert/strict'
import {trial} from './project-flow.mjs'
import {openStore} from '../src/store.mjs'

function setup(t){
  const f=trial()
  t.after(()=>f.close())
  let head=0
  const ask=async(text,reply,title,opts={})=>{
    f.control.reply=(reply??'模拟普通回复')+(title?'\nTK_OUTPUT '+JSON.stringify({title}):'')
    const r=await f.call('projectAsk',{project:f.a,head,since:0,text,...opts})
    assert.equal(r.archive,'saved',r.error)
    head=r.head
    return r
  }
  const data=(text,opts={})=>f.db.projectMemory.snapshot({project:f.a,head,text,since:head,...opts}).data
  const decide=async text=>{
    const r=await f.call('projectDecision',{project:f.a,head,text})
    assert.equal(r.status,'saved')
    head=r.head
  }
  return {...f,ask,data,decide,head:()=>head,reviews:()=>f.db.projectMemory.reviews(f.a)}
}

test('a spoken selection follows only its linked, still-current quote draft',async t=>{
  const f=setup(t)
  await f.ask('起草交付方案','两台一起交付','交付方案')
  await f.ask('比较「交付方案」。预算100元，交期5天。甲厂 95 元，5 天；乙厂 90 元，4 天。',
    '乙厂更快。\nTK_OFFERS {"budget":100,"days":5,"rows":[["甲厂",95,0,5],["乙厂",90,0,4]]}')
  const turn=f.db.projectMemory.history({project:f.a}).items[0].uid
  const instrument={kind:'offers',v:1,budget:100,days:5,turn}
  const read=(text,opts={})=>f.data(text,{since:0,instrument,...opts})
  assert.equal(read('就选乙厂').output.body,'两台一起交付')
  assert.equal(read('不沿用，选乙厂').output,undefined)
  assert.equal(read('就选乙厂',{since:f.head()}).output,undefined)
  assert.equal(read('就选乙厂',{instrument:undefined}).output,undefined)
  await f.ask('修改「交付方案」','规格已变','交付方案')
  assert.equal(read('就选乙厂').output,undefined)
})

test('changed requirement prepares targeted local edits and follows the actual version chain',async t=>{
  const f=setup(t)
  await f.ask('起草交接单','要求双人签名 W17','交接单')
  await f.ask('采用这版')
  await f.ask('根据交接单生成验收清单','核对栏位 B20','验收清单')
  await f.ask('根据验收清单生成执行表','逐条落实 C30','执行表')
  await f.ask('写一下出行','出发时间 D40','行程表')
  await f.decide('改为单人签名')
  const reviews=f.reviews()
  assert.equal(reviews.length,3)
  assert.match(reviews[0].hint,/双人签名.*单人签名/)
  assert.ok(reviews.slice(1).every(r=>r.wait))
  assert.equal(f.calls.length,4)
  assert.deepEqual(f.db.projectMemory.reviews(f.b),[])
  assert.equal(f.data('继续交接单').output,undefined)
  assert.equal(f.data('按新要求修订「交接单」',{fresh:true}).output,undefined)
  await f.ask('按新要求修订「执行表」')
  assert.equal(f.calls.length,4)
  await f.ask('按新要求修订「交接单」','单人签名 W18','交接单')
  assert.match(f.calls.at(-1).context,/W17/)
  assert.doesNotMatch(f.calls.at(-1).context,/B20|C30|D40/)
  await f.ask('采用这版')
  assert.equal(f.reviews()[0].title,'验收清单')
  assert.match(f.reviews()[0].hint,/W17.*W18/)
  await f.ask('按新要求修订「验收清单」','新版 B21','验收清单')
  assert.match(f.calls.at(-1).context,/W18/)
  assert.match(f.calls.at(-1).context,/B20/)
  assert.doesNotMatch(f.calls.at(-1).context,/W17/)
  await f.ask('采用这版')
  assert.deepEqual(f.reviews().map(r=>r.title),['执行表'])
})

test('a local no-change decision lasts through reopen but not a subsequent upstream change',async t=>{
  const f=setup(t)
  await f.ask('写交接单','W17 双签','交接单')
  await f.ask('根据交接单归档','编号 W17','归档表')
  await f.ask('改交接单','W17 单签','交接单')
  await f.ask('采用这版')
  assert.equal(f.reviews().length,1)
  await f.ask('本次保留原样「归档表」')
  assert.equal(f.calls.length,3)
  assert.deepEqual(f.reviews(),[])
  const other=openStore(f.root,'learning')
  try{assert.deepEqual(other.projectMemory.reviews(f.a),[])}finally{other.close()}
  await f.ask('改交接单','W18 单签','交接单')
  await f.ask('采用这版')
  assert.match(f.reviews()[0].hint,/W18/)
})

test('copied form fields stay quiet when only unrelated signatures change',async t=>{
  const f=setup(t)
  await f.ask('写交接单','**样机交接单**\n编号：W17\n双人签名：___','W17样机交接单')
  await f.ask('根据交接单归档','**归档清单**\n存放位置：____\n编号：W17','W17样机归档清单')
  assert.match(f.calls.at(-1).context,/双人签名/)
  await f.ask('改交接单','**W17样机交接单**\n编号：W17\n单人签名：___','W17样机交接单')
  await f.ask('采用这版')
  assert.deepEqual(f.reviews(),[])
  await f.ask('改交接单','编号：W18\n单人签名：___','W17样机交接单')
  await f.ask('采用这版')
  assert.match(f.reviews()[0].hint,/W17.*W18/)
})

test('unaccepted upstream edits stay quiet and withdrawn sources never return as suggested text',async t=>{
  const f=setup(t)
  await f.ask('写交接单','原稿 W17','交接单')
  await f.ask('根据交接单写检查表','核查 B20','检查表')
  await f.ask('改交接单','待定 W18','交接单')
  assert.deepEqual(f.reviews(),[])
  await f.ask('停用这版')
  assert.match(f.reviews()[0].hint,/已停用/)
  await f.ask('按新要求修订「检查表」','独立检查 B21','检查表')
  assert.doesNotMatch(f.calls.at(-1).context,/W17|W18/)
  assert.deepEqual(f.reviews(),[])
})

test('work product is recalled by name, never silently adopted, original version can still be inspected',async t=>{
  const f=setup(t)
  const a=await f.ask('起草交接单','第一版 W17 双签','交接单')
  assert.equal(a.text,'第一版 W17 双签')
  assert.equal(a.outputState,'draft')
  assert.equal((await f.ask('采用这版')).outputState,'accepted')
  assert.equal(f.calls.length,1)
  await f.ask('把双签改成单签','第二版 W18 单签','交接单')
  assert.match(f.calls.at(-1).context,/W17/)
  for(let i=0;i<5;i++)await f.ask('另外的话题'+i)
  assert.equal(f.data('再改一下交接单').output.body,'第二版 W18 单签')
  assert.equal(f.data('复核已采用的交接单').output.body,'第一版 W17 双签')
  assert.equal(f.data('现在聊摄影').output,undefined)
  assert.equal(f.data('重新写交接单').output,undefined)
  assert.equal(f.data('接着写交接单',{fresh:true}).output,undefined)
  const other=openStore(f.root,'learning')
  try{
    const rows=other.projectMemory.results(f.a,'交接单')
    assert.deepEqual(rows.map(r=>r.answer),['第二版 W18 单签','第一版 W17 双签'])
    assert.equal(rows[1].prompt,'起草交接单')
    assert.deepEqual(other.projectMemory.results(f.b),[])
  }finally{other.close()}
  assert.equal((await f.ask('停用「交接单」')).outputState,'retired')
  assert.equal(f.data('接着写交接单').output,undefined)
  assert.deepEqual(f.db.projectMemory.results(f.a),[])
})

test('manual save and withdrawal do not expose old originals through recent context',async t=>{
  const f=setup(t)
  await f.ask('帮我整理','一份清单 K29')
  await f.ask('把这版保存为「采购清单」')
  assert.equal(f.data('再看采购清单').output.body,'一份清单 K29')
  await f.ask('停用这版')
  assert.doesNotMatch(JSON.stringify(f.data('查看采购清单',{since:0})),/K29/)
  assert.equal(f.calls.length,1)
  assert.deepEqual(f.db.projectMemory.results(f.a,'采购清单'),[])
  await f.ask('另做一份','新的 K30')
  await f.ask('把这版保存为「采购清单」')
  assert.equal(f.data('上一版采购清单').output,undefined)
  assert.deepEqual(f.db.projectMemory.results(f.a,'采购清单').map(r=>r.answer),['新的 K30'])
})

test('previous version skips adoption events and differs from the accepted version',async t=>{
  const f=setup(t)
  await f.ask('写交接单','A','交接单')
  await f.ask('采用这版')
  assert.equal(f.data('上一版交接单').output,undefined)
  await f.ask('改成交接单简版','B','交接单')
  await f.ask('再改交接单','C','交接单')
  assert.equal(f.data('用上一版交接单').output.body,'B')
  assert.equal(f.data('用已采用的交接单').output.body,'A')
  assert.equal(f.data('用交接单').output.body,'C')
})

test('short names only recall unique results, never authorize changes',async t=>{
  const f=setup(t)
  await f.ask('起草样机交接单','样机 W17','样机交接单')
  assert.equal(f.data('接着改交接单').output.body,'样机 W17')
  assert.equal(f.data('改物料交接单').output,undefined)
  assert.equal((await f.ask('采用「交接单」')).outputState,undefined)
  await f.ask('另起物料交接单','物料 W18','物料交接单')
  assert.equal(f.data('接着改交接单').output,undefined)
  assert.equal(f.data('接着改样机交接单').output.body,'样机 W17')
})

test('ambiguous pronouns, stale decisions and a model claiming confirmation do not overwrite versions',async t=>{
  const f=setup(t)
  await f.ask('起草报告','原稿 P01','验收报告')
  await f.ask('另一项','另一份 P02','核对表')
  assert.equal(f.data('对比验收报告和核对表').output,undefined)
  assert.equal((await f.ask('采用这版',undefined,undefined,{since:f.head()})).outputState,undefined)
  await f.ask('无关话题','误判\nTK_OUTPUT {"title":"验收报告","state":"accepted"}')
  assert.equal(f.data('验收报告').output.body,'原稿 P01')
  await f.ask('举例说明','样例','临时样例')
  assert.equal(f.data('看临时样例').output,undefined)
  await f.call('projectDecision',{project:f.a,head:f.head(),text:'改用新的交付要求'})
  assert.deepEqual(f.db.projectMemory.results(f.a),[])
})
