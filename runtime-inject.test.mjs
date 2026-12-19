// L1 regression tests for Host runtime injection (`dsh-explore-together/runtime`).
//
// The DSH host packages are not installed in this folder, so these tests use a
// small fake of the Host ctx and of per-Agent contexts. The fake mirrors the
// rc.4 contracts verified by the M0 POC:
//   - ctx.agentPresets.composedPreset(agent.ctx) reads the live composition;
//     presetForSession(agent.session) reads the recorded selection fallback;
//   - agent/created is serial+awaited with payload { agent, source, signal };
//   - agent.ctx.effect(fn) runs fn now and owns its returned cleanup;
//   - agent.ctx.tools.register / systemPrompt.context return disposers.
// Real assembly (required context in complete personas, tool visibility in
// chat/ptc) remains the lead's L3 acceptance.

import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Minimal stand-in for @deepseek-ai/dsh-tools/pipeline's NativeToolRegistry:
// own registrations plus included live sources, with named lookups.
const PIPELINE_STUB = 'data:text/javascript,' + encodeURIComponent(`
export class NativeToolRegistry {
  constructor(label = 'native') { this.label = label; this.entries = new Map(); this.sources = [] }
  register(tool) {
    if (this.entries.has(tool.name)) throw new Error('duplicate tool ' + tool.name)
    this.entries.set(tool.name, tool)
    let live = true
    return () => { if (!live) return; live = false; if (this.entries.get(tool.name) === tool) this.entries.delete(tool.name) }
  }
  include(source) {
    this.sources.push(source)
    return () => { const index = this.sources.indexOf(source); if (index >= 0) this.sources.splice(index, 1) }
  }
  getAll(scope) {
    const merged = new Map(this.entries)
    for (const source of this.sources) for (const tool of source.getAll(scope)) merged.set(tool.name, tool)
    return [...merged.values()]
  }
  get(name, scope) {
    for (const source of this.sources) { const tool = source.get(name, scope); if (tool) return tool }
    return this.entries.get(name)
  }
}
`)

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === '@deepseek-ai/dsh-tools') return { shortCircuit: true, url: 'data:text/javascript,export const defineTool=x=>x' }
    if (name === '@deepseek-ai/dsh-tools/pipeline') return { shortCircuit: true, url: PIPELINE_STUB }
    return next(name, context)
  },
})
test.after(() => hooks.deregister())

const runtime = await import('./runtime.mjs')
const { MEMORY_RULES, CONTEXT_NAME, DISABLED_TEXT } = await import('./agent.mjs')
const { connect } = await import('./store.mjs')
const { createProfile, listProfiles, setEnabled } = await import('./profiles.mjs')
const { NativeToolRegistry } = await import('@deepseek-ai/dsh-tools/pipeline')

const OFFICIAL = ['standard', 'chat', 'ptc', 'minimal', 'cordis']
const TOOL_NAMES = ['explore_together_memory', 'explore_together_recall', 'explore_together_remember']

function createRuntimeHost(t, { config, start = true } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'explore-together-runtime-')))
  const workspace = join(home, 'workspace')
  mkdirSync(workspace, { recursive: true })
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home

  const handlers = new Map()
  const effects = []
  const disposeHandlers = []
  const warnings = []
  const presetByCtx = new WeakMap()
  const presetBySession = new WeakMap()
  const liveAgents = new Map()
  let failComposed = false

  const removeHandler = (event, fn) => {
    const list = handlers.get(event)
    if (!list) return
    const index = list.indexOf(fn)
    if (index >= 0) list.splice(index, 1)
  }
  const ctx = {
    logger: {
      warn(...args) { warnings.push(args.map(value => value instanceof Error ? value.message : String(value)).join(' ')) },
      info() {}, debug() {},
    },
    // Host services named by inject. Only agentPresets and agents are read.
    tools: {}, systemPrompt: {},
    agents: { get(id) { return liveAgents.get(id) } },
    agentPresets: {
      composedPreset(agentCtx) {
        if (failComposed) throw new Error('composed boom')
        return presetByCtx.get(agentCtx)
      },
      presetForSession(session) { return presetBySession.get(session) ?? null },
    },
    on(event, fn) {
      if (event === 'dispose') {
        disposeHandlers.push(fn)
        return () => {}
      }
      handlers.set(event, [...(handlers.get(event) ?? []), fn])
      return () => removeHandler(event, fn)
    },
    effect(fn) {
      const cleanup = fn()
      let live = true
      const stop = () => {
        if (!live) return
        live = false
        cleanup?.()
      }
      effects.push(stop)
      return stop
    },
  }

  let hostDisposed = false
  const disposeHost = () => {
    if (hostDisposed) return
    hostDisposed = true
    for (const stop of effects.splice(0).reverse()) stop()
    handlers.delete('agent/created')
    handlers.delete('agent-preset/selected')
    handlers.delete('agent/status')
    handlers.delete('session/event')
    for (const fn of disposeHandlers.splice(0).reverse()) {
      try { fn() } catch { /* the real DbSync close is exercised by other tests */ }
    }
  }
  t.after(() => {
    try { disposeHost() } finally {
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
      rmSync(home, { recursive: true, force: true })
    }
  })

  const h = {
    home, workspace, ctx, warnings, handlers, effects, presetByCtx, presetBySession, liveAgents,
    disposeHost,
    setFailComposed(value) { failComposed = value === true },
    start(cfg) { runtime.apply(ctx, cfg ?? config) },
    // Simulates the registry's blank-session switch: DSH recomposes the same
    // live Agent in place and then emits agent-preset/selected with the
    // committed id. composedPreset and the recorded projection both change.
    select(agent, nextPreset) {
      presetByCtx.set(agent.ctx, nextPreset)
      presetBySession.set(agent.session, nextPreset)
      for (const fn of [...(handlers.get('agent-preset/selected') ?? [])]) fn(agent.session.id, nextPreset)
    },
    // Read the runtime's sqlite file through a separate short-lived connection.
    profiles() {
      const db = connect({ on() {} })
      try { return listProfiles(db) } finally { db.close() }
    },
    makeAgent({ id = 's1', preset, recorded, failAtToolRegister = 0 } = {}) {
      const session = { id, header: { cwd: workspace } }
      const tools = new Map()
      const contexts = new Map()
      const variables = []
      const scopeStops = []
      let registerCalls = 0
      let scopeDisposed = false
      // What the Host/preset layers would offer to this Agent. The chat root
      // wrapper must filter these down to web_search/web_fetch + memory tools.
      const hostTools = new Map(['web_search', 'web_fetch', 'cua_run_code', 'bash'].map(name => [name, { name, host: true }]))
      let root = null
      let rootDisposeCalls = 0
      let rootDispose = null
      let setRootCalls = 0
      // Minimal faithful ToolsService scope: register() fills the Agent layer;
      // setRoot() gives the root a live source of host + Agent registrations
      // (ctx.tools.setRoot includes the registrations the scope sees); get/
      // getAll route through the selected root once one is installed.
      const toolService = {
        register(tool) {
          registerCalls += 1
          if (failAtToolRegister && registerCalls === failAtToolRegister) throw new Error('register boom')
          if (tools.has(tool.name)) throw new Error('duplicate tool ' + tool.name)
          tools.set(tool.name, tool)
          let live = true
          return () => { if (!live) return; live = false; tools.delete(tool.name) }
        },
        setRoot(registry) {
          setRootCalls += 1
          if (root) throw new Error('Only one root tool registry may be installed in each scope')
          registry.include({
            get: (name, scope) => hostTools.get(name) ?? tools.get(name),
            getAll: () => [...hostTools.values(), ...tools.values()],
          })
          root = registry
          let live = true
          rootDispose = () => {
            rootDisposeCalls += 1
            if (!live) return
            live = false
            root = null
            rootDispose = null
          }
          return rootDispose
        },
        get(name, scope) {
          if (root) return root.get(name, scope)
          return tools.get(name) ?? hostTools.get(name)
        },
        getAll(scope) {
          if (root) return root.getAll(scope)
          return [...hostTools.values(), ...tools.values()]
        },
      }
      const agentCtx = {
        tools: toolService,
        systemPrompt: {
          variable(name) { variables.push(name) },
          context(value) {
            if (contexts.has(value.name)) throw new Error('duplicate context ' + value.name)
            contexts.set(value.name, value)
            let live = true
            return () => { if (!live) return; live = false; contexts.delete(value.name) }
          },
        },
        effect(fn) {
          const cleanup = fn()
          let live = true
          const stop = () => {
            if (!live) return
            live = false
            cleanup?.()
          }
          scopeStops.push(stop)
          return stop
        },
      }
      const agent = { id, session, ctx: agentCtx }
      if (preset !== undefined) presetByCtx.set(agentCtx, preset)
      if (recorded !== undefined) presetBySession.set(session, recorded)
      liveAgents.set(id, agent)
      return {
        agent, session, ctx: agentCtx, tools, toolService, hostTools, contexts, variables, scopeStops,
        names: () => [...tools.keys()].sort(),
        text: () => contexts.get(CONTEXT_NAME)?.text({ agent }),
        registerCalls: () => registerCalls,
        setRootCalls: () => setRootCalls,
        rootInstalled: () => root !== null,
        rootDisposeCalls: () => rootDisposeCalls,
        // Simulates Agent disposal: Cordis disposes the Agent scope's effects.
        disposeScope() {
          if (scopeDisposed) return
          scopeDisposed = true
          if (liveAgents.get(id) === agent) liveAgents.delete(id)
          for (const stop of scopeStops.splice(0).reverse()) stop()
          // Cordis also disposes the setRoot effect owned by the Agent scope.
          if (rootDispose) rootDispose()
        },
      }
    },
    async emitCreated(agent, extra = {}) {
      for (const fn of [...(handlers.get('agent/created') ?? [])]) {
        await fn({ agent, source: 'startup', signal: new AbortController().signal, ...extra })
      }
    },
    emitStatus(agent, status = 'running') {
      for (const fn of [...(handlers.get('agent/status') ?? [])]) fn({ agent, status })
    },
  }
  if (start) h.start()
  return h
}

test('static: runtime export, no explore-together preset/preset export, and only two Host rows in the patch', () => {
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.version, '0.11.0')
  assert.deepEqual(Object.keys(pkg.exports).sort(), ['.', './client', './package.json', './runtime'])
  assert.equal(pkg.exports['.'], './index.mjs')
  assert.equal(pkg.exports['./runtime'], './runtime.mjs')
  assert.equal(pkg.exports['./client'], './client.js')
  assert.equal(pkg.exports['./package.json'], './package.json')
  assert.equal(pkg.exports['./agent'], undefined)
  assert.equal(pkg.exports['./preset'], undefined)
  assert.equal(pkg.icon, './icons/icon.png')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  assert.deepEqual(pkg.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-settings-general', '@deepseek-ai/dsh-client-ui-conversation'])
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.engines.node, '>=24')
  assert.equal(pkg.engines.dsh, '>=0.3.0-rc.4')

  assert.equal(existsSync(new URL('./preset.mjs', import.meta.url)), false)
  assert.equal(existsSync(new URL('./preset.test.mjs', import.meta.url)), false)

  const patch = readFileSync(new URL('./cordis.patch.yml', import.meta.url), 'utf8')
  assert.equal((patch.match(/^\s*-\s+id:/gm) ?? []).length, 2)
  assert.match(patch, /-\s+id:\s*ka-explore-together-settings\s*\n\s*name:\s*dsh-explore-together\s*(?:\n|$)/)
  assert.match(patch, /-\s+id:\s*explore-together-memory-runtime\s*\n\s*name:\s*dsh-explore-together\/runtime\s*(?:\n|$)/)
  assert.doesNotMatch(patch, /@deepseek-ai\/dsh-agent-preset|dsh-explore-together\/agent|dsh-explore-together\/preset/)
  assert.doesNotMatch(patch, /^\s*plugins:/m)
  assert.doesNotMatch(patch, /^\s*config:/m)
  assert.doesNotMatch(patch, /name:\s*['"]?@/)

  assert.equal(runtime.name, 'dsh-explore-together-runtime')
  assert.deepEqual(runtime.inject, ['agentPresets', 'tools', 'systemPrompt', 'agents'])
  assert.deepEqual([...runtime.DEFAULT_PRESET_IDS], OFFICIAL)
  assert.equal(Object.isFrozen(runtime.DEFAULT_PRESET_IDS), true)
  assert.deepEqual([...runtime.CHAT_TOOL_ALLOWLIST], ['web_search', 'web_fetch', 'explore_together_recall', 'explore_together_remember', 'explore_together_memory'])
  assert.equal(Object.isFrozen(runtime.CHAT_TOOL_ALLOWLIST), true)
  assert.equal(typeof runtime.apply, 'function')
  assert.equal(typeof runtime.resolvePresetIds, 'function')
  assert.equal(typeof runtime.resolveAgentPreset, 'function')
  assert.equal(typeof runtime.createChatToolRoot, 'function')

  const runtimeSource = readFileSync(new URL('./runtime.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(runtimeSource, /agentPresets\.register|@deepseek-ai\/dsh-agent-preset/)
  assert.match(runtimeSource, /@deepseek-ai\/dsh-tools\/pipeline/)
  assert.match(runtimeSource, /agent\/status/)
  const agentSource = readFileSync(new URL('./agent.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(agentSource, /explore_together_guidance|explore_together_resume|systemPrompt\.variable/)
  assert.doesNotMatch(agentSource, /export function apply|export const inject|from '\.\/store\.mjs'/)
})

test('default allowlist injects only the five official presets: required context + three tools, auto default profile', async t => {
  const h = createRuntimeHost(t)
  // Provisioned at Host activation, before any Agent exists.
  let profiles = h.profiles()
  assert.equal(profiles.length, 1)
  assert.equal(profiles[0].name, '我的记忆')
  assert.ok(profiles[0].since)

  const agents = new Map()
  for (const preset of OFFICIAL) {
    const a = h.makeAgent({ id: 's-' + preset, preset })
    agents.set(preset, a)
    await h.emitCreated(a.agent)
    if (preset === 'chat') {
      // chat is deferred to agent/status:running: nothing is attached and no
      // root is installed from agent/created.
      assert.equal(a.tools.size, 0, 'chat tools before running')
      assert.equal(a.contexts.size, 0, 'chat context before running')
      assert.equal(a.setRootCalls(), 0)
      assert.equal(a.rootInstalled(), false)
      h.emitStatus(a.agent, 'running')
    }
    assert.deepEqual(a.names(), TOOL_NAMES, preset)
    assert.equal(a.contexts.size, 1, preset)
    const context = a.contexts.get(CONTEXT_NAME)
    assert.equal(context.name, 'dsh-explore-together')
    assert.equal(context.order, 500)
    assert.equal(context.required, true)
    assert.equal(context.interpolate, false)
    assert.equal(typeof context.text, 'function')
    const text = a.text()
    assert.ok(text.startsWith(MEMORY_RULES + '\n\n'), preset)
    assert.match(text, /# 个人记忆索引/, preset)
    assert.match(text, /暂无记录/, preset)
    assert.equal(a.variables.length, 0, preset)
    assert.equal(a.registerCalls(), 3, preset)
  }
  profiles = h.profiles()
  assert.equal(profiles.length, 1)

  // chat/minimal use complete personas with includeRuntimeContext:false, which
  // suppress normal sections and non-required contexts. The required:true on
  // this one registration is what keeps rules+L1 present in the real host.
  for (const preset of ['chat', 'minimal']) {
    const a = agents.get(preset)
    const context = a.contexts.get(CONTEXT_NAME)
    assert.equal(context.required, true, preset)
    assert.equal(context.interpolate, false, preset)
    assert.deepEqual(a.names(), TOOL_NAMES, preset)
    assert.ok(a.text().startsWith(MEMORY_RULES + '\n\n'), preset)
    assert.match(a.text(), /# 个人记忆索引/, preset)
  }
  // chat's Agent-scoped filtered root exposes its two official tools + memory.
  const chat = agents.get('chat')
  assert.equal(chat.setRootCalls(), 1)
  assert.deepEqual(chat.toolService.getAll().map(tool => tool.name).sort(), ['explore_together_memory', 'explore_together_recall', 'explore_together_remember', 'web_fetch', 'web_search'])
  assert.equal(chat.toolService.get('cua_run_code'), undefined)

  // Custom, internal, legacy and empty preset ids are never injected.
  for (const preset of ['custom', 'cua-mcp', 'explore-together', '']) {
    const a = h.makeAgent({ id: 's-denied-' + (preset || 'empty'), preset })
    await h.emitCreated(a.agent)
    assert.equal(a.tools.size, 0, `preset ${JSON.stringify(preset)}`)
    assert.equal(a.contexts.size, 0, `preset ${JSON.stringify(preset)}`)
    assert.equal(a.registerCalls(), 0)
  }
  const unknown = h.makeAgent({ id: 's-unknown' })
  await h.emitCreated(unknown.agent)
  assert.equal(unknown.tools.size, 0)
  assert.equal(unknown.contexts.size, 0)
  assert.equal(h.warnings.length, 0)
})

test('preset resolution prefers the live composed preset and falls back to the recorded session selection', async t => {
  const h = createRuntimeHost(t)
  assert.equal(runtime.resolveAgentPreset(h.ctx.agentPresets, {}), null)

  const recordedOnly = h.makeAgent({ id: 's-recorded', recorded: 'minimal' })
  await h.emitCreated(recordedOnly.agent)
  assert.deepEqual(recordedOnly.names(), TOOL_NAMES)
  assert.equal(recordedOnly.contexts.size, 1)

  const composedWins = h.makeAgent({ id: 's-wins', preset: 'standard', recorded: 'custom' })
  await h.emitCreated(composedWins.agent)
  assert.equal(composedWins.contexts.size, 1)

  const composedCustom = h.makeAgent({ id: 's-custom-wins', preset: 'custom', recorded: 'standard' })
  await h.emitCreated(composedCustom.agent)
  assert.equal(composedCustom.contexts.size, 0)
  assert.equal(composedCustom.tools.size, 0)

  // A throwing live reader falls back to the recorded selection and never
  // rejects agent/created.
  h.setFailComposed(true)
  const fallback = h.makeAgent({ id: 's-throws', preset: 'standard', recorded: 'minimal' })
  await assert.doesNotReject(() => h.emitCreated(fallback.agent))
  assert.equal(fallback.contexts.size, 1)
  assert.deepEqual(fallback.names(), TOOL_NAMES)
  assert.equal(h.warnings.length, 0)
  h.setFailComposed(false)
})

test('config.presets overrides the allowlist, and an invalid override fails activation', async t => {
  const h = createRuntimeHost(t, { config: { presets: ['custom', 'chat'] } })
  const custom = h.makeAgent({ id: 's-custom', preset: 'custom' })
  await h.emitCreated(custom.agent)
  assert.equal(custom.contexts.size, 1)
  const chat = h.makeAgent({ id: 's-chat', preset: 'chat' })
  await h.emitCreated(chat.agent)
  assert.equal(chat.contexts.size, 0) // chat defers to agent/status:running
  h.emitStatus(chat.agent, 'running')
  assert.equal(chat.contexts.size, 1)
  const standard = h.makeAgent({ id: 's-standard', preset: 'standard' })
  await h.emitCreated(standard.agent)
  assert.equal(standard.contexts.size, 0)
  assert.equal(standard.tools.size, 0)

  const none = createRuntimeHost(t, { config: { presets: [] } })
  const skipped = none.makeAgent({ id: 's-any', preset: 'standard' })
  await none.emitCreated(skipped.agent)
  assert.equal(skipped.contexts.size, 0)
  assert.equal(skipped.tools.size, 0)
  const skippedChat = none.makeAgent({ id: 's-any-chat', preset: 'chat' })
  await none.emitCreated(skippedChat.agent)
  none.emitStatus(skippedChat.agent, 'running')
  assert.equal(skippedChat.tools.size, 0)
  assert.equal(skippedChat.contexts.size, 0)
  assert.equal(skippedChat.setRootCalls(), 0)

  const bare = createRuntimeHost(t, { start: false })
  for (const bad of [{ presets: 'standard' }, { presets: [1] }, { presets: [''] }, { presets: ['  '] }, { presets: [null] }, { presets: {} }, [], 'standard', 3]) {
    assert.throws(() => bare.start(bad), TypeError, JSON.stringify(bad))
  }

  const withDefault = createRuntimeHost(t, { start: false })
  withDefault.start(undefined)
  const cordis = withDefault.makeAgent({ id: 's-default', preset: 'cordis' })
  await withDefault.emitCreated(cordis.agent)
  assert.equal(cordis.contexts.size, 1)
})

test('repeated agent/created for the same Agent is idempotent; a new Agent for the same session replaces the old injection', async t => {
  const h = createRuntimeHost(t)
  const a = h.makeAgent({ id: 's1', preset: 'standard' })
  await h.emitCreated(a.agent)
  await h.emitCreated(a.agent, { source: 'resume' })
  await Promise.all([h.emitCreated(a.agent), h.emitCreated(a.agent)])
  assert.equal(a.registerCalls(), 3)
  assert.equal(a.contexts.size, 1)
  assert.equal(a.tools.size, 3)
  assert.equal(a.scopeStops.length, 1)

  const replacement = h.makeAgent({ id: 's1', preset: 'standard' })
  await h.emitCreated(replacement.agent)
  assert.equal(replacement.contexts.size, 1)
  assert.equal(replacement.tools.size, 3)
  assert.equal(replacement.registerCalls(), 3)
  assert.equal(a.contexts.size, 0)
  assert.equal(a.tools.size, 0)

  await h.emitCreated(replacement.agent)
  assert.equal(replacement.registerCalls(), 3)
  assert.equal(replacement.contexts.size, 1)
  assert.equal(replacement.tools.size, 3)
})

test('agent-preset/selected reconciles a live rebinding: custom releases, allowed rebuilds, unchanged is a no-op', async t => {
  const h = createRuntimeHost(t)
  assert.equal((h.handlers.get('agent-preset/selected') ?? []).length, 1)
  const a = h.makeAgent({ id: 's-live', preset: 'standard' })
  await h.emitCreated(a.agent)
  assert.equal(a.registerCalls(), 3)
  assert.equal(a.contexts.size, 1)
  const firstContext = a.contexts.get(CONTEXT_NAME)
  const firstTools = new Map(a.tools)

  // Selecting the same preset (e.g. the first-turn recording of the default)
  // is a no-op: nothing is disposed or registered again.
  h.select(a.agent, 'standard')
  assert.equal(a.registerCalls(), 3)
  assert.equal(a.contexts.size, 1)
  assert.equal(a.contexts.get(CONTEXT_NAME), firstContext)
  assert.equal(a.scopeStops.length, 1)

  // standard -> minimal (both allowed, non-chat): release the old context/tools
  // and register fresh objects for the rebound live Agent (no stale closures).
  h.select(a.agent, 'minimal')
  assert.equal(a.registerCalls(), 6)
  assert.deepEqual(a.names(), TOOL_NAMES)
  assert.equal(a.contexts.size, 1)
  assert.notEqual(a.contexts.get(CONTEXT_NAME), firstContext)
  assert.notEqual(a.tools.get('explore_together_recall'), firstTools.get('explore_together_recall'))
  assert.equal(a.scopeStops.length, 2)
  assert.equal(a.contexts.get(CONTEXT_NAME).required, true)
  assert.equal(a.setRootCalls(), 0)

  // minimal -> custom: the injection is released, so the custom preset cannot
  // see the memory tools or the required context on the same live Agent.
  h.select(a.agent, 'custom')
  assert.equal(a.tools.size, 0)
  assert.equal(a.contexts.size, 0)

  // custom -> ptc: injected once again with fresh registrations.
  h.select(a.agent, 'ptc')
  assert.equal(a.tools.size, 3)
  assert.equal(a.contexts.size, 1)
  assert.equal(a.registerCalls(), 9)
  assert.equal(a.contexts.get(CONTEXT_NAME).required, true)

  // Selection events for sessions without a live Agent are ignored safely.
  for (const fn of [...(h.handlers.get('agent-preset/selected') ?? [])]) fn('s-no-live-agent', 'standard')

  // A late duplicate created for the already-injected live Agent is still a
  // no-op, and no warning was emitted during any reconciliation.
  await h.emitCreated(a.agent)
  assert.equal(a.registerCalls(), 9)
  assert.equal(a.contexts.size, 1)
  assert.equal(h.warnings.length, 0)
})

test('createChatToolRoot filters a NativeToolRegistry to web_search/web_fetch + the three memory tools', () => {
  const base = new NativeToolRegistry('unit chat root')
  const root = runtime.createChatToolRoot(base)
  const tool = name => ({ name })
  const offFetch = root.register(tool('web_fetch'))
  const offCode = root.register(tool('cua_run_code'))
  const included = [tool('web_search'), tool('bash'), tool('explore_together_memory')]
  const offInclude = root.include({
    get: name => included.find(item => item.name === name),
    getAll: () => included,
  })
  // A later Agent-scope registration becomes visible through the same root,
  // just like the memory tools attached after setRoot for chat.
  const offRecall = root.register(tool('explore_together_recall'))
  assert.deepEqual(root.getAll().map(item => item.name).sort(), ['explore_together_memory', 'explore_together_recall', 'web_fetch', 'web_search'])
  assert.equal(root.get('web_search').name, 'web_search')
  assert.equal(root.get('explore_together_memory').name, 'explore_together_memory')
  assert.equal(root.get('explore_together_recall').name, 'explore_together_recall')
  assert.equal(root.get('web_fetch').name, 'web_fetch')
  assert.equal(root.get('cua_run_code'), undefined)
  assert.equal(root.get('bash'), undefined)
  assert.equal(root.get('explore_together_remember'), undefined)

  // register/include disposers are the base registry's own disposers.
  offFetch()
  offInclude()
  offRecall()
  assert.deepEqual(root.getAll().map(item => item.name).sort(), [])
  offCode()
})

test('chat defers injection to agent/status:running: no attach/setRoot before, filtered root + tools after', async t => {
  const h = createRuntimeHost(t)
  assert.equal((h.handlers.get('agent/status') ?? []).length, 1)
  const a = h.makeAgent({ id: 's-chat', preset: 'chat' })
  await h.emitCreated(a.agent)
  assert.equal(a.tools.size, 0)
  assert.equal(a.contexts.size, 0)
  assert.equal(a.setRootCalls(), 0)
  assert.equal(a.rootInstalled(), false)

  // agent/status idle does nothing.
  h.emitStatus(a.agent, 'idle')
  assert.equal(a.setRootCalls(), 0)
  assert.equal(a.tools.size, 0)
  assert.equal(a.contexts.size, 0)

  // First turn: registry enters running synchronously; our listener installs
  // the filtered root first and then registers context + three tools.
  h.emitStatus(a.agent, 'running')
  assert.equal(a.setRootCalls(), 1)
  assert.equal(a.rootInstalled(), true)
  assert.equal(a.registerCalls(), 3)
  assert.equal(a.tools.size, 3)
  assert.equal(a.contexts.size, 1)
  const context = a.contexts.get(CONTEXT_NAME)
  assert.equal(context.name, 'dsh-explore-together')
  assert.equal(context.order, 500)
  assert.equal(context.required, true)
  assert.equal(context.interpolate, false)
  assert.ok(a.text().startsWith(MEMORY_RULES + '\n\n'))
  assert.match(a.text(), /# 个人记忆索引/)

  // The filtered native root admits chat's two official tools + our three and
  // filters out everything else (cua_run_code, bash, ...).
  assert.deepEqual(a.toolService.getAll().map(tool => tool.name).sort(), ['explore_together_memory', 'explore_together_recall', 'explore_together_remember', 'web_fetch', 'web_search'])
  assert.ok(a.toolService.get('web_search'))
  assert.ok(a.toolService.get('web_fetch'))
  assert.ok(a.toolService.get('explore_together_recall'))
  assert.ok(a.toolService.get('explore_together_remember'))
  assert.ok(a.toolService.get('explore_together_memory'))
  assert.equal(a.toolService.get('cua_run_code'), undefined)
  assert.equal(a.toolService.get('bash'), undefined)
  assert.equal(a.toolService.get('run_code'), undefined)

  // Further running statuses / a repeated selection of the same chat preset
  // do not reinstall the root or duplicate tools/context.
  h.emitStatus(a.agent, 'running')
  h.select(a.agent, 'chat')
  assert.equal(a.setRootCalls(), 1)
  assert.equal(a.registerCalls(), 3)
  assert.equal(a.contexts.size, 1)
  assert.equal(a.tools.size, 3)
  assert.equal(a.rootDisposeCalls(), 0)
  assert.equal(h.warnings.length, 0)
})

test('preset switches on a blank Agent: chat never installs early; standard->chat drops old injection; chat->ptc attaches immediately', async t => {
  const h = createRuntimeHost(t)

  // chat (blank) -> custom: neither created nor selected installs root or tools.
  const c1 = h.makeAgent({ id: 's-chat-custom', preset: 'chat' })
  await h.emitCreated(c1.agent)
  h.select(c1.agent, 'custom')
  assert.equal(c1.setRootCalls(), 0)
  assert.equal(c1.rootInstalled(), false)
  assert.equal(c1.tools.size, 0)
  assert.equal(c1.contexts.size, 0)
  h.emitStatus(c1.agent, 'running') // custom preset: the status handler ignores it
  assert.equal(c1.setRootCalls(), 0)
  assert.equal(c1.tools.size, 0)
  assert.equal(c1.contexts.size, 0)

  // chat (blank) -> ptc: an allowed non-chat preset attaches immediately on
  // the selection event, without any chat root.
  const c2 = h.makeAgent({ id: 's-chat-ptc', preset: 'chat' })
  await h.emitCreated(c2.agent)
  h.select(c2.agent, 'ptc')
  assert.equal(c2.setRootCalls(), 0)
  assert.equal(c2.rootInstalled(), false)
  assert.deepEqual(c2.names(), TOOL_NAMES)
  assert.equal(c2.contexts.size, 1)
  h.emitStatus(c2.agent, 'running')
  assert.equal(c2.setRootCalls(), 0)
  assert.deepEqual(c2.names(), TOOL_NAMES)

  // standard (attached at created) -> chat (blank): the old injection is
  // released on selection; nothing is attached or installed until running.
  const c3 = h.makeAgent({ id: 's-standard-chat', preset: 'standard' })
  await h.emitCreated(c3.agent)
  assert.deepEqual(c3.names(), TOOL_NAMES)
  assert.equal(c3.contexts.size, 1)
  assert.equal(c3.registerCalls(), 3)
  h.select(c3.agent, 'chat')
  assert.equal(c3.tools.size, 0)
  assert.equal(c3.contexts.size, 0)
  assert.equal(c3.setRootCalls(), 0)
  assert.equal(c3.rootInstalled(), false)

  h.emitStatus(c3.agent, 'running')
  assert.equal(c3.setRootCalls(), 1)
  assert.equal(c3.rootInstalled(), true)
  assert.equal(c3.registerCalls(), 6)
  assert.deepEqual(c3.names(), TOOL_NAMES)
  assert.equal(c3.contexts.size, 1)
  assert.equal(c3.contexts.get(CONTEXT_NAME).required, true)
  assert.deepEqual(c3.toolService.getAll().map(tool => tool.name).sort(), ['explore_together_memory', 'explore_together_recall', 'explore_together_remember', 'web_fetch', 'web_search'])
  assert.equal(h.warnings.length, 0)
})

test('chat filtered root survives plugin unload/HMR (its disposer is never called) and is recycled only with the Agent scope', async t => {
  const h = createRuntimeHost(t)
  const a = h.makeAgent({ id: 's-chat-root', preset: 'chat' })
  await h.emitCreated(a.agent)
  h.emitStatus(a.agent, 'running')
  assert.equal(a.rootInstalled(), true)
  assert.equal(a.rootDisposeCalls(), 0)
  assert.equal(a.toolService.getAll().length, 5)

  // Plugin unload: memory tools/context are released and listeners removed,
  // but the chat root and chat's official tools stay available on the Agent.
  h.disposeHost()
  assert.equal(a.tools.size, 0)
  assert.equal(a.contexts.size, 0)
  assert.equal(a.rootInstalled(), true)
  assert.equal(a.rootDisposeCalls(), 0)
  assert.deepEqual(a.toolService.getAll().map(tool => tool.name).sort(), ['web_fetch', 'web_search'])
  assert.ok(a.toolService.get('web_fetch'))
  assert.ok(a.toolService.get('web_search'))
  assert.equal(a.toolService.get('cua_run_code'), undefined)

  // The Agent scope's own teardown finally disposes the root, once.
  a.disposeScope()
  assert.equal(a.rootDisposeCalls(), 1)
  assert.equal(a.rootInstalled(), false)
})

test('Agent scope disposal and Host plugin unload both release registrations; unload removes listeners and observer', async t => {
  const h = createRuntimeHost(t)
  const a = h.makeAgent({ id: 's-a', preset: 'standard' })
  const b = h.makeAgent({ id: 's-b', preset: 'minimal' })
  await h.emitCreated(a.agent)
  await h.emitCreated(b.agent)
  assert.equal((h.handlers.get('session/event') ?? []).length, 1)
  assert.equal((h.handlers.get('agent/created') ?? []).length, 1)
  assert.equal((h.handlers.get('agent-preset/selected') ?? []).length, 1)
  assert.equal((h.handlers.get('agent/status') ?? []).length, 1)

  // Cordis disposes the Agent scope's one effect → that Agent's context/tools
  // disappear while the other Agent is untouched.
  a.disposeScope()
  a.disposeScope() // idempotent
  assert.equal(a.contexts.size, 0)
  assert.equal(a.tools.size, 0)
  assert.equal(b.contexts.size, 1)
  assert.equal(b.tools.size, 3)

  // Plugin unload/HMR releases every remaining Agent injection (and then the
  // listeners/observer). Every disposer is idempotent.
  h.disposeHost()
  h.disposeHost()
  assert.equal(b.contexts.size, 0)
  assert.equal(b.tools.size, 0)
  assert.equal((h.handlers.get('agent/created') ?? []).length, 0)
  assert.equal((h.handlers.get('agent-preset/selected') ?? []).length, 0)
  assert.equal((h.handlers.get('agent/status') ?? []).length, 0)
  assert.equal((h.handlers.get('session/event') ?? []).length, 0)
  b.disposeScope() // late Agent teardown after plugin unload is still safe
  assert.equal(b.contexts.size, 0)
  assert.equal(b.tools.size, 0)
  assert.equal(h.warnings.length, 0)
})

test('registration failures are caught, logged, rolled back, and never reject agent/created', async t => {
  const h = createRuntimeHost(t)
  const bad = h.makeAgent({ id: 's-bad', preset: 'standard', failAtToolRegister: 2 })
  await assert.doesNotReject(() => h.emitCreated(bad.agent))
  // context + first tool were registered before the second threw, and all
  // partial registrations were rolled back.
  assert.equal(bad.registerCalls(), 2)
  assert.equal(bad.tools.size, 0)
  assert.equal(bad.contexts.size, 0)
  assert.match(h.warnings.join('\n'), /register boom/)
  assert.match(h.warnings.join('\n'), /注入|个人记忆/)

  // Later Agents still get injected normally.
  const good = h.makeAgent({ id: 's-good', preset: 'standard' })
  await h.emitCreated(good.agent)
  assert.equal(good.contexts.size, 1)
  assert.equal(good.tools.size, 3)

  // Both preset readers throwing must not reject creation either.
  h.setFailComposed(true)
  const originalRecorded = h.ctx.agentPresets.presetForSession
  h.ctx.agentPresets.presetForSession = () => { throw new Error('recorded boom') }
  try {
    const blind = h.makeAgent({ id: 's-blind', preset: 'standard' })
    await assert.doesNotReject(() => h.emitCreated(blind.agent))
    assert.equal(blind.contexts.size, 0)
    assert.equal(blind.tools.size, 0)
  } finally {
    h.ctx.agentPresets.presetForSession = originalRecorded
    h.setFailComposed(false)
  }
})

test('existing profiles are never replaced or re-enabled by runtime provisioning; disabled memory sees only the state line', async t => {
  const h = createRuntimeHost(t, { start: false })
  const seed = connect({ on() {} })
  let seeded
  try {
    seeded = createProfile(seed, '旧档案')
    setEnabled(seed, seeded.id, false)
  } finally { seed.close() }

  h.start()
  const profiles = h.profiles()
  assert.equal(profiles.length, 1)
  assert.equal(profiles[0].id, seeded.id)
  assert.equal(profiles[0].name, '旧档案')
  assert.equal(profiles[0].since, null)

  const a = h.makeAgent({ id: 's-disabled', preset: 'standard' })
  await h.emitCreated(a.agent)
  assert.equal(a.contexts.size, 1)
  assert.deepEqual(a.names(), TOOL_NAMES)
  assert.equal(a.text(), DISABLED_TEXT)
  assert.equal(a.text().includes(MEMORY_RULES), false)
  assert.doesNotMatch(a.text(), /个人记忆索引|记忆与接续/)
})
