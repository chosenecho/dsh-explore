import { queryMemory, readMemory } from './memory-store.mjs'
import { detail as activityDetail, search as searchActivities } from './activities.mjs'

export const memoryDimensions = ['物质条件', '社会关系', '身份', '经历', '能力', '兴趣', '观念', '活动', '可能性']

const recordLimit = 500
const activityLimit = 100
const eventLimit = 500
const noteLimit = 100
const searchRecordLimit = 50
const searchActivityLimit = 30
const searchNoteLimit = 30

function evidenceTimes(db, records) {
  if (!records.length) return new Map()
  const ids = JSON.stringify(records.map(record => record.id))
  return new Map(db.prepare(`SELECT record, MIN(time) AS first, MAX(time) AS last, COUNT(*) AS count
    FROM memory_evidence WHERE record IN (SELECT value FROM json_each(?)) GROUP BY record`).all(ids)
    .map(row => [row.record, row]))
}

function activityRows(db, profile, limit = activityLimit) {
  return db.prepare(`SELECT a.id, a.title, a.space, n.time, n.quote,
      e.progress, e.decision, e.question, e.file, e.related, e.reason, r.title AS relatedTitle
    FROM activities a
    JOIN activity_events e ON e.note=(SELECT MAX(note) FROM activity_events WHERE activity=a.id)
    JOIN notes n ON n.id=e.note AND n.profile=a.profile AND n.space=a.space
    LEFT JOIN activities r ON r.id=e.related AND r.profile=a.profile AND r.space=a.space
    WHERE a.profile=? ORDER BY n.time DESC, n.id DESC LIMIT ?`).all(profile, limit)
}

export function personalSpace(db, { profile, before = Number.MAX_SAFE_INTEGER } = {}) {
  if (!Number.isSafeInteger(profile)) return null
  const owner = db.prepare('SELECT id, name, since, generation, created FROM profiles WHERE id=?').get(profile)
  if (!owner) return null
  const records = queryMemory(db, { profile, limit: recordLimit, includeArchived: true, includeEvidence: false })
  const times = evidenceTimes(db, records)
  const datedRecords = records.map(record => ({
    ...record,
    firstEvidence: times.get(record.id)?.first ?? null,
    lastEvidence: times.get(record.id)?.last ?? null,
    evidenceCount: times.get(record.id)?.count ?? 0,
  }))
  const activities = activityRows(db, profile)
  const events = db.prepare(`SELECT a.id AS activityId, a.title, n.time, n.quote,
      e.progress, e.decision, e.question, e.file, e.related, e.reason, r.title AS relatedTitle
    FROM activity_events e
    JOIN activities a ON a.id=e.activity AND a.profile=?
    JOIN notes n ON n.id=e.note AND n.profile=a.profile AND n.space=a.space
    LEFT JOIN activities r ON r.id=e.related AND r.profile=a.profile AND r.space=a.space
    ORDER BY n.time DESC, n.id DESC LIMIT ?`).all(profile, eventLimit)
  const notes = db.prepare(`SELECT id, space, topic, time, quote FROM notes
    WHERE profile=? AND id<? ORDER BY id DESC LIMIT ?`).all(profile, before, noteLimit + 1)
  const counts = {
    records: db.prepare('SELECT COUNT(*) AS n FROM memory_records WHERE profile=? AND invalidated=0').get(profile).n,
    activities: db.prepare('SELECT COUNT(*) AS n FROM activities WHERE profile=?').get(profile).n,
    notes: db.prepare('SELECT COUNT(*) AS n FROM notes WHERE profile=?').get(profile).n,
  }
  return {
    profile: owner,
    records: datedRecords,
    activities,
    events,
    notes: notes.slice(0, noteLimit),
    more: notes.length > noteLimit,
    counts,
    limits: { records: recordLimit, activities: activityLimit, events: eventLimit },
  }
}

export function readActivity(db, { profile, id, before = Number.MAX_SAFE_INTEGER } = {}) {
  if (!Number.isSafeInteger(profile) || !Number.isSafeInteger(id) || id < 1) return null
  return activityDetail(db, { profile, global: true, space: null }, id, before) ?? null
}

export function findActivities(db, { profile, query = '' } = {}) {
  if (!Number.isSafeInteger(profile)) return []
  return searchActivities(db, { profile, global: true, space: null }, String(query).trim(), 100)
}

export function readPersonalMemory(db, { profile, id } = {}) {
  if (!Number.isSafeInteger(profile) || !Number.isSafeInteger(id) || id < 1) return null
  const memory = readMemory(db, { profile, id })
  if (!memory) return null
  const corrections = new Map(memory.corrections.map(correction => [correction.id, { ...correction, evidence: [] }]))
  if (!corrections.size) return {...memory, corrections: []}
  const evidence = db.prepare(`SELECT ce.correction,ce.note,ce.start,ce.end,n.time,
      explore_memory_slice(n.quote,ce.start,ce.end) AS quote,s.session,s.source AS message
    FROM memory_corrections c
    JOIN memory_correction_evidence ce ON ce.correction=c.id
    JOIN notes n ON n.id=ce.note AND n.profile=c.profile
    JOIN memory_blocks b ON b.note=n.id
    JOIN memory_sources s ON s.id=b.source AND s.profile=c.profile
    WHERE c.profile=? AND (c.from_record=? OR c.to_record=?)
    ORDER BY n.time,n.id,ce.start`).all(profile, id, id)
  for (const row of evidence) {
    const { correction, ...link } = row
    corrections.get(correction)?.evidence.push(link)
  }
  return {...memory, corrections: memory.corrections.map(correction => corrections.get(correction.id))}
}

export function searchPersonalSpace(db, { profile, query = '' } = {}) {
  if (!Number.isSafeInteger(profile) || typeof query !== 'string') {
    return {records:[], activities:[], notes:[], more:{records:false,activities:false,notes:false}}
  }
  query = query.trim()
  if (!query) {
    return {records:[], activities:[], notes:[], more:{records:false,activities:false,notes:false}}
  }
  const records = queryMemory(db, {
    profile,
    query,
    limit:searchRecordLimit,
    includeArchived:true,
    includeEvidence:false,
  })
  const allActivities = searchActivities(db, { profile, global:true, space:null }, query, searchActivityLimit + 1)
  const notes = db.prepare(`SELECT id,space,topic,time,quote FROM notes
    WHERE profile=? AND (instr(lower(COALESCE(quote,'')),lower(?))>0
      OR instr(lower(COALESCE(topic,'')),lower(?))>0)
    ORDER BY id DESC LIMIT ?`).all(profile, query, query, searchNoteLimit + 1)
  return {
    records,
    activities: allActivities.slice(0, searchActivityLimit),
    notes: notes.slice(0, searchNoteLimit),
    more: {
      records: records.length >= searchRecordLimit,
      activities: allActivities.length > searchActivityLimit,
      notes: notes.length > searchNoteLimit,
    },
  }
}
