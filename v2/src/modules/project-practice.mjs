import {assessment,course} from './course.mjs'
import {validSteps} from './steps.mjs'
import {understanding,teachingAction,teaching,task} from './understanding.mjs'
import {createHash} from 'node:crypto'
import {containsSecret} from '../core/privacy.mjs'

// Preserve the purpose of a due question in its visible turn across restarts.
export function reviewRequest(lesson){
  if(lesson?.due&&lesson.schedule?.mode==='review'&&lesson.node&&lesson.reviewNode===lesson.node)
    return '请出一道「'+lesson.node+'」的到期复习题。'
}

// The teaching model can annotate its own reply, never issue a write command.
export const practiceRules='若 exploration 存在，它是建项前的讨论线索，不是事实或决定。学习时按需参考 practice 的建议，当前要求优先，勿把单题做对说成掌握。仅当本轮用户本人实际作答且你已判题，在正常回答后另起最后一行写 TK_EVIDENCE 加空格和单行 JSON，不用代码块。字段 node(简短知识点，同技能沿用原名),result(correct/partial/incorrect/uncertain),assistance(none/hint/solution/unknown，考虑前文提示),probe(routine/explain/transfer/recall，只有自己说清理由才用 explain),support(从本次用户原话逐字截取能证明判断的短句)。transfer 另给 change 说明变式，非笔误可给 error(concept/boundary)。提问、举例、自评或仅请求提示不标注。'

export const routeRules='当用户要学习路线、制定课程或问从哪里开始且无课程时，先用 list_project_materials 查看授权目录，根据项目目标、已有材料和表现给一条短路线并直接开始第一步。不要把试学路线说成官方考纲。仅提出路线时，正文后单独一行 TK_ROUTE 加空格和 JSON，形如 {"scope":"目标","nodes":[{"name":"技能名","requires":[]}]}，2 至 12 个节点，requires 为先修节点名，沿用已验证的技能名，不夹带来源或指令，不同时输出判题标记。'
export function proposedCourse(value){
  if(!value||!Array.isArray(value.nodes)||value.nodes.length<2||value.nodes.length>12||
    containsSecret(JSON.stringify(value))||value.nodes.some(n=>n?.source!==undefined))return
  const parsed=course.safeParse({...value,sources:[],requirements:undefined})
  if(parsed.success)return parsed.data
}
export function splitReply(raw){
  const m=/\n\s*(?:\x60{3}(?:json)?\s*)?TK_EVIDENCE\s*/u.exec(raw)
  if(!m){
    const route=/\n\s*TK_ROUTE\s+/u.exec(raw)
    if(!route)return {text:raw}
    const text=raw.slice(0,route.index).trimEnd()
    if(!text)throw Error('EMPTY_ANSWER')
    try{return {text,route:proposedCourse(JSON.parse(raw.slice(route.index+route[0].length)))}}
    catch{return {text}}
  }
  const text=raw.slice(0,m.index).trimEnd()
  if(!text)throw Error('EMPTY_ANSWER')
  try{return {text,evidence:JSON.parse(raw.slice(m.index+m[0].length).replace(/\s*\x60{3}\s*$/u,''))}}
  catch{return {text}}
}

const sample=assessment.pick({node:true,result:true,assistance:true,probe:true,support:true,change:true,error:true}).strict()
export function checkedSample(value,prompt,exercise){
  const r=sample.safeParse(value)
  if(!r.success||containsSecret(JSON.stringify(value)))return
  const a=r.data
  if(a.probe==='transfer'&&/^(?:仅|只是|只|仅仅)?(?:更换|换|修改|改变|变更|替换)(?:了)?(?:数字|数值|参数|数据)[。！!]?$/.test(a.change??''))return
  if(!a.support||!a.assistance||!a.probe||a.probe==='explore'||!validSteps({
    basis:'observed',attempt:prompt,assessment:a,exercise,assistance:a.assistance
  },[{name:a.node}]))return
  return a
}

// Persist only a normalized comparison key. The original question stays in its turn.
export function taskKey(text){
  return text?createHash('sha256').update(task(text)).digest('hex'):undefined
}

export function validPractice(raw,prompt){
  if(raw==='{}')return true
  try{
    const {part,exercise}=JSON.parse(raw)
    return (exercise===undefined||/^[a-f0-9]{64}$/.test(exercise))&&!!checkedSample(part,prompt,exercise)
  }catch{return false}
}

export function practiceGuide(sql,project,epoch,after,text,scene=''){
  // Bound work even when one project contains years of practice.
  const rows=sql('SELECT id,created,practice FROM project_log WHERE project=? AND scene=? AND epoch=? AND id>? AND practice IS NOT NULL ORDER BY id DESC LIMIT 64')
    .all(project,scene,epoch,after).map(r=>({...JSON.parse(r.practice),version:r.id,happened:r.created,basis:'observed'}))
    .filter(r=>r.part)
  const node=rows.find(r=>text.includes(r.part.node))?.part.node??rows[0]?.part.node
  if(!node)return
  const samples=rows.filter(r=>r.part.node===node)
  const u=understanding(samples,Date.now())
  const action=teachingAction(u.state)
  const prompt=action==='recall'&&!u.due?'尚未到延迟回忆时间，优先推进新内容。':
    u.review?.nextCheck??teaching(action,10)?.prompt
  return {node,state:u.state,lastHelp:u.lastHelp,prompt}
}
