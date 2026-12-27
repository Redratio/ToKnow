import {createServer} from 'node:net'
import {pipeName} from './background.mjs'
import {dispatch,windowsToast} from './notifications.mjs'
import {openStore} from './store.mjs'
import {root,workspace} from './paths.mjs'

const [dir=root,name=workspace]=process.argv.slice(2)
if(process.platform!=='win32') throw Error('WINDOWS_REQUIRED')
let db,timer,busy=false,closing=false
const server=createServer(socket=>{
  socket.on('error',()=>{})
  socket.end('awake')
  tick()
})
function stop() {
  closing=true
  clearTimeout(timer)
  server.close()
  db?.close()
}
async function tick() {
  if(busy || closing) return
  busy=true
  clearTimeout(timer)
  try {
    const queue=db.attention
    await dispatch(queue,options=>windowsToast({...options,probe:process.argv[4]==='--probe'}))
    const next=queue.next()
    if(next===undefined) return stop()
    // Recheck wall time after sleep or a clock change. No idle loop without pending alerts.
    timer=setTimeout(tick,Math.max(250,Math.min(60000,next-Date.now())))
  } catch {
    timer=setTimeout(tick,30000)
  } finally {busy=false}
}
server.once('error',err=>{
  if(err.code!=='EADDRINUSE') process.exitCode=1
  process.disconnect?.()
})
server.listen(pipeName(dir,name),()=>{
  db=openStore(dir,name)
  process.send?.('ready')
  tick()
})
