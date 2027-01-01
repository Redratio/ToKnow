import test from 'node:test'
import assert from 'node:assert/strict'
import {prepare,analyze,changes,quantity,number} from '../frontend/src/work.ts'

const file=(text,name='报价.csv')=>new File([text],name)
const quote=text=>file('名称,数量,单价\n'+text)

test('work aligns by unique name, accounts for removed costs, preserves cents and baseline',async()=>{
  const w=await prepare([quote('"箱,体",3,0.10\n运费,1,2'),quote('安装,1,1\n"箱,体",3,0.20')])
  const a=analyze(w)
  assert.deepEqual(a.rows.map(r=>r.delta),[100,30,-200])
  assert.equal(a.current,160)
  w.edits.set('安装',{...a.rows[0].source,units:0})
  const b=analyze(w)
  assert.deepEqual([b.original,b.proposed,b.current],[230,160,60])
  w.edits.clear()
  w.flip=true
  assert.equal(analyze(w).current,230)
  assert.equal(number('-1',true),undefined)
  assert.equal(number('0.014',true),undefined)
  assert.equal(number('-0.013',false),-130)
  assert.equal(quantity('2.5'),undefined)
})

test('work rejects ambiguous data, invalid UTF-8, wrong units and partial input',async()=>{
  await assert.rejects(prepare([quote('甲,2,10\n 甲 ,3,2')]),/重复/)
  await assert.rejects(prepare([quote('甲,2,10\n乙,3,')]),/格式/)
  await assert.rejects(prepare([file('项目,时长(分)\n甲,1'),file('项目,时长(秒)\n甲,1')]),/单位/)
  await assert.rejects(prepare([file(new Uint8Array([255,0]))]),/UTF-8/)
  await assert.rejects(prepare([file('x'.repeat(131073))]),/128 KB/)
  await assert.rejects(prepare([file('abc','甲.txt'),quote('甲,1,10')]),/CSV/)
})

test('work bounds comparison and never silently sums a prefix',async()=>{
  const rows=Array.from({length:500},(_,i)=>i+',99999,999999.99').join('\n')
  const w=await prepare([quote(rows)])
  assert.equal(analyze(w).current,500*99999*99999999)
  await assert.rejects(prepare([quote(rows+'\n额外,1,1')]),/500/)
  assert.equal(changes('A\r\nB','A\nB').length,1)
  assert.equal(changes('旧\n'.repeat(501),'新\n'.repeat(501)),undefined)
})
