import { connect } from './store.mjs'
import { queryMemory, deleteMemory, archiveMemory } from './memory-store.mjs'
import { createProfile, selectProfile, currentProfile, listProfiles, sessionProfile, bindSession, setEnabled, deleteNote } from './profiles.mjs'
import { clearMemoryStatus, getMemoryStatus } from './memory-status.mjs'
import { personalSpace, readActivity, readPersonalMemory, searchPersonalSpace } from './personal-space.mjs'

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
        const profileId = body.profileId ?? sessionProfile(db, sid)?.id ?? currentProfile(db)?.id
        if (action === 'memory-status') {
          if (!Number.isSafeInteger(profileId) || !listProfiles(db).some(p => p.id === profileId)) return res.writeHead(400).end()
          const owner = listProfiles(db).find(p => p.id === profileId)
          const status = getMemoryStatus(profileId)
          if (status && (!owner.since || status.generation !== owner.generation)) clearMemoryStatus(profileId)
          return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({status:getMemoryStatus(profileId)}))
        }
        const common = () => {
          const bound = sessionProfile(db, sid), actual = bound || currentProfile(db), id = actual?.id
          const enabled = !!(id && db.prepare('SELECT since FROM profiles WHERE id=?').get(id)?.since)
          return {profile: actual, current: currentProfile(db), profiles: listProfiles(db), bound, enabled}
        }
        if (action === 'space') {
          if (!Number.isSafeInteger(profileId)) {
            const state = common()
            if (state.profile || state.profiles.length) return res.writeHead(400).end()
            return res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({...state, records:[], activities:[], events:[], notes:[], more:false, counts:{records:0,activities:0,notes:0}, limits:{}}))
          }
          if (!listProfiles(db).some(p => p.id === profileId)) return res.writeHead(400).end()
          const snapshot = personalSpace(db, {profile:profileId, before:Number.isSafeInteger(body.before)?body.before:undefined})
          if (!snapshot) return res.writeHead(400).end()
          return res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({...common(), ...snapshot}))
        }
        if (action === 'activity-read') {
          if (!Number.isSafeInteger(profileId) || !listProfiles(db).some(p => p.id === profileId)) return res.writeHead(400).end()
          const activity = readActivity(db, {profile:profileId, id:body.id, before:Number.isSafeInteger(body.before)?body.before:Number.MAX_SAFE_INTEGER})
          return res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({activity}))
        }
        if (action === 'space-search') {
          if (!Number.isSafeInteger(profileId) || !listProfiles(db).some(p => p.id === profileId)) return res.writeHead(400).end()
          const query = body.query ?? ''
          if (typeof query !== 'string' || query.length > 200) return res.writeHead(400).end()
          return res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(searchPersonalSpace(db, {profile:profileId, query})))
        }
        if (['memory-search','memory-read','memory-delete','memory-archive'].includes(action)) {
          if (!Number.isSafeInteger(profileId) || !listProfiles(db).some(p => p.id === profileId)) return res.writeHead(400).end()
          let memory
          if (action === 'memory-search') memory = queryMemory(db,{profile:profileId,query:body.query ?? '',topic:body.topic,limit:30,includeEvidence:false})
          else if (action === 'memory-read') memory = readPersonalMemory(db,{profile:profileId,id:body.id})
          else if (action === 'memory-delete') {
            memory = deleteMemory(db,{profile:profileId,id:body.id})
            if (memory) clearMemoryStatus(profileId)
          }
          else memory = archiveMemory(db,{profile:profileId,id:body.id,archived:body.archived ?? true})
          return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({memory:memory ?? null}))
        }
        let result=true
        if (action === 'create') result=createProfile(db, body.name)
        else if (action === 'select') result=selectProfile(db, body.id)
        else if (action === 'bind') result=bindSession(db, sid, body.id)
        else if (action === 'on' || action === 'off') {
          const target = body.id ?? sessionProfile(db, sid)?.id ?? currentProfile(db)?.id
          result=setEnabled(db,target,action === 'on')
          if (action === 'off' && result) clearMemoryStatus(target)
        }
        else if (action === 'delete') {
          const target = body.profileId ?? sessionProfile(db, sid)?.id ?? currentProfile(db)?.id
          result=deleteNote(db,target,body.id)
          if (result) clearMemoryStatus(target)
        }
        else if (!['list','profiles','current'].includes(action)) return res.writeHead(400).end()
        if (!result) return res.writeHead(400).end()
        const state = common(), id = state.profile?.id
        const notes = id ? db.prepare('SELECT id,space,topic,time,quote FROM notes WHERE profile=? AND id<? ORDER BY id DESC LIMIT 31').all(id, Number.isSafeInteger(body.before) ? body.before : Number.MAX_SAFE_INTEGER) : []
        res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({...state, notes:notes.slice(0,30), more: notes.length > 30}))
      } catch { res.writeHead(400).end() }
    }
  }))
}
