// Only explicitly reviewed model IDs can be used to author teaching content.
export const contentModels=['gpt-6.1-sol','gpt-6.2-sol','gpt-6.2-astra','gpt-6.3-astra']
export function contentTurn(text,available) {
  const difficult=/交叉核对|多份教材|综合压轴|综合题|跨知识点|联合推理|多解法|整套模拟|模拟卷|严谨推导|证明过程|联合修订|复杂图表|电路图.*改题|跨书修订|考试大纲|考纲|备考规划/.test(text)
  const extended=difficult || text.length>3000 || /出题|命题|出一[道题]|来一道|换个题|变式|讲解|推导|辨析|错因|设计课程|学习路线|对比教材|修订|改题|重写练习/.test(text)
  const candidates=contentModels.filter(id=>available.has(id))
  const model=difficult?candidates.at(-1):extended?candidates.find(id=>id!=='gpt-6.1-sol')??candidates[0]:candidates[0]
  if(!model) throw Object.assign(Error('当前没有已确认的 GPT-6.1 Sol 或更高档内容模型。'),{code:'CONTENT_MODEL_UNAVAILABLE'})
  return {model,effort:difficult?'high':'medium'}
}
