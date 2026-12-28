import {execFileSync} from 'node:child_process'
import {join,resolve,dirname,relative} from 'node:path'
import {fileURLToPath} from 'node:url'
import {copyFileSync,mkdirSync,readFileSync,writeFileSync,existsSync,mkdtempSync,rmSync,cpSync,readdirSync} from 'node:fs'
import {createHash} from 'node:crypto'
const cwd=fileURLToPath(new URL('../',import.meta.url))
process.chdir(cwd)
if(process.platform!=='win32'||process.arch!=='x64')throw Error('WINDOWS_X64_REQUIRED')
const {version}=JSON.parse(readFileSync('package.json'))
if(!/^\d+\.\d+\.\d+$/.test(version)||version!==JSON.parse(readFileSync('package-lock.json')).version)
  throw Error('INVALID_RELEASE_VERSION')
const run=(file,args,dir=cwd)=>execFileSync(file,args,{cwd:dir,stdio:'inherit',windowsHide:true})
const deps=resolve('.tmp/bundle')
mkdirSync(deps,{recursive:true})
const license=join(deps,'node-'+process.version+'-license.txt')
if(!existsSync(license))run('curl.exe',['-fsSL','--max-time','45','https://raw.githubusercontent.com/nodejs/node/'+process.version+'/LICENSE','-o',license])
if(!readFileSync(license,'utf8').startsWith('Node.js is licensed')||readFileSync(license).length<50000)throw Error('NODE_LICENSE_MISSING')
for(const f of ['package.json','package-lock.json'])copyFileSync(f,join(deps,f))
run(process.execPath,[join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js'),'ci','--ignore-scripts','--no-audit','--no-fund','--omit=dev','--prefer-offline'],deps)
const out=resolve('dist')
mkdirSync(out,{recursive:true})
const stage=mkdtempSync(resolve('.tmp/pack-'))
const app=join(stage,'app'),zip=join(stage,'app.zip')
const csc=join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
const info=join(stage,'Release.cs')
function compile(path,args=[]){
  run(csc,['/nologo','/codepage:65001','/platform:x64','/target:winexe','/optimize+','/out:'+path,
    '/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll',...args,info,resolve('scripts/Windows.cs'),resolve('scripts/Maintenance.cs')])
}
try{
  writeFileSync(info,[
    'using System.Reflection;',
    '[assembly: AssemblyTitle("ToKnow")]',
    '[assembly: AssemblyProduct("ToKnow")]',
    '[assembly: AssemblyVersion("'+version+'.0")]',
    '[assembly: AssemblyFileVersion("'+version+'.0")]',
    '[assembly: AssemblyInformationalVersion("'+version+'")]'
  ].join('\n'))
  const files=execFileSync('git',['ls-files','-z','--','src'],{encoding:'utf8'}).split('\0').filter(Boolean)
  for(const f of [...files,'package.json','package-lock.json','learning/AGENTS.md','learning/memory.mjs','MAINTENANCE.md','WINDOWS.md']){
    if(!/\.(mjs|js|css|html|sql|json|md)$/.test(f))throw Error('UNEXPECTED_INPUT')
    mkdirSync(dirname(join(app,f)),{recursive:true})
    copyFileSync(f,join(app,f))
  }
  const modules=join(deps,'node_modules')
  // The desk loads the UMD icon bundle, not the individual ESM icons.
  // PDF.js needs both browser and Node workers, CMaps and standard fonts.
  cpSync(modules,join(app,'node_modules'),{recursive:true,filter:f=>{
    const path=relative(modules,f).replaceAll('\\','/')
    if(path.split('/').includes('.bin'))return false
    if(path.startsWith('lucide/dist/'))return ['lucide/dist/umd','lucide/dist/umd/lucide.min.js'].includes(path)
    if(path.startsWith('pdfjs-dist/')){
      if(/^pdfjs-dist\/(legacy\/)?build\//.test(path))return /\/(pdf(\.worker)?\.mjs|LICENSE[^/]*)$/.test(path)
      if(/^pdfjs-dist\/(legacy\/)?(types|web|image_decoders)(\/|$)/.test(path))return false
    }
    return true
  }})
  copyFileSync(license,join(app,'NODE-LICENSE.txt'))
  copyFileSync(process.execPath,join(app,'node.exe'))
  writeFileSync(join(app,'version.txt'),version)
  compile(join(app,'ToKnow.exe'))
  compile(join(app,'Launch.exe'),['/define:STUB'])
  const manifest=[]
  for(const entry of readdirSync(app,{recursive:true,withFileTypes:true})){
    if(!entry.isFile())continue
    const path=join(entry.parentPath,entry.name)
    const digest=createHash('sha256').update(readFileSync(path)).digest('hex')
    manifest.push(digest+'\t'+relative(app,path).replaceAll('\\','/'))
  }
  writeFileSync(join(app,'release.tsv'),manifest.sort().join('\n')+'\n')
  run('tar.exe',['-a','-cf',zip,'.'],app)
  const checksum=join(stage,'sha256.txt')
  writeFileSync(checksum,createHash('sha256').update(readFileSync(zip)).digest('hex'))
  const setup=join(out,'ToKnow-'+version+'-win-x64.exe')
  compile(setup,['/define:SETUP','/resource:'+zip+',payload','/resource:'+checksum+',checksum'])
  const sha=createHash('sha256').update(readFileSync(setup)).digest('hex')
  writeFileSync(setup+'.sha256',sha+'\n')
  console.log(setup,sha)
}finally{rmSync(stage,{recursive:true,force:true,maxRetries:4})}
