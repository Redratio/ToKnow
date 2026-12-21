import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'

const maxImage = 16*1024*1024
const maxTurn = 32*1024*1024

// Identify the container without decoding pixels or changing the original bytes.
function mime(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length>maxImage) return null
  if (bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))) return 'image/png'
  if (bytes.subarray(0,3).equals(Buffer.from([255,216,255]))) return 'image/jpeg'
  if (bytes.toString('latin1',0,4)==='RIFF' && bytes.toString('latin1',8,12)==='WEBP') return 'image/webp'
  if (/^GIF8[79]a/.test(bytes.toString('latin1',0,6))) return 'image/gif'
  return null
}

// Only the host supplies bytes chosen for sending. Never open a path from a model event.
export function imageInput(bytes) {
  const type=mime(bytes)
  if (!type) throw Error('UNSUPPORTED_IMAGE')
  return {type:'image',url:'data:'+type+';base64,'+bytes.toString('base64')}
}

// Call only for host-selected files, before turn/start. Events cannot request file reads.
export async function selectedImage(path) {
  const file=await open(path,'r')
  try {
    const info=await file.stat()
    if (!info.isFile() || info.size>maxImage) throw Error('UNSUPPORTED_IMAGE')
    return imageInput(await file.readFile())
  } finally {await file.close()}
}

export function fingerprint(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

export function captureImage(part,buffer) {
  if (typeof part.url!=='string' || part.url.length>4*Math.ceil(maxImage/3)+64) return null
  const prefix=/^data:image\/(?:png|jpeg|webp|gif);base64,/.exec(part.url)
  if (!prefix) return null
  const bytes=Buffer.from(part.url.slice(prefix[0].length),'base64')
  const type=mime(bytes)
  if (!type || imageInput(bytes).url!==part.url || buffer.size+bytes.length>maxTurn) return null
  const digest=fingerprint(bytes)
  buffer.size+=bytes.length
  buffer.images.set(digest,{type,bytes})
  return {type:'image',digest}
}
