import {z} from 'zod'
import {governance} from './governance.mjs'

const kinds=z.enum(['learning','turn','resource','daily','link','claim'])
const kindScope=z.object({kind:kinds}).strict()
const target=z.union([kindScope,z.object({uid:z.string().uuid()}).strict()])
const grants=z.object({store:z.boolean(),assist:z.boolean(),send:z.boolean()}).strict()
const change=z.object({
  target,expectedVersion:z.number().int().nonnegative().safe(),allow:grants
}).strict()
const channels=z.enum(['local','external'])
const all={store:true,assist:true,send:true}
const none={store:false,assist:false,send:false}
const localOnly={store:true,assist:false,send:false}
const intersect=(a,b)=>({store:a.store&&b.store,assist:a.assist&&b.assist,send:a.send&&b.send})

// Only local application code can administer grants. Consumers receive a scoped facade.
export function access({sql,transaction,view},catalog) {
  const guard=governance({sql,transaction},catalog)
  function last(scope,fallback) {
    const row=sql('SELECT * FROM access_rules WHERE scope=? ORDER BY revision DESC LIMIT 1').get(scope)
    return row?{version:row.revision,allow:{store:!!row.can_store,assist:!!row.can_assist,send:!!row.can_send}}
      :{version:0,allow:{...fallback}}
  }
  function defaults(kind) {
    return last(kind,['learning','daily'].includes(kind)?all:localOnly)
  }
  function inspect(t) {
    const q=target.parse(t)
    if (q.kind) {
      const rule=defaults(q.kind)
      return {...rule,effective:{...rule.allow}}
    }
    const obj=catalog.byId(q.uid)
    if (!obj) throw Error('UNKNOWN_OBJECT')
    const rule=last(q.uid,all)
    return {...rule,level:guard.level(obj.id)??'ordinary',visible:guard.visible(obj.id),
      effective:intersect(defaults(obj.kind).allow,rule.allow)}
  }
  function configure(input) {
    const q=change.parse(input)
    return transaction(()=>{
      const current=inspect(q.target)
      if(current.version!==q.expectedVersion) return {status:'conflict',version:current.version}
      const {store,assist,send}=q.allow
      const explicitProjectionRule=!current.version && ['turn','claim','resource'].includes(q.target.kind)
      if(!explicitProjectionRule && store===current.allow.store && assist===current.allow.assist && send===current.allow.send)
        return {status:'unchanged',version:current.version}
      const version=sql('INSERT INTO access_rules(scope,can_store,can_assist,can_send) VALUES(?,?,?,?)')
        .run(q.target.uid??q.target.kind,Number(store),Number(assist),Number(send)).lastInsertRowid
      return {status:'saved',version}
    })
  }
  function effective(kind,obj) {
    if(!kinds.options.includes(kind) || (obj && obj.kind!==kind)) return none
    const rule=defaults(kind).allow
    return obj?intersect(rule,last(obj.uid,all).allow):rule
  }
  function canStore(kind,origin) {
    const obj=catalog.find(kind,origin)
    return (!obj || guard.visible(obj.id)) && effective(kind,obj).store
  }
  function canUse(kind,origin,channel,agent,use='learning') {
    if(guard.paused()) return false
    const obj=catalog.find(kind,origin)
    if(obj && !guard.permitted(obj.id,agent,use)) return false
    if(obj && use!=='learning' && ['private','sensitive'].includes(guard.level(obj.id))) {
      // Explicit restrictions still win over the narrow, task-specific projection.
      const scoped=intersect(last(kind,all).allow,last(obj.uid,all).allow)
      return scoped.assist && (channels.parse(channel)==='local' || scoped.send)
    }
    const rule=effective(kind,obj)
    return rule.assist && (channels.parse(channel)==='local' || rule.send)
  }
  function receiptAllowed(uid,channel) {
    const rule=intersect(last('turn',all).allow,last(uid,all).allow)
    return rule.assist && (channel==='local' || rule.send)
  }
  // Only for narrow self-reports derived by the profile adapter. Never grant transcript access.
  function projectProfile(kind,obj) {
    if(guard.paused() || !['turn','claim'].includes(kind)) return false
    if(obj && (obj.kind!==kind || !guard.permitted(obj.id,undefined,'personalization'))) return false
    const rule=intersect(last(kind,all).allow,obj?last(obj.uid,all).allow:all)
    return rule.assist && rule.send
  }
  // Explicit per-edition excerpt sharing never grants general resource reads.
  function projectBook(uid) {
    const rule=intersect(last('resource',all).allow,last(uid,all).allow)
    return !guard.paused() && rule.assist && rule.send
  }
  return {guard,canStore,canUse,receiptAllowed,projectProfile,projectBook,kindRules:()=>kinds.options.map(kind=>({kind,allow:defaults(kind).allow})),
    public:{inspect:t=>view(()=>inspect(t)),configure,...guard.public}}
}
