// Run the actual Windows installer in isolated profiles. No global shortcuts.
import assert from 'node:assert/strict'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as wait} from 'node:timers/promises'
import {createInterface} from 'node:readline'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,writeFileSync,rmSync,renameSync,readdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {legacy} from './legacy.mjs'
import {data as pdf} from './sample-pdf.mjs'
import {desk} from '../src/desk/service.mjs'
const version=JSON.parse(readFileSync('package.json')).version
const previous=process.argv[2]==='--previous'?process.argv[3]:undefined
if(previous)assert.match(previous,/^\d+\.\d+\.\d+$/)
const base=mkdtempSync(join(tmpdir(),'tk-release-'))
const home=q=>join(q,'profile')
const root=q=>join(home(q),'.toknow','v2')
const marker='.toknow-install-test'
const topic='国家电网二批电工类考试'
const screenshot='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='
function install(q,expected=version){
  const exe=resolve('dist','ToKnow-'+expected+'-win-x64.exe')
  assert.equal(createHash('sha256').update(readFileSync(exe)).digest('hex'),readFileSync(exe+'.sha256','utf8').trim())
  mkdirSync(q,{recursive:true})
  writeFileSync(join(q,marker),'')
  const r=spawnSync(exe,['--probe',q],{windowsHide:true,timeout:120000})
  const fail=join(q,'menu','error.txt')
  if(r.status!==0)throw Error(existsSync(fail)?readFileSync(fail,'utf8'):String(r.error??r.status))
  const [v,id,hash]=readFileSync(join(q,'install','current.txt'),'utf8').trim().split(/\r?\n/)
  assert.equal(v,expected)
  assert.match(hash,/^[a-f0-9]{64}$/)
  assert.ok(existsSync(join(q,'menu','ToKnow.lnk')))
  assert.ok(existsSync(join(q,'menu','ToKnow 换机与提醒.lnk')))
  assert.ok(existsSync(join(q,'install','Launch.exe')))
  const registration=readFileSync(join(q,'menu','registration.txt'),'utf8').trim().split(/\r?\n/)
  assert.deepEqual(registration,[expected,'"'+join(q,'install','Launch.exe')+'" --uninstall'])
  assert.ok(!existsSync(join(q,'startup','ToKnow 登录提醒.lnk')))
  const bundle=join(q,'install',id)
  assert.ok(!existsSync(join(bundle,'learning','.codex')))
  assert.ok(!existsSync(join(bundle,'test')))
  return bundle
}
async function interruptUpgrade(q,previousBuild){
  const folder=join(q,'install')
  const current=join(folder,'current.txt')
  const before=readFileSync(current)
  const preexisting=new Set(readdirSync(folder))
  const installer=resolve('dist','ToKnow-'+version+'-win-x64.exe')
  assert.equal(createHash('sha256').update(readFileSync(installer)).digest('hex'),readFileSync(installer+'.sha256','utf8').trim())
  const child=spawn(installer,['--probe',q],{windowsHide:true,stdio:'ignore',timeout:60000})
  const finished=once(child,'exit')
  let interrupted
  try{
    // Kill only our disposable installer, as soon as its private extraction
    // folder appears. Do not interrupt a child that's already migrating.
    for(let i=0;i<500&&child.exitCode===null;i++){
      const stage=readdirSync(folder).find(name=>/^build-[a-f0-9]{32}$/.test(name)&&!preexisting.has(name))
      if(stage&&!existsSync(join(folder,stage+'.txt'))){
        interrupted=child.kill()
        break
      }
      await wait(20)
    }
  }finally{await finished}
  assert.equal(interrupted,true)
  assert.deepEqual(readFileSync(current),before)
  assert.ok(existsSync(join(q,'menu','ToKnow.lnk')))
  await assistant(q,previousBuild)
  console.log('Forced interruption during extraction left the previous build and its MCP project usable')
}
function audit(bundle){
  const records=readFileSync(join(bundle,'release.tsv'),'utf8').trim().split('\n')
  const names=new Set()
  for(const record of records){
    const [sha,name]=record.split('\t')
    assert.match(sha,/^[0-9a-f]{64}$/)
    assert.ok(!names.has(name))
    assert.doesNotMatch(name,/(^|\/)(?:\.\.|\.codex|\.git)(?:\/|$)|\.(?:sqlite|toknow-vault|toknow-key|log)$/i)
    if(!name.startsWith('node_modules/'))assert.match(name,/^(?:src\/|learning\/(?:AGENTS\.md|memory\.mjs)$|(?:Launch|ToKnow|node)\.exe$|(?:MAINTENANCE|WINDOWS)\.md$|NODE-LICENSE\.txt$|package(?:-lock)?\.json$|version\.txt$)/)
    assert.equal(createHash('sha256').update(readFileSync(join(bundle,name))).digest('hex'),sha)
    names.add(name)
  }
  for(const item of readdirSync(bundle,{recursive:true,withFileTypes:true})){
    if(item.isDirectory())continue
    const name=join(item.parentPath,item.name).slice(bundle.length+1).replaceAll('\\','/')
    assert.ok(item.isFile()&&(names.has(name)||name==='release.tsv'),name)
  }
  console.log('Release manifest verified',names.size,'files')
}
function remove(q){
  const helper=join(base,'remove-probe.exe')
  const compiler=join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
  const build=spawnSync(compiler,['/nologo','/codepage:65001','/platform:x64','/target:exe','/out:'+helper,
    '/main:RemoveProbe','/define:STUB','/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll',
    resolve('scripts/Windows.cs'),resolve('scripts/Maintenance.cs'),resolve('test/windows-remove.cs')],{windowsHide:true,encoding:'utf8'})
  assert.equal(build.status,0,build.stdout)
  const result=spawnSync(helper,[q],{windowsHide:true,encoding:'utf8',timeout:90000})
  assert.equal(result.status,0,result.stderr)
  assert.ok(!existsSync(join(q,'menu','registration.txt')))
  assert.ok(!existsSync(join(q,'menu','ToKnow.lnk')))
  assert.ok(!existsSync(join(q,'install','current.txt')))
}
function run(q,bundle,...args){
  const r=spawnSync(join(bundle,'node.exe'),['src/maintenance/release.mjs',...args],{
    cwd:bundle,env:{...process.env,USERPROFILE:home(q)},encoding:'utf8',windowsHide:true,timeout:60000})
  assert.equal(r.status,0,r.stderr)
  return r.stdout.trim().split(/\r?\n/)[0]
}
async function assistant(q,bundle){
  const cwd=join(q,'install','Assistant')
  const config=readFileSync(join(cwd,'.codex','config.toml'),'utf8')
  const command=JSON.parse(config.match(/^command = (.+)$/m)[1])
  const args=JSON.parse(config.match(/^args = (.+)$/m)[1])
  assert.equal(command,join(bundle,'node.exe'))
  assert.deepEqual(args,[join(bundle,'learning','memory.mjs')])
  const client=new Client({name:'clean-project',version:'1'})
  try{
    await client.connect(new StdioClientTransport({command,args,cwd,env:{USERPROFILE:home(q),PATH:join(q,'empty')}}))
    const reply=await client.callTool({name:'resume_learning',arguments:{}})
    const record=JSON.parse(reply.content[0].text)
    assert.equal(record.topic,topic)
    assert.equal(record.version,1)
  }finally{await client.close()}
}
async function managedDesk(q,bundle,review){
  // Windows needs SystemRoot during native Node initialization. Hide the Store
  // discovery path only after Node starts and only for this test process.
  const args=['--import=data:text/javascript,delete%20process.env.SystemRoot','src/desk/start.mjs','--managed','--no-open']
  if(review)args.push('--review',join(root(q),'learning'))
  // Neither PATH nor the Store lookup in this child may discover the real account.
  const env={USERPROFILE:home(q),PATH:join(q,'empty'),SystemRoot:process.env.SystemRoot,
    CODEX_HOME:join(q,'empty','codex'),TEMP:base,TMP:base}
  const child=spawn(join(bundle,'node.exe'),args,{cwd:bundle,windowsHide:true,
    env,timeout:60000})
  const exit=once(child,'exit')
  let error=''
  child.stderr.on('data',data=>{if(error.length<600)error+=String(data).slice(0,600)})
  const log=createInterface({input:child.stdout})
  let live
  try{
    for await(const line of log){
      if(!line.startsWith('http://127.0.0.1:'))continue
      const {origin,hash}=new URL(line)
      for(const path of ['/icons.js','/pdf.mjs','/pdf.worker.mjs','/md.js']){
        const asset=await fetch(origin+path)
        assert.equal(asset.status,200)
        assert.ok((await asset.arrayBuffer()).byteLength>1000)
      }
      const post=(action,payload={},signal)=>fetch(origin+'/'+action,{method:'POST',signal,body:JSON.stringify(payload),
        headers:{authorization:'Bearer '+hash.slice(1),origin,'content-type':'application/json'}})
      live=new AbortController()
      const response=await post('presence',{},live.signal)
      assert.equal(response.status,200)
      const home=await (await post('home',{day:'2031-04-01'})).json()
      assert.equal(home.managed,true)
      assert.equal(!!home.review,review)
      assert.equal(home.study.topic,topic)
      const state=await (await post('restore')).json()
      assert.equal(state.draft.text,'写到第二步')
      assert.equal(state.draft.images[0].url,screenshot)
      assert.match((await (await post('material',state.draft.reader)).json()).quote,/节选乙/)
      if(!review){
        const response=await (await post('ask',{text:'帮我看看这个思路',skipRecall:true})).json()
        assert.match(response.error,/未找到 Codex.*手动发送/)
        assert.deepEqual((await (await post('restore')).json()).draft,state.draft)
        const entry=await (await post('note',{text:'未安装时也要保留随手记'})).json()
        assert.equal(entry.status,'saved')
        const notes=await (await post('notes',{text:'随手记'})).json()
        assert.ok(notes.items.some(n=>n.uid===entry.uid))
        const task=await (await post('add',{title:'核对原件',day:null})).json()
        assert.equal(task.status,'saved')
        assert.ok((await (await post('backlog')).json()).items.some(t=>t.uid===task.uid))
        console.log('No Codex: manual retry guidance, intact draft, local notes and undated tasks passed')
        child.stdin.write('open\n')
        const second=new AbortController()
        assert.equal((await post('presence',{},second.signal)).status,200)
        second.abort()
      }
      live.abort()
      break
    }
    assert.ok(live,'Packaged desk never started. '+error)
    assert.equal((await exit)[0],0)
  }finally{
    live?.abort()
    if(child.exitCode===null&&child.signalCode===null)child.kill()
    await exit
  }
}
try{
  const a=join(base,'旧电脑 A'),b=join(base,'新电脑 B')
  const incomplete=join(root(a),'learning')
  mkdirSync(incomplete,{recursive:true})
  assert.throws(()=>install(a),/缺少数据库/)
  assert.deepEqual(readdirSync(join(a,'install')),[])
  assert.ok(!existsSync(join(a,'menu','ToKnow.lnk')))
  renameSync(incomplete,join(root(a),'incomplete'))
  const old=legacy(root(a),3)
  const data={topic,policy:'record',sourceId:'turn1',requestId:'test1',expectedVersion:0,basis:'self_report',
    assistance:'unknown',attempt:'模拟学习起点',nextExercise:'模拟首题'}
  old.prepare('INSERT INTO revisions(topic,version,request_id,source_id,payload) VALUES(?,1,?,?,?)')
    .run(topic,data.requestId,data.sourceId,JSON.stringify(data))
  old.close()
  renameSync(join(root(a),'study'),join(root(a),'learning'))
  const first=install(a,previous)
  console.log('Old schema upgraded and shortcuts created')
  const shortcut=join(a,'menu','ToKnow.lnk')
  const other=join(a,'menu','ToKnow 换机与提醒.lnk')
  const saved=readFileSync(shortcut)
  const changed=readFileSync(other)
  writeFileSync(shortcut,changed)
  assert.throws(()=>install(a),/自定义快捷方式/)
  assert.deepEqual(readFileSync(shortcut),changed)
  writeFileSync(shortcut,saved)
  console.log('Redirected shortcut was left untouched')
  const seed=spawnSync(join(first,'node.exe'),['--input-type=module','-e',String.raw`
  import {desk} from './src/desk/service.mjs'
  import assert from 'node:assert/strict'
  const [dir,topic,screenshot]=process.argv.slice(1)
  const app=desk(dir,{demo:true})
  try{
    const r=await app.handle('importBook',{topic,version:1,name:'参考资料.md',bytes:Buffer.from('# 方向\n节选甲\n\n# 节点\n节选乙')})
    assert.equal(r.status,'saved')
    const reader={topic,uid:r.uid,version:1,section:2}
    assert.equal((await app.handle('checkpoint',{revision:0,topic,version:1,text:'写到第二步',reader,images:[{url:screenshot}]})).status,'saved')
    await app.handle('add',{day:'2031-04-01',title:'模拟取件',reminder:null})
  }finally{await app.close()}
  `,root(a),topic,screenshot],{cwd:first,windowsHide:true,timeout:60000,encoding:'utf8',env:{...process.env,USERPROFILE:home(a)}})
  assert.equal(seed.status,0,seed.stderr)
  assert.equal(run(a,first,'assistant'),'created')
  if(previous)await interruptUpgrade(a,first)
  const active=previous?install(a):first
  if(previous){
    assert.notEqual(first,active)
    await assistant(a,active)
    assert.ok(existsSync(join(first,'node.exe')))
    const current=join(a,'install','current.txt')
    const token=readFileSync(current,'utf8')
    assert.throws(()=>install(a,previous),/取消降级/)
    assert.equal(readFileSync(current,'utf8'),token)
    console.log('Actual upgrade and downgrade refusal passed',previous,'->',version)
  }
  assert.equal(active,install(a))
  writeFileSync(join(active,'src','desk','app.js'),'damaged')
  const updated=install(a)
  assert.notEqual(active,updated)
  await assistant(a,updated)
  assert.ok(!existsSync(join(a,'install','Assistant','.codex','auth.json')))
  assert.ok(readFileSync(join(updated,'src','desk','app.js')).length>1000)
  const config=join(a,'install','current.txt')
  const current=readFileSync(config,'utf8')
  if(!previous){
    const future=current.replace(version,'999.0.0')
    writeFileSync(config,future)
    assert.throws(()=>install(a),/取消降级/)
    assert.equal(readFileSync(config,'utf8'),future)
    writeFileSync(config,current)
  }
  console.log('Failed setup retry, repair and downgrade refusal passed')
  const vault=join(base,'移动存储.toknow-vault'),key=join(a,'独立密钥.toknow-key')
  assert.equal(run(a,updated,'export',vault,key),'exported')
  const fresh=install(b)
  audit(fresh)
  const check=spawnSync(join(fresh,'node.exe'),['--input-type=module','-e',`
    import {desktopBook} from './src/book-file.mjs'
    import {readFileSync} from 'node:fs'
    import assert from 'node:assert/strict'
    const book=await desktopBook('sample.pdf',readFileSync(0),{topics:['sample']})
    assert.equal(book.body.split('\\f')[1].trim(),'sample2')
  `],{cwd:fresh,env:{...process.env,PATH:join(b,'empty'),USERPROFILE:home(b)},input:pdf,windowsHide:true,timeout:30000})
  assert.equal(check.status,0,String(check.stderr))
  assert.equal(existsSync(join(root(b),'learning')),false)
  assert.equal(run(b,fresh,'preview',vault,key),'fresh')
  assert.equal(existsSync(join(root(b),'learning')),false)
  assert.equal(run(b,fresh,'import',vault,key),'installed')
  assert.equal(run(b,fresh,'preview',vault,key),'separate')
  assert.equal(run(b,fresh,'assistant'),'created')
  await assistant(b,fresh)
  console.log('New MCP clients resumed after update and transfer without chat history')
  assert.equal(run(b,fresh,'import',vault,key),'separate')
  const side=join(root(b),readdirSync(root(b)).find(item=>item.startsWith('review-')))
  assert.equal(run(b,fresh,'review',side),'review')
  assert.equal(run(b,fresh,'merge-preview',side),'preview')
  assert.equal(run(b,fresh,'tier-start',base),'configured')
  assert.equal(run(b,fresh,'tier-run'),'balanced')
  assert.equal(run(b,fresh,'tier-restore'),'restored')
  const copy=desk(root(b),{demo:true})
  try{
    const {study,tasks}=await copy.handle('home',{day:'2031-04-01'})
    assert.equal(study.question,data.nextExercise)
    assert.equal(tasks[0].title,'模拟取件')
    const {draft}=await copy.handle('restore',{})
    assert.equal(draft.text,'写到第二步')
    assert.equal(draft.images[0].url,screenshot)
    assert.match((await copy.handle('material',draft.reader)).quote,/节选乙/)
  }finally{await copy.close()}
  console.log('Reinstall, clean install, encrypted transfer, conflict isolation and learning resume passed')
  await Promise.all([managedDesk(a,updated,false),managedDesk(b,fresh,true)])
  console.log('Bundled desktop and read-only review both released after last disconnect')
  const note=join(updated,'个人笔记.txt')
  writeFileSync(note,'保留')
  remove(a)
  assert.ok(!existsSync(join(updated,'node.exe')))
  assert.equal(readFileSync(note,'utf8'),'保留')
  assert.equal(readFileSync(join(active,'src','desk','app.js'),'utf8'),'damaged')
  assert.ok(existsSync(join(a,'install','Assistant','AGENTS.md')))
  const repaired=install(a)
  await assistant(a,repaired)
  console.log('Uninstall preserved modified files, unrelated notes, project and progress after reinstall')
}finally{rmSync(base,{recursive:true,force:true,maxRetries:6})}
