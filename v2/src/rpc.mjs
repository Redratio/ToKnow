import { spawn,spawnSync,execFile } from 'node:child_process'
import {promisify} from 'node:util'
import {existsSync} from 'node:fs'
import {join,isAbsolute} from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as wait } from 'node:timers/promises'

// Never expose raw account errors. Only transient reads may be retried.
export function accountFailure(message) {
  if(typeof message!=='string') return 'unknown'
  if(/unauthorized|forbidden|\b40[13]\b|invalid_grant|not logged in/i.test(message)) return 'authentication'
  if(/\b429\b|rate limit/i.test(message)) return 'limited'
  if(/workspace routing discovery timed out/i.test(message)) return 'routing'
  if(/timed? ?out|connection reset|temporarily unavailable|\b50[234]\b|error sending request/i.test(message)) return 'transient'
  return 'unknown'
}
const reasons={routing:'工作区路由超时',transient:'连接暂时不可用',limited:'请求受限',
  authentication:'登录状态或权限异常',unknown:'服务未返回可识别的原因'}
export async function subscriptionRequest(sendOnce,method,params,delay=wait) {
  if(method!=='account/read') return sendOnce(method,params)
  for(let attempt=0;attempt<2;attempt++) {
    try {return await sendOnce(method,params)}
    catch(error) {
      const kind=accountFailure(error?.message)
      if(attempt || params?.refreshToken!==false || !['routing','transient'].includes(kind))
        throw Object.assign(Error('Codex 账户读取失败（'+reasons[kind]+'），未发出模型请求。'),
          {code:'CODEX_ACCOUNT_'+kind.toUpperCase()})
      await delay(1000)
    }
  }
}
let executable
// Explorer-launched processes don't inherit the Codex desktop shell's PATH.
function onPath(){
  if(process.platform!=='win32')return 'codex'
  if(executable&&existsSync(executable))return executable
  const dirs=(process.env.PATH??'').split(';').filter(isAbsolute)
  return executable=dirs.map(dir=>join(dir,'codex.exe')).find(file=>existsSync(file))
}
function discovery(){
  return [join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',
      '[Console]::OutputEncoding=[Text.Encoding]::UTF8; (Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1).InstallLocation'],
    {encoding:'utf8',timeout:6000,windowsHide:true}]
}
function installed(result){
  const dir=result.stdout?.trim()
  if(dir&&isAbsolute(dir)){
    const file=join(dir,'app','resources','codex.exe')
    if(existsSync(file))executable=file
  }
  return !!executable
}
let checking,lastMiss=0
export async function codexAvailable(){
  if(onPath())return true
  if(!process.env.SystemRoot||Date.now()-lastMiss<30000)return false
  return checking??=promisify(execFile)(...discovery()).then(installed,()=>false)
    .then(found=>{if(!found)lastMiss=Date.now();return found})
    .finally(()=>{checking=undefined})
}
export function codexCommand(){
  const command=onPath()
  if(command)return command
  if(process.env.SystemRoot)installed(spawnSync(...discovery()))
  if(!executable)throw Error('CODEX_NOT_FOUND')
  return executable
}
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
  const proc = spawn(codexCommand(),[...args,...options],{cwd:home,env,windowsHide:true})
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
  function sendOnce(method,params) {
    return new Promise((ok,fail)=>{
      if(stopped || closing) return fail(Error('Codex unavailable'))
      const token = ++id
      const timeout = setTimeout(()=>{
        pending.delete(token)
        fail(Error('Timeout: '+method))
      },20000)
      pending.set(token, msg=>{
        clearTimeout(timeout)
        if(subscription && method==='account/read' && msg.error) return fail(msg.error)
        if (msg.error) fail(Error(method+': '+(subscription?'request failed':msg.error.message)))
        else ok(msg.result)
      })
      send({method,params,id:token})
    })
  }
  const request=subscription?subscriptionRequest.bind(null,sendOnce):sendOnce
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
