import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {root,workspace} from '../paths.mjs'
import {openStore} from '../store.mjs'
import {operation} from '../modules/approval.mjs'
import {desk} from './service.mjs'
import {serve} from './http.mjs'

const demo=process.argv.includes('--demo')
const dataDir=demo?mkdtempSync(join(tmpdir(),'toknow-desk-')):root
if(demo){
  const store=openStore(dataDir,workspace)
  const date=new Date()
  const day=[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-')
  for(const [title,t] of [['去图书馆取书','10:30'],['打印报名回执','15:00'],['整理电路笔记','']])
    store.daily.create({category:'task',title,due:day+(t?'T'+t+':00+08:00':'')})
  const topic='国家电网二批电工类考试',name='节点电压法'
  const nextExercise='节点 B 的电压保持在 12 V。节点 A 经 3 Ω 电阻接 B，经 6 Ω 电阻接地。两条支路都以从 A 流出为正。请列出节点 A 的电流方程，并说明理由。'
  const {uid}=store.library.put({key:'sample',topics:[topic],title:'电路基础 · 演示节选',source:'模拟题稿',format:'markdown',share:true,
    body:'# 节点电压法\n'+nextExercise+'\n\n# 练习记录\n下次练习先让我自己判断电流方向。'})
  store.save(operation({topic,expectedVersion:0,basis:'self_report',assistance:'unknown',attempt:'想先学节点电压法',
    citations:[{uid,version:1,section:1,role:'nextExercise',kind:'reference',quote:nextExercise}],
    course:{scope:'模拟练习',nodes:[{name}],sources:[]},nextExercise}))
  store.save(operation({topic,expectedVersion:1,basis:'observed',assistance:'none',attempt:'先规定从 A 流出为正，再分别写出两条支路的电流。',inProgress:true,nextExercise}))
  store.archive({policy:'record',sourceId:'demo',conversationId:'sample',user:'下次练习先让我自己判断电流方向。',assistant:'好，先看题面，需要时再给提示。'})
  store.deskState.save({revision:0,text:'',images:[],topic,version:2,learningUid:store.objects.locate('learning',topic).uid,
    anchor:store.objects.locate('turn','demo').uid})
  store.close()
}
const app=await serve(desk(dataDir,{demo}))
console.log('ToKnow '+(demo?'本机演示':'本机工作区')+' · Ctrl+C 退出\n'+app.url)
if(!process.argv.includes('--no-open') && process.platform==='win32')
  spawn('rundll32.exe',['url.dll,FileProtocolHandler',app.url],{windowsHide:true,stdio:'ignore'}).on('error',()=>console.log('请用上面的地址打开。'))
async function stop(){
  await app.close()
  if(demo) rmSync(dataDir,{recursive:true,force:true,maxRetries:4})
}
process.once('SIGINT',stop)
process.once('SIGTERM',stop)
