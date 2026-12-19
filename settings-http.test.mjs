import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { apply } from './index.mjs'

test('authenticated settings supports desktop forwarding and rejects cross-site writes', async t => {
  const root = mkdtempSync(join(tmpdir(), 'explore-together-http-'))
  const old = process.env.DSH_HOME
  process.env.DSH_HOME = root
  let route, dispose
  const server = createServer((req,res) => route.handler(req,res))
  t.after(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    dispose?.()
    if(old === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = old
    rmSync(root,{recursive:true,force:true})
  })
  apply({on:(_,fn)=>{dispose=fn},effect:fn=>fn(),webServer:{register:r=>{route=r}}})
  assert.equal(route.auth,'required')
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const url = 'http://127.0.0.1:'+server.address().port
  const post = (body,headers={}) => fetch(url+'/explore-together/settings',{method:'POST',headers:{'Content-Type':'application/json','X-Explore-Together-Settings':'1',...headers},body:JSON.stringify(body)})
  let res = await post({action:'list'})
  assert.equal(res.status,200,'desktop forwarded request has no browser origin headers')
  let body = await res.json()
  // apply() provisions the enabled default profile on first activation.
  assert.equal(body.profile.name,'我的记忆')
  assert.equal(body.current.name,'我的记忆')
  assert.equal(body.enabled,true)
  assert.deepEqual(body.profiles.map(profile=>profile.name),['我的记忆'])
  res = await post({action:'create',name:'test-profile'})
  assert.equal(res.status,200)
  body = await res.json()
  assert.equal(body.profile.name,'test-profile')
  assert.deepEqual(body.profiles.map(profile=>profile.name),['我的记忆','test-profile'])
  res = await post({action:'list'},{origin:url,'sec-fetch-site':'same-origin'})
  assert.equal(res.status,200)
  for(const headers of [{origin:'https://evil.example'},{'sec-fetch-site':'cross-site'},{origin:'null'},{'X-Explore-Together-Settings':''}]) {
    res = await post({action:'create',name:'blocked'},headers)
    assert.equal(res.status,403)
  }
  res = await post({action:'list'})
  body = await res.json()
  assert.deepEqual(body.profiles.map(profile=>profile.name),['我的记忆','test-profile'])
})
