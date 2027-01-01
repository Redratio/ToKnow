import {mkdtempSync,rmSync,existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import {join,isAbsolute} from 'node:path'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {root,workspace} from '../paths.mjs'
import {openStore} from '../store.mjs'
import {operation} from '../modules/approval.mjs'
import {desk} from './service.mjs'
import {backupNotice} from '../maintenance/automatic.mjs'
import {serve} from './http.mjs'
import {fingerprint} from '../images.mjs'

const demo=process.argv.includes('--demo')
const studio=process.argv.includes('--studio')
const review=process.argv.includes('--review')
const folder=process.argv[process.argv.indexOf('--review')+1]
if(review&&(demo||!folder||!isAbsolute(folder)))throw Error('请提供恢复工作区的绝对目录，不能与演示模式同时使用。')
const dataDir=review?folder:demo?mkdtempSync(join(tmpdir(),'toknow-desk-')):root
if(demo){
  const store=openStore(dataDir,workspace)
  const example='我平时喜欢详细回答'
  store.archive({policy:'record',sourceId:'profile-sample',conversationId:'sample',user:example,assistant:'好。'})
  store.profile.fromTurn('profile-sample',example)
  const date=new Date()
  const yesterday=new Date(date)
  yesterday.setDate(yesterday.getDate()-1)
  store.daily.create({category:'task',title:'归还借来的参考书',due:new Date(yesterday-yesterday.getTimezoneOffset()*60000).toISOString().slice(0,10)})
  store.daily.create({category:'task',title:'整理讲座录音'})
  const day=[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')
  for(const [title,t] of [['去图书馆取书','10:30'],['打印报名回执','15:00'],['整理电路笔记','']])
    store.daily.create({category:'task',title,due:day+(t?'T'+t+':00+08:00':'')})
  const topic='国家电网二批电工类考试',name='节点电压法'
  const exam=studio&&store.projects.create({kind:'project',name:topic}).uid
  if(studio)for(const name of ['样机交付','摄影练习'])store.projects.create({kind:'project',name})
  const {default:sharp}=await import('sharp')
  const bytes=await sharp(Buffer.from('<svg width="480" height="300"><rect width="480" height="300" fill="white"/><path stroke="#175acb" stroke-width="5" fill="none" d="M40 40H440V260H40Z M40 145H440 M160 40V260 M320 40V260"/></svg>')).png().toBuffer()
  const digest=fingerprint(bytes)
  store.archive({policy:'record',sourceId:'grid',conversationId:'sample',user:'看看',assistant:'演示样本',messages:[
    {id:'user',role:'user',text:'看看',phase:null,parts:[{type:'text',text:'看看'},{type:'image',digest}]},
    {id:'reply',role:'assistant',text:'演示样本',phase:'final_answer'}
  ]},new Map([[digest,{type:'image/png',bytes}]]))
  const nextExercise='节点 B 的电压保持在 12 V。节点 A 经 3 Ω 电阻接 B，经 6 Ω 电阻接地。两条支路都以从 A 流出为正。请列出节点 A 的电流方程，并说明理由。'
  const {uid}=store.library.put({key:'sample',topics:[topic],title:'电路基础 · 演示节选',source:'模拟题稿',format:'markdown',share:true,
    body:'# 节点电压法\n'+nextExercise+'\n\n# 练习记录\n下次练习先让我自己判断电流方向。'})
  if(exam){
    const ref={project:exam,topic,uid,version:1}
    store.projects.attach({...ref,expectedRevision:0,excerpts:false})
    store.projects.checkpoint({...ref,section:1,expectedRevision:0,linkRevision:1})
      const prompt='独立试题 Q-73。节点 A 经 3 Ω 接 18 V，经 6 Ω 接地。2 A 电流源流入 A。反向后会发生什么？'
      const ticket=store.projectMemory.snapshot({project:exam,text:prompt,head:0,since:0})
      store.projectMemory.commit(ticket,prompt,'原条件下，流出节点的两路电阻电流之和等于注入电流。\n\\[\\frac{U_A-18}{3}+\\frac{U_A}{6}=2\\Rightarrow U_A=16\\,\\mathrm{V}\\]\n点击下方「调整电流方向」，试试反向或拖动滑块。')
  }
  store.save(operation({topic,expectedVersion:0,basis:'self_report',assistance:'unknown',attempt:'想先学节点电压法',
    citations:[{uid,version:1,section:1,role:'nextExercise',kind:'reference',quote:nextExercise}],
    course:{scope:'模拟练习',nodes:[{name}],sources:[]},nextExercise}))
  store.save(operation({topic,expectedVersion:1,basis:'observed',assistance:'none',attempt:'先规定从 A 流出为正，再分别写出两条支路的电流。',inProgress:true,nextExercise}))
  store.archive({policy:'record',sourceId:'demo',conversationId:'sample',user:'下次练习先让我自己判断电流方向。',assistant:'好，先看题面，需要时再给提示。'})
  store.deskState.save({revision:0,text:'',images:[],topic,version:2,learningUid:store.objects.locate('learning',topic).uid,
    anchor:store.objects.locate('turn','demo').uid})
  store.close()
}
const managed=process.argv.includes('--managed')
const headless=process.argv.includes('--no-open')
const service=desk(dataDir,{demo,review,backupNotice})
const app=await serve(service,{studio:studio&&!review,onIdle:managed?stop:undefined})
let backup,interval,last=0
const maintenance=()=>existsSync(join(dataDir,'automatic.json'))||existsSync(join(dataDir,'learning','.tier.json'))
function backupIfDue(){
  if(demo||review||backup||service.active()||Date.now()-last<60000||!maintenance())return
  last=Date.now()
  backup=spawn(process.execPath,[fileURLToPath(new URL('../maintenance/release.mjs',import.meta.url)),'idle'],
    {windowsHide:true,stdio:'ignore'})
  backup.once('error',()=>{backup=null})
  backup.once('exit',()=>{backup=null})
}
if(!demo&&!review&&maintenance()){
  interval=setInterval(backupIfDue,15*60000)
  interval.unref()
}
if(!managed||headless)console.log('ToKnow '+(review?'恢复核对 · 只读':demo?'本机演示':'本机工作区')+' · Ctrl+C 退出\n'+app.url)
function show(){
  app.reopening()
  if(!headless&&process.platform==='win32')
    spawn(join(process.env.SystemRoot,'System32','rundll32.exe'),['url.dll,FileProtocolHandler',app.url],{windowsHide:true,stdio:'ignore'})
      .on('error',()=>{if(managed){process.exitCode=1;stop()}else console.log('请用上面的地址打开。')})
}
let control
if(managed&&!review){
  control=createInterface({input:process.stdin})
  control.on('line',line=>{if(line==='open')show()})
}
show()
async function stop(){
  clearInterval(interval)
  control?.close()
  if(control)process.stdin.destroy()
  await app.close()
  backupIfDue()
  if(demo) rmSync(dataDir,{recursive:true,force:true,maxRetries:4})
}
process.once('SIGINT',stop)
process.once('SIGTERM',stop)
