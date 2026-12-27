// Disposable child only. Do not close SQLite before the parent kills this process.
import {desk} from '../src/desk/service.mjs'
if(!process.send)throw Error('Test child requires IPC')
const app=desk(process.argv[2],{transport:async()=>{
  process.send('waiting')
  await new Promise(()=>{})
}})
process.on('message',async request=>{
  // Leave the latest committed checkpoint in this process's WAL.
  const {revision,draft}=await app.handle('restore',{})
  const saved=await app.handle('checkpoint',{revision,reader:draft.reader,text:request.text,
    images:draft.images.map(({digest})=>({digest}))})
  if(saved.status!=='saved')throw Error('Checkpoint failed')
  await app.handle('ask',{...request,submitted:{revision:saved.revision}})
})
