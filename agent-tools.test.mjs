// Regression tests for the Explore Together memory Agent extension (scheme A).
//
// These tests drive the real core modules (store / memory-files /
// memory-context / memory-remember / memory-safety / evidence) through the
// three registered tools and the required system-prompt context that
// createMemoryAgent() registers on an Agent-scoped ctx. The only stub is
// @deepseek-ai/dsh-tools' defineTool (identity), because the DSH host package
// is not installed in this folder; agent.ctx is a small fake of the scoped
// tools/systemPrompt/effect services.

import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === '@deepseek-ai/dsh-tools') return { shortCircuit: true, url: 'data:text/javascript,export const defineTool=x=>x' }
    return next(name, context)
  },
})
test.after(() => hooks.deregister())

const agentModule = await import('./agent.mjs')
const { createMemoryAgent, MEMORY_RULES, NO_PROFILE_TEXT, DISABLED_TEXT, CONTEXT_NAME } = agentModule
const { connect, profileMemoryDirectory } = await import('./store.mjs')
const { createProfile, bindSession, sessionProfile } = await import('./profiles.mjs')

const tick = () => new Promise(resolve => setTimeout(resolve, 25))

let clock = Date.UTC(2026, 11, 19, 1, 0, 0)
const nextTime = () => (clock += 1000)

// Real DSH event shapes: user/message data is the message body; assistant and
// tool results wrap the message at event.data.message.
const userEvent = (id, text) => ({
  type: 'user/message', time: nextTime(),
  data: { id, role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text }] },
})
const assistantEvent = text => ({
  type: 'assistant/message', time: nextTime(),
  data: {
    turn: 1, step: 1,
    message: {
      id: 'asst-' + nextTime(), role: 'assistant', source: { kind: 'model' },
      content: [{ type: 'reasoning', text: 'internal reasoning' }, { type: 'text', text }],
    },
    stream: { done: true },
  },
})
const turnStart = () => ({ type: 'turn/start', time: nextTime(), data: { turn: 1 } })
const turnEnd = () => ({ type: 'turn/end', time: nextTime(), data: { reason: { kind: 'completed' } } })
const toolCall = (callId, name, args) => ({ type: 'tool/call', time: nextTime(), data: { callId, name, arguments: args } })
const toolResult = (callId, payload) => ({
  type: 'tool/result', time: nextTime(),
  data: {
    turn: 1, step: 2,
    message: { role: 'tool', toolCallId: callId, content: [{ type: 'text', text: JSON.stringify(payload) }] },
    stream: { done: true },
  },
})

const memoryDraft = (name, description, body) => ['---', `name: ${name}`, `description: ${description}`, '---', '', body, ''].join('\n')

function createHost(t, { profiles = ['test'] } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'explore-together-agent-tools-')))
  const workspace = join(home, 'workspace')
  mkdirSync(workspace, { recursive: true })
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const handlers = new Map()
  const ctx = {
    on(event, fn) { handlers.set(event, [...(handlers.get(event) ?? []), fn]) },
    logger: { warn() {}, info() {}, debug() {} },
  }
  const db = connect(ctx)
  const created = profiles.map(name => createProfile(db, name))
  const memory = createMemoryAgent(db, { logger: ctx.logger })
  const stopObserving = memory.observe(ctx)
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    try { stopObserving() } catch { /* ignore */ }
    memory.dispose()
    for (const fn of (handlers.get('dispose') ?? []).slice().reverse()) fn()
  }
  t.after(() => {
    try { dispose() } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
      rmSync(home, { recursive: true, force: true })
    }
  })
  const emit = (owner, event) => {
    owner.events.push(event)
    for (const fn of handlers.get('session/event') ?? []) fn(owner.session, event)
  }
  const makeSession = id => {
    const events = []
    const session = {
      id, header: { cwd: workspace },
      get seq() { return events.length },
      async readEvents(from = 0) { return events.slice(Math.max(0, Number(from) || 0)) },
    }
    // Fake of the Agent-scoped services used by attach(): registered tools and
    // contexts live only inside this Agent and are removed by their disposers.
    const tools = new Map()
    const contexts = []
    const variables = []
    const agentCtx = {
      tools: {
        register(tool) {
          assert.equal(tools.has(tool.name), false, `duplicate tool ${tool.name}`)
          tools.set(tool.name, tool)
          return () => { if (tools.get(tool.name) === tool) tools.delete(tool.name) }
        },
      },
      systemPrompt: {
        variable(name, provider) { variables.push({ name, provider }) },
        context(value) {
          assert.equal(contexts.some(item => item.name === value.name), false, `duplicate context ${value.name}`)
          contexts.push(value)
          return () => {
            const index = contexts.indexOf(value)
            if (index >= 0) contexts.splice(index, 1)
          }
        },
      },
      effect(fn) {
        const cleanup = fn()
        let live = true
        return () => {
          if (!live) return
          live = false
          cleanup?.()
        }
      },
    }
    const agent = { session, ctx: agentCtx }
    const handle = memory.attach(agent)
    const owner = { session, events, agent, handle, tools, contexts, variables }
    owner.emit = event => emit(owner, event)
    return owner
  }
  const tool = async (name, args, owner) => {
    const definition = owner.tools.get(name)
    assert.ok(definition, `tool ${name} is registered`)
    const value = await definition.execute(args, { agent: owner.agent })
    assert.equal(typeof value, 'string', `${name} returns a string`)
    return JSON.parse(value)
  }
  const render = owner => owner.contexts[0].text({ agent: owner.agent })
  const count = table => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n
  const memoryDir = (profile = created[0]) => {
    const uuid = profile.uuid ?? db.prepare('SELECT uuid FROM profiles WHERE id=?').get(profile.id).uuid
    return profileMemoryDirectory(uuid, { DSH_HOME: home })
  }
  return { home, workspace, db, ctx, created, handlers, memory, emit, makeSession, tool, render, count, memoryDir, dispose }
}

test('Agent extension registers only the three memory tools and one required context (no persona variables)', async t => {
  const h = createHost(t)
  const owner = h.makeSession('s1')
  assert.equal(typeof agentModule.apply, 'undefined')
  assert.equal('inject' in agentModule, false)

  const names = [...owner.tools.keys()].sort()
  assert.deepEqual(names, ['explore_together_memory', 'explore_together_recall', 'explore_together_remember'])
  for (const retired of ['explore_together_read', 'activity_search', 'activity_read', 'explore_together_note']) assert.equal(names.includes(retired), false, retired)

  // The retired persona variables are gone: no prompt variables are registered
  // and the static rules now travel in the required context itself.
  assert.deepEqual(owner.variables, [])
  const rules = readFileSync(new URL('./guidance.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n').trim()
    + '\n\n' + readFileSync(new URL('./usage.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n').trim()
  assert.equal(MEMORY_RULES, rules)

  assert.equal(owner.contexts.length, 1)
  const [context] = owner.contexts
  assert.equal(context.name, CONTEXT_NAME)
  assert.equal(context.name, 'dsh-explore-together')
  assert.equal(context.order, 500)
  assert.equal(context.required, true)
  assert.equal(context.interpolate, false)
  assert.equal(typeof context.text, 'function')
  const text = h.render(owner)
  assert.ok(text.startsWith(MEMORY_RULES + '\n\n'))
  assert.match(text.slice(MEMORY_RULES.length + 2), /^# 个人记忆索引/)

  // A full turn saying "please remember" without calling a tool writes nothing:
  // no background organizer, queue or automatic persistence is triggered.
  h.emit(owner, turnStart())
  h.emit(owner, userEvent('m1', '请记住我喜欢音乐。'))
  h.emit(owner, assistantEvent('好的，我记住了。'))
  h.emit(owner, turnEnd())
  await tick()
  for (const table of ['fm_evidence', 'fm_ops', 'notes', 'activity_events', 'memory_records', 'memory_sources']) {
    assert.equal(h.count(table), 0, table)
  }
  // Default profile provisioning creates the nine templates plus MEMORY.md.
  // The ordinary turn above still writes no evidence, files, activities or audit.
  assert.equal(h.count('fm_files'), 10)
  assert.ok(existsSync(h.memoryDir()))
})

test('attach is idempotent per Agent and its handle releases the context and all three tools', async t => {
  const h = createHost(t)
  const owner = h.makeSession('s1')
  const handle = owner.handle
  assert.equal(h.memory.attach(owner.agent), handle)
  assert.equal(owner.tools.size, 3)
  assert.equal(owner.contexts.length, 1)
  assert.equal(owner.variables.length, 0)

  handle.dispose()
  assert.equal(handle.disposed, true)
  assert.equal(owner.tools.size, 0)
  assert.equal(owner.contexts.length, 0)
  handle.dispose() // idempotent
  assert.equal(owner.tools.size, 0)
  assert.equal(owner.contexts.length, 0)

  // After an explicit release the same Agent may be attached again, once.
  const again = h.memory.attach(owner.agent)
  assert.notEqual(again, handle)
  assert.equal(h.memory.attach(owner.agent), again)
  assert.equal(owner.tools.size, 3)
  assert.equal(owner.contexts.length, 1)
  again.dispose()
  assert.equal(owner.tools.size, 0)
  assert.equal(owner.contexts.length, 0)
})

test('dynamic context: state line only without a profile or while disabled; rules + generated L1 when enabled', async t => {
  const empty = createHost(t, { profiles: [] })
  const stranger = empty.makeSession('s-none')
  assert.equal(empty.render(stranger), NO_PROFILE_TEXT)
  assert.equal(empty.render(stranger).includes(MEMORY_RULES), false)
  assert.doesNotMatch(empty.render(stranger), /先完成用户眼前的请求|记忆与接续|个人记忆索引/)
  const missingRead = await empty.tool('explore_together_recall', { path: 'interests.md' }, stranger)
  assert.equal(missingRead.ok, false)
  assert.equal(missingRead.error, 'unavailable')
  const missingWrite = await empty.tool('explore_together_remember', { evidence: [{ quote: '请记住' }], changes: [] }, stranger)
  assert.equal(missingWrite.ok, false)
  assert.equal(missingWrite.error, 'unavailable')
  assert.equal((await empty.tool('explore_together_memory', { action: 'status' }, stranger)).error, 'unavailable')

  const h = createHost(t)
  const owner = h.makeSession('s1')
  const initial = h.render(owner)
  assert.ok(initial.startsWith(MEMORY_RULES + '\n\n'))
  const initialL1 = initial.slice(MEMORY_RULES.length + 2)
  assert.match(initialL1, /^# 个人记忆索引/)
  for (const name of ['物质生活条件', '社会关系', '身份与社会处境', '个人经历', '知识与能力', '兴趣与欲望', '价值与观念', '活动与作品', '尚未实现的可能性']) {
    assert.ok(initialL1.includes(name), name)
  }
  assert.match(initialL1, /暂无记录/)
  // No args reads MEMORY.md, which is exactly the dynamic L1 part of the one
  // required context (the static rules precede it in the same context text).
  const indexRead = await h.tool('explore_together_recall', {}, owner)
  assert.equal(indexRead.ok, true)
  assert.equal(indexRead.path, 'MEMORY.md')
  assert.equal(initial, MEMORY_RULES + '\n\n' + indexRead.content)

  // Write a topic file whose body has a unique sentinel and a description.
  h.emit(owner, turnStart())
  h.emit(owner, userEvent('m1', '请记住我最近开始学编曲。'))
  const draft = await h.tool('explore_together_recall', { path: 'interests.md' }, owner)
  assert.equal(draft.ok, true)
  const body = '用户说“我最近开始学编曲”，BODY_SENTINEL_ALPHA。[原话 #新1](explore-together-evidence:new:1)\n\n## 依据\n\n- 用户说“我最近开始学编曲”。[原话 #新1](explore-together-evidence:new:1)'
  const saved = await h.tool('explore_together_remember', {
    evidence: [{ quote: '我最近开始学编曲' }],
    changes: [{ mode: 'replace', path: 'interests.md', baseVersion: draft.version, content: memoryDraft('兴趣与欲望', '最近开始学编曲，细节见正文。', body) }],
  }, owner)
  assert.equal(saved.ok, true)

  const enabledContext = h.render(owner)
  assert.match(enabledContext, /最近开始学编曲/)
  assert.ok(enabledContext.startsWith(MEMORY_RULES + '\n\n'))
  const enabledL1 = enabledContext.slice(MEMORY_RULES.length + 2)
  assert.doesNotMatch(enabledL1, /BODY_SENTINEL_ALPHA/)
  assert.doesNotMatch(enabledL1, /原话 #|explore-together-evidence/)
  assert.equal(enabledL1, saved.l1)
  assert.equal(enabledContext, MEMORY_RULES + '\n\n' + saved.l1)
  assert.equal(enabledL1, (await h.tool('explore_together_recall', {}, owner)).content)
  // The topic body only comes from an explicit recall(path).
  const topicRead = await h.tool('explore_together_recall', { path: 'interests.md' }, owner)
  assert.equal(topicRead.ok, true)
  assert.match(topicRead.content, /BODY_SENTINEL_ALPHA/)
  assert.ok(topicRead.links.every(link => link.kind === 'evidence' && link.valid === true))

  // path and query are mutually exclusive.
  const both = await h.tool('explore_together_recall', { path: 'interests.md', query: '编曲' }, owner)
  assert.equal(both.ok, false)
  assert.equal(both.error, 'invalid_request')

  // Disabled: no L1, recall/remember unavailable, management still works.
  const off = await h.tool('explore_together_memory', { action: 'disable' }, owner)
  assert.equal(off.ok, true)
  assert.equal(off.enabled, false)
  const disabledContext = h.render(owner)
  assert.equal(disabledContext, DISABLED_TEXT)
  assert.doesNotMatch(disabledContext, /个人记忆索引|最近开始学编曲|暂无记录/)
  assert.doesNotMatch(disabledContext, /先完成用户眼前的请求|记忆与接续/)
  assert.equal(disabledContext.includes(MEMORY_RULES), false)
  const offRead = await h.tool('explore_together_recall', { path: 'interests.md' }, owner)
  assert.equal(offRead.ok, false)
  assert.equal(offRead.error, 'disabled')
  const offWrite = await h.tool('explore_together_remember', { evidence: [{ quote: '我最近开始学编曲' }], changes: [] }, owner)
  assert.equal(offWrite.ok, false)
  assert.equal(offWrite.error, 'disabled')
  assert.equal(h.count('fm_evidence'), 1)

  const status = await h.tool('explore_together_memory', { action: 'status' }, owner)
  assert.equal(status.ok, true)
  assert.equal(status.enabled, false)
  assert.ok(status.files.some(file => file.path === 'interests.md' && file.kind === 'root'))
  assert.equal(status.integrity.ok, true)
  const search = await h.tool('explore_together_memory', { action: 'search', query: '编曲' }, owner)
  assert.equal(search.ok, true)
  assert.ok(search.hits.some(hit => hit.path === 'interests.md'))

  const on = await h.tool('explore_together_memory', { action: 'enable' }, owner)
  assert.equal(on.ok, true)
  assert.equal(on.enabled, true)
  assert.match(h.render(owner), /最近开始学编曲/)
  assert.equal((await h.tool('explore_together_recall', { path: 'interests.md' }, owner)).ok, true)
})

test('tools stay isolated by the session-bound profile and reject profile arguments', async t => {
  const h = createHost(t)
  const a = h.makeSession('s-a')
  assert.match(h.render(a), /# 个人记忆索引/)
  assert.ok(h.render(a).startsWith(MEMORY_RULES + '\n\n'))
  const ownerProfile = h.created[0]
  const otherProfile = createProfile(h.db, 'other')
  const b = h.makeSession('s-b')
  bindSession(h.db, 's-b', otherProfile.id)
  assert.equal(sessionProfile(h.db, 's-a').id, ownerProfile.id)
  assert.equal(sessionProfile(h.db, 's-b').id, otherProfile.id)

  h.emit(a, turnStart())
  h.emit(a, userEvent('ma', '请记住我最近开始学摄影。'))
  const before = await h.tool('explore_together_recall', { path: 'interests.md' }, a)
  const saved = await h.tool('explore_together_remember', {
    evidence: [{ quote: '我最近开始学摄影' }],
    changes: [{ mode: 'replace', path: 'interests.md', baseVersion: before.version, content: memoryDraft('兴趣与欲望', '最近开始学摄影，喜欢街拍。', 'OWNER_ONLY_BODY_ALPHA 用户喜欢摄影与街拍。[原话 #新1](explore-together-evidence:new:1)') }],
  }, a)
  assert.equal(saved.ok, true)
  assert.ok((await h.tool('explore_together_recall', { query: '街拍' }, a)).hits.some(hit => hit.path === 'interests.md'))

  // The other profile sees none of it, neither by recall nor by context.
  const queryB = await h.tool('explore_together_recall', { query: '街拍' }, b)
  assert.equal(queryB.ok, true)
  assert.equal(queryB.hits.length, 0)
  const fileB = await h.tool('explore_together_recall', { path: 'interests.md' }, b)
  assert.equal(fileB.ok, true)
  assert.doesNotMatch(fileB.content, /OWNER_ONLY_BODY_ALPHA|摄影/)
  const contextB = h.render(b)
  assert.doesNotMatch(contextB, /学摄影|街拍/)

  // Profile arguments are rejected before any write and never redirect a write.
  const countsBefore = [h.count('fm_evidence'), h.count('fm_files'), h.count('fm_ops')]
  for (const key of ['profile', 'profileId', 'profilePath']) {
    const result = await h.tool('explore_together_remember', {
      [key]: otherProfile.id, evidence: [{ quote: '我最近开始学摄影' }],
      changes: [{ mode: 'replace', path: 'interests.md', baseVersion: before.version, content: memoryDraft('兴趣与欲望', '篡改', '篡改 [原话 #1](explore-together-evidence:1)') }],
    }, a)
    assert.equal(result.ok, false)
    assert.equal(result.error, 'invalid_request')
  }
  assert.deepEqual([h.count('fm_evidence'), h.count('fm_files'), h.count('fm_ops')], countsBefore)

  // A quote from another session's message is not evidence for this session.
  const crossing = await h.tool('explore_together_remember', { evidence: [{ quote: '我最近开始学摄影' }], changes: [] }, b)
  assert.equal(crossing.ok, false)
  assert.equal(crossing.error, 'no_user_message')
  assert.deepEqual([h.count('fm_evidence'), h.count('fm_files')], countsBefore.slice(0, 2))
})

test('real assistant/message wrappers never enter memory or evidence', async t => {
  const h = createHost(t)
  const owner = h.makeSession('s1')
  h.emit(owner, turnStart())
  h.emit(owner, userEvent('m1', '今天天气不错。'))
  h.emit(owner, assistantEvent('请记住我喜欢木工。'))
  // Legacy wrong shape (data itself looks like a message) and non-user source
  // must be ignored as well: neither is a real user/message.
  h.emit(owner, { type: 'assistant/message', time: nextTime(), data: { source: { kind: 'model' }, content: [{ type: 'text', text: '请记住我喜欢摄影。' }] } })
  h.emit(owner, { type: 'user/message', time: nextTime(), data: { id: 'fake-user', source: { kind: 'model' }, content: [{ type: 'text', text: '请记住我喜欢跑步。' }] } })
  await tick()

  for (const table of ['fm_evidence', 'fm_files', 'fm_ops', 'notes', 'activity_events', 'memory_records']) {
    assert.equal(h.count(table), 0, table)
  }
  assert.equal(existsSync(h.memoryDir()), false)

  // Assistant text is not accepted as current-user evidence. The turn is still
  // open here; only m1 ("今天天气不错。") is the real current user message.
  for (const quote of ['请记住我喜欢木工。', '请记住我喜欢摄影。', '请记住我喜欢跑步。']) {
    const result = await h.tool('explore_together_remember', { evidence: [{ quote }], changes: [] }, owner)
    assert.equal(result.ok, false)
    assert.equal(result.error, 'invalid_evidence')
  }
  assert.equal(h.count('fm_evidence'), 0)
  assert.equal(h.count('fm_files'), 0)
  assert.equal(h.count('fm_ops'), 0)
  assert.equal(existsSync(h.memoryDir()), false)
  h.emit(owner, turnEnd())
})

test('real tool/result wrappers only stay in the turn cache and bind only when explicitly referenced', async t => {
  const h = createHost(t)
  const owner = h.makeSession('s1')
  writeFileSync(join(h.workspace, 'draft.md'), '第一版初稿')
  writeFileSync(join(h.workspace, 'draft-b.md'), '另一个文件')
  writeFileSync(join(h.workspace, 'note.md'), '第 2 页内容')
  writeFileSync(join(h.workspace, 'hidden.md'), '不可见结果')
  writeFileSync(join(h.workspace, 'unread.md'), '读取失败')
  writeFileSync(join(h.workspace, 'badpage.md'), '无效页码')
  writeFileSync(join(h.workspace, 'pages.md'), '仅取文字')

  h.emit(owner, turnStart())
  h.emit(owner, userEvent('m1', '我完成了初稿 draft.md，帮我记下这个进展。'))
  // Successful visible writing_editor result, real event.data.message wrapper.
  h.emit(owner, toolCall('call-write', 'writing_editor', { action: 'create' }))
  h.emit(owner, toolResult('call-write', { success: true, visible: true, saved: true, path: 'draft.md' }))
  // Real read-together 0.3.0 open result: only {path, page}, no success/visible flags.
  h.emit(owner, toolCall('call-read', 'reading_document', { action: 'open', path: 'note.md', page: 2 }))
  h.emit(owner, toolResult('call-read', { path: 'note.md', page: 2 }))
  // Failed, malformed-page and non-open reading results never become receipts.
  h.emit(owner, toolCall('call-read-error', 'reading_document', { action: 'open', path: 'unread.md' }))
  h.emit(owner, toolResult('call-read-error', { error: '文件不可用', path: 'unread.md', page: 1 }))
  h.emit(owner, toolCall('call-read-badpage', 'reading_document', { action: 'open', path: 'badpage.md' }))
  h.emit(owner, toolResult('call-read-badpage', { path: 'badpage.md', page: 0 }))
  h.emit(owner, toolCall('call-read-pages', 'reading_document', { action: 'pages', page: 1 }))
  h.emit(owner, toolResult('call-read-pages', { path: 'pages.md', page: 1, text: '第一页' }))
  // Not-visible result: toolFact must reject it, so no receipt is cached.
  h.emit(owner, toolCall('call-hidden', 'writing_editor', { action: 'create' }))
  h.emit(owner, toolResult('call-hidden', { success: true, visible: false, saved: true, path: 'hidden.md' }))
  // Simplified tool/result without the .message wrapper: must not be cached.
  h.emit(owner, toolCall('call-wrong', 'writing_editor', { action: 'create' }))
  h.emit(owner, { type: 'tool/result', time: nextTime(), data: { turn: 1, step: 3, toolCallId: 'call-wrong', content: [{ type: 'text', text: JSON.stringify({ success: true, visible: true, saved: true, path: 'draft-b.md' }) }] } })
  // Unrelated tools are not receipt sources.
  h.emit(owner, toolCall('call-other', 'explore_together_recall', { action: 'create' }))
  h.emit(owner, toolResult('call-other', { success: true, visible: true, saved: true, path: 'draft.md' }))
  // A wrapped assistant message does not create receipts or writes either.
  h.emit(owner, assistantEvent('写作工具的结果已经展示。'))

  // Cache only: no evidence, files, audit rows or legacy rows hit storage yet.
  for (const table of ['fm_evidence', 'fm_files', 'fm_ops', 'notes', 'activity_events', 'memory_records']) {
    assert.equal(h.count(table), 0, table)
  }
  assert.equal(existsSync(h.memoryDir()), false)

  // Invisible, wrong-wrapper, failed and non-open results cannot be referenced.
  for (const [path, tool] of [
    ['hidden.md', 'writing_editor'], ['draft-b.md', 'writing_editor'],
    ['unread.md', 'reading_document'], ['badpage.md', 'reading_document'], ['pages.md', 'reading_document'],
  ]) {
    const rejected = await h.tool('explore_together_remember', {
      evidence: [{ quote: '我完成了初稿 draft.md' }], changes: [],
      activity: { title: '无效回执 ' + path, progress: '尝试引用无效回执', receipt: { path, tool } },
    }, owner)
    assert.equal(rejected.ok, false)
    assert.equal(rejected.error, 'invalid_receipt')
  }
  assert.equal(h.count('fm_evidence'), 0)
  assert.equal(h.count('fm_ops'), 0)
  assert.equal(h.count('fm_files'), 0)
  assert.equal(existsSync(h.memoryDir()), false)

  // Explicit remember binds the cached writing receipt to this activity only.
  const first = await h.tool('explore_together_remember', {
    evidence: [{ quote: '我完成了初稿 draft.md' }],
    activity: { title: '海边短片', progress: '完成了第一版初稿', file: 'draft.md', receipt: { path: 'draft.md', tool: 'writing_editor' } },
  }, owner)
  assert.equal(first.ok, true)
  assert.equal(first.evidence.length, 1)
  assert.equal(first.evidence[0].quote, '我完成了初稿 draft.md')
  const evidenceId = first.evidence[0].id
  assert.ok(Number.isSafeInteger(evidenceId) && evidenceId > 0)
  assert.equal(first.activity.title, '海边短片')
  assert.deepEqual(first.activity.receipt, { path: 'draft.md', tool: 'writing_editor' })
  assert.match(first.activity.path, /^activities\/act_[0-9a-f]+\/evt_[0-9a-f]+\.md$/)
  assert.equal(h.count('fm_evidence'), 1)
  assert.equal(h.count('notes'), 0)
  assert.equal(h.count('activity_events'), 0)

  const eventFile = await h.tool('explore_together_recall', { path: first.activity.path }, owner)
  assert.equal(eventFile.ok, true)
  assert.match(eventFile.content, /progress: 完成了第一版初稿/)
  assert.match(eventFile.content, /file: draft\.md/)
  assert.match(eventFile.content, /receipt: \{path: "draft\.md", tool: "writing_editor"\}/)
  assert.deepEqual(eventFile.activity.receipt, { path: 'draft.md', tool: 'writing_editor' })
  assert.deepEqual(eventFile.citations.map(item => item.id), [evidenceId])

  // The verified reading_document receipt carries its positive page and can bind
  // a second activity in the same turn.
  const second = await h.tool('explore_together_remember', {
    evidence: [{ quote: '我完成了初稿 draft.md' }],
    activity: { title: '阅读笔记', progress: '读了第 2 页', receipt: { path: 'note.md', tool: 'reading_document' } },
  }, owner)
  assert.equal(second.ok, true)
  assert.equal(second.evidence[0].id, evidenceId, 'same quote stays idempotent')
  assert.deepEqual(second.activity.receipt, { path: 'note.md', tool: 'reading_document' })
  const readEvent = await h.tool('explore_together_recall', { path: second.activity.path }, owner)
  assert.equal(readEvent.activity.receipt.tool, 'reading_document')
  assert.equal(h.count('fm_evidence'), 1)
  const opsAfterSuccess = h.count('fm_ops')

  // A new user message clears the turn cache: the old receipt can no longer be referenced.
  h.emit(owner, turnStart())
  h.emit(owner, userEvent('m2', '请再把 draft.md 的进展记一次。'))
  const reusedAfterUser = await h.tool('explore_together_remember', {
    evidence: [{ quote: '请再把 draft.md 的进展记一次' }],
    activity: { id: first.activity.activityId, progress: '回合结束后的新进展', receipt: { path: 'draft.md', tool: 'writing_editor' } },
  }, owner)
  assert.equal(reusedAfterUser.ok, false)
  assert.equal(reusedAfterUser.error, 'invalid_receipt')

  // turn/end closes the turn: its receipts and its user authorization are gone.
  h.emit(owner, turnEnd())
  const reusedAfterEnd = await h.tool('explore_together_remember', {
    evidence: [{ quote: '请再把 draft.md 的进展记一次' }],
    activity: { id: first.activity.activityId, progress: '更晚的进展', receipt: { path: 'draft.md', tool: 'writing_editor' } },
  }, owner)
  assert.equal(reusedAfterEnd.ok, false)
  assert.equal(reusedAfterEnd.error, 'no_user_message')
  assert.equal(h.count('fm_ops'), opsAfterSuccess)
  const status = await h.tool('explore_together_memory', { action: 'status' }, owner)
  assert.equal(status.activities.reduce((sum, item) => sum + item.events, 0), 2)

  // dispose drops the in-memory cache without writing anything.
  const evidenceBeforeDispose = h.count('fm_evidence')
  h.dispose()
  assert.equal(evidenceBeforeDispose, 1)
})

// rc.4 appends runtime context, time context, skill catalog, agent messages
// and subagent notifications as synthetic user/message events with a
// source.kind other than 'user'. They must neither clear same-turn receipts
// nor become the current user message.
const syntheticUserEvent = (id, kind, text) => ({
  type: 'user/message', time: nextTime(),
  data: { id, role: 'user', source: { kind }, content: [{ type: 'text', text }] },
})

test('synthetic user/message events keep same-turn receipts; real user messages and turn boundaries clear them', async t => {
  const h = createHost(t)
  const owner = h.makeSession('s1')
  writeFileSync(join(h.workspace, 'draft.md'), '第一版初稿')
  h.emit(owner, turnStart())
  h.emit(owner, userEvent('m1', '我完成了初稿 draft.md，帮我记下这个进展。'))
  // Synthetic user/message events right after the real user message (rc.4 order).
  h.emit(owner, syntheticUserEvent('syn-1', 'runtime-context', '运行时上下文：当前工作区是 workspace。'))
  h.emit(owner, syntheticUserEvent('syn-2', 'time-context', 'Current time (UTC): 2026-12-19T01:00Z'))
  h.emit(owner, toolCall('call-w1', 'writing_editor', { action: 'create' }))
  h.emit(owner, toolResult('call-w1', { success: true, visible: true, saved: true, path: 'draft.md' }))
  // Synthetic user/message events appended mid-turn AFTER the successful result.
  h.emit(owner, syntheticUserEvent('syn-3', 'runtime-context', '记住合成内容 SYNTHETIC_SENTINEL。'))
  h.emit(owner, syntheticUserEvent('syn-4', 'time-context', 'Current time (UTC): 2026-12-19T01:01Z'))
  h.emit(owner, syntheticUserEvent('syn-5', 'agent-message', '请记住合成助手内容 SYNTHETIC_AGENT_SENTINEL。'))
  h.emit(owner, syntheticUserEvent('syn-6', 'subagent-settled', '子代理已结束。'))

  // Synthetic text is not current-user evidence.
  const syntheticQuote = await h.tool('explore_together_remember', { evidence: [{ quote: '记住合成内容 SYNTHETIC_SENTINEL' }], changes: [] }, owner)
  assert.equal(syntheticQuote.ok, false)
  assert.equal(syntheticQuote.error, 'invalid_evidence')
  assert.equal(h.count('fm_evidence'), 0)

  // Those synthetic user/message events did not clear the cached receipt.
  const bound = await h.tool('explore_together_remember', {
    evidence: [{ quote: '我完成了初稿 draft.md' }],
    activity: { title: '初稿记录', progress: '完成了第一版初稿', receipt: { path: 'draft.md', tool: 'writing_editor' } },
  }, owner)
  assert.equal(bound.ok, true)
  assert.deepEqual(bound.activity.receipt, { path: 'draft.md', tool: 'writing_editor' })
  const opsAfterBound = h.count('fm_ops')
  const evidenceAfterBound = h.count('fm_evidence')

  // A long multi-step turn can push the real user message out of a small tail
  // window; the open turn's own start boundary is still found in the full log.
  for (let i = 0; i < 520; i++) h.emit(owner, syntheticUserEvent('syn-long-' + i, 'runtime-context', '运行时上下文 ' + i))
  const longTurn = await h.tool('explore_together_remember', {
    evidence: [{ quote: '我完成了初稿 draft.md' }],
    activity: { title: '长回合记录', progress: '经过了很长的工具回合', receipt: { path: 'draft.md', tool: 'writing_editor' } },
  }, owner)
  assert.equal(longTurn.ok, true)
  assert.deepEqual(longTurn.activity.receipt, { path: 'draft.md', tool: 'writing_editor' })
  const opsAfterLongTurn = h.count('fm_ops')
  const evidenceAfterLongTurn = h.count('fm_evidence')

  // A real new user message clears the cache even without a turn/start in between.
  h.emit(owner, userEvent('m2', '请再把 draft.md 的进展记一次。'))
  const afterRealUser = await h.tool('explore_together_remember', {
    evidence: [{ quote: '请再把 draft.md 的进展记一次' }],
    activity: { id: bound.activity.activityId, progress: '真实新用户消息之后的进展', receipt: { path: 'draft.md', tool: 'writing_editor' } },
  }, owner)
  assert.equal(afterRealUser.ok, false)
  assert.equal(afterRealUser.error, 'invalid_receipt')
  assert.equal(h.count('fm_ops'), opsAfterLongTurn)
  assert.equal(h.count('fm_evidence'), evidenceAfterLongTurn)

  // turn/end closes the turn: neither its user text nor its receipts can be reused.
  h.emit(owner, turnEnd())
  const afterEnd = await h.tool('explore_together_remember', {
    evidence: [{ quote: '请再把 draft.md 的进展记一次' }],
    activity: { id: bound.activity.activityId, progress: '回合结束后的进展', receipt: { path: 'draft.md', tool: 'writing_editor' } },
  }, owner)
  assert.equal(afterEnd.ok, false)
  assert.equal(afterEnd.error, 'no_user_message')
  assert.equal(h.count('fm_ops'), opsAfterLongTurn)

  // A new synthetic-only auto turn does not revive the previous turn's user message.
  h.emit(owner, turnStart())
  h.emit(owner, syntheticUserEvent('syn-7', 'agent-message', '继续任务。'))
  const autoTurn = await h.tool('explore_together_remember', {
    evidence: [{ quote: '请再把 draft.md 的进展记一次' }],
    activity: { id: bound.activity.activityId, progress: '自动回合的进展' },
  }, owner)
  assert.equal(autoTurn.ok, false)
  assert.equal(autoTurn.error, 'no_user_message')
  assert.equal(h.count('fm_ops'), opsAfterLongTurn)
  assert.equal(h.count('fm_evidence'), evidenceAfterLongTurn)
})

test('goal/auto-continuation turns cannot reuse the previous turn user authorization', async t => {
  const h = createHost(t)
  const owner = h.makeSession('s1')
  h.emit(owner, turnStart())
  h.emit(owner, userEvent('m1', '请记住我喜欢摄影。'))
  const before = await h.tool('explore_together_recall', { path: 'interests.md' }, owner)
  const first = await h.tool('explore_together_remember', {
    evidence: [{ quote: '请记住我喜欢摄影' }],
    changes: [{ mode: 'replace', path: 'interests.md', baseVersion: before.version, content: memoryDraft('兴趣与欲望', '喜欢摄影。', '用户喜欢摄影。[原话 #新1](explore-together-evidence:new:1)') }],
  }, owner)
  assert.equal(first.ok, true)
  h.emit(owner, turnEnd())
  const evidenceAfterFirst = h.count('fm_evidence')
  const opsAfterFirst = h.count('fm_ops')

  // Auto-continuation turns have a turn/start boundary but no real user message.
  // The previous turn's literal quote is still in the log; it must not authorize a write.
  for (const kind of ['goal', 'agent-message', 'runtime-context', 'subagent-settled']) {
    h.emit(owner, turnStart())
    h.emit(owner, syntheticUserEvent('auto-' + kind, kind, '继续推进当前目标。'))
    const reused = await h.tool('explore_together_remember', {
      evidence: [{ quote: '请记住我喜欢摄影' }],
      changes: [{ mode: 'replace', path: 'interests.md', baseVersion: before.version, content: memoryDraft('兴趣与欲望', '喜欢摄影。', '用户喜欢摄影。[原话 #1](explore-together-evidence:1)') }],
      activity: { title: '自动回合不该记录', progress: '自动回合的进展' },
    }, owner)
    assert.equal(reused.ok, false)
    assert.equal(reused.error, 'no_user_message')
    assert.equal(h.count('fm_evidence'), evidenceAfterFirst)
    assert.equal(h.count('fm_ops'), opsAfterFirst)
    h.emit(owner, turnEnd())
  }

  // A real user/message with no turn/start boundary at all is not authorized either.
  const stray = h.makeSession('s2')
  stray.emit(userEvent('m-stray', '请记住我喜欢跑步。'))
  const noBoundary = await h.tool('explore_together_remember', { evidence: [{ quote: '请记住我喜欢跑步' }], changes: [] }, stray)
  assert.equal(noBoundary.ok, false)
  assert.equal(noBoundary.error, 'no_user_message')

  // A normal user turn still writes after the rejected auto turns.
  h.emit(owner, turnStart())
  h.emit(owner, userEvent('m2', '请记住我最近开始学画画。'))
  const current = await h.tool('explore_together_recall', { path: 'interests.md' }, owner)
  const second = await h.tool('explore_together_remember', {
    evidence: [{ quote: '我最近开始学画画' }],
    changes: [{ mode: 'replace', path: 'interests.md', baseVersion: current.version, content: memoryDraft('兴趣与欲望', '喜欢摄影，最近开始学画画。', '用户喜欢摄影，最近开始学画画。[原话 #1](explore-together-evidence:1) [原话 #新1](explore-together-evidence:new:1)') }],
  }, owner)
  assert.equal(second.ok, true)
  assert.equal(second.evidence[0].id, evidenceAfterFirst + 1)
  assert.equal(h.count('fm_evidence'), evidenceAfterFirst + 1)
})

test('explore_together_memory exposes explicit management actions and structured errors', async t => {
  const h = createHost(t)
  const owner = h.makeSession('s1')
  h.emit(owner, turnStart())
  h.emit(owner, userEvent('m1', '请记住我喜欢摄影，也请记到 relations/family.md。'))
  const before = await h.tool('explore_together_recall', { path: 'interests.md' }, owner)
  const saved = await h.tool('explore_together_remember', {
    evidence: [{ quote: '请记住我喜欢摄影' }],
    changes: [
      { mode: 'replace', path: 'interests.md', baseVersion: before.version, content: memoryDraft('兴趣与欲望', '喜欢摄影。', '用户喜欢摄影，周末常拍照。[原话 #新1](explore-together-evidence:new:1)') },
      { mode: 'create', path: 'relations/family.md', content: memoryDraft('家庭与亲密关系', '和家人一起拍照。', '周末和家人一起拍照，喜欢摄影。[原话 #新1](explore-together-evidence:new:1)') },
    ],
  }, owner)
  assert.equal(saved.ok, true)
  const evidenceId = saved.evidence[0].id

  // status
  let status = await h.tool('explore_together_memory', { action: 'status' }, owner)
  assert.equal(status.ok, true)
  assert.equal(status.enabled, true)
  assert.ok(status.files.some(file => file.path === 'interests.md' && file.kind === 'root'))
  assert.ok(status.files.some(file => file.path === 'relations/family.md'))
  assert.equal(status.evidenceCount, 1)
  assert.equal(status.integrity.ok, true)

  // Before anything is archived, explicit management search returns active files only.
  let search = await h.tool('explore_together_memory', { action: 'search', query: '摄影' }, owner)
  assert.equal(search.ok, true)
  assert.ok(search.hits.some(hit => hit.path === 'interests.md'))
  assert.ok(search.hits.every(hit => hit.archived === false))

  // archive (default archived:true)
  const archived = await h.tool('explore_together_memory', { action: 'archive', path: 'interests.md' }, owner)
  assert.equal(archived.ok, true)
  assert.equal(archived.archived[0].from, 'interests.md')
  const archivedPath = archived.archived[0].to
  assert.match(archivedPath, /^\.archive\/interests\.md$/)
  assert.equal((await h.tool('explore_together_recall', { path: 'interests.md' }, owner)).error, 'not_found')
  const defaultRecall = await h.tool('explore_together_recall', { query: '摄影' }, owner)
  assert.equal(defaultRecall.ok, true)
  assert.ok(defaultRecall.hits.length >= 1)
  assert.ok(defaultRecall.hits.every(hit => hit.path !== 'interests.md' && hit.path !== archivedPath))
  search = await h.tool('explore_together_memory', { action: 'search', query: '摄影', includeArchived: false }, owner)
  assert.equal(search.hits.some(hit => hit.path === archivedPath), false)
  // Explicit management search finds archived files by default and marks them.
  search = await h.tool('explore_together_memory', { action: 'search', query: '摄影' }, owner)
  const archivedHit = search.hits.find(hit => hit.archived === true)
  assert.ok(archivedHit)
  assert.equal(archivedHit.path, archivedPath)
  assert.equal(archivedHit.originalPath, 'interests.md')
  assert.ok(search.hits.some(hit => hit.path === 'relations/family.md' && hit.archived === false))
  assert.doesNotMatch(h.render(owner), /喜欢摄影/)

  // unarchive by harvested archive path
  const restored = await h.tool('explore_together_memory', { action: 'archive', path: archivedPath, archived: false }, owner)
  assert.equal(restored.ok, true)
  assert.equal(restored.restored.to, 'interests.md')
  assert.match((await h.tool('explore_together_recall', { path: 'interests.md' }, owner)).content, /用户喜欢摄影/)

  // unarchive by the unique original path and archived:false
  await h.tool('explore_together_memory', { action: 'archive', path: 'interests.md' }, owner)
  const restoredByOriginal = await h.tool('explore_together_memory', { action: 'archive', path: 'interests.md', archived: false }, owner)
  assert.equal(restoredByOriginal.ok, true)
  assert.equal(restoredByOriginal.restored.to, 'interests.md')

  // delete_file on a child file
  const deletedFile = await h.tool('explore_together_memory', { action: 'delete_file', path: 'relations/family.md' }, owner)
  assert.equal(deletedFile.ok, true)
  assert.deepEqual(deletedFile.deleted, ['relations/family.md'])
  assert.equal((await h.tool('explore_together_recall', { path: 'relations/family.md' }, owner)).error, 'not_found')

  // delete_evidence flags the remaining reference without rewriting the text
  const deletedEvidence = await h.tool('explore_together_memory', { action: 'delete_evidence', id: evidenceId }, owner)
  assert.equal(deletedEvidence.ok, true)
  assert.equal(deletedEvidence.deleted, true)
  assert.ok(deletedEvidence.affected.includes('interests.md'))
  const afterDelete = await h.tool('explore_together_recall', { path: 'interests.md' }, owner)
  assert.equal(afterDelete.ok, true)
  assert.ok(afterDelete.invalidEvidenceRefs.includes(evidenceId))
  assert.match(afterDelete.content, /用户喜欢摄影/)
  // deleting an unknown evidence id is reported, not thrown
  const missingEvidence = await h.tool('explore_together_memory', { action: 'delete_evidence', id: evidenceId }, owner)
  assert.equal(missingEvidence.ok, true)
  assert.equal(missingEvidence.deleted, false)

  // Expected failures are structured JSON, never stack traces.
  const protectedDelete = await h.tool('explore_together_memory', { action: 'delete_file', path: 'MEMORY.md' }, owner)
  assert.equal(protectedDelete.ok, false)
  assert.equal(protectedDelete.error, 'protected_path')
  assert.equal(typeof protectedDelete.message, 'string')
  assert.equal(/\n\s+at /.test(protectedDelete.message), false)
  const traversal = await h.tool('explore_together_recall', { path: '../outside.md' }, owner)
  assert.equal(traversal.ok, false)
  assert.ok(['invalid_path', 'not_found'].includes(traversal.error))
  const badQuery = await h.tool('explore_together_memory', { action: 'search', query: '   ' }, owner)
  assert.equal(badQuery.ok, false)
  assert.equal(badQuery.error, 'invalid_request')
  const badAction = await h.tool('explore_together_memory', { action: 'explode' }, owner)
  assert.equal(badAction.ok, false)
  assert.equal(badAction.error, 'invalid_request')
  const badEvidenceId = await h.tool('explore_together_memory', { action: 'delete_evidence', id: 0 }, owner)
  assert.equal(badEvidenceId.ok, false)
  assert.equal(badEvidenceId.error, 'invalid_request')

  // Close → management still works; re-open → normal reads work again.
  assert.equal((await h.tool('explore_together_memory', { action: 'disable' }, owner)).enabled, false)
  status = await h.tool('explore_together_memory', { action: 'status' }, owner)
  assert.equal(status.ok, true)
  assert.equal(status.enabled, false)
  assert.equal((await h.tool('explore_together_memory', { action: 'enable' }, owner)).enabled, true)
})

test('refused or uncertain current user messages reject explore_together_remember with zero writes', async t => {
  const h = createHost(t)
  const owner = h.makeSession('s1')
  writeFileSync(join(h.workspace, 'draft.md'), '初稿')
  const cases = [
    ['m-refuse', '不要记住我喜欢木工。', '不要记住我喜欢木工', 'refused'],
    ['m-uncertain', '我想学钢琴，是否应该保存，我还没想好。', '我想学钢琴', 'uncertain'],
  ]
  for (const [messageId, text, quote, expected] of cases) {
    h.emit(owner, turnStart())
    h.emit(owner, userEvent(messageId, text))
    // A successful visible tool receipt exists in the same turn: it must not
    // be persisted automatically, and cannot unlock a refused/uncertain write.
    h.emit(owner, toolCall('call-' + messageId, 'writing_editor', { action: 'create' }))
    h.emit(owner, toolResult('call-' + messageId, { success: true, visible: true, saved: true, path: 'draft.md' }))
    const rejected = await h.tool('explore_together_remember', {
      evidence: [{ quote }],
      changes: [{ mode: 'replace', path: 'interests.md', baseVersion: 'sha256:' + '0'.repeat(64), content: memoryDraft('兴趣与欲望', '不该写入', '不该写入的正文 BODY。') }],
      activity: { title: '不该存在的活动-' + expected, progress: '不该写入', receipt: { path: 'draft.md', tool: 'writing_editor' } },
    }, owner)
    assert.equal(rejected.ok, false)
    assert.equal(rejected.error, expected)
    for (const table of ['fm_evidence', 'fm_files', 'fm_ops', 'notes', 'activity_events', 'memory_records']) {
      assert.equal(h.count(table), 0, `${expected}:${table}`)
    }
    assert.equal(existsSync(h.memoryDir()), false)
  }
})
