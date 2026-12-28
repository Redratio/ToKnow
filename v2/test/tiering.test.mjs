import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,renameSync,mkdirSync,readFileSync,writeFileSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStore} from '../src/store.mjs'
import {configureTier,rebalance} from '../src/maintenance/tiering.mjs'
import {exportMove,importMove} from '../src/maintenance/transfer.mjs'
import {hash} from '../src/modules/chapters.mjs'

test('cold storage validates files before eviction, preserves offline text and hydrates portable backups',async t=>{
  const root=mkdtempSync(join(tmpdir(),'tk-tier-')),folder=join(root,'learning'),disk=join(root,'disk')
  mkdirSync(disk)
  const db=openStore(root,'learning')
  t.after(()=>{db.close();rmSync(root,{recursive:true,force:true,maxRetries:4})})
  const topic='国家电网二批电工类考试',bytes=Buffer.alloc(1100000,45)
  const item=db.library.put({key:'one',title:'模拟教材',topics:[topic],body:'第一章 模拟正文',format:'text',
    source:'合成',share:false,fileHash:hash(bytes)},bytes)
  const ref={uid:item.uid,topic,version:1,section:1}
  const now=Date.now(),day=86400000
  configureTier(folder,disk)
  assert.equal(rebalance(folder,{now}).moved,0)
  assert.equal(rebalance(folder,{now:now+31*day}).moved,1)
  const asset=join(disk,readdirSync(disk)[0],hash(bytes)+'.bin')
  const sealed=readFileSync(asset)
  assert.ok(!sealed.includes(bytes.subarray(0,100)))
  writeFileSync(asset,sealed.subarray(0,200))
  assert.equal(db.library.original(ref).status,'damaged')
  writeFileSync(asset,sealed)
  renameSync(disk,disk+'-offline')
  assert.equal(db.library.original(ref).status,'offline')
  assert.match(db.library.read(ref).quote,/模拟正文/)
  const vault=join(root,'vault'),key=join(folder,'key')
  await assert.rejects(exportMove(root,vault,key),/TIER_OFFLINE/)
  await exportMove(root,vault+'.lite',key+'.lite',{light:true})
  renameSync(disk+'-offline',disk)
  await exportMove(root,vault,key)
  assert.equal((await importMove(join(root,'new'),vault,key)).inventory.originals,1)
  assert.deepEqual(db.library.original(ref).bytes,bytes)
  assert.equal(rebalance(folder).promoted,1)
  renameSync(disk,disk+'-offline')
  assert.deepEqual(db.library.original(ref).bytes,bytes)
})
