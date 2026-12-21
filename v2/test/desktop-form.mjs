import assert from 'node:assert/strict'
import {connect} from '../src/rpc.mjs'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
const dir=mkdtempSync(join(tmpdir(),'toknow-desktop-'))
const live=process.argv[2]==='--use-subscription'
const replies=[{action:'decline'},{action:'accept',content:{approve:false}},{action:'accept',content:{approve:true}}]
let client,forms=0
try {
  writeFileSync(join(dir,'config.toml'),[
    'model_provider="fixture"','check_for_update_on_startup=false','[model_providers.fixture]',
    'name="No inference"','base_url="http://127.0.0.1:1/v1"','wire_api="responses"',
    '[mcp_servers.toknowcheck]','command='+JSON.stringify(process.execPath),
    'args='+JSON.stringify([resolve('test/desktop-form-server.mjs'),...(live?['--use-subscription']:[])])
  ].join('\n'))
  client=await connect(dir,()=>{},{onForm:p=>{
    console.log('Received',p.serverName,p.mode,p.requestedSchema?.properties?.approve?.type)
    if(p.serverName!=='toknowcheck'||p.mode!=='form'||!p.message.includes('Rust')||
      !p.message.includes('我喜欢先看例子')||p.requestedSchema?.properties?.approve?.default!==false)
      return {action:'decline'}
    return replies[forms++]
  }})
  const {thread}=await client.request('thread/start',{cwd:dir,ephemeral:true,approvalPolicy:'on-request',sandbox:'read-only'})
  if(live) replies.splice(1,1)
  for(const step of [...replies.map(()=>'try'),'inspect']) {
    const r=await client.request('mcpServer/tool/call',{threadId:thread.id,server:'toknowcheck',tool:'check_form',arguments:{step}})
    const data=JSON.parse(r.content[0].text)
    console.log(data)
    const saved=forms===replies.length
    assert.deepEqual(data,{status:step==='inspect'?'inspected':saved?'saved':'declined',
      general:saved?0:1,rust:saved?1:0,schedule:1,qualified:saved})
  }
  assert.equal(forms,replies.length)
} finally {await client?.close();rmSync(dir,{recursive:true,force:true,maxRetries:3})}
