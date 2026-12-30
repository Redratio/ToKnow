const commands=new Map([
  ['帮我备课','launch'],['做备好的题','question'],['备课提示','hint'],
  ['再给一点备课提示','secondHint'],['查看备课解析','solution'],['取消备课','cancel']
])
export function prepCommand(input,active) {
  const text=input.trim().replace(/[。！!]$/u,'')
  const command=commands.get(text)
  if(command || !active) return command
  if(/^(?:只看题面|只看题目|重看题目|再看一下题面)$/u.test(text)) return 'repeat'
  if(/^(?:提示|给(?:我)?(?:个|一点|点|一个)提示)$/u.test(text)) return 'hint'
  if(/^(?:再给(?:我)?(?:个|一点|点|一个)提示|再提示一下)$/u.test(text)) return 'secondHint'
  if(/^(?:看解析|查看解析|看完整解析|给我完整解析)$/u.test(text)) return 'solution'
}
export const tryPrepared=input=>/^(?:继续学习|接着练|继续练习|来一道练习|再来一道题)[。！!]?$/u.test(input.trim())
