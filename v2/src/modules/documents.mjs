import {z} from 'zod'
import {terms} from '../core/index.mjs'
import {turnText} from './archive.mjs'
import {learningText} from './learning.mjs'
import {resourceText} from './resources.mjs'
import {dailyText} from './daily.mjs'
import {rebuildBooks} from './chapters.mjs'
import {compareEdition} from './citations.mjs'

// Text access stays local. Neither MCP tool can read the transcript or search it.
export function documents({sql,transaction},catalog) {
  const readers={
    daily(obj,version) {
      const row=sql('SELECT title,detail FROM daily_entries WHERE object_id=? AND version=?').get(obj.id,version)
      if(row) return dailyText(row)
    },
    turn(obj,version) {
      if(version!==1) return
      const row=sql('SELECT user_text AS user,assistant_text AS assistant FROM transcripts WHERE source_id=?')
        .get(obj.origin)
      if(row) return turnText(row)
    },
    learning(obj,version) {
      const row=sql('SELECT payload FROM revisions WHERE topic=? AND version=?').get(obj.origin,version)
      if(row) return learningText(JSON.parse(row.payload))
    },
    resource(obj,version) {
      const row=sql('SELECT title,body FROM resources WHERE object_id=? AND version=?').get(obj.id,version)
      if(row) return resourceText(row)
    }
  }
  function read(uid,version) {
    const obj=catalog.byId(uid)
    if (!obj || !sql("SELECT 1 FROM available WHERE id=?").get(obj.id) || !Object.hasOwn(readers,obj.kind)) return
    const rev=version===undefined?obj.version:z.number().int().positive().parse(version)
    const text=readers[obj.kind](obj,rev)
    if (text!==undefined) return {uid,kind:obj.kind,version:rev,text}
  }
  // Explicit maintenance only. Readers see the previous complete index until commit.
  function rebuild() {
    return transaction(()=>{
      sql("INSERT INTO terms(terms) VALUES('delete-all')").run()
      const insert=sql('INSERT INTO terms(rowid,domain,words) VALUES(?,?,?)')
      const scan=sql('SELECT id,origin,version,head FROM objects WHERE kind=? ORDER BY head')
      let count=0
      for(const [kind,reader] of Object.entries(readers)) {
        for(const obj of scan.iterate(kind)) {
          const book=kind==='resource' && sql('SELECT 1 FROM books WHERE object_id=? AND version=?').get(obj.id,obj.version)
          const text=book?sql('SELECT title FROM resources WHERE object_id=? AND version=?').get(obj.id,obj.version)?.title:reader(obj,obj.version)
          if(text===undefined) throw Error('MISSING_DOCUMENT')
          insert.run(obj.head,kind,terms(text))
          count++
        }
      }
      rebuildBooks(sql,compareEdition)
      return count
    })
  }
  return {read,rebuild}
}
