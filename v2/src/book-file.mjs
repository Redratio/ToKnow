import {lstatSync,readFileSync} from 'node:fs'
import {basename,extname,resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {hash} from './modules/chapters.mjs'
import {probeEnv} from './rpc.mjs'
import {renderPages} from './pdf-pages.mjs'
import {fileURLToPath} from 'node:url'

// Desktop text-only imports can use the installed viewer's parser when
// Poppler is absent. Keep physical page breaks and the original file hash.
export async function desktopBook(file,bytes,options){
  try{return bookBytes(file,bytes,options)}
  catch(e){if(e.message!=='PDF_READER_MISSING'||options.sharePages)throw e}
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs')
  // PDF.js validates the URL suffix even though its Node factory reads a path.
  const assets=name=>fileURLToPath(new URL('../node_modules/pdfjs-dist/'+name+'/',import.meta.url)).replaceAll('\\','/')
  const task=getDocument({data:Uint8Array.from(bytes),isEvalSupported:false,useWasm:false,
    cMapUrl:assets('cmaps'),cMapPacked:true,standardFontDataUrl:assets('standard_fonts'),verbosity:0})
  try{
    const doc=await task.promise
    if(doc.numPages>50000)throw Error('PDF_EXTRACTION_FAILED')
    let body=''
    for(let i=1;i<=doc.numPages;i++){
      const page=await doc.getPage(i)
      const {items}=await page.getTextContent()
      for(const item of items){
        if(typeof item.str==='string')body+=item.str.replaceAll('\f',' ')+(item.hasEOL?'\n':'')
        if(body.length>8000000)throw Error('PDF_EXTRACTION_FAILED')
      }
      body+='\f'
      page.cleanup()
    }
    if(!body.trim())throw Error('NO_TEXT_LAYER')
    return describe(file,bytes,options,'pdf',body)
  }finally{await task.destroy()}
}

// Owner-selected local file only. Never expose a path-reading tool to the model.
export function bookFile(path,options,onOriginal) {
  const file=resolve(path)
  const stat=lstatSync(file)
  if(!stat.isFile() || stat.size>128*1024*1024) throw Error('INVALID_BOOK_FILE')
  const bytes=readFileSync(file)
  const book=bookBytes(basename(file),bytes,options)
  onOriginal?.(bytes)
  return book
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
  return describe(file,bytes,options,format,body,pages)
}
function describe(file,bytes,options,format,body,pages){
  const title=options.title??basename(file,extname(file))
  return {...options,key:options.key??hash(JSON.stringify([title,options.author,options.source])),
    source:options.source??basename(file),fileHash:hash(bytes),title,body,format,...(pages?{pages}:{})}
}
