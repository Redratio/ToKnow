import {existsSync,lstatSync,readFileSync,readdirSync,renameSync,writeFileSync,unlinkSync,rmdirSync} from 'node:fs'
import {basename,dirname,join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'

const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
const managed=/^build-[0-9a-f]{32}$/
const regular=file=>lstatSync(file,{throwIfNoEntry:false})?.isFile()

// Remove only files whose names AND contents still match the manifest
// registered after installation. Never recurse through unknown directories.
function expire(folder,digest){
  const manifest=join(folder,'release.tsv')
  if(!lstatSync(folder,{throwIfNoEntry:false})?.isDirectory()||!regular(manifest)||hash(manifest)!==digest)return false
  const files=[],dirs=new Set()
  for(const line of readFileSync(manifest,'utf8').trim().split('\n')){
    const [expected,name]=line.split('\t')
    if(!name||!/^[0-9a-f]{64}$/.test(expected))return false
    let path=folder
    const parts=name.split('/')
    if(parts.some(p=>!p||p==='.'||/[\\:\x00-\x1f]|[. ]$/.test(p)))return false
    for(const part of parts.slice(0,-1)){
      path=join(path,part)
      if(!lstatSync(path,{throwIfNoEntry:false})?.isDirectory())return false
      dirs.add(path)
    }
    const file=join(path,parts.at(-1))
    if(!regular(file)||hash(file)!==expected)return false
    files.push(file)
  }
  if(!files.includes(join(folder,'node.exe'))||!files.includes(join(folder,'Launch.exe')))return false
  // Windows refuses to remove a running node executable. Try it first.
  const node=join(folder,'node.exe')
  unlinkSync(node)
  for(const file of files)if(file!==node)unlinkSync(file)
  unlinkSync(manifest)
  for(const dir of [...dirs].sort((a,b)=>b.length-a.length).concat(folder)){
    if(!readdirSync(dir).length)rmdirSync(dir)
  }
  return true
}

export function recordBuild(build){
  const root=dirname(build),name=basename(build)
  if(!managed.test(name)||readFileSync(join(root,'current.txt'),'utf8').split(/\r?\n/)[1]!==name)
    throw Error('INACTIVE_BUILD')
  const history=join(root,'installed-builds.json')
  const past=existsSync(history)?JSON.parse(readFileSync(history,'utf8')):[]
  const keep=[{name,digest:hash(join(build,'release.tsv'))}]
  const seen=new Set([name])
  let removed=0
  for(const item of past){
    if(!managed.test(item.name)||seen.has(item.name)||!existsSync(join(root,item.name)))continue
    seen.add(item.name)
    if(keep.length<3){keep.push(item);continue}
    try{
      if(expire(join(root,item.name),item.digest))removed++
    }catch{keep.push(item)}
  }
  const temp=history+'.'+randomUUID()
  writeFileSync(temp,JSON.stringify(keep),{flag:'wx',flush:true})
  renameSync(temp,history)
  return {status:'tracked',removed}
}

export function olderCopies(root,now=Date.now()){
  if(!existsSync(root))return []
  const copies=readdirSync(root,{withFileTypes:true}).filter(d=>d.isDirectory()&&/^before-v\d+-[a-zA-Z0-9_-]+$/.test(d.name))
    .map(d=>({name:d.name,stamp:lstatSync(join(root,d.name)).birthtimeMs}))
  return copies.sort((a,b)=>b.stamp-a.stamp).slice(3).filter(d=>now-d.stamp>=30*86400000)
}
