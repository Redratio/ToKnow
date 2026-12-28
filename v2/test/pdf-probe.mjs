import {writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {bookFile} from '../src/book-file.mjs'
import {openStore} from '../src/store.mjs'
import {exportRecords,verifyRecords} from '../src/maintenance/export.mjs'
import {operation} from '../src/modules/approval.mjs'
import {figureView} from '../src/figure-view.mjs'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {fileURLToPath} from 'node:url'

import {data} from './sample-pdf.mjs'
const dir=mkdtempSync(join(tmpdir(),'toknow-pdf-'))
const s=openStore(dir,'test')
try {
  const file=join(dir,'demo.pdf')
  writeFileSync(file,data)
  const topic='国家电网二批电工类考试'
  const input=bookFile(file,{topics:[topic]})
  assert.equal(input.pages?.length,2)
  assert.equal(input.pages[0].bytes,undefined)
  const {uid}=s.library.put(input)
  const [item]=s.library.find({topic,uid,page:2,text:'sample2'}).items
  assert.equal(item.page,2)
  assert.equal(item.quote.trim(),'sample2')
  assert.equal(s.library.find({topic,uid,page:1,text:'sample2'}).items.length,0)
  const base={topics:[topic],share:true,sharePages:true,updates:uid}
  const put=v=>s.library.put(bookFile(file,{...base,expectedVersion:v}))
  assert.equal(put(1).version,2)
  const api=s.conversation()
  const reader=s.library.forAssistant()
  const ref={topic,uid,version:2,section:1}
  const first=reader.figure(ref)
  assert.ok(first.bytes.length)
  assert.equal(reader.figure({...ref,topic:'other'}).status,'skipped')
  const citations=[1,2].map(section=>({uid,version:2,section,quote:'sample'+section,role:'exercise',kind:'reference'}))
  api.save(operation({topic,expectedVersion:0,exercise:'图示练习',attempt:'已作答',basis:'self_report',
    nextExercise:'下一题',assistance:'none',citations}))
  writeFileSync(file,data.replace('230 100 l','270 100 l'))
  assert.equal(put(2).reviewCount,1)
  const [a,b]=api.review({topic,needsCheck:true}).entries[0].sources
  assert.equal(a.visual.status,'changed')
  assert.equal(a.visual.canRead,true)
  assert.equal(a.difference,undefined)
  assert.equal(b.visual.status,'same')
  assert.equal(b.needsCheck,false)
  assert.notEqual(reader.figure({...ref,version:3}).digest,first.digest)
  assert.equal(reader.figure(ref).digest,first.digest)
  const view=figureView(reader,{...ref,compare:{version:3,section:1},focusChanges:true})
  const result=JSON.parse(view.content[0].text)
  assert.equal(result.difference.status,'changed')
  assert.ok(result.region.width<300 && result.region.height<500)
  assert.notEqual(view.content[1].data,view.content[2].data)
  assert.equal(view.content[1].mimeType,'image/png')
  const manual=figureView(reader,{...ref,region:result.region})
  assert.equal(manual.content[1].data,view.content[1].data)
  console.log(result.difference)
  const client=new Client({name:'figure-test',version:'1'})
  try {
    await client.connect(new StdioClientTransport({command:process.execPath,
      args:[fileURLToPath(new URL('../src/server.mjs',import.meta.url))],
      env:{TOKNOW_MODE:'assistant',TOKNOW_WORKSPACE:'test',TOKNOW_DATA_DIR:dir}}))
    const answer=await client.callTool({name:'read_figure',arguments:{...ref,compare:{version:3,section:1},focusChanges:true}})
    assert.deepEqual(answer.content,view.content)
    const blocked=await client.callTool({name:'read_figure',arguments:{...ref,topic:'另一主题'}})
    assert.equal(blocked.isError,true)
    assert.equal(blocked.content.length,1)
    const updated=await client.callTool({name:'revise_exercise',arguments:{topic,target:a.reviewTarget,
      exercise:'联合核对图一和图二',reason:'图一的连线变化，沿用图二',
      material:{uid,version:3,section:1,quote:'sample1'},
      additional:[{target:b.pinTarget,material:{uid,version:3,section:2,quote:'sample2'}}]}})
    assert.equal(JSON.parse(updated.content[0].text).sources,2)
    assert.equal(api.resume({topic}).sources[0].replacement.exercise,'联合核对图一和图二')
  } finally {await client.close()}
  const saved=await exportRecords(dir,'test',dir)
  assert.equal((await verifyRecords(saved.path)).images,3)
  assert.equal(s.library.put(bookFile(file,{...base,sharePages:false,expectedVersion:3})).version,4)
  assert.equal(reader.figure(ref).status,'skipped')
  assert.throws(()=>figureView(reader,{...ref,compare:{version:3,section:1}}),/UNAVAILABLE/)
  s.retention.change({uid,mode:'trash',expectedEpoch:s.access.epoch()})
  s.retention.forget(uid,s.retention.inspect(uid).confirmation)
  assert.equal((await exportRecords(dir,'test',dir)).stats.images,0)
  writeFileSync(file,data.replace(/BT [^\n]+ ET/g,s=>' '.repeat(s.length)))
  const scans=bookFile(file,{topics:[topic],share:true,sharePages:true})
  assert.match(scans.body,/图页 2，无文字层/)
  const scanned=s.library.put({...scans,key:'scanned'})
  assert.ok(reader.figure({topic,uid:scanned.uid,version:1,section:2}).bytes.length)
  console.log('PDF physical page, vector-only change, permissions, deduplication, export and erasure verified')
} finally {s.close();rmSync(dir,{recursive:true,force:true,maxRetries:3})}
