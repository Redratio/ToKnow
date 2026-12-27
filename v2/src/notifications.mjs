import {execFile} from 'node:child_process'
import {join} from 'node:path'
import {promisify} from 'node:util'

const execute=promisify(execFile)
// No user text, paths, task identifiers or model output goes into the toast or script.
export async function windowsToast({probe=false,center=false}={}) {
  const script=String.raw`
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime] | Out-Null
[Windows.UI.Notifications.ToastNotifier,Windows.UI.Notifications,ContentType=WindowsRuntime] | Out-Null
[Windows.UI.Notifications.ToastNotification,Windows.UI.Notifications,ContentType=WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument,Windows.Data.Xml.Dom.XmlDocument,ContentType=WindowsRuntime] | Out-Null
$app='{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
$n=[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app)
if ($null -eq $n) { throw 'No notifier' }
if ($null -ne $n.Setting -and $n.Setting.ToString() -ne 'Enabled') { throw 'Notifications disabled' }
$xml=New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml('<toast><visual><binding template="ToastGeneric"><text>ToKnow</text><text>${probe?'这是一条测试提醒，无需操作。':'有待办到了提醒时间。打开 ToKnow 查看。'}</text></binding></visual><audio silent="true"/></toast>')
$t=[Windows.UI.Notifications.ToastNotification]::new($xml)
$t.Tag='toknow-due'
${center||(probe&&probe!=='banner')?'$t.SuppressPopup=$true':''}
${probe?"$t.Tag='tk'+[guid]::NewGuid().ToString('N').Substring(0,12)":''}
$n.Show($t)
${probe?`
try {
  $history=[Windows.UI.Notifications.ToastNotificationManager]::History
  $found=$false
  for ($i=0; $i -lt 15 -and !$found; $i++) {
    Start-Sleep -Milliseconds 100
    foreach ($entry in $history.GetHistory($app)) {
      if ($entry.Tag -eq $t.Tag) { $found=$true; break }
    }
  }
  if (!$found) {throw 'Notification history did not confirm probe'}
  ${probe==='banner'?'Start-Sleep -Seconds 6':''}
} finally { $n.Hide($t) }
`:''}
Write-Output 'submitted'
`
  const cmd=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  const {stdout}=await execute(cmd,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],
    {windowsHide:true,timeout:12000})
  if(stdout.trim()!=='submitted') throw Error('TOAST_FAILED')
}

export async function dispatch(queue,notify=windowsToast,clock=Date.now) {
  const ticket=queue.take(clock())
  if(!ticket) return 'idle'
  const ids=queue.ready(ticket,clock())
  if(!ids.length) return 'invalidated'
  let ok=false
  const mode=queue.delivery(ids,clock())
  try {await notify({center:mode==='center'});ok=true}
  catch { /* Never include notification payloads or shell errors in diagnostic output. */ }
  queue.finish(ticket,ids,ok,clock(),mode)
  return ok?'submitted':'retry'
}
