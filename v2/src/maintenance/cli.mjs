import { parseArgs } from 'node:util'
import { join,resolve } from 'node:path'
import { checkDatabase,readDatabase } from './check.mjs'
import { compactCopy,repairCopy,restoreSnapshot,saveSnapshot,upgradeCopy } from './snapshots.mjs'
import { databaseName,workspaceDirectory,wrapDatabase } from '../db/database.mjs'
import { openStore,services } from '../store.mjs'
import { exportRecords,verifyRecords } from './export.mjs'
import { storageUsage } from './usage.mjs'
import { lstatSync,readFileSync,writeFileSync } from 'node:fs'
import { backupDue,listPoints,recoveryKey,recoverPoint } from './vault.mjs'

const inspect=new Map([['check',checkDatabase],['storage',storageUsage]])
const copies=new Map([['upgrade-copy',upgradeCopy],['repair-copy',repairCopy],
  ['compact-copy',compactCopy],['restore',restoreSnapshot]])
const usage=`npm run data -- check|storage|audit|status --root <data> --workspace <name>
npm run data -- recheck --root <data> --workspace <name> --seq <event>
npm run data -- backup|export --root <data> --workspace <name> --path <output> [--gzip (export only)]
npm run data -- restore|upgrade-copy|repair-copy|compact-copy --root <data> --workspace <new-name> --path <source>
npm run data -- verify-export --path <directory>
npm run data -- vault-key --key <new-key-file>
npm run data -- vault-save|vault-list --root <data> --workspace <name> --path <vault> --key <file>
npm run data -- vault-restore --workspace <name> --path <vault> --key <file> --point <id> --root <data> --destination <new-name>`
function requireArgs(v,keys) {
  if(!keys.every(k=>v[k]) || Object.keys(v).some(k=>!keys.includes(k))) throw Error('INVALID_COMMAND')
}
async function run() {
  const {values:v,positionals:[command,...extra]}=parseArgs({
    options:{root:{type:'string'},workspace:{type:'string'},path:{type:'string'},seq:{type:'string'},gzip:{type:'boolean'},
      key:{type:'string'},point:{type:'string'},destination:{type:'string'}},
    allowPositionals:true
  })
  if(extra.length) throw Error('INVALID_COMMAND')
  if(command==='vault-key') {
    requireArgs(v,['key'])
    writeFileSync(resolve(v.key),recoveryKey(),{flag:'wx',mode:0o600,flush:true})
    return {status:'created'}
  }
  if(['vault-save','vault-list','vault-restore'].includes(command)) {
    const fields=['root','workspace','path','key']
    if(command==='vault-restore') fields.push('point','destination')
    requireArgs(v,fields)
    const stat=lstatSync(v.key)
    if(!stat.isFile() || stat.size!==32) throw Error('INVALID_KEY_FILE')
    const key=readFileSync(v.key)
    const path=resolve(v.path),root=resolve(v.root)
    workspaceDirectory(root,v.workspace)
    try {
      if(command==='vault-save') return await backupDue(root,v.workspace,path,key)
      if(command==='vault-list') return listPoints(path,key,v.workspace)
      return await recoverPoint(path,key,v.workspace,v.point,root,v.destination)
    } finally {key.fill(0)}
  }
  if(command==='verify-export') {
    requireArgs(v,['path'])
    return verifyRecords(resolve(v.path))
  }
  const keys=['root','workspace']
  if(copies.has(command) || command==='backup' || command==='export') keys.push('path')
  if(command==='export' && v.gzip) keys.push('gzip')
  if(command==='recheck') {
    if(!/^[1-9]\d*$/.test(v.seq??'') || !Number.isSafeInteger(Number(v.seq))) throw Error('INVALID_COMMAND')
    keys.push('seq')
  }
  requireArgs(v,keys)
  const root=resolve(v.root)
  const file=join(workspaceDirectory(root,v.workspace),databaseName)
  if(inspect.has(command)) return inspect.get(command)(file)
  if(copies.has(command)) return copies.get(command)(resolve(v.path),root,v.workspace)
  if(command==='backup') return saveSnapshot(root,v.workspace,resolve(v.path))
  if(command==='export') return exportRecords(root,v.workspace,resolve(v.path),{gzip:v.gzip})
  if(!['audit','status','recheck'].includes(command)) throw Error('INVALID_COMMAND')
  // Do not create or migrate a misspelled source.
  const reader=readDatabase(file)
  try {
    if(command==='status') {
      const db=wrapDatabase(reader)
      const {audit}=services(db)
      return db.view(()=>({state:audit.state(),issues:audit.issues()}))
    }
  } finally {reader.close()}
  const store=openStore(root,v.workspace)
  try {
    const batch=command==='audit'?store.audit.run():store.audit.recheck(Number(v.seq))
    return {batch,state:store.audit.state(),issues:store.audit.issues()}
  } finally {store.close()}
}

try {
  console.log(JSON.stringify(await run(),null,2))
} catch(error) {
  const label=error.code??error.message
  console.error(/^[A-Z_]+$/.test(label)?label:'MAINTENANCE_FAILED')
  if(label==='INVALID_COMMAND' || label?.startsWith('ERR_PARSE_ARGS')) console.error(usage)
  process.exitCode=1
}
