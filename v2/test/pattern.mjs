import { crc32,deflateSync } from 'node:zlib'
// 180 x 90 RGB test pattern without filenames or metadata indicating colors.
export function pattern(){
  function u32(n){const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
  function chunk(name,data){
    const payload=Buffer.concat([Buffer.from(name),data])
    return Buffer.concat([u32(data.length),payload,u32(crc32(payload))])
  }
  const row=Buffer.concat([Buffer.from([0]),Buffer.alloc(270,Buffer.from([0,0,255])),
    Buffer.alloc(270,Buffer.from([255,255,0]))])
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([u32(180),u32(90),Buffer.from([8,2,0,0,0])])),
    chunk('IDAT',deflateSync(Buffer.concat(Array(90).fill(row)))),chunk('IEND',Buffer.alloc(0))])
}
