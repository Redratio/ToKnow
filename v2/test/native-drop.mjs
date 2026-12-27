// Pass a local WebView2 .NET Framework x64 SDK folder. Nothing is installed.
import {mkdtempSync,copyFileSync,writeFileSync} from 'node:fs'
import {rm} from 'node:fs/promises'
import {setTimeout as wait} from 'node:timers/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import {desk} from '../src/desk/service.mjs'
import {serve} from '../src/desk/http.mjs'
import {saveSnapshot,restoreSnapshot} from '../src/maintenance/snapshots.mjs'

const sdk=process.argv[2]
const root=mkdtempSync(join(tmpdir(),'tk-win-drop-'))
const file=join(root,'电路基础.md')
const exe=join(root,'NativeDrop.exe')
async function show(app){
  const http=await serve(app)
  try{
    const child=spawn(exe,[http.url,file],{cwd:root,timeout:240000})
    const [code]=await once(child,'exit')
    if(code!==0)throw Error('QA window closed unexpectedly')
  }finally{await http.close()}
}
try{
  const libs=['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll']
  for(const dll of [...libs,'WebView2Loader.dll'])copyFileSync(join(sdk,dll),join(root,dll))
  execFileSync(join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe'),
    ['/nologo','/target:winexe','/platform:x64','/out:'+exe,...libs.map(lib=>'/reference:'+lib),
      fileURLToPath(new URL('./NativeDrop.cs',import.meta.url))],{cwd:root,stdio:'inherit'})
  writeFileSync(file,'# 参考方向\n本机拖放验证甲\n\n# 节点电压\n本机拖放验证乙')
  await show(desk(root,{researcher:null,transport:async()=>{throw Error('offline')}}))
  const {path}=await saveSnapshot(root,'learning',join(root,'backups'))
  const copy=await restoreSnapshot(path,root,'inspection')
  await show(desk(copy.path,{review:true}))
}finally{
  // The WebView2 browser process can briefly outlive its host window.
  for(let attempt=0;;attempt++){
    await wait(800)
    try{await rm(root,{recursive:true,force:true});break}
    catch(e){if(attempt>=12||!['EBUSY','EPERM','ENOTEMPTY'].includes(e.code))throw e}
  }
}
