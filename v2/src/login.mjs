import {root,workspace} from './paths.mjs'
import {recover} from './recover.mjs'

try {
  const result=await recover(root,workspace)
  if(process.stdout.isTTY) console.log('ToKnow reminders:',result)
} catch {
  console.error('ToKnow reminder recovery failed. Check the database and Node installation.')
  process.exitCode=1
}
