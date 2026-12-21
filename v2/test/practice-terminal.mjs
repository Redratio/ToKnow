// Interactive usability fixture. Only local requests, no subscription needed.
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {openStore} from '../src/store.mjs'
import {operation} from '../src/modules/approval.mjs'

const home=mkdtempSync(join(tmpdir(),'tk-use-'))
const env={...process.env,USERPROFILE:home,HOME:home}
const topic='国家电网二批电工类考试'
try {
  const root=join(home,'.toknow','v2')
  const childRoot=spawnSync(process.execPath,['--input-type=module','-e',
    "import {root} from './src/paths.mjs';process.stdout.write(root)"],{env,encoding:'utf8'})
  assert.equal(childRoot.stdout,root)
  const db=openStore(root,'learning')
  try {
    const q={topic,basis:'observed',assistance:'none',nextExercise:'两只电阻串联，已知总电压和两只电阻的阻值，如何求第二只电阻的电压？'}
    assert.equal(db.save(operation({...q,expectedVersion:0,attempt:'开始试做'})).status,'saved')
    assert.equal(db.save(operation({...q,expectedVersion:1,inProgress:true,attempt:'我画了电路图，标了电流方向，还没想好先列哪个式子。'})).status,'saved')
  } finally {db.close()}
  const run=spawnSync(process.execPath,['src/terminal.mjs','toknow','--topic',topic,'--progress-only','--no-semantic'],
    {env,stdio:'inherit'})
  assert.equal(run.status,0)
} finally {rmSync(home,{recursive:true,force:true,maxRetries:5})}
