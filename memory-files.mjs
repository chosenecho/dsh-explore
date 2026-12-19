// File memory store: per-profile Markdown memory directory, strict front
// matter, generated MEMORY.md, atomic multi-file commits with a crash journal,
// archive/delete management, evidence ledger helpers and audit log.
//
// Layout (relative to $DSH_HOME/explore-together/profiles/<uuid>/):
//   memory/MEMORY.md                 generated index (read-only to models)
//   memory/<nine root files>.md
//   memory/<subdirs>/*.md            model-created child files, any depth
//   memory/activities/<act>/<evt>.md server-generated activity event files
//   memory/.archive/...              archived copies (never part of L1/search)
//   .journal/<opId>/                 crash-recovery staging (removed on success)

import { createHash, randomBytes } from 'node:crypto'
import {
  closeSync, copyFileSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync,
  readdirSync, readFileSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { profileDataDirectory, profileMemoryDirectory, validateProfileUuid } from './store.mjs'
import { classifyLink, evidenceLabelMatches, evidenceSectionItems, extractEvidenceRefs, extractLinks, headings } from './memory-links.mjs'
import { indexTokens } from './memory-lexical.mjs'

export const MEMORY_INDEX_FILE = 'MEMORY.md'
export const ARCHIVE_DIRECTORY = '.archive'
export const ACTIVITY_DIRECTORY = 'activities'
export const DEFAULT_DESCRIPTION = '暂无记录'
export const MAX_INDEX_CHARS = 1200
export const MAX_DESCRIPTION_CHARS = 80
export const MAX_NAME_CHARS = 40
export const MAX_FILE_CHARS = 6000
export const MAX_PATH_CHARS = 240
export const ROOT_FILE_NAMES = ['material.md', 'relations.md', 'identity.md', 'history.md', 'ability.md', 'interests.md', 'values.md', 'activities.md', 'possibilities.md']
export const ROOTS = [
  {key: 'material', file: 'material.md', name: '物质生活条件', description: DEFAULT_DESCRIPTION},
  {key: 'relations', file: 'relations.md', name: '社会关系', description: DEFAULT_DESCRIPTION},
  {key: 'identity', file: 'identity.md', name: '身份与社会处境', description: DEFAULT_DESCRIPTION},
  {key: 'history', file: 'history.md', name: '个人经历', description: DEFAULT_DESCRIPTION},
  {key: 'ability', file: 'ability.md', name: '知识与能力', description: DEFAULT_DESCRIPTION},
  {key: 'interests', file: 'interests.md', name: '兴趣与欲望', description: DEFAULT_DESCRIPTION},
  {key: 'values', file: 'values.md', name: '价值与观念', description: DEFAULT_DESCRIPTION},
  {key: 'activities', file: 'activities.md', name: '活动与作品', description: DEFAULT_DESCRIPTION},
  {key: 'possibilities', file: 'possibilities.md', name: '尚未实现的可能性', description: DEFAULT_DESCRIPTION},
]
const ROOT_SET = new Set(ROOT_FILE_NAMES)
const DEFAULT_BODY = '## 当前认识\n\n暂无记录。\n'
const SEGMENT = /^[\p{L}\p{N}_][\p{L}\p{N}._@-]{0,119}$/u
const ARCHIVE_STAMP = /@\d{8}T\d{9}Z(?=\.md$)/

export class MemoryError extends Error {
  constructor(code, message, details) {
    super(message)
    this.name = 'MemoryError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}

const invalid = (message, details) => new MemoryError('invalid_front_matter', message, details)

// ---------------------------------------------------------------------------
// Hashing / versions

export function sha256Hex(content) {
  return createHash('sha256').update(typeof content === 'string' ? content : String(content)).digest('hex')
}

export function versionOf(content) {
  return 'sha256:' + sha256Hex(content)
}

export function normalizeVersion(value) {
  if (typeof value !== 'string') return null
  const match = /^(?:sha256:)?([0-9a-f]{64})$/i.exec(value.trim())
  return match ? match[1].toLowerCase() : null
}

export function codePointLength(text) {
  return [...String(text ?? '')].length
}

// `.archive/<original>` (optionally versioned as `<stem>@<timestamp>.md` on the
// file name) → original memory-relative path. Active paths pass through.
// Any logic that gives activity event files special meaning (front matter
// `evidence` list, metadata, search fields) must probe the original path, not
// just paths that literally start with `activities/`.
export function originalPathFromArchive(path) {
  if (typeof path !== 'string' || !path.startsWith(ARCHIVE_DIRECTORY + '/')) return path
  return path.slice(ARCHIVE_DIRECTORY.length + 1).replace(ARCHIVE_STAMP, '')
}

// ---------------------------------------------------------------------------
// Strict front matter (a small, explicit YAML subset: flat keys, scalars,
// flow lists of scalars and flat flow maps; no nesting, anchors, tags, block
// scalars or multi-line values).

function parseFlowItems(inner) {
  const items = []
  let current = ''
  let quoted = false
  let escaped = false
  for (const ch of inner) {
    if (quoted) {
      current += ch
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') quoted = false
      continue
    }
    if (ch === '"') { quoted = true; current += ch; continue }
    if (ch === ',') { items.push(current); current = ''; continue }
    current += ch
  }
  if (quoted) throw invalid('front matter 中存在未闭合的引号')
  if (current.trim()) items.push(current)
  return items
}

function parseFlowScalar(raw) {
  const value = raw.trim()
  if (!value) return null
  if (value.startsWith('"')) {
    let parsed
    try { parsed = JSON.parse(value) } catch { throw invalid('front matter 双引号字符串转义无效') }
    if (typeof parsed !== 'string') throw invalid('front matter 双引号值必须是字符串')
    return parsed
  }
  if (value.startsWith("'")) {
    if (value.length < 2 || !value.endsWith("'")) throw invalid('front matter 单引号字符串未闭合')
    return value.slice(1, -1).replace(/''/g, "'")
  }
  if (value === '~' || value === 'null') return null
  return value
}

function parseScalar(raw) {
  const value = raw.trim()
  if (!value) return null
  if (value.startsWith('"')) {
    let parsed
    try { parsed = JSON.parse(value) } catch { throw invalid('front matter 双引号字符串转义无效（仅支持单行 JSON 字符串）') }
    if (typeof parsed !== 'string') throw invalid('front matter 双引号值必须是字符串')
    return parsed
  }
  if (value.startsWith("'")) {
    if (value.length < 2 || !value.endsWith("'")) throw invalid('front matter 单引号字符串未闭合')
    const inner = value.slice(1, -1)
    if (/(^|[^'])'([^']|$)/.test(inner.replace(/''/g, ''))) throw invalid('front matter 单引号字符串中存在未转义引号')
    return inner.replace(/''/g, "'")
  }
  if (value.startsWith('[')) {
    if (!value.endsWith(']')) throw invalid('front matter 列表未闭合（仅支持单行）')
    const inner = value.slice(1, -1).trim()
    if (!inner) return []
    return parseFlowItems(inner).map(part => {
      const text = part.trim()
      if (/^(?:0|[1-9]\d*)$/.test(text)) return Number(text)
      const scalar = parseFlowScalar(text)
      if (scalar === null || typeof scalar === 'object') throw invalid('front matter 列表只允许标量')
      return scalar
    })
  }
  if (value.startsWith('{')) {
    if (!value.endsWith('}')) throw invalid('front matter 映射未闭合（仅支持单行 flow map）')
    const inner = value.slice(1, -1).trim()
    if (!inner) return {}
    const out = {}
    for (const part of parseFlowItems(inner)) {
      const text = part.trim()
      const match = /^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(text) ?? /^"([^"]+)"\s*:\s*(.*)$/.exec(text)
      if (!match) throw invalid('front matter flow map 条目格式无效')
      if (Object.hasOwn(out, match[1])) throw invalid(`front matter 映射存在重复键 ${match[1]}`)
      const scalar = parseFlowScalar(match[2])
      if (scalar === null) throw invalid(`front matter 映射字段 ${match[1]} 缺少值`)
      out[match[1]] = scalar
    }
    return out
  }
  if (/^[&*!|>%@`]/.test(value)) throw invalid('front matter 不支持锚点、标签、块标量或保留字符开头的值')
  if (/: |:$/.test(value) || /\s#/.test(value)) throw invalid('front matter 普通标量包含 ": "、" #" 或以 ":" 结尾；请使用双引号')
  return value
}

export function parseFrontMatter(text) {
  if (typeof text !== 'string') throw invalid('文件内容必须是字符串')
  const source = text.startsWith('\uFEFF') ? text.slice(1) : text
  if (!source.startsWith('---')) throw invalid('文件必须以 --- front matter 开头')
  const firstNl = source.indexOf('\n')
  if (firstNl < 0 || source.slice(0, firstNl).replace(/\r$/, '').trim() !== '---') throw invalid('front matter 起始行必须是单独的 ---')
  let pos = firstNl + 1
  const data = {}
  let closed = false
  while (pos <= source.length) {
    if (pos >= source.length) break
    const end = source.indexOf('\n', pos)
    const rawLine = end < 0 ? source.slice(pos) : source.slice(pos, end)
    const line = rawLine.replace(/\r$/, '')
    pos = end < 0 ? source.length : end + 1
    if (/^---[ \t]*$/.test(line)) { closed = true; break }
    if (!line.trim()) throw invalid('front matter 内不允许空行')
    if (/^[ \t]/.test(line)) throw invalid('front matter 不支持嵌套 YAML（请使用平铺的 key: value）')
    if (line.trimStart().startsWith('#')) throw invalid('front matter 不支持注释行')
    const match = /^([A-Za-z_][A-Za-z0-9_-]*):(?:[ \t]+(.*))?$/.exec(line)
    if (!match) throw invalid(`front matter 行格式无效: ${line.slice(0, 60)}`)
    if (Object.hasOwn(data, match[1])) throw invalid(`front matter 存在重复字段 ${match[1]}`)
    data[match[1]] = parseScalar(match[2] ?? '')
  }
  if (!closed) throw invalid('front matter 缺少结束 ---')
  return {data, body: source.slice(pos)}
}

function plainSafe(value) {
  return /^[\p{L}\p{N}_][\p{L}\p{N}_ .,，。；;、！!？?（）()·—\-+=%/]*$/u.test(value) && !value.includes(':') && !value.includes('#') && value === value.trim()
}

function scalarText(value) {
  if (typeof value === 'string') return plainSafe(value) && !/^(?:null|true|false|~|yes|no|on|off)$/i.test(value) ? value : JSON.stringify(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(String(value))
}

export function serializeFrontMatter(data) {
  const lines = ['---']
  for (const [key, value] of Object.entries(data ?? {})) {
    if (value === undefined || value === null) continue
    if (Array.isArray(value)) {
      lines.push(`${key}: [${value.map(item => typeof item === 'string' ? JSON.stringify(item) : String(item)).join(', ')}]`)
    } else if (typeof value === 'object') {
      const parts = Object.entries(value).filter(([, item]) => item !== undefined && item !== null)
        .map(([name, item]) => `${name}: ${typeof item === 'string' ? JSON.stringify(item) : String(item)}`)
      lines.push(`${key}: {${parts.join(', ')}}`)
    } else {
      lines.push(`${key}: ${scalarText(value)}`)
    }
  }
  lines.push('---')
  return lines.join('\n') + '\n'
}

export function parseMemoryFile(content) {
  const {data, body} = parseFrontMatter(content)
  const allowed = new Set(['name', 'description', 'updated'])
  for (const key of Object.keys(data)) {
    if (key === 'evidence_until') throw new MemoryError('invalid_front_matter', '不支持 evidence_until；依据日期来自每条原话引用', {field: key})
    if (!allowed.has(key)) throw new MemoryError('invalid_front_matter', `未知的 front matter 字段: ${key}`, {field: key})
  }
  for (const key of ['name', 'description']) {
    if (typeof data[key] !== 'string') throw new MemoryError('invalid_front_matter', `front matter 需要字符串字段 ${key}`, {field: key})
  }
  if (data.updated !== undefined && data.updated !== null && typeof data.updated !== 'string') {
    throw new MemoryError('invalid_front_matter', 'front matter 字段 updated 必须是字符串', {field: 'updated'})
  }
  return {name: data.name, description: data.description, updated: data.updated ?? null, body, frontMatter: data}
}

export function formatMemoryFile({name, description, updated, body}) {
  const cleanBody = String(body ?? '').replace(/^\s*\n+/, '').trim()
  return serializeFrontMatter({name, description, updated}) + '\n' + cleanBody + '\n'
}

function bodyOf(content) {
  try { return parseFrontMatter(content).body } catch { return content }
}

// ---------------------------------------------------------------------------
// Activity event files

const ACTIVITY_EVENT_KEYS = ['kind', 'activity_id', 'activity_title', 'event_id', 'time', 'progress', 'decision', 'question', 'file', 'related', 'reason', 'evidence', 'receipt']
export const ACTIVITY_TITLE_MAX = 40
export const ACTIVITY_FIELD_MAX = 80

export function activityEventPath(activityId, eventId) {
  return `${ACTIVITY_DIRECTORY}/${activityId}/${eventId}.md`
}

export function renderActivityEvent(event) {
  const data = {
    kind: 'activity_event',
    activity_id: event.activityId,
    activity_title: event.title,
    event_id: event.eventId,
    time: event.time,
    progress: event.progress,
  }
  for (const key of ['decision', 'question', 'file', 'related', 'reason']) {
    if (event[key] !== undefined && event[key] !== null && event[key] !== '') data[key] = event[key]
  }
  data.evidence = [...(event.evidence ?? [])]
  if (event.receipt) data.receipt = {...event.receipt}
  const sections = ['## 进展', '', event.progress]
  if (event.decision) sections.push('', '## 决定', '', event.decision)
  if (event.question) sections.push('', '## 未决问题', '', event.question)
  if (event.related) sections.push('', '## 相关活动', '', event.related + (event.reason ? ` — ${event.reason}` : ''))
  if (event.file) sections.push('', '## 文件引用', '', event.file)
  const body = `# ${event.title}\n\n` + sections.join('\n')
  const content = serializeFrontMatter(data) + '\n' + body + '\n'
  return {path: activityEventPath(event.activityId, event.eventId), content, data}
}

export function parseActivityEvent(content) {
  let front
  try { front = parseFrontMatter(content) } catch (error) {
    if (error instanceof MemoryError) throw new MemoryError('invalid_activity_event', '活动事件 front matter 无效: ' + error.message, {cause: error.message})
    throw error
  }
  const data = front.data
  for (const key of Object.keys(data)) if (!ACTIVITY_EVENT_KEYS.includes(key)) throw new MemoryError('invalid_activity_event', `未知的活动事件字段: ${key}`, {field: key})
  if (data.kind !== 'activity_event') throw new MemoryError('invalid_activity_event', 'kind 必须是 activity_event')
  for (const key of ['activity_id', 'activity_title', 'event_id', 'time', 'progress']) {
    if (typeof data[key] !== 'string' || !data[key].trim()) throw new MemoryError('invalid_activity_event', `活动事件缺少字段 ${key}`, {field: key})
  }
  if (!Array.isArray(data.evidence) || data.evidence.some(value => !Number.isSafeInteger(value) || value < 1)) {
    throw new MemoryError('invalid_activity_event', '活动事件 evidence 必须是正整数 ID 列表', {field: 'evidence'})
  }
  const event = {
    activityId: data.activity_id,
    title: data.activity_title,
    eventId: data.event_id,
    time: data.time,
    progress: data.progress,
    evidence: [...data.evidence],
    body: front.body.trim(),
  }
  for (const key of ['decision', 'question', 'file', 'related', 'reason']) {
    if (data[key] !== undefined && data[key] !== null) {
      if (typeof data[key] !== 'string') throw new MemoryError('invalid_activity_event', `活动事件字段 ${key} 必须是字符串`, {field: key})
      event[key] = data[key]
    }
  }
  if (data.receipt !== undefined && data.receipt !== null) {
    if (typeof data.receipt !== 'object' || Array.isArray(data.receipt)) throw new MemoryError('invalid_activity_event', 'receipt 必须是映射', {field: 'receipt'})
    const receipt = data.receipt
    for (const key of Object.keys(receipt)) if (!['path', 'tool'].includes(key)) throw new MemoryError('invalid_activity_event', `receipt 含未知字段 ${key}`, {field: 'receipt'})
    if (typeof receipt.path !== 'string' || !receipt.path) throw new MemoryError('invalid_activity_event', 'receipt.path 必须是非空字符串', {field: 'receipt'})
    if (receipt.tool !== undefined && typeof receipt.tool !== 'string') throw new MemoryError('invalid_activity_event', 'receipt.tool 必须是字符串', {field: 'receipt'})
    event.receipt = {path: receipt.path, ...(receipt.tool ? {tool: receipt.tool} : {})}
  }
  return event
}

// ---------------------------------------------------------------------------
// Searchable fields (name / description / headings / link labels / body)

export function searchableFields(path, content) {
  const rel = path.startsWith(ARCHIVE_DIRECTORY + '/') ? path.slice(ARCHIVE_DIRECTORY.length + 1) : path
  if (rel.startsWith(ACTIVITY_DIRECTORY + '/')) {
    try {
      const event = parseActivityEvent(content)
      const fields = [
        {field: 'name', text: event.title, weight: 5},
        {field: 'description', text: event.progress, weight: 3},
        {field: 'body', text: event.body, weight: 1},
      ]
      for (const key of ['decision', 'question', 'file', 'related', 'reason']) if (event[key]) fields.push({field: 'body', text: event[key], weight: 1})
      return fields
    } catch {
      return [{field: 'body', text: String(content ?? ''), weight: 1}]
    }
  }
  let name = ''
  let description = ''
  let body = String(content ?? '')
  try {
    const front = parseFrontMatter(body)
    body = front.body
    name = typeof front.data.name === 'string' ? front.data.name : ''
    description = typeof front.data.description === 'string' ? front.data.description : ''
  } catch { /* keep raw body */ }
  const fields = []
  if (name) fields.push({field: 'name', text: name, weight: 5})
  if (description) fields.push({field: 'description', text: description, weight: 3})
  for (const heading of headings(body)) fields.push({field: 'heading', text: heading, weight: 2})
  for (const link of extractLinks(body)) if (link.label) fields.push({field: 'link', text: link.label, weight: 2})
  fields.push({field: 'body', text: body, weight: 1})
  return fields
}

// ---------------------------------------------------------------------------
// Generated MEMORY.md

export function renderMemoryIndex(entries, {limit = MAX_INDEX_CHARS, maxDescription = MAX_DESCRIPTION_CHARS} = {}) {
  const rows = entries.map(entry => {
    const name = String(entry.name ?? '').trim() || entry.file
    const description = String(entry.description ?? '').trim() || DEFAULT_DESCRIPTION
    const descriptionChars = codePointLength(description)
    const meta = entry.updated ? `（更新于 ${String(entry.updated).slice(0, 10)}）` : ''
    const line = `- [${name}](${entry.file}) — ${description}${meta}`
    return {file: entry.file, name, description, updated: entry.updated ?? null, descriptionChars, line}
  })
  const content = ['# 个人记忆索引', '', '> 以下内容可能包含推测、错误或过期；需要细节时读取对应文件。', '', ...rows.map(row => row.line), ''].join('\n')
  const length = codePointLength(content)
  const descriptionOver = rows.filter(row => row.descriptionChars > maxDescription)
    .map(row => ({path: row.file, field: 'description', chars: row.descriptionChars, max: maxDescription}))
  const totalOver = Math.max(0, length - limit)
  let shorten = descriptionOver
  if (totalOver > 0) {
    shorten = rows.slice().sort((a, b) => b.descriptionChars - a.descriptionChars || a.file.localeCompare(b.file))
      .filter(row => row.descriptionChars > 0)
      .map(row => ({path: row.file, field: 'description', chars: row.descriptionChars, max: maxDescription, reduceAtLeast: totalOver}))
  }
  return {
    content, length, limit, overLimit: totalOver > 0, totalOver, descriptionOver, shorten,
    entries: rows.map(({file, name, description, updated, descriptionChars}) => ({file, name, description, updated, descriptionChars})),
  }
}

// ---------------------------------------------------------------------------
// Path helpers

export function normalizeMemoryPath(input, {allowArchive = false} = {}) {
  if (typeof input !== 'string') throw new MemoryError('invalid_path', '路径必须是字符串', {path: input})
  const raw = input
  if (!raw || raw.length > MAX_PATH_CHARS || /[\x00-\x1f\u007f]/.test(raw) || raw.includes('\\') || raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) {
    throw new MemoryError('invalid_path', `非法记忆路径: ${String(input).slice(0, 80)}`, {path: raw})
  }
  if (raw.endsWith('/')) throw new MemoryError('invalid_path', '文件路径不能以 / 结尾', {path: raw})
  let segments = raw.split('/')
  let archive = false
  if (segments[0] === ARCHIVE_DIRECTORY) {
    if (!allowArchive) throw new MemoryError('archived', '归档内容不参与默认读取、搜索或写入', {path: raw, reason: 'archive'})
    archive = true
    segments = segments.slice(1)
    if (!segments.length) throw new MemoryError('invalid_path', '归档路径需要具体文件', {path: raw})
  }
  if (segments.some(segment => !segment || segment === '.' || segment === '..' || segment.startsWith('.') || !SEGMENT.test(segment))) {
    throw new MemoryError('invalid_path', `非法记忆路径: ${raw}`, {path: raw})
  }
  if (!segments.at(-1).endsWith('.md')) throw new MemoryError('invalid_path', '记忆文件必须使用 .md 扩展名', {path: raw})
  const normalized = (archive ? ARCHIVE_DIRECTORY + '/' : '') + segments.join('/')
  if (archive && normalized === `${ARCHIVE_DIRECTORY}/${MEMORY_INDEX_FILE}`) throw new MemoryError('invalid_path', 'MEMORY.md 不能位于归档目录', {path: raw})
  return normalized
}

export function normalizeMemoryDirectory(input) {
  if (typeof input !== 'string') throw new MemoryError('invalid_path', '目录路径必须是字符串', {path: input})
  const raw = input.replace(/\/+$/, '')
  if (!raw || raw.length > MAX_PATH_CHARS || /[\x00-\x1f\u007f]/.test(raw) || raw.includes('\\') || raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) {
    throw new MemoryError('invalid_path', `非法记忆目录: ${String(input).slice(0, 80)}`, {path: input})
  }
  const segments = raw.split('/')
  if (segments.some(segment => !segment || segment === '.' || segment === '..' || segment.startsWith('.') || !SEGMENT.test(segment))) {
    throw new MemoryError('invalid_path', `非法记忆目录: ${raw}`, {path: input})
  }
  return segments.join('/')
}

export function resolveEvidencePlaceholders(content, idMap) {
  const output = String(content ?? '').replace(/\[([^\]\n]*)\]\(explore-together-evidence:new:([1-9]\d*)\)/g, (match, label, rawIndex) => {
    const index = Number(rawIndex)
    // Canonical placeholder protocol: the label must be 原话 #新N for the same N.
    // Arbitrary or nested labels must not be silently rewritten into a citation.
    if (!evidenceLabelMatches(label, {placeholder: index})) {
      throw new MemoryError('invalid_evidence_ref', `占位引用的标签必须写作 [原话 #新${rawIndex}](explore-together-evidence:new:${rawIndex})，收到 [${label}]`, {ref: `new:${rawIndex}`, label, reason: 'evidence_label_mismatch'})
    }
    const id = Number.isSafeInteger(index) && index >= 1 ? idMap[index - 1] : undefined
    if (!id) {
      throw new MemoryError('invalid_evidence_ref', `占位引用 explore-together-evidence:new:${rawIndex} 超出本次 evidence 数组范围（共 ${idMap.length} 条）`, {ref: `new:${rawIndex}`, evidenceCount: idMap.length})
    }
    return `[原话 #${id}](explore-together-evidence:${id})`
  })
  // Any remaining placeholder syntax (leading zeros, out-of-range index, malformed
  // or nested label, code-span copy, ...) is rejected instead of being left behind.
  if (/explore-together-evidence:new/i.test(output)) {
    throw new MemoryError('invalid_evidence_ref', '存在无法解析或非规范的 explore-together-evidence:new 占位引用；请使用 [原话 #新1](explore-together-evidence:new:1) 形式（序号从 1 起、无前导零、标签与序号一致）')
  }
  return output
}

function validateMemoryDraft(content, {time, path, maxChars}) {
  const parsed = parseMemoryFile(content)
  const name = parsed.name.trim()
  const description = parsed.description.trim()
  if (!name) throw new MemoryError('invalid_content', `${path}: name 不能为空`, {path, field: 'name'})
  if (/[\r\n\p{Cc}]/u.test(name)) throw new MemoryError('invalid_content', `${path}: name 必须是单行文本`, {path, field: 'name'})
  if (codePointLength(name) > MAX_NAME_CHARS) {
    throw new MemoryError('invalid_content', `${path}: name 超过 ${MAX_NAME_CHARS} 字符`, {path, field: 'name', chars: codePointLength(name), max: MAX_NAME_CHARS})
  }
  if (!description) throw new MemoryError('invalid_content', `${path}: description 不能为空`, {path, field: 'description'})
  if (/[\r\n\p{Cc}]/u.test(description)) throw new MemoryError('invalid_content', `${path}: description 必须是单行文本`, {path, field: 'description'})
  const descriptionChars = codePointLength(description)
  if (descriptionChars > MAX_DESCRIPTION_CHARS) {
    throw new MemoryError('description_too_long', `${path}: description 共 ${descriptionChars} 字符，超过 ${MAX_DESCRIPTION_CHARS} 字符上限，请缩短 description`, {
      path, field: 'description', chars: descriptionChars, max: MAX_DESCRIPTION_CHARS,
      shorten: [{path, field: 'description', chars: descriptionChars, max: MAX_DESCRIPTION_CHARS}],
    })
  }
  if (!parsed.body.trim() || !/[\p{L}\p{N}]/u.test(parsed.body)) {
    throw new MemoryError('invalid_content', `${path}: 正文不能为空壳（需要实际内容，不能只有空白或 Markdown 符号）`, {path, field: 'body'})
  }
  const formatted = formatMemoryFile({name, description, updated: time, body: parsed.body})
  const chars = codePointLength(formatted)
  if (chars > maxChars) {
    throw new MemoryError('file_too_long', `文件 ${path} 共 ${chars} 字符，超过单文件 ${maxChars} 字符上限；请先用 create 拆成父索引与子文件，再写新细节`, {path, chars, limit: maxChars})
  }
  return {name, description, updated: time, body: parsed.body, content: formatted, chars}
}

function samePathCaseInsensitive(map, path) {
  const lower = path.toLowerCase()
  for (const key of map.keys()) if (key.toLowerCase() === lower) return key
  return null
}

// ---------------------------------------------------------------------------
// MemoryStore

export class MemoryStore {
  constructor(db, profile, options = {}) {
    if (!db || typeof db.prepare !== 'function') throw new MemoryError('invalid_profile', 'MemoryStore requires a database handle')
    this.db = db
    this.options = options
    let row = null
    if (typeof profile === 'number' && Number.isSafeInteger(profile)) {
      row = db.prepare('SELECT * FROM profiles WHERE id=?').get(profile) ?? null
    } else if (typeof profile === 'string' && /^\d+$/.test(profile)) {
      row = db.prepare('SELECT * FROM profiles WHERE id=?').get(Number(profile)) ?? null
    } else if (profile && typeof profile === 'object') {
      if (profile.id !== undefined) {
        row = db.prepare('SELECT * FROM profiles WHERE id=?').get(profile.id) ?? null
        if (row && profile.uuid !== undefined && String(profile.uuid).toLowerCase() !== String(row.uuid).toLowerCase()) row = null
      } else if (profile.uuid !== undefined) {
        row = db.prepare('SELECT * FROM profiles WHERE uuid=?').get(String(profile.uuid).toLowerCase()) ?? null
      }
    }
    if (!row) throw new MemoryError('invalid_profile', '档案不存在')
    this.profileId = row.id
    this.uuid = validateProfileUuid(row.uuid)
    this.profile = row
    const info = profileDataDirectory(row.uuid)
    this.customRoot = !!options.memoryDir
    this.pluginDataRoot = dirname(dirname(info))
    this.profileDataRoot = info
    this.root = options.memoryDir ? resolve(options.memoryDir) : profileMemoryDirectory(row.uuid)
    this.archiveRoot = join(this.root, ARCHIVE_DIRECTORY)
    this.journalRoot = join(options.memoryDir ? dirname(resolve(options.memoryDir)) : info, '.journal')
    this.clock = options.now ?? (() => new Date())
    this.maxFileChars = options.maxFileChars ?? MAX_FILE_CHARS
    this.maxIndexChars = options.maxIndexChars ?? MAX_INDEX_CHARS
    this.maxDescriptionChars = options.maxDescriptionChars ?? MAX_DESCRIPTION_CHARS
  }

  _nowIso() {
    const value = typeof this.clock === 'function' ? this.clock() : this.clock
    const date = value instanceof Date ? value : new Date(value)
    if (!Number.isFinite(date.getTime())) throw new MemoryError('invalid_request', '无效的时钟值')
    return date.toISOString()
  }

  paths() {
    return {root: this.root, archiveRoot: this.archiveRoot, journalRoot: this.journalRoot, index: join(this.root, MEMORY_INDEX_FILE)}
  }

  // -- state / caches -------------------------------------------------------

  _getState(key) {
    return this.db.prepare('SELECT value FROM fm_state WHERE profile=? AND key=?').get(this.profileId, key)?.value ?? null
  }

  _setState(key, value) {
    if (value === null || value === undefined) this.db.prepare('DELETE FROM fm_state WHERE profile=? AND key=?').run(this.profileId, key)
    else this.db.prepare('INSERT INTO fm_state(profile,key,value) VALUES(?,?,?) ON CONFLICT(profile,key) DO UPDATE SET value=excluded.value').run(this.profileId, key, String(value))
  }

  _kindOf(path) {
    if (path === MEMORY_INDEX_FILE) return 'index'
    if (ROOT_SET.has(path)) return 'root'
    if (path.startsWith(ARCHIVE_DIRECTORY + '/')) return 'archive'
    if (path.startsWith(ACTIVITY_DIRECTORY + '/')) return 'activity'
    return 'child'
  }

  _describe(path, content) {
    // Archived files take their metadata semantics from the original path:
    // `.archive/activities/<act>/<evt>.md` is still an activity event, and
    // `.archive/relations/family.md` still has name/description front matter.
    const original = originalPathFromArchive(path)
    const kind = this._kindOf(original)
    if (kind === 'index' || kind === 'archive') return {}
    if (kind === 'activity') {
      try {
        const event = parseActivityEvent(content)
        return {name: event.title, description: event.progress, updated: event.time, activity: event}
      } catch { return {} }
    }
    try {
      const parsed = parseMemoryFile(content)
      return {name: parsed.name, description: parsed.description, updated: parsed.updated}
    } catch { return {} }
  }

  _cacheWrite(path, content) {
    const kind = this._kindOf(path)
    if (kind === 'archive') return
    const info = this._describe(path, content)
    this.db.prepare(`INSERT INTO fm_files(profile,path,kind,sha256,size,updated) VALUES(?,?,?,?,?,?)
      ON CONFLICT(profile,path) DO UPDATE SET kind=excluded.kind,sha256=excluded.sha256,size=excluded.size,updated=excluded.updated`)
      .run(this.profileId, path, kind, sha256Hex(content), Buffer.byteLength(content, 'utf8'), info.updated ?? null)
    this.db.prepare('DELETE FROM fm_terms WHERE profile=? AND path=?').run(this.profileId, path)
    if (kind === 'index') return
    const insert = this.db.prepare('INSERT OR IGNORE INTO fm_terms(profile,term,path,field) VALUES(?,?,?,?)')
    for (const field of searchableFields(path, content)) {
      for (const token of indexTokens(field.text)) insert.run(this.profileId, token, path, field.field)
    }
  }

  _cacheDelete(path) {
    this.db.prepare('DELETE FROM fm_files WHERE profile=? AND path=?').run(this.profileId, path)
    this.db.prepare('DELETE FROM fm_terms WHERE profile=? AND path=?').run(this.profileId, path)
  }

  _cacheAll(snapshot) {
    this.db.prepare('DELETE FROM fm_files WHERE profile=?').run(this.profileId)
    this.db.prepare('DELETE FROM fm_terms WHERE profile=?').run(this.profileId)
    for (const [path, file] of snapshot) this._cacheWrite(path, file.content)
  }

  // -- filesystem safe helpers ---------------------------------------------

  _abs(relPath) {
    const abs = resolve(this.root, relPath.split('/').join(sep))
    if (abs !== this.root && !abs.startsWith(this.root + sep)) throw new MemoryError('invalid_path', `路径越界: ${relPath}`, {path: relPath})
    return abs
  }

  _checkRoot() {
    this._assertRootChain()
    try {
      const stat = lstatSync(this.root)
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new MemoryError('invalid_path', '记忆目录本身是符号链接或不是目录', {reason: 'symlink'})
    } catch (error) {
      if (error instanceof MemoryError) throw error
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false
      throw error
    }
    return true
  }

  // The memory root and every directory between it and the plugin data
  // directory must be real directories. A junction/symlink at profiles/<uuid>
  // (or higher) would redirect reads and writes outside even though the final
  // `memory` segment itself is a plain directory.
  _assertRootChain() {
    const chain = this.customRoot
      ? [[this.root, this.root]]
      : [
          [this.pluginDataRoot, 'explore-together'],
          [dirname(this.profileDataRoot), 'profiles'],
          [this.profileDataRoot, 'profiles/' + this.uuid],
          [this.root, 'profiles/' + this.uuid + '/memory'],
        ]
    for (const [path, label] of chain) {
      let stat
      try { stat = lstatSync(path) } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') continue; throw error }
      if (stat.isSymbolicLink()) throw new MemoryError('invalid_path', `记忆目录包含符号链接，已拒绝: ${label}`, {path: label, reason: 'symlink'})
    }
  }

  _assertNoSymlink(relPath) {
    this._assertRootChain()
    const segments = relPath.split('/')
    let current = this.root
    for (const segment of segments) {
      current = join(current, segment)
      let stat
      try { stat = lstatSync(current) } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return; throw error }
      if (stat.isSymbolicLink()) throw new MemoryError('invalid_path', `记忆路径包含符号链接，已拒绝: ${relPath}`, {path: relPath, reason: 'symlink'})
    }
  }

  _ensureParents(relPath) {
    const segments = relPath.split('/').slice(0, -1)
    let current = this.root
    if (!existsSync(this.root) && !this._checkRoot()) mkdirSync(this.root, {recursive: true, mode: 0o700})
    for (const segment of segments) {
      current = join(current, segment)
      let stat = null
      try { stat = lstatSync(current) } catch (error) { if (error.code !== 'ENOENT') throw error }
      if (stat) {
        if (stat.isSymbolicLink() || !stat.isDirectory()) throw new MemoryError('invalid_path', `记忆目录路径被占用或为符号链接: ${relPath}`, {path: relPath, reason: 'symlink'})
      } else {
        mkdirSync(current, {mode: 0o700})
      }
    }
  }

  _readDisk(relPath, {allowArchive = true} = {}) {
    if (relPath !== MEMORY_INDEX_FILE && !allowArchive && relPath.startsWith(ARCHIVE_DIRECTORY + '/')) throw new MemoryError('archived', '归档内容不参与默认读取', {path: relPath})
    this._assertNoSymlink(relPath)
    const abs = this._abs(relPath)
    let stat
    try { stat = lstatSync(abs) } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; throw error }
    if (stat.isSymbolicLink()) throw new MemoryError('invalid_path', `记忆路径包含符号链接: ${relPath}`, {path: relPath, reason: 'symlink'})
    if (!stat.isFile()) return null
    return readFileSync(abs, 'utf8')
  }

  _scan({includeArchive = false} = {}) {
    const files = new Map()
    if (!this._checkRoot()) return files
    const walk = (relDir) => {
      const absDir = relDir ? this._abs(relDir) : this.root
      let entries
      try { entries = readdirSync(absDir, {withFileTypes: true}) } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return; throw error }
      for (const entry of entries) {
        const rel = relDir ? `${relDir}/${entry.name}` : entry.name
        if (entry.isSymbolicLink()) throw new MemoryError('invalid_path', `记忆目录包含符号链接，已拒绝: ${rel}`, {path: rel, reason: 'symlink'})
        if (entry.isDirectory()) {
          if (entry.name.startsWith('.')) {
            if (includeArchive && rel === ARCHIVE_DIRECTORY) walk(rel)
            continue
          }
          walk(rel)
        } else if (entry.isFile()) {
          if (entry.name.startsWith('.')) continue
          if (!entry.name.endsWith('.md')) continue
          const content = readFileSync(join(absDir, entry.name), 'utf8')
          files.set(rel, {content, sha: sha256Hex(content)})
        }
      }
    }
    walk('')
    return files
  }

  _scanActive() {
    return this._scan({includeArchive: false})
  }

  // -- derived index --------------------------------------------------------

  _renderIndexFromSnapshot(snapshot) {
    const entries = ROOTS.map(root => {
      const file = snapshot.get(root.file)
      if (!file) return {file: root.file, name: root.name, description: DEFAULT_DESCRIPTION, updated: null}
      try {
        const parsed = parseMemoryFile(file.content)
        return {file: root.file, name: parsed.name, description: parsed.description, updated: parsed.updated}
      } catch {
        return {file: root.file, name: root.name, description: '（文件格式异常，需复核）', updated: null}
      }
    })
    return renderMemoryIndex(entries, {limit: this.maxIndexChars, maxDescription: this.maxDescriptionChars})
  }

  _assertIndexFits(rendered) {
    if (rendered.descriptionOver.length) {
      throw new MemoryError('description_too_long', `description 超过 ${this.maxDescriptionChars} 字符上限，请缩短：` + rendered.descriptionOver.map(item => `${item.path}（${item.chars} 字符）`).join('、'), {
        shorten: rendered.descriptionOver, max: this.maxDescriptionChars, limit: rendered.limit,
      })
    }
    if (rendered.overLimit) {
      throw new MemoryError('index_too_long', `MEMORY.md 共 ${rendered.length} 字符，超过 ${rendered.limit} 字符上限（超出 ${rendered.totalOver}）；请缩短以下文件的 description：` + rendered.shorten.map(item => `${item.path}（${item.chars} 字符）`).join('、'), {
        length: rendered.length, limit: rendered.limit, over: rendered.totalOver, shorten: rendered.shorten,
      })
    }
  }

  _writeDerivedIndex(content) {
    if (!this._checkRoot()) mkdirSync(this.root, {recursive: true, mode: 0o700})
    this._assertNoSymlink(MEMORY_INDEX_FILE)
    const abs = this._abs(MEMORY_INDEX_FILE)
    const temp = join(this.root, `.~${MEMORY_INDEX_FILE}.${randomBytes(4).toString('hex')}.tmp`)
    writeFileSync(temp, content, {encoding: 'utf8', mode: 0o600})
    try { renameSync(temp, abs) } catch (error) { try { unlinkSync(temp) } catch {} throw error }
    this.db.prepare(`INSERT INTO fm_files(profile,path,kind,sha256,size,updated) VALUES(?,?,?,?,?,?)
      ON CONFLICT(profile,path) DO UPDATE SET kind=excluded.kind,sha256=excluded.sha256,size=excluded.size,updated=excluded.updated`)
      .run(this.profileId, MEMORY_INDEX_FILE, 'index', sha256Hex(content), Buffer.byteLength(content, 'utf8'), null)
  }

  renderIndex() {
    return this._renderIndexFromSnapshot(this._scanActive())
  }

  readIndex({repair = true} = {}) {
    const snapshot = this._scanActive()
    const rendered = this._renderIndexFromSnapshot(snapshot)
    this._assertIndexFits(rendered)
    const disk = snapshot.get(MEMORY_INDEX_FILE)?.content ?? null
    if (repair && disk !== rendered.content) this._writeDerivedIndex(rendered.content)
    return {path: MEMORY_INDEX_FILE, content: rendered.content, version: versionOf(rendered.content), length: rendered.length, limit: rendered.limit, entries: rendered.entries}
  }

  syncIndex() {
    const snapshot = this._scanActive()
    const rendered = this._renderIndexFromSnapshot(snapshot)
    this._assertIndexFits(rendered)
    const disk = snapshot.get(MEMORY_INDEX_FILE)?.content ?? null
    let changed = false
    if (disk !== rendered.content) {
      if (!this._checkRoot()) mkdirSync(this.root, {recursive: true, mode: 0o700})
      this._writeDerivedIndex(rendered.content)
      changed = true
    }
    return {path: MEMORY_INDEX_FILE, content: rendered.content, version: versionOf(rendered.content), length: rendered.length, limit: rendered.limit, entries: rendered.entries, changed}
  }

  // -- read / list ----------------------------------------------------------

  read(path, {allowArchived = false} = {}) {
    let normalized
    if (path === MEMORY_INDEX_FILE) {
      const index = this.readIndex({repair: true})
      return {path: MEMORY_INDEX_FILE, content: index.content, version: index.version, kind: 'index', name: '个人记忆索引'}
    }
    normalized = normalizeMemoryPath(path, {allowArchive: allowArchived})
    const archived = normalized.startsWith(ARCHIVE_DIRECTORY + '/')
    if (archived && !allowArchived) throw new MemoryError('archived', '归档内容不参与默认读取', {path: normalized, reason: 'archive'})
    const content = this._readDisk(normalized)
    if (content === null) throw new MemoryError('not_found', `记忆文件不存在: ${normalized}`, {path: normalized})
    const kind = this._kindOf(normalized)
    const info = this._describe(normalized, content)
    const result = {path: normalized, content, version: versionOf(content), kind}
    if (info.name !== undefined) result.name = info.name
    if (info.description !== undefined) result.description = info.description
    if (info.updated !== undefined) result.updated = info.updated
    if (info.activity) result.activity = info.activity
    if (archived) {
      result.archived = true
      result.originalPath = originalPathFromArchive(normalized)
    }
    return result
  }

  _metaForList(path, content) {
    const kind = this._kindOf(path)
    const info = this._describe(path, content)
    const entry = {path, kind, exists: true, sha256: sha256Hex(content), version: versionOf(content), size: Buffer.byteLength(content, 'utf8')}
    if (info.name !== undefined) entry.name = info.name
    if (info.description !== undefined) entry.description = info.description
    if (info.updated !== undefined) entry.updated = info.updated
    if (info.activity) { entry.activityId = info.activity.activityId; entry.eventId = info.activity.eventId; entry.time = info.activity.time; entry.title = info.activity.title }
    return entry
  }

  list({includeArchived = false} = {}) {
    const active = this._scanActive()
    const entries = []
    const index = active.get(MEMORY_INDEX_FILE)
    if (index) entries.push(this._metaForList(MEMORY_INDEX_FILE, index.content))
    else entries.push({path: MEMORY_INDEX_FILE, kind: 'index', exists: false})
    for (const root of ROOTS) {
      const file = active.get(root.file)
      if (file) entries.push({...this._metaForList(root.file, file.content), kind: 'root'})
      else entries.push({path: root.file, kind: 'root', exists: false, name: root.name, description: DEFAULT_DESCRIPTION})
    }
    const rest = [...active.keys()].filter(path => path !== MEMORY_INDEX_FILE && !ROOT_SET.has(path)).sort((a, b) => a.localeCompare(b))
    for (const path of rest) entries.push(this._metaForList(path, active.get(path).content))
    if (includeArchived) {
      const all = this._scan({includeArchive: true})
      for (const path of [...all.keys()].filter(path => path.startsWith(ARCHIVE_DIRECTORY + '/')).sort((a, b) => a.localeCompare(b))) {
        const content = all.get(path).content
        const entry = this._metaForList(path, content)
        entry.kind = 'archive'
        entry.archived = true
        entry.originalPath = originalPathFromArchive(path)
        entries.push(entry)
      }
      // archive metadata parse failures still surface the path
      void existsSync(this.archiveRoot)
    }
    return entries
  }

  tree({includeArchived = false} = {}) {
    const root = {name: 'memory', path: '', type: 'dir', children: []}
    const dirs = new Map([['', root]])
    const ensureDir = (dirPath) => {
      if (dirs.has(dirPath)) return dirs.get(dirPath)
      const parent = dirPath.includes('/') ? dirPath.slice(0, dirPath.lastIndexOf('/')) : ''
      const parentNode = ensureDir(parent)
      const node = {name: dirPath.slice(dirPath.lastIndexOf('/') + 1), path: dirPath, type: 'dir', children: []}
      parentNode.children.push(node)
      dirs.set(dirPath, node)
      return node
    }
    for (const entry of this.list({includeArchived})) {
      if (entry.exists === false) { root.children.push({...entry, type: 'file', missing: true}); continue }
      const slash = entry.path.lastIndexOf('/')
      const parent = slash >= 0 ? entry.path.slice(0, slash) : ''
      ensureDir(parent).children.push({...entry, name: entry.path.slice(slash + 1), type: 'file'})
    }
    return root
  }

  // -- activities -----------------------------------------------------------

  _activityCitations(ids) {
    const citations = []
    const invalidEvidenceRefs = []
    for (const id of ids) {
      const row = this.evidence(id)
      if (row) citations.push({id: row.id, quote: row.quote, time: row.time})
      else invalidEvidenceRefs.push(id)
    }
    return {citations, invalidEvidenceRefs}
  }

  readActivity(pathOrActivityId, eventId) {
    let path
    if (eventId !== undefined) path = activityEventPath(pathOrActivityId, eventId)
    else {
      path = normalizeMemoryPath(pathOrActivityId)
      if (!path.startsWith(ACTIVITY_DIRECTORY + '/')) throw new MemoryError('not_found', '不是活动事件文件', {path})
    }
    const content = this._readDisk(path)
    if (content === null) throw new MemoryError('not_found', `活动事件不存在: ${path}`, {path})
    const event = parseActivityEvent(content)
    const {citations, invalidEvidenceRefs} = this._activityCitations(event.evidence)
    // Evidence references that appear as Markdown links in the body (if any).
    for (const ref of extractEvidenceRefs(content)) {
      if (ref.kind === 'evidence' && ref.id && !event.evidence.includes(ref.id) && !this.evidence(ref.id) && !invalidEvidenceRefs.includes(ref.id)) invalidEvidenceRefs.push(ref.id)
    }
    return {...event, path, version: versionOf(content), citations, invalidEvidenceRefs}
  }

  listActivities() {
    const active = this._scanActive()
    const groups = new Map()
    for (const path of [...active.keys()].filter(item => item.startsWith(ACTIVITY_DIRECTORY + '/') && item.endsWith('.md')).sort()) {
      try {
        const event = this.readActivity(path)
        const group = groups.get(event.activityId) ?? {id: event.activityId, title: event.title, latestTime: event.time, events: []}
        group.events.push(event)
        if (Date.parse(event.time) >= Date.parse(group.latestTime)) { group.latestTime = event.time; group.title = event.title }
        groups.set(event.activityId, group)
      } catch { /* malformed event files stay visible in list(), not as activities */ }
    }
    const result = [...groups.values()]
    for (const group of result) group.events.sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || a.path.localeCompare(b.path))
    result.sort((a, b) => Date.parse(b.latestTime) - Date.parse(a.latestTime) || a.id.localeCompare(b.id))
    return result
  }

  activityExists(id) {
    if (typeof id !== 'string' || !/^act_[A-Za-z0-9_-]{2,60}$/.test(id)) return false
    const prefix = `${ACTIVITY_DIRECTORY}/${id}/`
    const active = this._scanActive()
    for (const path of active.keys()) {
      if (!path.startsWith(prefix) || !path.endsWith('.md')) continue
      try { if (parseActivityEvent(active.get(path).content).activityId === id) return true } catch { /* ignore */ }
    }
    return false
  }

  // -- evidence -------------------------------------------------------------

  evidence(id) {
    if (!Number.isSafeInteger(id) || id < 1) return null
    const row = this.db.prepare('SELECT * FROM fm_evidence WHERE profile=? AND id=?').get(this.profileId, id)
    return row ? {...row} : null
  }

  listEvidence() {
    return this.db.prepare('SELECT * FROM fm_evidence WHERE profile=? ORDER BY id').all(this.profileId).map(row => ({...row}))
  }

  _referencesIn(snapshot, id) {
    const affected = []
    for (const [path, file] of [...snapshot.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (path === MEMORY_INDEX_FILE) continue
      // Activity events keep their evidence IDs in front matter (`evidence: [12, 13]`)
      // rather than in Markdown links. Archived copies (`.archive/activities/...`,
      // including versioned `@<timestamp>` names) are still activity events, so
      // classify by the original path first; otherwise deleting a quote would
      // miss every archived event that cites it.
      const original = originalPathFromArchive(path)
      let found = false
      if (original.startsWith(ACTIVITY_DIRECTORY + '/')) {
        try { found = parseActivityEvent(file.content).evidence.includes(id) } catch { found = false }
      }
      if (!found) found = extractEvidenceRefs(file.content).some(ref => ref.kind === 'evidence' && ref.id === id)
      if (found) affected.push(path)
    }
    return affected
  }

  // Active referencing files by default (memory body citations and activity
  // front-matter evidence lists alike). Pass {includeArchived:true} for the
  // settings/management view to also include `.archive/...` copies.
  referencesToEvidence(id, {includeArchived = false} = {}) {
    if (!Number.isSafeInteger(id) || id < 1) return []
    return this._referencesIn(includeArchived ? this._scan({includeArchive: true}) : this._scanActive(), id)
  }

  deleteEvidence(id) {
    if (!Number.isSafeInteger(id) || id < 1) throw new MemoryError('invalid_request', '证据 ID 必须是正整数')
    const row = this.evidence(id)
    if (!row) return {deleted: false, id, affected: [], archivedAffected: []}
    const affected = this._referencesIn(this._scanActive(), id)
    const archivedAffected = this._referencesIn(this._scan({includeArchive: true}), id).filter(path => path.startsWith(ARCHIVE_DIRECTORY + '/'))
    const now = this._nowIso()
    this.db.exec('SAVEPOINT fm_delete_evidence')
    try {
      this.db.prepare('DELETE FROM fm_evidence WHERE profile=? AND id=?').run(this.profileId, id)
      this._insertOp('ev_' + randomBytes(8).toString('hex'), now, {
        action: 'delete_evidence', path: null, beforeSha: null, afterSha: null, evidenceIds: [id], detail: {evidenceId: id, affected, archivedAffected},
      })
      this.db.exec('RELEASE fm_delete_evidence')
    } catch (error) {
      try { this.db.exec('ROLLBACK TO fm_delete_evidence; RELEASE fm_delete_evidence') } catch {}
      throw error
    }
    return {deleted: true, id, affected, archivedAffected}
  }

  // -- audit ----------------------------------------------------------------

  _insertOp(opId, time, row) {
    this.db.prepare(`INSERT INTO fm_ops(op_id,profile,time,action,path,before_sha,after_sha,evidence_ids,activity_id,event_id,detail,state)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      opId, this.profileId, time, row.action, row.path ?? null, row.beforeSha ?? null, row.afterSha ?? null,
      JSON.stringify(row.evidenceIds ?? []), row.activityId ?? null, row.eventId ?? null,
      row.detail === undefined || row.detail === null ? null : JSON.stringify(row.detail), 'committed')
  }

  audit({limit = 50, before} = {}) {
    const bounded = Number.isSafeInteger(limit) ? Math.max(1, Math.min(500, limit)) : 50
    const rows = Number.isSafeInteger(before)
      ? this.db.prepare('SELECT * FROM fm_ops WHERE profile=? AND id<? ORDER BY id DESC LIMIT ?').all(this.profileId, before, bounded)
      : this.db.prepare('SELECT * FROM fm_ops WHERE profile=? ORDER BY id DESC LIMIT ?').all(this.profileId, bounded)
    return rows.map(row => ({
      id: row.id, opId: row.op_id, profile: row.profile, time: row.time, action: row.action, path: row.path,
      beforeSha: row.before_sha, afterSha: row.after_sha,
      evidenceIds: (() => { try { return JSON.parse(row.evidence_ids) } catch { return [] } })(),
      activityId: row.activity_id, eventId: row.event_id,
      detail: row.detail ? (() => { try { return JSON.parse(row.detail) } catch { return row.detail } })() : null,
    }))
  }

  // -- crash journal --------------------------------------------------------

  _fsyncFile(path) {
    let fd
    try { fd = openSync(path, 'r+'); fsyncSync(fd) } catch { /* best effort */ } finally { if (fd !== undefined) try { closeSync(fd) } catch {} }
  }

  _prepareJournal(opId, writes, deletes) {
    const dir = join(this.journalRoot, opId)
    const files = join(dir, 'files')
    mkdirSync(files, {recursive: true, mode: 0o700})
    const manifest = {version: 1, opId, profile: this.uuid, profileId: this.profileId, time: this._nowIso(), state: 'prepared', writes: [], deletes: []}
    let counter = 0
    for (const write of writes) {
      this._assertNoSymlink(write.path)
      const abs = this._abs(write.path)
      let before = null
      let beforeSha = null
      try {
        const stat = lstatSync(abs)
        if (stat.isSymbolicLink()) throw new MemoryError('invalid_path', `记忆路径包含符号链接: ${write.path}`, {path: write.path, reason: 'symlink'})
        if (!stat.isFile()) throw new MemoryError('invalid_path', `目标不是普通文件: ${write.path}`, {path: write.path})
        before = readFileSync(abs, 'utf8')
        beforeSha = sha256Hex(before)
      } catch (error) { if (error.code !== 'ENOENT') throw error }
      const index = counter++
      const beforeName = before === null ? null : `old-${index}.bin`
      const afterName = `new-${index}.bin`
      if (beforeName) writeFileSync(join(files, beforeName), before, {encoding: 'utf8', mode: 0o600})
      writeFileSync(join(files, afterName), write.content, {encoding: 'utf8', mode: 0o600})
      manifest.writes.push({path: write.path, before: beforeName, after: afterName, beforeSha, afterSha: sha256Hex(write.content)})
    }
    for (const path of deletes) {
      this._assertNoSymlink(path)
      const abs = this._abs(path)
      let before
      try {
        const stat = lstatSync(abs)
        if (stat.isSymbolicLink()) throw new MemoryError('invalid_path', `记忆路径包含符号链接: ${path}`, {path, reason: 'symlink'})
        if (!stat.isFile()) throw new MemoryError('not_found', `目标不是普通文件: ${path}`, {path})
        before = readFileSync(abs, 'utf8')
      } catch (error) { if (error.code === 'ENOENT') continue; throw error }
      const index = counter++
      const beforeName = `old-${index}.bin`
      writeFileSync(join(files, beforeName), before, {encoding: 'utf8', mode: 0o600})
      manifest.deletes.push({path, before: beforeName, beforeSha: sha256Hex(before)})
    }
    for (const entry of [...manifest.writes, ...manifest.deletes]) {
      if (entry.before) this._fsyncFile(join(files, entry.before))
      if (entry.after) this._fsyncFile(join(files, entry.after))
    }
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest), {encoding: 'utf8', mode: 0o600})
    this._fsyncFile(join(dir, 'manifest.json'))
    return {dir, files, manifest, rolledBack: false}
  }

  _writeStagedAtomic(targetRel, stagedFile) {
    this._assertRootChain()
    this._ensureParents(targetRel)
    const abs = this._abs(targetRel)
    const temp = join(dirname(abs), `.~${targetRel.slice(targetRel.lastIndexOf('/') + 1)}.${randomBytes(4).toString('hex')}.tmp`)
    copyFileSync(stagedFile, temp)
    try { renameSync(temp, abs) } catch (error) { try { unlinkSync(temp) } catch {} throw error }
  }

  _applyFs(journal) {
    for (const write of journal.manifest.writes) {
      this._writeStagedAtomic(write.path, join(journal.files, write.after))
    }
    for (const remove of journal.manifest.deletes) {
      this._assertNoSymlink(remove.path)
      const abs = this._abs(remove.path)
      try {
        const stat = lstatSync(abs)
        if (stat.isSymbolicLink() || !stat.isFile()) throw new MemoryError('invalid_path', `拒绝删除非普通文件: ${remove.path}`, {path: remove.path})
        unlinkSync(abs)
      } catch (error) { if (error.code !== 'ENOENT') throw error }
    }
    this._pruneEmptyDirs()
  }

  _rollbackJournal(journal) {
    if (!journal || journal.rolledBack) return
    journal.rolledBack = true
    try {
      for (const write of journal.manifest.writes) {
        const abs = this._abs(write.path)
        if (write.before) {
          this._ensureParents(write.path)
          const temp = join(dirname(abs), `.~${write.path.slice(write.path.lastIndexOf('/') + 1)}.${randomBytes(4).toString('hex')}.restore`)
          copyFileSync(join(journal.files, write.before), temp)
          renameSync(temp, abs)
        } else {
          try { unlinkSync(abs) } catch (error) { if (error.code !== 'ENOENT') throw error }
        }
      }
      for (const remove of journal.manifest.deletes) {
        if (!remove.before) continue
        this._writeStagedAtomic(remove.path, join(journal.files, remove.before))
      }
      this._pruneEmptyDirs()
    } catch { /* keep the journal directory for the next recovery attempt */ return }
    try { rmSync(journal.dir, {recursive: true, force: true}) } catch {}
  }

  _discardJournal(journal) {
    if (!journal) return
    try { rmSync(journal.dir, {recursive: true, force: true}) } catch {}
  }

  _pruneEmptyDirs() {
    const dirs = []
    const collect = (absDir, out) => {
      let entries
      try { entries = readdirSync(absDir, {withFileTypes: true}) } catch { return }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue
        collect(join(absDir, entry.name), out)
      }
      out.push(absDir)
    }
    let top = []
    try { top = readdirSync(this.root, {withFileTypes: true}) } catch {}
    for (const entry of top) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue
      collect(join(this.root, entry.name), dirs)
    }
    for (const dir of dirs) {
      try { if (readdirSync(dir).length === 0) rmdirSync(dir) } catch {}
    }
  }

  _cleanupTemp() {
    if (!this._checkRoot()) return []
    const removed = []
    const walk = (absDir) => {
      let entries
      try { entries = readdirSync(absDir, {withFileTypes: true}) } catch { return }
      for (const entry of entries) {
        const abs = join(absDir, entry.name)
        if (entry.isSymbolicLink()) continue
        if (entry.isDirectory()) { if (!entry.name.startsWith('.')) walk(abs); continue }
        if (/^\.~.*\.(?:tmp|restore)$/.test(entry.name)) { try { unlinkSync(abs); removed.push(abs) } catch {} }
      }
    }
    walk(this.root)
    return removed
  }

  _recoverJournals() {
    const reports = []
    if (!existsSync(this.journalRoot)) return reports
    let names = []
    try { names = readdirSync(this.journalRoot) } catch { return reports }
    let changed = false
    for (const name of names) {
      const dir = join(this.journalRoot, name)
      let stat
      try { stat = lstatSync(dir) } catch { continue }
      if (!stat.isDirectory() || stat.isSymbolicLink()) continue
      let manifest
      try { manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) } catch {
        try { rmSync(dir, {recursive: true, force: true }) } catch {}
        reports.push({opId: name, outcome: 'discarded_unreadable'})
        continue
      }
      if (manifest.profileId !== this.profileId) continue
      const files = join(dir, 'files')
      try {
        const committed = this.db.prepare("SELECT 1 FROM fm_ops WHERE profile=? AND op_id=? AND state='committed' LIMIT 1").get(this.profileId, manifest.opId)
        this._checkRoot()
        if (committed) {
          for (const write of manifest.writes ?? []) {
            const abs = this._abs(write.path)
            let current = null
            try { current = readFileSync(abs, 'utf8') } catch {}
            if (current === null || sha256Hex(current) !== write.afterSha) this._writeStagedAtomic(write.path, join(files, write.after))
          }
          for (const remove of manifest.deletes ?? []) {
            const abs = this._abs(remove.path)
            try { unlinkSync(abs) } catch (error) { if (error.code !== 'ENOENT') throw error }
          }
          reports.push({opId: manifest.opId, outcome: 'rolled_forward'})
        } else {
          if (!this._checkRoot()) mkdirSync(this.root, {recursive: true, mode: 0o700})
          for (const write of manifest.writes ?? []) {
            const abs = this._abs(write.path)
            if (write.before) {
              this._ensureParents(write.path)
              const temp = join(dirname(abs), `.~restore.${randomBytes(4).toString('hex')}.tmp`)
              copyFileSync(join(files, write.before), temp)
              renameSync(temp, abs)
            } else { try { unlinkSync(abs) } catch (error) { if (error.code !== 'ENOENT') throw error } }
          }
          for (const remove of manifest.deletes ?? []) {
            if (remove.before) this._writeStagedAtomic(remove.path, join(files, remove.before))
          }
          reports.push({opId: manifest.opId, outcome: 'rolled_back'})
        }
        this._pruneEmptyDirs()
        rmSync(dir, {recursive: true, force: true})
        changed = true
      } catch (error) {
        reports.push({opId: manifest.opId ?? name, outcome: 'failed', message: error.message})
      }
    }
    if (changed) {
      try {
        const snapshot = this._scanActive()
        this._cacheAll(snapshot)
        const rendered = this._renderIndexFromSnapshot(snapshot)
        if (!rendered.descriptionOver.length && !rendered.overLimit) {
          const disk = snapshot.get(MEMORY_INDEX_FILE)?.content ?? null
          if (disk !== rendered.content) this._writeDerivedIndex(rendered.content)
        }
      } catch {}
      const time = this._nowIso()
      for (const report of reports) if (report.outcome === 'rolled_forward' || report.outcome === 'rolled_back') {
        try { this._insertOp('recover_' + randomBytes(6).toString('hex'), time, {action: 'recover', detail: {recoveredOp: report.opId, outcome: report.outcome}}) } catch {}
      }
    }
    return reports
  }

  _runTransaction(work) {
    const opId = 'op_' + Date.now().toString(36) + '_' + randomBytes(6).toString('hex')
    this.db.exec('SAVEPOINT fm_commit')
    let journal = null
    try {
      const out = work(opId)
      journal = out.journal ?? null
      this.db.exec('RELEASE fm_commit')
      this._discardJournal(journal)
      return out.result
    } catch (error) {
      try { this.db.exec('ROLLBACK TO fm_commit; RELEASE fm_commit') } catch {}
      if (journal) this._rollbackJournal(journal)
      throw error
    }
  }

  _prepareAndApply(opId, writes, deletes, result) {
    const journal = this._prepareJournal(opId, writes, deletes)
    try { this._applyFs(journal) } catch (error) {
      this._rollbackJournal(journal)
      throw error
    }
    return {journal, result}
  }

  // -- ensure / rebuild / verify -------------------------------------------

  ensure() {
    this._checkRoot()
    if (!existsSync(this.root)) mkdirSync(this.root, {recursive: true, mode: 0o700})
    const recovered = this._recoverJournals()
    const tempRemoved = this._cleanupTemp()
    const initialized = this._getState('initialized') === '1'
    let snapshot = this._scanActive()
    const created = []
    const time = this._nowIso()
    for (const root of ROOTS) {
      const file = root.file
      if (snapshot.has(file)) continue
      if (this._getState('suppressed:' + file) === '1') continue
      const registered = this.db.prepare('SELECT 1 FROM fm_files WHERE profile=? AND path=?').get(this.profileId, file)
      if (initialized && registered) continue // externally deleted file: keep the evidence of the change, do not paper over it
      const content = formatMemoryFile({name: root.name, description: root.description, updated: time, body: DEFAULT_BODY})
      this._assertNoSymlink(file)
      const abs = this._abs(file)
      const temp = join(this.root, `.~${file}.${randomBytes(4).toString('hex')}.tmp`)
      writeFileSync(temp, content, {encoding: 'utf8', mode: 0o600})
      try { renameSync(temp, abs) } catch (error) { try { unlinkSync(temp) } catch {} throw error }
      this._cacheWrite(file, content)
      created.push(file)
    }
    snapshot = this._scanActive()
    for (const [path, file] of snapshot) {
      if (path === MEMORY_INDEX_FILE) continue
      const registered = this.db.prepare('SELECT 1 FROM fm_files WHERE profile=? AND path=?').get(this.profileId, path)
      if (!registered) this._cacheWrite(path, file.content)
    }
    this._setState('initialized', '1')
    const index = this.syncIndex()
    return {root: this.root, created, recovered, tempRemoved, index}
  }

  verify() {
    const snapshot = this._scanActive()
    const rows = this.db.prepare('SELECT * FROM fm_files WHERE profile=?').all(this.profileId)
    const registry = new Map(rows.map(row => [row.path, row]))
    const mismatches = []
    const untracked = []
    const missing = []
    for (const [path, file] of snapshot) {
      if (path === MEMORY_INDEX_FILE) continue
      const row = registry.get(path)
      if (!row) untracked.push(path)
      else if (row.sha256 !== file.sha) mismatches.push({path, registry: row.sha256, disk: file.sha})
    }
    for (const row of rows) {
      if (row.path === MEMORY_INDEX_FILE) continue
      if (!snapshot.has(row.path)) missing.push(row.path)
    }
    let indexStale = false
    try {
      const rendered = this._renderIndexFromSnapshot(snapshot)
      indexStale = snapshot.get(MEMORY_INDEX_FILE)?.content !== rendered.content
    } catch { indexStale = true }
    return {ok: mismatches.length === 0 && untracked.length === 0 && missing.length === 0 && !indexStale, mismatches, untracked, missing, indexStale}
  }

  rebuild({force = false} = {}) {
    const report = this.verify()
    if (!force && (report.mismatches.length || report.missing.length)) {
      throw new MemoryError('conflict', '文件与记忆索引登记不一致（可能被外部修改）；请确认后用 force 重建', {reason: 'external_change', mismatches: report.mismatches, missing: report.missing, untracked: report.untracked})
    }
    const recovered = this._recoverJournals()
    this._scanActive()
    const index = this.syncIndex()
    const snapshot = this._scanActive()
    const opId = 'rebuild_' + randomBytes(6).toString('hex')
    const time = this._nowIso()
    this.db.exec('SAVEPOINT fm_rebuild')
    try {
      this._cacheAll(snapshot)
      this._insertOp(opId, time, {action: 'rebuild', detail: {files: snapshot.size, repaired: report.mismatches.length + report.missing.length + report.untracked.length, force: !!force, recovered}})
      this.db.exec('RELEASE fm_rebuild')
    } catch (error) {
      try { this.db.exec('ROLLBACK TO fm_rebuild; RELEASE fm_rebuild') } catch {}
      throw error
    }
    return {files: snapshot.size, repaired: report.mismatches.length + report.missing.length + report.untracked.length, recovered, index}
  }

  // -- atomic remember commit ----------------------------------------------

  apply({changes = [], evidence = [], evidenceIds = [], activity = null, action = 'remember', detail = null, now} = {}) {
    if (!Array.isArray(changes)) throw new MemoryError('invalid_request', 'changes 必须是数组')
    if (!Array.isArray(evidence)) throw new MemoryError('invalid_request', 'evidence 必须是数组')
    if (!Array.isArray(evidenceIds)) throw new MemoryError('invalid_request', 'evidenceIds 必须是数组')
    const time = now ?? this._nowIso()
    this.ensure()
    const snapshot = this._scanActive()
    for (const [path, file] of snapshot) {
      const row = this.db.prepare('SELECT sha256 FROM fm_files WHERE profile=? AND path=?').get(this.profileId, path)
      if (row && row.sha256 !== file.sha) {
        throw new MemoryError('conflict', `文件 ${path} 出现了记忆工具之外的变化，已保留现场；未写入任何更改`, {path, reason: 'external_change'})
      }
    }
    return this._runTransaction(opId => {
      // 1. New evidence goes into the new ledger atomically with the files.
      const evidenceReport = []
      const idMap = []
      for (const item of evidence) {
        if (!item || typeof item !== 'object') throw new MemoryError('invalid_evidence', 'evidence 条目格式无效')
        const {quote, session, message, start, end} = item
        const itemTime = item.time ?? time
        if (typeof quote !== 'string' || !quote.trim()) throw new MemoryError('invalid_evidence', 'evidence.quote 必须是非空字符串')
        if (typeof session !== 'string' || !session || typeof message !== 'string' || !message) throw new MemoryError('invalid_evidence', 'evidence 缺少会话或消息标识')
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) throw new MemoryError('invalid_evidence', 'evidence 起止偏移无效')
        if (typeof itemTime !== 'string' || !Number.isFinite(Date.parse(itemTime))) throw new MemoryError('invalid_evidence', 'evidence 时间无效')
        const owner = this.db.prepare('SELECT profile FROM session_profiles WHERE session=?').get(session)
        if (owner && owner.profile !== this.profileId) throw new MemoryError('cross_profile', '证据会话属于其他档案', {session})
        const existing = this.db.prepare('SELECT id FROM fm_evidence WHERE profile=? AND session=? AND message=? AND start=? AND end=? AND quote=?').get(this.profileId, session, message, start, end, quote)
        let id
        let created = false
        if (existing) id = existing.id
        else {
          const run = this.db.prepare('INSERT INTO fm_evidence(profile,session,message,start,end,quote,time,created) VALUES(?,?,?,?,?,?,?,?)').run(this.profileId, session, message, start, end, quote, new Date(itemTime).toISOString(), time)
          id = Number(run.lastInsertRowid)
          created = true
        }
        idMap.push(id)
        evidenceReport.push({index: idMap.length, id, quote, created})
      }
      const existingIds = []
      for (const id of evidenceIds) {
        if (!Number.isSafeInteger(id) || id < 1) throw new MemoryError('invalid_evidence_ref', 'evidenceIds 含无效 ID')
        if (!this.evidence(id)) throw new MemoryError('invalid_evidence_ref', `证据 #${id} 不存在或已删除`, {ref: id})
        if (!existingIds.includes(id)) existingIds.push(id)
      }
      const allEvidenceIds = [...new Set([...idMap, ...existingIds])]
      // Numeric references in content may point at any live evidence row of
      // this profile (old or newly inserted in this call); cross-profile and
      // deleted IDs are rejected by the profile-scoped lookup.
      const activeEvidence = id => Number.isSafeInteger(id) && id >= 1 && !!this.evidence(id)

      // 2. Apply file changes to an in-memory snapshot.
      const final = new Map([...snapshot].map(([path, file]) => [path, {...file}]))
      const touched = new Set()
      const changeReports = []
      const auditRows = []
      const changedContentPaths = new Set()
      let structural = false
      const claimPaths = (paths) => {
        for (const path of paths) {
          if (touched.has(path)) throw new MemoryError('duplicate_change', `同一次调用中对 ${path} 有多个变更`, {path})
          touched.add(path)
        }
      }
      for (const raw of changes) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new MemoryError('invalid_request', 'changes 条目必须是对象')
        const mode = raw.mode
        if (!['create', 'replace', 'delete', 'move'].includes(mode)) throw new MemoryError('invalid_request', `未知的变更模式: ${String(mode)}`)
        const allowedKeys = mode === 'create' ? ['path', 'mode', 'content']
          : mode === 'replace' ? ['path', 'mode', 'baseVersion', 'content']
            : mode === 'delete' ? ['path', 'mode', 'baseVersion'] : ['mode', 'from', 'to', 'baseVersion']
        for (const key of Object.keys(raw)) if (!allowedKeys.includes(key)) throw new MemoryError('invalid_request', `${mode} 变更含未知字段 ${key}`, {mode, field: key})
        if (mode === 'move') {
          const from = normalizeMemoryPath(raw.from)
          const to = normalizeMemoryPath(raw.to)
          for (const [label, value] of [['from', from], ['to', to]]) {
            if (value === MEMORY_INDEX_FILE || ROOT_SET.has(value)) throw new MemoryError('protected_path', `${label} 不能是根文件或 MEMORY.md: ${value}`, {path: value})
            if (!value.includes('/')) throw new MemoryError('protected_path', `${label} 必须是 memory/ 子目录中的文件: ${value}`, {path: value})
            if (value.startsWith(ACTIVITY_DIRECTORY + '/')) throw new MemoryError('protected_path', '活动事件文件只能由 activity 参数生成与管理操作处理', {path: value})
          }
          claimPaths([from, to])
          const source = snapshot.get(from)
          if (!source) throw new MemoryError('not_found', `要移动的文件不存在: ${from}`, {path: from})
          this._requireBaseVersion(raw.baseVersion, source.sha, from)
          if (final.has(to) || samePathCaseInsensitive(final, to)) throw new MemoryError('conflict', `移动目标已存在: ${to}`, {path: to, reason: 'already_exists'})
          final.delete(from)
          final.set(to, {...source})
          structural = true
          changeReports.push({path: to, from, mode: 'move', version: versionOf(source.content), beforeVersion: 'sha256:' + source.sha})
          auditRows.push({action: 'move', path: from, beforeSha: source.sha, afterSha: null, detail: {to}})
          auditRows.push({action: 'move_to', path: to, beforeSha: null, afterSha: source.sha, detail: {from}})
          continue
        }
        const path = normalizeMemoryPath(raw.path)
        if (mode === 'create') {
          if (path === MEMORY_INDEX_FILE || ROOT_SET.has(path)) throw new MemoryError('protected_path', `不能新建 ${path}；九份根文件由档案初始化生成，只能整篇 replace`, {path})
          if (!path.includes('/')) throw new MemoryError('protected_path', `create 只能在 memory/ 的子目录中新建文件: ${path}`, {path})
          if (path.startsWith(ACTIVITY_DIRECTORY + '/')) throw new MemoryError('protected_path', '活动事件文件只能由 activity 参数生成', {path})
          if (raw.baseVersion !== undefined) throw new MemoryError('invalid_request', 'create 不接受 baseVersion', {path})
          claimPaths([path])
          if (final.has(path) || samePathCaseInsensitive(final, path)) throw new MemoryError('conflict', `目标已存在: ${path}`, {path, reason: 'already_exists'})
          if (typeof raw.content !== 'string' || !raw.content.trim()) throw new MemoryError('invalid_content', `${path}: content 必须是非空 Markdown 字符串`, {path})
          const resolved = resolveEvidencePlaceholders(raw.content, idMap)
          const draft = validateMemoryDraft(resolved, {time, path, maxChars: this.maxFileChars})
          final.set(path, {content: draft.content, sha: sha256Hex(draft.content)})
          changedContentPaths.add(path)
          structural = true
          changeReports.push({path, mode: 'create', version: versionOf(draft.content)})
          auditRows.push({action: 'create', path, beforeSha: null, afterSha: sha256Hex(draft.content)})
          continue
        }
        if (mode === 'replace') {
          if (path === MEMORY_INDEX_FILE) throw new MemoryError('protected_path', 'MEMORY.md 是自动生成的只读索引，不能 replace', {path})
          if (path.startsWith(ACTIVITY_DIRECTORY + '/')) throw new MemoryError('protected_path', '活动事件文件不能 replace', {path})
          if (!ROOT_SET.has(path) && !path.includes('/')) throw new MemoryError('invalid_path', `未知的根文件: ${path}`, {path})
          claimPaths([path])
          const source = snapshot.get(path)
          if (!source) throw new MemoryError('not_found', `要替换的文件不存在: ${path}`, {path})
          this._requireBaseVersion(raw.baseVersion, source.sha, path)
          if (typeof raw.content !== 'string' || !raw.content.trim()) throw new MemoryError('invalid_content', `${path}: content 必须是非空 Markdown 字符串`, {path})
          const resolved = resolveEvidencePlaceholders(raw.content, idMap)
          const draft = validateMemoryDraft(resolved, {time, path, maxChars: this.maxFileChars})
          final.set(path, {content: draft.content, sha: sha256Hex(draft.content)})
          changedContentPaths.add(path)
          structural = true
          changeReports.push({path, mode: 'replace', version: versionOf(draft.content), beforeVersion: 'sha256:' + source.sha})
          auditRows.push({action: 'replace', path, beforeSha: source.sha, afterSha: sha256Hex(draft.content)})
          continue
        }
        // delete
        if (path === MEMORY_INDEX_FILE || ROOT_SET.has(path)) throw new MemoryError('protected_path', `不能删除根文件或 MEMORY.md: ${path}`, {path})
        if (!path.includes('/')) throw new MemoryError('protected_path', `delete 只能删除 memory/ 子目录中的子文件: ${path}`, {path})
        if (path.startsWith(ACTIVITY_DIRECTORY + '/')) throw new MemoryError('protected_path', '活动事件文件不能通过 changes 删除', {path})
        claimPaths([path])
        const source = snapshot.get(path)
        if (!source) throw new MemoryError('not_found', `要删除的文件不存在: ${path}`, {path})
        this._requireBaseVersion(raw.baseVersion, source.sha, path)
        final.delete(path)
        structural = true
        changeReports.push({path, mode: 'delete', beforeVersion: 'sha256:' + source.sha})
        auditRows.push({action: 'delete', path, beforeSha: source.sha, afterSha: null})
      }

      // 3. Optional structured activity event file.
      let activityResult
      let activityPath = null
      if (activity) {
        if (!activity || typeof activity !== 'object' || Array.isArray(activity)) throw new MemoryError('invalid_activity', 'activity 必须是对象')
        const event = {...activity, evidence: allEvidenceIds, time: activity.time ?? time}
        const rendered = renderActivityEvent(event)
        if (final.has(rendered.path)) throw new MemoryError('conflict', `活动事件已存在: ${rendered.path}`, {path: rendered.path, reason: 'already_exists'})
        const eventSha = sha256Hex(rendered.content)
        final.set(rendered.path, {content: rendered.content, sha: eventSha})
        activityPath = rendered.path
        structural = true
        activityResult = {activityId: event.activityId, eventId: event.eventId, title: event.title, path: rendered.path, time: event.time, evidenceIds: [...allEvidenceIds], ...(event.receipt ? {receipt: {...event.receipt}} : {})}
        auditRows.push({action: 'activity', path: rendered.path, beforeSha: null, afterSha: eventSha, activityId: event.activityId, eventId: event.eventId})
      }

      if (!changes.length && !activity) throw new MemoryError('no_changes', '没有文件变更或活动事件可提交')
      if (!changes.length && activity && allEvidenceIds.length === 0) throw new MemoryError('invalid_evidence', 'activity 需要至少一条原话证据')

      // 4. Evidence references and “依据” entries of changed/new content.
      for (const path of changedContentPaths) {
        const content = final.get(path).content
        for (const ref of extractEvidenceRefs(content)) {
          // Canonical token, canonical label (`原话 #<id>` / `原话 #新<N>`) and a live
          // evidence row of this profile are all required. The scan is conservative:
          // every literal explore-together-evidence: occurrence must be a well-formed citation.
          if (ref.kind !== 'evidence' || ref.unresolved || !ref.id || !activeEvidence(ref.id)) {
            const reason = ref.reason ?? (ref.unresolved ? 'unresolved_placeholder' : (ref.id && !activeEvidence(ref.id) ? 'evidence_missing_or_deleted' : 'invalid_evidence_ref'))
            throw new MemoryError('invalid_evidence_ref', `${path} 含无效证据引用（${reason}）：${ref.target ?? ('explore-together-evidence:' + ref.rawRef)}`, {path, ref: ref.rawRef ?? ref.target, reason, ...(ref.label !== null && ref.label !== undefined ? {label: ref.label} : {})})
          }
        }
        for (const item of evidenceSectionItems(content)) {
          const valid = item.refs.filter(ref => ref.kind === 'evidence' && !ref.unresolved && ref.id && activeEvidence(ref.id)).length
          if (!valid) throw new MemoryError('missing_evidence_ref', `${path} 的“依据”条目缺少有效原话引用: ${item.text.slice(0, 80)}`, {path, item: item.text.slice(0, 200)})
        }
      }

      // 5. Relative links over the final active tree (dangling / escaping / cycles).
      if (structural) {
        const directorySet = new Set()
        for (const path of final.keys()) {
          const parts = path.split('/')
          for (let i = 1; i < parts.length; i++) directorySet.add(parts.slice(0, i).join('/'))
        }
        // Links to archived files are not dangling: management archiving keeps
        // the active parent text untouched and readers flag the link as
        // "archived". They stay visible in `links` and never become graph edges.
        const archivedOriginals = new Set()
        for (const archivedKey of this._scan({includeArchive: true}).keys()) {
          if (archivedKey.startsWith(ARCHIVE_DIRECTORY + '/')) archivedOriginals.add(archivedKey.slice(ARCHIVE_DIRECTORY.length + 1).replace(ARCHIVE_STAMP, ''))
        }
        const edges = new Map()
        for (const [path, file] of [...final.entries()].sort(([a], [b]) => a.localeCompare(b))) {
          // MEMORY.md is generated from the nine roots; its mandatory links are
          // not model-authored graph edges and must not create false cycles when
          // a memory file links back to the index.
          if (path === MEMORY_INDEX_FILE) continue
          const body = bodyOf(file.content)
          const targets = []
          for (const link of extractLinks(body)) {
            const classified = classifyLink(path, link.target, link.label)
            if (classified.kind === 'evidence') continue
            if (classified.kind === 'external' || classified.kind === 'anchor') continue
            if (classified.kind === 'invalid') throw new MemoryError('invalid_link', `${path} 含无效链接 [${link.label}](${link.target}): ${classified.reason}`, {path, target: link.target, reason: classified.reason})
            const target = classified.path
            if (classified.directory) {
              if (directorySet.has(target) || final.has(target)) continue
              if (archivedOriginals.has(target) || [...archivedOriginals].some(original => original.startsWith(target + '/'))) continue
              throw new MemoryError('dangling_link', `${path} 链接的目录不存在: ${link.target}`, {path, target: target, resolved: link.target})
            }
            if (target === MEMORY_INDEX_FILE || final.has(target)) {
              if (target !== MEMORY_INDEX_FILE && final.has(target)) targets.push(target)
              continue
            }
            if (archivedOriginals.has(target)) continue
            throw new MemoryError('dangling_link', `${path} 链接的目标不存在（最终树中无此文件）: ${link.target} → ${target}`, {path, target: target, resolved: link.target})
          }
          if (targets.length) edges.set(path, [...new Set(targets)])
        }
        // DFS cycle detection.
        const color = new Map()
        const stack = []
        const visit = (node) => {
          color.set(node, 1)
          stack.push(node)
          for (const next of edges.get(node) ?? []) {
            if (color.get(next) === 1) {
              const cycle = [...stack.slice(stack.indexOf(next)), next]
              throw new MemoryError('link_cycle', '文件相对链接形成循环: ' + cycle.join(' → '), {cycle})
            }
            if (!color.has(next)) visit(next)
          }
          stack.pop()
          color.set(node, 2)
        }
        for (const node of [...edges.keys()].sort()) if (!color.has(node)) visit(node)
      }

      // 6. Re-render MEMORY.md from the final tree and enforce hard limits.
      const rendered = this._renderIndexFromSnapshot(final)
      this._assertIndexFits(rendered)

      // 7. Compute the concrete filesystem plan.
      const writes = []
      const deletes = []
      for (const [path, file] of final) {
        const old = snapshot.get(path)
        if (!old || old.content !== file.content) writes.push({path, content: file.content})
      }
      for (const path of snapshot.keys()) if (!final.has(path)) deletes.push(path)
      const indexBefore = snapshot.get(MEMORY_INDEX_FILE)?.content ?? null
      const indexChanged = indexBefore !== rendered.content
      if (indexChanged) writes.push({path: MEMORY_INDEX_FILE, content: rendered.content})

      // 8. Database: audit rows, file hashes, rebuildable term cache.
      for (const row of auditRows) this._insertOp(opId, time, {...row, evidenceIds: allEvidenceIds, activityId: row.activityId ?? activityResult?.activityId ?? null, eventId: row.eventId ?? activityResult?.eventId ?? null})
      if (indexChanged) {
        auditRows.push({action: 'index', path: MEMORY_INDEX_FILE, beforeSha: indexBefore === null ? null : sha256Hex(indexBefore), afterSha: sha256Hex(rendered.content)})
        this._insertOp(opId, time, {action: 'index', path: MEMORY_INDEX_FILE, beforeSha: indexBefore === null ? null : sha256Hex(indexBefore), afterSha: sha256Hex(rendered.content), evidenceIds: allEvidenceIds, activityId: activityResult?.activityId ?? null, eventId: activityResult?.eventId ?? null})
      }
      for (const write of writes) this._cacheWrite(write.path, write.content)
      for (const path of deletes) this._cacheDelete(path)

      const result = {
        ok: true, opId, time,
        evidence: evidenceReport,
        evidenceIds: allEvidenceIds,
        changes: changeReports,
        ...(activityResult ? {activity: activityResult} : {}),
        index: {path: MEMORY_INDEX_FILE, content: rendered.content, version: versionOf(rendered.content), length: rendered.length, limit: rendered.limit},
        l1: rendered.content,
        links: changeReports.map(change => ({path: change.path, version: change.version})),
      }
      if (detail !== null) result.detail = detail
      const applied = this._prepareAndApply(opId, writes, deletes, result)
      return applied
    })
  }

  _requireBaseVersion(value, actualSha, path) {
    const hex = normalizeVersion(value)
    if (hex === null) {
      throw new MemoryError('conflict', `缺少有效的 baseVersion（请先读取文件取得 version）: ${path}`, {path, reason: value === undefined || value === null ? 'missing_base_version' : 'invalid_base_version', expected: 'sha256:' + actualSha})
    }
    if (hex !== actualSha) {
      throw new MemoryError('conflict', `baseVersion 与当前文件哈希不一致（文件可能已变化）: ${path}`, {path, reason: 'stale', expected: 'sha256:' + actualSha, baseVersion: 'sha256:' + hex})
    }
  }

  // -- management: archive / unarchive / delete -----------------------------

  _auditForPlan(rows, evidenceIds = [], activityId = null, eventId = null) {
    return rows.map(row => ({...row, evidenceIds, activityId: row.activityId ?? activityId, eventId: row.eventId ?? eventId}))
  }

  _writePlan(activeBefore, activeAfter) {
    const writes = []
    const deletes = []
    for (const [path, file] of activeAfter) {
      const old = activeBefore.get(path)
      if (!old || old.content !== file.content) writes.push({path, content: file.content})
    }
    for (const path of activeBefore.keys()) if (!activeAfter.has(path)) deletes.push(path)
    const indexBefore = activeBefore.get(MEMORY_INDEX_FILE)?.content ?? null
    const after = new Map(activeAfter)
    return {writes, deletes, indexBefore, after}
  }

  _commitManagement(work) {
    return this._runTransaction(opId => {
      const time = this._nowIso()
      const plan = work(opId, time)
      for (const write of plan.writes) this._cacheWrite(write.path, write.content)
      for (const path of plan.deletes) this._cacheDelete(path)
      for (const [key, value] of plan.stateUpdates ?? []) this._setState(key, value)
      for (const row of plan.auditRows) this._insertOp(opId, time, row)
      return this._prepareAndApply(opId, plan.writes, plan.deletes, plan.result)
    })
  }

  archive(path, {now} = {}) {
    this.ensure()
    const time = now ?? this._nowIso()
    const raw = typeof path === 'string' ? path.replace(/\/+$/, '') : path
    if (typeof raw !== 'string' || !raw) throw new MemoryError('invalid_path', '归档需要文件或目录路径', {path})
    if (raw === MEMORY_INDEX_FILE) throw new MemoryError('protected_path', 'MEMORY.md 是自动生成的派生索引，不需要归档', {path: raw})
    if (raw.startsWith(ARCHIVE_DIRECTORY + '/') || raw === ARCHIVE_DIRECTORY) throw new MemoryError('invalid_path', '目录已在归档中', {path: raw})
    const snapshot = this._scanActive()
    const isFile = snapshot.has(raw)
    const dir = !isFile ? normalizeMemoryDirectory(raw) : null
    const originals = isFile ? [raw] : [...snapshot.keys()].filter(item => item.startsWith(dir + '/')).sort()
    if (!originals.length) throw new MemoryError('not_found', `没有可归档的文件: ${raw}`, {path: raw})
    for (const original of originals) {
      if (original === MEMORY_INDEX_FILE) throw new MemoryError('protected_path', 'MEMORY.md 是自动生成的派生索引，不需要归档', {path: original})
    }
    return this._commitManagement((opId, nowIso) => {
      const after = new Map(snapshot)
      const writes = []
      const deletes = []
      const auditRows = []
      const stateUpdates = []
      const stamp = nowIso.replace(/[-:.]/g, '')
      const archived = []
      for (const original of originals) {
        after.delete(original)
        const file = snapshot.get(original)
        let archiveRel = `${ARCHIVE_DIRECTORY}/${original}`
        if (existsSync(this._abs(archiveRel)) || writes.some(write => write.path === archiveRel)) {
          const versioned = original.replace(/\.md$/, `@${stamp}.md`)
          archiveRel = `${ARCHIVE_DIRECTORY}/${versioned}`
          let counter = 1
          while (existsSync(this._abs(archiveRel)) || writes.some(write => write.path === archiveRel)) {
            archiveRel = `${ARCHIVE_DIRECTORY}/${original.replace(/\.md$/, `@${stamp}-${counter++}.md`)}`
          }
        }
        writes.push({path: archiveRel, content: file.content})
        deletes.push(original)
        auditRows.push({action: 'archive', path: original, beforeSha: file.sha, afterSha: null, evidenceIds: [], detail: {archivedPath: archiveRel, ...(isFile ? {} : {tree: true})}})
        archived.push({from: original, to: archiveRel, version: versionOf(file.content)})
        if (ROOT_SET.has(original)) stateUpdates.push([`suppressed:${original}`, '1'])
      }
      // Regenerate index from remaining active files.
      let rendered
      try { rendered = this._renderIndexFromSnapshot(after); this._assertIndexFits(rendered) } catch (error) { throw error }
      const indexBefore = snapshot.get(MEMORY_INDEX_FILE)?.content ?? null
      if (indexBefore !== rendered.content) {
        after.set(MEMORY_INDEX_FILE, {content: rendered.content, sha: sha256Hex(rendered.content)})
        writes.push({path: MEMORY_INDEX_FILE, content: rendered.content})
        auditRows.push({action: 'index', path: MEMORY_INDEX_FILE, beforeSha: indexBefore === null ? null : sha256Hex(indexBefore), afterSha: sha256Hex(rendered.content), evidenceIds: []})
      }
      return {
        writes, deletes, stateUpdates, auditRows,
        result: {ok: true, opId, time: nowIso, archived, index: {path: MEMORY_INDEX_FILE, content: rendered.content, version: versionOf(rendered.content), length: rendered.length, limit: rendered.limit}},
      }
    })
  }

  unarchive(archivedPath, {now} = {}) {
    this.ensure()
    const time = now ?? this._nowIso()
    const normalized = normalizeMemoryPath(archivedPath, {allowArchive: true})
    if (!normalized.startsWith(ARCHIVE_DIRECTORY + '/')) throw new MemoryError('invalid_path', 'unarchive 需要 .archive/ 下的归档文件路径', {path: archivedPath})
    const rel = normalized.slice(ARCHIVE_DIRECTORY.length + 1)
    const original = rel.replace(ARCHIVE_STAMP, '')
    if (original === MEMORY_INDEX_FILE) throw new MemoryError('protected_path', 'MEMORY.md 不能从归档恢复；它由程序自动生成', {path: archivedPath})
    const validateOriginal = original.startsWith(ACTIVITY_DIRECTORY + '/') ? normalizeMemoryPath(original) : normalizeMemoryPath(original)
    void validateOriginal
    const content = this._readDisk(normalized)
    if (content === null) throw new MemoryError('not_found', `归档文件不存在: ${normalized}`, {path: normalized})
    const sha = sha256Hex(content)
    return this._commitManagement((opId, nowIso) => {
      const snapshot = this._scanActive()
      if (snapshot.has(original) || samePathCaseInsensitive(snapshot, original)) throw new MemoryError('conflict', `恢复目标已存在: ${original}`, {path: original, reason: 'already_exists'})
      const after = new Map(snapshot)
      after.set(original, {content, sha})
      const rendered = this._renderIndexFromSnapshot(after)
      this._assertIndexFits(rendered)
      const writes = [{path: original, content}]
      const deletes = [normalized]
      const auditRows = [{action: 'unarchive', path: original, beforeSha: null, afterSha: sha, evidenceIds: [], detail: {from: normalized}}]
      const stateUpdates = ROOT_SET.has(original) ? [[`suppressed:${original}`, null]] : []
      const indexBefore = snapshot.get(MEMORY_INDEX_FILE)?.content ?? null
      if (indexBefore !== rendered.content) {
        writes.push({path: MEMORY_INDEX_FILE, content: rendered.content})
        auditRows.push({action: 'index', path: MEMORY_INDEX_FILE, beforeSha: indexBefore === null ? null : sha256Hex(indexBefore), afterSha: sha256Hex(rendered.content), evidenceIds: []})
      }
      return {
        writes, deletes, stateUpdates, auditRows,
        result: {ok: true, opId, time: nowIso, restored: {from: normalized, to: original, version: versionOf(content)}, index: {path: MEMORY_INDEX_FILE, content: rendered.content, version: versionOf(rendered.content), length: rendered.length, limit: rendered.limit}},
      }
    })
  }

  deleteFile(path, {now} = {}) {
    this.ensure()
    const time = now ?? this._nowIso()
    if (typeof path !== 'string' || !path) throw new MemoryError('invalid_path', '删除需要文件或目录路径', {path})
    if (path === '.archive') throw new MemoryError('invalid_path', '请逐个删除归档文件', {path})
    // Deleting an archived file explicitly is allowed (management only).
    if (path.startsWith(ARCHIVE_DIRECTORY + '/')) {
      const normalized = normalizeMemoryPath(path, {allowArchive: true})
      const content = this._readDisk(normalized)
      if (content === null) throw new MemoryError('not_found', `归档文件不存在: ${normalized}`, {path: normalized})
      return this._commitManagement((opId, nowIso) => ({
        writes: [], deletes: [normalized],
        stateUpdates: [],
        auditRows: [{action: 'delete_archived', path: normalized, beforeSha: sha256Hex(content), afterSha: null, evidenceIds: [], detail: {archived: true}}],
        result: {ok: true, opId, time: nowIso, deleted: [normalized], archived: true},
      }))
    }
    const raw = path.replace(/\/+$/, '')
    if (raw === MEMORY_INDEX_FILE) throw new MemoryError('protected_path', 'MEMORY.md 是自动生成的派生索引；删除主题文件即可让它自动重算', {path: raw})
    const snapshot = this._scanActive()
    const isFile = snapshot.has(raw)
    const dir = !isFile ? normalizeMemoryDirectory(raw) : null
    const originals = isFile ? [raw] : [...snapshot.keys()].filter(item => item.startsWith(dir + '/')).sort()
    if (!originals.length) throw new MemoryError('not_found', `没有可删除的文件: ${raw}`, {path: raw})
    return this._commitManagement((opId, nowIso) => {
      const after = new Map(snapshot)
      const auditRows = []
      const stateUpdates = []
      for (const original of originals) {
        const file = snapshot.get(original)
        after.delete(original)
        auditRows.push({action: isFile ? 'delete_file' : 'delete_tree', path: original, beforeSha: file.sha, afterSha: null, evidenceIds: [], detail: isFile ? null : {tree: dir}})
        if (ROOT_SET.has(original)) stateUpdates.push([`suppressed:${original}`, '1'])
      }
      const rendered = this._renderIndexFromSnapshot(after)
      this._assertIndexFits(rendered)
      const indexBefore = snapshot.get(MEMORY_INDEX_FILE)?.content ?? null
      const writes = []
      if (indexBefore !== rendered.content) {
        writes.push({path: MEMORY_INDEX_FILE, content: rendered.content})
        auditRows.push({action: 'index', path: MEMORY_INDEX_FILE, beforeSha: indexBefore === null ? null : sha256Hex(indexBefore), afterSha: sha256Hex(rendered.content), evidenceIds: []})
      }
      return {
        writes, deletes: originals, stateUpdates, auditRows,
        result: {ok: true, opId, time: nowIso, deleted: originals, index: {path: MEMORY_INDEX_FILE, content: rendered.content, version: versionOf(rendered.content), length: rendered.length, limit: rendered.limit}},
      }
    })
  }
}
