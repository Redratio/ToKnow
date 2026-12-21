import {z} from 'zod'
import {containsSecret} from '../core/privacy.mjs'
const draft=z.object({
  key:z.string().trim().min(1).max(256), expectedVersion:z.number().int().nonnegative(),
  source:z.string().min(1).max(256), title:z.string().trim().min(1).max(256),
  body:z.string().max(100000)
}).strict()

export const resourceText=r=>r.title+'\n'+r.body
export function resources({sql,transaction},catalog,policy) {
  function put(input) {
    const r=draft.parse(input)
    if([r.title,r.body,r.source,r.key].some(containsSecret)) return {status:'skipped'}
    return transaction(()=>{
      if (!policy.canStore('resource',r.key)) return {status:'skipped'}
      const old=catalog.find('resource',r.key)
      if(old && sql('SELECT 1 FROM books WHERE object_id=? AND version=?').get(old.id,old.version)) return {status:'skipped'}
      const version=old?.version??0
      if (version!==r.expectedVersion) return {status:'conflict',version}
      const obj=catalog.publish({kind:'resource',origin:r.key,version:version+1,
        action:'resource.saved',source:r.source,alias:r.title,text:resourceText(r)})
      sql('INSERT INTO resources(object_id,version,title,body) VALUES(?,?,?,?)')
        .run(obj.id,obj.version,r.title,r.body)
      return {status:'saved',uid:obj.uid,version:obj.version}
    })
  }
  function read(uid,version) {
    return sql(`SELECT r.title,r.body,r.version FROM available o JOIN resources r ON r.object_id=o.id
      WHERE o.uid=? AND r.version=coalesce(?,o.version)`).get(z.string().uuid().parse(uid),
        version===undefined?null:z.number().int().positive().parse(version))
  }
  return {put,read}
}
