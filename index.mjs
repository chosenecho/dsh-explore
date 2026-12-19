import { Buffer } from 'node:buffer'
import { connect } from './store.mjs'
import { createProfile, selectProfile, currentProfile, listProfiles, sessionProfile, bindSession, setEnabled, ensureDefaultProfile, renameProfile } from './profiles.mjs'
import {
  personalSpace,
  readSpaceFile,
  searchSpace,
  archiveSpaceFile,
  deleteSpaceFile,
  deleteSpaceEvidence,
  evidencePage,
  ensurePersonalSpace,
} from './personal-space.mjs'

export const name = 'explore-together-settings'
export const inject = ['webServer']

const MAX_BODY = 4096
const MAX_PATH = 240
const MAX_QUERY = 200

// Error responses carry only a stable, path-free code. Anything unexpected
// becomes a generic 500 so filesystem paths, SQL errors or stack details never
// reach the settings page.
function failure(error) {
  const code = error && error.code
  switch (code) {
    case 'not_found': return [404, 'not_found']
    case 'evidence_not_found': return [404, 'evidence_not_found']
    case 'conflict': return [409, 'conflict']
    case 'stale': return [409, 'stale']
    case 'invalid_profile': return [400, 'invalid_request']
    case 'protected_path': return [400, 'forbidden']
    case 'invalid_path':
    case 'archived': return [400, 'invalid_path']
    case 'invalid_request':
    case 'invalid_content':
    case 'invalid_front_matter':
    case 'invalid_activity_event':
    case 'invalid_cursor': return [400, 'invalid_request']
    default: return [500, 'internal']
  }
}

// First-run provisioning shared by apply() and the lazy read fallbacks. A
// missing default profile is created enabled and its nine template files are
// initialized right away, so the settings page opens directly on “关于我”.
// Provisioning is best-effort: an error must never stop the settings plugin
// or ordinary conversation from starting. If the template files cannot be
// initialized, roll the profile back to disabled (the same outcome the `on`
// action uses) instead of leaving an enabled profile with a broken space; the
// row stays so the user can retry from the settings page.
function provisionDefaultProfile(db) {
  let result = null
  try { result = ensureDefaultProfile(db) } catch { return null }
  if (!result || !result.created || !result.profile) return result
  try {
    ensurePersonalSpace(db, result.profile.id)
    return result
  } catch {
    try {
      const profile = setEnabled(db, result.profile.id, false)
      if (profile) return {profile, created: true}
    } catch { /* ignore */ }
    return result
  }
}

export function apply(ctx) {
  const db = connect(ctx)
  // Installed means ready: the first activation creates the enabled default
  // profile. Later activations are a no-op, so a profile the user disabled
  // stays disabled. This never throws out of apply().
  provisionDefaultProfile(db)
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/explore-together/settings', auth: 'required',
    async handler(req, res) {
      res.setHeader('Cache-Control', 'no-store')
      // Desktop validates dsh-app origin before forwarding and removes Origin/Fetch-Site.
      // Host authentication and the custom header remain required in both transports.
      const origin = req.headers.origin, site = req.headers['sec-fetch-site']
      const badOrigin = origin !== undefined && origin !== 'http://' + req.headers.host && origin !== 'https://' + req.headers.host
      const badSite = site !== undefined && site !== 'same-origin'
      if (req.method !== 'POST' || req.headers['x-explore-together-settings'] !== '1' || badOrigin || badSite) return res.writeHead(403).end()
      // Accumulate raw bytes and decode once: decoding per chunk corrupts a
      // multibyte UTF-8 character split across TCP chunks. The limit is bytes.
      const chunks = []
      let bytes = 0
      try {
        for await (const part of req) {
          const chunk = Buffer.isBuffer(part) ? part : Buffer.from(String(part), 'utf8')
          bytes += chunk.length
          if (bytes > MAX_BODY) return res.writeHead(413).end()
          chunks.push(chunk)
        }
      } catch { return res.writeHead(400).end() }
      const input = Buffer.concat(chunks).toString('utf8')
      const send = (status, payload) => {
        res.writeHead(status, {'Content-Type': 'application/json'})
        res.end(JSON.stringify(payload))
      }
      try {
        let body
        try { body = JSON.parse(input || '{}') } catch { return send(400, {error: 'invalid_request'}) }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return send(400, {error: 'invalid_request'})
        const action = typeof body.action === 'string' && body.action ? body.action : 'list'
        const sid = body.sessionId !== undefined ? body.sessionId : (typeof req.headers['x-session-id'] === 'string' ? req.headers['x-session-id'] : undefined)

        const common = () => {
          const bound = sessionProfile(db, sid)
          const current = currentProfile(db)
          const profile = bound || current || null
          const enabled = !!(profile && listProfiles(db).some(item => item.id === profile.id && item.since))
          return {profile, current, profiles: listProfiles(db), bound, enabled}
        }
        // Explicit profileId (settings managing a named profile) or the
        // session-bound / default profile. Never accepts a path.
        const targetState = (explicitId) => {
          const list = listProfiles(db)
          const bound = sessionProfile(db, sid)
          const current = currentProfile(db)
          let profile
          if (explicitId !== undefined) {
            if (!Number.isSafeInteger(explicitId)) return null
            profile = list.find(item => item.id === explicitId) || null
            if (!profile) return null
          } else {
            profile = bound || current || null
          }
          return {profile, current, profiles: list, bound, enabled: !!(profile && profile.since)}
        }

        if (action === 'owner') return send(200, {bound: sessionProfile(db, sid) || null})
        if (action === 'memory-status') {
          // The background organizer no longer exists; keep the action for
          // older clients and always answer "nothing running".
          if (body.profileId !== undefined && (!Number.isSafeInteger(body.profileId) || !listProfiles(db).some(p => p.id === body.profileId))) return send(400, {error: 'invalid_request'})
          return send(200, {status: null})
        }
        if (action === 'space') {
          // Fallback for a host that reached the route before provisioning
          // ran, or for an empty table: never answer a fresh install with the
          // onboarding state while the default profile can still be created.
          if (body.profileId === undefined && listProfiles(db).length === 0) provisionDefaultProfile(db)
          const state = body.profileId !== undefined ? targetState(body.profileId) : common()
          if (!state) return send(400, {error: 'invalid_request'})
          if (!state.profile) {
            if (state.profiles.length) return send(400, {error: 'invalid_request'})
            return send(200, {...state, memory: null})
          }
          const memory = personalSpace(db, {profile: state.profile.id})
          return send(200, {...state, memory})
        }

        if (['file-read', 'space-search', 'memory-archive', 'memory-delete', 'evidence-delete', 'evidence'].includes(action)) {
          const state = targetState(body.profileId)
          if (!state || !state.profile) return send(400, {error: 'invalid_request'})
          const profile = state.profile.id
          if (action === 'file-read') {
            if (typeof body.path !== 'string' || !body.path || body.path.length > MAX_PATH) return send(400, {error: 'invalid_path'})
            return send(200, {file: readSpaceFile(db, {profile, path: body.path})})
          }
          if (action === 'space-search') {
            if (typeof body.query !== 'string' || body.query.length > MAX_QUERY) return send(400, {error: 'invalid_request'})
            return send(200, searchSpace(db, {profile, query: body.query}))
          }
          if (action === 'evidence') {
            const before = Number.isSafeInteger(body.before) && body.before > 0 ? body.before : undefined
            return send(200, evidencePage(db, {profile, before}))
          }
          if (action === 'evidence-delete') {
            if (!Number.isSafeInteger(body.id) || body.id < 1) return send(400, {error: 'invalid_request'})
            const result = deleteSpaceEvidence(db, {profile, id: body.id})
            if (!result.ok) return send(404, {error: 'evidence_not_found'})
            return send(200, result)
          }
          if (action === 'memory-archive') {
            if (typeof body.path !== 'string' || !body.path || body.path.length > MAX_PATH) return send(400, {error: 'invalid_path'})
            const archived = body.archived === undefined ? true : body.archived
            if (typeof archived !== 'boolean') return send(400, {error: 'invalid_request'})
            return send(200, archiveSpaceFile(db, {profile, path: body.path, archived}))
          }
          if (action === 'memory-delete') {
            if (typeof body.path !== 'string' || !body.path || body.path.length > MAX_PATH) return send(400, {error: 'invalid_path'})
            return send(200, deleteSpaceFile(db, {profile, path: body.path}))
          }
        }

        if (action === 'create') {
          const created = createProfile(db, body.name)
          if (!created) return send(400, {error: 'invalid_request'})
          try { ensurePersonalSpace(db, created.id) } catch { /* surfaced as a read error on the space page */ }
          return send(200, common())
        }
        if (action === 'rename') {
          // Explicit id, else the session-bound / current default profile (the
          // same fallback the on/off actions use). The rename itself only
          // updates profiles.name: no path is accepted, and files, directory,
          // enable state and session binding are untouched.
          const target = body.id !== undefined ? body.id : (sessionProfile(db, sid)?.id ?? currentProfile(db)?.id)
          const renamed = renameProfile(db, target, body.name)
          if (!renamed) return send(400, {error: 'invalid_request'})
          const state = common()
          // common() describes the active profile; for rename, `profile` is
          // always the row that was renamed and `enabled` describes that row.
          return send(200, {...state, profile: renamed, enabled: !!renamed.since})
        }
        if (action === 'select') {
          const selected = selectProfile(db, body.id)
          if (!selected) return send(400, {error: 'invalid_request'})
          return send(200, common())
        }
        if (action === 'bind') {
          const bound = bindSession(db, sid, body.id)
          if (!bound) return send(400, {error: 'invalid_request'})
          return send(200, common())
        }
        if (action === 'on' || action === 'off') {
          const target = body.id ?? sessionProfile(db, sid)?.id ?? currentProfile(db)?.id
          if (!Number.isSafeInteger(target)) return send(400, {error: 'invalid_request'})
          if (action === 'on') {
            let updated = null
            try { updated = setEnabled(db, target, true) } catch { updated = null }
            if (!updated) return send(400, {error: 'invalid_request'})
            try { ensurePersonalSpace(db, target) } catch {
              try { setEnabled(db, target, false) } catch { /* ignore */ }
              return send(500, {error: 'internal'})
            }
          } else {
            let updated = null
            try { updated = setEnabled(db, target, false) } catch { updated = null }
            if (!updated) return send(400, {error: 'invalid_request'})
          }
          return send(200, common())
        }
        if (['list', 'profiles', 'current'].includes(action)) {
          if (listProfiles(db).length === 0) provisionDefaultProfile(db)
          return send(200, common())
        }
        return send(400, {error: 'invalid_request'})
      } catch (error) {
        const [status, code] = failure(error)
        try { if (!res.headersSent) send(status, {error: code}); else res.end() } catch { try { res.end() } catch { /* ignore */ } }
      }
    },
  }))
}
