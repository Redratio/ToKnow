import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { root,workspace } from './paths.mjs'

export {root,workspace}
export const cwd=fileURLToPath(new URL('../learning/',import.meta.url))
export const instructions=readFileSync(join(cwd,'AGENTS.md'),'utf8')

// Only the launched process gets this configuration. No global MCP registration.
export function learningOptions(dataDir=root,topicUid,hosted=false) {
  const script=fileURLToPath(new URL('./server.mjs',import.meta.url))
  const settings={
    command:process.execPath,args:[script],
    env:{TOKNOW_MODE:'assistant',TOKNOW_WORKSPACE:workspace,TOKNOW_DATA_DIR:dataDir}
  }
  if(topicUid!==undefined) settings.env.TOKNOW_TOPIC_UID=topicUid
  if(hosted) settings.env.TOKNOW_PROFILE_HOST='archive'
  return ['-c','mcp_servers.toknow.command='+JSON.stringify(settings.command),
    '-c','mcp_servers.toknow.args='+JSON.stringify(settings.args),
    ...Object.entries(settings.env).flatMap(([k,v])=>['-c','mcp_servers.toknow.env.'+k+'='+JSON.stringify(v)])]
}
