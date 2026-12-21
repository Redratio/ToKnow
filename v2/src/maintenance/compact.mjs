import { DatabaseSync } from 'node:sqlite'
import { encodeMessages,decodeMessages } from '../modules/message-codec.mjs'

// This routine receives a private staging copy, never an open live workspace.
// Restart each batch by rowid. Updating a row never mutates an active cursor.
export function compactCandidate(file) {
  const db=new DatabaseSync(file)
  let changed=0
  try {
    const next=db.prepare(`SELECT rowid FROM transcripts WHERE rowid>? AND messages IS NOT NULL
      AND message_digest IS NULL ORDER BY rowid LIMIT 256`)
    const read=db.prepare('SELECT messages,message_digest,user_text,assistant_text FROM transcripts WHERE rowid=?')
    const update=db.prepare('UPDATE transcripts SET messages=?,message_digest=? WHERE rowid=?')
    let offset=0
    while(true) {
      const rows=next.all(offset)
      if(!rows.length) break
      db.exec('BEGIN')
      for(const {rowid} of rows) {
        const row=read.get(rowid)
        const original=decodeMessages(row)
        const {json,digest}=encodeMessages(row.user_text,row.assistant_text,original)
        if(!digest) continue
        update.run(json,digest,rowid)
        if(JSON.stringify(decodeMessages(read.get(rowid)))!==JSON.stringify(original)) throw Error('COMPACTION_MISMATCH')
        changed++
      }
      db.exec('COMMIT')
      offset=rows.at(-1).rowid
    }
    db.exec('VACUUM')
    return changed
  } finally {db.close()}
}
