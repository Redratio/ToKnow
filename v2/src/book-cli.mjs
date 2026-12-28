import {parseArgs} from 'node:util'
import {bookFile} from './book-file.mjs'
import {openStore} from './store.mjs'
import {root,workspace} from './paths.mjs'

async function run() {
  const {positionals:[action,...extra],values}=parseArgs({allowPositionals:true,options:{
    file:{type:'string'},topic:{type:'string',multiple:true},title:{type:'string'},key:{type:'string'},updates:{type:'string'},
    edition:{type:'string'},author:{type:'string'},category:{type:'string'},rights:{type:'string'},
    source:{type:'string'},version:{type:'string'},'share-excerpts':{type:'boolean'},text:{type:'string'},
    uid:{type:'string'},section:{type:'string'},page:{type:'string'},offset:{type:'string'},
    before:{type:'string'},after:{type:'string'},'share-pages':{type:'boolean'}
  }})
  const {file,topic,version,'share-excerpts':share,'share-pages':sharePages,...fields}=values
  if(extra.length || !topic?.length || !['import','find','read'].includes(action)) throw Error('INVALID_REQUEST')
  for(const k of ['section','page','offset','before','after']) if(fields[k]) fields[k]=Number(fields[k])
  let original
  const input=action==='import'?bookFile(file,{...fields,topics:topic,expectedVersion:Number(version??0),share,sharePages},bytes=>{original=bytes}):
    {...fields,topic:topic[0],...(version?{version:Number(version)}:{})}
  const store=openStore(root,workspace)
  try {return store.library[action==='import'?'put':action](input,original)}
  finally {store.close()}
}
try {console.log(JSON.stringify(await run()))}
catch(error) {
  const known=['INVALID_BOOK_FILE','UNSUPPORTED_FORMAT','PDF_READER_MISSING','PDF_EXTRACTION_FAILED','PDF_RENDER_FAILED','PAGE_STORAGE_LIMIT','NO_TEXT_LAYER','ENOENT']
  console.error(known.includes(error.code)?error.code:known.includes(error.message)?error.message:'INVALID_REQUEST_OR_STORAGE_ERROR')
  process.exitCode=1
}
