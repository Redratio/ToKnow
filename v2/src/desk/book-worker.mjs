import {parentPort,workerData} from 'node:worker_threads'
import {desktopBook} from '../book-file.mjs'

const {name,bytes,topic,share}=workerData
try{
  const book=await desktopBook(name,Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength),{topics:[topic],share})
  parentPort.postMessage({book})
}catch(e){
  const known=['PDF_READER_MISSING','PDF_EXTRACTION_FAILED','NO_TEXT_LAYER']
  parentPort.postMessage({status:known.includes(e.message)?e.message:'invalid_file'})
}
