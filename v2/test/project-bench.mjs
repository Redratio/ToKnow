import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,rmSync,statSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {openStore,services} from '../src/store.mjs'
import {databaseName,wrapDatabase} from '../src/db/database.mjs'

const count=Number(process.argv[2]??10000)
assert.ok(Number.isSafeInteger(count)&&count>=10&&count<=100000)
const root=mkdtempSync(join(tmpdir(),'tk-scope-bench-')),file=join(root,'learning',databaseName)
const topic='同主题检索样本',text='共同检索词'
const sample={title:'模拟资料',source:'生成样本',format:'text',topics:[topic],body:text,share:true}
function measure(fn){
  for(let i=0;i<8;i++)fn()
  const ms=Array.from({length:100},()=>{const t=performance.now();fn();return performance.now()-t}).sort((a,b)=>a-b)
  return {median:+ms[49].toFixed(3),p95:+ms[94].toFixed(3)}
}
try{
  const s=openStore(root,'learning')
  const name='目标项目'
  const project=s.projects.create({kind:'project',name}).uid
  const {uid}=s.library.put({...sample,key:'target'})
  s.projects.attach({project,uid,topic,version:1,expectedRevision:0,excerpts:true})
  const reader=s.projects.forAssistant(project)
  const bench=()=>({
    exact:measure(()=>assert.equal(s.projects.list({kind:'project',name}).items[0].uid,project)),
    fuzzy:measure(()=>assert.equal(s.projectBridge.suggest('之前目标项目的那个样本').items[0].uid,project)),
    shelf:measure(()=>assert.equal(s.projects.materials({project}).items.length,1)),
    commonText:measure(()=>{const hits=reader.find({topic,text});assert.equal(hits.items.length,1);assert.equal(hits.items[0].uid,uid)})
  })
  try{
    const initial=bench()
    const db=new DatabaseSync(file)
    try{
      db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE')
      const source=services({...wrapDatabase(db),transaction:fn=>fn()})
      const insert=db.prepare('INSERT INTO project_books(project,book,edition,topic,revision,excerpts,enabled) VALUES(?,?,1,?,1,1,1)')
      const node=db.prepare("INSERT INTO project_nodes(uid,kind,name,name_key,purpose,state,revision) VALUES(?,'project',?,?,'','active',1)")
      const book=db.prepare('SELECT id FROM objects WHERE uid=?')
      const recent=[]
      for(let i=0;i<count;i++){
        const id=node.run(randomUUID(),'样本'+i,'样本'+i).lastInsertRowid
        const added=source.library.put({...sample,key:'sample'+i,body:text+' '+i})
        recent.push(book.get(added.uid).id)
        if(recent.length>10)recent.shift()
        for(const item of recent)insert.run(id,item,topic)
      }
      db.exec('COMMIT; ANALYZE; PRAGMA wal_checkpoint(TRUNCATE)')
      const size=db.prepare('SELECT count(*) links FROM project_books').get()
      if(process.argv.includes('--plan')){
        const connection=wrapDatabase(db)
        const report=services({...connection,sql(query){
          if(query.includes('book_fts MATCH')){
            const params=Array(query.split('?').length-1).fill(null)
            console.log(db.prepare('EXPLAIN QUERY PLAN '+query).all(...params).map(r=>r.detail))
          }
          return connection.sql(query)
        }})
        report.projects.forAssistant(project).find({topic,text})
      }
      console.log(JSON.stringify({projects:count+1,books:count+1,...size,bytes:statSync(file).size,initial,loaded:bench()}))
    }finally{db.close()}
  }finally{s.close()}
}finally{rmSync(root,{recursive:true,force:true,maxRetries:4})}
