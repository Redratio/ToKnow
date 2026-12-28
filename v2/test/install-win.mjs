// Run the actual Windows installer in isolated profiles. No global shortcuts.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync,renameSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {legacy} from './legacy.mjs'
import {data as pdf} from './sample-pdf.mjs'
import {desk} from '../src/desk/service.mjs'
const version=JSON.parse(readFileSync('package.json')).version
const exe=resolve('dist','ToKnow-'+version+'-win-x64.exe')
const base=mkdtempSync(join(tmpdir(),'tk-release-'))
const home=q=>join(q,'profile')
const root=q=>join(home(q),'.toknow','v2')
const marker='.toknow-install-test'
const topic='国家电网二批电工类考试'
function install(q){
  mkdirSync(q,{recursive:true})
  writeFileSync(join(q,marker),'')
  const r=spawnSync(exe,['--probe',q],{windowsHide:true,timeout:120000})
  const fail=join(q,'menu','error.txt')
  if(r.status!==0)throw Error(existsSync(fail)?readFileSync(fail,'utf8'):String(r.error??r.status))
  const [v,id]=readFileSync(join(q,'install','current.txt'),'utf8').trim().split(/\r?\n/)
  assert.equal(v,version)
  assert.ok(existsSync(join(q,'menu','ToKnow.lnk')))
  const bundle=join(q,'install',id)
  assert.ok(!existsSync(join(bundle,'learning','.codex')))
  assert.ok(!existsSync(join(bundle,'test')))
  return bundle
}
function run(q,bundle,...args){
  const r=spawnSync(join(bundle,'node.exe'),['src/maintenance/release.mjs',...args],{
    cwd:bundle,env:{...process.env,USERPROFILE:home(q)},encoding:'utf8',windowsHide:true,timeout:60000})
  assert.equal(r.status,0,r.stderr)
  return r.stdout.trim().split(/\r?\n/)[0]
}
try{
  const a=join(base,'旧电脑 A'),b=join(base,'新电脑 B')
  const old=legacy(root(a),3)
  const data={topic,policy:'record',sourceId:'turn1',requestId:'test1',expectedVersion:0,basis:'self_report',
    assistance:'unknown',attempt:'模拟学习起点',nextExercise:'模拟首题'}
  old.prepare('INSERT INTO revisions(topic,version,request_id,source_id,payload) VALUES(?,1,?,?,?)')
    .run(topic,data.requestId,data.sourceId,JSON.stringify(data))
  old.close()
  renameSync(join(root(a),'study'),join(root(a),'learning'))
  const first=install(a)
  console.log('Old schema upgraded and shortcuts created')
  const app=desk(root(a),{demo:true})
  try{
    const r=await app.handle('importBook',{topic,version:1,name:'参考资料.md',bytes:Buffer.from('# 方向\n节选甲\n\n# 节点\n节选乙')})
    assert.equal(r.status,'saved')
    const reader={topic,uid:r.uid,version:1,section:2}
    assert.equal((await app.handle('checkpoint',{revision:0,topic,version:1,text:'写到第二步',reader})).status,'saved')
    await app.handle('add',{day:'2031-04-01',title:'模拟取件',reminder:null})
  }finally{await app.close()}
  const updated=install(a)
  assert.notEqual(first,updated)
  const vault=join(base,'移动存储.toknow-vault'),key=join(a,'独立密钥.toknow-key')
  assert.equal(run(a,updated,'export',vault,key),'exported')
  const fresh=install(b)
  const check=spawnSync(join(fresh,'node.exe'),['--input-type=module','-e',`
    import {desktopBook} from './src/book-file.mjs'
    import {readFileSync} from 'node:fs'
    import assert from 'node:assert/strict'
    const book=await desktopBook('sample.pdf',readFileSync(0),{topics:['sample']})
    assert.equal(book.body.split('\\f')[1].trim(),'sample2')
  `],{cwd:fresh,env:{...process.env,PATH:join(b,'empty'),USERPROFILE:home(b)},input:pdf,windowsHide:true,timeout:30000})
  assert.equal(check.status,0,String(check.stderr))
  assert.equal(existsSync(join(root(b),'learning')),false)
  assert.equal(run(b,fresh,'import',vault,key),'installed')
  assert.equal(run(b,fresh,'import',vault,key),'separate')
  const copy=desk(root(b),{demo:true})
  try{
    const {study,tasks}=await copy.handle('home',{day:'2031-04-01'})
    assert.equal(study.question,data.nextExercise)
    assert.equal(tasks[0].title,'模拟取件')
    const {draft}=await copy.handle('restore',{})
    assert.equal(draft.text,'写到第二步')
    assert.match((await copy.handle('material',draft.reader)).quote,/节选乙/)
  }finally{await copy.close()}
  console.log('Reinstall, clean install, encrypted transfer, conflict isolation and learning resume passed')
}finally{rmSync(base,{recursive:true,force:true,maxRetries:6})}
