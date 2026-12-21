# Current user only. The shortcut invokes Node directly; no scheduler or service.
[CmdletBinding()]
param([ValidateSet('status','install','remove')][string]$Action='status')

$ErrorActionPreference = 'Stop'
$directory = [Environment]::GetFolderPath('Startup')
if (!$directory -or !(Test-Path -LiteralPath $directory -PathType Container)) { throw 'No user startup folder' }
$linkPath = Join-Path $directory 'ToKnow Reminders.lnk'
$project = (Get-Item -LiteralPath (Join-Path $PSScriptRoot '..')).FullName
$entry = Join-Path $project 'src\login.mjs'
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$arguments = '"' + $entry + '"'
$marker = 'ToKnow - recover pending local reminders at user sign-in'
$shell = New-Object -ComObject WScript.Shell
$exists = Test-Path -LiteralPath $linkPath
if ($exists) {
    $info = Get-Item -LiteralPath $linkPath -Force
    if ($info.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected redirect' }
    $old = $shell.CreateShortcut($linkPath)
    if ($old.Description -ne $marker -or $old.Arguments -ne $arguments) {
        throw 'Another shortcut already uses this name. Left unchanged.'
    }
}
if ($Action -eq 'remove' -and $exists) {
    Remove-Item -LiteralPath $linkPath
} elseif ($Action -eq 'install') {
    if (!(Test-Path -LiteralPath $entry -PathType Leaf)) { throw 'Missing recovery entry' }
    Push-Location -LiteralPath $project
    try {
        & $node --input-type=module -e "import './src/recover.mjs'; import './src/store.mjs'"
        if ($LASTEXITCODE -ne 0) { throw 'Check Node and the ToKnow installation' }
    } finally { Pop-Location }
    $link = $shell.CreateShortcut($linkPath)
    $link.TargetPath = $node
    $link.Arguments = $arguments
    $link.WorkingDirectory = $project
    $link.WindowStyle = 7
    $link.Description = $marker
    $link.Save()
}
if (!(Test-Path -LiteralPath $linkPath)) {
    if ($Action -eq 'install') { throw 'Startup link missing' }
    [pscustomobject]@{registered=$false; path=$linkPath} | ConvertTo-Json
} else {
    $actual = $shell.CreateShortcut($linkPath)
    $valid = $actual.TargetPath -eq $node -and $actual.Arguments -eq $arguments -and
        $actual.WorkingDirectory -eq $project -and $actual.WindowStyle -eq 7 -and
        $actual.Description -eq $marker -and (Test-Path -LiteralPath $entry -PathType Leaf)
    if (!$valid -and $Action -eq 'install') { throw 'Startup link verification failed' }
    [pscustomobject]@{registered=$true; valid=$valid; path=$linkPath; target=$actual.TargetPath; args=$actual.Arguments} | ConvertTo-Json
}
