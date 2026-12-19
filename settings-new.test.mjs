// Regression coverage for the file-memory settings Host API.
//
// Uses a temporary DSH_HOME, a throwaway HTTP server in front of the real
// route handler and the real MemoryStore to prepare samples. No model, no
// network: only 127.0.0.1 loopback fetch calls.

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, request as httpRequest } from 'node:http'
import { apply } from './index.mjs'
import { connect } from './store.mjs'
import { MemoryStore } from './memory-files.mjs'
import { MemoryContext } from './memory-context.mjs'

const QUOTE = '最近开始用Python写编曲脚本'
const QUOTE_TIME = '2026-12-15T08:00:00.000Z'

function interestMarkdown() {
  return [
    '---',
    'name: 兴趣与欲望',
    'description: 近期对音乐创作与编程感兴趣，开始学编曲。',
    'updated: 2026-12-15T08:00:00.000Z',
    '---',
    '',
    '## 当前认识',
    '',
    '- 最近开始用Python写编曲脚本。[原话 #1](explore-together-evidence:1)',
    '',
    '## 依据',
    '',
    '- 用户说“最近开始用Python写编曲脚本”。[原话 #1](explore-together-evidence:1)',
    '',
    '## 相关文件',
    '',
    '- [家庭与亲密关系](relations/family.md) — 子文件',
    '',
  ].join('\n')
}

function childMarkdown() {
  return [
    '---',
    'name: 家庭与亲密关系',
    'description: 与家人的日常联系。',
    '---',
    '',
    '## 当前认识',
    '',
    '- 常和妹妹通电话。[原话 #1](explore-together-evidence:1)',
    '',
    '## 依据',
    '',
    '- 用户提到家人。[原话 #1](explore-together-evidence:1)',
    '',
  ].join('\n')
}

function secondVersionMarkdown() {
  return [
    '---',
    'name: 家庭与亲密关系',
    'description: 第二版：与家人的联系有了新的进展。',
    '---',
    '',
    '## 当前认识',
    '',
    '- 第二版：最近常和妹妹一起准备旅行。',
    '',
  ].join('\n')
}

// Send one JSON body in several TCP writes, so a multibyte UTF-8 character can
// be split across the chunks the Host req async iterator yields.
function postChunks(url, chunks) {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
    const req = httpRequest({
      hostname: target.hostname, port: target.port, path: target.pathname, method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Explore-Together-Settings': '1', 'Content-Length': total },
    }, res => {
      const parts = []
      res.on('data', part => parts.push(part))
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8')
        let body = null
        try { body = JSON.parse(text) } catch { /* non-JSON error body */ }
        resolve({ status: res.statusCode, body, text })
      })
    })
    req.on('error', reject)
    ;(async () => {
      for (let i = 0; i < chunks.length; i++) {
        req.write(chunks[i])
        if (i < chunks.length - 1) await new Promise(done => setTimeout(done, 30))
      }
      req.end()
    })().catch(reject)
  })
}

async function harness(t, prepare) {
  const root = mkdtempSync(join(tmpdir(), 'explore-together-settings-new-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = root
  if (typeof prepare === 'function') prepare(root)
  let route, dispose
  apply({ on: (_, fn) => { dispose = fn }, effect: fn => fn(), webServer: { register: r => { route = r } } })
  const server = createServer((req, res) => route.handler(req, res))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + server.address().port
  t.after(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    try { dispose?.() } catch { /* already closed */ }
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    try { rmSync(root, { recursive: true, force: true }) } catch { /* windows may hold the file briefly */ }
  })
  const post = async (body, headers = {}) => {
    const response = await fetch(url + '/explore-together/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Explore-Together-Settings': '1', ...headers },
      body: JSON.stringify(body),
    })
    const text = await response.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* empty or non-JSON error body */ }
    return { status: response.status, body: json, text, headers: response.headers }
  }
  return { root, url, post, route }
}

test('settings Host API reads file memory, isolates profiles, includes archive only on explicit search, and flags deleted evidence', async t => {
  const h = await harness(t)
  let r = await h.post({ action: 'space' })
  assert.equal(r.status, 200)
  assert.equal(r.headers.get('cache-control'), 'no-store')
  // A fresh install already has the enabled default profile and its nine
  // topic files, so the settings page never starts on the onboarding form.
  assert.equal(r.body.profile.name, '我的记忆')
  assert.equal(r.body.current.name, '我的记忆')
  assert.equal(r.body.enabled, true)
  assert.ok(r.body.profile.since)
  assert.deepEqual(r.body.profiles.map(item => item.name), ['我的记忆'])
  assert.equal(r.body.memory.roots.length, 9)
  assert.ok(r.body.memory.roots.every(root => root.description === '暂无记录'))
  assert.ok(r.body.memory.index.content.includes('# 个人记忆索引'))
  assert.equal(r.body.memory.counts.evidence, 0)

  r = await h.post({ action: 'create', name: '小海' })
  assert.equal(r.status, 200)
  assert.equal(r.body.profile.name, '小海')
  assert.equal(r.body.enabled, true)
  const pid = r.body.profile.id
  r = await h.post({ action: 'create', name: '另一个' })
  assert.equal(r.status, 200)
  const pid2 = r.body.profile.id
  assert.notEqual(pid, pid2)

  // Session binding is fixed once made; selecting a default only affects new sessions.
  r = await h.post({ action: 'bind', sessionId: 'sess-a', id: pid })
  assert.equal(r.status, 200)
  assert.equal(r.body.bound.id, pid)
  r = await h.post({ action: 'bind', sessionId: 'sess-a', id: pid2 })
  assert.equal(r.status, 400)
  r = await h.post({ action: 'select', id: pid2 })
  assert.equal(r.status, 200)
  r = await h.post({ action: 'space', sessionId: 'sess-a' })
  assert.equal(r.body.profile.id, pid)
  assert.equal(r.body.bound.id, pid)
  assert.equal(r.body.current.id, pid2)
  r = await h.post({ action: 'space' })
  assert.equal(r.body.profile.id, pid2)

  // New profiles start from nine empty root files and an automatically generated index.
  r = await h.post({ action: 'space', profileId: pid })
  assert.equal(r.status, 200)
  assert.equal(r.body.memory.roots.length, 9)
  assert.ok(r.body.memory.index.content.includes('# 个人记忆索引'))
  assert.ok(r.body.memory.roots.every(root => root.description === '暂无记录'))
  assert.equal(r.body.memory.counts.evidence, 0)

  const db = connect({ on: () => {}, effect: fn => fn() })
  try {
    const store = new MemoryStore(db, pid)
    store.ensure()

    // Legacy structured data sitting in the same database must never be read
    // as new memory or activities, and must not be modified by new actions.
    const legacyAt = '2026-12-14T00:00:00.000Z'
    const noteRun = db.prepare('INSERT INTO notes(profile,space,topic,quote,time,source) VALUES(?,?,?,?,?,?)')
      .run(pid, 'legacy-space', 'legacy-topic', '旧数据库原话-不应出现', legacyAt, 'legacy-source')
    const legacyNote = Number(noteRun.lastInsertRowid)
    const legacyActivity = Number(db.prepare('INSERT INTO activities(profile,space,title) VALUES(?,?,?)')
      .run(pid, 'legacy-space', '旧活动-不应出现').lastInsertRowid)
    db.prepare('INSERT INTO activity_events(note,activity,progress,decision) VALUES(?,?,?,?)')
      .run(legacyNote, legacyActivity, '旧结构化活动进展-不应出现', '旧决定')

    // Prepare realistic file memory through the actual MemoryStore API.
    const applied = store.apply({
      evidence: [{ quote: QUOTE, session: 'sess-a', message: 'msg-1', start: 5, end: 5 + QUOTE.length, time: QUOTE_TIME }],
      changes: [
        { path: 'interests.md', mode: 'replace', baseVersion: store.read('interests.md').version, content: interestMarkdown() },
        { path: 'relations/family.md', mode: 'create', content: childMarkdown() },
      ],
      activity: {
        activityId: 'act_beach', eventId: 'evt_1', title: '海边短片',
        progress: '完成了第一版剪辑', decision: '先不投比赛', question: '是否补拍夜景',
        file: 'drafts/海边.md', receipt: { path: 'drafts/海边.md', tool: 'writing_editor' },
      },
    })
    assert.equal(applied.ok, true)

    r = await h.post({ action: 'space', sessionId: 'sess-a' })
    assert.equal(r.status, 200)
    const memory = r.body.memory
    assert.ok(memory.index.content.includes('近期对音乐创作与编程感兴趣'))
    assert.equal(memory.roots.length, 9)
    assert.equal(memory.roots.find(root => root.path === 'interests.md').description, '近期对音乐创作与编程感兴趣，开始学编曲。')
    assert.equal(memory.counts.activities, 1)
    assert.equal(memory.counts.evidence, 1)
    assert.ok(memory.audit.length > 0)
    assert.ok(memory.audit.some(row => row.action === 'replace' && row.path === 'interests.md'))
    // Fixed columns come from the activity event file, not the legacy tables.
    assert.equal(memory.activityGroups.length, 1)
    const event = memory.activityGroups[0].events[0]
    assert.equal(memory.activityGroups[0].activityId, 'act_beach')
    assert.equal(event.time != null, true)
    assert.equal(event.progress, '完成了第一版剪辑')
    assert.equal(event.decision, '先不投比赛')
    assert.equal(event.question, '是否补拍夜景')
    assert.equal(event.file, 'drafts/海边.md')
    assert.deepEqual(event.receipt, { path: 'drafts/海边.md', tool: 'writing_editor' })
    assert.equal(event.evidence[0].quote, QUOTE)
    assert.equal(event.evidence[0].time, QUOTE_TIME)
    assert.equal(event.evidence[0].valid, true)
    // Full audit / evidence / timeline; old structured content never appears.
    assert.ok(memory.audit.some(row => row.action === 'activity' && row.path === 'activities/act_beach/evt_1.md'))
    assert.equal(memory.evidence[0].quote, QUOTE)
    assert.equal(memory.evidence[0].time, QUOTE_TIME)
    for (const path of ['interests.md', 'relations/family.md', 'activities/act_beach/evt_1.md']) {
      assert.ok(memory.evidence[0].referencedBy.includes(path), 'evidence should be referenced by ' + path)
    }
    assert.ok(memory.timeline.some(item => item.kind === 'activity' && item.time && item.title === '完成了第一版剪辑'))
    assert.ok(memory.files.some(file => file.path === 'relations' && file.isDirectory))
    assert.ok(memory.files.some(file => file.path === 'relations/family.md' && file.kind === 'child' && !file.archived))
    assert.ok(memory.files.some(file => file.path === 'activities/act_beach/evt_1.md' && file.kind === 'activity'))
    const serialized = JSON.stringify(memory)
    assert.ok(!serialized.includes('旧数据库原话'))
    assert.ok(!serialized.includes('旧活动'))
    assert.ok(!serialized.includes('旧结构化活动进展'))

    // read: body, relative links, per-quote date (not the file's updated time), audit.
    r = await h.post({ action: 'file-read', profileId: pid, path: 'interests.md' })
    assert.equal(r.status, 200)
    let file = r.body.file
    assert.equal(file.kind, 'root')
    assert.equal(file.archived, false)
    assert.ok(file.body.includes('## 当前认识'))
    assert.ok(!file.body.startsWith('---'))
    assert.ok(file.links.some(link => link.kind === 'file' && link.path === 'relations/family.md' && link.exists && !link.archived))
    let citation = file.citations.find(item => item.id === 1)
    assert.equal(citation.quote, QUOTE)
    assert.equal(citation.time, QUOTE_TIME)
    assert.notEqual(citation.time, file.updated)
    assert.equal(citation.valid, true)
    assert.deepEqual(file.invalidEvidenceRefs, [])
    assert.ok(file.audit.some(row => row.action === 'replace'))
    assert.equal(file.activity, null)

    r = await h.post({ action: 'file-read', profileId: pid, path: 'activities/act_beach/evt_1.md' })
    assert.equal(r.status, 200)
    file = r.body.file
    assert.equal(file.kind, 'activity')
    assert.equal(file.activity.progress, '完成了第一版剪辑')
    assert.equal(file.activity.decision, '先不投比赛')
    assert.equal(file.activity.question, '是否补拍夜景')
    assert.equal(file.activity.file, 'drafts/海边.md')
    assert.deepEqual(file.activity.receipt, { path: 'drafts/海边.md', tool: 'writing_editor' })
    assert.equal(file.activity.evidence[0].quote, QUOTE)
    assert.equal(file.activity.evidence[0].time, QUOTE_TIME)
    assert.equal(file.activity.evidence[0].valid, true)

    // Explicit search: Chinese and mixed Latin/Han queries hit.
    r = await h.post({ action: 'space-search', profileId: pid, query: 'Python' })
    assert.equal(r.status, 200)
    assert.equal(r.body.results[0].path, 'interests.md')
    assert.equal(r.body.results[0].archived, false)
    assert.ok(r.body.results[0].snippet.length > 0)
    r = await h.post({ action: 'space-search', profileId: pid, query: '剪辑' })
    assert.ok(r.body.results.some(hit => hit.path === 'activities/act_beach/evt_1.md' && hit.kind === 'activity'))

    // Session identity wins over the default profile even without profileId;
    // requests with no session identity keep using the current default.
    r = await h.post({ action: 'file-read', sessionId: 'sess-a', path: 'interests.md' })
    assert.equal(r.status, 200)
    assert.ok(r.body.file.body.includes('Python'), 'a session-bound read must use the bound profile, not the default')
    r = await h.post({ action: 'file-read', path: 'interests.md' })
    assert.equal(r.status, 200)
    assert.ok(!r.body.file.body.includes('Python'), 'no session identity falls back to the default profile')
    assert.deepEqual(r.body.file.citations, [])
    r = await h.post({ action: 'space-search', sessionId: 'sess-a', query: 'Python' })
    assert.equal(r.status, 200)
    assert.equal(r.body.total, 1)
    r = await h.post({ action: 'space-search', query: 'Python' })
    assert.equal(r.body.total, 0)
    r = await h.post({ action: 'space' }, { 'x-session-id': 'sess-a' })
    assert.equal(r.status, 200)
    assert.equal(r.body.profile.id, pid)
    assert.equal(r.body.bound.id, pid)

    // Cross-profile isolation: a second profile sees none of the first profile's files, evidence or search hits.
    r = await h.post({ action: 'space', profileId: pid2 })
    assert.equal(r.status, 200)
    assert.equal(r.body.profile.id, pid2)
    assert.ok(!r.body.memory.index.content.includes('编曲'))
    assert.ok(!r.body.memory.index.content.includes('暂无记录（更新于') || r.body.memory.roots.every(root => root.description === '暂无记录'))
    assert.ok(!r.body.memory.files.some(entry => entry.path === 'relations/family.md'))
    assert.equal(r.body.memory.counts.evidence, 0)
    assert.equal(r.body.memory.counts.activities, 0)
    r = await h.post({ action: 'file-read', profileId: pid2, path: 'interests.md' })
    assert.equal(r.status, 200)
    assert.ok(!r.body.file.body.includes('Python'))
    assert.deepEqual(r.body.file.citations, [])
    assert.deepEqual(r.body.file.invalidEvidenceRefs, [])
    r = await h.post({ action: 'space-search', profileId: pid2, query: 'Python' })
    assert.equal(r.status, 200)
    assert.equal(r.body.total, 0)
    r = await h.post({ action: 'evidence-delete', profileId: pid2, id: 1 })
    assert.equal(r.status, 404)
    assert.equal(r.body.error, 'evidence_not_found')
    r = await h.post({ action: 'file-read', profileId: pid, path: 'interests.md' })
    assert.equal(r.body.file.citations[0].valid, true, 'failed cross-profile evidence delete must not touch profile 1')

    // Archive: excluded from default recall/search, reachable through explicit settings search and read.
    r = await h.post({ action: 'memory-archive', profileId: pid, path: 'relations/family.md', archived: true })
    assert.equal(r.status, 200)
    assert.equal(r.body.ok, true)
    assert.equal(r.body.archived, true)
    const context = new MemoryContext(new MemoryStore(db, pid))
    assert.equal(context.search('妹妹').total, 0, 'archived content is excluded from default recall')
    const recalled = context.recall({ query: '妹妹' })
    assert.equal(recalled.ok, true)
    assert.equal(recalled.total, 0)
    r = await h.post({ action: 'space-search', profileId: pid, query: '妹妹' })
    assert.equal(r.status, 200)
    assert.ok(r.body.total >= 1, 'explicit settings search includes archived files')
    const archivedHit = r.body.results[0]
    assert.equal(archivedHit.archived, true)
    assert.ok(archivedHit.path.startsWith('.archive/'))
    r = await h.post({ action: 'file-read', profileId: pid, path: archivedHit.path })
    assert.equal(r.status, 200)
    file = r.body.file
    assert.equal(file.archived, true)
    assert.equal(file.originalPath, 'relations/family.md')
    assert.ok(file.body.includes('常和妹妹通电话'))
    assert.ok(file.audit.some(row => row.action === 'archive'))
    r = await h.post({ action: 'file-read', profileId: pid, path: 'interests.md' })
    const archivedLink = r.body.file.links.find(link => link.label === '家庭与亲密关系')
    assert.equal(archivedLink.archived, true)
    assert.equal(archivedLink.path, archivedHit.path)
    r = await h.post({ action: 'space', profileId: pid })
    assert.ok(!r.body.memory.files.some(entry => entry.path === 'relations/family.md' && !entry.archived))
    assert.ok(r.body.memory.files.some(entry => entry.path === archivedHit.path && entry.archived))
    r = await h.post({ action: 'memory-archive', profileId: pid, path: archivedHit.path, archived: false })
    assert.equal(r.status, 200)
    assert.equal(r.body.archived, false)
    r = await h.post({ action: 'space-search', profileId: pid, query: '妹妹' })
    assert.equal(r.body.results[0].path, 'relations/family.md')
    assert.equal(r.body.results[0].archived, false)

    // Deleting a quote never rewrites files, but every citing file is flagged for review.
    r = await h.post({ action: 'evidence-delete', profileId: pid, id: 1 })
    assert.equal(r.status, 200)
    assert.equal(r.body.ok, true)
    for (const path of ['interests.md', 'relations/family.md', 'activities/act_beach/evt_1.md']) {
      assert.ok(r.body.invalidPaths.includes(path), 'invalidPaths should include ' + path)
    }
    r = await h.post({ action: 'file-read', profileId: pid, path: 'interests.md' })
    assert.equal(r.status, 200)
    assert.deepEqual(r.body.file.invalidEvidenceRefs, [1])
    assert.ok(r.body.file.citations.every(item => item.valid === false && item.quote === null && item.time === null))
    assert.ok(r.body.file.body.includes('[原话 #1](explore-together-evidence:1)'), 'file body is preserved verbatim')
    r = await h.post({ action: 'file-read', profileId: pid, path: 'activities/act_beach/evt_1.md' })
    assert.equal(r.status, 200)
    assert.deepEqual(r.body.file.invalidEvidenceRefs, [1])
    assert.equal(r.body.file.activity.evidence[0].valid, false)
    assert.deepEqual(r.body.file.activity.invalidEvidenceRefs, [1])
    r = await h.post({ action: 'space', profileId: pid })
    assert.equal(r.body.memory.counts.evidence, 0)
    assert.equal(r.body.memory.activityGroups[0].events[0].evidence[0].valid, false)
    assert.ok(r.body.memory.timeline.some(item => item.meta.includes('删除原话') && item.detail.includes('interests.md')))
    // Every file, directory and root row reports how many deleted quotes it still cites.
    const flagged = r.body.memory
    const flaggedEntry = (path, archived = false) => flagged.files.find(entry => entry.path === path && entry.isDirectory !== true && !!entry.archived === archived)
    assert.equal(flaggedEntry('interests.md').invalidEvidenceRefs, 1)
    assert.equal(flaggedEntry('relations/family.md').invalidEvidenceRefs, 1)
    assert.equal(flaggedEntry('activities/act_beach/evt_1.md').invalidEvidenceRefs, 1)
    assert.equal(flagged.files.find(entry => entry.path === 'relations' && entry.isDirectory).invalidEvidenceRefs, 1)
    assert.equal(flagged.files.find(entry => entry.path === 'activities/act_beach' && entry.isDirectory).invalidEvidenceRefs, 1)
    assert.equal(flagged.files.find(entry => entry.path === 'activities' && entry.isDirectory).invalidEvidenceRefs, 1)
    assert.equal(flaggedEntry('identity.md').invalidEvidenceRefs, 0)
    assert.equal(flagged.roots.find(root => root.path === 'interests.md').invalidEvidenceRefs, 1)
    assert.equal(flagged.roots.find(root => root.path === 'relations.md').invalidEvidenceRefs, 1)
    assert.equal(flagged.roots.find(root => root.path === 'activities.md').invalidEvidenceRefs, 1)
    assert.equal(flagged.roots.find(root => root.path === 'identity.md').invalidEvidenceRefs, 0)
    assert.equal(flagged.counts.invalidFiles, 3)
    r = await h.post({ action: 'evidence-delete', profileId: pid, id: 1 })
    assert.equal(r.status, 404)
    assert.equal(r.body.error, 'evidence_not_found')

    // Subtree delete, permanent root delete, protected index, path traversal.
    r = await h.post({ action: 'memory-delete', profileId: pid, path: 'relations' })
    assert.equal(r.status, 200)
    assert.equal(r.body.ok, true)
    assert.ok(r.body.deleted.includes('relations/family.md'))
    r = await h.post({ action: 'file-read', profileId: pid, path: 'relations/family.md' })
    assert.equal(r.status, 404)
    assert.equal(r.body.error, 'not_found')
    r = await h.post({ action: 'space', profileId: pid })
    assert.ok(!r.body.memory.files.some(entry => entry.path === 'relations' || entry.path.startsWith('relations/')))
    assert.ok(r.body.memory.roots.some(root => root.path === 'relations.md' && root.exists), 'deleting the directory subtree leaves the root file in place')
    assert.ok(!r.body.memory.roots.some(root => root.path === 'relations.md' && !root.exists))

    r = await h.post({ action: 'memory-delete', profileId: pid, path: 'history.md' })
    assert.equal(r.status, 200)
    assert.ok(r.body.deleted.includes('history.md'))
    r = await h.post({ action: 'space', profileId: pid })
    const history = r.body.memory.roots.find(root => root.path === 'history.md')
    assert.equal(history.exists, false)
    assert.equal(history.description, '暂无记录')
    assert.ok(!r.body.memory.files.some(entry => entry.path === 'history.md'))
    r = await h.post({ action: 'file-read', profileId: pid, path: 'history.md' })
    assert.equal(r.status, 404)

    r = await h.post({ action: 'memory-delete', profileId: pid, path: 'MEMORY.md' })
    assert.equal(r.status, 400)
    assert.equal(r.body.error, 'forbidden')
    r = await h.post({ action: 'memory-archive', profileId: pid, path: 'MEMORY.md', archived: true })
    assert.equal(r.status, 400)
    assert.equal(r.body.error, 'forbidden')
    r = await h.post({ action: 'memory-delete', profileId: pid, path: '.archive' })
    assert.equal(r.status, 400)
    assert.equal(r.body.error, 'invalid_path')
    for (const bad of ['../profiles.sqlite', '.archive/../../x.md', '/etc/passwd', '..\\profiles.sqlite', 'missing.md', '']) {
      r = await h.post({ action: 'file-read', profileId: pid, path: bad })
      assert.ok(r.status === 400 || r.status === 404, 'bad path should be rejected: ' + bad)
      assert.ok(r.body && typeof r.body.error === 'string')
      assert.ok(!r.text.includes('profiles.sqlite'), 'error must not leak paths')
      assert.ok(!r.text.includes(' at '), 'error must not leak stack traces')
    }
    assert.equal((await h.post({ action: 'file-read', profileId: pid, path: 'missing.md' })).body.error, 'not_found')
    assert.equal((await h.post({ action: 'file-read', profileId: pid, path: '../profiles.sqlite' })).body.error, 'invalid_path')

    // Toggle on/off, owner badge data, legacy memory-status shape.
    r = await h.post({ action: 'owner', sessionId: 'sess-a' })
    assert.equal(r.status, 200)
    assert.equal(r.body.bound.id, pid)
    r = await h.post({ action: 'owner', sessionId: 'sess-never-seen' })
    assert.equal(r.body.bound, null)
    r = await h.post({ action: 'memory-status', profileId: pid })
    assert.equal(r.status, 200)
    assert.deepEqual(r.body, { status: null })
    r = await h.post({ action: 'memory-status', profileId: 99999 })
    assert.equal(r.status, 400)

    r = await h.post({ action: 'off', id: pid, sessionId: 'sess-a' })
    assert.equal(r.status, 200)
    assert.equal(r.body.enabled, false)
    r = await h.post({ action: 'owner', sessionId: 'sess-a' })
    assert.equal(r.body.bound.since, null)
    r = await h.post({ action: 'space', sessionId: 'sess-a' })
    assert.equal(r.status, 200)
    assert.equal(r.body.enabled, false)
    assert.ok(r.body.memory.index.content.includes('# 个人记忆索引'), 'disabled memory is still viewable')
    r = await h.post({ action: 'on', id: pid, sessionId: 'sess-a' })
    assert.equal(r.status, 200)
    assert.equal(r.body.enabled, true)
    assert.ok(r.body.profile.since)

    // Legacy rows stayed in place, untouched.
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM notes WHERE profile=?').get(pid).n, 1)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM activities WHERE profile=?').get(pid).n, 1)
    assert.equal(db.prepare('SELECT quote FROM notes WHERE id=?').get(legacyNote).quote, '旧数据库原话-不应出现')
    assert.equal(db.prepare('SELECT progress FROM activity_events WHERE note=?').get(legacyNote).progress, '旧结构化活动进展-不应出现')
    r = await h.post({ action: 'space', profileId: pid })
    assert.ok(!JSON.stringify(r.body.memory).includes('旧数据库原话'))
    assert.ok(!JSON.stringify(r.body.memory).includes('旧活动'))
    assert.ok(!JSON.stringify(r.body.memory).includes('旧结构化活动进展'))
  } finally {
    db.close()
  }
})

test('settings route keeps auth/header/origin checks, body limit and generic errors', async t => {
  const h = await harness(t)
  let r = await h.post({ action: 'create', name: '安全测试' })
  assert.equal(r.status, 200)
  assert.equal(h.route.auth, 'required')
  assert.equal(h.route.path, '/explore-together/settings')
  assert.equal(r.headers.get('cache-control'), 'no-store')

  r = await h.post({ action: 'space' }, { origin: 'https://evil.example' })
  assert.equal(r.status, 403)
  r = await h.post({ action: 'space' }, { origin: 'null' })
  assert.equal(r.status, 403)
  r = await h.post({ action: 'space' }, { 'sec-fetch-site': 'cross-site' })
  assert.equal(r.status, 403)
  const sameOrigin = await fetch(h.url + '/explore-together/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Explore-Together-Settings': '1', origin: h.url, 'sec-fetch-site': 'same-origin' },
    body: JSON.stringify({ action: 'space' }),
  })
  assert.equal(sameOrigin.status, 200)
  assert.equal(sameOrigin.headers.get('cache-control'), 'no-store')

  const noHeader = await fetch(h.url + '/explore-together/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'space' }) })
  assert.equal(noHeader.status, 403)
  const get = await fetch(h.url + '/explore-together/settings', { headers: { 'X-Explore-Together-Settings': '1' } })
  assert.equal(get.status, 403)
  const tooBig = await h.post({ action: 'create', name: 'x'.repeat(5000) })
  assert.equal(tooBig.status, 413)

  const nonJson = await fetch(h.url + '/explore-together/settings', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Explore-Together-Settings': '1' }, body: '{not json',
  })
  assert.equal(nonJson.status, 400)
  assert.deepEqual(await nonJson.json(), { error: 'invalid_request' })
  r = await h.post({ action: 'totally-unknown-action' })
  assert.equal(r.status, 400)
  assert.equal(r.body.error, 'invalid_request')
  r = await h.post({ action: 'space', profileId: 'not-a-number' })
  assert.equal(r.status, 400)
  r = await h.post({ action: 'space', profileId: 987654 })
  assert.equal(r.status, 400)
  r = await h.post({ action: 'memory-delete', profileId: 1, path: 123 })
  assert.equal(r.status, 400)
  assert.equal(r.body.error, 'invalid_path')
  r = await h.post({ action: 'evidence-delete', profileId: 1, id: '1' })
  assert.equal(r.status, 400)
  r = await h.post({ action: 'evidence-delete', profileId: 1, id: 1 })
  assert.equal(r.status, 404)
  assert.equal(r.body.error, 'evidence_not_found')
  r = await h.post({ action: 'memory-archive', profileId: 1, path: 'material.md', archived: 'yes' })
  assert.equal(r.status, 400)
  assert.equal(r.body.error, 'invalid_request')

  // A multibyte UTF-8 character split across two request chunks must decode intact.
  const chunkedName = '跨块中文档案名'
  const payload = Buffer.from(JSON.stringify({ action: 'create', name: chunkedName }), 'utf8')
  const splitAt = payload.indexOf(Buffer.from('跨', 'utf8')) + 1
  assert.ok(splitAt > 0, 'the test payload should contain the Chinese name')
  const chunked = await postChunks(h.url + '/explore-together/settings', [payload.subarray(0, splitAt), payload.subarray(splitAt)])
  assert.equal(chunked.status, 200, 'chunked UTF-8 body should be accepted: ' + chunked.text)
  assert.ok(chunked.body.profiles.some(profile => profile.name === chunkedName), 'a name split across chunks must not be corrupted')
})

test('settings links to the newest archived copy and flags invalid evidence on archived entries', async t => {
  const h = await harness(t)
  let r = await h.post({ action: 'create', name: '归档测试' })
  assert.equal(r.status, 200)
  const pid = r.body.profile.id
  const db = connect({ on: () => {}, effect: fn => fn() })
  try {
    const store = new MemoryStore(db, pid)
    store.ensure()
    // First version of the child + interests index + one activity event, all citing quote #1.
    let applied = store.apply({
      evidence: [{ quote: QUOTE, session: 'sess-archive', message: 'm-1', start: 0, end: QUOTE.length, time: QUOTE_TIME }],
      changes: [
        { path: 'interests.md', mode: 'replace', baseVersion: store.read('interests.md').version, content: interestMarkdown() },
        { path: 'relations/family.md', mode: 'create', content: childMarkdown() },
      ],
      activity: { activityId: 'act_beach', eventId: 'evt_1', title: '海边短片', progress: '完成了第一版剪辑' },
    })
    assert.equal(applied.ok, true)

    // First archive copy: .archive/relations/family.md (contains “常和妹妹通电话”).
    r = await h.post({ action: 'memory-archive', profileId: pid, path: 'relations/family.md', archived: true })
    assert.equal(r.status, 200)
    const firstArchive = r.body.affected[0].to
    assert.equal(firstArchive, '.archive/relations/family.md')

    // A newer version of the same path, archived again: stamped copy.
    applied = store.apply({ changes: [{ path: 'relations/family.md', mode: 'create', content: secondVersionMarkdown() }] })
    assert.equal(applied.ok, true)
    r = await h.post({ action: 'memory-archive', profileId: pid, path: 'relations/family.md', archived: true })
    assert.equal(r.status, 200)
    const secondArchive = r.body.affected[0].to
    assert.notEqual(secondArchive, firstArchive)
    assert.match(secondArchive, /^\.archive\/relations\/family@\d{8}T\d{9}Z(?:-\d+)?\.md$/)
    assert.ok(Date.parse(r.body.time) > 0)

    // The parent file's archived link must open the newest archive copy, not the first.
    r = await h.post({ action: 'file-read', profileId: pid, path: 'interests.md' })
    const archivedLink = r.body.file.links.find(link => link.label === '家庭与亲密关系')
    assert.equal(archivedLink.archived, true)
    assert.equal(archivedLink.path, secondArchive)
    r = await h.post({ action: 'file-read', profileId: pid, path: archivedLink.path })
    assert.equal(r.status, 200)
    assert.ok(r.body.file.body.includes('第二版'))
    assert.ok(!r.body.file.body.includes('常和妹妹通电话'))
    r = await h.post({ action: 'space', profileId: pid })
    const archivedPaths = r.body.memory.files.filter(entry => entry.archived).map(entry => entry.path)
    assert.ok(archivedPaths.includes(firstArchive), 'older archived copies stay listed')
    assert.ok(archivedPaths.includes(secondArchive))

    // Archive the activity event before deleting the quote it cites: the
    // archived activity event must be reported and flagged as needing review.
    r = await h.post({ action: 'memory-archive', profileId: pid, path: 'activities/act_beach/evt_1.md', archived: true })
    assert.equal(r.status, 200)
    const archivedActivity = r.body.affected[0].to
    assert.equal(archivedActivity, '.archive/activities/act_beach/evt_1.md')

    r = await h.post({ action: 'evidence-delete', profileId: pid, id: 1 })
    assert.equal(r.status, 200)
    assert.equal(r.body.ok, true)
    assert.ok(r.body.invalidPaths.includes('interests.md'))
    assert.ok(r.body.invalidPaths.includes(firstArchive), 'the archived child that cites the quote must be reported')
    assert.ok(r.body.invalidPaths.includes(archivedActivity), 'an archived activity event that cites the quote must be reported')
    assert.ok(r.body.archivedAffected.includes(archivedActivity))
    assert.ok(r.body.archivedAffected.includes(firstArchive))

    r = await h.post({ action: 'space', profileId: pid })
    const memory = r.body.memory
    const archivedEntry = path => memory.files.find(entry => entry.archived && entry.path === path)
    assert.equal(archivedEntry(archivedActivity).invalidEvidenceRefs, 1)
    assert.equal(archivedEntry(firstArchive).invalidEvidenceRefs, 1)
    assert.equal(archivedEntry(secondArchive).invalidEvidenceRefs, 0)
    assert.equal(memory.files.find(entry => !entry.archived && entry.path === 'interests.md').invalidEvidenceRefs, 1)
    assert.equal(memory.roots.find(root => root.path === 'interests.md').invalidEvidenceRefs, 1)
    assert.equal(memory.roots.find(root => root.path === 'activities.md').invalidEvidenceRefs, 0, 'archived activity events do not count towards active roots')
    assert.equal(memory.counts.invalidFiles, 1)

    // Explicitly opening the archived activity event shows the invalid marker per quote.
    r = await h.post({ action: 'file-read', profileId: pid, path: archivedActivity })
    assert.equal(r.status, 200)
    assert.equal(r.body.file.archived, true)
    assert.deepEqual(r.body.file.invalidEvidenceRefs, [1])
    assert.equal(r.body.file.activity.evidence[0].valid, false)
    assert.deepEqual(r.body.file.activity.invalidEvidenceRefs, [1])
    r = await h.post({ action: 'file-read', profileId: pid, path: firstArchive })
    assert.equal(r.status, 200)
    assert.deepEqual(r.body.file.invalidEvidenceRefs, [1])
    assert.equal(r.body.file.citations[0].valid, false)
    assert.equal(r.body.file.citations[0].quote, null)
    r = await h.post({ action: 'file-read', profileId: pid, path: secondArchive })
    assert.equal(r.status, 200)
    assert.deepEqual(r.body.file.invalidEvidenceRefs, [])
  } finally {
    db.close()
  }
})

test('fresh install provisions the enabled default space and rename refreshes space, owner and lists', async t => {
  const h = await harness(t)
  // apply() initialized the nine template files and MEMORY.md on disk before
  // any settings request was made.
  const profileDirs = readdirSync(join(h.root, 'explore-together', 'profiles'))
  assert.equal(profileDirs.length, 1)
  for (const file of [
    'MEMORY.md', 'material.md', 'relations.md', 'identity.md', 'history.md',
    'ability.md', 'interests.md', 'values.md', 'activities.md', 'possibilities.md',
  ]) {
    assert.ok(existsSync(join(h.root, 'explore-together', 'profiles', profileDirs[0], 'memory', file)), 'default space should exist at startup: ' + file)
  }

  let r = await h.post({ action: 'space' })
  assert.equal(r.status, 200)
  assert.equal(r.body.profile.name, '我的记忆')
  assert.equal(r.body.enabled, true)
  const firstId = r.body.profile.id
  const l1Before = r.body.memory.index.content
  const rootsBefore = r.body.memory.roots.map(root => ({ path: root.path, name: root.name, description: root.description }))
  assert.equal(rootsBefore.length, 9)
  assert.ok(rootsBefore.every(root => root.description === '暂无记录'))

  // Bind a session to the default, then rename with an explicit id.
  r = await h.post({ action: 'bind', sessionId: 'sess-rename', id: firstId })
  assert.equal(r.status, 200)
  r = await h.post({ action: 'rename', id: firstId, name: '  我的新记忆  ', sessionId: 'sess-rename' })
  assert.equal(r.status, 200)
  assert.equal(r.body.profile.id, firstId)
  assert.equal(r.body.profile.name, '我的新记忆')
  assert.equal(r.body.enabled, true)
  assert.equal(r.body.bound.id, firstId)
  assert.equal(r.body.bound.name, '我的新记忆')
  assert.equal(r.body.current.name, '我的新记忆')
  assert.equal(r.body.profiles.find(item => item.id === firstId).name, '我的新记忆')

  r = await h.post({ action: 'space', sessionId: 'sess-rename' })
  assert.equal(r.status, 200)
  assert.equal(r.body.profile.name, '我的新记忆')
  assert.equal(r.body.bound.name, '我的新记忆')
  assert.equal(r.body.enabled, true)
  assert.equal(r.body.memory.index.content, l1Before, 'renaming must not rewrite the generated L1 index')
  assert.deepEqual(r.body.memory.roots.map(root => ({ path: root.path, name: root.name, description: root.description })), rootsBefore)
  r = await h.post({ action: 'owner', sessionId: 'sess-rename' })
  assert.equal(r.status, 200)
  assert.equal(r.body.bound.name, '我的新记忆')
  assert.deepEqual(readdirSync(join(h.root, 'explore-together', 'profiles')), profileDirs, 'renaming must not move the profile directory')

  // Omitting the id targets the session-bound profile, else the current default.
  r = await h.post({ action: 'rename', sessionId: 'sess-rename', name: '会话内改名' })
  assert.equal(r.status, 200)
  assert.equal(r.body.profile.id, firstId)
  assert.equal(r.body.profile.name, '会话内改名')
  r = await h.post({ action: 'rename', name: '当前默认改名' })
  assert.equal(r.status, 200)
  assert.equal(r.body.profile.id, firstId)
  assert.equal(r.body.profile.name, '当前默认改名')
  r = await h.post({ action: 'space', sessionId: 'sess-rename' })
  assert.equal(r.body.profile.name, '当前默认改名')
  assert.equal(r.body.bound.name, '当前默认改名')
  r = await h.post({ action: 'space' })
  assert.equal(r.body.current.name, '当前默认改名')
  assert.equal(r.body.profiles.length, 1)
})

test('rename rejects invalid names and unknown profiles, and keeps bindings, default state and disabled state', async t => {
  const h = await harness(t)
  let r = await h.post({ action: 'space' })
  const first = r.body.profile
  r = await h.post({ action: 'create', name: '第二个档案' })
  assert.equal(r.status, 200)
  const second = r.body.profile
  assert.notEqual(second.id, first.id)
  // Make the first profile current again: the second is neither current nor bound.
  r = await h.post({ action: 'select', id: first.id })
  assert.equal(r.status, 200)
  r = await h.post({ action: 'bind', sessionId: 'sess-two', id: first.id })
  assert.equal(r.status, 200)

  for (const body of [
    { action: 'rename', id: first.id, name: '' },
    { action: 'rename', id: first.id, name: '   ' },
    { action: 'rename', id: first.id, name: '\t\n' },
    { action: 'rename', id: first.id, name: 'x'.repeat(65) },
    { action: 'rename', id: first.id, name: '坏\u0000名' },
    { action: 'rename', id: first.id, name: '坏\n名' },
    { action: 'rename', id: first.id, name: 123 },
    { action: 'rename', id: first.id, name: null },
    { action: 'rename', id: first.id },
    { action: 'rename', id: 999999, name: '没有这个档案' },
    { action: 'rename', id: '1', name: '类型不对' },
  ]) {
    r = await h.post(body)
    assert.equal(r.status, 400, 'invalid rename should be rejected: ' + JSON.stringify(body))
    assert.deepEqual(r.body, { error: 'invalid_request' })
    assert.ok(!r.text.includes(' at '), 'errors must not leak stack traces')
    assert.ok(!r.text.includes('profiles.sqlite'), 'errors must not leak paths')
  }
  r = await h.post({ action: 'space', sessionId: 'sess-two' })
  assert.equal(r.body.profiles.length, 2)
  assert.equal(r.body.current.id, first.id)
  assert.equal(r.body.current.name, '我的记忆')
  assert.equal(r.body.profile.id, first.id)
  assert.equal(r.body.profile.name, '我的记忆')
  assert.equal(r.body.bound.name, '我的记忆')
  assert.equal(r.body.enabled, true)
  assert.equal(r.body.profiles.find(item => item.id === second.id).name, '第二个档案')

  // An explicit id may rename a profile that is neither current nor bound: the
  // response's profile is the renamed target, while current/bound stay put.
  r = await h.post({ action: 'rename', id: second.id, name: '  改名后的第二个档案  ', sessionId: 'sess-two' })
  assert.equal(r.status, 200)
  assert.equal(r.body.profile.id, second.id)
  assert.equal(r.body.profile.name, '改名后的第二个档案')
  assert.equal(r.body.enabled, true, 'enabled describes the renamed target')
  assert.equal(r.body.current.id, first.id)
  assert.equal(r.body.current.name, '我的记忆')
  assert.equal(r.body.bound.id, first.id)
  assert.equal(r.body.bound.name, '我的记忆')
  assert.equal(r.body.profiles.find(item => item.id === second.id).name, '改名后的第二个档案')
  r = await h.post({ action: 'space', sessionId: 'sess-two' })
  assert.equal(r.body.profile.id, first.id)
  assert.equal(r.body.profile.name, '我的记忆')
  assert.equal(r.body.profiles.find(item => item.id === second.id).name, '改名后的第二个档案')
  assert.ok(r.body.memory.index.content.includes('# 个人记忆索引'))

  // Renaming a disabled profile keeps it disabled; enabled then follows the target.
  r = await h.post({ action: 'off', id: second.id })
  assert.equal(r.status, 200)
  assert.equal(r.body.profiles.find(item => item.id === second.id).since, null)
  r = await h.post({ action: 'rename', id: second.id, name: '关闭的档案' })
  assert.equal(r.status, 200)
  assert.equal(r.body.profile.id, second.id)
  assert.equal(r.body.profile.name, '关闭的档案')
  assert.equal(r.body.profile.since, null)
  assert.equal(r.body.enabled, false)
  r = await h.post({ action: 'space' })
  assert.equal(r.body.profiles.find(item => item.id === second.id).since, null)
  assert.equal(r.body.profiles.find(item => item.id === second.id).name, '关闭的档案')

  // The user-disabled default stays disabled after a rename as well.
  r = await h.post({ action: 'off', id: first.id })
  assert.equal(r.status, 200)
  r = await h.post({ action: 'rename', id: first.id, name: '关闭的默认档案' })
  assert.equal(r.status, 200)
  assert.equal(r.body.profile.id, first.id)
  assert.equal(r.body.profile.name, '关闭的默认档案')
  assert.equal(r.body.profile.since, null)
  assert.equal(r.body.enabled, false)
})

test('failed first-run template initialization disables the default without blocking settings, and can be retried', async t => {
  // Make the future profile directory path a regular file so initializing the
  // nine template files throws during apply().
  const h = await harness(t, root => {
    mkdirSync(join(root, 'explore-together'), { recursive: true })
    writeFileSync(join(root, 'explore-together', 'profiles'), 'blocks the profiles directory')
  })
  let r = await h.post({ action: 'list' })
  assert.equal(r.status, 200, 'a failed initialization must not block the settings route')
  assert.equal(r.body.profiles.length, 1, 'the profile was created exactly once')
  assert.equal(r.body.profile.name, '我的记忆')
  assert.equal(r.body.profile.since, null, 'initialization failure rolls the default back to disabled')
  assert.equal(r.body.enabled, false)
  const id = r.body.profile.id

  r = await h.post({ action: 'space' })
  assert.equal(r.status, 200)
  assert.equal(r.body.profile.id, id)
  assert.equal(r.body.profile.name, '我的记忆')
  assert.equal(r.body.enabled, false)
  assert.equal(r.body.profiles.length, 1)

  // Enabling from settings still fails cleanly while the directory is blocked.
  r = await h.post({ action: 'on', id })
  assert.equal(r.status, 500)
  assert.deepEqual(r.body, { error: 'internal' })
  r = await h.post({ action: 'list' })
  assert.equal(r.body.profile.since, null)
  assert.equal(r.body.enabled, false)

  // Once the problem is fixed, the same profile can be enabled from settings:
  // its nine templates are initialized and no second default is created.
  rmSync(join(h.root, 'explore-together', 'profiles'), { force: true })
  mkdirSync(join(h.root, 'explore-together', 'profiles'), { recursive: true })
  r = await h.post({ action: 'on', id })
  assert.equal(r.status, 200)
  assert.equal(r.body.profile.id, id)
  assert.equal(r.body.enabled, true)
  assert.equal(r.body.profiles.length, 1)
  r = await h.post({ action: 'space' })
  assert.equal(r.status, 200)
  assert.equal(r.body.profile.id, id)
  assert.equal(r.body.enabled, true)
  assert.equal(r.body.memory.roots.length, 9)
  assert.ok(r.body.memory.roots.every(root => root.exists && root.description === '暂无记录'))
  assert.ok(r.body.memory.index.content.includes('# 个人记忆索引'))
})
