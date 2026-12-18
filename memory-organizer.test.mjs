import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from './store.mjs'
import { createProfile,deleteNote } from './profiles.mjs'
import { queryMemory,isSourceProcessed,saveSource,commitMemory } from './memory-store.mjs'
import { organizeMemory,memoryBlocks } from './memory-organizer.mjs'

function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'organizer-')), previous=process.env.DSH_HOME
  process.env.DSH_HOME=root
  let close
  const db=connect({on(_,fn){close=fn}})
  t.after(()=>{close(); if(previous===undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME=previous; rmSync(root,{recursive:true,force:true})})
  const profile=createProfile(db,'test').id
  const input={profile,session:'s',source:'one',space:'A',time:'2026-12-17T01:00:00Z',text:'小时候学过钢琴，现在想学作曲'}
  return {db,input}
}
const empty=()=>JSON.stringify({records:[],judgments:[],merges:[],corrections:[]})
function result(payload) {
  const p=JSON.parse(payload),n=p.sources[0], evidence=[{note:n.id,quote:n.text}]
  return JSON.stringify({records:[{ref:'p',kind:'fact',claim:'小时候学过钢琴',topics:['经历'],evidence},{ref:'h',kind:'hypothesis',claim:'对音乐有兴趣',topics:['兴趣'],evidence}],judgments:[{target:'h',judgment:'weak_support',evidence}],merges:[],corrections:[]})
}
test('single request proposes then judges multiple memories and duplicate source never calls again',async t=>{
  const {db,input}=fixture(t); let calls=0
  const answer=async p=>{calls++;return result(p)}
  assert.equal((await organizeMemory(db,input,answer)).status,'processed')
  assert.equal(queryMemory(db,{profile:input.profile}).length,2)
  assert.equal(queryMemory(db,{profile:input.profile,kind:'hypothesis'})[0].score,1)
  assert.equal((await organizeMemory(db,input,answer)).status,'duplicate')
  assert.equal(calls,1)
})
test('same organizing response records a concrete activity with its source quote',async t=>{
  const {db,input}=fixture(t)
  const result=await organizeMemory(db,{...input,text:'我今天完成了木椅的第一版，椅背角度还没决定。'},async payload=>{
    const source=JSON.parse(payload).sources[0]
    return JSON.stringify({records:[],judgments:[],merges:[],corrections:[],activity:{title:'制作木椅',progress:'完成第一版',question:'椅背角度还没决定',note:source.id,quote:source.text}})
  })
  assert.equal(result.status,'processed')
  assert.equal(db.prepare('SELECT progress,question FROM activity_events').get().progress,'完成第一版')
  assert.equal(db.prepare('SELECT progress,question FROM activity_events').get().question,'椅背角度还没决定')
  assert.equal(db.prepare('SELECT n.quote FROM activity_events e JOIN notes n ON n.id=e.note').get().quote,'我今天完成了木椅的第一版，椅背角度还没决定。')
})
function activityAnswer(fields) {
  return payload=>{
    const [n]=JSON.parse(payload).sources
    return JSON.stringify({...JSON.parse(empty()),activity:{note:n.id,quote:n.text,...fields}})
  }
}
test('a related project keeps its own history and a continuation updates only its target',async t=>{
  const {db,input}=fixture(t)
  await organizeMemory(db,{...input,text:'我拍到了白鹭，地点是否固定还不知道。'},activityAnswer({title:'观察白鹭',progress:'拍到白鹭',question:'地点是否固定'}))
  const first=db.prepare('SELECT id FROM activities').get().id
  await organizeMemory(db,{...input,source:'map',text:'我根据白鹭观察记录画好了地图。'},activityAnswer({title:'绘地图',progress:'画好地图',related:first,reason:'根据白鹭观察记录'}))
  const links=db.prepare('SELECT a.title,e.related,e.reason FROM activity_events e JOIN activities a ON a.id=e.activity ORDER BY note').all()
  assert.deepEqual(links.map(x=>[x.title,x.related,x.reason]),[['观察白鹭',null,null],['绘地图',first,'根据白鹭观察记录']])
  const next={...input,session:'later',source:'return',text:'我在同一地点再次拍到白鹭，接下来想确认停留时长。'}
  const reply=activityAnswer({id:first,progress:'同一地点再次拍到',question:'停留时长'})
  await organizeMemory(db,next,reply)
  assert.equal((await organizeMemory(db,next,reply)).status,'duplicate')
  assert.deepEqual(db.prepare('SELECT question FROM activity_events WHERE activity=? ORDER BY note').all(first).map(e=>e.question),['地点是否固定','停留时长'])
})
test('activity insertion failure rolls back derived memory, event, title and success marker',async t=>{
  const {db,input}=fixture(t)
  db.exec("CREATE TRIGGER inject_failure BEFORE INSERT ON activity_events BEGIN SELECT RAISE(ABORT,'disk fault'); END")
  const activity=activityAnswer({title:'学琴',progress:'学过钢琴'})
  const answer=p=>JSON.stringify({...JSON.parse(result(p)),activity:JSON.parse(activity(p)).activity})
  await assert.rejects(organizeMemory(db,input,answer),/disk fault/)
  assert.equal(isSourceProcessed(db,input),false)
  for(const table of ['activities','activity_events','memory_records']) assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0)
  db.exec('DROP TRIGGER inject_failure')
  assert.equal((await organizeMemory(db,input,answer)).status,'duplicate')
  await organizeMemory(db,{...input,source:'fresh'},answer)
  assert.equal(db.prepare('SELECT count(*) n FROM activity_events').get().n,1)
})
test('activity evidence is remapped to only the approved part of an uncertain message',async t=>{
  const {db,input}=fixture(t)
  const quote='我画好了河岸地图。',text='是否保存这段我还没想好。'+quote
  for(const valid of [false,true]) {
    const job=organizeMemory(db,{...input,text,source:String(valid)},payload=>{
      const {id:note}=JSON.parse(payload).sources[0]
      return JSON.stringify({...JSON.parse(empty()),saveScopes:[{note,start:text.indexOf(quote),end:text.length}],
        activity:{title:'画地图',progress:'完成地图',note,quote:valid?quote:text}})
    })
    if(valid) await job
    else await assert.rejects(job,/authorized/)
  }
  assert.deepEqual(db.prepare('SELECT quote FROM notes').all().map(r=>r.quote),[quote])
  assert.equal(db.prepare('SELECT quote FROM notes n JOIN activity_events e ON e.note=n.id').get().quote,quote)
})
test('activity relation candidates stay within the source workspace',async t=>{
  const {db,input}=fixture(t)
  const first=await organizeMemory(db,{...input,source:'first',text:'我开始整理旧照片。'},async payload=>{
    const source=JSON.parse(payload).sources[0]
    return JSON.stringify({records:[],judgments:[],merges:[],corrections:[],activity:{title:'整理旧照片',progress:'开始整理',note:source.id,quote:source.text}})
  })
  assert.equal(first.status,'processed')
  const id=db.prepare('SELECT id FROM activities').get().id
  for(const key of ['related','id']) {
    await assert.rejects(organizeMemory(db,{...input,source:key,space:'B'},activityAnswer({title:'写说明',progress:'起草',[key]:id})),/invalid .*activity/)
  }
  await organizeMemory(db,{...input,source:'second',space:'B',text:'我开始写照片说明。'},async payload=>{
    assert.deepEqual(JSON.parse(payload).activities,[])
    return JSON.stringify({records:[],judgments:[],merges:[],corrections:[]})
  })
})
for (const extra of [false,true]) test('non-hypotheses stay unscored with '+(extra?'redundant confirmation':'empty judgments'),async t=>{
  const {db,input}=fixture(t)
  await organizeMemory(db,input,async payload=>{
    const n=JSON.parse(payload).sources[0], evidence=[{note:n.id,quote:n.text}]
    const records=['fact','state','activity'].map(kind=>({kind,ref:kind,claim:n.text,topics:['经历'],evidence}))
    const judgments=extra?records.map(r=>({target:r.ref,judgment:'confirm',evidence})):[]
    return JSON.stringify({records,judgments,merges:[],corrections:[]})
  })
  assert.equal(db.prepare("SELECT count(*) n FROM memory_records JOIN memory_evidence ON record=id WHERE score=0 AND judgment='related'").get().n,3)
})
test('non-hypothesis denials and invented confirmation evidence reject the whole batch',async t=>{
  const {db,input}=fixture(t)
  for(const judgment of ['deny','confirm']) {
    await assert.rejects(organizeMemory(db,{...input,source:judgment},async payload=>{
      const r=JSON.parse(result(payload))
      r.judgments.push({target:'p',judgment,evidence:judgment==='deny'?r.records[0].evidence:[{note:999,quote:'虚构'}]})
      return JSON.stringify(r)
    }),/Memory organizer/)
  }
  assert.equal(queryMemory(db,{profile:input.profile}).length,0)
})
test('empty output is successfully deduplicated',async t=>{
  const {db,input}=fixture(t)
  await organizeMemory(db,input,async()=>empty())
  assert.ok(isSourceProcessed(db,input))
})
test('bad JSON, unknown source, missing judgment, and duplicate judgment roll back all results',async t=>{
  for(const variant of ['json','source','missing','duplicate']) {
    const {db,input}=fixture(t)
    await assert.rejects(organizeMemory(db,input,async p=>{
      if(variant==='json') return 'Here is '+result(p)
      const r=JSON.parse(result(p))
      if(variant==='source') r.records[1].evidence[0].note=999999
      if(variant==='missing') r.judgments=[]
      if(variant==='duplicate') r.judgments.push(r.judgments[0])
      return JSON.stringify(r)
    }))
    assert.equal(queryMemory(db,{profile:input.profile}).length,0)
    assert.equal(isSourceProcessed(db,input),false)
    assert.ok(db.prepare('SELECT count(*) AS n FROM notes').get().n>0)
  }
})
test('mixed credentials excluded with original positions while sensitive subjects remain allowed',async t=>{
  const {db,input}=fixture(t)
  const text='我在治疗抑郁症，密码是 abc123，我想学作曲。我周末有空'
  const blocks=memoryBlocks({blocks:[{type:'image',url:'x'},{type:'text',text}]})
  assert.ok(blocks.some(b=>b.text.includes('治疗抑郁症')))
  assert.ok(blocks.some(b=>b.text.includes('周末有空')))
  assert.ok(!blocks.some(b=>b.text.includes('我在治疗抑郁症，我不想记住这段，我想学作曲')))
  for(const b of blocks) {assert.equal(b.block,1);assert.equal(text.slice(b.start,b.start+b.text.length),b.text);assert.doesNotMatch(b.text,/abc123|收入/)}
  await organizeMemory(db,{...input,text,context:[{role:'user',text:'密码是 secret，我学钢琴'}]},async p=>{
    assert.doesNotMatch(p,/abc123|secret|收入/)
    return empty()
  })
})
test('a question in the previous sentence does not override a request to remember',()=>{
  const text='我想确认白鹭是不是固定在这里活动。请记下今天的观察。'
  assert.equal(memoryBlocks({text})[0]?.text,text)
  for(const refusal of ['不要记录','请不要把这次观察保存下来','我不想让你记住这些','别记下','请勿记录']) {
    assert.deepEqual(memoryBlocks({text:text+refusal}),[])
  }
})
test('refusal conservatively excludes the whole message including later sentences and blocks',()=>{
  const text='我不想让你记住我的密码，我喜欢钢琴。然后我想学作曲。'
  const safe=memoryBlocks({text})
  assert.deepEqual(safe,[])
  assert.deepEqual(memoryBlocks({blocks:[{type:'text',text:'以下别记住。'},{type:'text',text:'我有抑郁症。我想学钢琴。'}]}),[])
  assert.deepEqual(memoryBlocks({text:'不要记住，我有抑郁症。'}),[])
})
test('credentials split over lines or text blocks cannot leak into saved text or model context',async t=>{
  const {db,input}=fixture(t)
  for (const blocks of [[{text:'密码是\nabc123。我喜欢钢琴'}],[{text:'api_key:'},{text:'supersecretvalue。我喜欢钢琴'}],[{text:'-----BEGIN PRIVATE KEY-----'},{text:'privatekeybody'},{text:'-----END PRIVATE KEY-----'}]]) {
    const safe=memoryBlocks({blocks})
    assert.doesNotMatch(JSON.stringify(safe),/abc123|supersecretvalue|privatekeybody/)
  }
  await organizeMemory(db,{...input,blocks:[{text:'密码是'},{text:'abc123。我喜欢钢琴'}],context:[{role:'user',blocks:[{text:'api_key:'},{text:'supersecretvalue'}]}]},async p=>{
    assert.doesNotMatch(p,/abc123|supersecretvalue/)
    assert.match(p,/我喜欢钢琴/)
    return empty()
  })
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT quote FROM notes').all()),/abc123|supersecretvalue/)
})
test('evidence offsets beyond the source end reject the complete result',async t=>{
  const {db,input}=fixture(t)
  await assert.rejects(organizeMemory(db,input,async p=>{
    const r=JSON.parse(result(p)),n=JSON.parse(p).sources[0]
    r.records[0].evidence=[{note:n.id,quote:n.text,start:0,end:n.text.length+1}]
    return JSON.stringify(r)
  }),/invalid evidence range/)
  assert.equal(queryMemory(db,{profile:input.profile}).length,0)
  assert.equal(isSourceProcessed(db,input),false)
})
test('judgment-only updates preserve another subjects identity and temporal bounds',async t=>{
  const {db,input}=fixture(t)
  const source=saveSource(db,{...input,source:'old',text:'爸爸小时候喜欢钢琴'})
  const out=commitMemory(db,source,{records:[{ref:'a',kind:'hypothesis',subject:'爸爸',validFrom:'1990',validTo:'2000',claim:'爸爸小时候对钢琴有兴趣',topics:['兴趣'],judgment:'weak_support',evidence:[{note:source.notes[0].id,quote:source.notes[0].text}]}],merges:[],corrections:[]})
  await organizeMemory(db,{...input,requiredIds:out.ids},async p=>{
    const n=JSON.parse(p).sources[0]
    return JSON.stringify({records:[],judgments:[{target:out.ids[0],judgment:'related',evidence:[{note:n.id,quote:n.text}]}],merges:[],corrections:[]})
  })
  const old=db.prepare('SELECT * FROM memory_records WHERE id=?').get(out.ids[0])
  assert.equal(old.subject,'爸爸')
  assert.equal(old.valid_from,'1990')
  assert.equal(old.valid_to,'2000')
})
test('refused message never calls organizer or persists text or enters context',async t=>{
  const {db,input}=fixture(t);let calls=0
  await organizeMemory(db,{...input,blocks:[{type:'text',text:'以下别记住。'},{type:'text',text:'我有抑郁症。'}]},async()=>{calls++;return empty()})
  assert.equal(calls,0)
  assert.equal(db.prepare('SELECT count(*) AS n FROM notes').get().n,0)
  await organizeMemory(db,{...input,source:'second',context:[{role:'user',blocks:[{type:'text',text:'不要记住'},{type:'text',text:'我有抑郁症。'}]}]},async p=>{
    assert.doesNotMatch(p,/我有抑郁症/)
    return empty()
  })
})
test('candidate selection is relevant, reports incomplete coverage and preserves explicit correction closure',async t=>{
  const {db,input}=fixture(t)
  const priorSource=saveSource(db,{...input,source:'old',text:'小时候学钢琴'})
  const one=commitMemory(db,priorSource,{records:[{ref:'a',kind:'hypothesis',claim:'对钢琴有兴趣',topics:['兴趣'],judgment:'weak_support',evidence:[{note:priorSource.notes[0].id,quote:'小时候学钢琴'}]}],merges:[],corrections:[]})
  const priorSource2=saveSource(db,{...input,source:'old2',text:'现在不喜欢钢琴'})
  const two=commitMemory(db,priorSource2,{records:[{ref:'b',kind:'state',claim:'现在不喜欢钢琴',topics:['兴趣'],evidence:[{note:priorSource2.notes[0].id,quote:'现在不喜欢钢琴'}]}],merges:[],corrections:[]})
  db.prepare('INSERT INTO memory_corrections(profile,from_record,to_record,relation) VALUES(?,?,?,?)').run(input.profile,two.ids[0],one.ids[0],'correction')
  await organizeMemory(db,{...input,requiredIds:[two.ids[0]]},async p=>{
    const data=JSON.parse(p)
    assert.deepEqual(new Set(data.prior.map(r=>r.id)),new Set([one.ids[0],two.ids[0]]))
    assert.equal(data.coverage.completeHistory,false)
    assert.equal(data.coverage.budgetUnit,'characters; rough token proxy, not host usage')
    return empty()
  })
})
test('long multiblock messages keep full original text without business item cap',async t=>{
  const {db,input}=fixture(t),long='我喜欢钢琴。'.repeat(700)
  await organizeMemory(db,{...input,blocks:[{type:'text',text:long},{type:'text',text:'也想作曲'}]},async p=>{
    const data=JSON.parse(p)
    assert.equal(data.sources[0].text,long)
    assert.equal(data.sources[1].text,'也想作曲')
    return empty()
  })
})
test('configured required input and output budgets fail explicitly with no retry or success marker',async t=>{
  const {db,input}=fixture(t);let calls=0
  await assert.rejects(organizeMemory(db,{...input,budget:{maxInputChars:10}},async()=>{calls++;return empty()}),/budget/)
  assert.equal(calls,0)
  const second={...input,source:'second'}
  await assert.rejects(organizeMemory(db,{...second,budget:{maxOutputChars:10}},async()=>{calls++;return empty()}),/budget/)
  assert.equal(calls,1);assert.equal(isSourceProcessed(db,second),false)
  assert.equal((await organizeMemory(db,second,async()=>{calls++;return empty()})).status,'duplicate')
  assert.equal(calls,1)
})
test('generation invalidation and foreign session context cannot commit',async t=>{
  const {db,input}=fixture(t)
  assert.equal((await organizeMemory(db,input,async p=>{db.prepare('UPDATE profiles SET generation=generation+1 WHERE id=?').run(input.profile);return result(p)})).status,'skipped')
  assert.equal(isSourceProcessed(db,input),false)
  await assert.rejects(organizeMemory(db,{...input,source:'second',context:[{role:'user',session:'foreign',text:'hello'}]},async()=>empty()),/another session/)
})
test('unrelated historical records do not occupy current candidate budget',async t=>{
  const {db,input}=fixture(t)
  for(let i=0;i<100;i++) {
    const s=saveSource(db,{...input,source:'old'+i,text:'云计算服务器维护'+i})
    commitMemory(db,s,{records:[{ref:'a',kind:'fact',claim:'云计算服务器维护'+i,topics:['经历'],evidence:[{note:s.notes[0].id,quote:s.notes[0].text}]}],merges:[],corrections:[]})
  }
  await organizeMemory(db,input,async p=>{assert.equal(JSON.parse(p).prior.length,0);return empty()})
})
test('invalidated candidate with remaining evidence reaches the model and can be rebuilt',async t=>{
  const {db,input}=fixture(t)
  const a=saveSource(db,{...input,source:'old-a',text:'我喜欢钢琴'})
  const created=commitMemory(db,a,{records:[{ref:'a',kind:'hypothesis',claim:'对钢琴有兴趣',topics:['兴趣'],judgment:'weak_support',evidence:[{note:a.notes[0].id,quote:'我喜欢钢琴'}]}],merges:[],corrections:[]})
  const id=created.ids[0],old=queryMemory(db,{profile:input.profile})[0]
  const b=saveSource(db,{...input,source:'old-b',text:'周末练钢琴'})
  commitMemory(db,b,{records:[{id,kind:'hypothesis',claim:old.claim,topics:['兴趣'],judgment:'weak_support',evidence:[{note:b.notes[0].id,quote:'周末练钢琴'}]}],merges:[],corrections:[]},{versions:{[id]:old.version}})
  deleteNote(db,input.profile,a.notes[0].id)
  await organizeMemory(db,input,async p=>{
    const data=JSON.parse(p),candidate=data.prior.find(r=>r.id===id)
    assert.ok(candidate)
    assert.equal(candidate.invalidated,1)
    assert.equal(candidate.claim,'')
    assert.equal(candidate.evidence[0].quote,'周末练钢琴')
    const evidence=[{note:data.sources[0].id,quote:data.sources[0].text}]
    return JSON.stringify({records:[{id,kind:'hypothesis',claim:'对钢琴有兴趣',topics:['兴趣'],evidence}],judgments:[{target:id,judgment:'weak_support',evidence}],merges:[],corrections:[]})
  })
  assert.equal(queryMemory(db,{profile:input.profile})[0].claim,'对钢琴有兴趣')
})
test('optional correction groups enter the model together or are excluded together by budget',async t=>{
  const {db,input}=fixture(t)
  const ids=[]
  for(const [i,claim] of ['钢琴兴趣','云计算'+ '维护'.repeat(3000)].entries()) {
    const s=saveSource(db,{...input,source:'group'+i,text:claim})
    const out=commitMemory(db,s,{records:[{ref:'r',kind:'state',claim,topics:['兴趣'],evidence:[{note:s.notes[0].id,quote:claim}]}],merges:[],corrections:[]})
    ids.push(out.ids[0])
  }
  db.prepare('INSERT INTO memory_corrections(profile,from_record,to_record,relation) VALUES(?,?,?,?)').run(input.profile,ids[0],ids[1],'correction')
  await organizeMemory(db,{...input,budget:{maxInputChars:6000}},async p=>{
    const data=JSON.parse(p)
    assert.equal(data.prior.length,0)
    assert.equal(data.coverage.omittedCorrectionGroups,1)
    assert.equal(data.coverage.omittedCandidates,2)
    return empty()
  })
  await organizeMemory(db,{...input,source:'roomy'},async p=>{
    const data=JSON.parse(p)
    assert.deepEqual(new Set(data.prior.map(r=>r.id)),new Set(ids))
    return empty()
  })
})
test('growing candidate evidence stays complete or is explicitly excluded by the input budget',async t=>{
  const {db,input}=fixture(t)
  let id
  for(let i=0;i<30;i++) {
    const s=saveSource(db,{...input,source:'growth'+i,text:'钢琴练习'+i+'的过程'.repeat(100)})
    const old=id===undefined?undefined:db.prepare('SELECT version FROM memory_records WHERE id=?').get(id)
    const r=commitMemory(db,s,{records:[{...(id===undefined?{ref:'a'}:{id}),kind:'hypothesis',claim:'对钢琴有兴趣',topics:['兴趣'],judgment:'weak_support',evidence:[{note:s.notes[0].id,quote:s.notes[0].text}]}],merges:[],corrections:[]},old?{versions:{[id]:old.version}}:{})
    id ??= r.ids[0]
  }
  await organizeMemory(db,input,async p=>{
    const data=JSON.parse(p)
    assert.equal(data.prior.find(r=>r.id===id).evidence.length,30)
    assert.equal(data.coverage.omittedCandidatesAtLeast,0)
    return empty()
  })
  await organizeMemory(db,{...input,source:'small-growth',budget:{maxInputChars:6000}},async p=>{
    const data=JSON.parse(p)
    assert.equal(data.prior.length,0)
    assert.equal(data.coverage.omittedCandidates,1)
    assert.equal(data.coverage.omittedCandidatesAtLeast,1)
    return empty()
  })
})
test('uncertain storage authorization stays in memory until the same response approves exact scopes',async t=>{
  const {db,input}=fixture(t)
  const text='我想学钢琴。后面这些情况是否应该保存，我还没想好。'
  let calls=0
  await organizeMemory(db,{...input,text},async p=>{
    calls++
    assert.equal(db.prepare('SELECT count(*) AS n FROM notes').get().n,0)
    const data=JSON.parse(p),n=data.sources[0]
    assert.ok(n.id<0)
    assert.equal(n.text,text)
    const quote='我想学钢琴。',evidence=[{note:n.id,quote,start:0,end:quote.length}]
    return JSON.stringify({records:[{ref:'a',kind:'state',claim:'想学钢琴',topics:['兴趣'],evidence}],judgments:[],merges:[],corrections:[],saveScopes:[{note:n.id,start:0,end:quote.length}]})
  })
  assert.equal(calls,1)
  assert.deepEqual(db.prepare('SELECT quote FROM notes').all().map(n=>n.quote),['我想学钢琴。'])
  assert.equal(queryMemory(db,{profile:input.profile})[0].claim,'想学钢琴')
  assert.ok(isSourceProcessed(db,input))
})
test('uncertain scopes fail closed without partial writes or retries',async t=>{
  for(const variant of ['missing','invalid','outside','error','empty']) {
    const {db,input}=fixture(t)
    const item={...input,text:'我患有抑郁症，这些可以记录吗？'}
    let calls=0
    const run=()=>organizeMemory(db,item,async p=>{
      calls++
      assert.equal(db.prepare('SELECT count(*) AS n FROM notes').get().n,0)
      if(variant==='error') throw new Error('model unavailable')
      const n=JSON.parse(p).sources[0],r=JSON.parse(empty())
      if(variant!=='missing') r.saveScopes=[]
      if(variant==='invalid') r.saveScopes=[{note:n.id,start:0,end:n.text.length+1}]
      if(variant==='outside') {
        r.saveScopes=[{note:n.id,start:0,end:1}]
        r.records=[{ref:'x',kind:'fact',claim:'抑郁症',topics:['经历'],evidence:[{note:n.id,quote:n.text}]}]
      }
      return JSON.stringify(r)
    })
    if(variant==='empty') {await run();assert.ok(isSourceProcessed(db,item))}
    else {await assert.rejects(run());assert.equal(isSourceProcessed(db,item),false)}
    assert.equal(db.prepare('SELECT count(*) AS n FROM notes').get().n,0)
    assert.equal(queryMemory(db,{profile:input.profile}).length,0)
    assert.equal((await run()).status,'duplicate')
    assert.equal(calls,1)
  }
})
test('uncertain history is not copied into later organizing context',async t=>{
  const {db,input}=fixture(t)
  await organizeMemory(db,{...input,context:[{role:'user',text:'我有一笔秘密债务，这些可以记录吗？'}]},async p=>{
    assert.doesNotMatch(p,/秘密债务/)
    return empty()
  })
})
