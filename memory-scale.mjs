// Offline synthetic scale probe. No host service, network or model calls.
import { performance } from 'node:perf_hooks'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { connect } from './store.mjs'
import { createProfile } from './profiles.mjs'
import { saveSource, commitMemory, queryMemory } from './memory-store.mjs'
import { organizeMemory } from './memory-organizer.mjs'

const home = mkdtempSync(join(tmpdir(),'explore-together-memory-scale-'))
const previous = process.env.DSH_HOME
process.env.DSH_HOME = home
const cleanup = []
try {
  const db = connect({on:(event,fn)=>{if(event==='dispose')cleanup.push(fn)}})
  const profile = createProfile(db,'synthetic scale')
  const source = {profile:profile.id,session:'scale',source:'seed',time:'2026-12-17T00:00:00Z',space:home,text:'我小时候学过八年钢琴'}
  const saved = saveSource(db,source)
  commitMemory(db,source,{records:[{ref:'piano',kind:'fact',claim:source.text,topics:['经历'],evidence:[{note:saved.notes[0].id,quote:source.text}]}]}, {generation:profile.generation})
  const report=[]
  for(const size of [1000,10000,100000]) {
    const start=performance.now()
    const current=db.prepare('SELECT count(*) n FROM memory_records').get().n
    // Direct fixture insertion isolates indexed lookup cost from extraction throughput.
    db.exec('BEGIN')
    const record=db.prepare("INSERT INTO memory_records(profile,kind,claim,subject) VALUES(?,'fact',?,'user')")
    const term=db.prepare('INSERT INTO memory_terms(profile,term,record) VALUES(?,?,?)')
    for(let i=current;i<size;i++) {
      const id=record.run(profile.id,'synthetic unrelated '+i).lastInsertRowid
      term.run(profile.id,'unrelated',id)
    }
    db.exec('COMMIT')
    const timings=[]
    let found
    for(let i=0;i<20;i++) {
      const t=performance.now()
      found=queryMemory(db,{profile:profile.id,query:'钢琴',limit:30})
      timings.push(performance.now()-t)
    }
    let payloadChars=0
    const result=await organizeMemory(db,{...source,source:'probe-'+size,text:'钢琴练习'},async payload=>{
      payloadChars=payload.length
      return JSON.stringify({records:[],judgments:[],merges:[],corrections:[]})
    })
    timings.sort((a,b)=>a-b)
    const sameTopicTimings=[]
    for(let i=0;i<10;i++){const t=performance.now();queryMemory(db,{profile:profile.id,query:'unrelated',limit:30,includeEvidence:false});sameTopicTimings.push(performance.now()-t)}
    sameTopicTimings.sort((a,b)=>a-b)
    let sameTopicPayloadChars=0
    await organizeMemory(db,{...source,source:'dense-'+size,text:'unrelated'},async payload=>{sameTopicPayloadChars=payload.length;return JSON.stringify({records:[],judgments:[],merges:[],corrections:[]})})
    report.push({records:size,fixtureMs:Math.round(performance.now()-start),p95QueryMs:timings[18],p95DenseQueryMs:sameTopicTimings[9],matches:found.length,organizerPayloadChars:payloadChars,denseOrganizerPayloadChars:sameTopicPayloadChars,databaseBytes:statSync(join(home,'explore-together','profiles.sqlite')).size,rssBytes:process.memoryUsage().rss,status:result.status})
  }
  console.log(JSON.stringify({synthetic:true,realModel:false,tokenCounts:false,report},null,2))
} finally {
  for(const close of cleanup.reverse())close()
  if(previous===undefined)delete process.env.DSH_HOME
  else process.env.DSH_HOME=previous
  rmSync(home,{recursive:true,force:true})
}
