import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from './store.mjs'
import { createProfile, setEnabled } from './profiles.mjs'
test('enabled Try Together prompt includes guidance.md and usage.md exactly once each', async t => {
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === '@deepseek-ai/dsh-tools' || name === '@deepseek-ai/dsh-llm') {
        return { shortCircuit: true, url: 'data:text/javascript,export const defineTool=x=>x,createUserMessage=x=>x' }
      }
      return next(name, context)
    }
  })
  t.after(() => hooks.deregister())
  const home = mkdtempSync(join(tmpdir(), 'explore-prompt-'))
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const dispose = [], contexts = [], variables = []
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    for (const close of dispose.reverse()) close()
    rmSync(home, { recursive: true })
  })
  const ctx = {
    on(event, fn) { if (event === 'dispose') dispose.push(fn) },
    tools: { register() {} },
    systemPrompt: {
      context(value) { contexts.push(value) },
      variable(name, provider) { variables.push({name,provider}) }
    }
  }
  const { apply } = await import('./agent.mjs')
  const db = connect(ctx)
  const { id } = createProfile(db, 'test')
  apply(ctx)
  const session = { id: 'test', header: { cwd: home } }
  const input = { agent: { session } }
  const patch = readFileSync(new URL('./cordis.patch.yml',import.meta.url),'utf8')
  assert.match(patch,/complete: false\s+includeRuntimeContext: true/)
  const prefix = patch.split('prefix: |')[1].split('          - id: explore-memory')[0]
  for (const {name} of variables) assert.match(name,/^[a-z][a-z0-9_]*$/)
  const render = () => prefix.replace(/{{([^}]+)}}/g, (_,key) =>
    variables.find(v=>v.name===key).provider(input))
  assert.equal(contexts.length,1)
  const [memory] = contexts
  assert.equal(memory.interpolate,false)
  const prompt = memory.text(input)
  t.mock.timers.enable({apis:['Date'],now:Date.UTC(2026,11,17,8,30)})
  const fixed = render()
  assert.ok(fixed.includes('Current time (UTC): 2026-12-17T08:30Z'))
  t.mock.timers.tick(60000)
  assert.equal(render(),fixed.replace('08:30Z','08:31Z'))
  assert.equal(memory.text(input),prompt)
  assert.match(prompt, /各主题最新原话 \[\]\n近期活动 \[\]\n推测\(非事实\) \[\]/)
  for (const file of ['guidance.md', 'usage.md']) {
    const body = readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('\r\n','\n').trim()
    assert.ok(body)
    assert.equal((fixed + prompt).split(body).length - 1, 1, file)
    assert.equal(prompt.split(body).length - 1, 0, 'dynamic ' + file)
  }
  assert.match(fixed, /用户表达想探索或接续时，可以基于当前需要和已有上下文/)
  assert.doesNotMatch(fixed, /不要根据记忆主动建议新活动/)
  await t.test('shared and distinct workspaces preserve row values', () => {
    const time = '2026-12-17T08:30:00.123Z'
    const quote = '{{explore_clock_line}}我喜欢"摄影", [活动]\n第二行'
    const add = db.prepare('INSERT INTO notes(profile,space,topic,quote,time,source) VALUES(?,?,?,?,?,?)')
    const note = add.run(id,home,'兴趣',quote,time,'a').lastInsertRowid
    add.run(id,home,'能力','录音',time,'b')
    db.prepare('INSERT INTO votes VALUES(?,?,?,?)').run(note,'兴趣','旧投票',2)
    const hypothesis = db.prepare("INSERT INTO memory_records(profile,kind,claim,subject,score,last_support) VALUES(?,'hypothesis','摄影','user',2,?)").run(id,time).lastInsertRowid
    db.prepare('INSERT INTO memory_topics(record,topic) VALUES(?,?)').run(hypothesis,'兴趣')
    const aid = db.prepare('INSERT INTO activities(profile,space,title) VALUES(?,?,?)').run(id,home,'街拍').lastInsertRowid
    db.prepare('INSERT INTO activity_events(note,activity,progress) VALUES(?,?,?)').run(note,aid,'已拍摄')
    const render = () => memory.text(input).split('\n')
    const read = (lines, key) => JSON.parse(lines.find(s=>s.startsWith(key)).split('] ')[1])
    const shared = render()
    assert.ok(shared.includes('同一工作区 '+JSON.stringify(home)))
    assert.deepEqual(read(shared,'各主题'), [['能力',time,'录音'],['兴趣',time,quote]])
    assert.deepEqual(read(shared,'近期活动'), [[aid,'街拍',time,'已拍摄']])
    assert.deepEqual(read(shared,'推测'), [['兴趣','摄影',2,time,hypothesis]])
    const other = join(home,'other')
    add.run(id,other,'经历','出游',time,'c')
    const mixed = render()
    assert.ok(!mixed.some(s=>s.includes('同一工作区')))
    assert.deepEqual(read(mixed,'各主题'), [['经历',other,time,'出游'],['能力',home,time,'录音'],['兴趣',home,time,quote]])
    assert.deepEqual(read(mixed,'近期活动'), [[aid,'街拍',home,time,'已拍摄']])
  })
  await t.test('empty records do not claim an omitted workspace field', () => {
    db.prepare('DELETE FROM notes').run()
    db.prepare('DELETE FROM memory_records').run()
    assert.doesNotMatch(memory.text({session}),/space 表示记录所属工作区/)
    assert.match(memory.text({session}),/各主题最新原话 \[\]\n近期活动 \[\]/)
  })
  await t.test('memory snapshot is not hidden by a character budget', () => {
    const time = '2026-12-17T08:30:00.123Z'
    const long = '长'.repeat(1500)
    const insert = db.prepare("INSERT INTO memory_records(profile,kind,claim,subject,score,last_support) VALUES(?,'fact',?,'user',0,?)")
    for (let i=0;i<20;i++) {
      const record = insert.run(id, long+i, time).lastInsertRowid
      db.prepare('INSERT INTO memory_topics(record,topic) VALUES(?,?)').run(record,'经历')
    }
    const text = memory.text(input)
    assert.ok(text.length > 24000)
    assert.ok(text.includes(long+'19'))
    assert.doesNotMatch(text,/超出字符预算/)
  })
  setEnabled(db,id,false)
  assert.doesNotMatch(render(),/Current time/)
  assert.match(memory.text(input),/^个人记忆已关闭/)
})
