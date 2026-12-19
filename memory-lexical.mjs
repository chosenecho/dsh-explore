// Local lexical search over memory files. Pure functions: no I/O, no model,
// no network, no legacy memory_terms table.
//
// Normalisation follows Unicode NFKC + lowercase. Text is split by script:
//   * Latin / digit runs become one whole word token (Python -> python).
//   * Han runs are indexed as single characters AND adjacent bigrams.
// Query tokens: Latin/digit whole words; a single Han character stays a single
// character token; a longer Han run becomes its adjacent bigrams. Every query
// token must occur in the document (no silent fallback that drops Chinese
// single/double-character terms).

const HAN_RUN = /\p{Script=Han}+/u
// The non-Han branch must exclude Han code points explicitly: \p{L} includes
// Han, so a naive [\p{L}\p{N}]+ would swallow "Python写" as one run and lose
// the whole Latin word token. Runs are therefore either pure Han or contain
// no Han at all.
const RUN_RE = /\p{Script=Han}+|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu

export function normalizeForSearch(text) {
  return String(text ?? '').normalize('NFKC').toLowerCase()
}

function isHan(run) {
  return HAN_RUN.test(run)
}

// Set of all index tokens of a piece of text.
export function indexTokens(text) {
  const normalized = normalizeForSearch(text)
  const tokens = new Set()
  for (const match of normalized.matchAll(RUN_RE)) {
    const run = match[0]
    if (isHan(run)) {
      const chars = [...run]
      for (let i = 0; i < chars.length; i++) {
        tokens.add('h:' + chars[i])
        if (i + 1 < chars.length) tokens.add('h:' + chars[i] + chars[i + 1])
      }
    } else {
      tokens.add('w:' + run)
    }
  }
  return tokens
}

// The tokens a query requires. Latin/digit runs are whole words; Han runs of
// length >= 2 are expanded into their adjacent bigrams.
export function queryTokens(query) {
  const normalized = normalizeForSearch(query)
  const tokens = []
  const seen = new Set()
  for (const match of normalized.matchAll(RUN_RE)) {
    const run = match[0]
    const parts = []
    if (isHan(run)) {
      const chars = [...run]
      if (chars.length === 1) parts.push('h:' + chars[0])
      else for (let i = 0; i + 1 < chars.length; i++) parts.push('h:' + chars[i] + chars[i + 1])
    } else {
      parts.push('w:' + run)
    }
    for (const token of parts) if (!seen.has(token)) { seen.add(token); tokens.push(token) }
  }
  return tokens
}

// Snippet around the first occurrence of the best needle in text.
export function makeSnippet(text, needles, radius = 60) {
  const source = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!source) return ''
  const normalized = normalizeForSearch(source)
  // Normalisation can change length (full-width); search on the normalised
  // string only to locate an approximate position in the original.
  let best = null
  for (const needle of needles) {
    if (!needle) continue
    const at = normalized.indexOf(needle)
    if (at < 0) continue
    if (!best || at < best.at || (at === best.at && needle.length > best.length)) best = {at, length: needle.length}
  }
  let center = 0
  if (best) {
    // Map the normalised index back roughly by proportion when lengths differ.
    center = normalized.length === source.length ? best.at : Math.min(source.length, Math.round(best.at * source.length / normalized.length))
  }
  const chars = [...source]
  const prefixChars = [...source.slice(0, center)].length
  let start = Math.max(0, prefixChars - radius)
  let end = Math.min(chars.length, prefixChars + (best?.length ?? 0) + radius)
  // Do not cut surrogate pairs (the spread above already works in code points).
  const piece = chars.slice(start, end).join('')
  return (start > 0 ? '…' : '') + piece + (end < chars.length ? '…' : '')
}

// documents: [{ path, fields: [{field, text, weight}], ...meta }]
// Returns scored hits sorted by score desc, then path.
export function searchIndex(documents, query, {limit = Infinity} = {}) {
  const tokens = queryTokens(query)
  if (!tokens.length) return {hits: [], total: 0, tokens}
  const needle = normalizeForSearch(query).trim()
  const hits = []
  for (const doc of documents) {
    let score = 0
    let matched = 0
    const fieldTokens = doc.fields.map(entry => ({...entry, tokens: entry.tokens ?? indexTokens(entry.text)}))
    for (const token of tokens) {
      let bestWeight = 0
      for (const entry of fieldTokens) if (entry.tokens.has(token)) bestWeight = Math.max(bestWeight, entry.weight)
      if (bestWeight > 0) { matched++; score += bestWeight }
    }
    if (matched < tokens.length) continue
    let phrase = false
    // Derive from fieldTokens (not doc.fields): the snippet lookup below needs
    // `tokens` for multi-token queries that match every token but contain no
    // contiguous full phrase (for example "Python脚本" or "音乐 编程").
    const fieldsByText = fieldTokens.map(entry => ({...entry, normalized: normalizeForSearch(entry.text)}))
    for (const entry of fieldsByText) if (needle && entry.normalized.includes(needle)) { phrase = true; break }
    if (phrase) score += 4
    // Full phrase bonus is higher in title/description than in body only; keep
    // deterministic and simple: phrase bonus already added once.
    const body = fieldsByText.find(entry => entry.field === 'body')?.text ?? ''
    const snippetField = fieldsByText.find(entry => needle && entry.normalized.includes(needle)) ?? fieldsByText.find(entry => tokens.some(token => entry.tokens.has(token)))
    const raw = snippetField?.text ?? doc.fields[0]?.text ?? ''
    const needles = [needle, ...tokens.map(token => token.replace(/^[hw]:/, ''))].filter(Boolean)
    const snippet = makeSnippet(raw, needles)
    hits.push({path: doc.path, score, matched, phrase, snippet, snippetField: snippetField?.field ?? 'body', meta: doc.meta ?? {}})
  }
  hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
  const total = hits.length
  return {hits: limit === Infinity ? hits : hits.slice(0, Math.max(0, limit)), total, tokens}
}
