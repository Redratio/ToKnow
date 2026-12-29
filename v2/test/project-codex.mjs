import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {trial} from './project-flow.mjs'
import {connect} from '../src/rpc.mjs'
import {learningOptions} from '../src/learning.mjs'

const f=trial()
let client
try{
  writeFileSync(join(f.root,'config.toml'),[
    'model_provider="probe"','check_for_update_on_startup=false','[model_providers.probe]',
    'name="Offline"','base_url="http://127.0.0.1:1/v1"','wire_api="responses"'
  ].join('\n'))
  client=await connect(f.root,()=>{},{options:[...learningOptions(f.root),
    '-c','mcp_servers.toknow.env.TOKNOW_PROJECT_UID='+JSON.stringify(f.a),'-c','features.shell_tool=false']})
  const {thread}=await client.request('thread/start',{cwd:f.root,ephemeral:true,approvalPolicy:'never',sandbox:'read-only'})
  const s=await client.request('mcpServerStatus/list',{threadId:thread.id})
  assert.ok(!s.nextCursor)
  assert.deepEqual(s.data.map(r=>r.name),['toknow'])
  assert.deepEqual(Object.keys(s.data[0].tools).sort(),['find_material','list_project_materials','read_figure','read_material'])
  console.log('Codex project tools verified without inference')
}finally{
  await client?.close()
  await f.close()
}
