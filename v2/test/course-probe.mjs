import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chat} from '../src/chat.mjs'
import {openStore} from '../src/store.mjs'
import {workspace} from '../src/paths.mjs'
import {operation} from '../src/modules/approval.mjs'
import {recordingIntent} from '../src/core/privacy.mjs'

if(process.argv[2]!=='--use-subscription') throw Error('Requires --use-subscription')
const dir=mkdtempSync(join(tmpdir(),'toknow-course-'))
const topic='国家电网二批电工类考试'
const db=openStore(dir,workspace),api=db.conversation()
let session
// Windows may retain child working directories. Keep the disposable database separate.
const cwd=fileURLToPath(new URL('../.tmp/course-probe/',import.meta.url))
mkdirSync(cwd,{recursive:true})
const stages=[],begin=Date.now(),lesson=process.argv.includes('--lesson')
const start=research=>chat({dir:cwd,dataDir:dir,research,archive:false,
  onStage(stage){stages.push(stage);console.log(Date.now()-begin,stage)},
  confirm:q=>!research && !lesson && !q.action && q.topic===topic && q.expectedVersion===api.resume({topic}).version})
async function ask(text) {
  console.log('Starting isolated turn')
  const r=await session.ask(text).catch(error=>{console.error(error.message);throw error})
  console.log(r.tools,r.text.slice(0,550))
  return r
}
try {
  const reasoning=process.argv.includes('--reasoning')
  const counter=process.argv.includes('--counterexample')
  const teaching=process.argv.includes('--teaching') || counter
  const resumeOnly=process.argv.includes('--resume-only') || reasoning || lesson || teaching
  if(!process.argv.includes('--offline-study') && !resumeOnly) {
    session=await start(true)
    const result=await ask('只读调查。用 guide_learning 查询“2026年'+topic+'本科”（exam=true）。仅用内置网页搜索查国家电网2026年第二批高校毕业生招聘。优先官网，不可达时用 fallback 查高校就业网转载。最多四次搜索。给出一条可核查的公告链接及适用范围，注明转载，未打开附件须明说，不推测科目。150字以内。')
    console.log({searched:result.tools.includes('webSearch'),guided:result.tools.includes('guide_learning')})
    assert.equal(api.resume({topic}).version,0)
    await session.close()
    if(!result.tools.includes('webSearch') || !result.tools.includes('guide_learning')) process.exitCode=1
  }
  if(!process.argv.includes('--research-only')) {
    if(resumeOnly) {
      const base={topic,expectedVersion:0,attempt:'待诊断',nextExercise:'两个理想电阻2Ω和3Ω串联，等效电阻是多少？',
        basis:'self_report',assistance:'unknown'}
      api.save(operation({...base,course:{scope:'基础练习，非官方',sources:[],nodes:[
        {name:'串联等效电阻'},{name:'串联分压',requires:['串联等效电阻']}]}}))
      api.save(operation({...base,expectedVersion:1,basis:'observed',assistance:'none',exercise:base.nextExercise,
        attempt:'串联电流相同，总电压是两段压降之和，等效电阻 R=2+3=5Ω。',
        nextExercise:'两个理想电阻串联，等效电阻为9Ω，其中一个电阻为4Ω。另一个电阻是多少？请写出关系式和计算过程。',
        assessment:{node:'串联等效电阻',result:'correct',probe:'explain',support:'串联电流相同'}}))
    } else {
      session=await start(false)
      await ask('请正式开始并保存“'+topic+'”的合成练习课程。仅练基础，非官方考纲。用 guide_learning 预演两个节点：串联等效电阻、串联分压，后者依赖前者。sources 为空。用 save_learning 带 course 保存待诊断和下一题。第一题给两个理想电阻 2Ω 和 3Ω 串联求等效电阻，不给答案。')
      const initial=api.guide({topic})
      assert.equal(initial.action,'diagnose')
      await ask('我独立的解题过程是，串联电流相同，总电压是两段压降之和，所以等效电阻 R=2+3=5Ω。判断并用 save_learning 的 assessment 保存本次表现，再用 guide_learning 安排一道变式，先不给答案。')
      const after=api.guide({topic})
      console.log(after.nodes)
      assert.equal(after.action,'variation')
      await session.close()
    }
    const next=api.resume({topic}).nextExercise
    session=await start(false)
    if(teaching) {
      const {evaluateTeaching}=await import('./teaching-rounds.mjs')
      await evaluateTeaching(api,topic,ask,stages,counter)
    } else if(lesson) {
      const prompt='继续学习'+topic+'，我有八分钟，换个条件再练一题，先不给答案。'
      assert.equal(recordingIntent(prompt),'normal')
      const result=await ask(prompt)
      assert.equal(result.privateMode,false)
      assert.ok(result.tools.filter(t=>t==='guide_learning').length>=2)
      assert.ok(stages.includes('guide_ready') && stages.lastIndexOf('guide_checked')>stages.indexOf('guide_ready'))
      assert.ok(!result.tools.includes('save_learning'))
      assert.equal(api.resume({topic}).version,2)
      assert.ok(result.text.trim() && !result.text.includes(next))
      assert.doesNotMatch(result.text,/答案[:：]|解析[:：]/u)
      console.log('lesson tool flow verified')
    } else if(reasoning) {
      const result=await ask('继续“'+topic+'”的上一道变式。我独立算出另一个电阻是5Ω。因为串联时每个电阻两端电压一定相同，所以用9减4。请辨析我的推理，按实际表现保存 assessment，用 guide_learning 决定下一步。只简短反馈并问我一个问题。')
      const judged=api.review({topic}).entries[0]
      assert.equal(judged.version,3)
      assert.ok(result.tools.includes('guide_learning'))
      assert.ok(['partial','incorrect'].includes(judged.assessment.result))
      assert.ok(['concept','boundary'].includes(judged.assessment.error))
      assert.equal(api.guide({topic}).next,'串联等效电阻')
      assert.equal(result.text.match(/[？?]/g)?.length,1)
      console.log('reasoning check passed')
    } else {
      const resumed=await ask('继续“'+topic+'”。今天只有十分钟，只读调用 resume_learning 和 guide_learning 查看。逐字复述下一题，说明为什么安排这一步，先不给答案。')
      assert.ok(resumed.tools.includes('guide_learning') && resumed.tools.includes('resume_learning'))
      const normalize=s=>s.replace(/[\s*_]/g,'')
      assert.ok(normalize(resumed.text).includes(normalize(next)))
      assert.equal(api.resume({topic}).version,2)
      await ask('刚才第一题其实看了解析才写出来。请更正这条作答记录，用 assessment.replaces 指向原版本并保存。用 guide_learning 重判下一步，简述即可。')
      assert.equal(api.guide({topic}).action,'workedExample')
      console.log('study flow verified')
    }
  }
} finally {
  await session?.close()
  db.close()
  rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:200})
}
