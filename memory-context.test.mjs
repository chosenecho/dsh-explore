import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from './store.mjs'
import { createProfile } from './profiles.mjs'
import { MemoryStore, formatMemoryFile } from './memory-files.mjs'
import { MemoryContext } from './memory-context.mjs'
import { MemoryRemember } from './memory-remember.mjs'
import { evidenceLabelMatches, extractEvidenceRefs, normalizeEvidenceLabel } from './memory-links.mjs'

const memoryFile = (name, description, body) => [
  '---', `name: ${JSON.stringify(name)}`, `description: ${JSON.stringify(description)}`,
  'updated: 1999-01-01T00:00:00.000Z', '---', '', body, '',
].join('\n')

function setup(t, options = {}) {
  const home = mkdtempSync(join(tmpdir(), 'explore-together-fm-context-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const disposers = []
  const db = connect({on(event, handler) { if (event === 'dispose') disposers.push(handler) }})
  const profile = createProfile(db, '召回测试')
  const uuid = db.prepare('SELECT uuid FROM profiles WHERE id=?').get(profile.id).uuid
  const store = new MemoryStore(db, profile, {now: () => new Date('2026-12-20T00:00:00.000Z')})
  const context = new MemoryContext(store)
  const remember = new MemoryRemember(store)
  t.after(() => {
    for (const dispose of disposers.reverse()) { try { dispose() } catch {} }
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    rmSync(home, {recursive: true, force: true})
  })
  return {home, db, profile, uuid, store, context, remember, ...options}
}

const SESSION = 's-context'
const MESSAGE_TEXT = '我喜欢编曲，也喜欢摄影。家人住在杭州。请记住这些。'
const MESSAGE_TIME = '2026-12-19T08:30:00.000Z'

function seedMemory(store, remember) {
  store.ensure()
  const interests = memoryFile('兴趣与欲望', '喜欢音乐与编程', [
    '## 当前认识', '', '用户用Python写脚本，也喜欢摄影和编曲，最近开始学编曲。', '',
    '## 依据', '',
    '- 用户说“我喜欢编曲”。[原话 #新1](explore-together-evidence:new:1)',
    '- 用户说“也喜欢摄影”。[原话 #新2](explore-together-evidence:new:2)', '',
    '## 相关文件', '',
    '- [家庭与亲密关系](relations/family.md) — 家人',
    '- [学校](relations/school.md) — 学校',
    '- [外部链接](https://example.com/none) — 外链',
    '- [索引](MEMORY.md) — 自动索引', '',
  ].join('\n'))
  const family = memoryFile('家庭与亲密关系', '家人住在杭州', '## 当前认识\n\n家人住在杭州，喜欢一起吃饭。\n\n## 依据\n\n- 用户说“家人住在杭州”。[原话 #新3](explore-together-evidence:new:3)\n')
  const school = memoryFile('学校', '在求是园求学', '## 当前认识\n\n在求是园求学，主修计算机。\n')
  return remember.remember({
    evidence: [{quote: '我喜欢编曲'}, {quote: '也喜欢摄影'}, {quote: '家人住在杭州'}],
    changes: [
      {mode: 'replace', path: 'interests.md', baseVersion: store.read('interests.md').version, content: interests},
      {mode: 'create', path: 'relations/family.md', content: family},
      {mode: 'create', path: 'relations/school.md', content: school},
    ],
  }, {session: SESSION, message: {id: 'msg-context-1', text: MESSAGE_TEXT, time: MESSAGE_TIME}})
}

test('L1 is only MEMORY.md; recall returns body, links and per-quote citations; paths are validated', t => {
  const {store, context, remember} = setup(t)
  const seeded = seedMemory(store, remember)
  assert.equal(seeded.ok, true, seeded.message)
  const [id1, id2, id3] = seeded.evidenceIds

  const l1 = context.l1()
  assert.equal(l1, store.read('MEMORY.md').content)
  assert.equal(l1, store.readIndex().content)
  assert.equal(context.l1({sync: false}), l1)
  assert.match(l1, /喜欢音乐与编程/)
  // Child files (relations/family.md, relations/school.md) are never part of L1;
  // only the nine root descriptions are.
  for (const childOnly of ['家人住在杭州', '在求是园求学']) assert.ok(!l1.includes(childOnly), `L1 leaked a child file summary: ${childOnly}`)
  for (const bodyOnly of ['用Python写脚本', '最近开始学编曲', '主修计算机', '喜欢一起吃饭']) assert.ok(!l1.includes(bodyOnly), `L1 leaked body text: ${bodyOnly}`)
  assert.ok([...l1].length <= 1200)

  const read = context.recall({path: 'interests.md'})
  assert.equal(read.ok, true)
  assert.equal(read.path, 'interests.md')
  assert.equal(read.kind, 'root')
  assert.equal(read.version, store.read('interests.md').version)
  assert.match(read.content, /用Python写脚本/)
  assert.equal(read.offset, 0)
  assert.equal(read.end, [...read.content].length)
  assert.equal(read.length, [...read.content].length)
  assert.equal(read.truncated, false)
  assert.equal('next' in read, false)
  assert.equal(read.name, '兴趣与欲望')
  assert.equal(read.description, '喜欢音乐与编程')
  assert.equal(read.updated, '2026-12-20T00:00:00.000Z')
  const link = target => read.links.find(item => item.target === target)
  assert.deepEqual({kind: link('relations/family.md').kind, path: link('relations/family.md').path, status: link('relations/family.md').status}, {kind: 'relative', path: 'relations/family.md', status: 'ok'})
  assert.equal(link('relations/school.md').status, 'ok')
  assert.equal(link('MEMORY.md').status, 'ok')
  assert.equal(link('https://example.com/none').kind, 'external')
  assert.equal(link('https://example.com/none').status, 'external')
  const evidenceLinks = read.links.filter(item => item.kind === 'evidence')
  assert.equal(evidenceLinks.length, 2)
  assert.deepEqual(evidenceLinks.map(item => item.id), [id1, id2])
  assert.ok(evidenceLinks.every(item => item.valid === true && item.status === 'ok'))
  assert.deepEqual(read.citations.map(item => item.id), [id1, id2])
  assert.deepEqual(read.citations.map(item => item.quote), ['我喜欢编曲', '也喜欢摄影'])
  assert.deepEqual(read.citations.map(item => item.time), [MESSAGE_TIME, MESSAGE_TIME])
  assert.equal(read.citations[0].label, `原话 #${id1}`)
  assert.deepEqual(read.invalidEvidenceRefs, [])

  // Children are opened explicitly and carry their own citations; no body is auto-included.
  const family = context.recall({path: 'relations/family.md'})
  assert.equal(family.ok, true)
  assert.equal(family.kind, 'child')
  assert.deepEqual(family.citations.map(item => item.id), [id3])
  assert.equal(family.citations[0].quote, '家人住在杭州')
  assert.deepEqual(family.invalidEvidenceRefs, [])
  // The family file has no relative file links; its only link is the evidence citation itself.
  assert.ok(family.links.every(item => item.kind === 'evidence'))
  assert.deepEqual(family.links.map(item => ({id: item.id, valid: item.valid, status: item.status})), [{id: id3, valid: true, status: 'ok'}])

  // MEMORY.md can be read explicitly, by path or with no arguments.
  const index = context.recall({path: 'MEMORY.md'})
  assert.equal(index.ok, true)
  assert.equal(index.kind, 'index')
  assert.equal(index.content, l1)
  assert.equal(index.links.find(item => item.path === 'material.md').status, 'ok')
  assert.deepEqual(index.citations, [])
  assert.equal(context.recall({}).content, l1)

  // Directory listing helps finding event/child paths without reading bodies.
  const directory = context.recall({path: 'relations'})
  assert.equal(directory.ok, true)
  assert.equal(directory.directory, true)
  assert.deepEqual(directory.entries.map(item => item.path), ['relations/family.md', 'relations/school.md'])
  assert.equal(context.recall({path: 'relations/'}).directory, true)

  // Structured errors, never throws for these inputs.
  assert.equal(context.recall({path: '.archive/interests.md'}).error, 'archived')
  assert.equal(context.recall({path: '.archive/relations'}).error, 'archived')
  assert.equal(context.recall({path: '../profiles.sqlite'}).error, 'invalid_path')
  assert.equal(context.recall({path: 'relations/../interests.md'}).error, 'invalid_path')
  assert.equal(context.recall({path: 'relations/missing.md'}).error, 'not_found')
  assert.equal(context.recall({path: 'relations'}).ok, true)
  assert.equal(context.recall({path: 'nope'}).error, 'not_found')
  assert.equal(context.recall({path: 'interests.md', query: 'Python'}).error, 'invalid_request')
  assert.equal(context.recall({query: '   '}).error, 'invalid_request')
  assert.equal(context.recall({query: 'x'.repeat(300)}).error, 'invalid_request')
  assert.equal(context.recall({cursor: 'not-a-valid-cursor'}).error, 'invalid_cursor')

  // archive the school child and check link status + archive exclusion
  const archived = store.archive('relations/school.md')
  assert.equal(archived.archived[0].to, '.archive/relations/school.md')
  // annotate can read an archived file explicitly (settings/management view).
  const annotated = context.annotate('.archive/relations/school.md')
  assert.ok(Array.isArray(annotated.links))
  assert.ok(Array.isArray(annotated.citations))
  assert.ok(Array.isArray(annotated.invalidEvidenceRefs))
  assert.match(store.read('.archive/relations/school.md', {allowArchived: true}).content, /求是园/)
  const readArchivedLink = context.recall({path: 'interests.md'})
  assert.equal(readArchivedLink.links.find(item => item.path === 'relations/school.md').status, 'archived')
  assert.equal(readArchivedLink.links.find(item => item.path === 'relations/school.md').archived, true)
  assert.equal(readArchivedLink.links.find(item => item.path === 'relations/family.md').status, 'ok')
  // Archived child is no longer readable by default recall nor returned by default search.
  assert.equal(context.recall({path: 'relations/school.md'}).error, 'not_found')
  assert.equal(context.recall({query: '求是园'}).hits.length, 0)
  const explicit = context.search('求是园', {includeArchived: true})
  assert.equal(explicit.hits.length, 1)
  assert.equal(explicit.hits[0].path, '.archive/relations/school.md')
  assert.equal(explicit.hits[0].archived, true)
  assert.equal(explicit.hits[0].originalPath, 'relations/school.md')
  // Archive a root: L1 loses the description, default search/recall stop returning it.
  const rootArchived = store.archive('interests.md')
  assert.equal(rootArchived.archived[0].to, '.archive/interests.md')
  const l1Without = context.l1()
  assert.ok(!l1Without.includes('喜欢音乐与编程'))
  assert.match(l1Without, /\[兴趣与欲望\]\(interests\.md\) — 暂无记录/)
  assert.equal(context.recall({path: 'interests.md'}).error, 'not_found')
  assert.equal(context.recall({query: 'Python'}).hits.length, 0)
  const archivedHits = context.search('Python', {includeArchived: true})
  assert.ok(archivedHits.hits.some(hit => hit.path === '.archive/interests.md' && hit.archived === true))
  // Unarchive restores everything.
  const restored = store.unarchive('.archive/interests.md')
  assert.equal(restored.restored.to, 'interests.md')
  assert.match(context.l1(), /喜欢音乐与编程/)
  assert.ok(context.recall({query: 'Python'}).hits.some(hit => hit.path === 'interests.md'))
})

test('local lexical search: Latin words inside Chinese, single/double Han terms, descriptions and link labels', t => {
  const {store, context} = setup(t)
  store.ensure()
  const relations = store.read('relations.md')
  const created = store.apply({changes: [
    {mode: 'replace', path: 'interests.md', baseVersion: store.read('interests.md').version, content: memoryFile('兴趣与欲望', '喜欢音乐与编程', '## 当前认识\n\n最近开始用Python写编曲脚本，也喜欢摄影。\n\n## 相关文件\n\n- [家庭与亲密关系](relations/family.md) — 家人\n')},
    {mode: 'create', path: 'relations/family.md', content: memoryFile('家庭与亲密关系', '家人住在杭州', '## 当前认识\n\n家人住在杭州，喜欢一起吃饭。\n')},
    {mode: 'create', path: 'relations/school.md', content: memoryFile('学校', '在求是园求学', '## 当前认识\n\n在求是园求学。\n')},
  ]})
  assert.equal(created.ok, true)
  void relations
  const paths = query => context.recall({query}).hits.map(hit => hit.path)
  const python = context.recall({query: 'Python'})
  assert.equal(python.ok, true)
  assert.equal(python.hits[0].path, 'interests.md')
  assert.match(python.hits[0].snippet, /Python/)
  assert.equal(python.hits[0].archived, false)
  assert.equal(python.hits[0].name, '兴趣与欲望')
  assert.equal(python.hits[0].description, '喜欢音乐与编程')
  assert.equal(python.hits[0].version, store.read('interests.md').version)
  assert.ok(python.hits[0].links.some(item => item.path === 'relations/family.md' && item.status === 'ok'))
  assert.ok(paths('python').includes('interests.md'), 'case-insensitive Latin word')
  assert.ok(paths('PYTHON').includes('interests.md'))
  assert.ok(paths('编曲').includes('interests.md'))
  assert.ok(paths('脚本').includes('interests.md'))
  assert.ok(paths('用Python写').includes('interests.md'), 'mixed query tokens')
  assert.ok(paths('用Python写编曲脚本').includes('interests.md'), 'whole mixed phrase')
  // Multi-token queries that match every token but contain no contiguous full phrase
  // must still return a hit with a snippet (regression: snippet lookup lost token sets).
  for (const query of ['Python脚本', 'Python 脚本', '用 Python 写', '音乐 编程']) {
    const multi = context.recall({query})
    assert.equal(multi.ok, true, query)
    const hit = multi.hits.find(item => item.path === 'interests.md')
    assert.ok(hit, `multi-token non-phrase query should hit: ${query}`)
    assert.equal(typeof hit.snippet, 'string')
    assert.ok(hit.snippet.length > 0, query)
  }
  assert.ok(paths('摄影').includes('interests.md'))
  assert.ok(paths('摄').includes('interests.md'), 'single Han character')
  assert.ok(paths('编程').includes('interests.md'), 'description is indexed even when absent from the body')
  assert.ok(paths('亲密关系').includes('interests.md'), 'link labels are indexed')
  assert.ok(paths('亲密关系').includes('relations/family.md'), 'name is indexed')
  assert.deepEqual(paths('求是园'), ['relations/school.md'])
  assert.deepEqual(context.recall({query: '不存在的词汇xyz'}).hits, [])
  assert.equal(context.recall({query: '不存在的词汇xyz'}).total, 0)
  assert.equal('next' in context.recall({query: '不存在的词汇xyz'}), false)
  // Full-width / upper-case Latin is normalised (NFKC + lower-case).
  assert.ok(paths('Ｐｙｔｈｏｎ').includes('interests.md'))
  // Search must not return the generated MEMORY.md as a separate hit.
  const all = context.search('兴趣', {includeArchived: true, limit: 50})
  assert.ok(all.hits.every(hit => hit.path !== 'MEMORY.md'))
  // A renamed/updated file no longer matches old content and the new description updates.
  const v = store.read('interests.md').version
  store.apply({changes: [{mode: 'replace', path: 'interests.md', baseVersion: v, content: memoryFile('兴趣与欲望', '改学吉他', '## 当前认识\n\n改学吉他了，不再写脚本。\n')}]})
  assert.equal(context.recall({query: 'Python'}).hits.length, 0)
  assert.ok(paths('吉他').includes('interests.md'))
  assert.ok(paths('改学吉他').includes('interests.md'))
})

test('read pagination by Unicode code point with cursors bound to profile, target and version', t => {
  const {store, context, db} = setup(t)
  store.ensure()
  const body = `## 当前认识\n\n${'甲'.repeat(2500)}${'乙'.repeat(2500)}\n\n结束。\n`
  const created = store.apply({changes: [{mode: 'create', path: 'history/long.md', content: memoryFile('长经历', '很长的经历记录', body)}]})
  assert.equal(created.ok, true)
  const full = store.read('history/long.md').content
  const chars = [...full]
  assert.ok(chars.length > 4800)
  const first = context.recall({path: 'history/long.md'})
  assert.equal(first.ok, true)
  assert.equal(first.truncated, true)
  assert.equal(first.offset, 0)
  assert.equal(first.end, 2400)
  assert.equal(first.length, chars.length)
  assert.equal(first.content, chars.slice(0, 2400).join(''))
  assert.equal(typeof first.next, 'string')
  const second = context.recall({cursor: first.next})
  assert.equal(second.ok, true)
  assert.equal(second.offset, 2400)
  assert.equal(second.content, chars.slice(2400, 4800).join(''))
  assert.equal(second.truncated, true)
  assert.equal(typeof second.next, 'string')
  // A cursor may be combined with the matching path, but not a different one.
  const secondByPath = context.recall({path: 'history/long.md', cursor: first.next})
  assert.equal(secondByPath.content, second.content)
  const third = context.recall({cursor: second.next})
  assert.equal(third.ok, true)
  assert.equal(third.offset, 4800)
  assert.equal(third.content, chars.slice(4800).join(''))
  assert.equal(third.truncated, false)
  assert.equal('next' in third, false)
  assert.equal(first.content + second.content + third.content, full, 'pages concatenate to the complete file without gaps or duplicates')
  assert.equal([...secondByPath.content].length, 2400)

  assert.equal(context.recall({cursor: first.next, path: 'interests.md'}).error, 'invalid_cursor')
  assert.equal(context.recall({cursor: first.next, query: 'Python'}).error, 'invalid_request')
  assert.equal(context.recall({cursor: '%%%not-a-cursor%%%'}).error, 'invalid_cursor')
  // Cursors are bound to the profile: another profile cannot consume them.
  const otherProfile = createProfile(db, '另一个档案')
  const otherStore = new MemoryStore(db, otherProfile)
  const otherContext = new MemoryContext(otherStore)
  otherStore.ensure()
  assert.equal(otherContext.recall({cursor: first.next}).error, 'invalid_cursor')
  // Changing the file invalidates outstanding cursors with `stale`.
  const version = store.read('history/long.md').version
  const replaced = store.apply({changes: [{mode: 'replace', path: 'history/long.md', baseVersion: version, content: memoryFile('长经历', '很长的经历记录', '## 当前认识\n\n改短了。\n')}]})
  assert.equal(replaced.ok, true)
  const stale = context.recall({cursor: first.next})
  assert.equal(stale.ok, false)
  assert.equal(stale.error, 'stale')
  // Fresh read after the change starts from offset 0 and is not truncated.
  const fresh = context.recall({path: 'history/long.md'})
  assert.equal(fresh.ok, true)
  assert.equal(fresh.offset, 0)
  assert.equal(fresh.truncated, false)
  assert.equal(fresh.version, store.read('history/long.md').version)
  assert.match(fresh.content, /改短了/)
})

test('search pagination cursors are bound to query and snapshot revision', t => {
  const {store, context} = setup(t)
  store.ensure()
  const small = new MemoryContext(store, {searchPageSize: 2})
  for (const name of ['a', 'b', 'c']) {
    const created = store.apply({changes: [{mode: 'create', path: `notes/${name}.md`, content: memoryFile(`笔记${name}`, '共享词记录', '## 内容\n\n这里都提到共享检索词。\n')}]})
    assert.equal(created.ok, true)
  }
  const page1 = small.recall({query: '共享检索词'})
  assert.equal(page1.ok, true)
  assert.equal(page1.total, 3)
  assert.equal(page1.hits.length, 2)
  assert.equal(page1.offset, 0)
  assert.equal(typeof page1.next, 'string')
  const page2 = small.recall({cursor: page1.next})
  assert.equal(page2.ok, true)
  assert.equal(page2.total, 3)
  assert.equal(page2.hits.length, 1)
  assert.equal(page2.offset, 2)
  assert.equal('next' in page2, false)
  assert.deepEqual([...page1.hits, ...page2.hits].map(hit => hit.path).sort(), ['notes/a.md', 'notes/b.md', 'notes/c.md'])
  assert.equal(small.recall({cursor: page1.next, query: '别的词'}).error, 'invalid_cursor')
  assert.equal(small.recall({cursor: page1.next, query: '共享检索词'}).hits.length, 1)
  assert.equal(small.recall({cursor: page1.next, path: 'notes/a.md'}).error, 'invalid_request')
  assert.equal(context.recall({cursor: page1.next, path: 'notes/a.md'}).error, 'invalid_request')
  // Changing the snapshot invalidates the search cursor.
  const moved = store.read('notes/a.md')
  store.apply({changes: [{mode: 'replace', path: 'notes/a.md', baseVersion: moved.version, content: memoryFile('笔记a', '共享词记录', '## 内容\n\n这里不再有那个词。\n')}]})
  const stale = small.recall({cursor: page1.next})
  assert.equal(stale.ok, false)
  assert.equal(stale.error, 'stale')
  assert.equal(small.recall({query: '共享检索词'}).total, 2)
  void context
})

test('deleting an evidence quote keeps file text intact but marks every reference invalid', t => {
  const {store, context, remember} = setup(t)
  store.ensure()
  const text = '请记住：我喜欢编曲，也喜欢摄影。'
  const content = memoryFile('兴趣与欲望', '喜欢编曲与摄影', '## 当前认识\n\n用户喜欢编曲，也喜欢摄影。\n\n## 依据\n\n- 用户说“我喜欢编曲”。[原话 #新1](explore-together-evidence:new:1)\n- 用户说“也喜欢摄影”。[原话 #新2](explore-together-evidence:new:2)\n')
  const created = remember.remember({evidence: [{quote: '我喜欢编曲'}, {quote: '也喜欢摄影'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion: store.read('interests.md').version, content}]}, {session: SESSION, message: {id: 'm-delete-evidence', text, time: MESSAGE_TIME}})
  assert.equal(created.ok, true, created.message)
  const [id1, id2] = created.evidenceIds
  const before = store.read('interests.md')
  const deleted = store.deleteEvidence(id1)
  assert.equal(deleted.deleted, true)
  assert.equal(deleted.id, id1)
  assert.deepEqual(deleted.affected, ['interests.md'])
  assert.deepEqual(deleted.archivedAffected, [])
  assert.equal(store.evidence(id1), null)
  // File text is not rewritten when evidence is deleted.
  assert.equal(store.read('interests.md').content, before.content)
  assert.equal(store.read('interests.md').version, before.version)
  assert.equal(store.read('interests.md').content.includes(`[原话 #${id1}](explore-together-evidence:${id1})`), true)
  const recall = context.recall({path: 'interests.md'})
  assert.equal(recall.ok, true)
  assert.deepEqual(recall.invalidEvidenceRefs, [id1])
  assert.deepEqual(recall.citations.map(item => item.id), [id2])
  assert.equal(recall.citations[0].quote, '也喜欢摄影')
  assert.equal(recall.links.find(item => item.kind === 'evidence' && item.id === id1).valid, false)
  assert.equal(recall.links.find(item => item.kind === 'evidence' && item.id === id1).status, 'invalid')
  assert.equal(recall.links.find(item => item.kind === 'evidence' && item.id === id2).valid, true)
  // annotate reports the same invalidation.
  assert.deepEqual(context.annotate('interests.md').invalidEvidenceRefs, [id1])
  // Deleting again or deleting a foreign id is a no-op.
  assert.equal(store.deleteEvidence(id1).deleted, false)
  assert.equal(store.deleteEvidence(999999).deleted, false)
  // A new write can no longer reference the deleted quote until the passage is rewritten.
  const rewrite = store.read('interests.md')
  const withDeleted = memoryFile('兴趣与欲望', '喜欢编曲与摄影', `## 依据\n\n- 用户说“我喜欢编曲”。[原话 #${id1}](explore-together-evidence:${id1})\n`)
  assert.throws(() => store.apply({changes: [{mode: 'replace', path: 'interests.md', baseVersion: rewrite.version, content: withDeleted}]}), error => error.code === 'invalid_evidence_ref')
  assert.equal(store.read('interests.md').version, rewrite.version)
  const cleaned = memoryFile('兴趣与欲望', '喜欢编曲与摄影', `## 依据\n\n- 用户说“也喜欢摄影”。[原话 #${id2}](explore-together-evidence:${id2})\n`)
  assert.equal(store.apply({changes: [{mode: 'replace', path: 'interests.md', baseVersion: rewrite.version, content: cleaned}]}).ok, true)
  assert.deepEqual(context.recall({path: 'interests.md'}).invalidEvidenceRefs, [])
})

test('local search ignores legacy memory_terms / notes rows and reads only memory files', t => {
  const {store, context, db, profile} = setup(t)
  store.ensure()
  db.prepare('INSERT INTO memory_records(profile,kind,claim,subject) VALUES(?,?,?,?)').run(profile.id, 'fact', '旧记忆Python脚本', 'user')
  const recordId = db.prepare('SELECT last_insert_rowid() AS id').get().id
  db.prepare('INSERT INTO memory_terms(profile,term,record) VALUES(?,?,?)').run(profile.id, 'python', recordId)
  db.prepare('INSERT INTO notes(profile,space,topic,quote,time,source) VALUES(?,?,?,?,?,?)').run(profile.id, 'C:/work', '原话', '旧原话Python脚本', '2026-01-01T00:00:00.000Z', 'legacy')
  assert.equal(context.recall({query: 'Python'}).hits.length, 0)
  assert.ok(!context.l1().includes('Python'))
  const replaced = store.apply({changes: [{mode: 'replace', path: 'interests.md', baseVersion: store.read('interests.md').version, content: memoryFile('兴趣与欲望', '喜欢编程', '## 当前认识\n\n用Python写脚本。\n')}]})
  assert.equal(replaced.ok, true)
  const hits = context.recall({query: 'Python'}).hits
  assert.equal(hits.length, 1)
  assert.equal(hits[0].path, 'interests.md')
  assert.match(hits[0].snippet, /Python/)
  // Legacy rows are untouched; the new term cache is separate (fm_terms).
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM memory_terms WHERE term=?').get('python').n, 1)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notes').get().n, 1)
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM fm_terms WHERE profile=? AND term=?').get(profile.id, 'w:python').n > 0)
})

test('malformed or misleading evidence references are flagged on read; pure helpers enforce canonical labels', t => {
  const {store, context, remember} = setup(t)
  store.ensure()
  const text = '请记住：我喜欢编曲，也喜欢摄影。'
  const created = remember.remember({evidence: [{quote: '我喜欢编曲'}, {quote: '也喜欢摄影'}], changes: [{mode: 'replace', path: 'interests.md', baseVersion: store.read('interests.md').version, content: memoryFile('兴趣与欲望', '喜欢编曲与摄影', '## 当前认识\n\n用户喜欢编曲，也喜欢摄影。\n\n## 依据\n\n- 用户说“我喜欢编曲”。[原话 #新1](explore-together-evidence:new:1)\n- 用户说“也喜欢摄影”。[原话 #新2](explore-together-evidence:new:2)\n')}]}, {session: SESSION, message: {id: 'm-read-hard', text, time: MESSAGE_TIME}})
  assert.equal(created.ok, true, created.message)
  const [id1, id2] = created.evidenceIds
  // Pure extractor: only canonical, matching-label inline links are 'evidence'.
  const valid = extractEvidenceRefs(`[原话 #${id1}](explore-together-evidence:${id1})`)
  assert.equal(valid.length, 1)
  assert.equal(valid[0].kind, 'evidence')
  assert.equal(valid[0].id, id1)
  assert.equal(valid[0].labelOk, true)
  const placeholder = extractEvidenceRefs('[原话 #新1](explore-together-evidence:new:1)')
  assert.equal(placeholder[0].kind, 'evidence')
  assert.equal(placeholder[0].placeholder, 1)
  assert.equal(placeholder[0].unresolved, true)
  const nested = extractEvidenceRefs('[假引用 [x]](explore-together-evidence:999)')
  assert.equal(nested.length, 1)
  assert.equal(nested[0].kind, 'invalid')
  assert.equal(nested[0].rawRef, '999')
  assert.equal(nested[0].label, '假引用 [x]')
  assert.equal(nested[0].labelOk, false)
  for (const bad of ['[原话 #012](explore-together-evidence:12)', '[原话 #12](explore-together-evidence:012)', '[原话 #新01](explore-together-evidence:new:01)', '[随便](explore-together-evidence:12)', 'explore-together-evidence:12']) {
    const refs = extractEvidenceRefs(bad)
    assert.equal(refs.length, 1, bad)
    assert.equal(refs[0].kind, 'invalid', bad)
  }
  assert.equal(evidenceLabelMatches('原话 #12', {id: 12}), true)
  assert.equal(evidenceLabelMatches('**原话 #12**', {id: 12}), true)
  assert.equal(evidenceLabelMatches('原话 #012', {id: 12}), false)
  assert.equal(evidenceLabelMatches('原话 #12（2026-12-19）', {id: 12}), false)
  assert.equal(evidenceLabelMatches('原话 #新1', {placeholder: 1}), true)
  assert.equal(normalizeEvidenceLabel('原话  # 12'), '原话 #12')

  // annotate() flags misleading references in arbitrary text (used by settings/exports).
  const tricky = memoryFile('兴趣与欲望', '喜欢编曲与摄影', [
    '## 当前认识', '',
    `- 正常引用。[原话 #${id1}](explore-together-evidence:${id1})`,
    '- 嵌套标签藏伪造引用。[假引用 [x]](explore-together-evidence:999)',
    `- 标签与目标不一致。[原话 #${id1}](explore-together-evidence:${id2})`,
    `- 前导零。[原话 #0${id1}](explore-together-evidence:0${id1})`,
    `- 转义标签。\\[原话 #${id1}\\](explore-together-evidence:${id1})`, '',
  ].join('\n'))
  const annotated = context.annotate('interests.md', tricky)
  assert.deepEqual(annotated.citations.map(item => item.id), [id1])
  for (const marker of ['999', String(id2), '0' + id1]) assert.ok(annotated.invalidEvidenceRefs.includes(marker), `invalid marker missing: ${marker}`)
  const nestedLink = annotated.links.find(item => item.target === 'explore-together-evidence:999')
  assert.equal(nestedLink.kind, 'evidence')
  assert.equal(nestedLink.valid, false)
  assert.equal(nestedLink.status, 'invalid')
  const mismatchLink = annotated.links.find(item => item.target === `explore-together-evidence:${id2}`)
  assert.equal(mismatchLink.valid, false)
  // The canonical link stays a usable citation.
  assert.equal(annotated.links.find(item => item.target === `explore-together-evidence:${id1}`).valid, true)

  // Externally corrupted content (accepted only via explicit forced rebuild) stays verbatim and is flagged on recall.
  const tamperPath = 'relations/tricky.md'
  const originalChild = memoryFile('疑难引用', '外部篡改测试', `## 当前认识\n\n正常引用。[原话 #${id1}](explore-together-evidence:${id1})\n`)
  const child = remember.remember({evidence: [{quote: '我喜欢编曲'}], changes: [{mode: 'create', path: tamperPath, content: originalChild}]}, {session: SESSION, message: {id: 'm-read-hard-2', text, time: MESSAGE_TIME}})
  assert.equal(child.ok, true, child.message)
  writeFileSync(join(store.root, tamperPath), tricky.replace('兴趣与欲望', '疑难引用'))
  assert.equal(store.verify().ok, false)
  assert.equal(store.rebuild({force: true}).repaired, 1)
  const recalled = context.recall({path: tamperPath})
  assert.equal(recalled.ok, true)
  assert.deepEqual(recalled.citations.map(item => item.id), [id1])
  for (const marker of ['999', String(id2), '0' + id1]) assert.ok(recalled.invalidEvidenceRefs.includes(marker), `recall invalid marker missing: ${marker}`)
  assert.ok(recalled.content.includes('[假引用 [x]](explore-together-evidence:999)'), 'text stays untouched when flagged')
  assert.equal(recalled.links.find(item => item.target === 'explore-together-evidence:999').valid, false)
})
