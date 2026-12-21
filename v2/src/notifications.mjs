import {execFile} from 'node:child_process'
import {join} from 'node:path'
import {promisify} from 'node:util'

const execute=promisify(execFile)
// No user text, paths, task identifiers or model output goes into the toast or script.
export async function windowsToast({probe=false}={}) {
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
$xml.LoadXml('<toast><visual><binding template="ToastGeneric"><text>ToKnow</text><text>有待办到了提醒时间。打开 ToKnow 查看。</text></binding></visual><audio silent="true"/></toast>')
$t=[Windows.UI.Notifications.ToastNotification]::new($xml)
$t.Tag='toknow-due'
${probe?"$t.SuppressPopup=$true; $t.Tag='toknow-check'":''}
$n.Show($t)
${probe?'$n.Hide($t)':''}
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
  try {await notify();ok=true}
  catch { /* Never include notification payloads or shell errors in diagnostic output. */ }
  queue.finish(ticket,ids,ok,clock())
  return ok?'submitted':'retry'
}
