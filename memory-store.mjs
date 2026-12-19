import { createHash } from 'node:crypto'

export const memoryTopics = ['物质条件','社会关系','身份','经历','能力','兴趣','观念','活动','可能性']
const judgments = {weak_support:1,strong_support:2,weak_counter:-1,strong_counter:-2,confirm:4,deny:-4,related:0}
const kinds = ['fact','state','hypothesis','activity']
const fail = message => { throw new Error(message) }
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const text = value => typeof value === 'string' && value.trim().length > 0
const normalize = value => value.normalize('NFKC').toLocaleLowerCase()
const terms = value => {
  const s=normalize(value), found=new Set(s.match(/[\p{L}\p{N}]+/gu) ?? [])
  for (const word of [...found]) if (/\p{Script=Han}/u.test(word)) {
    const chars=[...word]
    for(let i=0;i<chars.length;i++) { found.add(chars[i]); if(i+1<chars.length) found.add(chars[i]+chars[i+1]) }
  }
  return [...found]
}
function atomic(db,fn) {
  db.exec('SAVEPOINT memory_write')
  try { const result=fn(); db.exec('RELEASE memory_write'); return result }
  catch(error) { db.exec('ROLLBACK TO memory_write; RELEASE memory_write'); throw error }
}
export function scoreEvidence(events) {
  let score=0
  for(const event of events) {
    const judgment=typeof event==='string'?event:event.judgment
    if(!Object.hasOwn(judgments,judgment)) fail('Unknown evidence judgment')
    if(score<=-3) continue
    score=scoreEvidenceFrom(score,judgment)
  }
  return score
}
function scoreEvidenceFrom(score,judgment) {
  return judgment==='deny'?-4:judgment==='confirm'?Math.max(score,4):Math.min(5,score+judgments[judgment])
}
export function temporalAdjustment(time,now,halfLife) {
  if(!(halfLife>0) || !Number.isFinite(halfLife)) fail('Invalid half-life')
  const age=Math.max(0,new Date(now)-new Date(time))
  if(!Number.isFinite(age)) fail('Invalid temporal reference')
  return age===0?0:-2*(1-2**(-age/halfLife))
}
export function initializeMemory(db) {
  db.function('explore_together_memory_score',json=>scoreEvidence(JSON.parse(json)))
  db.function('explore_together_memory_terms',quote=>JSON.stringify(terms(quote)))
  db.function('explore_together_memory_slice',(quote,start,end)=>quote.slice(start,end))
  db.exec(`
    CREATE INDEX IF NOT EXISTS memory_legacy_claim ON votes(topic,claim,note);
    CREATE TABLE IF NOT EXISTS memory_sources(
      id INTEGER PRIMARY KEY,profile INTEGER NOT NULL REFERENCES profiles(id),
      session TEXT NOT NULL,source TEXT NOT NULL,key TEXT NOT NULL,
      time TEXT NOT NULL,space TEXT,processed INTEGER NOT NULL DEFAULT 0,
      UNIQUE(profile,key));
    CREATE TABLE IF NOT EXISTS memory_blocks(
      source INTEGER NOT NULL REFERENCES memory_sources(id),
      note INTEGER PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,block INTEGER NOT NULL,start INTEGER NOT NULL,
      UNIQUE(source,block,start));
    CREATE INDEX IF NOT EXISTS memory_blocks_source ON memory_blocks(source,note);
    CREATE TABLE IF NOT EXISTS memory_records(
      id INTEGER PRIMARY KEY AUTOINCREMENT,profile INTEGER NOT NULL REFERENCES profiles(id),
      kind TEXT NOT NULL,claim TEXT NOT NULL,subject TEXT NOT NULL,
      valid_from TEXT,valid_to TEXT,score INTEGER NOT NULL DEFAULT 0,
      version INTEGER NOT NULL DEFAULT 1,archived INTEGER NOT NULL DEFAULT 0,invalidated INTEGER NOT NULL DEFAULT 0,last_support TEXT);
    CREATE INDEX IF NOT EXISTS memory_profile ON memory_records(profile,kind,id);
    CREATE TABLE IF NOT EXISTS memory_topics(
      record INTEGER NOT NULL REFERENCES memory_records(id) ON DELETE CASCADE,topic TEXT NOT NULL,PRIMARY KEY(record,topic));
    CREATE INDEX IF NOT EXISTS memory_topic ON memory_topics(topic,record);
    CREATE TABLE IF NOT EXISTS memory_terms(
      profile INTEGER NOT NULL,term TEXT NOT NULL,record INTEGER NOT NULL REFERENCES memory_records(id) ON DELETE CASCADE,
      PRIMARY KEY(profile,term,record));
    CREATE INDEX IF NOT EXISTS memory_terms_record ON memory_terms(record);
    CREATE TABLE IF NOT EXISTS memory_evidence(
      record INTEGER NOT NULL REFERENCES memory_records(id) ON DELETE CASCADE,
      note INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      source INTEGER NOT NULL REFERENCES memory_sources(id),start INTEGER NOT NULL,end INTEGER NOT NULL,
      judgment TEXT NOT NULL,time TEXT NOT NULL,PRIMARY KEY(record,note,start,end));
    CREATE INDEX IF NOT EXISTS memory_evidence_note ON memory_evidence(note,record);
    CREATE INDEX IF NOT EXISTS memory_evidence_source ON memory_evidence(record,source);
    CREATE TABLE IF NOT EXISTS memory_corrections(
      id INTEGER PRIMARY KEY,profile INTEGER NOT NULL REFERENCES profiles(id),
      from_record INTEGER NOT NULL REFERENCES memory_records(id) ON DELETE CASCADE,
      to_record INTEGER NOT NULL REFERENCES memory_records(id) ON DELETE CASCADE,relation TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS memory_corrections_from ON memory_corrections(profile,from_record);
    CREATE INDEX IF NOT EXISTS memory_corrections_to ON memory_corrections(profile,to_record);
    CREATE TABLE IF NOT EXISTS memory_correction_evidence(
      correction INTEGER NOT NULL REFERENCES memory_corrections(id) ON DELETE CASCADE,
      note INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
      start INTEGER NOT NULL,end INTEGER NOT NULL,PRIMARY KEY(correction,note,start,end));
    CREATE INDEX IF NOT EXISTS memory_correction_note ON memory_correction_evidence(note,correction);
    CREATE TRIGGER IF NOT EXISTS memory_prune_correction AFTER DELETE ON memory_correction_evidence BEGIN
      DELETE FROM memory_corrections WHERE id=OLD.correction AND NOT EXISTS(SELECT 1 FROM memory_correction_evidence WHERE correction=OLD.correction);
    END;
    DROP TRIGGER IF EXISTS memory_evidence_deleted;
    CREATE TRIGGER memory_evidence_deleted AFTER DELETE ON memory_evidence BEGIN
      DELETE FROM memory_terms WHERE record=OLD.record;
      DELETE FROM memory_topics WHERE record=OLD.record;
      UPDATE memory_records SET version=version+1,claim='',subject='',valid_from=NULL,valid_to=NULL,invalidated=1,
        score=explore_together_memory_score(COALESCE((SELECT json_group_array(judgment) FROM
          (SELECT judgment FROM memory_evidence WHERE record=OLD.record GROUP BY source ORDER BY source)), '[]')),
        last_support=(SELECT MAX(time) FROM memory_evidence WHERE record=OLD.record AND judgment IN ('weak_support','strong_support','confirm'))
      WHERE id=OLD.record;
      INSERT OR IGNORE INTO memory_terms(profile,term,record)
        SELECT r.profile,term.value,r.id FROM memory_records r
        JOIN memory_evidence e ON e.record=r.id JOIN notes n ON n.id=e.note
        JOIN json_each(explore_together_memory_terms(explore_together_memory_slice(n.quote,e.start,e.end))) term
        WHERE r.id=OLD.record;
      DELETE FROM memory_records WHERE id=OLD.record AND (score<=-3 OR NOT EXISTS
        (SELECT 1 FROM memory_evidence WHERE record=OLD.record) OR (kind='hypothesis' AND NOT EXISTS
        (SELECT 1 FROM memory_evidence WHERE record=OLD.record AND judgment IN ('weak_support','strong_support','confirm'))));
    END;
  `)
}
function identity(input) {
  if(!Number.isSafeInteger(input.profile)||!text(input.session)||!text(input.source)) fail('Invalid memory source identity')
  return input.key ?? hash([input.profile,input.session,input.source])
}
export function isSourceProcessed(db,input) {
  return !!db.prepare('SELECT processed FROM memory_sources WHERE profile=? AND key=?').get(input.profile,identity(input))?.processed
}
export function isSourceKnown(db,input) {
  return !!db.prepare('SELECT 1 FROM memory_sources WHERE profile=? AND key=?').get(input.profile,identity(input))
}
export function saveSource(db,input) {
  return atomic(db,()=> {
    const key=identity(input), profile=db.prepare('SELECT generation,since FROM profiles WHERE id=?').get(input.profile)
    if(!profile?.since) fail('Memory profile disabled or missing')
    if(!Number.isFinite(Date.parse(input.time))) fail('Invalid source time')
    const owner=db.prepare('SELECT profile FROM session_profiles WHERE session=?').get(input.session)
    if(owner&&owner.profile!==input.profile) fail('Cross-profile session')
    db.prepare('INSERT OR IGNORE INTO session_profiles(session,profile) VALUES(?,?)').run(input.session,input.profile)
    let source=db.prepare('SELECT * FROM memory_sources WHERE profile=? AND key=?').get(input.profile,key)
    const existing=!!source
    if(existing&&(source.session!==input.session||source.source!==input.source)) fail('Memory source identity conflict')
    if(!existing&&input.generation!==undefined&&input.generation!==profile.generation) fail('Memory generation invalidated')
    if(!source) {
      db.prepare('INSERT INTO memory_sources(profile,session,source,key,time,space) VALUES(?,?,?,?,?,?)').run(input.profile,input.session,input.source,key,input.time,input.space??null)
      source=db.prepare('SELECT * FROM memory_sources WHERE profile=? AND key=?').get(input.profile,key)
    }
    // Existing identity is immutable, including after deleting the original text.
    const blocks=input.blocks ?? (text(input.text)?[{text:input.text,block:0,start:0}]:[])
    if(!existing) for(let index=0;index<blocks.length;index++) {
      const part=blocks[index], block=part.block??index,start=part.start??0
      if(!text(part.text)||!Number.isSafeInteger(block)||block<0||!Number.isSafeInteger(start)||start<0) fail('Invalid source block')
      const note=Number(db.prepare('INSERT INTO notes(profile,space,topic,quote,time,source) VALUES(?,?,?,?,?,?)').run(input.profile,input.space??null,'原话',part.text,input.time,JSON.stringify([input.session,input.source,block,start])).lastInsertRowid)
      db.prepare('INSERT INTO memory_blocks(source,note,block,start) VALUES(?,?,?,?)').run(source.id,note,block,start)
    }
    const notes=db.prepare('SELECT n.id,b.block,n.quote AS text,b.start FROM memory_blocks b JOIN notes n ON n.id=b.note WHERE b.source=? ORDER BY b.block,b.start').all(source.id)
    return {...source,key,generation:profile.generation,notes,processed:!!source.processed,created:!existing}
  })
}
function owned(db,profile,id) {
  const row=db.prepare('SELECT * FROM memory_records WHERE profile=? AND id=?').get(profile,id)
  if(!row) fail('Memory record missing or outside profile')
  return row
}
function indexRecord(db,row,topics) {
  db.prepare('DELETE FROM memory_terms WHERE record=?').run(row.id)
  db.prepare('DELETE FROM memory_topics WHERE record=?').run(row.id)
  for(const topic of new Set(topics)) {
    if(!memoryTopics.includes(topic)) fail('Invalid memory dimension')
    db.prepare('INSERT INTO memory_topics VALUES(?,?)').run(row.id,topic)
  }
  for(const term of terms(row.claim+' '+row.subject+' '+topics.join(' '))) db.prepare('INSERT INTO memory_terms VALUES(?,?,?)').run(row.profile,term,row.id)
}
function evidence(db,profile,refs) {
  if(!Array.isArray(refs)||!refs.length) fail('Memory requires evidence')
  return refs.map(ref=> {
    const note=db.prepare(`SELECT n.*,b.source AS source_id,b.start AS block_start,b.block,s.session FROM notes n
      JOIN memory_blocks b ON b.note=n.id JOIN memory_sources s ON s.id=b.source WHERE n.profile=? AND n.id=?`).get(profile,ref.note)
    if(!note||!text(ref.quote)) fail('Invalid evidence source')
    const start=ref.start??note.quote.indexOf(ref.quote),end=ref.end??start+ref.quote.length
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||note.quote.slice(start,end)!==ref.quote) fail('Evidence quote mismatch')
    return {note:note.id,source:note.source_id,start,end,time:note.time,quote:ref.quote}
  })
}
function recompute(db,id) {
  const events=db.prepare('SELECT source,judgment FROM memory_evidence WHERE record=? GROUP BY source ORDER BY source').all(id)
  const score=scoreEvidence(events)
  db.prepare(`UPDATE memory_records SET score=?,last_support=(SELECT MAX(time) FROM memory_evidence WHERE record=?
    AND judgment IN ('weak_support','strong_support','confirm')) WHERE id=?`).run(score,id,id)
  if(score<=-3) db.prepare('DELETE FROM memory_records WHERE id=?').run(id)
}
export function commitMemory(db,input,result,options={}) {
  return atomic(db,()=> {
    const {active=()=>true,generation=input.generation,versions={}}=options
    const key=identity(input), profile=db.prepare('SELECT generation,since FROM profiles WHERE id=?').get(input.profile)
    if(!active()||!profile?.since||generation!==undefined&&profile.generation!==generation) fail('Memory generation invalidated')
    const source=db.prepare('SELECT * FROM memory_sources WHERE profile=? AND key=?').get(input.profile,key)
    if(!source) fail('Source must be saved before commit')
    if(source.session!==input.session||source.source!==input.source) fail('Memory source identity conflict')
    if(db.prepare('SELECT profile FROM session_profiles WHERE session=?').get(input.session)?.profile!==input.profile) fail('Cross-profile session')
    if(source.processed) return {processed:true,duplicate:true,ids:[]}
    if(!result||typeof result!=='object'||Array.isArray(result)) fail('Invalid memory result')
    const records=result.records??[],merges=result.merges??[],corrections=result.corrections??[]
    if(!Array.isArray(records)||!Array.isArray(merges)||!Array.isArray(corrections)) fail('Invalid memory result arrays')
    const checked=new Set(),refs=new Map(),touched=new Set(),fresh=new Set(),rebuild=new Set(),updates=new Map()
    const check=id=> {
      const row=owned(db,input.profile,id)
      if(!fresh.has(id)&&!checked.has(id)) {
        if(versions[id]!==row.version) fail('Memory record version conflict')
        checked.add(id)
      }
      return row
    }
    const resolve=value=>typeof value==='string'&&refs.has(value)?refs.get(value):value
    const validateJudgment=value=> { if(!Object.hasOwn(judgments,value)) fail('Invalid memory judgment'); return value }
    for(const record of records) {
      if(!kinds.includes(record.kind)||!text(record.claim)||!Array.isArray(record.topics)||!record.topics.length) fail('Invalid memory record')
      const links=evidence(db,input.profile,record.evidence)
      if(!links.some(link=>link.source===source.id)) fail('Record requires evidence from the current source')
      let id=record.id
      if(id!==undefined) {
        const old=check(id)
        if(old.kind!==record.kind) fail('Cannot change memory record kind')
        db.prepare('UPDATE memory_records SET claim=?,subject=?,valid_from=?,valid_to=?,invalidated=0,version=version+1 WHERE id=?').run(record.claim,record.subject??old.subject,record.validFrom??old.valid_from,record.validTo??old.valid_to,id)
      } else {
        id=Number(db.prepare('INSERT INTO memory_records(profile,kind,claim,subject,valid_from,valid_to) VALUES(?,?,?,?,?,?)').run(input.profile,record.kind,record.claim,record.subject??'user',record.validFrom??null,record.validTo??null).lastInsertRowid)
        fresh.add(id)
      }
      if(record.ref!==undefined) {if(typeof record.ref!=='string'||refs.has(record.ref)) fail('Duplicate record ref'); refs.set(record.ref,id)}
      indexRecord(db,owned(db,input.profile,id),record.topics)
      const judgment=validateJudgment(record.judgment??(record.kind==='hypothesis'?undefined:'related'))
      // Existing source events may be linked again, but cannot be scored a second time.
      for(const link of links) {
        const old=db.prepare('SELECT judgment FROM memory_evidence WHERE record=? AND source=? LIMIT 1').get(id,link.source)
        if(link.source===source.id && old&&old.judgment!==judgment) fail('Conflicting judgment for same source and proposition')
        // Historical quotations retain their original judgment. A newly linked
        // historical quotation supplies context, never a new vote for this turn.
        let historical=old
        if(!historical&&link.source!==source.id) {
          for(const merge of merges) if(resolve(merge.target)===id) {
            for(const member of merge.ids??[]) {
              const candidate=db.prepare('SELECT judgment FROM memory_evidence WHERE record=? AND source=? LIMIT 1').get(resolve(member),link.source)
              if(candidate&&historical&&candidate.judgment!==historical.judgment) fail('Conflicting merged evidence')
              historical=candidate??historical
            }
          }
        }
        const vote=link.source===source.id?judgment:historical?.judgment??'related'
        if(!old) {
          const latest=db.prepare('SELECT MAX(source) AS id FROM memory_evidence WHERE record=?').get(id).id
          if(latest!==null&&link.source<latest) rebuild.add(id)
          if(link.source===source.id) updates.set(id,{judgment:vote,time:link.time})
        }
        db.prepare('INSERT OR IGNORE INTO memory_evidence VALUES(?,?,?,?,?,?,?)').run(id,link.note,link.source,link.start,link.end,vote,link.time)
      }
      touched.add(id)
    }
    for(const merge of merges) {
      const target=resolve(merge.target),to=check(target),ids=merge.ids
      if(!Array.isArray(ids)||!ids.length) fail('Invalid memory merge')
      for(const raw of ids) {
        const id=resolve(raw)
        if(id===target) fail('Self memory merge')
        const from=check(id)
        if(from.kind!==to.kind||from.subject!==to.subject||from.valid_from!==to.valid_from||from.valid_to!==to.valid_to) fail('Incompatible memory merge')
        const links=db.prepare('SELECT * FROM memory_evidence WHERE record=?').all(id)
        for(const link of links) {
          const old=db.prepare('SELECT judgment FROM memory_evidence WHERE record=? AND source=? LIMIT 1').get(target,link.source)
          if(old&&old.judgment!==link.judgment) fail('Conflicting merged evidence')
          db.prepare('INSERT OR IGNORE INTO memory_evidence VALUES(?,?,?,?,?,?,?)').run(target,link.note,link.source,link.start,link.end,link.judgment,link.time)
        }
        const topics=db.prepare('SELECT topic FROM memory_topics WHERE record IN (?,?)').all(target,id).map(r=>r.topic)
        indexRecord(db,to,topics)
        // Preserve correction relationships when folding a record into its stable target.
        db.prepare('UPDATE memory_corrections SET from_record=? WHERE from_record=?').run(target,id)
        db.prepare('UPDATE memory_corrections SET to_record=? WHERE to_record=?').run(target,id)
        db.prepare('DELETE FROM memory_corrections WHERE from_record=to_record').run()
        db.prepare('DELETE FROM memory_records WHERE id=?').run(id)
        touched.delete(id)
      }
      db.prepare('UPDATE memory_records SET version=version+1 WHERE id=?').run(target)
      touched.add(target)
      rebuild.add(target)
    }
    for(const correction of corrections) {
      const from=resolve(correction.from),to=resolve(correction.to)
      check(from);check(to)
      if(from===to||!text(correction.relation)) fail('Invalid correction relationship')
      const links=evidence(db,input.profile,correction.evidence)
      const id=db.prepare('INSERT INTO memory_corrections(profile,from_record,to_record,relation) VALUES(?,?,?,?)').run(input.profile,from,to,correction.relation).lastInsertRowid
      for(const link of links) db.prepare('INSERT OR IGNORE INTO memory_correction_evidence VALUES(?,?,?,?)').run(id,link.note,link.start,link.end)
      db.prepare('UPDATE memory_records SET version=version+1 WHERE id IN (?,?)').run(from,to)
    }
    for(const id of touched) {
      if(rebuild.has(id)) { recompute(db,id); continue }
      const event=updates.get(id)
      if(!event) continue
      const row=owned(db,input.profile,id),score=scoreEvidenceFrom(row.score,event.judgment)
      const support=['weak_support','strong_support','confirm'].includes(event.judgment)
      const last=support&&(!row.last_support||Date.parse(event.time)>Date.parse(row.last_support))?event.time:row.last_support
      db.prepare('UPDATE memory_records SET score=?,last_support=? WHERE id=?').run(score,last,id)
      if(score<=-3) db.prepare('DELETE FROM memory_records WHERE id=?').run(id)
    }
    if(result.activity) options.writeActivity(result.activity)
    if(!active()) fail('Memory disabled during commit')
    db.prepare('UPDATE memory_sources SET processed=1 WHERE id=?').run(source.id)
    return {processed:true,duplicate:false,ids:[...touched].filter(id=>db.prepare('SELECT 1 FROM memory_records WHERE id=?').get(id))}
  })
}
// Pending consent text stays in the caller's memory. Persist only model-approved
// ranges in the same transaction as their derived records and success marker.
export function commitAuthorizedMemory(db,input,{notes,scopes,result},options={}) {
  return atomic(db,()=> {
    if(!Array.isArray(notes)||!Array.isArray(scopes)) fail('Invalid authorized source ranges')
    const source=db.prepare('SELECT * FROM memory_sources WHERE profile=? AND key=?').get(input.profile,identity(input))
    if(!source) fail('Source must be saved before commit')
    if(source.processed) return commitMemory(db,input,result,options)
    const pending=new Map(),ranges=new Map()
    for(const note of notes) {
      if(!Number.isSafeInteger(note.id)||note.id>=0||pending.has(note.id)||!text(note.text)||
        !Number.isSafeInteger(note.block)||note.block<0||!Number.isSafeInteger(note.start)||note.start<0) fail('Invalid pending source block')
      pending.set(note.id,note)
    }
    for(const scope of scopes) {
      const note=pending.get(scope.note)
      if(!note||!Number.isSafeInteger(scope.start)||!Number.isSafeInteger(scope.end)||scope.start<0||scope.end<=scope.start||scope.end>note.text.length) fail('Invalid authorized source range')
      const list=ranges.get(scope.note)??[]
      if(list.some(r=>scope.start<r.end&&r.start<scope.end)) fail('Overlapping authorized source ranges')
      list.push({...scope});ranges.set(scope.note,list)
    }
    for(const [id,list] of ranges) {
      const note=pending.get(id)
      for(const range of list) {
        const quote=note.text.slice(range.start,range.end),start=note.start+range.start
        if(!text(quote)) fail('Empty authorized source range')
        range.saved=Number(db.prepare('INSERT INTO notes(profile,space,topic,quote,time,source) VALUES(?,?,?,?,?,?)').run(
          input.profile,source.space,'原话',quote,source.time,JSON.stringify([source.session,source.source,note.block,start])).lastInsertRowid)
        db.prepare('INSERT INTO memory_blocks(source,note,block,start) VALUES(?,?,?,?)').run(source.id,range.saved,note.block,start)
      }
    }
    const mapEvidence=refs=>refs.map(ref=> {
      if(!pending.has(ref.note)) {if(ref.note<0) fail('Unknown pending source');return {...ref}}
      const note=pending.get(ref.note),start=ref.start??note.text.indexOf(ref.quote),end=ref.end??start+ref.quote.length
      const range=(ranges.get(ref.note)??[]).find(r=>start>=r.start&&end<=r.end)
      if(!range||!text(ref.quote)||note.text.slice(start,end)!==ref.quote) fail('Evidence outside authorized source range')
      return {...ref,note:range.saved,start:start-range.start,end:end-range.start}
    })
    const mapped={...result,records:(result.records??[]).map(r=>({...r,evidence:mapEvidence(r.evidence)})),
      corrections:(result.corrections??[]).map(c=>({...c,evidence:mapEvidence(c.evidence)})),
      ...(result.activity?{activity:{...result.activity,...mapEvidence([{note:result.activity.note,quote:result.activity.quote}])[0]}}:{})}
    return commitMemory(db,input,mapped,options)
  })
}
export function readMemory(db,{profile,id}) {
  const row=db.prepare('SELECT * FROM memory_records WHERE profile=? AND id=?').get(profile,id)
  if(!row) return null
  return {...row,topics:db.prepare('SELECT topic FROM memory_topics WHERE record=? ORDER BY topic').all(id).map(x=>x.topic),
    evidence:db.prepare(`SELECT e.*,explore_together_memory_slice(n.quote,e.start,e.end) AS quote,b.block,b.start AS block_start,s.session,s.source AS message
      FROM memory_evidence e JOIN notes n ON n.id=e.note JOIN memory_blocks b ON b.note=n.id JOIN memory_sources s ON s.id=e.source WHERE e.record=? ORDER BY e.source,e.note,e.start`).all(id),
    corrections:db.prepare('SELECT * FROM memory_corrections WHERE profile=? AND (from_record=? OR to_record=?)').all(profile,id,id)}
}
export function queryMemory(db,{profile,query='',topic,kind,limit=null,includeArchived=true,includeInvalidated=false,includeEvidence=true,now=Date.now(),halfLife=180*86400000}) {
  if(!Number.isSafeInteger(profile)||typeof query!=='string'||limit!==null&&(!Number.isSafeInteger(limit)||limit<0)) fail('Invalid memory query')
  const filters=['r.profile=?'],args=[profile],allTokens=terms(query)
  const tokens=allTokens.filter(token=>!/^\p{Script=Han}$/u.test(token)||allTokens.length===1)
  if(!includeInvalidated) filters.push('r.invalidated=0')
  if(!includeArchived) filters.push('r.archived=0')
  if(topic) {filters.push('EXISTS(SELECT 1 FROM memory_topics t WHERE t.record=r.id AND t.topic=?)');args.push(topic)}
  if(kind) {filters.push('r.kind=?');args.push(kind)}
  let ranking=''
  if(tokens.length) {
    filters.push(`r.id IN (SELECT record FROM memory_terms WHERE profile=? AND term IN (${tokens.map(()=>'?').join(',')}))`);args.push(profile,...tokens)
    ranking=`instr(lower(r.claim),lower(?))>0 DESC,(SELECT COUNT(*) FROM memory_terms mt WHERE mt.record=r.id AND mt.profile=? AND mt.term IN (${tokens.map(()=>'?').join(',')})) DESC,`
    args.push(query,profile,...tokens)
  } else if(query.trim()) filters.push('0')
  if(!Number.isFinite(+new Date(now))||!(halfLife>0)) fail('Invalid temporal query configuration')
  const temporal=`CASE WHEN r.kind IN ('hypothesis','state') AND r.last_support IS NOT NULL
    THEN -2*(1-pow(2,-max(0,(julianday(?)-julianday(r.last_support))*86400000)/?)) ELSE 0 END`
  args.push(new Date(now).toISOString(),halfLife)
  const sql=`SELECT r.* FROM memory_records r WHERE ${filters.join(' AND ')} ORDER BY ${ranking}${temporal} DESC,r.id DESC${limit===null?'':' LIMIT ?'}`
  if(limit!==null) args.push(limit)
  const rows=db.prepare(sql).all(...args)
  if(!rows.length) return []
  const ids=rows.map(row=>row.id),seedSet=new Set(ids)
  // Expand correction relationships in one cycle-safe recursive query. A matching
  // old claim must carry its newer correction even when the replacement text does
  // not contain the search terms.
    const related=db.prepare(`WITH RECURSIVE closure(id) AS (
    SELECT CAST(value AS INTEGER) FROM json_each(?)
    UNION
    SELECT CASE WHEN c.from_record=closure.id THEN c.to_record ELSE c.from_record END
      FROM memory_corrections c JOIN closure ON c.from_record=closure.id OR c.to_record=closure.id
      WHERE c.profile=? LIMIT ?
  ) SELECT r.* FROM closure JOIN memory_records r ON r.id=closure.id
    WHERE r.profile=? ORDER BY r.id`).all(JSON.stringify(ids),profile,ids.length+2501,profile)
  if(related.length>ids.length+2500) fail('Correction closure exceeds safe query size')
  if(!includeInvalidated&&related.some(row=>row.invalidated)) fail('Correction evidence changed and requires rebuilding before query')
  const ordered=[...rows,...related.filter(row=>!seedSet.has(row.id))]
  if(includeEvidence) return ordered.map(row=>readMemory(db,{profile,id:row.id}))
  const closureIds=JSON.stringify(ordered.map(row=>row.id))
  const topicRows=db.prepare('SELECT record,topic FROM memory_topics WHERE record IN (SELECT value FROM json_each(?)) ORDER BY record,topic').all(closureIds)
  const corrections=db.prepare('SELECT * FROM memory_corrections WHERE profile=? AND (from_record IN (SELECT value FROM json_each(?)) OR to_record IN (SELECT value FROM json_each(?))) ORDER BY id').all(profile,closureIds,closureIds)
  const byTopic=new Map(),byCorrection=new Map()
  for(const row of topicRows) byTopic.set(row.record,[...(byTopic.get(row.record)??[]),row.topic])
  for(const row of corrections) for(const id of [row.from_record,row.to_record]) byCorrection.set(id,[...(byCorrection.get(id)??[]),row])
  return ordered.map(row=>({...row,topics:byTopic.get(row.id)??[],corrections:byCorrection.get(row.id)??[]}))
}
export function positiveHypotheses(db,{profile,topic,limit=8}={}) {
  if(!Number.isSafeInteger(profile)||!Number.isSafeInteger(limit)||limit<1) fail('Invalid hypothesis query')
  const rows=db.prepare(`SELECT r.id,r.claim,r.score,r.last_support FROM memory_records r
    WHERE r.profile=? AND r.kind='hypothesis' AND r.invalidated=0 AND r.archived=0 AND r.score>0
      AND (? IS NULL OR EXISTS(SELECT 1 FROM memory_topics t WHERE t.record=r.id AND t.topic=?))
    ORDER BY r.score DESC,r.last_support DESC,r.id DESC LIMIT ?`).all(profile,topic??null,topic??null,limit)
  return rows.map(row=>({id:row.id,claim:row.claim,score:row.score,time:row.last_support,
    topics:db.prepare('SELECT topic FROM memory_topics WHERE record=? ORDER BY topic').all(row.id).map(t=>t.topic)}))
}
export function deleteMemory(db,{profile,id}) {
  return atomic(db,()=> {
    const result=db.prepare('DELETE FROM memory_records WHERE profile=? AND id=?').run(profile,id)
    if(result.changes) db.prepare('UPDATE profiles SET generation=generation+1 WHERE id=?').run(profile)
    return !!result.changes
  })
}
export function archiveMemory(db,{profile,id,archived=true}) {
  if(typeof archived!=='boolean') fail('Invalid archive state')
  return !!db.prepare('UPDATE memory_records SET archived=?,version=version+1 WHERE profile=? AND id=?').run(+archived,profile,id).changes
}
export function deleteMemorySource(db,{profile,id}) {
  return atomic(db,()=> {
    const notes=db.prepare('SELECT b.note FROM memory_blocks b JOIN memory_sources s ON s.id=b.source WHERE s.profile=? AND s.id=?').all(profile,id)
    for(const {note} of notes) db.prepare('DELETE FROM notes WHERE profile=? AND id=?').run(profile,note)
    // Keep only the source identity as a tombstone, never resurrect deleted text.
    return notes.length>0
  })
}
