import {lstatSync,readFileSync} from 'node:fs'
import {basename,extname,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {hash} from './modules/chapters.mjs'
import {probeEnv} from './rpc.mjs'
import {renderPages} from './pdf-pages.mjs'

// Owner-selected local file only. Never expose a path-reading tool to the model.
export function bookFile(path,options) {
  const file=resolve(path)
  const stat=lstatSync(file)
  if(!stat.isFile() || stat.size>128*1024*1024) throw Error('INVALID_BOOK_FILE')
  return bookBytes(basename(file),readFileSync(file),options)
}
export function bookBytes(file,bytes,options){
  if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>128*1024*1024)throw Error('INVALID_BOOK_FILE')
  const ext=extname(file).toLowerCase()
  const format=new Map([['.pdf','pdf'],['.md','markdown'],['.txt','text']]).get(ext)
  if(!format) throw Error('UNSUPPORTED_FORMAT')
  let text=bytes
  if(format==='pdf') {
    const result=spawnSync('pdftotext',['-enc','UTF-8','-','-'],{
      env:probeEnv(),input:bytes,windowsHide:true,timeout:60000,maxBuffer:32*1024*1024})
    if(result.error?.code==='ENOENT') throw Error('PDF_READER_MISSING')
    if(result.status!==0) throw Error('PDF_EXTRACTION_FAILED')
    text=result.stdout
  }
  let body=new TextDecoder('utf-8',{fatal:true}).decode(text)
  let pages
  if(format==='pdf') {
    const parts=body.split('\f')
    if(!parts.at(-1).trim() && parts.length>1) parts.pop()
    try {pages=renderPages(bytes,parts.length,!!options.sharePages)}
    catch(error) {
      if(options.sharePages) throw error
      pages=undefined
    }
    if(options.sharePages)
      body=parts.map((part,i)=>part.trim()?part:'〔图页 '+(i+1)+'，无文字层〕\n').join('\f')+'\f'
  }
  if(!body.trim()) throw Error('NO_TEXT_LAYER')
  const title=options.title??basename(file,extname(file))
  return {...options,key:options.key??hash(JSON.stringify([title,options.author,options.source])),
    source:options.source??basename(file),fileHash:hash(bytes),title,body,format,...(pages?{pages}:{})}
}
