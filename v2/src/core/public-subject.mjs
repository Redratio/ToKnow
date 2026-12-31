import {likelySensitive,recordingIntent,containsSecret} from './privacy.mjs'

// Only the short, explicitly chosen subject can reach public search.
export function publicSubject(value){
  const s=value?.trim()
  if(!s||!/^[\p{L}\d +#.-]{1,60}$/u.test(s)||/我|你|他|她|内部|私人|保密|隐私|账号|密码|身份证|病历|工资|手机|电话|\d{6}|https?|www\.|\.[a-z]{2,}$/i.test(s))return
  if(recordingIntent(s)==='normal'&&!likelySensitive(s)&&!containsSecret(s))return s
}
