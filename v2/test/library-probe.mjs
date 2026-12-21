import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chat} from '../src/chat.mjs'
import {openStore} from '../src/store.mjs'
import {workspace} from '../src/paths.mjs'
if(process.argv[2]!=='--use-subscription') throw Error('Requires --use-subscription')
const dir=mkdtempSync(join(tmpdir(),'toknow-book-probe-'))
let session
try {
  const topic='国家电网二批电工类考试'
  const db=openStore(dir,workspace)
  try {
    db.library.put({key:'demo',title:'合成检索样本',source:'非官方验收数据',format:'markdown',
      topics:[topic],share:true,body:'# 第一章 电路\n## 第一节 参考方向\n核验号 GRID-7159'})
  } finally {db.close()}
  session=await chat({dataDir:dir,dir,archive:false})
  const result=await session.ask('请查“'+topic+'”的教材。用 find_material 检索“参考方向”，再用 read_material 核实。只回复核验号和章节名，不使用其他工具。')
  console.log({tools:result.tools,verified:result.text.includes('GRID-7159')})
  assert.ok(result.tools.includes('find_material') && result.tools.includes('read_material'))
  assert.ok(result.text.includes('GRID-7159') && result.text.includes('参考方向'))
} finally {
  await session?.close()
  rmSync(dir,{recursive:true,force:true,maxRetries:3})
}
