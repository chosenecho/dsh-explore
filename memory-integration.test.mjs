import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from './store.mjs'
import { createProfile, deleteNote } from './profiles.mjs'
import { saveSource, commitMemory, queryMemory, readMemory } from './memory-store.mjs'
import { apply } from './index.mjs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setMemoryStatus } from './memory-status.mjs'

test('two connections observe source deletion and derived memory invalidation', t => {
  const home = mkdtempSync(join(tmpdir(), 'explore-memory-integrated-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const dispose = []
  const ctx = { on(event, fn) { if (event === 'dispose') dispose.push(fn) } }
  t.after(() => {
    for (const close of dispose.reverse()) close()
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(home, { recursive: true, force: true })
  })
  const writer = connect(ctx), manager = connect(ctx)
  const p = createProfile(writer, 'isolated test')
  const other = createProfile(writer, 'other')
  const input = { profile:p.id, session:'one', source:'message-1', time:'2026-12-17T10:00:00Z', space:home, text:'我小时候学过八年钢琴' }
  const source = saveSource(writer, input)
  commitMemory(writer, input, { records:[{ ref:'piano', kind:'fact', claim:input.text, topics:['经历','能力'], evidence:[{note:source.notes[0].id,quote:input.text}] }], merges:[], corrections:[] }, {generation:p.generation})
  const memories = queryMemory(manager, {profile:p.id,query:'钢琴'})
  assert.equal(memories.length,1)
  assert.equal(readMemory(manager,{profile:other.id,id:memories[0].id}) ?? null,null)
  assert.ok(deleteNote(manager,p.id,source.notes[0].id))
  assert.equal(queryMemory(writer,{profile:p.id,query:'钢琴'}).length,0)
  assert.equal(readMemory(writer,{profile:p.id,id:memories[0].id}) ?? null,null)
})

test('settings manages archived memories, isolates profiles, clears stale status and pages raw evidence', async t => {
  const home=mkdtempSync(join(tmpdir(),'explore-settings-integrated-')),old=process.env.DSH_HOME,cleanup=[]
  process.env.DSH_HOME=home
  let route
  const ctx={on:(_,fn)=>cleanup.push(fn),effect:fn=>fn(),webServer:{register:r=>{route=r}}}
  const db=connect(ctx),p=createProfile(db,'owner'),other=createProfile(db,'other')
  const source={profile:p.id,session:'one',source:'seed',time:'2026-12-18T00:00:00Z',text:'我想学习木工'}
  const saved=saveSource(db,source)
  commitMemory(db,source,{records:[{ref:'wood',kind:'state',claim:source.text,topics:['可能性'],evidence:[{note:saved.notes[0].id,quote:source.text}]}]},{generation:p.generation})
  const id=queryMemory(db,{profile:p.id})[0].id
  apply(ctx)
  const server=createServer((req,res)=>{res.setHeader('Connection','close');return route.handler(req,res)})
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));for(const fn of cleanup.reverse())fn();if(old===undefined)delete process.env.DSH_HOME;else process.env.DSH_HOME=old;rmSync(home,{recursive:true,force:true})})
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const post=async(action,extra={})=>{const response=await fetch('http://127.0.0.1:'+server.address().port+'/explore/settings',{method:'POST',headers:{'Content-Type':'application/json','X-Explore-Settings':'1'},body:JSON.stringify({action,profileId:p.id,...extra})});assert.equal(response.status,200);return response.json()}
  assert.equal((await post('memory-read',{profileId:other.id,id})).memory,null)
  assert.equal((await post('memory-delete',{profileId:other.id,id})).memory,false)
  assert.equal((await post('memory-archive',{id})).memory,true)
  const found=(await post('memory-search',{query:'木工'})).memory
  assert.equal(found[0].archived,1)
  assert.equal(found[0].evidence,undefined,'search returns summaries, detail is explicit')
  assert.equal((await post('memory-read',{id})).memory.evidence[0].quote,source.text)
  setMemoryStatus(p.id,{generation:p.generation,state:'failed',message:'safe failure'})
  assert.equal((await post('memory-status')).status.state,'failed')
  db.prepare('UPDATE profiles SET generation=generation+1 WHERE id=?').run(p.id)
  assert.equal((await post('memory-status')).status,null,'external generation change clears stale status')
  assert.equal((await post('memory-delete',{id})).memory,true)
  assert.equal(db.prepare('SELECT quote FROM notes WHERE id=?').get(saved.notes[0].id).quote,source.text,'deleting derived entry preserves original')
  for(let i=0;i<35;i++)saveSource(db,{...source,source:'extra-'+i,text:'可分页原话 '+i})
  const first=await post('list',{sessionId:'one'}),next=await post('list',{sessionId:'one',before:first.notes.at(-1).id})
  assert.equal(first.notes.length,30);assert.equal(first.more,true);assert.ok(next.notes.length>0)
  assert.equal(new Set([...first.notes,...next.notes].map(n=>n.id)).size,36)
})
