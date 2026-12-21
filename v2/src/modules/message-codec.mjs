import { createHash } from 'node:crypto'

const checksum=raw=>createHash('sha256').update(raw).digest('hex')
const invalid=()=>{throw Error('INVALID_MESSAGE_LAYOUT')}

// An exact, lossless optimization. If role text or parts disagree, retain the
// complete list. Do not guess offsets by searching for repeated phrases.
export function encodeMessages(user,assistant,messages) {
  const raw=messages==null?null:JSON.stringify(messages)
  const plain={json:raw,digest:null}
  if(!raw || Buffer.byteLength(raw)<512) return plain
  if(!user.isWellFormed() || !assistant.isWellFormed()) return plain
  for(const [role,text] of [['user',user],['assistant',assistant]]) {
    if(messages.filter(m=>m.role===role).map(m=>m.text).join('\n')!==text) return plain
  }
  const list=[]
  for(const message of messages) {
    const m={...message,text:message.text.length}
    if(message.parts) {
      if(message.parts.filter(p=>p.type==='text').map(p=>p.text).join('')!==message.text) return plain
      m.parts=message.parts.map(p=>p.type==='text'?{...p,text:p.text.length}:p)
    }
    list.push(m)
  }
  const json=JSON.stringify(list)
  if(Buffer.byteLength(raw)-Buffer.byteLength(json)<128) return plain
  return {json,digest:checksum(raw)}
}

function take(source,pos,length) {
  if(!Number.isSafeInteger(length) || length<0 || pos+length>source.length) invalid()
  return source.slice(pos,pos+length)
}

export function decodeMessages({messages,message_digest,user_text,assistant_text}) {
  const list=messages===null?null:JSON.parse(messages)
  if(message_digest===null) {
    if(list!==null && (!Array.isArray(list) || list.some(m=>typeof m?.text!=='string'))) invalid()
    return list
  }
  if(!Array.isArray(list)) invalid()
  const roles=new Map([['user',user_text],['assistant',assistant_text]])
  const offsets=new Map()
  for(const message of list) {
    const {role}=message
    if(!roles.has(role)) invalid()
    const source=roles.get(role)
    let pos=offsets.get(role)
    if(pos!==undefined && source[pos++]!=='\n') invalid()
    pos??=0
    message.text=take(source,pos,message.text)
    offsets.set(role,pos+message.text.length)
    if(message.parts) {
      let offset=0
      for(const part of message.parts) if(part.type==='text') {
        part.text=take(message.text,offset,part.text)
        offset+=part.text.length
      }
      if(offset!==message.text.length) invalid()
    }
  }
  for(const [role,source] of roles) if((offsets.get(role)??0)!==source.length) invalid()
  if(checksum(JSON.stringify(list))!==message_digest) invalid()
  return list
}
