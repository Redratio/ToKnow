import {parentPort,workerData} from 'node:worker_threads'
import {wrapDatabase} from '../db/database.mjs'
import {readDatabase} from '../maintenance/check.mjs'
import {services} from '../store.mjs'
import {reviewRequest} from '../modules/project-practice.mjs'
import {imageInput} from '../images.mjs'

// One read-only connection, one consistent snapshot per request. No model,
// scheduler, migrations or write-capable store in this thread.
const db=wrapDatabase(readDatabase(workerData))
const store=services(db)
function read(action,q,now){
  if(store.access.paused())return {paused:true}
  if(action==='snapshot')return store.projectMemory.snapshot(q)
  if(action==='projectFigure'){
    const {project,...ref}=q
    const local=store.projects.local(project)
    const hit=local.read(ref)
    if(!hit.page)return {status:'skipped'}
    if(hit.sharePages){
      const image=local.figure(ref)
      return image.bytes?imageInput(Buffer.from(image.bytes)):{status:'skipped'}
    }
    const original=store.library.original(ref)
    return original.bytes?{pdf:original.bytes,page:hit.page}:{status:'skipped'}
  }
  if(action==='nextAction')return store.nextActions.choose(q,now)
  if(action==='startAction'){
    const result=store.nextActions.start(q,now)
    if(result.project&&result.task&&!q.constraints.fresh){
      const matches=store.projectMemory.reviews(result.project.uid).filter(r=>result.task.title.includes(r.title))
      if(matches.length===1)result.review=matches[0]
    }
    return result
  }
  if(action!=='projectShelf')throw Error('INVALID_READ')
  if(q.stepOnly){
    const lesson=store.projectStudy.forProject(q.project,now)
    if(!lesson?.node)return {}
    const {node,due,schedule,reviewAt,reviewNode}=lesson
    return {lesson:{node,due,schedule,reviewAt,reviewNode,reviewRequest:reviewRequest(lesson)}}
  }
  const shelf=store.projectStudy.shelf(q,now)
  if(shelf.books){
    shelf.outputs=store.projectMemory.results(q.project)
    shelf.reviews=store.projectMemory.reviews(q.project)
  }
  if(!shelf.selected)return shelf.books?{...shelf,kit:store.projectKit.summary(q.project)}:shelf
  const preparation=store.projectReady.summary(q.project)
  return {...shelf,preparation,audit:store.projectReady.audit(q.project,preparation.exam)}
}
parentPort.on('message',async({action,q,now})=>{
  try{
    let result=db.view(()=>read(action,q,now))
    if(action==='projectFigure'&&result.pdf){
      const {renderLocalPage}=await import('./reader-page.mjs')
      result=imageInput(await renderLocalPage(result.pdf,result.page))
    }
    parentPort.postMessage({result})
  }
  catch{parentPort.postMessage({failed:true})}
})
