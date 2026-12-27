import {windowsToast} from '../src/notifications.mjs'

if(process.platform!=='win32'||process.argv[2]!=='--visible')throw Error('VISIBLE_PROBE_ONLY')
await windowsToast({probe:'banner'})
console.log('History confirmed and probe withdrawn. Check visible banner separately.')
