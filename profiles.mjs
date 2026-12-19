import { randomUUID } from 'node:crypto'

export const DEFAULT_PROFILE_NAME = '我的记忆'

const validId = id => Number.isSafeInteger(id) && id > 0
const validSession = id => typeof id === 'string' && id.trim() && !id.includes('\0')
const query = 'SELECT id,name,since,generation FROM profiles'
const MAX_NAME_LENGTH = 64

// One name rule for create, rename and the automatic default profile: a
// trimmed, non-empty string of at most 64 characters without control
// characters. Returns the normalized name, or null when it is not acceptable.
function normalizeProfileName(name) {
  if (typeof name !== 'string') return null
  name = name.trim()
  if (!name || name.length > MAX_NAME_LENGTH || /\p{Cc}/u.test(name)) return null
  return name
}

function atomic(db, write) {
  db.exec('SAVEPOINT profile_write')
  try {
    const result = write()
    db.exec('RELEASE profile_write')
    return result
  } catch (error) {
    db.exec('ROLLBACK TO profile_write; RELEASE profile_write')
    throw error
  }
}

// The caller must have validated the name and opened a write transaction.
function insertProfile(db, name, onlyWhenEmpty = false) {
  const now = new Date().toISOString()
  const uuid = randomUUID()
  // With onlyWhenEmpty, one conditional INSERT makes the emptiness check and
  // the insert a single statement: SQLite's write lock serializes concurrent
  // connections, so two first-run callers cannot both create a default.
  const result = onlyWhenEmpty
    ? db.prepare(`INSERT INTO profiles(uuid,name,created,since)
        SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM profiles)`).run(uuid, name, now, now)
    : db.prepare('INSERT INTO profiles(uuid,name,created,since) VALUES(?,?,?,?)').run(uuid, name, now, now)
  if (!result.changes) return null
  const id = Number(result.lastInsertRowid)
  db.prepare('UPDATE selection SET profile=?, version=version+1 WHERE id=1').run(id)
  return db.prepare(query + ' WHERE id=?').get(id) ?? null
}

export function createProfile(db, name) {
  const normalized = normalizeProfileName(name)
  if (!normalized) return null
  return atomic(db, () => insertProfile(db, normalized))
}

// Idempotent first-run provisioning: create an enabled default profile only
// when the profiles table is completely empty. Existing rows — including a
// default the user switched off (since IS NULL) — are never replaced, renamed,
// reselected or re-enabled. `options.name` is optional and uses the same name
// validation as createProfile; an invalid name returns null without writing.
export function ensureDefaultProfile(db, options = {}) {
  const requested = options && options.name !== undefined ? options.name : DEFAULT_PROFILE_NAME
  const name = normalizeProfileName(requested)
  if (!name) return null
  return atomic(db, () => {
    const created = insertProfile(db, name, true)
    if (created) return {profile: created, created: true}
    return {profile: currentProfile(db), created: false}
  })
}

// Presentation-only rename: updates profiles.name and nothing else. uuid,
// since, generation, created, the selection row, session bindings and the
// profile's filesystem directory all stay untouched. Invalid names or unknown
// ids return null so callers can map them to a uniform error.
export function renameProfile(db, id, name) {
  if (!validId(id)) return null
  const normalized = normalizeProfileName(name)
  if (!normalized) return null
  return db.prepare('UPDATE profiles SET name=? WHERE id=? RETURNING id,name,since,generation')
    .get(normalized, id) ?? null
}

export function selectProfile(db, id) {
  if (!validId(id)) return null
  return atomic(db, () => {
    const {changes} = db.prepare('UPDATE selection SET profile=?, version=version+1 WHERE id=1 AND EXISTS(SELECT 1 FROM profiles WHERE id=?)').run(id,id)
    return changes ? currentProfile(db) : null
  })
}

export function currentProfile(db) {
  return db.prepare(query+' WHERE id=(SELECT profile FROM selection WHERE id=1)').get() ?? null
}

export function listProfiles(db) {
  return db.prepare(query+' ORDER BY id').all()
}

export function sessionProfile(db, sessionId) {
  if (!validSession(sessionId)) return null
  return db.prepare(query+' WHERE id=(SELECT profile FROM session_profiles WHERE session=?)').get(sessionId) ?? null
}

export function bindSession(db, sessionId, id) {
  if (!validSession(sessionId) || (id !== undefined && !validId(id))) return null
  // Resolve the default and claim the session in a single statement across connections.
  db.prepare(`INSERT INTO session_profiles(session,profile)
    SELECT ?,id FROM profiles WHERE id=COALESCE(?,(SELECT profile FROM selection WHERE id=1))
    ON CONFLICT(session) DO NOTHING`).run(sessionId,id ?? null)
  const owner = sessionProfile(db,sessionId)
  return id === undefined || owner?.id === id ? owner : null
}

export function setEnabled(db, id, enabled) {
  if (!validId(id) || typeof enabled !== 'boolean') return null
  return db.prepare(`UPDATE profiles SET generation=generation+((since IS NOT NULL)<>?),
    since=CASE WHEN ? THEN COALESCE(since,?) ELSE NULL END WHERE id=? RETURNING id,name,since,generation`)
    .get(+enabled,+enabled,new Date().toISOString(),id) ?? null
}

export function deleteNote(db, id, noteId) {
  if (!validId(id) || !validId(noteId)) return null
  return atomic(db, () => {
    const {changes} = db.prepare('DELETE FROM notes WHERE profile=? AND id=?').run(id,noteId)
    return changes ? db.prepare(query+' WHERE id=?').get(id) : null
  })
}
