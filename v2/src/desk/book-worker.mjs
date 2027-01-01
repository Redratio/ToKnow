import {parentPort,workerData} from 'node:worker_threads'
import {createHash} from 'node:crypto'
import {desktopBook} from '../book-file.mjs'
import {prepareIndex} from '../modules/chapters.mjs'
import {openStore} from '../store.mjs'
import {workspace} from '../paths.mjs'
import {bookTarget} from './book-target.mjs'

const {request,root,epoch}=workerData
const {name,bytes,topic,share}=request
try{
  const original=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const figures=request.projectConsent==='pages'
  const book=await desktopBook(name,original,{topics:[topic],share,...(figures?{sharePages:true}:{})})
  if(request.project)book.key=createHash('sha256').update(JSON.stringify([request.project,topic,name,book.fileHash])).digest('hex')
  const index=prepareIndex(book.body,book.format==='pdf')
  // The desk may cancel parsing. Once authorized, finish or roll back the
  // entire write before shutdown. Only a small receipt crosses threads.
  const allowed=new Promise(resolve=>parentPort.once('message',resolve))
  parentPort.postMessage({ready:true})
  if(await allowed){
    const store=openStore(root,workspace)
    try{
      const valid=()=>bookTarget(store,request,epoch)
      const result=store.library.put(book,original,index,valid)
      if(request.project&&result.uid){
        const project=request.project
        const existing=result.status==='duplicate'&&store.projects.materials({project,topic,book:result.uid,limit:1}).items?.length
        if(!existing){
          const link=store.projects.attach({project,topic,uid:result.uid,version:result.version,expectedRevision:0,excerpts:!!request.projectConsent,figures})
          if(link.status!=='saved')result.status='unlinked'
        }
        result.epoch=store.access.epoch()
        result.previous=epoch
      }
      parentPort.postMessage(result)
    }finally{store.close()}
  }else parentPort.postMessage({status:'stale'})
}catch(e){
  const known=['PDF_READER_MISSING','PDF_EXTRACTION_FAILED','NO_TEXT_LAYER']
  parentPort.postMessage({status:known.includes(e.message)?e.message:'invalid_file'})
}
