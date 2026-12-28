// Use the real WinForms code and a test-only partial class. No desktop
// shortcuts, browser launches, user files or changes to login settings.
import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
const root=mkdtempSync(join(tmpdir(),'tk-forms-'))
try{
  const exe=join(root,'test.exe')
  writeFileSync(join(root,'.toknow-install-test'),'')
  execFileSync(join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
    ['/nologo','/codepage:65001','/platform:x64','/target:exe','/out:'+exe,'/main:NativeProbe',
      '/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll',
      resolve('scripts/Windows.cs'),resolve('test/windows-forms.cs')],{windowsHide:true,stdio:'inherit'})
  execFileSync(exe,[root],{timeout:25000,windowsHide:true,stdio:'inherit'})
}finally{rmSync(root,{recursive:true,force:true,maxRetries:5})}
