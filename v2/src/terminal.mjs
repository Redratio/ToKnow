import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline/promises'
import { parseArgs,stripVTControlCharacters } from 'node:util'
import { cwd,learningOptions } from './learning.mjs'
import { chat } from './chat.mjs'
import { describeUpdate } from './confirmation.mjs'
import { probeEnv,codexCommand } from './rpc.mjs'
import { inferPreference } from './semantic.mjs'
import { bookFile } from './book-file.mjs'
import { openStore } from './store.mjs'
import { root,workspace } from './paths.mjs'

const mode=process.argv[2]
if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('请从交互终端启动。')
if (mode==='codex') {
  const proc=spawn(codexCommand(),['--sandbox','read-only','-m','gpt-6.1-sol',...learningOptions()],{
    stdio:'inherit',cwd,env:probeEnv(process.env.CODEX_HOME)
  })
  const [code]=await once(proc,'close')
  process.exitCode=code??1
} else if (mode==='toknow') {
  const {values}=parseArgs({args:process.argv.slice(3),options:{
    research:{type:'boolean'},
    prepare:{type:'boolean'},
    'progress-only':{type:'boolean'},'no-semantic':{type:'boolean'},'show-usage':{type:'boolean'},topic:{type:'string'}
  }})
  if(values.topic!==undefined && (!values.topic.trim() || values.topic.trim().length>120))
    throw Error('主题名应为 1 到 120 个字符。')
  const rl=createInterface({input:process.stdin,output:process.stdout})
  const archive=!values['progress-only']
  let displayed=false
  const session=await chat({archive,topic:values.topic,research:values.research,autoPrepare:values.prepare,
    infer:values['no-semantic']?undefined:inferPreference,
    onUsage:values['show-usage']?({attempt,limit,elapsedMs,reason})=>{
      const reasons={busy:'已有判断进行中',cooldown:'暂时冷却',quota:'额度紧张',limit:'达到本地上限',reserved:'留给上轮档案的补充'}
      console.log(reason?'跳过档案判断 · '+reasons[reason]:
        '档案轻量判断 · 最近 15 分钟 '+attempt+'/'+limit+' 次尝试 · '+elapsedMs+' 毫秒')
    }:undefined,
    onReply:text=>{console.log(stripVTControlCharacters(text));displayed=true},
    onWarmup:text=>console.log(stripVTControlCharacters(text)),
    confirmSensitive:async()=> (await rl.question('可能包含敏感信息。仅允许本轮发给当前模型且不记入 ToKnow？输入 y 确认 ')).trim().toLowerCase()==='y',
    confirm:async update=>{
      console.log(describeUpdate(update))
      return (await rl.question('只允许这次操作吗？输入 y 确认 ')).trim().toLowerCase()==='y'
    }})
  console.log('ToKnow · 日常笔记、待办与学习。'+(archive?'本机保存对话原文。':'不另存对话原文。')+' 输入 /exit 退出。')
  console.log('说“今天有什么安排”可在本机查看日程、完成或改期待办。')
  console.log('“我该复习什么”看时机和原因。“帮我备课”用订阅准备一道题，“做备好的题”直接开始。'+(values.prepare?'本次保存学习进度后用 /exit 退出会尝试备课。':''))
  if(values.topic) console.log('本次只接续指定的已有主题。找不到该主题时不读取或保存学习进度。')
  if(values.topic) console.log('“我复习到哪了”回顾进度，“只看题目”重做，“接着上次那题”继续。用“保存草稿：…”记下思路。')
  console.log('输入 /教材 导入，或用 /换版 关联改名的新文件。路径不会作为聊天消息发送。')
  try {
    while (true) {
      const text=await rl.question('你 > ')
      if (text.trim()==='/exit') {
        const message=await session.finishStudy()
        if(message) console.log(message)
        break
      }
      if(['/教材','/换版'].includes(text.trim())) {
        const db=openStore(root,workspace)
        try {
          if(!archive || db.access.paused()) {console.log('当前不记录，未导入。');continue}
          const topic=values.topic??(await rl.question('用于哪个学习主题？ ')).trim()
          if(!topic) continue
          let updates,expectedVersion
          if(text.trim()==='/换版') {
            let before,chosen
            do {
              const page=db.library.find({topic,before,limit:8})
              if(!page.items?.length) break
              page.items.forEach((b,i)=>console.log((i+1)+'. '+stripVTControlCharacters(b.title)+' · v'+b.version+' · '+stripVTControlCharacters(b.edition??b.source)))
              const answer=(await rl.question('选择要更新的原书编号，保留原有主题关联。'+(page.before?'输入 n 翻页。':'')+'回车取消 ')).trim()
              before=page.before
              if(answer==='n') continue
              chosen=page.items[Number(answer)-1]
              break
            } while(before)
            if(!chosen) {console.log('未选择原书，未换版。');continue}
            updates=chosen.uid
            expectedVersion=chosen.version
          }
          const file=(await rl.question('拖入 PDF、Markdown 或 TXT 文件并回车 ')).trim().replace(/^"(.*)"$/,'$1')
          if(!topic || !file) continue
          const share=(await rl.question('允许将书名、来源和检索到的摘录提供给对话模型吗？输入 y 允许，回车仅保存在本机 ')).trim().toLowerCase()==='y'
          const sharePages=share && /\.pdf$/i.test(file) &&
            (await rl.question('还允许保存并按需向模型提供整页图片吗？含图表、批注等可见信息。输入 y 允许，回车仅比对指纹 ')).trim().toLowerCase()==='y'
          let original
          const input=bookFile(file,{topics:[topic],share,sharePages,updates,expectedVersion},bytes=>{original=bytes})
          if(input.format==='pdf' && !input.pages) console.log('未能生成页图指纹，换版时需人工核实图表。')
          let result=db.library.put(input,original)
          if(!updates && result.status==='conflict' && result.version>0) {
            const reply=await rl.question('已有同名资料。作为第 '+(result.version+1)+' 版保存并保留旧版吗？输入 y 确认 ')
            if(reply.trim().toLowerCase()==='y') result=db.library.put({...input,expectedVersion:result.version},original)
            else {console.log('已保留原版本。');continue}
          }
          console.log(({saved:'教材已入库，共 '+result.sections+' 段。',duplicate:'已有相同版本。',conflict:'同名资料有变化，请核对版次后再更新。'})[result.status]??'未导入。')
          if(result.reviewCount) console.log('有 '+result.reviewCount+' 处旧引用需要核对。原学习记录已保留。')
        } catch(error) {
          console.log(({NO_TEXT_LAYER:'未提取到文字，请提供带文字层的版本或授权图页。',PAGE_STORAGE_LIMIT:'页图超过 128 MB，请分册或只比对指纹。',PDF_RENDER_FAILED:'生成页图失败，请检查 Poppler 或只导入文字。'})[error.message]??'导入失败，请核对文件、格式和权限。')
        } finally {db.close()}
        continue
      }
      if (!text.trim()) continue
      displayed=false
      const result=await session.ask(text)
      if (result.once) console.log('本轮未记录。下一轮使用全新会话。')
      else if (result.privateMode && !result.local) console.log('当前已停记。输入 /resume 恢复。')
      else if (!result.local && archive && !['saved','duplicate'].includes(result.archive))
        console.log('本轮原文未归档。')
      if(!displayed) console.log(stripVTControlCharacters(result.text))
      if(result.profile?.status==='saved') console.log('档案已更新 · '+result.profile.changes.map(x=>
        x.scope+' · '+x.facet+'（'+(x.state==='candidate'?'待核实':['ended','rejected'].includes(x.state)?'已停用':x.layer)+'）').join('、'))
      if(result.profile?.status==='clarify') console.log('没有自动改动。请指明要纠正哪一条。'+result.profile.facets.join('、'))
      if(result.profile?.status==='conflict') console.log('这条记录刚刚发生变化，请先核对。')
      if(result.profile?.status==='unavailable') console.log('本轮未能更新个人档案。')
    }
  } finally {rl.close();await session.close()}
} else throw Error('请选择 codex 或 toknow')
