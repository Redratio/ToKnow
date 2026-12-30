import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import electron from 'electron'

// Only pass synthetic fixtures. Run the renderer against the temporary desktop server.
export async function checkWindow(root,url,check,fixture,timeout=60000){
  const script=join(root,'window.cjs')
  writeFileSync(script,`
    const {app,BrowserWindow}=require('electron')
    const assert=require('node:assert/strict')
    const {setTimeout:delay}=require('node:timers/promises')
    app.setPath('userData',__dirname)
    app.whenReady().then(async()=>{
      const win=new BrowserWindow({show:false,webPreferences:{partition:'isolated',backgroundThrottling:false}})
      await check(win.webContents,${JSON.stringify(fixture)})
      app.exit(0)
    }).catch(error=>{console.error(error);app.exit(1)})
    ${check.toString()}
  `)
  const child=spawn(electron,[script,url],
    {windowsHide:true,stdio:'inherit',timeout})
  const [code]=await once(child,'exit')
  assert.equal(code,0)
}
