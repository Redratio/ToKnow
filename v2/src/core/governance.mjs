import {z} from 'zod'
const uid=z.string().uuid()
const name=z.string().trim().min(1).max(128)
const purpose=z.enum(['learning','personalization','reference'])
const grant=z.object({uid,provider:name,model:name,purpose}).strict()
const label=z.object({uid,level:z.enum(['ordinary','private','sensitive'])}).strict()
const identity=z.object({provider:name,model:name}).strict()
const epochInput=z.number().int().nonnegative().safe()

export function governance({sql,transaction},catalog) {
  const bump=()=>sql('UPDATE policy_clock SET generation=generation+1 WHERE id=1').run()
  const epoch=()=>sql(`SELECT generation+(SELECT coalesce(max(revision),0) FROM access_rules) AS n
    FROM policy_clock WHERE id=1`).get().n
  function edit(input,schema,action) {
    const {expectedEpoch,...data}=input
    const q=schema.parse(data)
    return transaction(()=>{
      if(epochInput.parse(expectedEpoch)!==epoch()) return {status:'conflict'}
      const obj=catalog.byId(q.uid)
      if(!obj || obj.kind==='forgotten') throw Error('UNKNOWN_OBJECT')
      action(obj.id,q)
      bump()
      return {status:'saved',epoch:epoch()}
    })
  }
  const classify=input=>edit(input,label,(id,q)=>{
    sql('INSERT OR REPLACE INTO privacy_labels VALUES(?,?)').run(id,q.level)
    sql('DELETE FROM consents WHERE object_id=?').run(id)
  })
  const authorize=input=>edit(input,grant,(id,q)=>{
    if(level(id)!=='sensitive') throw Error('SENSITIVE_SCOPE_REQUIRED')
    sql('INSERT OR IGNORE INTO consents VALUES(?,?,?,?)').run(id,q.provider,q.model,q.purpose)
  })
  const revoke=input=>edit(input,grant,(id,q)=>{
    sql('DELETE FROM consents WHERE object_id=? AND provider=? AND model=? AND purpose=?')
      .run(id,q.provider,q.model,q.purpose)
  })
  const level=id=>sql('SELECT level FROM privacy_labels WHERE object_id=?').get(id)?.level
  const visible=id=>!!sql('SELECT 1 FROM available WHERE id=?').get(id)
  function permitted(id,agent,use) {
    if(!visible(id)) return false
    if(level(id)!=='sensitive') return true
    if(!agent) return false
    const {provider,model}=identity.parse(agent)
    return !!sql('SELECT 1 FROM consents WHERE object_id=? AND provider=? AND model=? AND purpose=?')
      .get(id,provider,model,purpose.parse(use))
  }
  const paused=()=>!!sql('SELECT 1 FROM recording_pause WHERE id=1').get()
  const pause=value=>transaction(()=>{
    if(z.boolean().parse(value)===paused()) return
    if(value) sql('INSERT INTO recording_pause VALUES(1)').run()
    else sql('DELETE FROM recording_pause').run()
    bump()
  })
  return {epoch,bump,level,visible,permitted,paused,public:{classify,authorize,revoke,epoch,paused,pause}}
}
