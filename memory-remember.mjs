// Deterministic write path for file memory (scheme A: the main model calls
// explore_together_remember explicitly; no background model, no queue).
//
// MemoryRemember validates the current user message authorization, literal
// quotes, change shapes and structured activity fields, then delegates the
// atomic commit (evidence ledger + files + activity event + audit + index)
// to MemoryStore.apply. Expected failures are returned as
// `{ok:false, error:<code>, message, ...details}` and never half-write.

import { randomBytes } from 'node:crypto'
import { realpathSync, statSync } from 'node:fs'
import { isAbsolute, resolve, sep } from 'node:path'
import {
  ACTIVITY_FIELD_MAX, ACTIVITY_TITLE_MAX, MemoryError, activityEventPath,
} from './memory-files.mjs'
import { ALLOWED, analyzeUserText, checkEvidenceQuote } from './memory-safety.mjs'

export const ACTIVITY_ID_PATTERN = /^act_[A-Za-z0-9_-]{4,60}$/
export const EVENT_ID_PATTERN = /^evt_[A-Za-z0-9_-]{4,60}$/
export const ACTIVITY_FILE_MAX = 260
const RECEIPT_TOOLS = ['writing_editor', 'reading_document']

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const invalid = (code, message, details) => new MemoryError(code, message, details)

function normalizeTime(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null
  if (typeof value === 'number' && Number.isFinite(value)) { const date = new Date(value); return Number.isFinite(date.getTime()) ? date.toISOString() : null }
  if (typeof value === 'string' && value.trim()) { const date = new Date(value); return Number.isFinite(date.getTime()) ? date.toISOString() : null }
  return null
}

// Workspace-relative literal path, same safety rules as the old receipt
// validation: no absolute paths, no colon/backslash, no empty/'.'/'..'/hidden segments.
export function safeWorkspacePath(file) {
  if (typeof file !== 'string' || !file || file.length > 400) return null
  if (/[:\\\x00-\x1f\u007f]/.test(file) || file.startsWith('/') || file.endsWith('/')) return null
  const parts = file.split('/')
  if (parts.some(part => !part || part === '.' || part === '..' || part.startsWith('.'))) return null
  return file
}

export function workspaceFileAvailable(workspace, file) {
  if (typeof workspace !== 'string' || !workspace || !isAbsolute(workspace)) return false
  const safe = safeWorkspacePath(file)
  if (!safe) return false
  try {
    const expected = resolve(workspace, ...safe.split('/'))
    const base = resolve(workspace)
    if (expected !== base && !expected.startsWith(base + sep)) return false
    return realpathSync(expected) === expected && statSync(expected).isFile()
  } catch { return false }
}

function optionalActivityText(value, field, max) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw invalid('invalid_activity', `activity.${field} 必须是字符串`, {field})
  const text = value.trim()
  if (!text) return undefined
  if (/[\r\n\p{Cc}]/u.test(text)) throw invalid('invalid_activity', `activity.${field} 必须是单行文本`, {field})
  if ([...text].length > max) throw invalid('invalid_activity', `activity.${field} 超过 ${max} 字符`, {field, chars: [...text].length, max})
  return text
}

export class MemoryRemember {
  constructor(store, options = {}) {
    if (!store || typeof store.apply !== 'function') throw new TypeError('MemoryRemember requires a MemoryStore')
    this.store = store
    this.options = options
  }

  _normalizeContext(raw) {
    if (!isPlainObject(raw)) throw invalid('invalid_request', '缺少当前回合上下文')
    const session = raw.session
    if (typeof session !== 'string' || !session.trim()) throw invalid('invalid_request', '缺少当前会话 session')
    let message = raw.message
    if (!isPlainObject(message) && raw.messageId !== undefined) message = {id: raw.messageId, text: raw.text, time: raw.time}
    if (!isPlainObject(message)) throw invalid('invalid_request', '缺少当前用户消息 message')
    const messageId = message.id ?? message.messageId
    if (typeof messageId !== 'string' || !messageId) throw invalid('invalid_request', '缺少当前用户消息 id')
    if (typeof message.text !== 'string') throw invalid('invalid_request', '缺少当前用户消息文本 text')
    const time = normalizeTime(message.time)
    if (!time) throw invalid('invalid_request', '当前用户消息时间无效')
    const workspace = typeof raw.workspace === 'string' && raw.workspace.trim() ? raw.workspace
      : typeof raw.space === 'string' && raw.space ? raw.space : null
    const receipts = raw.receipts === undefined || raw.receipts === null ? [] : raw.receipts
    if (!Array.isArray(receipts)) throw invalid('invalid_request', 'receipts 必须是数组')
    return {session, messageId, messageText: message.text, time, workspace, receipts}
  }

  // Validate a caller-supplied receipt (from the current turn's verified tool
  // cache). Returns {ok:true, path, tool?} / {ok:false, reason}.
  _checkReceipt(raw, context) {
    if (!isPlainObject(raw)) return {ok: false, reason: 'invalid'}
    const path = raw.path ?? raw.file
    const workspace = raw.workspace ?? raw.space ?? raw.cwd
    const tool = raw.tool
    if (typeof path !== 'string' || !safeWorkspacePath(path)) return {ok: false, reason: 'invalid'}
    if (raw.success !== true || raw.visible !== true) return {ok: false, reason: 'invalid'}
    if (tool !== undefined && !RECEIPT_TOOLS.includes(tool)) return {ok: false, reason: 'invalid'}
    if (tool === 'reading_document' && !(Number.isInteger(raw.page) && raw.page > 0)) return {ok: false, reason: 'invalid'}
    if (raw.session !== context.session) return {ok: false, reason: 'invalid'}
    if (!context.workspace || workspace !== context.workspace) return {ok: false, reason: 'invalid'}
    if (!workspaceFileAvailable(context.workspace, path)) return {ok: false, reason: 'file_unavailable', path}
    return {ok: true, path, ...(tool !== undefined ? {tool} : {})}
  }

  _validateActivity(raw, context, checkedReceipts) {
    if (!isPlainObject(raw)) throw invalid('invalid_activity', 'activity 必须是对象')
    const allowed = ['id', 'title', 'progress', 'decision', 'question', 'file', 'related', 'reason', 'receipt']
    for (const key of Object.keys(raw)) if (!allowed.includes(key)) throw invalid('invalid_activity', `activity 含未知字段 ${key}`, {field: key})
    const progress = optionalActivityText(raw.progress, 'progress', ACTIVITY_FIELD_MAX)
    if (!progress) throw invalid('invalid_activity', 'activity.progress 必填（本次实际进展）', {field: 'progress'})
    const decision = optionalActivityText(raw.decision, 'decision', ACTIVITY_FIELD_MAX)
    const question = optionalActivityText(raw.question, 'question', ACTIVITY_FIELD_MAX)
    const reason = optionalActivityText(raw.reason, 'reason', ACTIVITY_FIELD_MAX)
    const file = optionalActivityText(raw.file, 'file', ACTIVITY_FILE_MAX)
    const title = optionalActivityText(raw.title, 'title', ACTIVITY_TITLE_MAX)
    const related = optionalActivityText(raw.related, 'related', 80)
    const id = optionalActivityText(raw.id, 'id', 80)

    const activities = this.store.listActivities()
    let activityId
    let activityTitle
    if (id !== undefined) {
      if (!ACTIVITY_ID_PATTERN.test(id) || !activities.some(item => item.id === id)) {
        throw invalid('unknown_activity', `活动 ${id} 不存在；续接已有活动必须使用已有 id，新建请用 title`, {id, available: activities.map(item => item.id)})
      }
      const existing = activities.find(item => item.id === id)
      if (title !== undefined && title !== existing.title) {
        throw invalid('invalid_activity', `续接已有活动 ${id} 时 title 必须省略或与已有标题一致（${existing.title}）`, {field: 'title', id, expected: existing.title})
      }
      activityId = id
      activityTitle = existing.title
    } else {
      if (!title) throw invalid('invalid_activity', '新建活动需要 activity.title（续接已有活动请用 activity.id）', {field: 'title'})
      const duplicate = activities.find(item => item.title === title)
      if (duplicate) {
        throw invalid('duplicate_activity_title', `已有同名活动「${title}」(${duplicate.id})，请用 activity.id 续接，不要用 title 重复新建`, {existingId: duplicate.id, title})
      }
      do { activityId = 'act_' + randomBytes(6).toString('hex') } while (this.store.activityExists(activityId) || activities.some(item => item.id === activityId))
      activityTitle = title
    }

    if (related !== undefined) {
      if (!ACTIVITY_ID_PATTERN.test(related) || related === activityId || !activities.some(item => item.id === related)) {
        throw invalid('invalid_related', `activity.related 必须指向同档案中另一个已有活动 id: ${related}`, {related})
      }
      if (!reason) throw invalid('invalid_related', 'activity.related 需要同时提供 reason（两项活动的联系依据）', {related})
    } else if (reason !== undefined) {
      throw invalid('invalid_activity', 'activity.reason 需要与 related 一起提供', {field: 'reason'})
    }

    let receipt
    if (raw.receipt !== undefined && raw.receipt !== null) {
      const requested = raw.receipt
      if (!isPlainObject(requested)) throw invalid('invalid_activity', 'activity.receipt 必须是对象 {path, tool?}', {field: 'receipt'})
      for (const key of Object.keys(requested)) if (!['path', 'tool'].includes(key)) throw invalid('invalid_activity', `activity.receipt 含未知字段 ${key}`, {field: 'receipt'})
      const receiptPath = typeof requested.path === 'string' ? requested.path.trim() : ''
      const receiptTool = typeof requested.tool === 'string' && requested.tool.trim() ? requested.tool.trim() : undefined
      if (!safeWorkspacePath(receiptPath)) throw invalid('invalid_receipt', 'activity.receipt.path 必须是工作区相对文件路径', {field: 'receipt'})
      if (receiptTool !== undefined && !RECEIPT_TOOLS.includes(receiptTool)) throw invalid('invalid_receipt', `不支持的 receipt.tool: ${receiptTool}`, {field: 'receipt', tool: receiptTool})
      const candidates = checkedReceipts.filter(item => item.ok && item.path === receiptPath)
      const matching = candidates.filter(item => receiptTool === undefined || item.tool === receiptTool)
      if (!matching.length) {
        const unavailable = checkedReceipts.some(item => !item.ok && item.reason === 'file_unavailable' && item.path === receiptPath)
        if (unavailable && !candidates.length) throw invalid('file_unavailable', `receipt 指向的文件当前不可用: ${receiptPath}`, {file: receiptPath})
        throw invalid('invalid_receipt', `activity.receipt 只能引用当前回合成功且可见、同会话同工作区的工具结果: ${receiptPath}${receiptTool ? '（' + receiptTool + '）' : ''}`, {path: receiptPath, ...(receiptTool ? {tool: receiptTool} : {})})
      }
      receipt = {path: receiptPath, ...(receiptTool !== undefined ? {tool: receiptTool} : {})}
    }

    if (file !== undefined) {
      if (!safeWorkspacePath(file)) throw invalid('invalid_activity', 'activity.file 必须是工作区相对文件路径（不含绝对路径、反斜杠、.. 或隐藏段）', {field: 'file'})
      const fromQuote = context.messageText.includes(file)
      const fromReceipt = checkedReceipts.some(item => item.ok && item.path === file)
      if (!fromQuote && !fromReceipt) throw invalid('file_unavailable', `activity.file 必须逐字出现在当前用户原话中，或与已验证回执的文件一致: ${file}`, {file})
      if (!workspaceFileAvailable(context.workspace, file)) throw invalid('file_unavailable', `activity.file 在当前工作区不可用: ${file}`, {file})
    }

    let eventId
    do { eventId = 'evt_' + randomBytes(6).toString('hex') } while (this.store._readDisk(activityEventPath(activityId, eventId)) !== null)
    return {
      activityId, title: activityTitle, eventId, progress,
      ...(decision !== undefined ? {decision} : {}),
      ...(question !== undefined ? {question} : {}),
      ...(file !== undefined ? {file} : {}),
      ...(related !== undefined ? {related} : {}),
      ...(reason !== undefined ? {reason} : {}),
      ...(receipt !== undefined ? {receipt} : {}),
    }
  }

  remember(input, context) {
    try { return this._remember(input, context) } catch (error) {
      if (error instanceof MemoryError) return this._failure(error)
      throw error
    }
  }

  _failure(error) {
    const out = {ok: false, error: error.code, message: error.message}
    if (error.details && typeof error.details === 'object') for (const [key, value] of Object.entries(error.details)) if (!(key in out)) out[key] = value
    return out
  }

  _remember(input, context) {
    // Single-object call style: remember({session, message, receipts, evidence, changes, activity})
    if (context === undefined && isPlainObject(input) && input.session !== undefined && (input.message !== undefined || input.messageId !== undefined)) {
      context = input
      input = {evidence: input.evidence, changes: input.changes, activity: input.activity}
    }
    if (!isPlainObject(input)) throw invalid('invalid_request', 'explore_together_remember 参数必须是对象')
    for (const key of Object.keys(input)) if (!['evidence', 'changes', 'activity'].includes(key)) throw invalid('invalid_request', `explore_together_remember 含未知字段 ${key}`, {field: key})
    const ctx = this._normalizeContext(context)

    // 1. Authorization anchor: only the current user's literal message text.
    const analysis = analyzeUserText(ctx.messageText)
    if (analysis.decision !== ALLOWED) {
      const code = analysis.decision === 'refused' ? 'refused' : 'uncertain'
      const message = code === 'refused'
        ? '当前用户消息是拒绝、遗忘指令或包含凭证，未保存任何证据、文件或活动'
        : '当前用户消息对是否保存表示疑问或尚未决定，未保存任何证据、文件或活动；请先向用户确认'
      throw invalid(code, message, {reasons: analysis.reasons})
    }

    // 2. Evidence quotes: literal current-user substrings, no credentials.
    if (!Array.isArray(input.evidence) || input.evidence.length === 0) throw invalid('invalid_evidence', 'evidence 必须是非空数组，至少包含一条当前用户原话 {quote}')
    const evidenceRecords = []
    for (const item of input.evidence) {
      if (!isPlainObject(item)) throw invalid('invalid_evidence', 'evidence 条目必须是 {quote} 对象')
      for (const key of Object.keys(item)) if (key !== 'quote') throw invalid('invalid_evidence', `evidence 条目只接受 quote 字段（收到 ${key}）`, {field: key})
      const checked = checkEvidenceQuote(ctx.messageText, item.quote)
      if (!checked.ok) {
        const messages = {empty_quote: 'evidence.quote 不能为空', not_verbatim: 'evidence.quote 必须逐字来自当前回合真实用户消息，不能由助手、工具或推测代写', credential: 'evidence 不能包含凭证或敏感凭据'}
        throw invalid('invalid_evidence', messages[checked.reason] ?? 'evidence.quote 无效', {reason: checked.reason, ...(typeof item.quote === 'string' ? {quote: item.quote.slice(0, 80)} : {})})
      }
      evidenceRecords.push({quote: item.quote, session: ctx.session, message: ctx.messageId, start: checked.start, end: checked.end, time: ctx.time})
    }

    // 3. Changes: shape is validated in the store against the final snapshot.
    const changes = input.changes === undefined || input.changes === null ? [] : input.changes
    if (!Array.isArray(changes)) throw invalid('invalid_request', 'changes 必须是数组')

    // 4. Optional structured activity event.
    let activity = null
    if (input.activity !== undefined && input.activity !== null) {
      const checkedReceipts = ctx.receipts.map(receipt => this._checkReceipt(receipt, ctx))
      activity = this._validateActivity(input.activity, ctx, checkedReceipts)
    }

    if (!changes.length && !activity) throw invalid('no_changes', '没有可提交的文件变更或活动事件')

    // 5. Atomic commit: evidence rows + files + event + audit + generated index.
    return this.store.apply({changes, evidence: evidenceRecords, evidenceIds: [], activity, action: 'remember'})
  }
}
