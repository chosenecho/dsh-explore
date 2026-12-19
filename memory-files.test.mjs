import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect, exploreTogetherDirectory, profileDataDirectory, profileMemoryDirectory } from './store.mjs'
import { createProfile } from './profiles.mjs'
import { MemoryStore, ROOTS, formatMemoryFile, parseActivityEvent, parseFrontMatter, parseMemoryFile, renderMemoryIndex, serializeFrontMatter, sha256Hex } from './memory-files.mjs'
import { MemoryContext } from './memory-context.mjs'
import { MemoryRemember } from './memory-remember.mjs'

const memoryFile = (name, description, body) => [
  '---', `name: ${JSON.stringify(name)}`, `description: ${JSON.stringify(description)}`,
  'updated: 1999-01-01T00:00:00.000Z', '---', '', body, '',
].join('\n')

function setup(t, {now = () => new Date('2026-12-20T00:00:00.000Z')} = {}) {
  const home = mkdtempSync(join(tmpdir(), 'explore-together-fm-files-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const disposers = []
  const db = connect({on(event, handler) { if (event === 'dispose') disposers.push(handler) }})
  const profile = createProfile(db, '文件记忆测试')
  const uuid = db.prepare('SELECT uuid FROM profiles WHERE id=?').get(profile.id).uuid
  const store = new MemoryStore(db, profile, {now})
  const context = new MemoryContext(store)
  const remember = new MemoryRemember(store)
  t.after(() => {
    for (const dispose of disposers.reverse()) { try { dispose() } catch {} }
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(home, {recursive: true, force: true})
  })
  return {home, db, profile, uuid, store, context, remember}
}

test('front matter is strict and round-trips; evidence_until is rejected', () => {
  const content = formatMemoryFile({name: '兴趣与欲望', description: '喜欢编曲；可能也喜欢绘画。', updated: '2026-12-20T00:00:00.000Z', body: '## 当前认识\n\n最近开始学编曲。\n'})
  const parsed = parseMemoryFile(content)
  assert.equal(parsed.name, '兴趣与欲望')
  assert.equal(parsed.description, '喜欢编曲；可能也喜欢绘画。')
  assert.equal(parsed.updated, '2026-12-20T00:00:00.000Z')
  assert.match(parsed.body, /最近开始学编曲/)
  const round = parseFrontMatter(serializeFrontMatter({kind: 'activity_event', evidence: [12, 13], receipt: {path: 'drafts/海边.md', tool: 'writing_editor'}, time: '2026-12-19T00:00:00.000Z'}))
  assert.deepEqual(round.data.evidence, [12, 13])
  assert.deepEqual(round.data.receipt, {path: 'drafts/海边.md', tool: 'writing_editor'})
  assert.equal(round.data.time, '2026-12-19T00:00:00.000Z')
  assert.throws(() => parseMemoryFile('---\nname: 兴趣\ndescription: 描述\nupdated: 2026-12-20\nevidence_until: 2026-12-19\n---\n\n内容\n'), error => error.code === 'invalid_front_matter' && /evidence_until/.test(error.message))
  assert.throws(() => parseMemoryFile('---\nname: 兴趣\nname: 重复\ndescription: 描述\n---\n\n内容\n'), error => error.code === 'invalid_front_matter')
  assert.throws(() => parseMemoryFile('---\nname: 兴趣\n  nested: 不支持\ndescription: 描述\n---\n\n内容\n'), error => error.code === 'invalid_front_matter')
  assert.throws(() => parseMemoryFile('---\nname: 兴趣\ndescription: 描述\n'), error => error.code === 'invalid_front_matter')
  assert.throws(() => parseMemoryFile('# 没有 front matter\n'), error => error.code === 'invalid_front_matter')
  // activity event front matter also refuses evidence_until and unknown fields
  const eventText = serializeFrontMatter({kind: 'activity_event', activity_id: 'act_test1234', activity_title: '测试', event_id: 'evt_test1234', time: '2026-12-19T00:00:00.000Z', progress: '做了一点', evidence: [1]}) + '\n正文\n'
  assert.equal(parseActivityEvent(eventText).progress, '做了一点')
  assert.throws(() => parseActivityEvent(eventText.replace('progress: 做了一点', 'progress: 做了一点\nevidence_until: 2026-12-19')), error => error.code === 'invalid_activity_event')
})

test('nine root templates, auto-generated L1, automatic rebuild and MEMORY.md protection', t => {
  const {store, context, db} = setup(t)
  assert.equal(store.root, join(exploreTogetherDirectory(), 'profiles', store.uuid, 'memory'))
  assert.equal(store.root, profileMemoryDirectory(store.uuid))
  const ensured = store.ensure()
  assert.equal(ensured.created.length, 9)
  for (const root of ROOTS) assert.ok(existsSync(join(store.root, root.file)))
  assert.equal(store.ensure().created.length, 0)
  const listed = store.list()
  assert.equal(listed.filter(entry => entry.kind === 'root').length, 9)
  assert.equal(listed.find(entry => entry.path === 'MEMORY.md').kind, 'index')
  const index = store.readIndex()
  assert.equal(index.length, [...index.content].length)
  assert.ok(index.length <= 1200)
  for (const root of ROOTS) assert.ok(index.content.includes(`[${root.name}](${root.file})`), root.file)
  assert.equal((index.content.match(/暂无记录/g) ?? []).length, 9)
  assert.equal(context.l1(), index.content)
  assert.ok(!context.l1().includes('## 当前认识'), 'L1 must not contain topic bodies')
  assert.equal(renderMemoryIndex(index.entries).content, index.content)

  // Changing a root description regenerates MEMORY.md automatically.
  const before = store.read('interests.md')
  const result = store.apply({changes: [{mode: 'replace', path: 'interests.md', baseVersion: before.version, content: memoryFile('兴趣与欲望', '近期对音乐创作感兴趣', '## 当前认识\n\n最近开始学编曲。\n')}]})
  assert.equal(result.ok, true)
  const rebuilt = store.readIndex()
  assert.match(rebuilt.content, /近期对音乐创作感兴趣/)
  assert.match(rebuilt.content, /更新于 2026-12-20/)
  assert.notEqual(rebuilt.version, index.version)
  assert.equal(store.read('MEMORY.md').content, rebuilt.content)
  assert.equal(context.l1(), rebuilt.content)
  // MEMORY.md is derived: deleting it is repaired from the nine root files.
  rmSync(join(store.root, 'MEMORY.md'))
  assert.equal(store.readIndex().content, rebuilt.content)
  assert.equal(existsSync(join(store.root, 'MEMORY.md')), true)
  // MEMORY.md can never be written through the change interface.
  for (const change of [
    {mode: 'create', path: 'MEMORY.md', content: memoryFile('索引', '描述', '内容。')},
    {mode: 'replace', path: 'MEMORY.md', baseVersion: rebuilt.version, content: memoryFile('索引', '描述', '内容。')},
    {mode: 'delete', path: 'MEMORY.md', baseVersion: rebuilt.version},
    {mode: 'move', from: 'MEMORY.md', to: 'relations/index.md', baseVersion: rebuilt.version},
  ]) {
    assert.throws(() => store.apply({changes: [change]}), error => ['protected_path', 'invalid_path'].includes(error.code), change.mode)
  }
  // The .archive directory is not writable through changes either.
  assert.throws(() => store.apply({changes: [{mode: 'create', path: '.archive/evil.md', content: memoryFile('坏', '坏', '内容。')}]}), error => ['invalid_path', 'archived', 'protected_path'].includes(error.code))
  // Root files can never be created, deleted or moved: replace only.
  const roots = store.read('history.md')
  for (const change of [
    {mode: 'create', path: 'history.md', content: memoryFile('个人经历', '描述', '内容。')},
    {mode: 'delete', path: 'history.md', baseVersion: roots.version},
    {mode: 'move', from: 'history.md', to: 'relations/history.md', baseVersion: roots.version},
  ]) {
    assert.throws(() => store.apply({changes: [change]}), error => error.code === 'protected_path', change.mode)
  }
  // A model can not smuggle updated or evidence_until into front matter.
  const v2 = store.read('interests.md').version
  const withUntil = memoryFile('兴趣与欲望', '描述', '## 当前认识\n\n内容。\n').replace('updated: 1999-01-01T00:00:00.000Z', 'updated: 1999-01-01T00:00:00.000Z\nevidence_until: 2026-12-19')
  assert.throws(() => store.apply({changes: [{mode: 'replace', path: 'interests.md', baseVersion: v2, content: withUntil}]}), error => error.code === 'invalid_front_matter')
  const updatedAttempt = memoryFile('兴趣与欲望', '描述', '## 当前认识\n\n内容。\n')
  assert.equal(store.apply({changes: [{mode: 'replace', path: 'interests.md', baseVersion: v2, content: updatedAttempt}]}).ok, true)
  assert.equal(store.read('interests.md').updated, '2026-12-20T00:00:00.000Z')
  assert.ok(!store.read('interests.md').content.includes('evidence_until'))
  // Empty or symbol-only bodies are rejected.
  assert.throws(() => store.apply({changes: [{mode: 'replace', path: 'interests.md', baseVersion: store.read('interests.md').version, content: memoryFile('兴趣与欲望', '描述', '## ...\n\n---\n')}]}), error => error.code === 'invalid_content')
  const tiny = renderMemoryIndex([{file: 'material.md', name: '物质生活条件', description: '暂无记录', updated: null}])
  assert.ok(tiny.length < 200 && tiny.length === [...tiny.content].length)
  void db
})

test('L1 hard limits reject the entire write and name the descriptions to shorten', t => {
  const {store} = setup(t)
  store.ensure()
  const beforeIndex = store.read('MEMORY.md').content
  const beforeAbility = store.read('ability.md')
  assert.throws(() => store.apply({changes: [{mode: 'replace', path: 'ability.md', baseVersion: beforeAbility.version, content: memoryFile('知识与能力', '好'.repeat(81), '## 当前认识\n\n会写作。\n')}]}), error => {
    assert.equal(error.code, 'description_too_long')
    assert.equal(error.details.shorten[0].path, 'ability.md')
    assert.equal(error.details.shorten[0].chars, 81)
    assert.equal(error.details.shorten[0].max, 80)
    return true
  })
  assert.equal(store.read('ability.md').version, beforeAbility.version)
  assert.equal(store.read('MEMORY.md').content, beforeIndex)

  // Every description is within 80 code points, yet the final rendered file would exceed 1200.
  const changes = ROOTS.map(root => ({
    mode: 'replace', path: root.file, baseVersion: store.read(root.file).version,
    content: memoryFile('长'.repeat(40), '述'.repeat(80), '## 当前认识\n\n内容。\n'),
  }))
  let failure
  try { store.apply({changes}) } catch (error) { failure = error }
  assert.equal(failure?.code, 'index_too_long')
  assert.ok(failure.details.length > 1200)
  assert.equal(failure.details.limit, 1200)
  assert.equal(failure.details.over, failure.details.length - 1200)
  assert.equal(failure.details.shorten.length, 9)
  assert.ok(failure.details.shorten.every(item => item.field === 'description' && item.path.endsWith('.md')))
  for (const root of ROOTS) assert.equal(store.read(root.file).name, root.name, 'no root file changed')
  for (const root of ROOTS) assert.equal(store.read(root.file).description, '暂无记录')
  assert.equal(store.read('MEMORY.md').content, beforeIndex, 'MEMORY.md unchanged after rejected write')
  assert.equal(store.audit().length, 0)

  // A single long-but-within-limit description fits and is accepted.
  store.apply({changes: [{mode: 'replace', path: 'ability.md', baseVersion: store.read('ability.md').version, content: memoryFile('长'.repeat(40), '述'.repeat(80), '## 当前认识\n\n内容。\n')}]})
  assert.ok([...store.readIndex().content].length <= 1200)
  assert.ok(store.readIndex().content.includes('长'.repeat(40)))
  // Description limits count Unicode code points, not UTF-16 units.
  const emojiDesc = '😀'.repeat(80)
  assert.equal([...emojiDesc].length, 80)
  assert.equal(store.apply({changes: [{mode: 'replace', path: 'values.md', baseVersion: store.read('values.md').version, content: memoryFile('价值与观念', emojiDesc, '## 当前认识\n\n内容。\n')}]}).ok, true)
  assert.equal(store.read('values.md').description, emojiDesc)
  assert.throws(() => store.apply({changes: [{mode: 'replace', path: 'values.md', baseVersion: store.read('values.md').version, content: memoryFile('价值与观念', '😀'.repeat(81), '## 当前认识\n\n内容。\n')}]}), error => error.code === 'description_too_long' && error.details.shorten[0].chars === 81)
})

test('path safety, hash conflicts and atomic create/replace/move/delete with rollback', t => {
  const {store} = setup(t)
  store.ensure()
  const rejects = (changes, code, check) => assert.throws(() => store.apply({changes}), error => error.code === code && (!check || check(error)), `${changes[0].mode} ${changes[0].path ?? changes[0].from} → ${code}`)
  rejects([{mode: 'create', path: 'interests.md', content: memoryFile('兴趣与欲望', '描述', '内容。')}], 'protected_path')
  rejects([{mode: 'create', path: 'top.md', content: memoryFile('描述', '描述', '内容。')}], 'protected_path')
  rejects([{mode: 'replace', path: 'MEMORY.md', baseVersion: 'sha256:' + '0'.repeat(64), content: memoryFile('索引', '描述', '内容。')}], 'protected_path')
  rejects([{mode: 'delete', path: 'interests.md', baseVersion: store.read('interests.md').version}], 'protected_path')
  rejects([{mode: 'move', from: 'interests.md', to: 'relations/interests.md', baseVersion: store.read('interests.md').version}], 'protected_path')
  rejects([{mode: 'move', from: 'relations/family.md', to: 'family.md', baseVersion: 'sha256:' + '0'.repeat(64)}], 'protected_path')
  rejects([{mode: 'create', path: 'relations/../evil.md', content: memoryFile('坏', '描述', '内容。')}], 'invalid_path')
  rejects([{mode: 'create', path: '../evil.md', content: memoryFile('坏', '描述', '内容。')}], 'invalid_path')
  rejects([{mode: 'create', path: '.hidden/evil.md', content: memoryFile('坏', '描述', '内容。')}], 'invalid_path')
  rejects([{mode: 'create', path: 'relations\\evil.md', content: memoryFile('坏', '描述', '内容。')}], 'invalid_path')
  rejects([{mode: 'create', path: 'relations/evil.txt', content: memoryFile('坏', '描述', '内容。')}], 'invalid_path')
  rejects([{mode: 'create', path: '/abs/evil.md', content: memoryFile('坏', '描述', '内容。')}], 'invalid_path')
  rejects([{mode: 'create', path: 'relations/evil.md', content: memoryFile('坏', '描述', '内容。'), baseVersion: 'x'}], 'invalid_request')
  rejects([{mode: 'create', path: 'relations/evil.md', content: 'no front matter'}], 'invalid_front_matter')
  rejects([{mode: 'create', path: 'relations/evil.md', content: memoryFile('', '描述', '内容。')}], 'invalid_content')
  rejects([{mode: 'create', path: 'relations/evil.md', content: memoryFile('好', '描述', '...')}], 'invalid_content')

  const interests = store.read('interests.md')
  rejects([{mode: 'replace', path: 'interests.md', baseVersion: 'sha256:' + 'f'.repeat(64), content: memoryFile('兴趣与欲望', '新描述', '内容。')}], 'conflict', error => error.details.reason === 'stale')
  rejects([{mode: 'replace', path: 'interests.md', content: memoryFile('兴趣与欲望', '新描述', '内容。')}], 'conflict', error => error.details.reason === 'missing_base_version')
  rejects([{mode: 'replace', path: 'interests.md', baseVersion: 'not-a-hash', content: memoryFile('兴趣与欲望', '新描述', '内容。')}], 'conflict', error => error.details.reason === 'invalid_base_version')
  assert.equal(store.read('interests.md').version, interests.version)
  rejects([{mode: 'replace', path: 'relations/missing.md', baseVersion: interests.version, content: memoryFile('x', '描述', '内容。')}], 'not_found')
  rejects([{mode: 'delete', path: 'relations/missing.md', baseVersion: interests.version}], 'not_found')

  // Atomic split: replace the root + create two child files in one call.
  const relations = store.read('relations.md')
  const parentV1 = memoryFile('社会关系', '家人与学校', '## 当前认识\n\n家人住在杭州，学校在南京。\n\n## 相关文件\n\n- [家庭与亲密关系](relations/family.md) — 家人\n- [学校](relations/school.md) — 学校\n')
  const familyV1 = memoryFile('家庭与亲密关系', '家人住在杭州', '## 当前认识\n\n家人住在杭州。\n')
  const schoolV1 = memoryFile('学校', '在南京求学', '## 当前认识\n\n在南京求学。\n')
  const first = store.apply({changes: [
    {mode: 'replace', path: 'relations.md', baseVersion: relations.version, content: parentV1},
    {mode: 'create', path: 'relations/family.md', content: familyV1},
    {mode: 'create', path: 'relations/school.md', content: schoolV1},
  ]})
  assert.equal(first.ok, true)
  assert.equal(first.changes.length, 3)
  assert.equal(first.changes[0].mode, 'replace')
  assert.equal(first.changes[0].beforeVersion, relations.version)
  const vParent = store.read('relations.md').version
  const vFamily = store.read('relations/family.md').version
  const vSchool = store.read('relations/school.md').version
  assert.notEqual(vParent, relations.version)
  // Moving a linked child without updating the parent is a dangling link: zero changes.
  const auditBefore = store.audit().length
  const indexBefore = store.read('MEMORY.md').content
  rejects([
    {mode: 'move', from: 'relations/family.md', to: 'relations/home.md', baseVersion: vFamily},
    {mode: 'create', path: 'relations/notes.md', content: memoryFile('备注', '备注', '## 内容\n\n备注。\n')},
  ], 'dangling_link', error => error.details.path === 'relations.md')
  assert.equal(store.read('relations/family.md').version, vFamily)
  assert.equal(store.read('relations.md').version, vParent)
  assert.equal(existsSync(join(store.root, 'relations/home.md')), false)
  assert.equal(existsSync(join(store.root, 'relations/notes.md')), false)
  assert.equal(store.audit().length, auditBefore)
  assert.equal(store.read('MEMORY.md').content, indexBefore)
  // Two files linking each other would form a cycle.
  rejects([
    {mode: 'create', path: 'relations/a.md', content: memoryFile('甲', '甲内容', '## 相关文件\n\n- [乙](b.md)\n')},
    {mode: 'create', path: 'relations/b.md', content: memoryFile('乙', '乙内容', '## 相关文件\n\n- [甲](a.md)\n')},
  ], 'link_cycle', error => error.details.cycle.length >= 3)
  rejects([{mode: 'create', path: 'relations/self.md', content: memoryFile('自', '自内容', '## 相关文件\n\n- [自己](self.md)\n')}], 'link_cycle')
  rejects([{mode: 'create', path: 'relations/escape.md', content: memoryFile('逃', '逃内容', '## 相关文件\n\n- [外面](../outside.md)\n')}], 'dangling_link')
  rejects([{mode: 'create', path: 'relations/escape2.md', content: memoryFile('逃', '逃内容', '## 相关文件\n\n- [外面](../../outside.md)\n')}], 'invalid_link')
  rejects([{mode: 'create', path: 'relations/bad.md', content: memoryFile('坏', '坏内容', '## 相关文件\n\n- [坏](javascript:void0)\n')}], 'invalid_link')
  // Duplicate paths in one call are rejected.
  rejects([
    {mode: 'create', path: 'relations/dup.md', content: memoryFile('重', '重内容', '内容。')},
    {mode: 'create', path: 'relations/dup.md', content: memoryFile('重', '重内容', '内容。')},
  ], 'duplicate_change')
  // Atomic mixed call: replace parent, move family→home, delete school, create nested file.
  const parentV2 = memoryFile('社会关系', '家人与补充', '## 当前认识\n\n家人住在杭州。\n\n## 相关文件\n\n- [家庭与亲密关系](relations/home.md) — 家人\n- [补充](relations/notes/extra.md) — 备注\n')
  const mixed = store.apply({changes: [
    {mode: 'replace', path: 'relations.md', baseVersion: vParent, content: parentV2},
    {mode: 'move', from: 'relations/family.md', to: 'relations/home.md', baseVersion: vFamily},
    {mode: 'delete', path: 'relations/school.md', baseVersion: vSchool},
    {mode: 'create', path: 'relations/notes/extra.md', content: memoryFile('补充', '备注', '## 当前认识\n\n补充。\n')},
  ]})
  assert.equal(mixed.ok, true)
  assert.equal(existsSync(join(store.root, 'relations/family.md')), false)
  assert.equal(existsSync(join(store.root, 'relations/school.md')), false)
  assert.equal(existsSync(join(store.root, 'relations/home.md')), true)
  assert.equal(existsSync(join(store.root, 'relations/notes/extra.md')), true)
  assert.equal(store.read('relations/home.md').version, vFamily, 'moved file content is unchanged')
  const actions = store.audit().filter(row => row.opId === mixed.opId).map(row => row.action)
  for (const action of ['replace', 'move', 'move_to', 'delete', 'create']) assert.ok(actions.includes(action), action)
  assert.deepEqual(readdirSync(store.journalRoot), [], 'successful commit removes its crash journal')
  // Re-creating an existing path is a conflict.
  rejects([{mode: 'create', path: 'relations/home.md', content: memoryFile('重复', '重复', '内容。')}], 'conflict', error => error.details.reason === 'already_exists')
  // Replace works on child files; an old version no longer matches.
  const home = store.read('relations/home.md')
  rejects([{mode: 'replace', path: 'relations/home.md', baseVersion: vParent, content: memoryFile('家庭与亲密关系', '家人住在杭州（更新）', '## 当前认识\n\n更新。\n')}], 'conflict', error => error.details.reason === 'stale')
  const replaced = store.apply({changes: [{mode: 'replace', path: 'relations/home.md', baseVersion: home.version, content: memoryFile('家庭与亲密关系', '家人住在杭州（更新）', '## 当前认识\n\n更新。\n')}]})
  assert.equal(replaced.ok, true)
  assert.notEqual(store.read('relations/home.md').version, home.version)
  const extra = store.read('relations/notes/extra.md')
  rejects([{mode: 'delete', path: 'relations/notes/extra.md', baseVersion: 'sha256:' + '0'.repeat(64)}], 'conflict', error => error.details.reason === 'stale')
  rejects([{mode: 'replace', path: 'relations/notes/extra.md', baseVersion: extra.version, content: memoryFile('补充', '备注', '## 相关文件\n\n- [父](../missing.md)\n')}], 'dangling_link')
  // A child file can link to an existing directory (for example an activity folder) and to MEMORY.md.
  const extraOk = store.apply({changes: [{mode: 'replace', path: 'relations/notes/extra.md', baseVersion: extra.version, content: memoryFile('补充', '备注', '## 相关文件\n\n- [目录](../)\n- [索引](../../MEMORY.md)\n')}]})
  assert.equal(extraOk.ok, true)
})

const directoryLinkType = process.platform === 'win32' ? 'junction' : 'dir'
const removeDirectoryLink = path => {
  if (process.platform === 'win32') rmdirSync(path)
  else unlinkSync(path)
}
const assertSymlinkRejected = (fn, label) => assert.throws(fn, error => error.code === 'invalid_path' && error.details?.reason === 'symlink', label)

test('symlinked or junctioned directories inside memory are rejected for list and read/apply', t => {
  const {store} = setup(t)
  store.ensure()
  const outside = join(store.journalRoot, '..', 'outside-target')
  mkdirSync(outside, {recursive: true})
  writeFileSync(join(outside, 'note.md'), 'outside')
  const link = join(store.root, 'relations')
  // Junctions on Windows and directory symlinks elsewhere both need to pass;
  // a silent catch here would turn this regression test into a no-op.
  symlinkSync(outside, link, directoryLinkType)
  t.after(() => { try { removeDirectoryLink(link) } catch { /* already cleaned up with the home directory */ } })
  assertSymlinkRejected(() => store.list(), 'list')
  assertSymlinkRejected(() => store.list({includeArchived: true}), 'list includeArchived')
  assertSymlinkRejected(() => store.read('relations/note.md'), 'read')
  assertSymlinkRejected(() => store.readIndex(), 'readIndex')
  assertSymlinkRejected(() => store.apply({changes: [{mode: 'create', path: 'relations/note.md', content: memoryFile('外来', '外来内容', '内容。')}]}), 'apply create')
  assertSymlinkRejected(() => store.apply({changes: [{mode: 'replace', path: 'relations/note.md', baseVersion: 'sha256:' + sha256Hex('outside'), content: memoryFile('外来', '外来内容', '内容。')}]}), 'apply replace')
  assertSymlinkRejected(() => store.deleteFile('relations/note.md'), 'deleteFile')
  assert.equal(readFileSync(join(outside, 'note.md'), 'utf8'), 'outside', 'the outside target is untouched')
  assert.equal(existsSync(join(outside, 'relations')), false, 'nothing was written next to the outside target')
})

test('a junction at the profile data directory cannot redirect memory reads or writes outside', t => {
  const {store, home, uuid} = setup(t)
  store.ensure()
  const profileDir = profileDataDirectory(uuid)
  const movedDir = profileDir + '-real'
  const outside = join(home, 'outside-profile')
  const outsideContent = memoryFile('兴趣与欲望', '外部内容', '## 当前认识\n\n外部内容。\n')
  mkdirSync(join(outside, 'memory'), {recursive: true})
  writeFileSync(join(outside, 'memory', 'interests.md'), outsideContent)
  // Replace profiles/<uuid> itself with a junction/symlink to another directory
  // whose memory/ child is a plain directory. The final root passes lstat, so
  // only checking the root would follow this link outside the profile.
  renameSync(profileDir, movedDir)
  symlinkSync(outside, profileDir, directoryLinkType)
  t.after(() => {
    try { removeDirectoryLink(profileDir) } catch { /* already gone */ }
    try { if (existsSync(movedDir) && !existsSync(profileDir)) renameSync(movedDir, profileDir) } catch { /* home cleanup removes both */ }
  })
  assertSymlinkRejected(() => store.list(), 'list')
  assertSymlinkRejected(() => store.read('interests.md'), 'read')
  assertSymlinkRejected(() => store.readIndex(), 'readIndex')
  assertSymlinkRejected(() => store.verify(), 'verify')
  assertSymlinkRejected(() => store.apply({changes: [{mode: 'create', path: 'relations/new.md', content: memoryFile('新文件', '新内容', '## 当前认识\n\n新内容。\n')}]}), 'apply create')
  assertSymlinkRejected(() => store.apply({changes: [{mode: 'replace', path: 'interests.md', baseVersion: 'sha256:' + sha256Hex(outsideContent), content: memoryFile('兴趣与欲望', '被改写', '## 当前认识\n\n被改写。\n')}]}), 'apply replace')
  assert.equal(readFileSync(join(outside, 'memory', 'interests.md'), 'utf8'), outsideContent, 'the outside memory file is untouched')
  assert.equal(existsSync(join(outside, 'memory', 'relations')), false, 'no directory was created through the junction')
  assert.equal(existsSync(join(outside, 'memory', 'MEMORY.md')), false, 'the derived index was not written outside')
})

test('external edits surface as conflicts and are only accepted by an explicit forced rebuild', t => {
  const {store} = setup(t)
  store.ensure()
  const interests = store.read('interests.md')
  const tampered = interests.content.replace('暂无记录。', '外部手写内容。')
  writeFileSync(join(store.root, 'interests.md'), tampered)
  const report = store.verify()
  assert.equal(report.ok, false)
  assert.equal(report.mismatches[0].path, 'interests.md')
  assert.throws(() => store.apply({changes: [{mode: 'replace', path: 'interests.md', baseVersion: interests.version, content: memoryFile('兴趣与欲望', '新的描述', '## 当前认识\n\n新内容。\n')}]}), error => error.code === 'conflict' && error.details.reason === 'external_change')
  assert.equal(readFileSync(join(store.root, 'interests.md'), 'utf8'), tampered, 'external change is preserved, not overwritten')
  assert.throws(() => store.rebuild(), error => error.code === 'conflict')
  const rebuilt = store.rebuild({force: true})
  assert.equal(rebuilt.repaired, 1)
  assert.equal(store.verify().ok, true)
  assert.match(store.read('interests.md').content, /外部手写内容/)
  // The external edit was in the body only; the generated index still reflects the saved description.
  assert.match(store.readIndex().content, /\[兴趣与欲望\]\(interests\.md\) — 暂无记录/)
})

test('archive, unarchive and delete manage files without auto-recreating roots or touching evidence', t => {
  const {store, context, remember} = setup(t)
  store.ensure()
  const quote = '请记住我的家庭在杭州，也在南京求学。'
  const relations = store.read('relations.md')
  const first = remember.remember({
    evidence: [{quote: '我的家庭在杭州'}],
    changes: [
      {mode: 'replace', path: 'relations.md', baseVersion: relations.version, content: memoryFile('社会关系', '家人与学校', '## 当前认识\n\n家人与学校。\n\n## 依据\n\n- 用户说“我的家庭在杭州”。[原话 #新1](explore-together-evidence:new:1)\n\n## 相关文件\n\n- [家庭](relations/family.md)\n- [学校](relations/school.md)\n')},
      {mode: 'create', path: 'relations/family.md', content: memoryFile('家庭', '家人住在杭州', '## 当前认识\n\n家人住在杭州。\n')},
      {mode: 'create', path: 'relations/school.md', content: memoryFile('学校', '在南京求学', '## 当前认识\n\n在南京求学。\n')},
    ],
  }, {session: 'session-files', message: {id: 'm1', text: quote, time: '2026-12-19T08:00:00.000Z'}})
  assert.equal(first.ok, true, first.message)
  assert.equal(first.evidenceIds.length, 1)
  const familyV = store.read('relations/family.md').version
  const beforeIndex = store.read('MEMORY.md').content
  // Archive one child: L1 unchanged, archive keeps relative layout and metadata.
  const archived = store.archive('relations/family.md')
  assert.equal(archived.ok, true)
  assert.equal(archived.archived[0].to, '.archive/relations/family.md')
  assert.equal(existsSync(join(store.root, 'relations/family.md')), false)
  assert.equal(existsSync(join(store.root, '.archive/relations/family.md')), true)
  assert.equal(store.read('MEMORY.md').content, beforeIndex)
  const listed = store.list({includeArchived: true})
  const archiveEntry = listed.find(entry => entry.path === '.archive/relations/family.md')
  assert.equal(archiveEntry.archived, true)
  assert.equal(archiveEntry.originalPath, 'relations/family.md')
  assert.equal(archiveEntry.name, '家庭')
  assert.equal(archiveEntry.description, '家人住在杭州')
  assert.equal(listed.some(entry => entry.archived && entry.path === 'relations/family.md'), false)
  assert.throws(() => store.read('.archive/relations/family.md'), error => error.code === 'archived')
  assert.match(store.read('.archive/relations/family.md', {allowArchived: true}).content, /家人住在杭州/)
  // Reading an active parent reports the archive status of its link.
  const parentRecall = context.recall({path: 'relations.md'})
  assert.equal(parentRecall.ok, true)
  assert.equal(parentRecall.links.find(link => link.path === 'relations/family.md').status, 'archived')
  assert.equal(parentRecall.links.find(link => link.path === 'relations/school.md').status, 'ok')
  // Archive a root file: its L1 description disappears, the class shows 暂无记录 and is not recreated.
  const interests = store.read('interests.md')
  store.apply({changes: [{mode: 'replace', path: 'interests.md', baseVersion: interests.version, content: memoryFile('兴趣与欲望', '非常喜欢编曲', '## 当前认识\n\n非常喜欢编曲。\n')}]})
  assert.match(context.l1(), /非常喜欢编曲/)
  const rootArchived = store.archive('interests.md')
  assert.equal(rootArchived.archived[0].to, '.archive/interests.md')
  assert.equal(existsSync(join(store.root, 'interests.md')), false)
  assert.doesNotMatch(context.l1(), /非常喜欢编曲/)
  assert.match(context.l1(), /\[兴趣与欲望\]\(interests\.md\) — 暂无记录/)
  assert.equal(store.ensure().created.length, 0)
  assert.equal(existsSync(join(store.root, 'interests.md')), false)
  // Unarchive restores the root and its description.
  const restored = store.unarchive('.archive/interests.md')
  assert.equal(restored.restored.to, 'interests.md')
  assert.equal(existsSync(join(store.root, 'interests.md')), true)
  assert.match(context.l1(), /非常喜欢编曲/)
  assert.equal(restored.index.content, context.l1())
  // Restore family: target free → moves back from archive.
  const familyRestored = store.unarchive('.archive/relations/family.md')
  assert.equal(familyRestored.restored.to, 'relations/family.md')
  assert.equal(existsSync(join(store.root, '.archive/relations/family.md')), false)
  assert.equal(store.read('relations/family.md').version, familyV)
  // Unarchive conflicts when the destination exists again, and an occupied archive slot
  // gives the next archived copy a versioned name.
  mkdirSync(join(store.root, '.archive/relations'), {recursive: true})
  writeFileSync(join(store.root, '.archive/relations/family.md'), 'older archived copy')
  assert.throws(() => store.unarchive('.archive/relations/family.md'), error => error.code === 'conflict')
  const secondArchive = store.archive('relations/family.md')
  assert.match(secondArchive.archived[0].to, /^\.archive\/relations\/family@\d{8}T\d{9}Z\.md$/)
  assert.equal(store.list({includeArchived: true}).filter(entry => entry.archived && entry.originalPath === 'relations/family.md').length, 2)
  // Unarchiving the versioned copy restores the original path when it is free.
  const versionedRestore = store.unarchive(secondArchive.archived[0].to)
  assert.equal(versionedRestore.restored.to, 'relations/family.md')
  assert.equal(existsSync(join(store.root, '.archive/relations/family.md')), true, 'the older manual archive copy stays')
  assert.equal(existsSync(join(store.root, 'relations/family.md')), true)
})

test('delete file / subtree / archived file and evidence retention', t => {
  const {store, remember} = setup(t)
  store.ensure()
  const quote = '请记住：我完成了第一版剪辑。'
  const created = remember.remember({
    evidence: [{quote: '我完成了第一版剪辑'}],
    changes: [
      {mode: 'replace', path: 'activities.md', baseVersion: store.read('activities.md').version, content: memoryFile('活动与作品', '海边短片剪辑中', '## 当前认识\n\n正在剪短片。\n\n## 依据\n\n- [原话 #新1](explore-together-evidence:new:1)\n')},
      {mode: 'create', path: 'projects/temp/t.md', content: memoryFile('临时', '临时文件', '## 内容\n\n临时内容。\n')},
      {mode: 'create', path: 'projects/work/a.md', content: memoryFile('甲', '甲文件', '## 内容\n\n甲内容。\n')},
      {mode: 'create', path: 'projects/work/sub/b.md', content: memoryFile('乙', '乙文件', '## 内容\n\n乙内容。\n')},
    ],
  }, {session: 'session-delete', message: {id: 'm-delete', text: quote, time: '2026-12-19T08:00:00.000Z'}})
  assert.equal(created.ok, true, created.message)
  const evidenceId = created.evidenceIds[0]
  const deletedTree = store.deleteFile('projects/work')
  assert.equal(deletedTree.ok, true)
  assert.deepEqual([...deletedTree.deleted].sort(), ['projects/work/a.md', 'projects/work/sub/b.md'])
  assert.equal(existsSync(join(store.root, 'projects/work/a.md')), false)
  assert.equal(existsSync(join(store.root, 'projects/work/sub/b.md')), false)
  assert.equal(existsSync(join(store.root, 'projects/work')), false)
  const deletedOne = store.deleteFile('projects/temp/t.md')
  assert.deepEqual(deletedOne.deleted, ['projects/temp/t.md'])
  // Evidence survives file deletion (deleting files never deletes quotes).
  assert.equal(store.evidence(evidenceId).quote, '我完成了第一版剪辑')
  // Deleting a root removes it permanently and is not auto-recreated by ensure/L1.
  const historyDeleted = store.deleteFile('history.md')
  assert.deepEqual(historyDeleted.deleted, ['history.md'])
  assert.equal(existsSync(join(store.root, 'history.md')), false)
  assert.equal(store.ensure().created.length, 0)
  assert.equal(existsSync(join(store.root, 'history.md')), false)
  assert.match(store.read('MEMORY.md').content, /\[个人经历\]\(history\.md\) — 暂无记录/)
  // archive then delete an archived file explicitly
  store.archive('relations.md')
  const archivedPath = store.list({includeArchived: true}).find(entry => entry.archived && entry.originalPath === 'relations.md').path
  const deletedArchived = store.deleteFile(archivedPath)
  assert.equal(deletedArchived.ok, true)
  assert.equal(existsSync(join(store.root, archivedPath)), false)
  assert.throws(() => store.deleteFile('MEMORY.md'), error => error.code === 'protected_path')
  assert.throws(() => store.deleteFile('relations/missing'), error => error.code === 'not_found')
  assert.throws(() => store.deleteFile('../escape'), error => error.code === 'invalid_path')
})

test('crash journal rolls back uncommitted edits and rolls forward committed ones on next open', t => {
  const {store, uuid, profile} = setup(t)
  store.ensure()
  const original = readFileSync(join(store.root, 'interests.md'), 'utf8')
  const newContent = formatMemoryFile({name: '兴趣与欲望', description: '提交到一半崩溃', updated: '2026-12-20T00:00:00.000Z', body: '## 当前认识\n\n半成品。\n'})
  // 1) Uncommitted journal: files were partially applied, DB has no committed fm_ops.
  const opId = 'op_crash_uncommitted'
  const journal1 = join(store.journalRoot, opId)
  mkdirSync(join(journal1, 'files'), {recursive: true})
  writeFileSync(join(journal1, 'files', 'old-0.bin'), original)
  writeFileSync(join(journal1, 'files', 'new-0.bin'), newContent)
  writeFileSync(join(journal1, 'manifest.json'), JSON.stringify({version: 1, opId, profile: uuid, profileId: profile.id, time: '2026-12-20T00:00:00.000Z', state: 'prepared', writes: [{path: 'interests.md', before: 'old-0.bin', after: 'new-0.bin', beforeSha: sha256Hex(original), afterSha: sha256Hex(newContent)}], deletes: []}))
  writeFileSync(join(store.root, 'interests.md'), newContent.slice(0, 20)) // half-written new content
  const recovered1 = store.ensure().recovered
  assert.equal(recovered1[0].outcome, 'rolled_back')
  assert.equal(readFileSync(join(store.root, 'interests.md'), 'utf8'), original)
  assert.equal(existsSync(journal1), false)
  assert.equal(store.verify().ok, true)
  // 2) Committed journal: fm_ops has the commit but the filesystem still shows old content.
  const opId2 = 'op_crash_committed'
  const committedContent = formatMemoryFile({name: '兴趣与欲望', description: '已提交待前滚', updated: '2026-12-20T00:00:00.000Z', body: '## 当前认识\n\n前滚内容。\n'})
  const journal2 = join(store.journalRoot, opId2)
  mkdirSync(join(journal2, 'files'), {recursive: true})
  writeFileSync(join(journal2, 'files', 'old-0.bin'), original)
  writeFileSync(join(journal2, 'files', 'new-0.bin'), committedContent)
  writeFileSync(join(journal2, 'manifest.json'), JSON.stringify({version: 1, opId: opId2, profile: uuid, profileId: profile.id, time: '2026-12-20T00:00:00.000Z', state: 'prepared', writes: [{path: 'interests.md', before: 'old-0.bin', after: 'new-0.bin', beforeSha: sha256Hex(original), afterSha: sha256Hex(committedContent)}], deletes: []}))
  store._insertOp(opId2, '2026-12-20T00:00:00.000Z', {action: 'replace', path: 'interests.md', beforeSha: sha256Hex(original), afterSha: sha256Hex(committedContent)})
  const recovered2 = store.ensure().recovered
  assert.equal(recovered2[0].outcome, 'rolled_forward')
  assert.equal(readFileSync(join(store.root, 'interests.md'), 'utf8'), committedContent)
  assert.equal(existsSync(journal2), false)
  assert.equal(store.verify().ok, true)
  assert.match(store.readIndex().content, /已提交待前滚/)
})

test('archived activity events stay reported when their evidence is deleted', t => {
  const {store, context, remember} = setup(t)
  store.ensure()
  const quote = '请记住：我刚完成了第一版剪辑。'
  const created = remember.remember({
    evidence: [{quote: '我刚完成了第一版剪辑'}], changes: [],
    activity: {title: '海边短片', progress: '完成了第一版剪辑', question: '是否补拍夜景'},
  }, {session: 's-arch-act', message: {id: 'm-arch-act', text: quote, time: '2026-12-19T09:00:00.000Z'}})
  assert.equal(created.ok, true, created.message)
  const evidenceId = created.evidenceIds[0]
  const eventPath = created.activity.path
  const archivedPath = '.archive/' + eventPath
  // Active activity events store evidence IDs in front matter (not Markdown links) and are reported.
  assert.deepEqual(store.referencesToEvidence(evidenceId), [eventPath])
  const archived = store.archive(eventPath)
  assert.equal(archived.ok, true)
  assert.equal(archived.archived[0].to, archivedPath)
  assert.equal(existsSync(join(store.root, archivedPath)), true)
  // A second archived copy with the versioned @timestamp file name must be recognised too.
  const versionedPath = archivedPath.replace(/\.md$/, '@20261220T000000000Z.md')
  copyFileSync(join(store.root, archivedPath), join(store.root, versionedPath))
  // ensure() / index checks after archiving must keep seeing both archived copies as activity events.
  store.ensure()
  assert.deepEqual(store.verify(), {ok: true, mismatches: [], untracked: [], missing: [], indexStale: false})
  assert.deepEqual(store.referencesToEvidence(evidenceId), [])
  assert.deepEqual([...store.referencesToEvidence(evidenceId, {includeArchived: true})].sort(), [archivedPath, versionedPath].sort())
  // Archive listing and explicit archive reads still carry activity metadata (original path restored first).
  const entries = store.list({includeArchived: true}).filter(entry => entry.archived)
  for (const path of [archivedPath, versionedPath]) {
    const entry = entries.find(item => item.path === path)
    assert.ok(entry, `archived entry missing: ${path}`)
    assert.equal(entry.originalPath, eventPath)
    assert.equal(entry.activityId, created.activity.activityId)
    assert.equal(entry.eventId, created.activity.eventId)
    assert.equal(entry.title, '海边短片')
    assert.equal(entry.name, '海边短片')
    assert.equal(entry.description, '完成了第一版剪辑')
  }
  const readArchived = store.read(archivedPath, {allowArchived: true})
  assert.equal(readArchived.archived, true)
  assert.equal(readArchived.originalPath, eventPath)
  assert.equal(readArchived.activity.activityId, created.activity.activityId)
  assert.equal(readArchived.activity.progress, '完成了第一版剪辑')
  assert.equal(readArchived.name, '海边短片')
  // Explicit archive search (settings/management) still indexes the activity event's fields.
  assert.ok(context.search('剪辑', {includeArchived: true}).hits.some(hit => hit.path === archivedPath && hit.archived === true))
  // Deleting the quoted evidence reports both archived activity event files in the result and audit detail.
  const deleted = store.deleteEvidence(evidenceId)
  assert.equal(deleted.deleted, true)
  assert.deepEqual(deleted.affected, [])
  assert.deepEqual([...deleted.archivedAffected].sort(), [archivedPath, versionedPath].sort())
  assert.equal(store.evidence(evidenceId), null)
  const deletionAudit = store.audit().find(row => row.action === 'delete_evidence')
  assert.deepEqual(deletionAudit.evidenceIds, [evidenceId])
  assert.deepEqual(deletionAudit.detail.affected, [])
  assert.deepEqual([...deletionAudit.detail.archivedAffected].sort(), [archivedPath, versionedPath].sort())
  // Archived files are not rewritten; explicit reads flag the deleted evidence.
  const raw = readFileSync(join(store.root, archivedPath), 'utf8')
  assert.match(raw, /完成了第一版剪辑/)
  assert.deepEqual(context.annotate(archivedPath).invalidEvidenceRefs, [evidenceId])
  assert.deepEqual(context.annotate(versionedPath).invalidEvidenceRefs, [evidenceId])
})
