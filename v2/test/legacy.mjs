import { mkdirSync,readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export function legacy(root,version) {
  const dir=join(root,'study')
  mkdirSync(dir,{recursive:true})
  const db=new DatabaseSync(join(dir,'toknow-probe.sqlite'))
  for(let i=1;i<=version;i++) db.exec(readFileSync(new URL('../src/db/'+String(i).padStart(3,'0')+'.sql',import.meta.url),'utf8'))
  db.exec('PRAGMA user_version='+version)
  return db
}
