import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {connect} from './store.mjs'
import {createProfile,deleteNote} from './profiles.mjs'
import {saveSource,commitMemory,readMemory,queryMemory,deleteMemory,deleteMemorySource,archiveMemory,isSourceProcessed,commitAuthorizedMemory,scoreEvidence,temporalAdjustment} from './memory-store.mjs'
function setup(fn) {
 const dir=mkdtempSync(join(tmpdir(),'memory-test-')),old=process.env.DSH_HOME,dispose=[]
 process.env.DSH_HOME=dir
 const ctx={on:(_,f)=>dispose.push(f)},db=connect(ctx),profile=createProfile(db,'test').id
 try {fn(db,profile,ctx)} finally {for(const f of dispose.reverse())f();if(old===undefined)delete process.env.DSH_HOME;else process.env.DSH_HOME=old;rmSync(dir,{recursive:true,force:true})}
}
const source=(db,profile,n,text='我喜欢音乐')=>saveSource(db,{profile,session:'s'+profile,source:String(n),time:`2026-12-${String(n).padStart(2,'0')}T00:00:00Z`,text})
function put(db,s,{id,claim='喜欢音乐',judgment='weak_support',kind='hypothesis',ref,topics=['兴趣'],...rest}={}) {
 const evidence=[{note:s.notes[0].id,quote:s.notes[0].text}]
 return commitMemory(db,s,{records:[{id,ref,kind,claim,topics,evidence,judgment,...rest}]},{generation:s.generation,versions:id?{[id]:readMemory(db,{profile:s.profile,id}).version}:{}})
}
test('score boundaries and independent temporal applicability',()=>{
 assert.equal(scoreEvidence(Array(20).fill('strong_support')),5)
 assert.equal(scoreEvidence(['strong_support','strong_support','strong_support','confirm']),5)
 assert.equal(scoreEvidence(['confirm','deny']),-4)
 assert.equal(temporalAdjustment(0,0,100),0)
 assert.equal(temporalAdjustment(0,100,100),-1)
})
test('multi-block source identity, empty result and original text survive records deletion',()=>setup((db,p)=>{
 const s=saveSource(db,{profile:p,session:'s',source:'a',time:'2026-12-17',blocks:[{block:2,start:10,text:'喜欢木工'},{block:2,start:30,text:'周末有空'}]})
 assert.equal(s.notes.length,2)
 commitMemory(db,s,{})
 assert.ok(isSourceProcessed(db,s))
 assert.equal(commitMemory(db,s,{records:[{}]}).duplicate,true)
 assert.equal(saveSource(db,{...s,text:'changed'}).notes[0].text,'喜欢木工')
}))
test('score cap, deny immediate elimination and no old vote resurrection',()=>setup((db,p)=>{
 let id
 for(let n=1;n<=4;n++){const s=source(db,p,n);id=put(db,s,{id,judgment:'strong_support'}).ids[0]}
 assert.equal(readMemory(db,{profile:p,id}).score,5)
 put(db,source(db,p,5),{id,judgment:'confirm'})
 assert.equal(readMemory(db,{profile:p,id}).score,5)
 put(db,source(db,p,6),{id,judgment:'deny'})
 assert.equal(readMemory(db,{profile:p,id}),null)
 assert.equal(put(db,source(db,p,7)).ids.length,1)
 assert.equal(queryMemory(db,{profile:p})[0].score,1)
}))
test('atomic invalid output, version, cross-profile and generation protection',()=>setup((db,p)=>{
 const s=source(db,p,1),id=put(db,s).ids[0],next=source(db,p,2)
 assert.throws(()=>commitMemory(db,next,{records:[{id,kind:'hypothesis',claim:'x',topics:['兴趣'],judgment:'weak_support',evidence:[{note:s.notes[0].id,quote:'wrong'}]}]}))
 assert.ok(!isSourceProcessed(db,next))
 assert.throws(()=>commitMemory(db,next,{records:[{id,kind:'hypothesis',claim:'x',topics:['兴趣'],judgment:'weak_support',evidence:[{note:next.notes[0].id,quote:next.notes[0].text}]}]}))
 const other=createProfile(db,'other').id
 assert.throws(()=>saveSource(db,{profile:other,session:'s'+p,source:'bad',time:'2026-12-17',text:'wrong'}))
 deleteMemory(db,{profile:p,id})
 assert.throws(()=>put(db,next))
 assert.equal(queryMemory(db,{profile:p}).length,0)
}))
test('delete notes across connections invalidates summaries and terms, recomputes score',()=>setup((db,p,ctx)=>{
 const a=source(db,p,1),id=put(db,a).ids[0],b=source(db,p,2)
 put(db,b,{id,judgment:'strong_support'})
 const second=connect(ctx)
 deleteNote(second,p,b.notes[0].id)
 const row=readMemory(db,{profile:p,id})
 assert.equal(row.score,1);assert.equal(row.claim,'');assert.equal(row.invalidated,1)
 assert.equal(queryMemory(db,{profile:p,query:'音乐'}).length,0)
 assert.equal(queryMemory(db,{profile:p,includeInvalidated:true}).length,1)
 deleteNote(db,p,a.notes[0].id)
 assert.equal(readMemory(db,{profile:p,id}),null)
 assert.equal(saveSource(db,a).notes.length,0)
}))
test('multi-evidence merge deduplicates source scoring, archived lookup and correction lifecycle',()=>setup((db,p)=>{
 const a=source(db,p,1),ev=[{note:a.notes[0].id,quote:a.notes[0].text}]
 const records=['甲','乙'].map(ref=>({ref,kind:'hypothesis',claim:'音乐'+ref,topics:['兴趣'],evidence:ev,judgment:'weak_support'}))
 const [one,two]=commitMemory(db,a,{records}).ids
 archiveMemory(db,{profile:p,id:two})
 const b=source(db,p,2)
 commitMemory(db,b,{merges:[{target:one,ids:[two]}]},{generation:b.generation,versions:{[one]:1,[two]:2}})
 assert.equal(readMemory(db,{profile:p,id:one}).score,1)
 assert.equal(readMemory(db,{profile:p,id:two}),null)
 assert.equal(readMemory(db,{profile:p,id:one}).claim,'音乐甲')
 deleteMemorySource(db,{profile:p,id:a.id})
 assert.equal(readMemory(db,{profile:p,id:one}),null)
}))
test('indexed query preserves older exact topic match and punctuation returns empty',()=>setup((db,p)=>{
 const old=put(db,source(db,p,1,'我喜欢木工工具'),{claim:'我喜欢木工工具',topics:['兴趣','能力']}).ids[0]
 put(db,source(db,p,2),{claim:'我喜欢音乐'})
 assert.equal(queryMemory(db,{profile:p,query:'我喜欢木工工具',limit:1})[0].id,old)
 assert.equal(queryMemory(db,{profile:p,query:'!!!'}).length,0)
 assert.equal(queryMemory(db,{profile:p,topic:'能力',includeEvidence:false})[0].evidence,undefined)
 assert.equal(queryMemory(db,{profile:p,limit:null}).length,2)
}))
test('correction closure includes newer wording in indexed and light queries, cycles terminate',()=>setup((db,p)=>{
 const a=source(db,p,1,'以前住在北京'),b=source(db,p,2,'现在住在上海'),c=source(db,p,3,'之后住在深圳')
 const old=put(db,a,{claim:'住在北京',topics:['经历']}).ids[0]
 const current=put(db,b,{claim:'住在上海',topics:['经历']}).ids[0]
 const next=put(db,c,{claim:'住在深圳',topics:['经历']}).ids[0]
 const versions=Object.fromEntries([old,current,next].map(id=>[id,readMemory(db,{profile:p,id}).version]))
 commitMemory(db,saveSource(db,{profile:p,session:'s'+p,source:'4',time:'2026-12-04',text:'更正居住地'}),{corrections:[
  {from:old,to:current,relation:'superseded',evidence:[{note:b.notes[0].id,quote:b.notes[0].text}]},
  {from:current,to:next,relation:'superseded',evidence:[{note:c.notes[0].id,quote:c.notes[0].text}]},
  {from:next,to:old,relation:'reconsider',evidence:[{note:c.notes[0].id,quote:c.notes[0].text}]}
 ]},{generation:0,versions})
 const result=queryMemory(db,{profile:p,query:'北京',includeEvidence:false})
 assert.deepEqual(new Set(result.map(x=>x.id)),new Set([old,current,next]))
 assert.ok(result.some(x=>x.claim==='住在深圳'))
 assert.ok(result.length<10)
}))
test('remaining evidence index finds invalidated record, deleted words never remain, and a new source rebuilds it',()=>setup((db,p)=>{
 const a=source(db,p,1,'密林里的独有细节'),id=put(db,a,{claim:'密林里的独有细节'}).ids[0]
 const b=source(db,p,2,'我喜欢木工工具')
 put(db,b,{id,claim:'密林里的独有细节和木工工具'})
 deleteNote(db,p,a.notes[0].id)
 assert.equal(queryMemory(db,{profile:p,query:'独有细节',includeInvalidated:true}).length,0)
 const remaining=queryMemory(db,{profile:p,query:'木工工具',includeInvalidated:true})
 assert.equal(remaining[0].id,id);assert.equal(remaining[0].claim,'')
 put(db,source(db,p,3,'仍然喜欢木工工具'),{id,claim:'喜欢木工工具'})
 assert.equal(queryMemory(db,{profile:p,query:'木工工具'})[0].claim,'喜欢木工工具')
}))
test('temporal applicability actually ranks equivalent matches without changing evidence scores',()=>setup((db,p)=>{
 const newer=source(db,p,20,'喜欢音乐'),newId=put(db,newer,{claim:'喜欢音乐'}).ids[0]
 const older=source(db,p,1,'喜欢音乐'),oldId=put(db,older,{claim:'喜欢音乐'}).ids[0]
 const rows=queryMemory(db,{profile:p,query:'音乐',now:'2026-12-21T00:00:00Z',halfLife:86400000})
 assert.equal(rows[0].id,newId);assert.equal(rows[1].id,oldId)
 assert.equal(rows[0].score,1);assert.equal(rows[1].score,1)
}))
test('identity exists even after failed processing, and saveSource reports creation once',()=>setup((db,p)=>{
 const first=source(db,p,1)
 assert.equal(first.created,true)
 assert.equal(source(db,p,1).created,false)
 assert.equal(isSourceProcessed(db,first),false)
 assert.equal(db.prepare('SELECT COUNT(*) AS count FROM memory_sources WHERE profile=?').get(p).count,1)
}))
test('UTF-16 evidence offsets preserve emoji-prefixed quotes and remaining evidence index after deletion',()=>setup((db,p)=>{
 const first=source(db,p,1,'删除的独有信息'),id=put(db,first,{claim:'删除的独有信息'}).ids[0]
 const remaining=source(db,p,2,'😀前缀 木工工具 😀结尾')
 const quote='木工工具',start=remaining.notes[0].text.indexOf(quote),end=start+quote.length
 commitMemory(db,remaining,{records:[{id,kind:'hypothesis',claim:'删除的独有信息和木工工具',topics:['兴趣'],judgment:'weak_support',
   evidence:[{note:remaining.notes[0].id,quote,start,end}]}]},{generation:remaining.generation,versions:{[id]:readMemory(db,{profile:p,id}).version}})
 let row=readMemory(db,{profile:p,id})
 assert.equal(row.evidence[1].quote,quote)
 assert.equal(row.evidence[1].start,start)
 deleteNote(db,p,first.notes[0].id)
 row=queryMemory(db,{profile:p,query:'木工工具',includeInvalidated:true})[0]
 assert.equal(row.id,id)
 assert.equal(row.evidence[0].quote,quote)
 assert.equal(queryMemory(db,{profile:p,query:'独有信息',includeInvalidated:true}).length,0)
 assert.equal(queryMemory(db,{profile:p,query:'结尾',includeInvalidated:true}).length,0)
}))

test('historical evidence keeps its vote when the current message counters it',()=>setup((db,p)=>{
 const a=source(db,p,1),id=put(db,a,{judgment:'strong_support'}).ids[0],b=source(db,p,2,'现在不太喜欢了')
 commitMemory(db,b,{records:[{id,kind:'hypothesis',claim:'喜欢音乐',topics:['兴趣'],judgment:'weak_counter',evidence:[
  {note:a.notes[0].id,quote:a.notes[0].text},{note:b.notes[0].id,quote:b.notes[0].text}
 ]}]},{versions:{[id]:1}})
 assert.equal(readMemory(db,{profile:p,id}).score,1)
 assert.equal(readMemory(db,{profile:p,id}).evidence[0].judgment,'strong_support')
}))
test('deletion clears all derived attributes and cannot silently hide an invalid correction',()=>setup((db,p)=>{
 const a=source(db,p,1,'曾经住北京'),old=put(db,a,{claim:'住北京',kind:'state'}).ids[0]
 const b=source(db,p,2,'改住上海'),now=put(db,b,{claim:'住上海',kind:'state',subject:'私密主体',validFrom:'2026-12-02'}).ids[0]
 const c=source(db,p,3,'仍住上海');put(db,c,{id:now,claim:'住上海',kind:'state'})
 const versions=Object.fromEntries([old,now].map(id=>[id,readMemory(db,{profile:p,id}).version]))
 commitMemory(db,source(db,p,4),{corrections:[{from:old,to:now,relation:'correction',evidence:[{note:c.notes[0].id,quote:c.notes[0].text}]}]},{versions})
 deleteNote(db,p,b.notes[0].id)
 const row=readMemory(db,{profile:p,id:now})
 assert.equal(row.subject,'');assert.equal(row.valid_from,null);assert.deepEqual(row.topics,[])
 assert.throws(()=>queryMemory(db,{profile:p,query:'住北京'}),/Correction evidence changed/)
 assert.equal(queryMemory(db,{profile:p,query:'住北京',includeInvalidated:true}).length,2)
}))
test('ordinary scoring uses the stored score and rejects inherited object judgments',()=>setup((db,p)=>{
 assert.throws(()=>scoreEvidence(['toString']),/Unknown evidence/)
 const a=source(db,p,1),id=put(db,a).ids[0]
 db.function('explore_together_memory_score',()=>{throw new Error('unexpected historical replay')})
 put(db,source(db,p,2),{id,judgment:'strong_support'})
 assert.equal(readMemory(db,{profile:p,id}).score,3)
}))
test('archived records remain in correction closure and source identity cannot be swapped',()=>setup((db,p)=>{
 const s=source(db,p,1)
 assert.throws(()=>saveSource(db,{...s,session:'other'}),/identity conflict/)
 assert.throws(()=>commitMemory(db,{...s,session:'other'},{}),/identity conflict/)
 const old=put(db,s,{claim:'北京'}).ids[0],next=put(db,source(db,p,2),{claim:'上海'}).ids[0]
 archiveMemory(db,{profile:p,id:next})
 const versions=Object.fromEntries([old,next].map(id=>[id,readMemory(db,{profile:p,id}).version]))
 const c=source(db,p,3)
 commitMemory(db,c,{corrections:[{from:old,to:next,relation:'correction',evidence:[{note:c.notes[0].id,quote:c.notes[0].text}]}]},{versions})
 assert.deepEqual(new Set(queryMemory(db,{profile:p,query:'北京',includeArchived:false}).map(r=>r.id)),new Set([old,next]))
}))
test('authorized ranges commit atomically with exact original offsets',()=>setup((db,p)=>{
 const s=saveSource(db,{profile:p,session:'s'+p,source:'private',time:'2026-12-01',blocks:[]})
 const notes=[{id:-1,block:2,start:10,text:'不要保存秘密，只保存木工'}],scopes=[{note:-1,start:10,end:12}]
 const make=quote=>({records:[{ref:'a',kind:'hypothesis',claim:'木工兴趣',topics:['兴趣'],judgment:'weak_support',evidence:[{note:-1,quote}]}]})
 assert.throws(()=>commitAuthorizedMemory(db,s,{notes,scopes,result:make('秘密')}),/outside authorized/)
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notes').get().n,0)
 assert.equal(isSourceProcessed(db,s),false)
 commitAuthorizedMemory(db,s,{notes,scopes,result:make('木工')})
 const row=queryMemory(db,{profile:p})[0]
 assert.equal(row.evidence[0].quote,'木工');assert.equal(row.evidence[0].block_start,20)
 assert.equal(db.prepare('SELECT quote FROM notes').get().quote,'木工')
}))

test('merge replays historical votes in receive order before the current judgment and keeps support time',()=>setup((db,p)=>{
 const a=source(db,p,1),one=put(db,a,{judgment:'strong_support'}).ids[0]
 const b=source(db,p,2),two=put(db,b,{judgment:'strong_support'}).ids[0]
 const c=source(db,p,3,'不再那么喜欢')
 commitMemory(db,c,{records:[{id:one,kind:'hypothesis',claim:'喜欢音乐',topics:['兴趣'],judgment:'strong_counter',evidence:[
  {note:b.notes[0].id,quote:b.notes[0].text},{note:c.notes[0].id,quote:c.notes[0].text}]}],merges:[{target:one,ids:[two]}]},
  {versions:{[one]:1,[two]:1}})
 const row=readMemory(db,{profile:p,id:one})
 assert.equal(row.score,2);assert.equal(row.last_support,b.time)
 assert.equal(row.evidence.length,3)
}))
test('merging historical counter evidence can eliminate a proposition without deleting sources',()=>setup((db,p)=>{
 const one=put(db,source(db,p,1),{judgment:'strong_counter'}).ids[0]
 const two=put(db,source(db,p,2),{judgment:'weak_counter'}).ids[0]
 const c=source(db,p,3)
 commitMemory(db,c,{merges:[{target:one,ids:[two]}]},{versions:{[one]:1,[two]:1}})
 assert.equal(readMemory(db,{profile:p,id:one}),null)
 assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notes').get().n,3)
}))
