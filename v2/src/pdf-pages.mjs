import {spawnSync} from 'node:child_process'
import {probeEnv} from './rpc.mjs'
import {hash} from './modules/chapters.mjs'

// Poppler emits one complete PNG per physical page to stdout. Walk chunk
// lengths (not a byte search) so compressed image data cannot split a page.
function* decode(data) {
  let i=0
  while(i<data.length) {
    const start=i
    if(data.toString('hex',i,i+8)!=='89504e470d0a1a0a') throw Error('PDF_RENDER_FAILED')
    i+=8
    for(;;) {
      if(i+12>data.length) throw Error('PDF_RENDER_FAILED')
      const end=data.toString('ascii',i+4,i+8)==='IEND'
      i+=data.readUInt32BE(i)+12
      if(i>data.length) throw Error('PDF_RENDER_FAILED')
      if(end) break
    }
    yield data.subarray(start,i)
  }
}

export function renderPages(bytes,count,share) {
  const pages=[]
  let saved=0
  const deadline=Date.now()+120000
  for(let start=1;start<=count;start+=32) {
    const stop=Math.min(count,start+31)
    if(Date.now()>=deadline) throw Error('PDF_RENDER_FAILED')
    const result=spawnSync('pdftoppm',['-f',String(start),'-l',String(stop),'-scale-to','1440','-png','-'],
      {env:probeEnv(),input:bytes,windowsHide:true,timeout:Math.max(1,deadline-Date.now()),maxBuffer:64*1024*1024})
    if(result.status!==0) throw Error('PDF_RENDER_FAILED')
    for(const png of decode(result.stdout)) {
      if(share && (saved+=png.length)>128*1024*1024) throw Error('PAGE_STORAGE_LIMIT')
      pages.push({digest:hash(png),...(share?{bytes:Buffer.from(png)}:{})})
    }
    if(pages.length!==stop) throw Error('PDF_RENDER_FAILED')
  }
  return pages
}
