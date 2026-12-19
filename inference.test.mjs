import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setEnabled } from './profiles.mjs'
import { createProfile } from './profiles.mjs'
import { connect } from './store.mjs'
import { candidates, update, instruction } from './inference.mjs'

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(),'explore-together-'))
  process.env.DSH_HOME = home
  const db = connect({on(_,dispose){ t.after(()=>{dispose();rmSync(home,{recursive:true})}) }})
  createProfile(db,'fixture')
  let i=0
  const send = (text,values={},opts={})=>{
    const input={space:'A',source:String(++i),time:new Date(i*1000).toISOString(),text,...opts.input}
    const answer=async()=>JSON.stringify({topic:'经历',quote:text,
      votes:Object.entries(values).map(([claim,delta])=>({topic:'身份',claim,delta}))})
    return update(db,input,opts.ask??answer,opts.active??(()=>true))
  }
  const scores = ()=>Object.fromEntries(candidates(db,'A').map(c=>[c.claim,c.weight]))
  return {db,send,scores}
}
test('profile-wide retrieval, weaker hypotheses and invalidation',async t=>{
 const {db,send}=fixture(t),profile=createProfile(db,'second')
 await send('我做了陶藝',{做陶藝:2},{input:{weak:true}})
 const rows=db.prepare('SELECT * FROM notes').all(), pid=rows[0].profile
 assert.equal(candidates(db,{profile:pid,space:'elsewhere',global:true})[0].weight,1)
 let active=true,resolve
 const job=update(db,{profile:pid,space:'A',source:'slow',time:new Date().toISOString(),text:'我是教师'},()=>new Promise(r=>resolve=()=>r(JSON.stringify({topic:'身份',votes:[['身份','老师',2]]}))),()=>active)
 await new Promise(r=>setImmediate(r));setEnabled(db,pid,false);active=false;resolve();await job
 assert.equal(candidates(db,{profile:pid,space:'elsewhere',global:true}).length,1)
})
test('multiple candidates, supporting evidence, contradictory evidence, deletion', async t=>{
  const {db,send,scores}=fixture(t)
  await send('早上八点上课',{大学生:1,高中生:1})
  await send('课余时间多',{大学生:1})
  assert.deepEqual(scores(),{大学生:2,高中生:1})
  await send('我的辅导员',{大学生:2,高中生:-1})
  assert.deepEqual(scores(),{大学生:4,高中生:0})
  await send('不是大学生了',{大学生:-4})
  assert.equal(scores().大学生,-2)
  db.exec('DELETE FROM notes WHERE id=4')
  assert.equal(scores().大学生,4)
  db.exec('DELETE FROM notes')
  assert.deepEqual(scores(),{})
  assert.deepEqual(candidates(db,'B'),[])
})
test('reject duplicate source, repeat, injected quote, bad weights and secrets',async t=>{
  const {send,scores}=fixture(t)
  await send('去上课了',{大学生:1,高中生:100})
  const fail={ask:()=>assert.fail('unexpected model call')}
  await send('去上课了',{},fail)
  await send('不同的内容',{},{...fail,input:{source:'1'}})
  await send('密码:123',{},fail)
  await send('不要记录这句话',{},fail)
  await send('其他',{},{ask:async()=>JSON.stringify({topic:'身份',quote:'虚构',votes:[]})})
  await assert.rejects(send('再试',{},{ask:async()=>'{'}))
  assert.deepEqual(scores(),{大学生:1})
})
test('late results are discarded after delete or disable',async t=>{
  const {db,send,scores}=fixture(t)
  await send('去上课了',{学生:1})
  const ask=async()=>{db.exec('DELETE FROM notes');return JSON.stringify({topic:'身份',quote:'后来'})}
  await send('后来',{},{ask})
  let active=true
  await send('再后来',{},{active:()=>active,ask:async()=>{active=false;return JSON.stringify({topic:'身份',quote:'再后来'})}})
  assert.equal(db.prepare('SELECT count(*) AS n FROM notes').get().n,0)
  assert.deepEqual(scores(),{})
})
test('weights capped, workspace isolation, decisive correction',async t=>{
  const {send,scores,db}=fixture(t)
  for(let i=0;i<8;i++) await send('线索'+i,{学生:2})
  assert.equal(scores().学生,5)
  await send('我是老师',{老师:2},{input:{space:'B'}})
  assert.deepEqual(scores(),{学生:5})
  assert.equal(candidates(db,'B')[0].claim,'老师')
  await send('已经毕业了',{学生:-4})
  assert.ok(scores().学生<0)
})

test('a state can return, even with exactly the same words; replay stays idempotent',async t=>{
  const {db,send,scores}=fixture(t)
  await send('我住校',{住校:4})
  await send('我搬出去了',{住校:-4,住校外:4})
  await send('我住校',{住校:4,住校外:-4})
  assert.deepEqual(scores(),{住校:2,住校外:-2})
  await send('我住校',{住校:4},{input:{time:'2027-05-01T00:00:00.000Z'}})
  assert.equal(scores().住校,2)
  assert.equal(db.prepare('SELECT count(*) AS n FROM notes').get().n,4)
  await send('旧消息',{}, {input:{source:'1'},ask:()=>assert.fail('replayed')})
})
test('compact output, fenced JSON, safe failure on truncated answer',async t=>{
  const {send,scores}=fixture(t)
  await send('周末参加排练',{}, {ask:async()=> '\x60\x60\x60json\n{"topic":"活动","votes":[["身份","演员",1],["身份","伴奏",1],],}\n\x60\x60\x60'})
  await assert.rejects(send('排练结束',{}, {ask:async()=>'{"topic":"活动","votes":[["身份","演员",-4]'}))
  assert.deepEqual(scores(),{演员:1,伴奏:1})
})

test('creative expression supports interest without asserting story facts', async t=>{
  const {send,scores}=fixture(t)
  await send('小说里，父亲总在门口等我。',{写作:1,家庭关系:1})
  await send('我又写了一篇关于父亲沉默的文章。',{写作:1,家庭关系:1})
  assert.deepEqual(scores(),{写作:2,家庭关系:2})
})

test('a creative message containing dialogue remains usable as one source', async t=>{
  const {send,scores}=fixture(t)
  await send('我写道：“父亲没有说话。”',{表达偏好:1}, {ask:async()=>JSON.stringify({topic:'兴趣',quote:'我写道：“父亲没有说话。”',votes:[['兴趣','表达偏好',1]]})})
  assert.equal(scores().表达偏好,1)
})

test('independent creative choices accumulate; older repeated quote does not; correction reverses',async t=>{
  const {send,scores}=fixture(t)
  await send('我写了一篇老街拆迁的故事',{城市变迁:1,怀旧叙事:1})
  await send('另一篇写搬家后居民的生活',{城市变迁:1,怀旧叙事:1})
  await send('我写了一篇老街拆迁的故事',{城市变迁:1,怀旧叙事:1},
    {input:{time:'1970-01-03T00:00:00.000Z'}})
  assert.deepEqual(scores(),{城市变迁:2,怀旧叙事:2})
  await send('我关心搬走的人怎么生活，对怀旧没兴趣',{城市变迁:2,怀旧叙事:-4})
  assert.deepEqual(scores(),{城市变迁:4,怀旧叙事:-2})
})

test('verbatim creative excerpt is accepted without requiring the whole work',async t=>{
  const {send,scores}=fixture(t)
  const quote='他说：“老街拆了。”'
  await send('我写的新段落：'+quote,{},{ask:async()=>JSON.stringify({topic:'兴趣',quote,
    votes:[['兴趣','城市变迁',1]]})})
  assert.equal(scores().城市变迁,1)
  assert.ok(instruction.includes('创作、想象和引用'))
  assert.ok(instruction.includes('AI 生成内容本身不独立加权'))
})

test('backend compact activity rows preserve values and call analysis once',async t=>{
  const {db,send}=fixture(t)
  const {id}=createProfile(db,'activity fixture')
  const time='2026-12-17T08:30:00.123Z', space='A'
  const note=db.prepare('INSERT INTO notes(profile,space,topic,quote,time,source) VALUES(?,?,?,?,?,?)')
    .run(id,space,'活动','本轮活动进展','2026-12-17T08:00:00.000Z','prior').lastInsertRowid
  const activity=db.prepare('INSERT INTO activities(profile,space,title) VALUES(?,?,?)').run(id,space,'城市采访').lastInsertRowid
  db.prepare('INSERT INTO activity_events(note,activity,progress) VALUES(?,?,?)').run(note,activity,'完成第一次采访')
  let calls=0, payload, activitiesText
  await send('今天继续采访',{}, {input:{profile:id,space,global:true,time},ask:async raw=>{
    calls++; payload=JSON.parse(raw); activitiesText=raw
    return JSON.stringify({topic:'活动',quote:'今天继续采访',votes:[]})
  }})
  assert.equal(calls,1)
  assert.deepEqual(payload.activities,[{id:activity,title:'城市采访',space,time:'2026-12-17T08:00:00.000Z',progress:'完成第一次采访'}])
  assert.equal(activitiesText,JSON.stringify({time,text:'今天继续采访',prior:[],activities:payload.activities}))
  assert.equal(payload.time,time)
  assert.equal(payload.text,'今天继续采访')
})
