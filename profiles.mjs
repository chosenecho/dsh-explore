import { randomUUID } from 'node:crypto'

const validId = id => Number.isSafeInteger(id) && id > 0
const validSession = id => typeof id === 'string' && id.trim() && !id.includes('\0')
const query = 'SELECT id,name,since,generation FROM profiles'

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

export function createProfile(db, name) {
  if (typeof name !== 'string') return null
  name = name.trim()
  if (!name || name.length > 64 || /\p{Cc}/u.test(name)) return null
  return atomic(db, () => {
    const now = new Date().toISOString()
    const {lastInsertRowid} = db.prepare('INSERT INTO profiles(uuid,name,created,since) VALUES(?,?,?,?)')
      .run(randomUUID(),name,now,now)
    db.prepare('UPDATE selection SET profile=?, version=version+1 WHERE id=1').run(lastInsertRowid)
    return db.prepare(query+' WHERE id=?').get(lastInsertRowid)
  })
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
