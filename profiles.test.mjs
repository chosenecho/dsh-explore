import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { connect, profileDataDirectory } from './store.mjs'
import {
  DEFAULT_PROFILE_NAME, ensureDefaultProfile, createProfile, renameProfile, selectProfile,
  currentProfile, listProfiles, sessionProfile, bindSession, setEnabled,
} from './profiles.mjs'
import { ensurePersonalSpace } from './personal-space.mjs'

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'profile-'))
  process.env.DSH_HOME = home
  const db = connect({ on(_, dispose) { t.after(() => { dispose(); rmSync(home, { recursive: true, force: true }) }) } })
  return { db, home }
}

function rawProfile(db, id) {
  return db.prepare('SELECT id,uuid,name,created,since,generation FROM profiles WHERE id=?').get(id)
}

function databaseState(db) {
  return JSON.stringify({
    profiles: db.prepare('SELECT * FROM profiles ORDER BY id').all(),
    selection: db.prepare('SELECT * FROM selection ORDER BY id').all(),
    sessions: db.prepare('SELECT * FROM session_profiles ORDER BY session').all(),
  })
}

test('profiles select and immutable session binding', t => {
  const { db } = fixture(t)
  const a = createProfile(db, ' 小黄 '), b = createProfile(db, '小吕')
  assert.equal(a.name, '小黄'); assert.equal(currentProfile(db).id, b.id)
  assert.equal(selectProfile(db, a.id).id, a.id); assert.equal(bindSession(db, 's').id, a.id)
  assert.equal(bindSession(db, 's', b.id), null); assert.equal(sessionProfile(db, 's').id, a.id)
  assert.equal(listProfiles(db).length, 2)
})

test('enabled state is per profile', t => {
  const { db } = fixture(t)
  const p = createProfile(db, 'x'); assert.ok(p.since)
  const off = setEnabled(db, p.id, false); assert.equal(off.since, null); assert.ok(off.generation > p.generation)
  assert.equal(setEnabled(db, 999, false), null)
})

test('ensureDefaultProfile creates the enabled default only on an empty table', t => {
  const { db } = fixture(t)
  assert.deepEqual(listProfiles(db), [])

  const first = ensureDefaultProfile(db)
  assert.equal(first.created, true)
  assert.equal(first.profile.name, DEFAULT_PROFILE_NAME)
  assert.equal(DEFAULT_PROFILE_NAME, '我的记忆')
  assert.ok(first.profile.since, 'the automatic default profile starts enabled')
  assert.equal(currentProfile(db).id, first.profile.id, 'the automatic default becomes the current default')
  assert.deepEqual(listProfiles(db), [first.profile])
  assert.equal(db.prepare('SELECT version FROM selection WHERE id=1').get().version, 1)

  // A second (or concurrent-later) call is a pure no-op: no new row, no rename,
  // no selection bump, even when a custom name is offered.
  const before = databaseState(db)
  const again = ensureDefaultProfile(db, { name: '不会生效' })
  assert.equal(again.created, false)
  assert.deepEqual(again.profile, first.profile)
  assert.equal(databaseState(db), before)
  assert.equal(listProfiles(db).length, 1)
})

test('ensureDefaultProfile validates an optional name before creating anything', t => {
  const { db } = fixture(t)
  for (const name of [null, '', '   ', '\t\n', 'x'.repeat(65), '坏\u0000名', '坏\n名', 42, {}, []]) {
    assert.equal(ensureDefaultProfile(db, { name }), null, 'should reject ' + JSON.stringify(name))
    assert.deepEqual(listProfiles(db), [])
  }
  const custom = ensureDefaultProfile(db, { name: '  自定义名称  ' })
  assert.equal(custom.created, true)
  assert.equal(custom.profile.name, '自定义名称')
})

test('ensureDefaultProfile never touches existing profiles, including a disabled default', t => {
  const { db } = fixture(t)
  const p = createProfile(db, '已有档案')
  const off = setEnabled(db, p.id, false)
  assert.equal(off.since, null)
  assert.equal(bindSession(db, 'sess-off', p.id).id, p.id)
  const before = databaseState(db)

  const again = ensureDefaultProfile(db)
  assert.equal(again.created, false)
  assert.equal(again.profile.id, p.id)
  assert.equal(again.profile.name, '已有档案')
  assert.equal(again.profile.since, null, 'a user-disabled profile must not be re-enabled')
  assert.equal(databaseState(db), before)
  assert.equal(listProfiles(db).length, 1)

  // With several profiles, the current default is reported and nothing moves.
  const second = createProfile(db, '第二个')
  const snapshot = databaseState(db)
  const third = ensureDefaultProfile(db, { name: '另一个默认名' })
  assert.equal(third.created, false)
  assert.equal(third.profile.id, second.id)
  assert.equal(third.profile.name, '第二个')
  assert.equal(databaseState(db), snapshot)
  assert.equal(listProfiles(db).length, 2)
})

test('ensureDefaultProfile is idempotent across database connections', t => {
  const { db } = fixture(t)
  let disposeOther = null
  const other = connect({ on(_, dispose) { disposeOther = dispose } })
  try {
    const first = ensureDefaultProfile(db)
    const second = ensureDefaultProfile(other)
    assert.equal(first.created, true)
    assert.equal(second.created, false)
    assert.equal(second.profile.id, first.profile.id)
    assert.equal(second.profile.name, '我的记忆')
    assert.equal(listProfiles(other).length, 1)
  } finally {
    // Close before the fixture's after hook removes DSH_HOME (Windows file locks).
    try { disposeOther?.() } catch { /* already closed */ }
  }
})

test('renameProfile applies the createProfile name rules', t => {
  const { db } = fixture(t)
  const p = createProfile(db, '原名')
  const original = JSON.stringify(rawProfile(db, p.id))

  for (const name of [null, undefined, 7, {}, [], '', '   ', '\t\n', 'x'.repeat(65), '坏\u0000名', '坏\n名', '坏\t名', '坏\u007f名']) {
    assert.equal(renameProfile(db, p.id, name), null, 'should reject ' + JSON.stringify(name))
    assert.equal(JSON.stringify(rawProfile(db, p.id)), original)
  }
  for (const id of [0, -1, 1.5, '1', null, undefined, 99999]) {
    assert.equal(renameProfile(db, id, '有效名称'), null, 'should reject id ' + String(id))
  }
  assert.equal(JSON.stringify(rawProfile(db, p.id)), original)

  // Exactly 64 characters are accepted; surrounding whitespace is trimmed like createProfile.
  const max = '名'.repeat(64)
  const renamed = renameProfile(db, p.id, '  ' + max + '  ')
  assert.equal(renamed.id, p.id)
  assert.equal(renamed.name, max)
  assert.equal(renamed.uuid, undefined, 'the rename result follows the profile row shape')
  assert.equal(rawProfile(db, p.id).name, max)

  // createProfile and renameProfile share the same limit.
  assert.equal(createProfile(db, 'x'.repeat(65)), null)
  assert.equal(createProfile(db, ' 有效创建 ').name, '有效创建')
})

test('renameProfile updates only profiles.name and keeps bindings, counters and files intact', t => {
  const { db } = fixture(t)
  const a = createProfile(db, '甲'), b = createProfile(db, '乙')
  assert.equal(bindSession(db, 'sess-a', a.id).id, a.id)
  assert.equal(bindSession(db, 'sess-b', b.id).id, b.id)
  setEnabled(db, b.id, false)
  ensurePersonalSpace(db, a.id)
  ensurePersonalSpace(db, b.id)

  const beforeA = {...rawProfile(db, a.id)}
  const dirA = profileDataDirectory(beforeA.uuid)
  const filesBefore = readdirSync(dirA, { recursive: true }).map(String).sort()
  const stateBefore = databaseState(db)

  const renamed = renameProfile(db, a.id, '  新的名字  ')
  assert.equal(renamed.id, a.id)
  assert.equal(renamed.name, '新的名字')
  assert.equal(renamed.uuid, undefined, 'only the profile row shape is returned')
  assert.equal(renamed.since, beforeA.since)
  assert.equal(renamed.generation, beforeA.generation)

  const afterA = {...rawProfile(db, a.id)}
  assert.equal(afterA.uuid, beforeA.uuid, 'uuid must not change')
  assert.equal(afterA.created, beforeA.created, 'created must not change')
  assert.equal(afterA.since, beforeA.since, 'since must not change')
  assert.equal(afterA.generation, beforeA.generation, 'generation must not change')
  assert.equal(afterA.name, '新的名字')

  // Every other row and column, the selection version and all session bindings are untouched.
  const expectedBefore = JSON.parse(stateBefore)
  expectedBefore.profiles = expectedBefore.profiles.map(row => row.id === a.id ? {...row, name: '新的名字'} : row)
  assert.equal(databaseState(db), JSON.stringify(expectedBefore))
  assert.equal(sessionProfile(db, 'sess-a').id, a.id)
  assert.equal(sessionProfile(db, 'sess-a').name, '新的名字')
  assert.equal(sessionProfile(db, 'sess-b').name, '乙')

  // Disabled state is preserved by rename as well.
  const stillOff = renameProfile(db, b.id, '乙改')
  assert.equal(stillOff.name, '乙改')
  assert.equal(stillOff.since, null)

  // The Markdown directory is keyed by uuid, so renaming moves and rewrites nothing.
  const dirAAfter = profileDataDirectory(rawProfile(db, a.id).uuid)
  assert.equal(dirAAfter, dirA)
  assert.ok(existsSync(join(dirA, 'memory', 'MEMORY.md')))
  assert.ok(existsSync(join(dirA, 'memory', 'interests.md')))
  assert.deepEqual(readdirSync(dirA, { recursive: true }).map(String).sort(), filesBefore)
})
