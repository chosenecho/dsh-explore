import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { createProfile, selectProfile, currentProfile, bindSession, setEnabled } from './profiles.mjs'

test('profile settings contract',()=>{ const db=new DatabaseSync(':memory:'); db.exec(`CREATE TABLE profiles(id INTEGER PRIMARY KEY AUTOINCREMENT,uuid TEXT,name TEXT,created TEXT,since TEXT,generation INTEGER DEFAULT 0); CREATE TABLE selection(id INTEGER PRIMARY KEY,profile INTEGER,version INTEGER); INSERT INTO selection VALUES(1,NULL,0); CREATE TABLE session_profiles(session TEXT PRIMARY KEY,profile INTEGER);`); const p=createProfile(db,' 小黄 '); assert.equal(p.name,'小黄'); assert.equal(currentProfile(db).id,p.id); assert.equal(bindSession(db,'s1').id,p.id); assert.equal(bindSession(db,'s1',p.id).id,p.id); assert.equal(bindSession(db,'s1',99),null); assert.equal(setEnabled(db,p.id,false).since,null); db.close() })
