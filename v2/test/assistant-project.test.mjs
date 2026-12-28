import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {assistantProject} from '../src/maintenance/assistant-project.mjs'

function fixture(t){
  const base=mkdtempSync(join(tmpdir(),'迁移 Assistant-'))
  t.after(()=>rmSync(base,{recursive:true,force:true,maxRetries:3}))
  return {path:join(base,'Assistant'),build(n){
    const id='build-'+String(n).padStart(32,'0')
    const folder=join(base,id)
    mkdirSync(join(folder,'learning'),{recursive:true})
    writeFileSync(join(folder,'learning','AGENTS.md'),'说明 '+n)
    writeFileSync(join(folder,'learning','memory.mjs'),'')
    writeFileSync(join(folder,'node.exe'),'')
    writeFileSync(join(base,'current.txt'),'0.2.0\r\n'+id+'\r\n')
    return folder
  }}
}
test('assistant workspace is opt-in, stable across builds and ignores an obsolete launcher',t=>{
  const {path,build}=fixture(t)
  const old=build(1)
  assert.equal(assistantProject(old).status,'absent')
  assert.ok(!existsSync(path))
  assert.equal(assistantProject(old,{create:true}).path,path)
  const next=build(2)
  assert.throws(()=>assistantProject(old,{create:true}),/INACTIVE_BUILD/)
  assert.equal(assistantProject(next).path,path)
  assert.equal(readFileSync(join(path,'AGENTS.md'),'utf8'),'说明 2')
  const config=readFileSync(join(path,'.codex','config.toml'),'utf8')
  assert.ok(config.includes(JSON.stringify(join(next,'node.exe'))))
  assert.ok(config.includes(JSON.stringify(join(next,'learning','memory.mjs'))))
})
test('an edited assistant project or intentionally removed tool stays untouched',t=>{
  const {path,build}=fixture(t)
  assistantProject(build(1),{create:true})
  const next=build(2)
  const config=join(path,'.codex','config.toml')
  const file=join(path,'AGENTS.md')
  const original=readFileSync(config,'utf8')
  writeFileSync(file,'我的说明')
  assert.equal(assistantProject(next).status,'custom')
  assert.equal(readFileSync(config,'utf8'),original)
  assert.equal(readFileSync(file,'utf8'),'我的说明')
  writeFileSync(file,'说明 1')
  rmSync(config)
  assert.equal(assistantProject(next,{create:true}).status,'custom')
  assert.ok(!existsSync(config))
})
