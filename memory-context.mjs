// Read context for file memory:
//   * L1 — the generated MEMORY.md only (nine descriptions, never topic bodies)
//   * recall(path) — one active memory file, paginated by Unicode code point
//   * recall(query) — local lexical search over active files, archive excluded
//   * annotate — links / citations / invalid evidence refs for any text
// No model, no network. Cursors are opaque and bound to profile + target +
// version, so a cursor from another profile/file/query or an older file
// version is rejected instead of silently returning wrong text.

import { MemoryError, normalizeMemoryDirectory, normalizeMemoryPath, parseActivityEvent, parseFrontMatter, searchableFields, sha256Hex, versionOf } from './memory-files.mjs'
import { classifyLink, extractEvidenceRefs, extractLinks } from './memory-links.mjs'
import { searchIndex } from './memory-lexical.mjs'

export const READ_PAGE_CHARS = 2400
export const SEARCH_PAGE_SIZE = 8
export const MAX_QUERY_CHARS = 200
const ARCHIVE_STAMP = /@\d{8}T\d{9}Z(?=\.md$)/

function originalOfArchive(path) {
  return path.startsWith('.archive/') ? path.slice('.archive/'.length).replace(ARCHIVE_STAMP, '') : path
}

function encodeCursor(payload) {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
}

function decodeCursor(cursor) {
  if (typeof cursor !== 'string' || !cursor || cursor.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(cursor)) return null
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (!value || typeof value !== 'object' || value.v !== 1) return null
    if (typeof value.p !== 'string' || !Number.isSafeInteger(value.o) || value.o < 0) return null
    if (value.k === 'r') return typeof value.path === 'string' && typeof value.h === 'string' ? value : null
    if (value.k === 's') return typeof value.q === 'string' && typeof value.r === 'string' ? value : null
    return null
  } catch { return null }
}

const fail = (error, message) => ({ok: false, error, message})

function bodyOf(content) {
  try { return parseFrontMatter(content).body } catch { return content }
}

export class MemoryContext {
  constructor(store, options = {}) {
    if (!store || typeof store.readIndex !== 'function' || typeof store.uuid !== 'string') throw new TypeError('MemoryContext requires a MemoryStore')
    this.store = store
    this.pageChars = options.pageChars ?? READ_PAGE_CHARS
    this.searchPageSize = options.searchPageSize ?? SEARCH_PAGE_SIZE
  }

  // L1: the complete generated MEMORY.md string. sync=true also initializes
  // missing templates / repairs the derived index; it never returns topic bodies.
  l1({sync = true} = {}) {
    if (sync) return this.store.ensure().index.content
    return this.store.renderIndex().content
  }

  // Links / citations / invalid evidence references for one file (or text).
  annotate(path, content, {allowArchived = true} = {}) {
    let normalized
    if (path === 'MEMORY.md') normalized = 'MEMORY.md'
    else normalized = normalizeMemoryPath(path, {allowArchive: allowArchived})
    let source = content
    if (source === undefined) {
      if (normalized === 'MEMORY.md') source = this.store.readIndex({repair: false}).content
      else source = this.store.read(normalized, {allowArchived}).content
    }
    return this._annotate(normalized, String(source))
  }

  _annotate(path, content) {
    const active = this.store._scanActive()
    const all = this.store._scan({includeArchive: true})
    const directorySet = new Set()
    for (const key of active.keys()) {
      const parts = key.split('/')
      for (let i = 1; i < parts.length; i++) directorySet.add(parts.slice(0, i).join('/'))
    }
    const archiveOriginals = new Set()
    for (const key of all.keys()) if (key.startsWith('.archive/')) archiveOriginals.add(originalOfArchive(key))
    const archivedPath = path.startsWith('.archive/')
    const from = archivedPath ? originalOfArchive(path) : path
    const links = []
    for (const link of extractLinks(bodyOf(content))) {
      const classified = classifyLink(from, link.target, link.label)
      if (classified.kind === 'evidence') {
        // A reference is valid only when the destination is canonical, the label
        // matches it (原话 #<id> / 原话 #新<N>) and the evidence is live in this profile.
        const labelOk = classified.labelOk !== false
        const valid = !classified.unresolved && labelOk && !!classified.id && !!this.store.evidence(classified.id)
        links.push({
          label: link.label, target: link.target, kind: 'evidence', id: classified.id ?? null,
          ...(classified.placeholder !== undefined ? {placeholder: classified.placeholder} : {}),
          ...(labelOk ? {} : {labelOk: false}),
          valid, status: valid ? 'ok' : 'invalid',
        })
        continue
      }
      if (classified.kind === 'external') { links.push({label: link.label, target: link.target, kind: 'external', status: 'external'}); continue }
      if (classified.kind === 'anchor') { links.push({label: link.label, target: link.target, kind: 'anchor', status: 'ok'}); continue }
      if (classified.kind === 'invalid') { links.push({label: link.label, target: link.target, kind: 'invalid', status: 'invalid', reason: classified.reason}); continue }
      const target = classified.path
      let status
      if (classified.directory) status = directorySet.has(target) ? 'directory' : archiveOriginals.has(target.replace(/\/$/, '')) ? 'archived' : 'missing'
      else if (target === 'MEMORY.md' || active.has(target)) status = 'ok'
      else if (directorySet.has(target)) status = 'directory'
      else if (archiveOriginals.has(target)) status = 'archived'
      else status = 'missing'
      links.push({
        label: link.label, target: link.target, kind: 'relative', path: target,
        ...(classified.directory ? {directory: true} : {}),
        ...(classified.fragment !== undefined ? {fragment: classified.fragment} : {}),
        status, ...(status === 'archived' ? {archived: true} : {}),
      })
    }
    const citations = []
    const invalidEvidenceRefs = []
    const seenCitations = new Set()
    const rememberCitation = (id, label) => {
      if (seenCitations.has(id)) return
      const row = this.store.evidence(id)
      if (row) { seenCitations.add(id); citations.push({id: row.id, label: label ?? `原话 #${row.id}`, quote: row.quote, time: row.time}) } else if (!invalidEvidenceRefs.includes(id)) invalidEvidenceRefs.push(id)
    }
    for (const ref of extractEvidenceRefs(content)) {
      if (ref.kind === 'evidence' && !ref.unresolved && ref.id) rememberCitation(ref.id, ref.label)
      else {
        const marker = ref.kind === 'evidence' && ref.placeholder !== undefined ? `new:${ref.placeholder}`
          : (typeof ref.rawRef === 'string' && ref.rawRef !== '' ? ref.rawRef : 'invalid')
        if (!invalidEvidenceRefs.includes(marker)) invalidEvidenceRefs.push(marker)
      }
    }
    const rel = originalOfArchive(path)
    if (rel.startsWith('activities/')) {
      try {
        const event = parseActivityEvent(content)
        for (const id of event.evidence) rememberCitation(id)
      } catch { /* malformed event: only Markdown references above apply */ }
    }
    return {links, citations, invalidEvidenceRefs}
  }

  recall(args = {}) {
    try { return this._recall(args) } catch (error) {
      if (error instanceof MemoryError) return {ok: false, error: error.code, message: error.message}
      throw error
    }
  }

  _recall(args) {
    if (args === null || typeof args !== 'object' || Array.isArray(args)) return fail('invalid_request', 'explore_together_recall 参数必须是对象')
    let {path, query, cursor} = args
    if (cursor !== undefined && cursor !== null) {
      const decoded = decodeCursor(cursor)
      if (!decoded) return fail('invalid_cursor', '游标无效或已损坏，请从第一页重新读取')
      if (decoded.p !== this.store.uuid) return fail('invalid_cursor', '游标属于其他档案，已拒绝')
      if (decoded.k === 'r') {
        if (path !== undefined && path !== null && path !== decoded.path) return fail('invalid_cursor', '游标绑定的读取目标与 path 不一致')
        if (query !== undefined && query !== null) return fail('invalid_request', '读取游标不能与 query 同时使用')
        return this._readRecall(decoded.path, {cursor: decoded})
      }
      if (path !== undefined && path !== null) return fail('invalid_request', '搜索游标不能与 path 同时使用')
      if (query !== undefined && query !== null && query !== decoded.q) return fail('invalid_cursor', '游标绑定的查询与 query 不一致')
      const searched = this._search(decoded.q, {includeArchived: false, offset: decoded.o, limit: this.searchPageSize, expectedRevision: decoded.r})
      return {ok: true, ...searched}
    }
    if (query !== undefined && query !== null) {
      if (path !== undefined && path !== null) return fail('invalid_request', 'path 与 query 不能同时使用')
      const searched = this._search(query, {includeArchived: false, offset: 0, limit: this.searchPageSize})
      return {ok: true, ...searched}
    }
    if (path === undefined || path === null) return this._readRecall('MEMORY.md', {})
    if (typeof path !== 'string') return fail('invalid_path', 'path 必须是字符串')
    if (path === '.archive' || path.startsWith('.archive')) return fail('archived', '归档内容不参与默认召回；只有显式管理可以访问')
    if (!path.endsWith('.md') || path.endsWith('/')) return this._directoryRecall(path)
    return this._readRecall(path, {})
  }

  _readRecall(pathInput, {cursor} = {}) {
    const normalized = pathInput === 'MEMORY.md' ? 'MEMORY.md' : normalizeMemoryPath(pathInput)
    let content, version, kind
    const meta = {}
    if (normalized === 'MEMORY.md') {
      // ensure() is idempotent: it creates missing templates for a brand-new
      // profile and repairs the derived index before it is returned.
      const index = this.store.ensure().index
      content = index.content; version = index.version; kind = 'index'
    } else {
      let file
      try { file = this.store.read(normalized) } catch (error) {
        if (cursor && error instanceof MemoryError && (error.code === 'not_found' || error.code === 'archived')) return fail('stale', '游标对应的文件已不存在，请重新读取')
        throw error
      }
      content = file.content; version = file.version; kind = file.kind
      for (const key of ['name', 'description', 'updated', 'activity']) if (file[key] !== undefined) meta[key] = file[key]
    }
    if (cursor) {
      if (cursor.path !== normalized) return fail('invalid_cursor', '游标绑定的读取目标与 path 不一致')
      if (cursor.h !== sha256Hex(content)) return fail('stale', '文件在上次分页读取后已变化，游标失效；请从 offset 0 重新读取')
    }
    const chars = [...content]
    const offset = cursor ? cursor.o : 0
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > chars.length) return fail('invalid_cursor', '游标偏移无效')
    const end = Math.min(chars.length, offset + this.pageChars)
    const page = chars.slice(offset, end).join('')
    const next = end < chars.length ? encodeCursor({v: 1, k: 'r', p: this.store.uuid, path: normalized, h: sha256Hex(content), o: end}) : undefined
    const annotations = this._annotate(normalized, content)
    const result = {
      ok: true, path: normalized, version, kind, content: page, offset, end, length: chars.length,
      truncated: end < chars.length, ...annotations, ...meta,
    }
    if (next !== undefined) result.next = next
    return result
  }

  _directoryRecall(pathInput) {
    if (!pathInput || pathInput === '.archive' || pathInput.startsWith('.archive')) return fail(pathInput ? 'archived' : 'invalid_path', '不能读取该目录')
    let directory
    try { directory = normalizeMemoryDirectory(pathInput) } catch (error) {
      if (error instanceof MemoryError) return fail('invalid_path', error.message)
      throw error
    }
    const active = this.store._scanActive()
    const entries = []
    for (const key of [...active.keys()].sort((a, b) => a.localeCompare(b))) {
      if (!key.startsWith(directory + '/')) continue
      const content = active.get(key).content
      const info = this.store._describe(key, content)
      entries.push({
        path: key, kind: this.store._kindOf(key), version: versionOf(content),
        ...(info.name !== undefined ? {name: info.name} : {}),
        ...(info.description !== undefined ? {description: info.description} : {}),
        ...(info.activity ? {activityId: info.activity.activityId, eventId: info.activity.eventId, time: info.activity.time} : {}),
      })
    }
    if (!entries.length) return fail('not_found', `目录不存在或为空: ${directory}`)
    return {ok: true, directory: true, path: directory, entries}
  }

  // Public search used by explicit management / settings: may include archive.
  search(query, {includeArchived = false, offset = 0, limit = this.searchPageSize} = {}) {
    return this._search(query, {includeArchived, offset, limit})
  }

  _search(query, {includeArchived = false, offset = 0, limit = this.searchPageSize, expectedRevision = null} = {}) {
    if (typeof query !== 'string' || !query.trim()) throw new MemoryError('invalid_request', 'query 必须是非空字符串')
    if ([...query].length > MAX_QUERY_CHARS) throw new MemoryError('invalid_request', `query 超过 ${MAX_QUERY_CHARS} 字符`)
    if (!Number.isSafeInteger(offset) || offset < 0) throw new MemoryError('invalid_request', 'offset 无效')
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new MemoryError('invalid_request', 'limit 无效')
    const snapshot = includeArchived ? this.store._scan({includeArchive: true}) : this.store._scanActive()
    const revision = sha256Hex([...snapshot.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([path, file]) => `${path}:${file.sha}`).join('\n'))
    if (expectedRevision !== null && expectedRevision !== revision) throw new MemoryError('stale', '记忆文件已变化，搜索游标失效；请重新搜索')
    const docs = []
    for (const [path, file] of snapshot) {
      if (path === 'MEMORY.md' || path === '.archive/MEMORY.md') continue
      const archived = path.startsWith('.archive/')
      if (archived && !includeArchived) continue
      const original = archived ? originalOfArchive(path) : path
      let fields
      try { fields = searchableFields(original, file.content) } catch { fields = [{field: 'body', text: file.content, weight: 1}] }
      docs.push({path, fields, meta: {archived, original}})
    }
    const found = searchIndex(docs, query)
    const total = found.total
    const slice = found.hits.slice(offset, offset + limit)
    const hits = slice.map(hit => {
      const file = snapshot.get(hit.path)
      const content = file.content
      const {archived, original} = hit.meta
      const info = this.store._describe(original, content)
      const output = {
        path: hit.path, version: versionOf(content), score: hit.score, matched: hit.matched, phrase: hit.phrase,
        snippet: hit.snippet, snippetField: hit.snippetField, archived,
        links: this._annotate(hit.path, content).links,
      }
      if (archived) output.originalPath = original
      if (info.name !== undefined) output.name = info.name
      if (info.description !== undefined) output.description = info.description
      if (info.updated !== undefined) output.updated = info.updated
      if (info.activity) { output.activityId = info.activity.activityId; output.eventId = info.activity.eventId; output.time = info.activity.time }
      return output
    })
    const next = offset + hits.length < total
      ? encodeCursor({v: 1, k: 's', p: this.store.uuid, q: query, o: offset + hits.length, r: revision})
      : undefined
    return {query, hits, total, offset, ...(next !== undefined ? {next} : {})}
  }
}
