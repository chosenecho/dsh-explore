// Pure Markdown helpers shared by the file store (write validation) and the
// read context (recall/search). No I/O, no database access.
//
// Supported inline link form: [label](target) and ![alt](target), with an
// optional "title" after the target. Labels may contain nested or escaped
// square brackets. Reference-style links are not part of the memory format.
//
// Evidence references are validated conservatively: EVERY literal
// `explore-together-evidence:` occurrence in the text is parsed, not only the ones a
// strict inline-link parser happens to recognise. A reference is valid only
// when it is the destination of an inline link whose label matches the
// canonical form (numeric: `原话 #<id>`; placeholder: `原话 #新<N>`), the
// reference token is canonical (no leading zeros), and (at write time) the ID
// exists in this profile's ledger.

import { posix } from 'node:path'

export const EVIDENCE_SCHEME = 'explore-together-evidence:'
export const EXTERNAL_SCHEMES = new Set(['http', 'https', 'mailto'])

const LIST_ITEM_RE = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(.*)$/
const THEMATIC_RE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/
const ATX_RE = /^ {0,3}(#{1,6})[ \t]*(.*?)[ \t]*#*[ \t]*$/
const BOLD_HEADING_RE = /^ {0,3}(?:\*\*|__)(.+?)(?:\*\*|__)[ \t]*[:：]?[ \t]*$/
const SETEXT_UNDERLINE_RE = /^ {0,3}(=+|-+)[ \t]*$/

function splitTarget(raw) {
  let target = String(raw ?? '').trim()
  if (!target) return {target: '', title: null}
  if (target.startsWith('<')) {
    const close = target.indexOf('>')
    if (close > 0) return {target: target.slice(1, close), title: target.slice(close + 1).trim() || null}
  }
  // A target with no spaces is taken verbatim; otherwise drop a trailing
  // "title" / 'title' / (title) after the first whitespace run.
  const space = target.search(/\s/)
  if (space > 0) {
    const rest = target.slice(space).trim()
    if (!rest || /^["'(]/.test(rest)) target = target.slice(0, space)
  }
  return {target, title: null}
}

function isEscaped(text, index) {
  let count = 0
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) count++
  return count % 2 === 1
}

// Remove any leading blockquote markers (`> `, `> > ` ...) so that lists,
// headings and fences inside blockquotes are classified like normal lines.
export function stripBlockquote(line) {
  let text = String(line ?? '')
  for (;;) {
    const match = /^ {0,3}> ?/.exec(text)
    if (!match) return text
    text = text.slice(match[0].length)
  }
}

// Line model with fenced-code tracking and blockquote markers stripped.
// Each entry: {raw, text, offset, inFence, isFence}. Content lines inside a
// fence (and the delimiter lines) have inFence/isFence true and are ignored
// by heading/list/item parsers.
export function analyzeLines(source) {
  const text = String(source ?? '')
  const rawLines = text.split('\n')
  const lines = []
  let offset = 0
  let fence = null
  for (const rawLine of rawLines) {
    const raw = rawLine.replace(/\r$/, '')
    const stripped = stripBlockquote(raw)
    let inFence = false
    let isFence = false
    if (fence) {
      inFence = true
      const close = FENCE_CLOSE_RE.exec(stripped)
      if (close && close[1][0] === fence.char && close[1].length >= fence.len) {
        isFence = true
        fence = null
      }
    } else {
      const open = FENCE_OPEN_RE.exec(stripped)
      if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
        fence = {char: open[1][0], len: open[1].length}
        isFence = true
      }
    }
    lines.push({raw, text: stripped, offset, inFence, isFence})
    offset += rawLine.length + 1
  }
  return lines
}

function codeRanges(source, lines) {
  const ranges = []
  for (const line of lines) if (line.inFence || line.isFence) ranges.push([line.offset, line.offset + line.raw.length])
  const inFence = index => ranges.some(([from, to]) => index >= from && index < to)
  let i = 0
  while (i < source.length) {
    if (inFence(i)) { i++; continue }
    if (source[i] === '`') {
      let n = 0
      while (source[i + n] === '`') n++
      let j = i + n
      let found = -1
      while (j < source.length) {
        if (inFence(j)) { j++; continue }
        if (source[j] === '`') {
          let m = 0
          while (source[j + m] === '`') m++
          if (m === n) { found = j; break }
          j += m
          continue
        }
        j++
      }
      if (found >= 0) { ranges.push([i, found + n]); i = found + n; continue }
      i += n
      continue
    }
    i++
  }
  return ranges
}

function findOpenBracket(source, closeIndex) {
  let depth = 0
  for (let i = closeIndex; i >= 0; i--) {
    if (isEscaped(source, i)) continue
    const ch = source[i]
    if (ch === ']') depth++
    else if (ch === '[') {
      depth--
      if (depth === 0) return i
      if (depth < 0) return -1
    }
  }
  return -1
}

// All inline links in document order. Links inside fenced code blocks or
// inline code spans are not links. Labels can contain nested/escaped brackets.
// Each entry: {label, target, image, raw, index, destIndex, scheme}.
export function extractLinks(markdown) {
  const source = typeof markdown === 'string' ? markdown : ''
  const lines = analyzeLines(source)
  const ranges = codeRanges(source, lines)
  const inCode = index => ranges.some(([from, to]) => index >= from && index < to)
  const links = []
  for (let i = 0; i + 1 < source.length; i++) {
    if (source[i] !== ']' || source[i + 1] !== '(') continue
    if (isEscaped(source, i) || inCode(i)) continue
    let j = i + 2
    while (j < source.length && (source[j] === ' ' || source[j] === '\t')) j++
    let close = -1
    if (source[j] === '<') {
      const gt = source.indexOf('>', j + 1)
      if (gt < 0) continue
      let k = gt + 1
      while (k < source.length && source[k] !== ')' && source[k] !== '\n' && source[k] !== '\r') k++
      if (source[k] !== ')') continue
      close = k
    } else {
      let depth = 1
      let k = j
      while (k < source.length) {
        const ch = source[k]
        if (ch === '\n' || ch === '\r') break
        if (ch === '\\' && k + 1 < source.length) { k += 2; continue }
        if (ch === '(') depth++
        else if (ch === ')') { depth--; if (depth === 0) break }
        k++
      }
      if (depth !== 0 || k >= source.length) continue
      close = k
    }
    const open = findOpenBracket(source, i)
    if (open < 0 || inCode(open)) continue
    const inner = source.slice(i + 2, close)
    const {target} = splitTarget(inner)
    if (!target) continue
    const lead = inner.length - inner.trimStart().length
    let destIndex = i + 2 + lead
    if (inner.trimStart().startsWith('<')) destIndex += 1
    const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(target)
    links.push({
      label: source.slice(open + 1, i),
      target,
      image: open > 0 && source[open - 1] === '!',
      raw: source.slice(open, close + 1),
      index: open,
      destIndex,
      scheme: schemeMatch ? schemeMatch[1].toLowerCase() : null,
    })
  }
  return links
}

export function isExternalUrl(target) {
  const match = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(target)
  if (!match) return false
  return EXTERNAL_SCHEMES.has(match[1].toLowerCase())
}

// ---------------------------------------------------------------------------
// Evidence references: canonical parsing, label normalisation, conservative scan

// Canonical decimal positive integer without leading zeros (or placeholder
// `new:<n>` with the same rule). Anything else is invalid.
function parseEvidenceRefToken(rawRef) {
  if (typeof rawRef !== 'string' || rawRef === '') return {kind: 'invalid', rawRef: String(rawRef ?? ''), reason: 'invalid_evidence_ref'}
  if (/^[1-9]\d*$/.test(rawRef)) {
    const id = Number(rawRef)
    if (Number.isSafeInteger(id) && id >= 1) return {kind: 'evidence', id, rawRef, canonical: true}
    return {kind: 'invalid', rawRef, reason: 'invalid_evidence_ref'}
  }
  if (/^0\d*$/.test(rawRef)) return {kind: 'invalid', rawRef, reason: 'non_canonical_evidence_ref'}
  const placeholder = /^new:([1-9]\d*)$/.exec(rawRef)
  if (placeholder) {
    const index = Number(placeholder[1])
    if (Number.isSafeInteger(index) && index >= 1) return {kind: 'evidence', placeholder: index, rawRef, canonical: true}
    return {kind: 'invalid', rawRef, reason: 'invalid_evidence_ref'}
  }
  if (/^new:/i.test(rawRef)) return {kind: 'invalid', rawRef, reason: 'non_canonical_evidence_ref'}
  return {kind: 'invalid', rawRef, reason: 'invalid_evidence_ref'}
}

// Canonical label text: NFKC, single spaces, optional surrounding emphasis
// marks removed, `原话 # X` → `原话 #X`. No other decoration is accepted.
export function normalizeEvidenceLabel(label) {
  let text = String(label ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()
  for (let i = 0; i < 4; i++) {
    const next = text.replace(/^(\*\*|\*|__|_|~~|`)([\s\S]*?)\1$/, '$2').trim()
    if (next === text) break
    text = next
  }
  text = text.replace(/^原话\s*#\s*(\S+)$/u, '原话 #$1')
  return text
}

export function expectedEvidenceLabel(ref) {
  if (ref && ref.id !== undefined && ref.id !== null) return `原话 #${ref.id}`
  if (ref && ref.placeholder !== undefined && ref.placeholder !== null) return `原话 #新${ref.placeholder}`
  return null
}

export function evidenceLabelMatches(label, ref) {
  const expected = expectedEvidenceLabel(ref)
  return expected !== null && normalizeEvidenceLabel(label) === expected
}

// Conservative scan: every literal `explore-together-evidence:<token>` occurrence in the
// raw text is returned, in document order, whether or not a Markdown parser
// would treat it as a link. Entries with kind:'evidence' are canonical,
// live-link-shaped references (label matches); everything else is
// kind:'invalid' with a reason. Callers must validate referenced IDs against
// the ledger; placeholders carry `unresolved: true`.
export function extractEvidenceRefs(markdown) {
  const source = typeof markdown === 'string' ? markdown : ''
  const links = extractLinks(source)
  const byDestination = new Map()
  for (const link of links) if (typeof link.destIndex === 'number') byDestination.set(link.destIndex, link)
  const refs = []
  for (const match of source.matchAll(/explore-together-evidence:([A-Za-z0-9:_-]*)/g)) {
    const rawRef = match[1]
    const parsed = parseEvidenceRefToken(rawRef)
    const link = byDestination.get(match.index)
    const linked = !!link && link.target === EVIDENCE_SCHEME + rawRef
    const label = linked ? link.label : null
    const labelOk = linked && parsed.kind === 'evidence' && evidenceLabelMatches(label, parsed)
    const ref = {
      rawRef, target: EVIDENCE_SCHEME + rawRef, index: match.index, label, linked, labelOk,
      canonical: parsed.canonical === true,
    }
    if (parsed.kind === 'evidence') {
      if (parsed.id !== undefined) ref.id = parsed.id
      if (parsed.placeholder !== undefined) { ref.placeholder = parsed.placeholder; ref.unresolved = true }
    }
    if (parsed.kind === 'evidence' && linked && labelOk) ref.kind = 'evidence'
    else {
      ref.kind = 'invalid'
      ref.reason = parsed.reason ?? (!linked ? 'evidence_ref_not_in_link' : (!labelOk ? 'evidence_label_mismatch' : 'invalid_evidence_ref'))
    }
    refs.push(ref)
  }
  return refs
}

// Classify one link target relative to the memory-relative source file path.
//   {kind:'evidence', id?, placeholder?, unresolved?, rawRef, label, labelOk}
//   {kind:'external', target, scheme}
//   {kind:'anchor', fragment}
//   {kind:'relative', path, directory:boolean, fragment?}
//   {kind:'invalid', reason, rawRef?}
export function classifyLink(fromPath, rawTarget, label = '') {
  const target = String(rawTarget ?? '').trim()
  if (!target) return {kind: 'invalid', reason: 'empty_target'}
  if (target.startsWith(EVIDENCE_SCHEME)) {
    const rawRef = target.slice(EVIDENCE_SCHEME.length)
    const parsed = parseEvidenceRefToken(rawRef)
    if (parsed.kind !== 'evidence') return {kind: 'invalid', reason: parsed.reason ?? 'invalid_evidence_ref', rawRef, label}
    return {
      kind: 'evidence', rawRef, label, labelOk: evidenceLabelMatches(label, parsed),
      ...(parsed.id !== undefined ? {id: parsed.id} : {}),
      ...(parsed.placeholder !== undefined ? {placeholder: parsed.placeholder, unresolved: true} : {}),
    }
  }
  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(target)
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase()
    if (EXTERNAL_SCHEMES.has(scheme)) return {kind: 'external', target, scheme}
    return {kind: 'invalid', reason: 'unsupported_scheme'}
  }
  if (target.startsWith('#')) return {kind: 'anchor', fragment: target.slice(1)}
  if (target.startsWith('//')) return {kind: 'invalid', reason: 'protocol_relative'}
  if (target.includes('\\') || /[\x00-\x1f]/.test(target)) return {kind: 'invalid', reason: 'bad_characters'}
  const hash = target.indexOf('#')
  const fragment = hash >= 0 ? target.slice(hash + 1) : null
  let rawPath = hash >= 0 ? target.slice(0, hash) : target
  if (!rawPath || rawPath.startsWith('/')) return {kind: 'invalid', reason: 'absolute_path'}
  const directory = rawPath.endsWith('/')
  if (directory) rawPath = rawPath.replace(/\/+$/, '')
  if (!rawPath) return {kind: 'invalid', reason: 'empty_target'}
  if (/[?#]/.test(rawPath) || rawPath.includes(':') || /\s/.test(rawPath)) return {kind: 'invalid', reason: 'bad_characters'}
  const base = posix.dirname(fromPath)
  const joined = base === '.' ? rawPath : posix.join(base, rawPath)
  const normalized = posix.normalize(joined)
  if (normalized === '..' || normalized.startsWith('../') || normalized.startsWith('/')) return {kind: 'invalid', reason: 'escapes_memory'}
  const segments = normalized.split('/')
  if (segments.some(segment => !segment || segment === '.' || segment === '..' || segment.startsWith('.'))) return {kind: 'invalid', reason: 'hidden_or_invalid_segment'}
  if (!directory && !normalized.endsWith('.md')) return {kind: 'invalid', reason: 'not_markdown'}
  return {kind: 'relative', path: normalized, directory, ...(fragment !== null ? {fragment} : {})}
}

// ---------------------------------------------------------------------------
// Headings and the “依据” section

function isEvidenceTitle(title) {
  const text = String(title ?? '').normalize('NFKC').replace(/[*_`~]/g, '').trim()
  if (!text) return false
  if (text.startsWith('依据') || text.startsWith('证据')) return true
  return /^(?:evidence|sources?|references?)(?:\b|$)/i.test(text)
}

function classifyHeading(text) {
  const atx = ATX_RE.exec(text)
  if (atx) {
    const title = (atx[2] ?? '').replace(/[ \t]+#+[ \t]*$/, '').trim()
    if (title) return {level: atx[1].length, title, kind: 'atx'}
  }
  const bold = BOLD_HEADING_RE.exec(text)
  if (bold) {
    const title = bold[1].trim()
    if (title) return {level: 2, title, kind: 'bold'}
  }
  return null
}

// Detect ATX, Setext and bold-only pseudo headings outside fenced code.
// Returns Map<lineIndex, {level, title, kind, span}>; `span` lines (Setext
// underline) are consumed and never treated as list/paragraph content.
function detectHeadings(lines) {
  const headings = new Map()
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.inFence || line.isFence) continue
    const text = line.text
    if (!text.trim()) continue
    const heading = classifyHeading(text)
    if (heading) { headings.set(i, {...heading, span: 1}); continue }
    const next = lines[i + 1]
    if (!next || next.inFence || next.isFence) continue
    const underline = SETEXT_UNDERLINE_RE.exec(next.text)
    if (!underline) continue
    if (LIST_ITEM_RE.test(text) || THEMATIC_RE.test(text) || /^ {0,3}(?:=+|-+)$/.test(text)) continue
    headings.set(i, {level: underline[1][0] === '=' ? 1 : 2, title: text.trim(), kind: 'setext', span: 2})
    i++
  }
  return headings
}

export function headings(markdown) {
  const lines = analyzeLines(String(markdown ?? ''))
  const headingsMap = detectHeadings(lines)
  const result = []
  for (const [, heading] of [...headingsMap.entries()].sort((a, b) => a[0] - b[0])) {
    if (heading.kind !== 'bold' && heading.title) result.push(heading.title)
  }
  return result
}

// Findings of the “依据” section. Each returned item is one list entry
// (including nested lists, blockquote lists and task lists) or, when the
// section has no list entries, one non-empty paragraph/blockquote paragraph.
// Every item must carry at least one valid evidence reference when written
// through the tool. Fenced code blocks are ignored; headings written with
// indentation, Setext underlines, bold markers or suffixes are all recognised.
export function evidenceSectionItems(markdown) {
  const lines = analyzeLines(String(markdown ?? ''))
  const headingMap = detectHeadings(lines)
  const consumed = new Set()
  for (const [lineIndex, heading] of headingMap) if (heading.span > 1) consumed.add(lineIndex + 1)
  const all = []
  for (let i = 0; i < lines.length; i++) {
    const heading = headingMap.get(i)
    if (!heading || !isEvidenceTitle(heading.title)) continue
    const level = heading.level
    let end = i + 1
    while (end < lines.length) {
      const next = headingMap.get(end)
      if (next && next.kind !== 'bold' && next.level <= level) break
      end++
    }
    let current = null
    const flush = () => {
      if (!current) return
      const text = current.text.trim()
      if (text) {
        const item = {text, lines: current.lines}
        item.refs = extractEvidenceRefs(text)
        all.push(item)
      }
      current = null
    }
    for (let k = i + 1; k < end; k++) {
      const line = lines[k]
      if (line.inFence || line.isFence) { flush(); continue }
      if (consumed.has(k)) { flush(); continue }
      // Sub-headings inside the section break the current item but are not items themselves.
      if (headingMap.has(k)) { flush(); continue }
      const text = line.text
      if (!text.trim()) { flush(); continue }
      if (THEMATIC_RE.test(text)) { flush(); continue }
      const list = LIST_ITEM_RE.exec(text)
      if (list) {
        flush()
        current = {text: list[1], lines: [line.raw]}
        continue
      }
      if (current) { current.text += '\n' + text; current.lines.push(line.raw); continue }
      current = {text, lines: [line.raw], paragraph: true}
    }
    flush()
    // Continue after this section so every 依据 section in the file is covered
    // (a second bold or ATX 依据 heading must not hide further items).
    i = end - 1
  }
  return all
}
