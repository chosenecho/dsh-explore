import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { initializeMemory } from './memory-store.mjs'

export function connect(ctx) {
  const configured = process.env.DSH_HOME
  const home = configured?.trim() ? configured : '~/.dsh'
  const root = home === '~' ? homedir()
    : home.startsWith('~/') || home.startsWith('~\\') ? join(homedir(), home.slice(2)) : home
  const dir = resolve(root, 'explore')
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
    ctx.on('dispose', () => db.close())
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
