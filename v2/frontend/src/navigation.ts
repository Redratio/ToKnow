import {request,type List,type Project} from './desk'

// Only route a whole, submitted command. Never classify a draft or attachment.
export function destination(text:string){
  if(text.length>120||/[\n?？]/.test(text))return
  const name=/^(?:请|帮我|先)*(?:切换到|切到|切回|回到|进入|打开|继续做|接着做|继续)(?:项目[：: ]*(.+)|「([^」]+)」(?:项目)?|(.+?)项目)[。！!]?$/u.exec(text)
  const plain=/^(?:先|请|帮我)*(?:处理一下|处理下|处理|切到|切回|回到|切换到)([^，。！？、,：:]{2,64}?)(?:的问题|的事情)?[。！!]?$/u.exec(text)
  const clue=(name?.slice(1).find(Boolean)??plain?.[1])?.trim()
  if(!clue||/[，。！？、,：:]/.test(clue))return
  return {clue,explicit:!!name||/^(?:先|请|帮我)*(?:切到|切回|切换到)/.test(text)}
}
export async function resolveDestination({clue,explicit}:NonNullable<ReturnType<typeof destination>>){
  const exact=await request<List>('projectList',{name:clue})
  const items=exact.items.filter(p=>p.state==='active'&&(!p.workspaceState||p.workspaceState==='active'))
  if(items.length===1&&!exact.before)return {direct:items[0]}
  if(items.length)return {options:items}
  if(!explicit)return
  const hints=await request<{items?:Project[]}>('projectHints',{text:clue})
  return {options:hints.items??[]}
}
