import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { initializeMemory } from './memory-store.mjs'

const PROFILE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Resolve DSH_HOME the same way the rest of the plugin does: an explicit
// directory wins, otherwise ~/.dsh; a leading ~/ (or ~\) expands to the user's
// home directory.
export function resolveDshHome(env = process.env) {
  const configured = env?.DSH_HOME
  const home = typeof configured === 'string' && configured.trim() ? configured.trim() : '~/.dsh'
  const root = home === '~' ? homedir()
    : home.startsWith('~/') || home.startsWith('~\\') ? join(homedir(), home.slice(2)) : home
  return resolve(root)
}

// $DSH_HOME/explore-together — the plugin's private data directory. Pure: never creates.
export function exploreTogetherDirectory(env = process.env) {
  return resolve(resolveDshHome(env), 'explore-together')
}

export function exploreTogetherDir(env = process.env) {
  return exploreTogetherDirectory(env)
}

export function validateProfileUuid(uuid) {
  if (typeof uuid !== 'string' || !PROFILE_UUID.test(uuid)) {
    const error = new Error('Invalid profile uuid')
    error.code = 'invalid_profile'
    throw error
  }
  return uuid.toLowerCase()
}

// $DSH_HOME/explore-together/profiles/<uuid>/memory — the profile's Markdown memory root.
export function profileMemoryDirectory(uuid, env = process.env) {
  return resolve(exploreTogetherDirectory(env), 'profiles', validateProfileUuid(uuid), 'memory')
}

export function profileMemoryDir(uuid, env = process.env) {
  return profileMemoryDirectory(uuid, env)
}

// Per-profile private data directory (memory/ lives inside it; the crash
// journal lives next to memory/ in .journal/ so the memory tree stays clean).
export function profileDataDirectory(uuid, env = process.env) {
  return resolve(exploreTogetherDirectory(env), 'profiles', validateProfileUuid(uuid))
}

export function profileDataDir(uuid, env = process.env) {
  return profileDataDirectory(uuid, env)
}

// New file-memory tables. They are deliberately independent of the legacy
// notes / memory_* / activities tables, which stay untouched for old readers.
export const FILE_MEMORY_SCHEMA = `
CREATE TABLE IF NOT EXISTS fm_evidence(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile INTEGER NOT NULL REFERENCES profiles(id),
  session TEXT NOT NULL,
  message TEXT NOT NULL,
  start INTEGER NOT NULL,
  end INTEGER NOT NULL,
  quote TEXT NOT NULL,
  time TEXT NOT NULL,
  created TEXT NOT NULL,
  UNIQUE(profile,session,message,start,end,quote));
CREATE INDEX IF NOT EXISTS fm_evidence_profile ON fm_evidence(profile,id);
CREATE TABLE IF NOT EXISTS fm_files(
  profile INTEGER NOT NULL REFERENCES profiles(id),
  path TEXT NOT NULL,
  kind TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size INTEGER NOT NULL,
  updated TEXT,
  PRIMARY KEY(profile,path));
CREATE TABLE IF NOT EXISTS fm_terms(
  profile INTEGER NOT NULL,
  term TEXT NOT NULL,
  path TEXT NOT NULL,
  field TEXT NOT NULL,
  PRIMARY KEY(profile,term,path,field));
CREATE INDEX IF NOT EXISTS fm_terms_path ON fm_terms(profile,path);
CREATE TABLE IF NOT EXISTS fm_ops(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  op_id TEXT NOT NULL,
  profile INTEGER NOT NULL REFERENCES profiles(id),
  time TEXT NOT NULL,
  action TEXT NOT NULL,
  path TEXT,
  before_sha TEXT,
  after_sha TEXT,
  evidence_ids TEXT NOT NULL DEFAULT '[]',
  activity_id TEXT,
  event_id TEXT,
  detail TEXT,
  state TEXT NOT NULL DEFAULT 'committed');
CREATE INDEX IF NOT EXISTS fm_ops_profile ON fm_ops(profile,id);
CREATE INDEX IF NOT EXISTS fm_ops_op ON fm_ops(op_id);
CREATE TABLE IF NOT EXISTS fm_state(
  profile INTEGER NOT NULL,
  key TEXT NOT NULL,
  value TEXT,
  PRIMARY KEY(profile,key));
`

export function initializeFileMemory(db) {
  db.exec(FILE_MEMORY_SCHEMA)
}

export function connect(ctx) {
  const dir = exploreTogetherDirectory()
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  // Leave the legacy notes.sqlite untouched, including its journal and WAL.
  const db = new DatabaseSync(join(dir, 'profiles.sqlite'))
  try {
    db.exec(`PRAGMA busy_timeout=1500;
    PRAGMA foreign_keys=ON;
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS profiles(
      id INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL, created TEXT NOT NULL, since TEXT, generation INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS selection(
      id INTEGER PRIMARY KEY CHECK(id=1), profile INTEGER REFERENCES profiles(id), version INTEGER NOT NULL);
    INSERT OR IGNORE INTO selection VALUES(1,NULL,0);
    CREATE TABLE IF NOT EXISTS session_profiles(
      session TEXT PRIMARY KEY NOT NULL, profile INTEGER NOT NULL REFERENCES profiles(id));
    CREATE TABLE IF NOT EXISTS notes(id INTEGER PRIMARY KEY AUTOINCREMENT,
      profile INTEGER NOT NULL REFERENCES profiles(id),
      space TEXT, topic TEXT, quote TEXT, time TEXT, source TEXT, UNIQUE(profile,space,source,quote));
    CREATE INDEX IF NOT EXISTS by_topic ON notes(profile,topic,id);
    CREATE TABLE IF NOT EXISTS activities(
      id INTEGER PRIMARY KEY AUTOINCREMENT, profile INTEGER NOT NULL REFERENCES profiles(id),
      space TEXT NOT NULL, title TEXT NOT NULL, UNIQUE(profile,space,title));
    CREATE TABLE IF NOT EXISTS activity_events(
      note INTEGER PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
      activity INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
      progress TEXT NOT NULL, decision TEXT, question TEXT, file TEXT,
      related INTEGER REFERENCES activities(id) ON DELETE SET NULL, reason TEXT);
    CREATE INDEX IF NOT EXISTS timeline ON activity_events(activity,note);
    CREATE TRIGGER IF NOT EXISTS prune_activity AFTER DELETE ON activity_events BEGIN
      DELETE FROM activities WHERE id=OLD.activity AND NOT EXISTS
        (SELECT 1 FROM activity_events WHERE activity=OLD.activity);
    END;
    CREATE TABLE IF NOT EXISTS votes(
      note INTEGER REFERENCES notes(id) ON DELETE CASCADE,
      topic TEXT NOT NULL, claim TEXT NOT NULL, delta INTEGER NOT NULL,
      PRIMARY KEY(note,topic,claim));
    CREATE TABLE IF NOT EXISTS processed(
      profile INTEGER NOT NULL REFERENCES profiles(id), key TEXT NOT NULL, PRIMARY KEY(profile,key));
    CREATE TRIGGER IF NOT EXISTS invalidate AFTER DELETE ON notes BEGIN
      UPDATE profiles SET generation=generation+1 WHERE id=OLD.profile;
    END;
    COMMIT;`)
    initializeMemory(db)
    db.exec('BEGIN IMMEDIATE;' + FILE_MEMORY_SCHEMA + 'COMMIT;')
    ctx.on('dispose', () => db.close())
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
