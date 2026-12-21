import {PNG} from 'pngjs'
import {z} from 'zod'
import {materialRef} from './modules/library.mjs'

const n=z.number().int().positive().safe()
const coord=z.number().int().min(0).max(999)
export const figureInput=materialRef.extend({
  compare:z.object({version:n,section:n}).strict().optional(),
  region:z.object({x:coord,y:coord,width:n.max(1000),height:n.max(1000)}).strict().optional(),
  focusChanges:z.boolean().optional()
})

function pixels(row) {
  const bytes=Buffer.from(row.bytes)
  const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20)
  if(!w || !h || w>1440 || h>1440) throw Error('INVALID_PAGE_SIZE')
  return PNG.sync.read(bytes)
}

// Page-relative thousandths. Keep some context around a changed symbol.
function changes(a,b) {
  const {width:w,height:h}=a
  if(w!==b.width || h!==b.height) return {status:'layout'}
  let x0=w,y0=h,x1=-1,y1=-1,count=0
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    const k=4*(y*w+x)
    if(a.data.readUInt32LE(k)===b.data.readUInt32LE(k)) continue
    count++
    x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y)
  }
  if(!count) return {status:'same'}
  const x=Math.max(0,Math.floor(1000*x0/w)-55),y=Math.max(0,Math.floor(1000*y0/h)-55)
  const width=Math.min(1000,Math.ceil(1000*(x1+1)/w)+55)-x
  const height=Math.min(1000,Math.ceil(1000*(y1+1)/h)+55)-y
  return {status:'changed',region:{x,y,width,height},pixels:count}
}

function crop(p,region) {
  const {x,y,width,height}=region
  if(x+width>1000 || y+height>1000) throw Error('INVALID_REGION')
  const left=Math.floor(x*p.width/1000),top=Math.floor(y*p.height/1000)
  const w=Math.ceil((x+width)*p.width/1000)-left,h=Math.ceil((y+height)*p.height/1000)-top
  const dest=new PNG({width:w,height:h})
  PNG.bitblt(p,dest,left,top,w,h,0,0)
  return PNG.sync.write(dest)
}

export function figureView(reader,input) {
  const {compare,region,focusChanges,...base}=figureInput.parse(input)
  const rows=[reader.figure(base)]
  if(compare) rows.push(reader.figure({...base,...compare,offset:undefined}))
  if(rows.some(row=>!row.bytes)) throw Error('UNAVAILABLE')
  const decoded=region || compare?rows.map(pixels):[]
  const difference=compare?changes(...decoded):undefined
  const area=region??(focusChanges?difference?.region:undefined)
  const metadata={pages:rows.map(({bytes,...info})=>info),difference,region:area}
  return {content:[{type:'text',text:JSON.stringify(metadata)},...rows.map((row,i)=>({
    type:'image',mimeType:'image/png',data:(area?crop(decoded[i],area):Buffer.from(row.bytes)).toString('base64')
  }))]}
}
