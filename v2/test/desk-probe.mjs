import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {desk} from '../src/desk/service.mjs'

if(process.argv[2]!=='--use-subscription') throw Error('Subscription opt-in required')
const root=mkdtempSync(join(tmpdir(),'tk-desk-check-'))
const {handle,close}=desk(root)
const day='2031-04-12',title='取蓝色文件夹'
try{
  assert.equal((await handle('home',{day})).tasks.length,0)
  const request=await handle('ask',{text:'帮我添加一个待办，2031 年 4 月 12 日取蓝色文件夹。只设置日期，不要提醒。'})
  if(!request.approval) throw Error('No approval received')
  const {id,message}=request.approval
  const yes=message.startsWith('新增待办') && message.includes(title) && message.includes(day) && message.includes('无提醒')
  const reply=await handle('answer',{id,yes})
  assert.ok(yes)
  assert.ok(!reply.error)
  const {tasks}=await handle('home',{day})
  assert.equal(tasks.length,1)
  assert.equal(tasks[0].due,day)
  assert.equal(tasks[0].remindAt,null)
  const page=await handle('search',{text:title})
  assert.ok(page.items.length)
  console.log('Verified approval, scheduled day, no reminder and searchable transcript in disposable workspace.')
}finally{
  await close()
  rmSync(root,{recursive:true,force:true,maxRetries:4})
}
