// Read-only personal space projection over the file-memory store, plus the
// explicit management actions the settings page is allowed to take (archive /
// unarchive, delete file or subtree, delete one piece of evidence).
//
// Nothing in this module reads the legacy memory_* / votes / notes / activities
// tables. Every projection is scoped to one profile id and built from
// MemoryStore / MemoryContext, so the settings page sees exactly the same
// Markdown files, evidence ledger and audit log the model tools use.

import { Buffer } from 'node:buffer'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import {
  MemoryStore,
  MemoryError,
  ROOTS,
  ROOT_FILE_NAMES,
  MEMORY_INDEX_FILE,
  ARCHIVE_DIRECTORY,
  MAX_INDEX_CHARS,
  parseMemoryFile,
  parseActivityEvent,
} from './memory-files.mjs'
import { MemoryContext } from './memory-context.mjs'

export const memoryDimensions = ['物质条件', '社会关系', '身份', '经历', '能力', '兴趣', '观念', '活动', '可能性']
export const EVIDENCE_PAGE_SIZE = 100
const MAX_PATH_INPUT = 240
const MAX_AUDIT_ROWS = 500

function openStore(db, profile) {
  if (!Number.isSafeInteger(profile) || profile < 1) throw new MemoryError('invalid_profile', '档案不存在')
  return new MemoryStore(db, profile)
}

function validPathInput(path) {
  return typeof path === 'string' && path.length > 0 && path.length <= MAX_PATH_INPUT && !/[\x00-\x1f\u007f]/.test(path)
}

// Make sure an existing profile has nine root files + a generated MEMORY.md.
// Idempotent; used when a profile is created, first enabled, or opened here.
export function ensurePersonalSpace(db, profile) {
  return openStore(db, profile).ensure()
}

function normalizeLinks(links, archivedByOriginal) {
  const out = []
  for (const link of links || []) {
    if (!link || link.kind === 'evidence') continue
    if (link.kind === 'relative') {
      const label = link.label || link.path || link.target || ''
      if (link.status === 'ok') {
        out.push({kind: 'file', path: link.path, label, exists: true, archived: false, target: link.target})
      } else if (link.status === 'archived') {
        const archivedPath = archivedByOriginal.get(link.path)
        if (archivedPath) out.push({kind: 'file', path: archivedPath, openPath: archivedPath, label, exists: true, archived: true, target: link.target})
        else out.push({kind: 'directory', path: link.path, label, archived: true, target: link.target})
      } else if (link.status === 'directory') {
        out.push({kind: 'directory', path: link.path, label, target: link.target})
      } else if (link.status === 'missing') {
        out.push({kind: 'file', path: link.path, label, exists: false, archived: false, target: link.target})
      } else {
        out.push({kind: 'invalid', label, target: link.target})
      }
    } else if (link.kind === 'external') {
      out.push({kind: 'external', label: link.label || link.target || '', target: link.target})
    } else if (link.kind === 'anchor') {
      continue
    } else {
      out.push({kind: 'invalid', label: link.label || '', target: link.target})
    }
  }
  return out
}

function normalizeCitations(annotations) {
  const citations = []
  const seen = new Set()
  for (const citation of annotations.citations || []) {
    if (seen.has(citation.id)) continue
    seen.add(citation.id)
    citations.push({id: citation.id, label: citation.label || ('原话 #' + citation.id), quote: citation.quote, time: citation.time, valid: true})
  }
  const invalid = []
  for (const id of annotations.invalidEvidenceRefs || []) {
    if (!invalid.includes(id)) invalid.push(id)
    if (!seen.has(id)) {
      seen.add(id)
      citations.push({id, label: typeof id === 'number' ? '原话 #' + id : '原话引用', quote: null, time: null, valid: false})
    }
  }
  return {citations, invalidEvidenceRefs: invalid}
}

// Number of evidence references in one file whose ledger row is gone. Reads the
// file once and annotates that exact content: works for active files, archived
// copies, child files and activity events (their front-matter evidence list is
// included by MemoryContext.annotate).
function invalidEvidenceCount(store, context, path) {
  try {
    const raw = store.read(path, {allowArchived: true})
    const annotations = context.annotate(raw.path, raw.content)
    return (annotations.invalidEvidenceRefs || []).length
  } catch { return 0 }
}

const ARCHIVE_STAMP_PATTERN = /@(\d{8}T\d{9}Z)(?:-(\d+))?(?=\.md$)/

function compareRank(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue
    if (typeof a[i] === 'number' && typeof b[i] === 'number') return a[i] - b[i]
    return String(a[i]) < String(b[i]) ? -1 : 1
  }
  return 0
}

// Pick the newest archived copy for every original path. The first archive copy
// is `.archive/<original>`; later copies of the same path are named
// `.archive/<stem>@<stamp>[-n].md`. Rank by archive audit time, then file mtime,
// then the @timestamp/counter in the name, so a parent file's archived link and
// the file reader agree on the most recent copy instead of the first one.
function latestArchivedByOriginal(store, archivedEntries, auditRows) {
  const archivedAt = new Map()
  for (const row of auditRows || []) {
    if (row.action !== 'archive') continue
    const archivedPath = row.detail && typeof row.detail === 'object' ? row.detail.archivedPath : null
    if (!archivedPath) continue
    const time = Date.parse(row.time) || 0
    if (!(archivedAt.get(archivedPath) >= time)) archivedAt.set(archivedPath, time)
  }
  let archiveRoot = null
  try { archiveRoot = store.paths().archiveRoot } catch { archiveRoot = null }
  const best = new Map()
  for (const entry of archivedEntries || []) {
    if (!entry || entry.archived !== true) continue
    const originalPath = entry.originalPath || String(entry.path).replace(/^\.archive\//, '')
    let mtime = 0
    if (archiveRoot && String(entry.path).startsWith(ARCHIVE_DIRECTORY + '/')) {
      try {
        const relative = String(entry.path).slice(ARCHIVE_DIRECTORY.length + 1).split('/')
        const stat = statSync(join(archiveRoot, ...relative), {throwIfNoEntry: false})
        if (stat) mtime = stat.mtimeMs || 0
      } catch { /* fall through to audit time / name stamp */ }
    }
    const match = ARCHIVE_STAMP_PATTERN.exec(String(entry.path))
    const stamp = match ? match[1] : ''
    const counter = match && match[2] ? Number(match[2]) : 0
    const rank = [archivedAt.get(entry.path) || 0, mtime, stamp, counter, String(entry.path)]
    const previous = best.get(originalPath)
    if (!previous || compareRank(rank, previous.rank) > 0) best.set(originalPath, {path: entry.path, rank})
  }
  return new Map([...best.entries()].map(([original, winner]) => [original, winner.path]))
}

// Normalise one activity event (from readActivity or a parsed event) into the
// fixed-column shape shared by the activities page, timeline and file reader.
function normalizeActivity(store, event, relatedTitle) {
  const citations = []
  const invalid = []
  const seen = new Set()
  for (const citation of event.citations || []) {
    if (seen.has(citation.id)) continue
    seen.add(citation.id)
    citations.push({id: citation.id, label: citation.label || ('原话 #' + citation.id), quote: citation.quote, time: citation.time, valid: true})
  }
  if (!event.citations) {
    for (const id of event.evidence || []) {
      if (seen.has(id)) continue
      const row = store.evidence(id)
      if (row) {
        seen.add(id)
        citations.push({id: row.id, label: '原话 #' + row.id, quote: row.quote, time: row.time, valid: true})
      } else {
        invalid.push(id)
        citations.push({id, label: typeof id === 'number' ? '原话 #' + id : '原话引用', quote: null, time: null, valid: false})
      }
    }
  }
  for (const id of event.invalidEvidenceRefs || []) {
    if (!invalid.includes(id)) invalid.push(id)
    if (!seen.has(id)) {
      seen.add(id)
      citations.push({id, label: typeof id === 'number' ? '原话 #' + id : '原话引用', quote: null, time: null, valid: false})
    }
  }
  const result = {
    path: event.path || null,
    activityId: event.activityId,
    title: event.title,
    eventId: event.eventId,
    time: event.time,
    progress: event.progress || '',
    evidence: citations,
    invalidEvidenceRefs: invalid,
    body: event.body || '',
  }
  for (const key of ['decision', 'question', 'file', 'related', 'reason']) {
    if (event[key] !== undefined && event[key] !== null && event[key] !== '') result[key] = event[key]
  }
  if (event.receipt) result.receipt = {path: event.receipt.path, ...(event.receipt.tool ? {tool: event.receipt.tool} : {})}
  if (relatedTitle) result.relatedTitle = relatedTitle
  return result
}

const ACTION_LABEL = {
  create: '新建文件', replace: '改写文件', delete: '删除文件', move: '移动文件', move_to: '移动文件', activity: '写入活动事件',
  delete_file: '删除文件', delete_tree: '删除目录', delete_archived: '删除归档文件', delete_evidence: '删除原话',
  archive: '归档文件', unarchive: '取消归档', rebuild: '重建索引', recover: '崩溃恢复', index: '更新索引',
}

function auditDetailText(row) {
  const parts = []
  if (row.beforeSha || row.afterSha) {
    parts.push('版本 ' + (row.beforeSha ? String(row.beforeSha).slice(0, 8) + ' → ' + String(row.afterSha || '无').slice(0, 8) : String(row.afterSha).slice(0, 8)))
  }
  if (row.evidenceIds && row.evidenceIds.length) parts.push('原话 ' + row.evidenceIds.map(id => '#' + id).join('、'))
  if (row.activityId) parts.push('活动 ' + row.activityId + (row.eventId ? ' / ' + row.eventId : ''))
  const detail = row.detail
  if (detail && typeof detail === 'object') {
    if (detail.archivedPath) parts.push('归档至 ' + detail.archivedPath)
    if (detail.from) parts.push('来自 ' + detail.from)
    if (detail.tree) parts.push('目录 ' + detail.tree)
    if (Array.isArray(detail.affected) && detail.affected.length) parts.push('需复核：' + detail.affected.join('、'))
    if (Array.isArray(detail.archivedAffected) && detail.archivedAffected.length) parts.push('归档中需复核：' + detail.archivedAffected.join('、'))
  } else if (typeof detail === 'string' && detail) {
    parts.push(detail)
  }
  return parts.join(' · ')
}

function buildTimeline(activityEvents, auditRows, knownPaths) {
  const eventPaths = new Set(activityEvents.map(event => event.path))
  const items = []
  for (const event of activityEvents) {
    const extra = []
    if (event.decision) extra.push('决定 · ' + event.decision)
    if (event.question) extra.push('未决 · ' + event.question)
    if (event.file) extra.push('文件 · ' + event.file)
    items.push({
      key: 'activity:' + event.path + ':' + event.eventId,
      kind: 'activity', time: event.time,
      title: event.progress,
      meta: '活动进展 · ' + event.title,
      detail: extra.join(' · '),
      path: event.path,
    })
  }
  for (const row of auditRows) {
    if (row.action === 'index') continue
    if (row.action === 'delete_evidence') {
      items.push({
        key: 'op:' + row.id, kind: 'file', time: row.time,
        title: '删除原话 ' + (row.evidenceIds || []).map(id => '#' + id).join('、'),
        meta: '证据变化 · 删除原话', detail: auditDetailText(row), path: null,
      })
      continue
    }
    if (row.activityId && row.eventId && row.path && eventPaths.has(row.path)) continue
    const archivedPath = row.detail && typeof row.detail === 'object' ? row.detail.archivedPath : null
    const openPath = row.path && knownPaths.has(row.path) ? row.path
      : (archivedPath && knownPaths.has(archivedPath) ? archivedPath : null)
    items.push({
      key: 'op:' + row.id, kind: 'file', time: row.time,
      title: row.path || '索引维护',
      meta: '文件变化 · ' + (ACTION_LABEL[row.action] || row.action || '变更'),
      detail: auditDetailText(row),
      path: openPath,
    })
  }
  items.sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0))
  return items
}

function evidenceView(store, row) {
  return {
    id: row.id, quote: row.quote, time: row.time, created: row.created,
    referencedBy: store.referencesToEvidence(row.id),
  }
}

// Latest EVIDENCE_PAGE_SIZE evidence rows (newest first) with the active
// memory files that still cite each one.
function evidenceSlice(store, before) {
  let rows = store.listEvidence()
  if (Number.isSafeInteger(before)) rows = rows.filter(row => row.id < before)
  rows.sort((a, b) => b.id - a.id)
  const more = rows.length > EVIDENCE_PAGE_SIZE
  return {evidence: rows.slice(0, EVIDENCE_PAGE_SIZE).map(row => evidenceView(store, row)), more}
}

// Explicit evidence page for "load earlier" in the management tab.
export function evidencePage(db, { profile, before } = {}) {
  const store = openStore(db, profile)
  return evidenceSlice(store, before)
}

// Full space snapshot for the settings page: generated L1 index, nine roots,
// every active and archived file (plus directories), activities, audit, the
// latest evidence rows, and a merged timeline.
export function personalSpace(db, { profile } = {}) {
  const store = openStore(db, profile)
  const context = new MemoryContext(store)
  let index = null
  try { store.ensure() } catch { /* surface what is readable below */ }
  try {
    const built = store.readIndex({repair: true})
    index = {path: MEMORY_INDEX_FILE, content: built.content, length: built.length, limit: built.limit}
  } catch {
    index = {path: MEMORY_INDEX_FILE, content: '（自动索引暂时无法生成，请检查主题文件格式或长度。）', length: null, limit: MAX_INDEX_CHARS, unavailable: true}
  }

  const listed = store.list({includeArchived: true})
  const activeFiles = []
  const archivedFiles = []
  for (const entry of listed) {
    if (entry.kind === 'index') continue
    if (entry.exists === false) continue
    const archived = !!entry.archived || String(entry.path).startsWith(ARCHIVE_DIRECTORY + '/')
    if (archived) {
      let name = entry.name || '', description = entry.description || '', updated = entry.updated || null
      try {
        const raw = store.read(entry.path, {allowArchived: true})
        const original = entry.originalPath || ''
        if (original.startsWith('activities/')) {
          const event = parseActivityEvent(raw.content)
          name = event.title + ' · ' + event.progress
          updated = event.time || updated
        } else {
          const parsed = parseMemoryFile(raw.content)
          name = parsed.name
          description = parsed.description
          updated = parsed.updated || updated
        }
      } catch { /* malformed archived file: show the path as-is */ }
      const originalPath = entry.originalPath || entry.path.replace(/^\.archive\//, '')
      archivedFiles.push({
        path: entry.path, originalPath, kind: 'archive', archived: true, exists: true, isDirectory: false,
        name: name || originalPath, description, updated, size: entry.size ?? null,
        sha256: entry.sha256 || null, depth: Math.max(0, entry.path.split('/').length - 1),
        archivable: true, deletable: true,
        invalidEvidenceRefs: invalidEvidenceCount(store, context, entry.path),
      })
      continue
    }
    activeFiles.push({
      path: entry.path, originalPath: null, kind: entry.kind, archived: false, exists: true, isDirectory: false,
      name: entry.name || entry.path, description: entry.description || '', updated: entry.updated || entry.time || null,
      size: entry.size ?? null, sha256: entry.sha256 || null, depth: Math.max(0, entry.path.split('/').length - 1),
      archivable: entry.kind !== 'index', deletable: true,
      invalidEvidenceRefs: invalidEvidenceCount(store, context, entry.path),
    })
  }

  // Directories that currently contain active files (deletable/archivable as a subtree).
  const directoryPaths = new Set()
  for (const file of activeFiles) {
    const parts = file.path.split('/')
    for (let i = 1; i < parts.length; i++) directoryPaths.add(parts.slice(0, i).join('/'))
  }
  const directories = [...directoryPaths].sort((a, b) => a.localeCompare(b)).map(path => {
    const invalid = activeFiles.filter(file => file.path.startsWith(path + '/'))
      .reduce((sum, file) => sum + (file.invalidEvidenceRefs || 0), 0)
    return {
      path, originalPath: null, kind: 'directory', archived: false, exists: true, isDirectory: true,
      name: path, description: '', updated: null, size: null, sha256: null,
      depth: path.split('/').length - 1, archivable: true, deletable: true, invalidEvidenceRefs: invalid,
    }
  })

  const rootOrder = new Map(ROOT_FILE_NAMES.map((file, i) => [file, i]))
  const roots = ROOTS.map(root => {
    const entry = activeFiles.find(file => file.path === root.file)
    const related = activeFiles.filter(file => file.path.startsWith(root.key + '/'))
    const children = related.length
    const invalidEvidenceRefs = (entry ? entry.invalidEvidenceRefs || 0 : 0)
      + related.reduce((sum, file) => sum + (file.invalidEvidenceRefs || 0), 0)
    return {
      path: root.file, key: root.key,
      name: entry ? entry.name : root.name,
      description: entry ? entry.description : '暂无记录',
      updated: entry ? entry.updated : null,
      exists: !!entry, children, invalidEvidenceRefs,
    }
  })
  const rootEntries = activeFiles.filter(file => rootOrder.has(file.path)).sort((a, b) => rootOrder.get(a.path) - rootOrder.get(b.path))
  const treeEntries = [...directories, ...activeFiles.filter(file => !rootOrder.has(file.path))].sort((a, b) => a.path.localeCompare(b.path))
  const files = [...rootEntries, ...treeEntries, ...archivedFiles]

  // Activities, grouped by activity id and flattened newest first.
  const rawGroups = store.listActivities()
  const titleById = new Map(rawGroups.map(group => [group.id, group.title]))
  const activityGroups = rawGroups.map(group => ({
    activityId: group.id, title: group.title, latestTime: group.latestTime,
    events: group.events.map(event => normalizeActivity(store, event, event.related ? (titleById.get(event.related) || null) : null)),
  }))
  const activities = activityGroups.flatMap(group => group.events)
  activities.sort((a, b) => (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0))

  const audit = store.audit({limit: MAX_AUDIT_ROWS})
  const evidenceTotal = store.listEvidence().length
  const evidence = evidenceSlice(store, undefined)
  const knownPaths = new Set([...activeFiles.map(file => file.path), ...archivedFiles.map(file => file.path)])
  const timeline = buildTimeline(activities, audit, knownPaths)

  return {
    index,
    roots,
    files,
    activities,
    activityGroups,
    audit,
    evidence: evidence.evidence,
    moreEvidence: evidence.more,
    timeline,
    counts: {
      files: activeFiles.length,
      children: activeFiles.filter(file => file.kind === 'child').length,
      archived: archivedFiles.length,
      activities: activities.length,
      activityGroups: activityGroups.length,
      evidence: evidenceTotal,
      audit: audit.length,
      invalidFiles: activeFiles.filter(file => (file.invalidEvidenceRefs || 0) > 0).length,
    },
  }
}

// Read one file exactly as stored (Markdown body, relative links, evidence
// citations with each quote's own date, invalid markers, audit rows). Archived
// paths may be read explicitly from the settings page.
export function readSpaceFile(db, { profile, path } = {}) {
  if (!validPathInput(path)) throw new MemoryError('invalid_path', '路径无效')
  const store = openStore(db, profile)
  const context = new MemoryContext(store)
  const raw = store.read(path, {allowArchived: true})
  const annotations = context.annotate(raw.path)
  let allAudit = []
  try { allAudit = store.audit({limit: MAX_AUDIT_ROWS}) } catch { allAudit = [] }
  const content = raw.content
  const normalized = normalizeCitations(annotations)
  const archived = raw.kind === 'archive'
  const originalPath = raw.originalPath || (archived ? raw.path.replace(/^\.archive\//, '') : null)
  const isActivity = raw.kind === 'activity' || (archived && String(originalPath || '').startsWith('activities/'))
  let body = content
  let name = raw.name || raw.path
  let description = raw.description || ''
  let updated = raw.updated || null
  let activity = null
  if (raw.kind === 'index') {
    name = '个人记忆索引'
    body = content
  } else if (isActivity) {
    let event = null
    if (!archived) { try { event = store.readActivity(raw.path) } catch { event = null } }
    if (!event) { try { event = parseActivityEvent(content) } catch { event = null } }
    if (event) {
      let relatedTitle = null
      if (event.related) {
        try { relatedTitle = store.listActivities().find(group => group.id === event.related)?.title || null } catch { relatedTitle = null }
      }
      activity = normalizeActivity(store, event, relatedTitle)
      activity.evidence = normalized.citations
      activity.invalidEvidenceRefs = normalized.invalidEvidenceRefs
      name = event.title
      description = event.progress || ''
      updated = event.time || updated
      body = event.body || ''
    }
  } else {
    try {
      const parsed = parseMemoryFile(content)
      name = parsed.name
      description = parsed.description
      updated = parsed.updated || updated
      body = parsed.body
    } catch { body = content }
  }

  let archivedByOriginal = new Map()
  if ((annotations.links || []).some(link => link.kind === 'relative' && link.status === 'archived')) {
    try {
      archivedByOriginal = latestArchivedByOriginal(store, store.list({includeArchived: true}), allAudit)
    } catch { archivedByOriginal = new Map() }
  }
  const links = normalizeLinks(annotations.links, archivedByOriginal)

  const auditRows = allAudit.filter(row => row.path === raw.path
    || (row.detail && typeof row.detail === 'object' && (row.detail.archivedPath === raw.path || row.detail.from === raw.path)))

  return {
    path: raw.path,
    originalPath,
    kind: raw.kind,
    archived,
    name,
    description,
    updated,
    size: Buffer.byteLength(content, 'utf8'),
    version: raw.version,
    content,
    body,
    links,
    citations: normalized.citations,
    invalidEvidenceRefs: normalized.invalidEvidenceRefs,
    activity,
    audit: auditRows,
  }
}

// Explicit settings search: covers active files AND archived versions. Uses the
// same local lexical index the model tools use; no embeddings or network.
export function searchSpace(db, { profile, query } = {}) {
  if (typeof query !== 'string') throw new MemoryError('invalid_request', 'query 必须是字符串')
  const q = query.trim()
  if (!q) return {query: '', results: [], total: 0}
  if ([...q].length > 200) throw new MemoryError('invalid_request', 'query 过长')
  const store = openStore(db, profile)
  const context = new MemoryContext(store)
  const found = context.search(q, {includeArchived: true, offset: 0, limit: 50})
  const results = (found.hits || []).map(hit => ({
    path: hit.path,
    title: hit.name || hit.path,
    description: hit.description || '',
    snippet: hit.snippet || '',
    archived: !!hit.archived,
    originalPath: hit.originalPath || null,
    updated: hit.updated || hit.time || null,
    kind: hit.activityId ? 'activity' : (hit.archived ? 'archive' : 'file'),
  }))
  return {query: q, results, total: found.total || results.length}
}

// Archive or unarchive one file / directory subtree. Paths in each direction
// are validated by MemoryStore (archived paths must start with .archive/).
export function archiveSpaceFile(db, { profile, path, archived } = {}) {
  if (typeof path !== 'string' || !path || path.length > MAX_PATH_INPUT + 32) throw new MemoryError('invalid_path', '路径无效')
  if (typeof archived !== 'boolean') throw new MemoryError('invalid_request', 'archived 必须是布尔值')
  const store = openStore(db, profile)
  if (archived) {
    const result = store.archive(path)
    return {ok: true, archived: true, path, opId: result.opId, time: result.time, affected: result.archived}
  }
  const result = store.unarchive(path)
  return {ok: true, archived: false, path, opId: result.opId, time: result.time, affected: [result.restored]}
}

// Delete one file or a directory subtree (or one archived file). Evidence rows
// are never touched here; root files are removed permanently and do not
// auto-rebuild (L1 shows "暂无记录" for that direction).
export function deleteSpaceFile(db, { profile, path } = {}) {
  if (typeof path !== 'string' || !path || path.length > MAX_PATH_INPUT) throw new MemoryError('invalid_path', '路径无效')
  const store = openStore(db, profile)
  const result = store.deleteFile(path)
  return {ok: true, path, deleted: Array.isArray(result.deleted) ? result.deleted : [path], archived: !!result.archived, opId: result.opId, time: result.time}
}

// Delete one evidence row; files that cite it are not rewritten but are
// reported back so the page can flag them as "依据已删除、需复核".
export function deleteSpaceEvidence(db, { profile, id } = {}) {
  if (!Number.isSafeInteger(id) || id < 1) throw new MemoryError('invalid_request', '证据 ID 无效')
  const store = openStore(db, profile)
  const result = store.deleteEvidence(id)
  const affected = result.affected || []
  const archivedAffected = result.archivedAffected || []
  return {
    ok: !!result.deleted, id,
    affected, archivedAffected,
    invalidPaths: [...new Set([...affected, ...archivedAffected])],
  }
}
