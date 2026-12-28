import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {existsSync,mkdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {recordBuild,olderCopies} from '../src/maintenance/releases.mjs'

test('retire only registered unchanged builds, keep two old builds, never delete a personal backup',t=>{
  const root=mkdtempSync(join(tmpdir(),'tk-release-age-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:4}))
  function add(){
    const id='build-'+randomUUID().replaceAll('-','')
    const dir=join(root,id)
    mkdirSync(dir)
    const sha=createHash('sha256').update('file').digest('hex')
    for(const name of ['node.exe','Launch.exe'])writeFileSync(join(dir,name),'file')
    writeFileSync(join(dir,'release.tsv'),sha+'\tnode.exe\n'+sha+'\tLaunch.exe\n')
    writeFileSync(join(root,'current.txt'),'0.3.0\n'+id)
    recordBuild(dir)
    return dir
  }
  const edited=add()
  writeFileSync(join(edited,'node.exe'),'changed')
  const oldest=add(),third=add(),fourth=add(),current=add()
  assert.ok(!existsSync(oldest))
  for(const dir of [edited,third,fourth,current])assert.ok(existsSync(join(dir,'node.exe')))
  for(let i=0;i<5;i++)mkdirSync(join(root,'before-v30-'+i))
  assert.equal(olderCopies(root).length,0)
  const eligible=olderCopies(root,Date.now()+31*86400000)
  assert.equal(eligible.length,2)
  assert.ok(eligible.every(item=>existsSync(join(root,item.name))))
})
