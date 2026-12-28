import {createHash,randomUUID} from 'node:crypto'
import {existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {basename,dirname,join} from 'node:path'

const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const marker='.toknow-managed.json'
const config=join('.codex','config.toml')
const instructions='AGENTS.md'

// A dedicated project, never the user's ~/.codex or a development checkout.
// Only an explicit request may create it. Upgrades refresh intact generated
// files and leave any user edits (including a removed config) alone.
export function assistantProject(build,{create=false}={}){
  const base=dirname(build)
  const path=join(base,'Assistant')
  if(!create&&!existsSync(path))return {status:'absent'}
  const id=basename(build)
  if(!/^build-[a-f0-9]{32}$/.test(id)||readFileSync(join(base,'current.txt'),'utf8').split(/\r?\n/)[1]!==id)
    throw Error('INACTIVE_BUILD')
  const node=join(build,'node.exe')
  const script=join(build,'learning','memory.mjs')
  if(![node,script].every(file=>lstatSync(file).isFile()))throw Error('INCOMPLETE_BUILD')
  const files={
    [instructions]:readFileSync(join(build,'learning',instructions)),
    [config]:'[mcp_servers.toknow]\ncommand = '+JSON.stringify(node)+'\nargs = '+JSON.stringify([script])+'\n'
  }
  const hashes=Object.fromEntries(Object.entries(files).map(([name,data])=>[name,hash(data)]))
  const manifest=JSON.stringify({format:1,hashes})
  if(!existsSync(path)){
    const temp=mkdtempSync(join(base,'.assistant-'))
    try{
      mkdirSync(join(temp,'.codex'))
      for(const [name,data] of Object.entries(files))writeFileSync(join(temp,name),data,{flag:'wx'})
      writeFileSync(join(temp,marker),manifest,{flag:'wx'})
      renameSync(temp,path)
      return {status:'created',path}
    }finally{rmSync(temp,{force:true,recursive:true,maxRetries:3})}
  }
  const changed={status:'custom'}
  const targets=[instructions,config,marker]
  let saved
  try{
    if(!lstatSync(path).isDirectory()||!lstatSync(join(path,'.codex')).isDirectory()||
      !targets.every(name=>lstatSync(join(path,name)).isFile()))return changed
    saved=JSON.parse(readFileSync(join(path,marker),'utf8'))
    if(saved?.format!==1)return changed
    for(const name of Object.keys(files)){
      const actual=hash(readFileSync(join(path,name)))
      if(actual!==saved.hashes?.[name]&&actual!==hashes[name])return changed
    }
  }catch{return changed}
  // Replacing one file at a time permits retry after an interrupted update.
  for(const [name,data] of Object.entries({...files,[marker]:manifest})){
    const dest=join(path,name)
    const prior=hash(readFileSync(dest))
    if(prior===hash(data))continue
    if(name!==marker&&prior!==saved.hashes[name])return changed
    const temp=dest+'.'+randomUUID()
    try{
      writeFileSync(temp,data,{flag:'wx',flush:true})
      if(hash(readFileSync(dest))!==prior)return changed
      renameSync(temp,dest)
    }finally{rmSync(temp,{force:true})}
  }
  return {status:'ready',path}
}
