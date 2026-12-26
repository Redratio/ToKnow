// Do not echo detected values in errors, notifications or approval prompts.
export function containsSecret(text) {
  return /(?:密码|口令|验证码|动态码|password|passcode|api[_ -]?key|access[_ -]?token|otp)\s*(?:为|是|[:=])\s*\S+|(?:验证码|动态码|otp)\s*\d{4,8}|(?:sk-|ghp_)[a-z0-9_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/iu.test(text.normalize('NFKC'))
}
export function likelySensitive(text) {
  return /(?:我的|本人|这是我|帮我看下|帮我看看).{0,10}(?:病历|诊断书|体检报告|银行卡|身份证|工资单|银行流水|私密照片)|(?:身份证号|银行卡号|社保号|护照号)\s*(?:是|为|[:=])?\s*[a-z0-9]{6,}/iu.test(text.normalize('NFKC'))
}
export function recordingIntent(text) {
  const s=text.normalize('NFKC').trim().toLowerCase()
  if(containsSecret(s)) return 'secret'
  if(/^(?:\/resume|恢复记录|可以继续记录了|重新开始记录|退出隐私模式)[。.!！]?$/.test(s)) return 'resume'
  if(/^\/once(?:\s|$)/.test(s)) return 'once'
  // A completed statement of invariance can precede an explicit save request.
  // Keep all other negations, including any separate opt-out in this message.
  const compact=s.replace(/不变(?=[。.!?;]\s*请保存)/gu,'恒定')
    .replace(/不展示题面(?=[。.!?;]\s*保存后)/gu,'隐藏题面')
    .replace(/能不能(?=用(?![^。.!?;]*(?:记|存|写|录|档|同步))[\p{L}\p{N}]{1,10}法我没把握[。.!?;]\s*(?:请|帮我)(?:记下|保存))/gu,'能否')
    .replace(/[\s\p{P}\p{Cf}]/gu,'')
  if(/^(?:只|仅)跳过(?:这一轮|本轮)$/.test(compact)) return 'once'
  if(/^(?:\/private|\/pause)(?:\s|$)/.test(s) || /接下来聊点私事|进入隐私模式|接下来不记|暂停记录/.test(compact)) return 'pause'
  if(/(?:不|别|禁止|停止|暂停|拒绝|无需|免于|勿).{0,16}(?:记录|记住|记下|记到|记进|记在|记忆|記錄|紀錄|留存|保存|存储|存档|存入|归档|收录|留痕|写入|写进|入库|同步)|(?:别|不要|不用|不许|不准|勿|不必)记|无痕|临时聊天|隐私模式|offtherecord|(?:dont|donot|never)(?:save|record|remember|store|log)/u.test(compact)) {
    if(!/之后|以后|接下来|一直|后续|这段|本次对话|整个/.test(compact) &&
      /(?:这句(?:话)?|这条(?:消息)?|这一轮|本轮)(?:请)?(?:别|不要|不用|不)记|(?:只跳过|仅跳过)这一轮/.test(compact)) return 'once'
    return 'pause'
  }
  return 'normal'
}
