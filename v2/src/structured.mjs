import {spawn} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {probeEnv} from './rpc.mjs'

// Only the schema touches disk. Never put conversation data on the command line.
export async function structuredTurn({instruction,packet,schema,model,effort,timeout}) {
  const cwd=mkdtempSync(join(tmpdir(),'toknow-structured-'))
  try {
    writeFileSync(join(cwd,'output.json'),JSON.stringify(schema))
    const args=['exec','--ignore-user-config','--ephemeral','--no-subagents','--skip-git-repo-check',
      '--sandbox','read-only','--json','-m',model,'--output-schema','output.json']
    for(const option of ['model_reasoning_effort="'+effort+'"','web_search="disabled"','features.shell_tool=false',
      'features.unified_exec=false','features.hooks=false','features.apps=false','project_doc_max_bytes=0'])
      args.push('-c',option)
    return await new Promise((resolve,reject)=>{
      const proc=spawn('codex',[...args,'-'],{cwd,windowsHide:true,env:probeEnv(process.env.CODEX_HOME),
        stdio:['pipe','pipe','ignore'],timeout})
      let data='',failed=false
      proc.stdout.setEncoding('utf8')
      proc.stdout.on('data',chunk=>{
        if(data.length+chunk.length>65536) {failed=true;proc.kill()}
        else data+=chunk
      })
      proc.on('error',()=>{failed=true})
      proc.stdin.on('error',()=>{failed=true})
      proc.on('close',code=>{
        try {
          if(code!==0 || failed) throw Error()
          const events=data.trim().split(/\r?\n/).map(line=>JSON.parse(line))
          const replies=events.filter(e=>e.type==='item.completed' && e.item.type==='agent_message')
          if(events.at(-1)?.type!=='turn.completed' || replies.length!==1 ||
            events.some(e=>e.item && !['agent_message','reasoning'].includes(e.item.type))) throw Error()
          resolve(JSON.parse(replies[0].item.text))
        } catch {reject(Error('STRUCTURED_TURN_UNAVAILABLE'))}
      })
      proc.stdin.end(instruction+'\n'+JSON.stringify(packet))
    })
  } finally {rmSync(cwd,{recursive:true,force:true,maxRetries:3})}
}
