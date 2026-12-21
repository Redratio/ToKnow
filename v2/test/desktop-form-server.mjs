// Isolated desktop acceptance fixture. No caller-supplied data or paths.
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js'
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js'
import {mkdtempSync,rmSync,appendFileSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openStore} from '../src/store.mjs'
import {profileForm} from '../src/profile-form.mjs'
import {z} from 'zod'

const live=process.argv[2]==='--use-subscription'
const server=new McpServer({name:'toknow-check',version:'1'})
function trace(stage) {
  if(!process.argv.includes('--trace')) return
  const folder=join(import.meta.dirname,'../.tmp')
  mkdirSync(folder,{recursive:true})
  appendFileSync(join(folder,'form-stages.log'),new Date().toISOString()+' '+stage+'\n')
}
trace('ready')
const elicit=server.server.elicitInput.bind(server.server)
server.server.elicitInput=async(...args)=>{
  trace('form-requested')
  try {
    const result=await elicit(...args)
    trace('form-returned')
    return result
  } catch(error) {trace('form-failed');throw error}
}
const dir=mkdtempSync(join(tmpdir(),'toknow-form-'))
const db=openStore(dir,'fixture')
process.on('exit',()=>{db.close();rmSync(dir,{recursive:true,force:true,maxRetries:2})})
const {profile}=db
const targets=['我每天晚上有空','我喜欢先看例子'].map(text=>{
  const [{scope,facet,layer,version}]=profile.capture({text}).changes
  return {scope,facet,layer,version}
})
const form=profileForm(server,()=>profile,live?undefined:async()=>({
  action:'narrow',target:1,facet:'学习方式',subject:'Rust'
}))
const text='刚提到的两件事里，怎么学那一点仅限 Rust，时间安排照旧。'
const count=scope=>profile.recall({scope}).items.length
server.registerTool('check_form',{
  description:'仅验收临时库的虚构 Rust 偏好。try 打开一次确认表单，inspect 只核对临时库。不会读写用户档案。',
  inputSchema:{step:z.enum(['try','inspect'])}
},async({step},extra)=>{
  trace(step)
  const {status}=step==='try'?await form({text,targets},extra):{status:'inspected'}
  trace(status)
  const data={status,general:count('学习'),rust:count('Rust'),schedule:count('日程'),
    qualified:profile.recall({scope:'Rust'}).items[0]?.qualifier===text}
  return {content:[{type:'text',text:JSON.stringify(data)}]}
})
await server.connect(new StdioServerTransport())
