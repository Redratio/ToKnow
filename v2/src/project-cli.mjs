// Local owner operations only. No model can create projects or grant access.
import {openStore} from './store.mjs'
import {root,workspace} from './paths.mjs'
import {prepareUpgrade} from './maintenance/transfer.mjs'
import {ZodError} from 'zod'

const actions=new Set(['create','edit','list','open','link','items','attach','detach','checkpoint','materials','unassigned'])
async function run(){
  const [action,...extra]=process.argv.slice(2)
  if(extra.length||!actions.has(action)||process.stdin.isTTY)throw Error('INVALID')
  process.stdin.setEncoding('utf8')
  let text=''
  for await(const chunk of process.stdin){
    text+=chunk
    if(text.length>16384)throw Error('INVALID')
  }
  const input=JSON.parse(text.replace(/^\uFEFF/,''))
  await prepareUpgrade(root)
  const store=openStore(root,workspace)
  try{return store.projects[action](input)}finally{store.close()}
}
try{console.log(JSON.stringify(await run()))}
catch(e){
  console.log(JSON.stringify({status:e instanceof SyntaxError||e instanceof ZodError||e.message==='INVALID'?'invalid_request':'unavailable'}))
  process.exitCode=1
}
