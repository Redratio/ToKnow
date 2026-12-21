import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

export function probeEnv(home) {
  const env = home ? {CODEX_HOME:home} : {}
  for (const name of ['PATH','SystemRoot','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','PATHEXT'])
    if(process.env[name]) env[name]=process.env[name]
  return env
}
export async function connect(home,onEvent=()=>{},{subscription=false,options=[],onForm,onDisconnect,research=false}={}) {
  const env = probeEnv(subscription ? process.env.CODEX_HOME : home)
  const args = ['app-server','--listen','stdio://']
  if (subscription) args.push('-c','model_provider="openai"','-c','project_doc_max_bytes=0',
    '-c','features.multi_agent=false','-c','features.hooks=false','-c','features.apps=false',
    '-c',research?'web_search="live"':'web_search="disabled"','-c','model_reasoning_effort="low"')
  const proc = spawn('codex',[...args,...options],{cwd:home,env,windowsHide:true})
  const pending = new Map()
  let id = 0,stopped=false,closing=false
  function disconnect(reason) {
    if (stopped) return
    stopped=true
    for (const reject of pending.values()) reject({error:{message:reason}})
    pending.clear()
    if (!closing) onDisconnect?.()
  }
  proc.on('error',()=>disconnect('Codex unavailable'))
  proc.stdin.on('error',()=>disconnect('Codex input closed'))
  function send(message) {
    if (!stopped && proc.stdin.writable) proc.stdin.write(JSON.stringify(message)+'\n')
  }
  function request(method,params,retry=true) {
    return new Promise((ok,fail)=>{
      if(stopped || closing) return fail(Error('Codex unavailable'))
      const token = ++id
      const timeout = setTimeout(()=>{
        pending.delete(token)
        fail(Error('Timeout: '+method))
      },20000)
      pending.set(token, msg=>{
        clearTimeout(timeout)
        if(subscription && method==='account/read' && msg.error?.message==='workspace routing discovery timed out') {
          if(retry) return ok(request(method,params,false))
          return fail(Error('Codex 工作区路由发现超时，未发出模型请求。'))
        }
        if (msg.error) fail(Error(method+': '+(subscription?'request failed':msg.error.message)))
        else ok(msg.result)
      })
      send({method,params,id:token})
    })
  }
  proc.stderr.on('data',s=>{if(!subscription && process.env.PROBE_DEBUG) console.error(String(s).slice(0,500))})
  createInterface({input:proc.stdout}).on('line',line=>{
    if(stopped || closing) return
    let msg
    try { msg=JSON.parse(line) } catch { disconnect('Invalid Codex response');return }
    if (!msg || typeof msg!=='object') return disconnect('Invalid Codex response')
    if (msg.method) {
      onEvent(msg)
      if (!subscription && process.env.PROBE_DEBUG && /mcp/i.test(msg.method)) console.log(JSON.stringify(msg).slice(0,500))
      if (msg.id != null) {
        if (msg.method==='mcpServer/elicitation/request' && onForm) {
          Promise.resolve().then(()=>onForm(msg.params)).catch(()=>({action:'decline'}))
            .then(result=>{if(proc.stdin.writable) send({id:msg.id,result})})
        } else send({id:msg.id,error:{code:-32601,message:'Unsupported'}})
      }
      return
    }
    pending.get(msg.id)?.(msg)
    pending.delete(msg.id)
  })
  const exited = new Promise(done=>{
    proc.once('close',code=>{disconnect('Exited '+code);done()})
    // Descendants on Windows may keep a pipe open after app-server exits.
    proc.once('exit',code=>{
      if(closing) {
        proc.stdout.destroy()
        proc.stderr.destroy()
        disconnect('Exited '+code)
        done()
      }
    })
  })
  async function close() {
    if(closing) return exited
    closing=true
    proc.stdin.end()
    const stop = setTimeout(()=>{
      proc.kill()
      proc.stdin.destroy()
      proc.stdout.destroy()
      proc.stderr.destroy()
    },2000)
    await exited
    clearTimeout(stop)
  }
  try {
    await request('initialize',{clientInfo:{name:'toknow_probe',version:'0.1.0'},capabilities:{experimentalApi:true}})
    send({method:'initialized',params:{}})
    return {request,close}
  } catch (error) { await close(); throw error }
}
