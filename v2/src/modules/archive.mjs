import { key,transcript } from './contracts.mjs'
import { z } from 'zod'
import { fingerprint } from '../images.mjs'
import { encodeMessages,decodeMessages } from './message-codec.mjs'
import { containsSecret } from '../core/privacy.mjs'

export const turnText=t=>t.user+'\n'+t.assistant
export function publishTurn(catalog,t,at) {
  catalog.publish({kind:'turn',origin:t.sourceId,version:1,source:t.sourceId,action:'turn.archived',
    at,text:turnText(t)})
}
export function archiveModule({sql,transaction},catalog,policy) {
  function excluded(thread) {
    return !!sql('SELECT 1 FROM excluded_threads WHERE id=?').get(key.parse(thread))
  }
  function exclude(thread) {
    sql('INSERT OR IGNORE INTO excluded_threads VALUES(?)').run(key.parse(thread))
    return {status:'skipped'}
  }

  // Local adapter only. No transcript retrieval or capture tool is exposed to the model.
  function archive(input,images=new Map(),approvedUpdates=[],dailyOnly=false,recordedAt) {
    if (input?.policy === 'skip') return {status:'skipped'}
    const t = transcript.parse(input)
    if([t.user,t.assistant,...(t.messages??[]).map(m=>m.text)].some(containsSecret)) return {status:'skipped'}
    return transaction(() => {
      if (policy.guard.paused() || excluded(t.conversationId) || !policy.canStore('turn',t.sourceId)) return {status:'skipped'}
      const digests = new Set(t.messages?.flatMap(m=>m.parts?.filter(p=>p.type==='image').map(p=>p.digest)??[]))
      if (!t.user && !digests.size) throw Error('EMPTY_MESSAGE')
      const old = sql('SELECT * FROM transcripts WHERE source_id=?').get(t.sourceId)
      if (old) return {status: old.user_text === t.user && old.assistant_text === t.assistant &&
        old.conversation_id === t.conversationId && JSON.stringify(decodeMessages(old))===JSON.stringify(t.messages??null)
        ? 'duplicate' : 'key_conflict'}
      const encoded=encodeMessages(t.user,t.assistant,t.messages)
      sql('INSERT INTO transcripts(source_id,conversation_id,user_text,assistant_text,messages,message_digest,daily_only) VALUES(?,?,?,?,?,?,?)')
        .run(t.sourceId,t.conversationId,t.user,t.assistant,encoded.json,encoded.digest,Number(dailyOnly))
      for (const digest of digests) {
        const image=images.get(digest)
        if (!image || fingerprint(image.bytes)!==digest) throw Error('INVALID_IMAGE_REFERENCE')
        sql('INSERT INTO images VALUES(?,?,?) ON CONFLICT(digest) DO NOTHING')
          .run(digest,image.type,image.bytes)
        sql('INSERT INTO transcript_images VALUES(?,?)').run(t.sourceId,digest)
      }
      if(recordedAt)sql('UPDATE transcripts SET created_at=? WHERE source_id=?').run(recordedAt,t.sourceId)
      publishTurn(catalog,t,recordedAt)
      for (const id of approvedUpdates) {
        if (!/^update:[a-f0-9]{64}$/.test(id)) continue
        sql(`INSERT INTO learning_receipts(revision,source_id)
          SELECT seq,? FROM revisions WHERE request_id=? AND source_id=?
          ON CONFLICT(revision) DO NOTHING`).run(t.sourceId,id,id)
      }
      return {status:'saved'}
    })
  }
  function canDerive(sourceId) {
    const row=sql('SELECT t.conversation_id FROM transcripts t JOIN available o ON o.kind=\'turn\' AND o.origin=t.source_id WHERE t.source_id=?').get(sourceId)
    return !!row && !excluded(row.conversation_id)
  }
  // A digest is not an authorization token. Always bind attachment reads to a turn.
  function read(uid) {
    const row=sql(`SELECT t.user_text,t.assistant_text,t.messages,t.message_digest,t.created_at AS recordedAt
      FROM available o JOIN transcripts t ON t.source_id=o.origin WHERE o.kind='turn' AND o.uid=?`)
      .get(z.string().uuid().parse(uid))
    if(row) return {user:row.user_text,assistant:row.assistant_text,recordedAt:row.recordedAt,messages:decodeMessages(row)}
  }
  function image(uid,digest) {
    const row=sql(`SELECT i.mime,i.bytes FROM available o
      JOIN transcript_images t ON t.source_id=o.origin JOIN images i ON i.digest=t.digest
      WHERE o.kind='turn' AND o.uid=? AND t.digest=?`).get(z.string().uuid().parse(uid),
        z.string().regex(/^[a-f0-9]{64}$/).parse(digest))
    if(!row) return
    if(fingerprint(row.bytes)!==digest) throw Error('INVALID_IMAGE_DIGEST')
    return {mime:row.mime,bytes:Buffer.from(row.bytes)}
  }
  // Native Codex can supply a short excerpt only. No assistant turn is invented.
  function excerpt(sourceId,user) {
    sql("INSERT INTO transcripts(source_id,conversation_id,user_text,assistant_text) VALUES(?,?,?,'')")
      .run(sourceId,sourceId,user)
    publishTurn(catalog,{sourceId,user,assistant:''})
  }
  return {canDerive,excerpt,public:{archive,excluded,exclude,transcripts:{read,image}}}
}
