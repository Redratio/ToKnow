import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readdirSync } from 'node:fs'

const root=new URL('../src/',import.meta.url)
const local=url=>url?.startsWith(root.href)?url.slice(root.href.length):undefined

// Observe real ESM dependencies. No SQL parser, source-code regexes or dependency
// packages. Each test file runs in its own process with the default Node runner.
test('store dependencies stay acyclic, without host, MCP, network or model adapters',async()=>{
  const graph=new Map()
  const hooks=registerHooks({
    resolve(specifier,context,next) {
      const resolved=next(specifier,context)
      const from=local(context.parentURL)
      if(from) {
        if(!graph.has(from)) graph.set(from,new Set())
        graph.get(from).add(local(resolved.url)??specifier)
      }
      return resolved
    }
  })
  try {await import('../src/store.mjs')} finally {hooks.deregister()}
  assert.ok(graph.get('store.mjs')?.has('db/database.mjs'))
  const visited=new Set()
  function visit(file,parents) {
    assert.ok(!parents.includes(file),'Cycle: '+[...parents,file].join(' -> '))
    if(visited.has(file)) return
    visited.add(file)
    for(const target of graph.get(file)??[]) {
      const edge=file+' -> '+target
      assert.doesNotMatch(target,/^(?:host\/|chat\.mjs|server\.mjs|terminal\.mjs|rpc\.mjs|dialogue\.mjs|@modelcontextprotocol\/|node:(?:child_process|http|https|net|worker_threads)$)/,edge)
      if(file.startsWith('db/')) assert.match(target,/^(?:db\/|node:)/,edge)
      if(file.startsWith('core/')) assert.match(target,/^(?:core\/|node:crypto$|zod$)/,edge)
      if(file.startsWith('modules/')) assert.match(target,/^(?:core\/|modules\/|images\.mjs$|node:crypto$|zod$)/,edge)
      if(target.endsWith('.mjs')) visit(target,[...parents,file])
    }
  }
  visit('store.mjs',[])
  for(const name of ['core/catalog.mjs','modules/archive.mjs','modules/learning.mjs','modules/memory.mjs'])
    assert.ok(visited.has(name))
})

test('sequential SQL migrations have no orphan or duplicate version',async()=>{
  const {schemaVersion}=await import('../src/db/database.mjs')
  const files=readdirSync(new URL('db/',root)).filter(f=>f.endsWith('.sql')).sort()
  assert.deepEqual(files,Array.from({length:schemaVersion},(_,i)=>String(i+1).padStart(3,'0')+'.sql'))
})
