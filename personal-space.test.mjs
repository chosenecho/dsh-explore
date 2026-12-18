import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'

import { connect } from './store.mjs'
import { createProfile } from './profiles.mjs'
import { saveSource, commitMemory, readMemory, archiveMemory } from './memory-store.mjs'
import { apply } from './index.mjs'
import {
  personalSpace,
  readActivity,
  readPersonalMemory,
  searchPersonalSpace,
} from './personal-space.mjs'

function fixture(t,{profiles=true,manualCleanup=false}={}) {
  const root=mkdtempSync(join(tmpdir(),'explore-space-'))
  const previous=process.env.DSH_HOME
  process.env.DSH_HOME=root
  let close
  const db=connect({on(_,fn){close=fn}})
  const cleanup=()=>{
    close()
    if(previous===undefined)delete process.env.DSH_HOME
    else process.env.DSH_HOME=previous
    rmSync(root,{recursive:true,force:true})
  }
  if(!manualCleanup)t.after(cleanup)
  const one=profiles?createProfile(db,'木作'):null
  const two=profiles?createProfile(db,'另一个档案'):null
  const save=(profile,source,text,time,session='session-'+profile.id)=>{
    const saved=saveSource(db,{profile:profile.id,session,source,text,space:'work',time})
    return {...saved,text:saved.notes[0].text}
  }
  const remember=(saved,template)=>commitMemory(db,saved,{records:[{
    ...template,
    evidence:[{note:saved.notes[0].id,quote:saved.text}],
  }]},{generation:saved.generation})
  return {root,db,one,two,save,remember,cleanup}
}

function addActivity(db,profile,note,title,progress,extra={}) {
  let id=extra.id
  const space=extra.space??'work'
  if(id===undefined) {
    db.prepare('INSERT INTO activities(profile,space,title) VALUES(?,?,?)').run(profile.id,space,title)
    id=Number(db.prepare('SELECT id FROM activities WHERE profile=? AND space=? AND title=?').get(profile.id,space,title).id)
  }
  db.prepare(`INSERT INTO activity_events(note,activity,progress,decision,question,file,related,reason)
    VALUES(?,?,?,?,?,?,?,?)`).run(note,id,progress,extra.decision??null,extra.question??null,
    extra.file??null,extra.related??null,extra.reason??null)
  return id
}

test('personal space stays profile-scoped, keeps archived memories, and reports evidence spans and true totals', t=>{
  const {db,one,two,save,remember}=fixture(t)
  const first=save(one,'wood-1','我周末做木工','2026-01-01T00:00:00.000Z')
  const wood=remember(first,{kind:'hypothesis',claim:'对木工有兴趣',topics:['兴趣'],judgment:'weak_support'}).ids[0]
  const second=save(one,'wood-2','我又做了一张木桌','2026-01-05T00:00:00.000Z')
  commitMemory(db,second,{records:[{
    id:wood,kind:'hypothesis',claim:'对木工有兴趣',topics:['兴趣'],judgment:'strong_support',
    evidence:[{note:second.notes[0].id,quote:second.text}],
  }]},{versions:{[wood]:readMemory(db,{profile:one.id,id:wood}).version}})
  const reading=save(one,'reading','我喜欢安静地读书','2026-01-06T00:00:00.000Z')
  const archived=remember(reading,{kind:'state',claim:'喜欢安静阅读',topics:['兴趣']}).ids[0]
  archiveMemory(db,{profile:one.id,id:archived,archived:true})
  const other=save(two,'private','这是另一个档案的独有内容','2026-01-07T00:00:00.000Z')
  remember(other,{kind:'fact',claim:'另一个档案的秘密',topics:['身份']})

  const activityNote=save(one,'birds-1','我在河边观察白鹭','2026-01-08T00:00:00.000Z')
  const activity=addActivity(db,one,activityNote.notes[0].id,'观察白鹭','记录到两只白鹭',{
    question:'停留多久',file:'notes.md',
  })
  db.prepare('INSERT INTO activities(profile,space,title) VALUES(?,?,?)').run(one.id,'work','绘制观察图')
  const related=Number(db.prepare("SELECT id FROM activities WHERE title='绘制观察图'").get().id)
  const secondNote=save(one,'birds-2','我又去了一次，停留时间还不确定','2026-01-09T00:00:00.000Z')
  addActivity(db,one,secondNote.notes[0].id,'观察白鹭','再次确认了地点',{
    id:activity,question:'停留多久',related,reason:'同一次观察',
  })
  const relatedNote=save(one,'map-1','我根据观察画了地图','2026-01-10T00:00:00.000Z')
  addActivity(db,one,relatedNote.notes[0].id,'绘制观察图','完成第一版',{id:related,related:activity,reason:'根据观察'})

  const snapshot=personalSpace(db,{profile:one.id})
  assert.equal(snapshot.profile.name,'木作')
  assert.deepEqual(new Set(snapshot.records.map(record=>record.id)),new Set([wood,archived]))
  assert.ok(snapshot.records.find(record=>record.id===archived).archived)
  assert.equal(snapshot.records.some(record=>record.claim==='另一个档案的秘密'),false)
  const woodView=snapshot.records.find(record=>record.id===wood)
  assert.equal(woodView.evidenceCount,2)
  assert.equal(woodView.firstEvidence,first.time)
  assert.equal(woodView.lastEvidence,second.time)
  assert.equal(snapshot.counts.records,2)
  assert.equal(snapshot.counts.activities,2)
  assert.equal(snapshot.counts.notes,6)
  const bird=snapshot.activities.find(activity=>activity.title==='观察白鹭')
  assert.equal(bird.progress,'再次确认了地点')
  assert.equal(bird.question,'停留多久')
  assert.equal(bird.relatedTitle,'绘制观察图')
  assert.equal(personalSpace(db,{profile:999999}),null)
})

test('detail readers attach source judgments and correction quotes, enforce ownership, and page old activity events', t=>{
  const {db,one,two,save,remember}=fixture(t)
  const oldSource=save(one,'old-home','我以前住在杭州','2026-02-01T00:00:00.000Z')
  const old=remember(oldSource,{kind:'state',claim:'曾经住在杭州',topics:['经历']}).ids[0]
  const newSource=save(one,'new-home','现在住在苏州','2026-02-02T00:00:00.000Z')
  const current=remember(newSource,{kind:'state',claim:'现在住在苏州',topics:['经历']}).ids[0]
  const correctionSource=save(one,'move','我已经搬到苏州了','2026-02-03T00:00:00.000Z')
  const correction=Number(db.prepare(`INSERT INTO memory_corrections(profile,from_record,to_record,relation)
    VALUES(?,?,?,'correction')`).run(one.id,old,current).lastInsertRowid)
  db.prepare('INSERT INTO memory_correction_evidence(correction,note,start,end) VALUES(?,?,?,?)')
    .run(correction,correctionSource.notes[0].id,0,correctionSource.text.length)

  const memory=readPersonalMemory(db,{profile:one.id,id:old})
  assert.equal(memory.evidence[0].judgment,'related')
  assert.equal(memory.corrections[0].evidence[0].quote,'我已经搬到苏州了')
  assert.equal(memory.corrections[0].evidence[0].time,correctionSource.time)
  assert.equal(readPersonalMemory(db,{profile:two.id,id:old}),null)

  const notes=[]
  for(let i=1;i<=13;i++) {
    notes.push(save(one,'step-'+i,'活动进展 '+i,new Date(Date.UTC(2026,2,i)).toISOString()))
  }
  const activity=addActivity(db,one,notes[0].notes[0].id,'整理记录','进展 1')
  for(let i=1;i<notes.length;i++) {
    addActivity(db,one,notes[i].notes[0].id,'整理记录','进展 '+(i+1),i===12?{
      id:activity,file:'records.md',question:'还需要核对哪一页',
    }:{id:activity})
  }
  const first=readActivity(db,{profile:one.id,id:activity})
  assert.equal(first.events.length,12)
  assert.ok(first.before)
  assert.equal(first.events[0].file,'records.md')
  assert.equal(first.events[0].available,false)
  assert.equal(readActivity(db,{profile:one.id,id:activity,before:first.before}).events.length,1)
  assert.equal(readActivity(db,{profile:two.id,id:activity}),null)
})

test('whole-profile search reaches old notes, archived memories, and activities without crossing profiles', t=>{
  const {db,one,two,save,remember}=fixture(t)
  const oldNote=save(one,'oldest','很旧的灯塔记录','2026-03-01T00:00:00.000Z')
  for(let i=1;i<105;i++) {
    save(one,'ordinary-'+i,'普通记录 '+i,new Date(Date.UTC(2026,2,1,0,i)).toISOString())
  }
  const archivedSource=save(one,'archived','我喜欢拍灯塔','2026-03-02T00:00:00.000Z')
  const archived=remember(archivedSource,{kind:'state',claim:'喜欢灯塔摄影',topics:['兴趣']}).ids[0]
  archiveMemory(db,{profile:one.id,id:archived,archived:true})
  const activitySource=save(one,'activity','我画了灯塔地图','2026-03-03T00:00:00.000Z')
  addActivity(db,one,activitySource.notes[0].id,'绘制灯塔','完成草图')
  const otherSource=save(two,'other-light','另一个档案的灯塔','2026-03-04T00:00:00.000Z')
  remember(otherSource,{kind:'fact',claim:'其他灯塔',topics:['经历']})

  const snapshot=personalSpace(db,{profile:one.id})
  assert.equal(snapshot.notes.length,100)
  assert.equal(snapshot.notes.some(note=>note.id===oldNote.notes[0].id),false)
  assert.equal(snapshot.counts.notes,107)

  const found=searchPersonalSpace(db,{profile:one.id,query:'灯塔'})
  assert.ok(found.records.some(record=>record.id===archived&&record.archived))
  assert.ok(found.activities.some(activity=>activity.title==='绘制灯塔'))
  assert.ok(found.notes.some(note=>note.id===oldNote.notes[0].id))
  assert.equal(found.records.some(record=>record.claim==='其他灯塔'),false)
  assert.equal(found.notes.some(note=>note.quote==='另一个档案的灯塔'),false)
  assert.deepEqual(searchPersonalSpace(db,{profile:one.id,query:'  '}),{
    records:[],activities:[],notes:[],more:{records:false,activities:false,notes:false},
  })
})

test('HTTP space actions handle onboarding, boundaries, cross-profile reads, and full-profile search', async t=>{
  const {db,save,remember,cleanup}=fixture(t,{profiles:false,manualCleanup:true})
  let route,dispose
  apply({on(_,fn){dispose=fn},effect:fn=>fn(),webServer:{register:value=>{route=value}}})
  const server=createServer((req,res)=>{res.setHeader('Connection','close');route.handler(req,res)})
  t.after(async()=>{
    server.closeAllConnections()
    await new Promise(resolve=>server.close(resolve))
    dispose?.()
    cleanup()
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const url='http://127.0.0.1:'+server.address().port
  const post=async(action,extra={})=>{
    const response=await fetch(url+'/explore/settings',{
      method:'POST',
      headers:{'Content-Type':'application/json','X-Explore-Settings':'1'},
      body:JSON.stringify({action,...extra}),
    })
    const text=await response.text()
    return {status:response.status,body:text?JSON.parse(text):null}
  }

  let result=await post('space')
  assert.equal(result.status,200)
  assert.equal(result.body.profile,null)
  assert.deepEqual(result.body.profiles,[])
  assert.deepEqual(result.body.records,[])

  result=await post('create',{name:'网页档案'})
  assert.equal(result.status,200)
  const profile=result.body.profile
  const saved=save(profile,'http-note','我在整理灯塔照片','2026-04-01T00:00:00.000Z')
  const memory=remember(saved,{kind:'fact',claim:'正在整理灯塔照片',topics:['活动']}).ids[0]
  const activity=addActivity(db,profile,saved.notes[0].id,'整理照片','完成第一批')

  result=await post('space',{profileId:profile.id})
  assert.equal(result.status,200)
  assert.equal(result.body.records.length,1)
  assert.equal(result.body.activities.length,1)
  assert.equal(result.body.counts.notes,1)

  const other=(await post('create',{name:'隔离档案'})).body.profile
  result=await post('activity-read',{profileId:other.id,id:activity})
  assert.equal(result.status,200)
  assert.equal(result.body.activity,null)
  result=await post('space-search',{profileId:other.id,query:'灯塔'})
  assert.equal(result.status,200)
  assert.equal(result.body.records.length,0)
  assert.equal(result.body.activities.length,0)
  assert.equal(result.body.notes.length,0)
  result=await post('space-search',{profileId:profile.id,query:'灯塔'})
  assert.equal(result.status,200)
  assert.equal(result.body.records[0].id,memory)
  assert.equal(result.body.activities[0].id,activity)
  assert.equal((await post('space',{profileId:999999})).status,400)
  assert.equal((await post('space-search',{profileId:profile.id,query:'x'.repeat(201)})).status,400)
})
