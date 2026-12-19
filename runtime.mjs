// Explore Together — Host runtime injection plugin (`dsh-explore-together/runtime`).
//
// Instead of declaring a separate `explore-together` Agent preset, this Host plugin
// listens for `agent/created` and attaches the reusable memory extension
// (agent.mjs) to Agents composed under one of DSH's official default presets.
// Custom/internal presets are never touched, and the official preset
// declarations are left exactly as shipped.
//
// Lifecycle:
//   - `agent/created` is serial and awaited before Agent creation resolves;
//     every failure here is caught and logged so ordinary conversation never
//     depends on memory being available.
//   - Each injection is registered on `agent.ctx` inside one `agent.ctx.effect`
//     and its disposer is kept here too. Either Agent disposal or plugin
//     unload/HMR removes the context and the three tools.
//   - A blank session may switch preset before its first turn: DSH rebinds the
//     same live Agent in place and emits `agent-preset/selected` without a new
//     `agent/created`. The handler re-reads the live composition and releases
//     or rebuilds the injection, so switching to a custom preset leaks
//     nothing and switching between allowed presets never keeps stale
//     registrations.
//   - `chat` is special: its official native root filters tools with an
//     allowlist of web_search/web_fetch, which hides Agent-scoped tool
//     registrations. For chat the runtime installs (once, at first
//     `agent/status: running`, synchronously before the first request) an
//     Agent-scoped filtered NativeToolRegistry that admits web_search,
//     web_fetch and the three memory tools, then registers the three tools
//     and the required context. The root is intentionally NOT released by
//     this plugin on unload/HMR/switch: it lives for the Agent scope's own
//     lifetime so chat keeps its official tools while our context/tools can
//     be torn down and re-injected independently.
//   - `observe(ctx)` owns the session/event subscription for the in-memory
//     receipt cache; unloading clears all receipts and turn state.

import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { connect } from './store.mjs'
import { createMemoryAgent, warnWith, MEMORY_TOOL_NAMES } from './agent.mjs'
import { ensureDefaultProfile, listProfiles } from './profiles.mjs'

/** Cordis plugin name (diagnostics only). */
export const name = 'dsh-explore-together-runtime'

/**
 * Host services that must be present before this plugin activates. The
 * injection itself runs on `agent.ctx`, but the Host must still inject these
 * services so `ctx.tools` / `ctx.systemPrompt` / Agent contexts are reachable
 * in the Host realm.
 */
export const inject = ['agentPresets', 'tools', 'systemPrompt', 'agents']

/**
 * DSH rc.4 official default presets (the only user-selectable Agent presets
 * shipped with the official Web app). Internal presets such as `cua-mcp` and
 * user-defined presets are deliberately absent. Update this list together with
 * a behavior test when a DSH upgrade adds a new official preset.
 */
export const DEFAULT_PRESET_IDS = Object.freeze(['standard', 'chat', 'ptc', 'minimal', 'cordis'])

/** The one official preset whose native root filters Agent-scoped tools. */
const CHAT_PRESET = 'chat'

/**
 * Tools visible through the Agent-scoped filtered root installed for chat:
 * chat's two official model tools plus our three memory tools. Everything
 * else (including cua_run_code and the other official tools) is filtered out.
 */
export const CHAT_TOOL_ALLOWLIST = Object.freeze(['web_search', 'web_fetch', ...MEMORY_TOOL_NAMES])

/**
 * Wrap a NativeToolRegistry so `get`/`getAll` only expose the chat allowlist.
 * `register`/`include` delegate to the base registry, which is how
 * ctx.tools.setRoot feeds the scoped registrations and how agent-scope tools
 * registered later become visible through the same root.
 */
export function createChatToolRoot(base = new NativeToolRegistry('dsh-explore-together chat tool root')) {
  const allowed = new Set(CHAT_TOOL_ALLOWLIST)
  return {
    register: tool => base.register(tool),
    include: registry => base.include(registry),
    get: (name, scope) => allowed.has(name) ? base.get(name, scope) : undefined,
    getAll: scope => base.getAll(scope).filter(tool => allowed.has(tool.name)),
  }
}

// Chat roots already installed on an Agent scope. The marker survives this
// module being re-evaluated on plugin HMR, because the root itself stays on
// the Agent scope (and must never be installed twice in one scope).
const CHAT_ROOTS_KEY = Symbol.for('dsh-explore-together.runtime.chat-roots')
const chatRoots = (globalThis[CHAT_ROOTS_KEY] ??= new WeakSet())

/**
 * Resolve the preset allowlist from the plugin config. `config.presets`
 * optionally overrides the default five ids and must be an array of
 * non-empty strings; an empty array disables injection everywhere.
 */
export function resolvePresetIds(config = {}) {
  if (config === undefined || config === null) return [...DEFAULT_PRESET_IDS]
  if (typeof config !== 'object' || Array.isArray(config)) {
    throw new TypeError('dsh-explore-together/runtime: 插件 config 必须是对象（可含 presets 字符串数组）。')
  }
  if (config.presets === undefined) return [...DEFAULT_PRESET_IDS]
  if (!Array.isArray(config.presets)) {
    throw new TypeError('dsh-explore-together/runtime: config.presets 必须是字符串数组。')
  }
  const ids = []
  for (const value of config.presets) {
    if (typeof value !== 'string' || !value.trim()) {
      throw new TypeError('dsh-explore-together/runtime: config.presets 的每一项必须是非空字符串。')
    }
    const id = value.trim()
    if (!ids.includes(id)) ids.push(id)
  }
  return ids
}

/**
 * Read the preset an Agent is actually composed under. `composedPreset` reads
 * the live Agent binding and works even before the session log records the
 * choice; the recorded session selection is only a fallback. Missing/unknown
 * presets return null and are never injected.
 */
export function resolveAgentPreset(agentPresets, agent) {
  try {
    const composed = typeof agentPresets?.composedPreset === 'function'
      ? agentPresets.composedPreset(agent?.ctx) : undefined
    if (typeof composed === 'string' && composed) return composed
  } catch { /* fall through to the recorded selection */ }
  try {
    const recorded = typeof agentPresets?.presetForSession === 'function'
      ? agentPresets.presetForSession(agent?.session) : null
    if (typeof recorded === 'string' && recorded) return recorded
  } catch { /* no recorded selection */ }
  return null
}

// Best-effort first-run provisioning. An empty profiles table gets one
// enabled default profile; existing rows (including a disabled profile) are
// untouched. Failures never stop plugin activation or Agent creation.
function ensureProfile(db, warn) {
  try {
    const result = ensureDefaultProfile(db)
    if (!result) warn('dsh-explore-together/runtime: 自动创建默认档案未成功，已跳过。')
    return result?.profile ?? null
  } catch (error) {
    warn('dsh-explore-together/runtime: 自动创建默认档案失败，已跳过。', error)
    return null
  }
}

function agentKey(agent) {
  if (typeof agent?.session?.id === 'string' && agent.session.id) return agent.session.id
  if (typeof agent?.id === 'string' && agent.id) return agent.id
  return agent
}

/**
 * Cordis Host plugin entry. Subscribes to `agent/created` and injects the
 * memory extension into Agents whose actual preset is in the allowlist.
 */
export function apply(ctx, config = {}) {
  // Validate config before opening the database or registering anything, so a
  // bad override fails activation instead of silently injecting nowhere.
  const allowed = new Set(resolvePresetIds(config))
  const db = connect(ctx)
  const logger = ctx?.logger
  const warn = (message, error) => warnWith(logger, message, error)

  // Fallback for a profile database that exists before the settings Host
  // plugin has applied (or when only runtime is enabled). Idempotent.
  ensureProfile(db, warn)

  const memory = createMemoryAgent(db, { logger })
  const stopObserving = memory.observe(ctx)
  const injected = new Map()

  const releaseEntry = entry => {
    try { entry?.handle?.dispose?.() } catch (error) { warn('dsh-explore-together/runtime: 释放 Agent 注入失败。', error) }
  }

  const dropEntry = (key, entry) => {
    releaseEntry(entry)
    if (injected.get(key) === entry) injected.delete(key)
  }

  // Reconcile one live Agent with its actual preset: attach for an allowed
  // preset, release for a non-allowed one, and rebuild the injection when the
  // preset changed on the same live Agent (blank-session switch rebinds the
  // Agent in place without emitting agent/created again).
  const syncAgent = agent => {
    if (!agent || typeof agent !== 'object') return
    const key = agentKey(agent)
    const existing = injected.get(key)
    // The Host service is authoritative: read the preset the live Agent is
    // composed under, never one from a guessed session header.
    const preset = resolveAgentPreset(ctx?.agentPresets, agent)
    const allowedNow = typeof preset === 'string' && allowed.has(preset)

    if (!allowedNow) {
      if (existing) dropEntry(key, existing)
      return
    }

    // chat is deferred: do NOT attach (and never setRoot) from agent/created
    // or agent-preset/selected. Its official native root filters
    // Agent-scoped tools, so the filtered root + memory extension are
    // installed together from the synchronous agent/status:running hook. On
    // a blank switch standard -> chat, release the old injection here; the
    // chat root is installed only when/if the Agent actually starts running.
    if (preset === CHAT_PRESET) {
      if (existing && !(existing.agent === agent && existing.preset === CHAT_PRESET && !existing.handle.disposed)) {
        dropEntry(key, existing)
      }
      return
    }

    if (existing && existing.agent === agent && !existing.handle.disposed) {
      // Repeated agent/created (or an unchanged selection) for the same live
      // Agent and preset is a no-op: no duplicate context or tools.
      if (existing.preset === preset) return
      // Same live Agent rebound to another allowed preset: release the old
      // context/tools first so the fresh registration does not collide, then
      // attach new closures under the new binding.
      dropEntry(key, existing)
    } else if (existing) {
      // A new Agent object for the same session id replaces the old injection.
      dropEntry(key, existing)
    }

    attachInjected(agent, key, preset)
  }

  const attachInjected = (agent, key, preset) => {
    // A second-chance provisioning when the table was emptied after
    // activation. A failure here never blocks the injection itself.
    try {
      if (listProfiles(db).length === 0) ensureProfile(db, warn)
    } catch (error) {
      warn('dsh-explore-together/runtime: 检查默认档案失败。', error)
    }

    let handle = null
    handle = memory.attach(agent, {
      onDispose: () => {
        const current = injected.get(key)
        if (current && current.agent === agent && current.handle === handle) injected.delete(key)
      },
    })
    if (handle && !handle.disposed) injected.set(key, { agent, handle, preset })
  }

  // chat's deferred path. Runs synchronously from agent/status:running (before
  // the first model request is assembled; never await here). Order matters:
  // install the filtered native root on the Agent scope first, then register
  // the required context and the three memory tools.
  const ensureChatInjection = agent => {
    const key = agentKey(agent)
    const existing = injected.get(key)
    if (existing && existing.agent === agent && !existing.handle.disposed && existing.preset === CHAT_PRESET) return
    if (existing) dropEntry(key, existing)

    const agentCtx = agent?.ctx
    if (!agentCtx || typeof agentCtx.tools?.setRoot !== 'function' || typeof agentCtx.effect !== 'function') {
      throw new TypeError('dsh-explore-together/runtime: chat 注入需要 agent.ctx.tools.setRoot 与 agent.ctx.effect。')
    }

    // The root installation lives in one Agent-scope effect. Its disposer is
    // deliberately never returned to or stored by this plugin: unloading/HMR
    // or a preset switch must NOT dispose the root (setRoot's disposer would
    // make the Agent-scope tool registry unavailable and does not fall back
    // to a parent root). The Agent scope recycles it on disposal. The marker
    // remembers an already-installed root across a Host plugin reload.
    agentCtx.effect(() => {
      if (!chatRoots.has(agentCtx)) {
        agentCtx.tools.setRoot(createChatToolRoot(new NativeToolRegistry('dsh-explore-together chat tool root')))
        chatRoots.add(agentCtx)
      }
      // Same Agent-scope effect: after setRoot, register tools/context via
      // memory.attach (its handle is the only thing this plugin releases).
      attachInjected(agent, key, CHAT_PRESET)
    })
  }

  const onCreated = payload => {
    try {
      if (payload?.signal?.aborted) return
      syncAgent(payload?.agent)
    } catch (error) {
      // Never let an injection failure reject agent/created: the official
      // preset must keep working without memory tools/context this round.
      warn('dsh-explore-together/runtime: 未能向 Agent 注入个人记忆，普通对话继续。', error)
    }
  }

  // Emitted by the preset registry after the live Agent was recomposed and
  // the durable selection was appended. Look the live Agent up by session id
  // and reconcile against its actual composed preset.
  const onPresetSelected = sessionId => {
    try {
      const agent = ctx?.agents?.get?.(sessionId)
      if (agent) syncAgent(agent)
    } catch (error) {
      warn('dsh-explore-together/runtime: 预设切换后重算记忆注入失败，普通对话继续。', error)
    }
  }

  // First turn of a chat Agent: DSH enters `running` synchronously right
  // before the first request is assembled. This is the only place the chat
  // root + memory tools are installed; presets that are not chat are handled
  // at created/selected and ignored here.
  const onAgentStatus = payload => {
    try {
      if (payload?.status !== 'running') return
      const agent = payload?.agent
      if (!agent || typeof agent !== 'object') return
      if (!allowed.has(CHAT_PRESET)) return
      if (resolveAgentPreset(ctx?.agentPresets, agent) !== CHAT_PRESET) return
      ensureChatInjection(agent)
    } catch (error) {
      warn('dsh-explore-together/runtime: chat 记忆注入失败，普通对话继续。', error)
    }
  }

  const offCreated = ctx.on('agent/created', onCreated)
  const offSelected = ctx.on('agent-preset/selected', onPresetSelected)
  const offStatus = ctx.on('agent/status', onAgentStatus)

  // Plugin unload/HMR cleanup, kept in the plugin's own effect. Agent disposal
  // also cleans its own scope; handle.dispose() is idempotent either way.
  ctx.effect(() => () => {
    try { if (typeof offCreated === 'function') offCreated() } catch (error) { warn('dsh-explore-together/runtime: 取消 agent/created 监听失败。', error) }
    try { if (typeof offSelected === 'function') offSelected() } catch (error) { warn('dsh-explore-together/runtime: 取消 agent-preset/selected 监听失败。', error) }
    try { if (typeof offStatus === 'function') offStatus() } catch (error) { warn('dsh-explore-together/runtime: 取消 agent/status 监听失败。', error) }
    for (const entry of Array.from(injected.values())) releaseEntry(entry)
    injected.clear()
    try { stopObserving?.() } catch (error) { warn('dsh-explore-together/runtime: 取消会话事件订阅失败。', error) }
    try { memory.dispose() } catch (error) { warn('dsh-explore-together/runtime: 释放记忆扩展失败。', error) }
  })
}
