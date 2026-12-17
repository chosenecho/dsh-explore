import { connect } from './store.mjs'
import { createProfile, selectProfile, currentProfile, listProfiles, sessionProfile, bindSession, setEnabled, deleteNote } from './profiles.mjs'

export const name = 'explore-settings'
export const inject = ['webServer']

export function apply(ctx) {
  const db = connect(ctx)
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/explore/settings', auth: 'required',
    async handler(req, res) {
      res.setHeader('Cache-Control', 'no-store')
      // Desktop validates dsh-app origin before forwarding and removes Origin/Fetch-Site.
      // Host authentication and the custom header remain required in both transports.
      const origin = req.headers.origin, site = req.headers['sec-fetch-site']
      const badOrigin = origin !== undefined && origin !== 'http://' + req.headers.host && origin !== 'https://' + req.headers.host
      const badSite = site !== undefined && site !== 'same-origin'
      if (req.method !== 'POST' || req.headers['x-explore-settings'] !== '1' || badOrigin || badSite) return res.writeHead(403).end()
      let input = ''
      for await (const part of req) { input += part; if (input.length > 4096) return res.writeHead(413).end() }
      try {
        const body = JSON.parse(input || '{}'), action = body.action || 'list', sid = body.sessionId ?? req.headers['x-session-id']
        if (action==='owner') return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({bound:sessionProfile(db,sid)}))
        let result=true
        if (action === 'create') result=createProfile(db, body.name)
        else if (action === 'select') result=selectProfile(db, body.id)
        else if (action === 'bind') result=bindSession(db, sid, body.id)
        else if (action === 'on' || action === 'off') result=setEnabled(db, body.id ?? sessionProfile(db, sid)?.id ?? currentProfile(db)?.id, action === 'on')
        else if (action === 'delete') result=deleteNote(db, body.profileId ?? sessionProfile(db, sid)?.id ?? currentProfile(db)?.id, body.id)
        else if (!['list','profiles','current'].includes(action)) return res.writeHead(400).end()
        if (!result) return res.writeHead(400).end()
        const bound = sessionProfile(db, sid), actual = bound || currentProfile(db), id = actual?.id
        const enabled = !!(id && db.prepare('SELECT since FROM profiles WHERE id=?').get(id)?.since)
        const notes = id ? db.prepare('SELECT id,space,topic,time,quote FROM notes WHERE profile=? AND id<? ORDER BY id DESC LIMIT 31').all(id, Number.isSafeInteger(body.before) ? body.before : Number.MAX_SAFE_INTEGER) : []
        res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({profile: actual, current: currentProfile(db), profiles: listProfiles(db), bound, enabled, notes:notes.slice(0,30), more: notes.length > 30}))
      } catch { res.writeHead(400).end() }
    }
  }))
}
