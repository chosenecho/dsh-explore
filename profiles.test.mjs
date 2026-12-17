import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { connect } from './store.mjs'
import { createProfile,selectProfile,currentProfile,listProfiles,sessionProfile,bindSession,setEnabled } from './profiles.mjs'
function fixture(t) {
  const home=mkdtempSync(join(tmpdir(),'profile-')); process.env.DSH_HOME=home
  const db=connect({on(_,dispose){t.after(()=>{dispose();rmSync(home,{recursive:true})})}}); return db
}
test('profiles select and immutable session binding', t=>{
  const db=fixture(t), a=createProfile(db,' 小黄 '), b=createProfile(db,'小吕')
  assert.equal(a.name,'小黄'); assert.equal(currentProfile(db).id,b.id)
  assert.equal(selectProfile(db,a.id).id,a.id); assert.equal(bindSession(db,'s').id,a.id)
  assert.equal(bindSession(db,'s',b.id),null); assert.equal(sessionProfile(db,'s').id,a.id)
  assert.equal(listProfiles(db).length,2)
})
test('enabled state is per profile', t=>{
  const db=fixture(t), p=createProfile(db,'x'); assert.ok(p.since)
  const off=setEnabled(db,p.id,false); assert.equal(off.since,null); assert.ok(off.generation>p.generation)
  assert.equal(setEnabled(db,999,false),null)
})
