import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from './store.mjs'
import { createProfile } from './profiles.mjs'
import { MemoryStore, formatMemoryFile, parseActivityEvent, parseFrontMatter } from './memory-files.mjs'
import { MemoryContext } from './memory-context.mjs'
import { MemoryRemember } from './memory-remember.mjs'
import { analyzeUserText, classifyUserText } from './memory-safety.mjs'

const memoryFile = (name, description, body) => [
  '---', `name: ${JSON.stringify(name)}`, `description: ${JSON.stringify(description)}`,
  'updated: 1999-01-01T00:00:00.000Z', '---', '', body, '',
].join('\n')

function snapshotTree(root) {
  const out = {}
  const walk = (dir, rel) => {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
      const path = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(join(dir, entry.name), path)
      else out[path] = readFileSync(join(dir, entry.name), 'utf8')
    }
  }
  if (existsSync(root)) walk(root, '')
  return out
}

function setup(t, {now = () => new Date('2026-12-20T00:00:00.000Z')} = {}) {
  const home = mkdtempSync(join(tmpdir(), 'explore-together-fm-remember-'))
  const workspace = mkdtempSync(join(tmpdir(), 'explore-together-fm-workspace-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const disposers = []
  const db = connect({on(event, handler) { if (event === 'dispose') disposers.push(handler) }})
  const profile = createProfile(db, '写入测试')
  const uuid = db.prepare('SELECT uuid FROM profiles WHERE id=?').get(profile.id).uuid
  const store = new MemoryStore(db, profile, {now})
  const context = new MemoryContext(store)
  const remember = new MemoryRemember(store)
  t.after(() => {
    for (const dispose of disposers.reverse()) { try { dispose() } catch {} }
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(home, {recursive: true, force: true})
    rmSync(workspace, {recursive: true, force: true})
  })
  return {home, workspace, db, profile, uuid, store, context, remember}
}

test('deterministic authorization and credential classification', () => {
  const cases = [
    // positive permission and double-negative "do not forget"
    ['请记住我喜欢音乐', 'allowed'],
    ['不要忘记我喜欢音乐', 'allowed'],
    ['别忘记周五要交稿', 'allowed'],
    ['别忘了带伞', 'allowed'],
    ['当然可以记住', 'allowed'],
    ['可以记住这件事', 'allowed'],
    ['记住吧', 'allowed'],
    ['帮我记一下：我喜欢摄影', 'allowed'],
    ['I like music, please remember that', 'allowed'],
    ["Don't forget my birthday", 'allowed'],
    ['我不确定自己是否喜欢音乐', 'allowed'],
    ['我记得你说过不要忘记带伞', 'allowed'],
    // real refusal / forget directives / mixed refusal / credentials
    ['不要记住这件事', 'refused'],
    ['别记下来', 'refused'],
    ['不用保存', 'refused'],
    ['请勿记录', 'refused'],
    ['禁止留存', 'refused'],
    ['不要帮我记', 'refused'],
    ['忘掉它', 'refused'],
    ['忘记这件事', 'refused'],
    ['请忘记我喜欢音乐', 'refused'],
    ['把刚才的话忘掉', 'refused'],
    ['删除这条记忆', 'refused'],
    ['我不记了', 'refused'],
    ['算了不记了', 'refused'],
    ['我决定不记了', 'refused'],
    ['记住我喜欢音乐，但不要记住我的住址', 'refused'],
    ['能不能别记住这件事', 'refused'],
    ['我的密码是 hunter2', 'refused'],
    ['api_key=sk-abcdefghijklmnop', 'refused'],
    ["don't remember this", 'refused'],
    ['forget this', 'refused'],
    ['never save my data', 'refused'],
    // real questions / undecided
    ['你能记住我喜欢音乐吗', 'uncertain'],
    ['可以记住吗？', 'uncertain'],
    ['是否要保存', 'uncertain'],
    ['要不要记住这件事', 'uncertain'],
    ['该不该记录下来', 'uncertain'],
    ['没想好', 'uncertain'],
    ['我没想好要不要记住', 'uncertain'],
    ['这件事我还没想好', 'uncertain'],
    ['不确定是否要保存', 'uncertain'],
    ['能不能记住我的生日', 'uncertain'],
    ['需不需要保存', 'uncertain'],
    ['可不可以记住', 'uncertain'],
    ['Can you remember my birthday?', 'uncertain'],
    ['should I save this?', 'uncertain'],
    // English credentials with copulas / labels
    ['My password is hunter2', 'refused'],
    ['the API key is sk-abcdefghijklmnop', 'refused'],
    ['My password is hunter2 and I like music', 'refused'],
    ['Password: hunter2', 'refused'],
    ['my password equals hunter2', 'refused'],
    ['API key = abc12345', 'refused'],
    ['My passwords are hunter2', 'refused'],
    // more refusal phrasings (Chinese and English)
    ['无需记住', 'refused'],
    ['无须保存', 'refused'],
    ['没必要记住', 'refused'],
    ['用不着记下来', 'refused'],
    ['不需要你记住', 'refused'],
    ["You don't need to remember this", 'refused'],
    ["You shouldn't remember this", 'refused'],
    ['You must not remember this', 'refused'],
    ['No need to remember this', 'refused'],
    ["don't have to save this", 'refused'],
    ['You need not save this', 'refused'],
    ['stop remembering this', 'refused'],
    ['It is unnecessary to remember this', 'refused'],
    // more undecided phrasings
    ['是否应记录', 'uncertain'],
    ['是否值得保存？', 'uncertain'],
    ['是不是应该保存？', 'uncertain'],
    ['是否应该记住', 'uncertain'],
    // narrative / questions about forgetting are NOT refusal or uncertainty
    ['你忘记带伞了吗？', 'allowed'],
    ['你忘记保存了吗', 'allowed'],
    ['我忘记 带伞了', 'allowed'],
    ['我忘记带伞了', 'allowed'],
    ['我忘记保存了', 'allowed'],
    ['我忘了带钥匙', 'allowed'],
    ['我忘记你叫什么名字了', 'allowed'],
    ['我记得你忘记带伞了', 'allowed'],
    ['Did you forget my birthday?', 'allowed'],
    ['I forgot to save the file', 'allowed'],
  ]
  for (const [text, expected] of cases) assert.equal(classifyUserText(text), expected, text)
  assert.equal(analyzeUserText('我的密码是 hunter2').decision, 'refused')
  assert.deepEqual(analyzeUserText('我的密码是 hunter2').reasons, ['credential'])
  assert.equal(classifyUserText(''), 'allowed')
  assert.equal(classifyUserText(null), 'allowed')
})

test('refused / uncertain / credential messages cause zero writes', t => {
  const {store, remember, db, workspace} = setup(t)
  const count = table => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n
  const rejected = [
    ['不要记住这件事', 'refused'],
    ['请忘记我喜欢音乐', 'refused'],
    ['请记住我的密码是 hunter2', 'refused'],
    ['你能记住我喜欢音乐吗', 'uncertain'],
    ['没想好', 'uncertain'],
    ['是否要保存', 'uncertain'],
    ['当然可以记住吗？', 'uncertain'],
  ]
  // Fresh profile: authorization is checked before ANY initialization write.
  for (const [text, expected] of rejected) {
    const result = remember.remember({evidence: [{quote: '我喜欢音乐'}], changes: [{mode: 'create', path: 'probe/note.md', content: memoryFile('探针', '探针', '## 内容\n\n探针。\n')}]}, {session: 's-zero', workspace, message: {id: 'm-zero', text, time: '2026-12-19T08:00:00.000Z'}})
    assert.equal(result.ok, false, text)
    assert.equal(result.error, expected, text)
    assert.equal(existsSync(store.root), false, 'no memory directory/file/template was created')
    assert.equal(count('fm_evidence'), 0)
    assert.equal(count('fm_ops'), 0)
  }
  // Initialized profile: files, evidence and audit are completely untouched.
  store.ensure()
  const before = snapshotTree(store.root)
  const auditBefore = store.audit().length
  for (const text of ['不要记住这件事', '你能记住我喜欢音乐吗', '请记住我的密码是 hunter2', '请记住我喜欢音乐，但不要记住我的住址']) {
    const result = remember.remember({evidence: [{quote: '我喜欢音乐'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion: store.read('interests.md').version, content: memoryFile('兴趣与欲望', '想写入', '## 当前认识\n\n想写入。\n')}], activity: {title: '不该出现', progress: '不该写入'}}, {session: 's-zero', workspace, message: {id: 'm-zero-2', text, time: '2026-12-19T08:00:00.000Z'}})
    assert.equal(result.ok, false)
    assert.ok(['refused', 'uncertain'].includes(result.error))
  }
  assert.deepEqual(snapshotTree(store.root), before)
  assert.equal(store.audit().length, auditBefore)
  assert.equal(count('fm_evidence'), 0)
  assert.equal(store.listActivities().length, 0)
})

test('verbatim evidence, placeholder replacement, 依据 rule, idempotency and evidence dates', t => {
  const {store, remember, db, workspace} = setup(t)
  store.ensure()
  const session = 's-remember'
  const text = '我喜欢编曲，也喜欢摄影。请记住这些。'
  const ctx = (id, message = text, time = '2026-12-19T08:30:00.000Z') => ({session, workspace, message: {id, text: message, time}})
  const base = store.read('interests.md').version
  const content = [
    '---', 'name: 兴趣与欲望', 'description: 喜欢编曲与摄影', 'updated: 1999-01-01T00:00:00.000Z', '---', '',
    '## 当前认识', '', '用户最近开始学编曲，也喜欢摄影。', '',
    '## 其他可能', '', '- 可能也喜欢手工制作，证据较少。', '',
    '## 依据', '',
    '- 用户说“我喜欢编曲”。[原话 #新1](explore-together-evidence:new:1)',
    '- 用户说“也喜欢摄影”。[原话 #新2](explore-together-evidence:new:2)', '',
  ].join('\n')
  const result = remember.remember({evidence: [{quote: '我喜欢编曲'}, {quote: '也喜欢摄影'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion: base, content}]}, ctx('msg-1'))
  assert.equal(result.ok, true, result.message)
  assert.equal(result.evidence.length, 2)
  const [id1, id2] = result.evidenceIds
  assert.equal(result.evidence[0].index, 1)
  assert.equal(result.evidence[0].id, id1)
  assert.equal(result.evidence[0].created, true)
  assert.equal(result.evidence[1].index, 2)
  assert.ok(Number.isSafeInteger(id1) && id1 > 0 && id2 > id1)
  assert.deepEqual(result.evidenceIds, [id1, id2])
  const file = store.read('interests.md')
  assert.ok(file.content.includes(`[原话 #${id1}](explore-together-evidence:${id1})`))
  assert.ok(file.content.includes(`[原话 #${id2}](explore-together-evidence:${id2})`))
  assert.ok(!file.content.includes('new:'))
  assert.ok(!file.content.includes('1999-01-01'))
  assert.ok(!file.content.includes('evidence_until'))
  assert.equal(file.updated, '2026-12-20T00:00:00.000Z')
  assert.equal(result.index.content, store.readIndex().content)
  assert.match(result.index.content, /喜欢编曲与摄影/)
  // Evidence ledger rows keep the literal quote, its own message time and UTF-16 offsets.
  const row1 = store.evidence(id1)
  assert.equal(row1.quote, '我喜欢编曲')
  assert.equal(row1.session, session)
  assert.equal(row1.message, 'msg-1')
  assert.equal(row1.time, '2026-12-19T08:30:00.000Z')
  assert.equal(row1.start, text.indexOf('我喜欢编曲'))
  assert.equal(row1.end, row1.start + '我喜欢编曲'.length)
  assert.equal(row1.created, '2026-12-20T00:00:00.000Z')
  const audit = store.audit()
  assert.equal(audit[0].action, 'index')
  const replaceRow = audit.find(item => item.action === 'replace')
  assert.equal(replaceRow.path, 'interests.md')
  assert.deepEqual(replaceRow.evidenceIds, [id1, id2])
  assert.match(replaceRow.beforeSha, /^[0-9a-f]{64}$/)
  assert.match(replaceRow.afterSha, /^[0-9a-f]{64}$/)
  assert.equal('sha256:' + replaceRow.afterSha, store.read('interests.md').version)
  // The old ledger (notes / memory_evidence) is not used for new evidence.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notes').get().n, 0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM memory_evidence').get().n, 0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fm_evidence WHERE profile=?').get(store.profileId).n, 2)

  // Idempotency: same profile/session/message/range/quote → one evidence ID, created:false;
  // an already stored numeric ID can be referenced directly when rewriting the file.
  const existingRef = memoryFile('兴趣与欲望', '喜欢编曲与摄影', `## 当前认识\n\n用户最近开始学编曲，也喜欢摄影。\n\n## 依据\n\n- 用户说“我喜欢编曲”。[原话 #${id1}](explore-together-evidence:${id1})\n- 用户说“也喜欢摄影”。[原话 #${id2}](explore-together-evidence:${id2})\n`)
  const again = remember.remember({evidence: [{quote: '我喜欢编曲'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion: file.version, content: existingRef}]}, ctx('msg-1'))
  assert.equal(again.ok, true, again.message)
  assert.equal(again.evidence[0].id, id1)
  assert.equal(again.evidence[0].created, false)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fm_evidence WHERE profile=?').get(store.profileId).n, 2)
  assert.equal(store.evidence(id1).quote, '我喜欢编曲')

  // Same literal quote in a different message is a different evidence row.
  const otherTurn = remember.remember({evidence: [{quote: '我喜欢编曲'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion: store.read('interests.md').version, content: memoryFile('兴趣与欲望', '喜欢编曲与摄影', '## 当前认识\n\n仍喜欢编曲。\n\n## 依据\n\n- [原话 #新1](explore-together-evidence:new:1)\n')}]}, ctx('msg-2'))
  assert.equal(otherTurn.ok, true, otherTurn.message)
  assert.notEqual(otherTurn.evidence[0].id, id1)
  assert.equal(otherTurn.evidence[0].created, true)
  assert.ok(otherTurn.evidenceIds[0] > id2)

  // Evidence must be a literal substring of the current user message.
  const beforeRows = db.prepare('SELECT COUNT(*) AS n FROM fm_evidence WHERE profile=?').get(store.profileId).n
  const versionBefore = store.read('interests.md').version
  const auditBefore = store.audit().length
  for (const input of [
    {evidence: [{quote: '这句不在用户消息里'}], changes: []},
    {evidence: [{quote: '我喜欢编曲', start: 0}], changes: []},
    {evidence: [], changes: []},
    {evidence: 'not-an-array', changes: []},
    {evidence: [{quote: '   '}], changes: []},
  ]) {
    const failure = remember.remember(input, ctx('msg-bad'))
    assert.equal(failure.ok, false)
    assert.equal(failure.error, 'invalid_evidence', JSON.stringify(failure))
  }
  assert.equal(remember.remember({evidence: [{quote: 'hunter2'}], changes: []}, ctx('msg-cred', '请记住密码是 hunter2')).error, 'refused')
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fm_evidence WHERE profile=?').get(store.profileId).n, beforeRows)
  assert.equal(store.audit().length, auditBefore)

  // 依据 entries need at least one valid evidence reference.
  const noRef = memoryFile('兴趣与欲望', '喜欢编曲与摄影', '## 当前认识\n\n用户喜欢编曲。\n\n## 依据\n\n- 用户说喜欢编曲和摄影。\n')
  let failure = remember.remember({evidence: [{quote: '我喜欢编曲'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion: versionBefore, content: noRef}]}, ctx('msg-3'))
  assert.equal(failure.ok, false)
  assert.equal(failure.error, 'missing_evidence_ref')
  assert.equal(failure.path, 'interests.md')
  // A placeholder beyond the evidence array is rejected.
  const outOfRange = memoryFile('兴趣与欲望', '喜欢编曲与摄影', '## 依据\n\n- 用户说喜欢编曲。[原话 #新5](explore-together-evidence:new:5)\n')
  failure = remember.remember({evidence: [{quote: '我喜欢编曲'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion: versionBefore, content: outOfRange}]}, ctx('msg-3'))
  assert.equal(failure.error, 'invalid_evidence_ref')
  // A fake / deleted numeric ID is rejected.
  const fake = memoryFile('兴趣与欲望', '喜欢编曲与摄影', '## 依据\n\n- 用户说喜欢编曲。[原话 #99999](explore-together-evidence:99999)\n')
  failure = remember.remember({evidence: [{quote: '我喜欢编曲'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion: versionBefore, content: fake}]}, ctx('msg-3'))
  assert.equal(failure.error, 'invalid_evidence_ref')
  // Zero-index placeholder is rejected.
  failure = remember.remember({evidence: [{quote: '我喜欢编曲'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion: versionBefore, content: memoryFile('兴趣与欲望', '喜欢编曲与摄影', '## 依据\n\n- [原话 #新0](explore-together-evidence:new:0)\n')}]}, ctx('msg-3'))
  assert.equal(failure.error, 'invalid_evidence_ref')
  assert.equal(store.read('interests.md').version, versionBefore)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fm_evidence WHERE profile=?').get(store.profileId).n, beforeRows)
  assert.equal(store.audit().length, auditBefore)

  // Cross-profile evidence IDs can never be referenced from this profile.
  const otherProfile = createProfile(db, '另一个档案')
  const otherStore = new MemoryStore(db, otherProfile, {now: () => new Date('2026-12-20T00:00:00.000Z')})
  const otherRemember = new MemoryRemember(otherStore)
  assert.notEqual(otherStore.root, store.root)
  const noTarget = otherRemember.remember({evidence: [{quote: '我喜欢跑步'}], changes: []}, {session: 's-other', message: {id: 'other-1', text: '请记住：我喜欢跑步。', time: '2026-12-19T09:00:00.000Z'}})
  assert.equal(noTarget.ok, false)
  assert.equal(noTarget.error, 'no_changes')
  otherStore.ensure()
  const otherBase = otherStore.read('interests.md').version
  const foreignEvidence = otherRemember.remember({evidence: [{quote: '我喜欢跑步'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion: otherBase, content: memoryFile('兴趣与欲望', '喜欢跑步', '## 依据\n\n- [原话 #新1](explore-together-evidence:new:1)\n')}]}, {session: 's-other', message: {id: 'other-1', text: '请记住：我喜欢跑步。', time: '2026-12-19T09:00:00.000Z'}})
  assert.equal(foreignEvidence.ok, true, foreignEvidence.message)
  const foreignId = foreignEvidence.evidenceIds[0]
  const crossRef = memoryFile('兴趣与欲望', '喜欢编曲与摄影', `## 依据\n\n- 用户说喜欢跑步。[原话 #${foreignId}](explore-together-evidence:${foreignId})\n`)
  failure = remember.remember({evidence: [{quote: '我喜欢编曲'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion: versionBefore, content: crossRef}]}, ctx('msg-3'))
  assert.equal(failure.error, 'invalid_evidence_ref')
  assert.equal(store.read('interests.md').version, versionBefore)
  assert.equal(store.evidence(foreignId), null, 'other profile evidence is invisible here')
  assert.equal(otherStore.evidence(foreignId).quote, '我喜欢跑步')
})

test('per-file 6000 code point split threshold rejects overlong content before writing', t => {
  const {store} = setup(t)
  store.ensure()
  const prefix = '## 当前认识\n\n'
  const overhead = [...formatMemoryFile({name: '长文件', description: '很长的子文件', updated: '2026-12-20T00:00:00.000Z', body: ''})].length
  const fitBody = '字'.repeat(6000 - overhead - [...prefix].length)
  const render = body => [...formatMemoryFile({name: '长文件', description: '很长的子文件', updated: '2026-12-20T00:00:00.000Z', body})].length
  assert.equal(render(`${prefix}${fitBody}\n`), 6000)
  const fitContent = memoryFile('长文件', '很长的子文件', `${prefix}${fitBody}\n`)
  const created = store.apply({changes: [{mode: 'create', path: 'relations/long.md', content: fitContent}]})
  assert.equal(created.ok, true)
  const version = store.read('relations/long.md').version
  const tooLong = memoryFile('长文件', '很长的子文件', `${prefix}${fitBody}字\n`)
  assert.equal(render(`${prefix}${fitBody}字\n`), 6001)
  assert.throws(() => store.apply({changes: [{mode: 'replace', path: 'relations/long.md', baseVersion: version, content: tooLong}]}), error => {
    assert.equal(error.code, 'file_too_long')
    assert.equal(error.details.path, 'relations/long.md')
    assert.equal(error.details.chars, 6001)
    assert.equal(error.details.limit, 6000)
    return true
  })
  assert.equal(store.read('relations/long.md').version, version)
  assert.equal(store.audit().filter(row => row.action === 'replace').length, 0)
  // An even larger create is also rejected; nothing is created.
  assert.throws(() => store.apply({changes: [{mode: 'create', path: 'relations/huge.md', content: memoryFile('巨文', '太长了', `## 当前认识\n\n${'字'.repeat(7000)}\n`)}]}), error => error.code === 'file_too_long')
  assert.equal(existsSync(join(store.root, 'relations/huge.md')), false)
})

test('structured activity events: title/id, fixed fields, receipt binding and zero-write failures', t => {
  const {store, remember, db, workspace} = setup(t)
  store.ensure()
  mkdirSync(join(workspace, 'drafts'), {recursive: true})
  mkdirSync(join(workspace, 'src'), {recursive: true})
  writeFileSync(join(workspace, 'drafts', '海边.md'), '第一版剪辑稿')
  writeFileSync(join(workspace, 'drafts', '夜景.md'), '夜景拍摄清单')
  writeFileSync(join(workspace, 'src', 'app.js'), 'console.log(1)')
  const session = 's-act'
  const receiptWriting = {path: 'drafts/海边.md', tool: 'writing_editor', session, workspace, success: true, visible: true}
  const ctx = (id, text, time = '2026-12-19T10:00:00.000Z', extra = {}) => ({session, workspace, message: {id, text, time}, ...extra})
  const countEvidence = () => db.prepare('SELECT COUNT(*) AS n FROM fm_evidence WHERE profile=?').get(store.profileId).n
  const eventCount = () => store.listActivities().flatMap(group => group.events).length

  // 1) New activity by title (activity-only call, changes may be empty), receipt attached to THIS event only.
  const text1 = '请记住：我刚完成了第一版剪辑，先不投比赛，还在考虑是否补拍夜景。文件是 drafts/海边.md。'
  const first = remember.remember({
    evidence: [{quote: '我刚完成了第一版剪辑'}, {quote: '先不投比赛'}],
    changes: [],
    activity: {title: '海边短片', progress: '完成了第一版剪辑', decision: '先不投比赛', question: '是否补拍夜景', file: 'drafts/海边.md', receipt: {path: 'drafts/海边.md', tool: 'writing_editor'}},
  }, ctx('m-act-1', text1, '2026-12-19T09:00:00.000Z', {receipts: [receiptWriting]}))
  assert.equal(first.ok, true, first.message)
  const activityId = first.activity.activityId
  assert.match(activityId, /^act_[0-9a-f]{12}$/)
  assert.equal(first.activity.title, '海边短片')
  assert.equal(first.activity.path, `activities/${activityId}/${first.activity.eventId}.md`)
  assert.match(first.activity.eventId, /^evt_[0-9a-f]{12}$/)
  assert.equal(first.activity.time, '2026-12-20T00:00:00.000Z')
  assert.deepEqual(first.activity.evidenceIds, first.evidenceIds)
  assert.deepEqual(first.activity.receipt, {path: 'drafts/海边.md', tool: 'writing_editor'})
  const [ev1, ev2] = first.evidenceIds
  const event1 = store.readActivity(first.activity.path)
  assert.equal(event1.activityId, activityId)
  assert.equal(event1.title, '海边短片')
  assert.equal(event1.eventId, first.activity.eventId)
  assert.equal(event1.progress, '完成了第一版剪辑')
  assert.equal(event1.decision, '先不投比赛')
  assert.equal(event1.question, '是否补拍夜景')
  assert.equal(event1.file, 'drafts/海边.md')
  assert.equal(event1.related, undefined)
  assert.equal(event1.reason, undefined)
  assert.deepEqual(event1.evidence, [ev1, ev2])
  assert.deepEqual(event1.receipt, {path: 'drafts/海边.md', tool: 'writing_editor'})
  assert.deepEqual(event1.invalidEvidenceRefs, [])
  assert.deepEqual(event1.citations.map(item => item.id), [ev1, ev2])
  assert.deepEqual(event1.citations.map(item => item.time), ['2026-12-19T09:00:00.000Z', '2026-12-19T09:00:00.000Z'])
  assert.match(event1.body, /## 进展/)
  assert.match(event1.body, /完成了第一版剪辑/)
  // Raw file is Markdown with the fixed front matter; evidence IDs are real numbers, receipt is flow-mapped inside this one file.
  const raw = store.read(first.activity.path).content
  const front = parseFrontMatter(raw).data
  assert.equal(front.kind, 'activity_event')
  assert.equal(front.activity_id, activityId)
  assert.equal(front.activity_title, '海边短片')
  assert.equal(front.event_id, event1.eventId)
  assert.equal(front.time, '2026-12-20T00:00:00.000Z')
  assert.equal(front.progress, '完成了第一版剪辑')
  assert.deepEqual(front.evidence, [ev1, ev2])
  assert.deepEqual(front.receipt, {path: 'drafts/海边.md', tool: 'writing_editor'})
  assert.equal(parseActivityEvent(raw).progress, '完成了第一版剪辑')
  for (const absent of ['related', 'reason', 'decision_x', 'evidence_until']) assert.equal(absent in front, false, absent)
  // Only the new ledger and event files are used; legacy activity tables stay empty.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM activities').get().n, 0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM activity_events').get().n, 0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notes').get().n, 0)
  const groups = store.listActivities()
  assert.equal(groups.length, 1)
  assert.equal(groups[0].id, activityId)
  assert.equal(groups[0].title, '海边短片')
  assert.equal(groups[0].events.length, 1)
  assert.equal(groups[0].events[0].path, first.activity.path)
  const activityAudit = store.audit().find(row => row.action === 'activity')
  assert.equal(activityAudit.activityId, activityId)
  assert.equal(activityAudit.eventId, event1.eventId)
  assert.equal(activityAudit.path, first.activity.path)
  assert.deepEqual(activityAudit.evidenceIds, [ev1, ev2])

  // 2) Continue the activity by id on another turn: title is inherited, the new event has no receipt,
  //    and the root overview links to the activity directory in the same atomic call.
  const text2 = '请记住：决定补拍夜景。'
  const overview = memoryFile('活动与作品', '海边短片剪辑中', `## 当前认识\n\n正在做海边短片，完成了第一版剪辑。\n\n## 依据\n\n- 用户说“决定补拍夜景”。[原话 #新1](explore-together-evidence:new:1)\n\n## 相关文件\n\n- [海边短片活动记录](activities/${activityId}/) — 进展与决定\n`)
  const second = remember.remember({
    evidence: [{quote: '决定补拍夜景'}],
    changes: [{mode: 'replace', path: 'activities.md', baseVersion: store.read('activities.md').version, content: overview}],
    activity: {id: activityId, progress: '补拍了夜景', question: '夜景是否需要调色'},
  }, ctx('m-act-2', text2, '2026-12-19T10:00:00.000Z'))
  assert.equal(second.ok, true, second.message)
  assert.equal(second.activity.activityId, activityId)
  assert.equal(second.activity.title, '海边短片')
  assert.notEqual(second.activity.eventId, event1.eventId)
  assert.ok(!('receipt' in second.activity))
  const event2 = store.readActivity(second.activity.activityId, second.activity.eventId)
  assert.equal(event2.title, '海边短片')
  assert.equal(event2.progress, '补拍了夜景')
  assert.equal(event2.question, '夜景是否需要调色')
  assert.equal(event2.receipt, undefined)
  assert.equal(event2.decision, undefined)
  assert.deepEqual(event2.evidence, [second.evidenceIds[0]])
  assert.notEqual(second.evidenceIds[0], ev1)
  assert.ok(store.read('activities.md').content.includes(`[原话 #${second.evidenceIds[0]}](explore-together-evidence:${second.evidenceIds[0]})`))
  assert.ok(store.read('activities.md').content.includes(`(activities/${activityId}/)`))
  const files = readdirSync(join(store.root, 'activities', activityId)).filter(name => name.endsWith('.md'))
  assert.equal(files.length, 2)
  assert.equal(store.listActivities()[0].events.length, 2)
  assert.equal(store.readActivity(first.activity.path).receipt.path, 'drafts/海边.md', 'the first event keeps its own receipt')

  // 3) A related new activity with reason (single-object call style).
  const third = remember.remember({
    session, workspace, message: {messageId: 'm-act-3', text: '请记住：我整理了夜景照片，这是上一次海边短片的延续。', time: '2026-12-19T11:00:00.000Z'},
    evidence: [{quote: '我整理了夜景照片'}], changes: [],
    activity: {title: '摄影练习', progress: '整理了夜景照片', related: activityId, reason: '夜景是上一项摄影活动的延续'},
  })
  assert.equal(third.ok, true, third.message)
  assert.notEqual(third.activity.activityId, activityId)
  const event3 = store.readActivity(third.activity.path)
  assert.equal(event3.related, activityId)
  assert.equal(event3.reason, '夜景是上一项摄影活动的延续')
  assert.equal(event3.title, '摄影练习')
  assert.equal(event3.receipt, undefined)
  assert.equal(store.listActivities().length, 2)
  const auditBeforeFailures = store.audit().length

  // Failures: zero evidence rows, zero files, zero audit rows.
  const expectFailure = (input, context, code, check) => {
    const evidenceBefore = countEvidence()
    const eventsBefore = eventCount()
    const snapshotBefore = snapshotTree(store.root)
    const result = remember.remember(input, context)
    assert.equal(result.ok, false, JSON.stringify(result))
    assert.equal(result.error, code, JSON.stringify(result))
    if (check) check(result)
    assert.equal(countEvidence(), evidenceBefore, `evidence unchanged after ${code}`)
    assert.equal(eventCount(), eventsBefore, `events unchanged after ${code}`)
    assert.deepEqual(snapshotTree(store.root), snapshotBefore, `files unchanged after ${code}`)
    return result
  }
  const turn = {id: 'm-fail', text: '请记住：我在继续做项目。', time: '2026-12-19T12:00:00.000Z'}
  const failCtx = (extra = {}) => ({session, workspace, message: turn, ...extra})
  const quote = [{quote: '我在继续做项目'}]
  expectFailure({evidence: quote, changes: [], activity: {title: '海边短片', progress: '又剪了一版'}}, failCtx(), 'duplicate_activity_title', result => assert.equal(result.existingId, activityId))
  expectFailure({evidence: quote, changes: [], activity: {id: 'act_missing0000', progress: '做了一点'}}, failCtx(), 'unknown_activity')
  expectFailure({evidence: quote, changes: [], activity: {title: '新活动甲', progress: '做了一点', related: 'act_missing0000', reason: '有关'}}, failCtx(), 'invalid_related')
  expectFailure({evidence: quote, changes: [], activity: {id: activityId, progress: '再做一点', related: activityId, reason: '自己'}}, failCtx(), 'invalid_related')
  expectFailure({evidence: quote, changes: [], activity: {title: '新活动乙', progress: '做了一点', related: activityId}}, failCtx(), 'invalid_related')
  expectFailure({evidence: quote, changes: [], activity: {title: '新活动丙', progress: '做了一点', reason: '没有相关活动'}}, failCtx(), 'invalid_activity')
  expectFailure({evidence: quote, changes: [], activity: {title: '新活动丁', progress: '做了一点', body: '手写正文'}}, failCtx(), 'invalid_activity')
  expectFailure({evidence: quote, changes: [], activity: {title: '新活动戊'}}, failCtx(), 'invalid_activity')
  expectFailure({evidence: quote, changes: [], activity: {title: '新活动己', progress: '   '}}, failCtx(), 'invalid_activity')
  expectFailure({evidence: quote, changes: [], activity: {title: '长'.repeat(41), progress: '做了一点'}}, failCtx(), 'invalid_activity')
  expectFailure({evidence: quote, changes: [], activity: {title: '新活动庚', progress: '做了一点', decision: '第一行\n第二行'}}, failCtx(), 'invalid_activity')
  // Receipts: only explicit, current-turn, same-session, same-workspace, successful+visible tool results.
  const receiptActivity = {title: '新活动辛', progress: '做了一点', receipt: {path: 'drafts/海边.md', tool: 'writing_editor'}}
  expectFailure({evidence: quote, changes: [], activity: receiptActivity}, failCtx(), 'invalid_receipt')
  expectFailure({evidence: quote, changes: [], activity: receiptActivity}, failCtx({receipts: [{...receiptWriting, session: 'other-session'}]}), 'invalid_receipt')
  expectFailure({evidence: quote, changes: [], activity: receiptActivity}, failCtx({receipts: [{...receiptWriting, workspace: join(workspace, 'other')}]}), 'invalid_receipt')
  expectFailure({evidence: quote, changes: [], activity: receiptActivity}, failCtx({receipts: [{...receiptWriting, success: false}]}), 'invalid_receipt')
  expectFailure({evidence: quote, changes: [], activity: receiptActivity}, failCtx({receipts: [{...receiptWriting, visible: false}]}), 'invalid_receipt')
  expectFailure({evidence: quote, changes: [], activity: receiptActivity}, failCtx({receipts: [{...receiptWriting, success: undefined}]}), 'invalid_receipt')
  expectFailure({evidence: quote, changes: [], activity: {title: '新活动子', progress: '读了一页', receipt: {path: 'drafts/夜景.md', tool: 'reading_document'}}}, failCtx({receipts: [{path: 'drafts/夜景.md', tool: 'reading_document', session, workspace, success: true, visible: true, page: 0}]}), 'invalid_receipt')
  expectFailure({evidence: quote, changes: [], activity: {title: '新活动丑', progress: '读了一页', receipt: {path: 'drafts/海边.md', tool: 'reading_document'}}}, failCtx({receipts: [receiptWriting]}), 'invalid_receipt')
  expectFailure({evidence: quote, changes: [], activity: {title: '新活动寅', progress: '做了点', receipt: {path: 'drafts/缺失.md', tool: 'writing_editor'}}}, failCtx({receipts: [{path: 'drafts/缺失.md', tool: 'writing_editor', session, workspace, success: true, visible: true}]}), 'file_unavailable')
  // activity.file: literal in the current quote or a verified receipt, and currently available in the workspace.
  expectFailure({evidence: quote, changes: [], activity: {title: '新活动卯', progress: '写了点代码', file: 'src/app.js'}}, failCtx(), 'file_unavailable')
  expectFailure({evidence: [{quote: '我做了 drafts/缺失.md 的原型'}], changes: [], activity: {title: '新活动辰', progress: '做了原型', file: 'drafts/缺失.md'}}, failCtx({message: {id: 'm-fail-2', text: '请记住：我做了 drafts/缺失.md 的原型。', time: '2026-12-19T12:00:00.000Z'}}), 'file_unavailable')
  expectFailure({evidence: quote, changes: [], activity: {title: '新活动巳', progress: '做了一点', file: '../secret.md'}}, failCtx(), 'invalid_activity')
  expectFailure({evidence: quote, changes: [], activity: {title: '新活动午', progress: '做了一点', file: '/etc/passwd'}}, failCtx(), 'invalid_activity')
  expectFailure({evidence: quote, changes: [], activity: {title: '新活动未', progress: '做了一点', receipt: {path: 'drafts/海边.md', tool: 'writing_editor', extra: 1}}}, failCtx({receipts: [receiptWriting]}), 'invalid_activity')
  expectFailure({evidence: quote, changes: [], activity: {title: '新活动申', progress: '做了一点', receipt: 'drafts/海边.md'}}, failCtx({receipts: [receiptWriting]}), 'invalid_activity')
  expectFailure({evidence: [{quote: '这句话并不在消息里'}], changes: [], activity: {title: '新活动酉', progress: '做了一点'}}, failCtx(), 'invalid_evidence')
  assert.equal(store.audit().length, auditBeforeFailures, 'no failure left an audit row behind')
  assert.equal(countEvidence(), first.evidenceIds.length + second.evidenceIds.length + third.evidenceIds.length)

  // 4) Positives after the failures: a valid receipt does not need the path in the quote; file may come from a receipt.
  const fourth = remember.remember({evidence: quote, changes: [], activity: {title: '新活动戌', progress: '做了一点', receipt: {path: 'drafts/海边.md', tool: 'writing_editor'}}}, failCtx({receipts: [receiptWriting]}))
  assert.equal(fourth.ok, true, fourth.message)
  const event4 = store.readActivity(fourth.activity.path)
  assert.deepEqual(event4.receipt, {path: 'drafts/海边.md', tool: 'writing_editor'})
  assert.equal(event4.file, undefined)
  const reading = remember.remember({evidence: quote, changes: [], activity: {title: '阅读夜景资料', progress: '读了夜景资料', receipt: {path: 'drafts/夜景.md', tool: 'reading_document'}}}, failCtx({receipts: [{path: 'drafts/夜景.md', tool: 'reading_document', session, workspace, success: true, visible: true, page: 2}]}))
  assert.equal(reading.ok, true, reading.message)
  assert.deepEqual(store.readActivity(reading.activity.path).receipt, {path: 'drafts/夜景.md', tool: 'reading_document'})
  const edited = remember.remember({evidence: quote, changes: [], activity: {title: '编辑脚本', progress: '编辑了脚本', file: 'src/app.js', receipt: {path: 'src/app.js', tool: 'writing_editor'}}}, failCtx({receipts: [{path: 'src/app.js', tool: 'writing_editor', session, workspace, success: true, visible: true}]}))
  assert.equal(edited.ok, true, edited.message)
  const eventEdited = store.readActivity(edited.activity.path)
  assert.equal(eventEdited.file, 'src/app.js')
  assert.deepEqual(eventEdited.receipt, {path: 'src/app.js', tool: 'writing_editor'})
  // Only the events that explicitly passed a receipt carry one.
  assert.equal(store.readActivity(first.activity.path).receipt.tool, 'writing_editor')
  assert.equal(store.readActivity(second.activity.path).receipt, undefined)
  assert.equal(store.readActivity(third.activity.path).receipt, undefined)
})

test('evidence references are canonical and 依据 parsing resists label, heading and nesting bypasses', t => {
  const {store, remember, db, workspace} = setup(t)
  store.ensure()
  const session = 's-hardening'
  const text = '我喜欢编曲，也喜欢摄影。请记住这些。'
  const ctx = id => ({session, workspace, message: {id, text, time: '2026-12-19T08:30:00.000Z'}})
  const countEvidence = () => db.prepare('SELECT COUNT(*) AS n FROM fm_evidence WHERE profile=?').get(store.profileId).n
  const root = body => memoryFile('兴趣与欲望', '喜欢编曲与摄影', body)
  const baseline = remember.remember({evidence: [{quote: '我喜欢编曲'}, {quote: '也喜欢摄影'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion: store.read('interests.md').version, content: root('## 当前认识\n\n用户喜欢编曲和摄影。\n\n## 依据\n\n- 用户说“我喜欢编曲”。[原话 #新1](explore-together-evidence:new:1)\n- 用户说“也喜欢摄影”。[原话 #新2](explore-together-evidence:new:2)\n')}]}, ctx('m-hard-1'))
  assert.equal(baseline.ok, true, baseline.message)
  const [id1, id2] = baseline.evidenceIds
  const baseFile = store.read('interests.md')
  const baseVersion = baseFile.version
  const baseEvidence = countEvidence()
  const baseOps = store.audit().length
  let checked = 0
  const reject = (body, code, label) => {
    const result = remember.remember({evidence: [{quote: '我喜欢编曲'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion, content: root(body)}]}, ctx('m-hard-bad'))
    assert.equal(result.ok, false, `${label} should be rejected`)
    assert.equal(result.error, code, `${label} → ${result.error} (${result.message})`)
    assert.equal(store.read('interests.md').version, baseVersion, `${label} left the file untouched`)
    assert.equal(store.read('interests.md').content, baseFile.content)
    assert.equal(countEvidence(), baseEvidence, `${label} wrote no evidence row`)
    assert.equal(store.audit().length, baseOps, `${label} wrote no audit row`)
    checked++
  }
  // Conservative explore-together-evidence scan: nested / escaped labels, bare destinations, code spans, leading zeros, label mismatches.
  reject(`## 当前认识\n\n[假引用 [x]](explore-together-evidence:999)\n`, 'invalid_evidence_ref', 'nested bracket label hides bogus id')
  reject(`## 当前认识\n\n[假引用 [x]](explore-together-evidence:${id1})\n`, 'invalid_evidence_ref', 'nested bracket label hides live id')
  reject(`## 当前认识\n\n\\[原话 #${id1}\\](explore-together-evidence:${id1})\n`, 'invalid_evidence_ref', 'escaped label is not a citation')
  reject(`## 当前认识\n\n[原话 #${id1}](explore-together-evidence:${id2})\n`, 'invalid_evidence_ref', 'label id does not match destination id')
  reject(`## 当前认识\n\n[看似引用](explore-together-evidence:${id1})\n`, 'invalid_evidence_ref', 'arbitrary label')
  reject(`## 当前认识\n\n[原话 #${id1}（2026-12-19）](explore-together-evidence:${id1})\n`, 'invalid_evidence_ref', 'date decoration inside label')
  reject(`## 当前认识\n\n[原话 #0${id1}](explore-together-evidence:${id1})\n`, 'invalid_evidence_ref', 'leading zero in label')
  reject(`## 当前认识\n\n[原话 #${id1}](explore-together-evidence:0${id1})\n`, 'invalid_evidence_ref', 'leading zero in destination id')
  reject(`## 当前认识\n\n见 explore-together-evidence:${id1}。\n`, 'invalid_evidence_ref', 'bare destination not in a link')
  reject(`## 当前认识\n\n\`\`\`\n[原话 #${id1}](explore-together-evidence:${id1})\n\`\`\`\n`, 'invalid_evidence_ref', 'destination inside a code fence is still validated')
  reject(`## 依据\n\n- 用户说“我喜欢编曲”。[原话 #新01](explore-together-evidence:new:01)\n`, 'invalid_evidence_ref', 'leading zero placeholder')
  reject(`## 依据\n\n- 用户说“我喜欢编曲”。[随便](explore-together-evidence:new:1)\n`, 'invalid_evidence_ref', 'placeholder with arbitrary label')
  reject(`## 依据\n\n- 用户说“我喜欢编曲”。[假引用 [新1]](explore-together-evidence:new:1)\n`, 'invalid_evidence_ref', 'placeholder with nested label')
  reject(`## 依据\n\n- 用户说“我喜欢编曲”。[原话 #新1](explore-together-evidence:new:1)\n- 另一条没有引用。\n`, 'missing_evidence_ref', 'valid sibling does not cover an unreferenced item')
  // 依据 heading / list / blockquote / nesting bypasses: each has at least one item without a valid reference.
  const plainItem = '- 用户说喜欢音乐。\n'
  reject(`  ## 依据\n\n${plainItem}`, 'missing_evidence_ref', 'indented ATX heading')
  reject(`## 依据 ##\n\n${plainItem}`, 'missing_evidence_ref', 'ATX heading with closing hashes')
  reject(`## 依据（来源）\n\n${plainItem}`, 'missing_evidence_ref', 'heading suffix')
  reject(`### 依据：\n\n${plainItem}`, 'missing_evidence_ref', 'heading colon suffix')
  reject(`依据\n----\n\n${plainItem}`, 'missing_evidence_ref', 'setext heading with dash underline')
  reject(`依据\n====\n\n${plainItem}`, 'missing_evidence_ref', 'setext heading with equals underline')
  reject(`**依据**\n\n${plainItem}`, 'missing_evidence_ref', 'bold pseudo heading')
  reject(`**依据：**\n\n${plainItem}`, 'missing_evidence_ref', 'bold pseudo heading with colon')
  reject(`## 依据\n\n> - 用户说喜欢音乐。\n`, 'missing_evidence_ref', 'blockquote list item')
  reject(`## 依据\n\n> 用户说喜欢音乐。\n`, 'missing_evidence_ref', 'blockquote paragraph')
  reject(`## 依据\n\n- 用户说“我喜欢编曲”。[原话 #${id1}](explore-together-evidence:${id1})\n    - 还说过喜欢画画。\n`, 'missing_evidence_ref', 'deeply nested sub-item without a reference')
  reject(`## 依据\n\n- 用户说喜欢音乐。\n`, 'missing_evidence_ref', 'plain list item')
  reject(`## 依据\n\n用户说喜欢音乐。\n`, 'missing_evidence_ref', 'plain paragraph')
  reject(`## 其他\n\n- 普通条目可以没有引用。\n\n**依据**\n\n- 用户说喜欢音乐。\n`, 'missing_evidence_ref', 'second bold 依据 section is checked too')
  reject(`## 依据\n\n- 用户说“我喜欢编曲”。[原话 #${id1}](explore-together-evidence:${id1})\n\n**其他**\n\n- 另一条没有引用。\n`, 'missing_evidence_ref', 'bold pseudo heading does not end the 依据 section')
  assert.equal(checked, 29)

  // Positives: robust 依据 parsing accepts real reference-bearing items in the same shapes.
  const allowed = body => remember.remember({evidence: [{quote: '我喜欢编曲'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion: store.read('interests.md').version, content: root(body)}]}, ctx('m-hard-good'))
  let good = allowed(`依据\n----\n\n> - 用户说“我喜欢编曲”。[原话 #${id1}](explore-together-evidence:${id1})\n- 用户说“也喜欢摄影”。[**原话 #${id2}**](explore-together-evidence:${id2})\n    - 补充说明（同一原话）。[原话 #${id2}](explore-together-evidence:${id2})\n`)
  assert.equal(good.ok, true, good.message)
  good = allowed(`**依据**\n\n- 用户说“我喜欢编曲”。[原话 #${id1}](explore-together-evidence:${id1})\n\n\`\`\`md\n- 这是代码示例，不是依据条目。\n## 假标题\n\`\`\`\n`)
  assert.equal(good.ok, true, good.message)
  // A fake 依据 heading inside a fenced code block must not start a section; plain lists outside are ordinary prose.
  good = allowed('## 当前认识\n\n```md\n## 依据\n```\n\n- 普通列表项没有引用也可以。\n')
  assert.equal(good.ok, true, good.message)
  // Canonical emphasis-wrapped placeholder label is normalised on commit.
  const placeholder = remember.remember({evidence: [{quote: '也喜欢摄影'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion: store.read('interests.md').version, content: root('## 依据\n\n- 用户说“也喜欢摄影”。[**原话 #新1**](explore-together-evidence:new:1)\n')}]}, ctx('m-hard-good-2'))
  assert.equal(placeholder.ok, true, placeholder.message)
  const newId = placeholder.evidenceIds[0]
  assert.ok(store.read('interests.md').content.includes(`[原话 #${newId}](explore-together-evidence:${newId})`))
})

test('legacy structured tables are neither read nor modified by the new path', t => {
  const {store, context, remember, db, profile} = setup(t)
  db.prepare('INSERT INTO notes(profile,space,topic,quote,time,source) VALUES(?,?,?,?,?,?)').run(profile.id, 'C:/work', '原话', '旧的秘密原话不该出现', '2026-01-01T00:00:00.000Z', 'legacy-source')
  db.prepare('INSERT INTO activities(profile,space,title) VALUES(?,?,?)').run(profile.id, 'C:/work', '旧活动不该出现')
  db.prepare('INSERT INTO memory_sources(profile,session,source,key,time,space,processed) VALUES(?,?,?,?,?,?,?)').run(profile.id, 'old-session', 'old-source', 'old-key', '2026-01-01T00:00:00.000Z', 'C:/work', 1)
  const notesBefore = JSON.stringify(db.prepare('SELECT * FROM notes ORDER BY id').all())
  const activitiesBefore = JSON.stringify(db.prepare('SELECT * FROM activities ORDER BY id').all())
  const eventsBefore = JSON.stringify(db.prepare('SELECT * FROM activity_events ORDER BY note').all())
  const sourcesBefore = JSON.stringify(db.prepare('SELECT * FROM memory_sources ORDER BY id').all())
  const termsBefore = db.prepare('SELECT COUNT(*) AS n FROM memory_terms').get().n
  // L1 starts with nine empty templates, no legacy content.
  const l1 = context.l1()
  assert.ok(!l1.includes('旧的秘密原话'))
  assert.equal((l1.match(/暂无记录/g) ?? []).length, 9)
  // Default search and activity listing never read legacy rows.
  assert.equal(context.recall({query: '秘密'}).hits.length, 0)
  assert.equal(context.recall({query: '旧活动'}).hits.length, 0)
  assert.deepEqual(store.listActivities(), [])
  assert.deepEqual(store.listEvidence(), [])
  // New writes only touch fm_* tables and the memory directory.
  const result = remember.remember({
    evidence: [{quote: '我喜欢编曲'}], changes: [],
    activity: {title: '新活动', progress: '第一次练习编曲'},
  }, {session: 'new-session', message: {id: 'new-1', text: '请记住：我喜欢编曲。', time: '2026-12-19T09:00:00.000Z'}})
  assert.equal(result.ok, true, result.message)
  assert.equal(store.listEvidence().length, 1)
  assert.equal(store.listActivities().length, 1)
  assert.equal(store.listActivities()[0].title, '新活动')
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM fm_terms WHERE profile=?').get(profile.id).n > 0)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fm_files WHERE profile=?').get(profile.id).n > 0, true)
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM notes ORDER BY id').all()), notesBefore)
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM activities ORDER BY id').all()), activitiesBefore)
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM activity_events ORDER BY note').all()), eventsBefore)
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM memory_sources ORDER BY id').all()), sourcesBefore)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM memory_terms').get().n, termsBefore)
  assert.ok(!context.l1().includes('旧的秘密原话'))
})
