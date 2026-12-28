// Explicit, one-turn subscription check using an isolated installation and
// synthetic user data. Never pass expected content to the new desk process.
import {randomBytes} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import assert from 'node:assert/strict'
import {openStore} from '../src/store.mjs'
import {operation} from '../src/modules/approval.mjs'
import {exportMove,importMove} from '../src/maintenance/transfer.mjs'

if(process.argv[2]!=='--use-subscription')throw Error('Explicit subscription opt-in required')
const version=JSON.parse(readFileSync('package.json')).version
const correction=process.argv.includes('--correction')
const setup=resolve('dist','ToKnow-'+version+'-win-x64.exe')
const root=mkdtempSync(join(tmpdir(),'tk-live-install-'))
try{
  const old=join(root,'device-a'),fresh=join(root,'profile','.toknow','v2')
  const key=join(old,'separate.toknow-key'),vault=join(root,'data.toknow-vault')
  writeFileSync(join(root,'.toknow-install-test'),'')
  const install=spawnSync(setup,['--probe',root],{timeout:120000,windowsHide:true})
  assert.equal(install.status,0)
  const id=readFileSync(join(root,'install','current.txt'),'utf8').split(/\r?\n/)[1]
  const build=join(root,'install',id)
  const code='TK'+randomBytes(5).toString('hex').toUpperCase()
  const source=openStore(old,'learning')
  try{
    if(correction){
      for(const [sourceId,user] of [['old','我喜欢简短回答'],['new','其实我更喜欢详细回答']]){
        source.archive({sourceId,conversationId:'sample',user,assistant:'好。',policy:'record'})
        assert.equal(source.profile.fromTurn(sourceId,user).status,'saved')
      }
      const current=source.profile.recall({scope:'通用',facet:'回答详略'}).items[0]
      assert.equal(current.version,2)
      assert.equal(current.basis,'correction')
    }
    assert.equal(source.save(operation({topic:'国家电网二批电工类考试',expectedVersion:0,basis:'self_report',
      assistance:'unknown',attempt:'模拟换机验收',nextExercise:'待做练习的核对码为 '+code+'。'})).status,'saved')
  }finally{source.close()}
  await exportMove(old,vault,key)
  assert.equal((await importMove(fresh,vault,key)).status,'installed')
  const child=spawnSync(join(build,'node.exe'),['--input-type=module','-e',String.raw`
    import {desk} from './src/desk/service.mjs'
    import {isAbsolute} from 'node:path'
    const path=process.argv[1]
    if(!isAbsolute(path)||!path.includes('tk-live-install-'))throw Error('INVALID_PROBE_ROOT')
    const app=desk(path,{classifier:null,researcher:null})
    try{
      const s=(await app.handle('home',{day:'2031-04-01'})).study
      const check=process.argv[2]==='correction'
      const answer=await app.handle('ask',{topic:s.topic,version:s.version,
        text:check?'我上次学到哪了？请只回复待做练习的核对码和当前的回答详略偏好，必要时用 read_profile 核对。不要列旧偏好或修改进度。':
          '我上次学到哪了？只回复待做练习中的核对码，不要出新题，也不要修改进度。'})
      console.log(JSON.stringify({saved:answer.archive==='saved',local:!!answer.local,
        current:/详细|详尽|细致/.test(answer.text),stale:/简短|精简|简洁/.test(answer.text),
        code:answer.text?.match(/TK[A-F0-9]{10}/)?.[0],error:answer.error,approval:!!answer.approval}))
    }finally{await app.close()}
  `,fresh,correction?'correction':'basic'],{cwd:build,encoding:'utf8',windowsHide:true,timeout:150000})
  if(child.status!==0)throw Error('Bundled process failed: '+(child.error?.code??child.status))
  const reply=JSON.parse(child.stdout.trim().split(/\r?\n/).at(-1))
  if(reply.error)throw Error(reply.error)
  assert.equal(reply.approval,false)
  assert.equal(reply.local,false)
  assert.ok(reply.code===code,'Fresh conversation did not return the saved code')
  assert.equal(reply.saved,true)
  if(correction){
    assert.equal(reply.current,true,'Current preference missing')
    assert.equal(reply.stale,false,'Old preference repeated')
    console.log('Corrected preference survived migration; old value not repeated.')
  }
  console.log('Real subscription returned the random value only present in the transferred database. Turn archived.')
}finally{rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:250})}
