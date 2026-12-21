import { createHash } from 'node:crypto'
import { change } from './contracts.mjs'

export const snapshot=change.omit({policy:true,requestId:true,sourceId:true})

// The same validated field order on the approval side and the MCP side.
export function operation(input) {
  const args=snapshot.parse(input)
  const id='update:'+createHash('sha256').update(JSON.stringify(args)).digest('hex')
  return {...args,policy:'record',requestId:id,sourceId:id}
}

export function completedUpdate(item,approved) {
  if (item?.type!=='mcpToolCall' || item.server!=='toknow' || item.tool!=='save_learning' ||
      item.status!=='completed' || item.error || item.result?.isError) return
  const parsed=snapshot.safeParse(item.arguments)
  if (!parsed.success) return
  const {requestId,expectedVersion}=operation(parsed.data)
  if (!approved.has(requestId)) return
  const content=item.result?.content?.[0]
  if (content?.type!=='text' || typeof content.text!=='string' || content.text.length>512) return
  let reply
  try {reply=JSON.parse(content.text)} catch {return}
  if (reply?.status==='saved' && reply.version===expectedVersion+1) return requestId
}
