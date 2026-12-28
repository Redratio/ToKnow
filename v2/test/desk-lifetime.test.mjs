import test from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {serve} from '../src/desk/http.mjs'

test('managed host survives refresh, concurrent tabs and pending approvals; last close releases it', {timeout:10000},async()=>{
  const idle=Promise.withResolvers()
  let stopped=false,active=false
  const http=await serve({active:()=>active,handle:async()=>({}),close:async()=>{}},
    {graceMs:150,onIdle(){stopped=true;idle.resolve()}})
  const {origin,hash}=new URL(http.url)
  const post=(path,signal,key=hash.slice(1))=>fetch(origin+'/'+path,{method:'POST',body:'{}',signal,
    headers:{authorization:'Bearer '+key,origin,'content-type':'application/json'}})
  const tab=async()=>{
    const controller=new AbortController()
    const res=await post('presence',controller.signal)
    assert.equal(res.status,200)
    assert.equal((await res.body.getReader().read()).done,false)
    return controller
  }
  try{
    assert.equal((await post('presence',undefined,'invalid')).status,403)
    assert.equal((await (await post('home')).json()).managed,true)
    const first=await tab(),second=await tab()
    first.abort()
    await wait(250)
    assert.equal(stopped,false)
    second.abort()
    const refreshed=await tab()
    await wait(250)
    assert.equal(stopped,false)
    active=true
    refreshed.abort()
    await wait(350)
    assert.equal(stopped,false)
    active=false
    await idle.promise
    assert.equal(stopped,true)
  }finally{await http.close()}
})

test('launcher releases service even if browser never opens', {timeout:5000},async()=>{
  const idle=Promise.withResolvers()
  const http=await serve({close:async()=>{}},{initialMs:30,onIdle:idle.resolve})
  try{await idle.promise}finally{await http.close()}
})
