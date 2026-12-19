import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'
import { apply } from './index.mjs'

test('settings activate with default and configured Harness homes', t => {
  const root = mkdtempSync(join(tmpdir(), 'explore-together-settings-'))
  const original = { ...process.env }
  t.after(() => {
    for (const key of ['HOME','USERPROFILE','DSH_HOME']) {
      if (original[key] === undefined) delete process.env[key]
      else process.env[key] = original[key]
    }
    rmSync(root, { recursive: true, force: true })
  })
  process.env.USERPROFILE = process.env.HOME = root
  assert.equal(homedir(), root)
  for (const home of [undefined, '  ', join(root, 'custom')]) {
    if (home === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = home
    let dispose, route
    try {
      apply({ on: (_, fn) => { dispose = fn }, effect: fn => fn(),
        webServer: { register: value => { route = value } } })
      assert.equal(route.path, '/explore-together/settings')
      assert.ok(existsSync(join(home?.trim() || join(root, '.dsh'), 'explore-together', 'profiles.sqlite')))
    } finally { dispose?.() }
  }
})
