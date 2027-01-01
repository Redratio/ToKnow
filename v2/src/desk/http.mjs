import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {readFileSync,readdirSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {projectRequest} from './project-protocol.mjs'
import {studioStreams} from './studio-stream.mjs'

export async function serve(service,{onIdle,graceMs=15000,initialMs=90000,studio=false}={}){
  const key=randomBytes(32).toString('base64url')
  const bundle=new Map()
  const streams=studio?studioStreams(service):null
  if(studio){
    const base=new URL('../../frontend/dist/',import.meta.url)
    bundle.set('/studio/',[new URL('index.html',base),'text/html'])
    const types={js:'text/javascript',css:'text/css',woff2:'font/woff2'}
    for(const file of readdirSync(new URL('assets/',base))){
      const match=/^[\w-]+\.(js|css|woff2)$/.exec(file)
      if(match)bundle.set('/studio/assets/'+file,[new URL('assets/'+file,base),types[match[1]]])
    }
  }
  const cmapDir=new URL('../../node_modules/pdfjs-dist/cmaps/',import.meta.url)
  const pdfAssets=new Map(readdirSync(cmapDir).filter(name=>name.endsWith('.bcmap'))
    .map(name=>['/cmaps/'+name,new URL(name,cmapDir)]))
  for(const file of ['pdf.mjs','pdf.worker.mjs'])
    pdfAssets.set('/'+file,new URL('../build/'+file,cmapDir))
  const assets=new Map(Object.entries({'/':'index.html','/app.js':'app.js','/style.css':'style.css',
    '/icons.js':'../../node_modules/lucide/dist/umd/lucide.min.js',
    '/media.js':'media.js',
    '/profile.js':'profile.js',
    '/project-intent.js':'project-intent.js',
    '/project.js':'project.js',
    '/sessions.js':'sessions.js',
    '/bridge.js':'bridge.js',
    '/resume.js':'resume.js',
    '/md.js':'../../node_modules/markdown-it/dist/browser/markdown-it.umd.min.js'
  }).map(([route,file])=>[route,readFileSync(new URL(file,import.meta.url))]))
  let host,timer,openViews=0,requests=0,closing=false
  const views=new Set()
  let stopWatching
  function changed(){
    for(const res of views)if(!res.destroyed&&!res.writableNeedDrain)res.write('event: agenda\ndata: changed\n\n')
  }
  // Only the installed launcher owns this lifecycle. One open response per
  // browser page avoids timers/writes on the client and tolerates a refresh.
  function arm(delay=graceMs){
    if(!onIdle||closing)return
    clearTimeout(timer)
    if(!openViews&&!requests)timer=setTimeout(()=>{
      if(service.active?.())arm()
      else onIdle()
    },delay)
  }
  const server=createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; script-src 'self'; worker-src 'self'; img-src data: blob:; connect-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'")
    const send=(status,content,type='application/json')=>{res.writeHead(status,{'Content-Type':type+'; charset=utf-8'});res.end(content)}
    if(req.headers.host!==host) return send(403,'{}')
    if(req.method==='GET'&&bundle.has(req.url)){
      const [file,type]=bundle.get(req.url)
      if(type==='text/html')res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'")
      else res.setHeader('Cache-Control','private, max-age=31536000, immutable')
      try{return send(200,await readFile(file),type)}catch{return send(404,'{}')}
    }
    if(req.method==='GET' && pdfAssets.has(req.url)){
      try{return send(200,await readFile(pdfAssets.get(req.url)),req.url.endsWith('.mjs')?'text/javascript':'application/octet-stream')}
      catch{return send(404,'{}')}
    }
    if(req.method==='GET' && assets.has(req.url))
      return send(200,assets.get(req.url),req.url==='/'?'text/html':req.url.endsWith('.css')?'text/css':'text/javascript')
    const book=req.url==='/importBook'
    if(req.method!=='POST' || req.headers.origin!=='http://'+host ||
       req.headers.authorization!=='Bearer '+key || req.headers['content-type']!==(book?'application/octet-stream':'application/json'))
      return send(403,'{}')
    if((onIdle||service.watchAgenda)&&req.url==='/presence'){
      req.resume()
      openViews++
      clearTimeout(timer)
      views.add(res)
      if(openViews===1)stopWatching=service.watchAgenda?.(changed)
      res.once('close',()=>{
        views.delete(res)
        if(!--openViews){stopWatching?.();stopWatching=undefined}
        arm()
      })
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'})
      res.write(': connected\n\n')
      return
    }
    requests++
    clearTimeout(timer)
    try {
      const chunks=[]
      let bytes=0
      for await(const chunk of req){
        bytes+=chunk.length
        if(bytes>(book?128*1024*1024:['/ask','/checkpoint','/similar','/studioTurn','/stageProjectImages'].includes(req.url)?45*1024*1024:100000)) return send(413,'{}')
        chunks.push(chunk)
      }
      const body=book?{...JSON.parse(decodeURIComponent(req.headers['x-book'])),bytes:Buffer.concat(chunks)}:
        JSON.parse(Buffer.concat(chunks).toString())
      if(streams&&req.url==='/studioTurn')return streams.handle(body,res)
      const result=req.url==='/projectRequest'?await projectRequest(service,body):await service.handle(req.url.slice(1),body)
      if(req.url==='/original'){
        if(result.status==='offline')return send(503,'{}')
        if(result.status==='damaged')return send(422,'{}')
        if(!Buffer.isBuffer(result.bytes))return send(404,'{}')
        res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':result.bytes.length})
        return res.end(result.bytes)
      }
      if((onIdle||service.watchAgenda)&&req.url==='/home')result.managed=true
      send(200,JSON.stringify(result))
    } catch {send(400,JSON.stringify({error:'操作未完成，请核对输入或刷新。'}))}
    finally{requests--;arm()}
  })
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
  host='127.0.0.1:'+server.address().port
  arm(initialMs)
  return {url:'http://'+host+(studio?'/studio/':'/')+'#'+key,reopening:()=>arm(initialMs),async close(){
    if(closing)return
    closing=true;clearTimeout(timer)
    stopWatching?.();stopWatching=undefined
    streams?.close();server.close();server.closeAllConnections();await service.close()
  }}
}
