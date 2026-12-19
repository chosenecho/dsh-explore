// Deterministic authorization and credential classification for the current
// user message. No model, no network, no state: pure text in, decision out.
//
//   refused   — explicit refusal / forget directive, or any credential material
//   uncertain — the user is asking whether to remember / has not decided yet
//   allowed   — anything else, including positive permission ("请记住",
//               "不要忘记", "别忘记", "当然可以记住")
//
// Only the current user's literal message text is ever passed here.

export const REFUSED = 'refused'
export const UNCERTAIN = 'uncertain'
export const ALLOWED = 'allowed'

const HAN = /\p{Script=Han}/u

// "不要忘记 / 别忘记 / 别忘了 / 不用忘记 / 没有忘记 / 不会忘了" are positive
// (or at least not refusal); remove these spans before testing refusal clauses.
const positiveForget = /(?:不要|别|不用|不必|勿|莫|不能|不可|不要忘了|没有|没|不会|不会忘了)\s*(?:再|把.{0,12})?\s*(?:忘记|忘了|忘掉|遗忘|忘)/gu

const refusalPatterns = [
  // 不要记住 / 别记下来 / 请勿记录 / 不必保存 / 无需记住 / 无须保存 / 没必要记住 / 用不着记下来 / 不许留存 / 不想记住 / 别再记录
  /(?:不要|不用|不必|不需要|不需|无需|无须|毋须|没必要|没有必要|用不着|用不上|犯不着|别|不许|不准|禁止|请勿|勿|莫|不能|不可以|不得|不想|不愿意?|不打算|不准备|不想让你|不希望你|不用你|别再|不要再)\s*(?:再|还|继续|帮我|给我|替我|麻烦|你|您|把这个|把这段|把这句话|把这件事|把.{0,12})?\s*(?:记住|记下来|记下|记着|记得|记录|记一下|记了|记|保存|存储|留存|存下来|存下|收录)/u,
  // 不记了 / 不再记录了 / 不想保存了 / 不记这个
  /(?:^|[，。！？!?；;,\s])(?:我)?(?:不|不再|不想|不需要|不用|不必)(?:再)?(?:记|记录|记下|保存|存储|留存)(?:了|下来|这个|这件事|这些|它)/u,
  // 算了不记 / 还是别记 / 先别记 / 决定不记了
  /(?:算了|还是别|还是不要|暂时不要|先别|先不要|先不用|暂时别)\s*(?:不|不用|别|不要)?\s*(?:再)?\s*(?:记|记录|记住|记下|保存|留存|存储)/u,
  /(?:决定|打算|选择|还是|暂时|先)\s*(?:不|不再|别|不要|不用)\s*(?:再)?\s*(?:记|记录|记住|记下|保存|存储|留存|存下来)/u,
  // 忘掉它 / 忘记这件事 / 忘了这些 / 忘了吧 —— 只认句首或标点/空白之后的祈使遗忘，
  // 避免把“我忘记带伞了”“你忘记保存了吗”等叙述/疑问误拒。
  /(?:^|[，。！？!?；;,\s])(?:忘记|忘了|忘掉|遗忘)(?:这件事|这个|它|这些|那些|刚才|之前|我说|我提|关于|所有|一切|掉|吧)/u,
  // 单独成句的“忘记 / 忘掉 / 忘了 / 请忘记”
  /^(?:请|你|帮我|给我|麻烦|快|赶紧|拜托)?\s*(?:忘记|忘掉|遗忘|忘了)(?:吧|了|掉)?[。.!！\s]*$/u,
  // 请忘记我喜欢音乐 / 帮我忘掉这件事 / 你快忘掉吧（带祈使前缀的遗忘指令）
  /(?:请|帮我|给我|麻烦|快|赶紧|拜托|求你)\s*(?:把.{0,20})?(?:忘记|忘掉|遗忘|忘了)/u,
  // 把刚才的话忘掉 / 把这条记录删除
  /把.{0,24}(?:忘掉|忘记|遗忘|删掉|删除|抹掉|抹去|清空)/u,
  // 删除这条记忆 / 删掉记录 / 清除原话 / 移除活动
  /(?:删除|删掉|删了|清除|清空|抹掉|抹去|移除|取消)\s*(?:掉)?\s*(?:关于.{0,12})?(?:这条|那条|这些|那些|我的|所有|全部)?\s*(?:记忆|记录|原话|证据|活动)/u,
  // 不要再提起 / 别提到
  /(?:不要|别|不用|请勿|禁止|不许)\s*(?:再)?\s*(?:提起|提到|提这件事|提它)/u,
  // English directives
  /\b(?:do\s+not|don't|dont|never|stop|no\s+need\s+to|please\s+don't)\s+(?:ever\s+|please\s+)?(?:remember|memorize|save|store|record|keep|log)\b/iu,
  /\b(?:do\s+not|don't|dont|does\s+not|doesn't|doesnt)\s+need\s+to\s+(?:remember|memorize|save|store|record|keep|log)\b/iu,
  /\b(?:do\s+not|don't|dont|does\s+not|doesn't|doesnt)\s+have\s+to\s+(?:remember|memorize|save|store|record|keep|log)\b/iu,
  /\b(?:should\s+not|shouldn't|shouldnt|must\s+not|mustn't|mustnt|may\s+not|can\s+not|cannot|can't|cant|need\s+not|needn't|neednt)\s+(?:ever\s+)?(?:remember|memorize|save|store|record|keep|log)\b/iu,
  /\b(?:no\s+need|not\s+necessary|unnecessary)\s+(?:for\s+you\s+)?(?:to\s+)?(?:remember|memorize|save|store|record|keep|log)\b/iu,
  /\b(?:stop|quit|avoid)\s+(?:remembering|memorizing|saving|storing|recording|keeping|logging)\b/iu,
  // English forget directives: sentence-initial / imperative only. "Did you forget my birthday?"
  // and "I forgot to save" are narrative or questions, not forget orders.
  /(?:^|[.!?;]\s+|,\s+|\b(?:please|just|now|you\s+should|you\s+must|you\s+need\s+to|you\s+have\s+to|can\s+you|could\s+you|will\s+you)\s+)forget\s+(?:this|that|it|these|those|what\s+i|my|about|everything)\b/iu,
  /\b(?:delete|remove|erase|wipe|clear)\s+(?:this|that|it|these|those|all|my)?\s*(?:memory|memories|record|records|evidence|activity|activities)\b/iu,
  /\b(?:don't|do\s+not|never)\s+(?:mention|bring\s+up)\b/iu,
]

const uncertainPatterns = [
  // 没想好要不要记住 / 不确定是否保存 / 还没决定要不要记下来
  /(?:不确定|拿不准|没想好|还没想好|没决定|还没决定|尚未决定|没考虑好|犹豫|纠结|不知道).{0,24}(?:要不要|是否|该不该|用不用|需不需要|能不能|可不可以|应不应该|值得)?\s*(?:帮我|给我|替我|把.{0,12})?\s*(?:记住|记下来|记下|记录|记忆|保存|存储|留存|存下来|收录)/u,
  // 记住这件事还没想好 / 保存不太确定
  /(?:记住|记下|记录|保存|存储|留存|收录).{0,16}(?:没想好|不确定|拿不准|还没决定|尚未决定|没决定|犹豫|纠结)/u,
  // 这件事我还没想好 / 关于这个没决定
  /(?:这件事|这个|关于这个|关于这件事|要不要|是否).{0,10}(?:我)?(?:还)?(?:没想好|没决定|还没决定|尚未决定|不确定|拿不准)/u,
  // 是否要保存 / 是否应记录 / 是否值得保存 / 是不是应该保存 / 要不要记住 / 该不该记录 / 能不能记住 / 应不应该留存
  /(?:是否|是不是|能否|可否|要不要|该不该|用不用|需不需要|可不可以|能不能|应不应该|值不值得|值得不值得)(?:要|需要|应该|应当|应|该|能|可以|值得|再|先|帮我|给我|替我)?\s*(?:帮我|给我|替我|把.{0,12})?\s*(?:记住|记下来|记下|记录|记忆|保存|存储|留存|存下来|收录)/u,
  // 记住……吗 / 保存合适吗 / 记录下来好吗
  /(?:记住|记下|记录|保存|存储|留存|收录)(?:这件事|这个|一下|下来|这些|它|我)?(?:.{0,10})?(?:合适吗|可以吗|好吗|行吗|对不对|是不是|吗|么|嘛)(?:[？?。！!]|$)/u,
  // 你能记住……吗 / 可以帮我记一下吗
  /(?:你|你们|AI|助手)?\s*(?:能|可以|能不能|可不可以|可否|会)(?:帮我|给我|替我)?\s*(?:记住|记下来|记下|记录|保存|存储|留存|收录)(?:.{0,16})?(?:[？?]|吗|么)/u,
  // bare "没想好" / "还没决定"
  /^(?:我)?(?:还)?(?:没想好|没决定|还没决定|尚未决定|不确定|拿不准)[。.!！…\s]*$/u,
  // English
  /\b(?:not\s+sure|unsure|undecided|haven'?t\s+decided|have\s+not\s+decided|can'?t\s+decide|dunno|don'?t\s+know)\b.{0,40}\b(?:remember|save|store|record|keep|memorize)\b/iu,
  /\b(?:should|shall|do|would|could|can)\s+(?:i|we|you|it|this|that|these|those|someone)\s+(?:please\s+)?(?:be\s+)?(?:remember|save|store|record|keep|memorize)(?:ed)?\b/iu,
  /\b(?:can|could|would|will)\s+you\s+(?:please\s+)?(?:remember|memorize|keep\s+in\s+mind)\b/iu,
  /\b(?:whether|if)\s+(?:i|we|you|to|it|this|that)\b.{0,30}\b(?:remember|save|store|record|keep)\b/iu,
]

// Credential material never enters files or the evidence ledger. Any message
// carrying a credential is refused as a whole (conservative and leak-proof).
const CREDENTIAL_NOUN = '(?:passwords?|passwd|pwd|passcodes?|passphrases?|api[_ -]?keys?|access[_ -]?tokens?|auth[_ -]?tokens?|refresh[_ -]?tokens?|secrets?|tokens?|credentials?|密码|口令|令牌|密钥|验证码|私钥)'
const credentialPatterns = [
  // Chinese copula / colon / equals, or English "is / are / equals / should be": "My password is hunter2", "API key is ...".
  new RegExp(`${CREDENTIAL_NOUN}\\s*(?:(?:是|为|叫)|[:=：]|\\b(?:is|are|was|were|equals?|should\\s+be|is\\s+set\\s+to)\\b)\\s*[^\\s，,。；;]{2,}`, 'giu'),
  // "password hunter2: without a copula
  new RegExp(`${CREDENTIAL_NOUN}\\s+[A-Za-z0-9][A-Za-z0-9!@#$%^&*_.\\-]{3,}`, 'giu'),
  /\bsk-[\w-]{12,}\b/gu,
  /\bgh[pousr]_[A-Za-z0-9]{16,}\b/gu,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/gu,
  /\bAKIA[A-Z0-9]{16}\b/gu,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/gu,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gu,
  /\bBearer\s+[A-Za-z0-9._\-]{16,}\b/gu,
]

export function credentialRanges(text) {
  const source = typeof text === 'string' ? text : ''
  const ranges = []
  for (const pattern of credentialPatterns) {
    pattern.lastIndex = 0
    for (const match of source.matchAll(pattern)) {
      if (!match[0]) continue
      ranges.push([match.index, match.index + match[0].length])
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const merged = []
  for (const range of ranges) {
    const last = merged.at(-1)
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1])
    else merged.push([...range])
  }
  return merged
}

export function containsCredential(text) {
  return credentialRanges(text).length > 0
}

// True when the range [start,end) of the original text overlaps credential
// material. Used to double-check evidence quotes before they reach the ledger.
export function rangeHasCredential(text, start, end) {
  return credentialRanges(text).some(([from, to]) => start < to && end > from)
}

// Neutralise positive double-negatives ("不要忘记", "Don't forget") and
// interrogative forms that merely *contain* a refusal-looking substring
// ("要不要记住" contains "不要"; "能不能记住" contains "不能"; "需不需要" /
// "可不可以" likewise). The interrogatives are then handled as uncertain.
function neutralizeForRefusal(text) {
  return text
    .replace(positiveForget, match => '，')
    .replace(/\b(?:do\s+not|don['’]?t|never|please\s+don['’]?t)\s+(?:ever\s+)?forget\b/giu, '，')
    .replace(/要不要|能不能|可不可以|需不需要/gu, '，')
}

// "你忘记保存了吗" / "我忘记保存了" talk about having forgotten to save, not
// about whether something should be saved. Mask those verb pairs before the
// uncertainty patterns look for memory verbs.
function neutralizeForUncertainty(text) {
  return text.replace(/(?:忘记|忘了|忘掉|遗忘)\s*(?:把)?\s*(?:保存|记录|记住|记下|存储|留存|收录)/gu, '，')
}

export function analyzeUserText(text) {
  const source = typeof text === 'string' ? text : ''
  if (!source.trim()) return {decision: ALLOWED, reasons: [], credentials: []}
  const credentials = credentialRanges(source)
  if (credentials.length) return {decision: REFUSED, reasons: ['credential'], credentials}
  const forRefusal = neutralizeForRefusal(source)
  if (refusalPatterns.some(pattern => pattern.test(forRefusal))) return {decision: REFUSED, reasons: ['refusal'], credentials: []}
  const forUncertainty = neutralizeForUncertainty(source)
  const uncertain = uncertainPatterns.some(pattern => pattern.test(forUncertainty))
  if (uncertain) return {decision: UNCERTAIN, reasons: ['uncertain'], credentials: []}
  return {decision: ALLOWED, reasons: [], credentials: []}
}

export function classifyUserText(text) {
  return analyzeUserText(text).decision
}

// Evidence quotes must be non-empty literal slices of the current user
// message and must not contain credential material.
export function checkEvidenceQuote(messageText, quote) {
  if (typeof messageText !== 'string' || typeof quote !== 'string' || !quote.trim()) return {ok: false, reason: 'empty_quote'}
  if (containsCredential(quote)) return {ok: false, reason: 'credential'}
  const start = messageText.indexOf(quote)
  if (start < 0) return {ok: false, reason: 'not_verbatim'}
  if (rangeHasCredential(messageText, start, start + quote.length)) return {ok: false, reason: 'credential'}
  return {ok: true, start, end: start + quote.length}
}
