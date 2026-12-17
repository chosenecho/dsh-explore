import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { apply } from './index.mjs'

test('authenticated settings supports desktop forwarding and rejects cross-site writes', async t => {
  const root = mkdtempSync(join(tmpdir(), 'explore-http-'))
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
  const post = (body,headers={}) => fetch(url+'/explore/settings',{method:'POST',headers:{'Content-Type':'application/json','X-Explore-Settings':'1',...headers},body:JSON.stringify(body)})
  let res = await post({action:'list'})
  assert.equal(res.status,200,'desktop forwarded request has no browser origin headers')
  assert.deepEqual((await res.json()).profiles,[])
  res = await post({action:'create',name:'test-profile'})
  assert.equal(res.status,200)
  assert.equal((await res.json()).profiles[0].name,'test-profile')
  res = await post({action:'list'},{origin:url,'sec-fetch-site':'same-origin'})
  assert.equal(res.status,200)
  for(const headers of [{origin:'https://evil.example'},{'sec-fetch-site':'cross-site'},{origin:'null'},{'X-Explore-Settings':''}]) {
    res = await post({action:'create',name:'blocked'},headers)
    assert.equal(res.status,403)
  }
  res = await post({action:'list'})
  assert.equal((await res.json()).profiles.length,1)
})
