import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { toolFact } from './evidence.mjs'

// toolFact is the only evidence helper on the live 0.11.0 path: the Agent
// extension uses it to verify writing_editor / reading_document results before
// keeping an in-memory receipt that explore_together_remember can explicitly
// bind to an activity event. The legacy recordFact / organizer / inference
// score helpers are not reachable from the package exports and have no tests.
const result = value => ({isError: false, content: [{type: 'text', text: JSON.stringify(value)}]})
const call = (name, action = 'open') => ({name, args: {action}})

test('writing_editor facts require an explicit successful, saved, visible result from a mutating action', () => {
  const fact = (action, value, space = '/workspace') => toolFact({name: 'writing_editor', args: {action}}, result(value), space)
  const saved = {success: true, saved: true, visible: true, path: 'draft.md'}
  assert.deepEqual(fact('create', saved),
    {file: 'draft.md', title: '写作 · draft.md', progress: '写作工具已保存并展示 draft.md'})
  for (const action of ['replace', 'undo', 'redo']) assert.equal(fact(action, saved)?.file, 'draft.md', action)
  for (const action of ['read', 'search', 'open', undefined]) assert.equal(fact(action, saved), undefined, String(action))

  for (const bad of [
    {success: true, saved: false, visible: true, path: 'draft.md'},
    {success: true, saved: true, visible: false, path: 'draft.md'},
    {success: false, saved: true, visible: true, path: 'draft.md'},
    {success: true, saved: true, visible: true, path: 'draft.md', error: 'save failed'},
    {path: 'draft.md'}, // the reading_document envelope is not enough for writing_editor
    null, 'ok', [],
  ]) assert.equal(fact('create', bad), undefined, JSON.stringify(bad))

  assert.equal(toolFact(call('writing_editor', 'create'), {isError: true, content: []}, '/workspace'), undefined)
  assert.equal(toolFact(call('writing_editor', 'create'), {isError: false, content: [{type: 'text', text: 'not json'}]}, '/workspace'), undefined)
  for (const path of ['../bad.md', '/absolute.md', 'secret/../x.md', 'a\\b.md', '']) {
    assert.equal(fact('create', {...saved, path}), undefined, path)
  }
})

test('reading_document open facts accept the read-together 0.3.0 {path,page} result and reject failures or invalid pages', () => {
  const read = (value, action = 'open', space = '/workspace') => toolFact({name: 'reading_document', args: {action}}, result(value), space)
  const real = read({path: 'books/guide.pdf', page: 4})
  assert.equal(real?.file, 'books/guide.pdf')
  assert.equal(real?.title, '阅读 · books/guide.pdf')
  assert.match(real?.progress, /阅读工具已展示 books\/guide\.pdf 第 4 页/)

  // Older envelopes carrying explicit positive flags remain valid.
  assert.equal(read({success: true, visible: true, path: 'book.pdf', page: 4})?.file, 'book.pdf')
  // An absolute path inside the workspace is normalised to a relative receipt path.
  assert.equal(read({path: '/workspace/books/guide.pdf', page: 4})?.file, 'books/guide.pdf')

  for (const bad of [
    {error: '文件不存在'},
    {error: '读取失败', path: 'book.pdf', page: 1},
    {success: false, path: 'book.pdf', page: 1},
    {visible: false, path: 'book.pdf', page: 1},
    {success: 'yes', path: 'book.pdf', page: 1},
    {visible: 'yes', path: 'book.pdf', page: 1},
    {path: 'book.pdf', page: 0},
    {path: 'book.pdf', page: -1},
    {path: 'book.pdf', page: 1.5},
    {path: 'book.pdf', page: '1'},
    {path: 'book.pdf'},
    {page: 1},
    null, 'ok', [],
  ]) assert.equal(read(bad), undefined, JSON.stringify(bad))

  // pages/navigate return a page but do not open and display the document.
  for (const action of ['pages', 'navigate', 'bookmark_open', 'close', null]) {
    assert.equal(read({path: 'book.pdf', page: 1}, action), undefined, String(action))
  }
  assert.equal(toolFact({name: 'reading_document', args: {}}, result({path: 'book.pdf', page: 1}), '/workspace'), undefined)
  for (const path of ['../bad.pdf', '/outside/secret.pdf', 'secret/password.pdf', 'C:/outside.pdf', '']) {
    assert.equal(read({path, page: 1}), undefined, path)
  }
  assert.equal(toolFact(call('reading_document', 'open'), {isError: true, content: []}, '/workspace'), undefined)
  assert.equal(toolFact(call('reading_document', 'open'), {isError: false, content: [{type: 'text', text: 'not json'}]}, '/workspace'), undefined)
})

test('absolute workspace paths normalize to relative receipts on Windows and POSIX hosts', () => {
  // Platform-adaptive workspace: on Windows this is a drive-absolute path and
  // exercises the win32 normalizer; on POSIX it exercises the posix normalizer.
  const space = join(tmpdir(), 'ws')
  const write = toolFact({name: 'writing_editor', args: {action: 'create'}},
    result({success: true, saved: true, visible: true, path: join(space, 'draft.md')}), space)
  assert.equal(write?.file, 'draft.md')
  assert.equal(write?.title, '写作 · draft.md')
  const read = toolFact({name: 'reading_document', args: {action: 'open'}},
    result({path: join(space, 'books', 'guide.pdf'), page: 3}), space)
  assert.equal(read?.file, 'books/guide.pdf')
  assert.equal(read?.title, '阅读 · books/guide.pdf')
  assert.match(read?.progress, /阅读工具已展示 books\/guide\.pdf 第 3 页/)
  // An absolute path outside the workspace is rejected even when it has no '..'.
  assert.equal(toolFact({name: 'reading_document', args: {action: 'open'}},
    result({path: join(tmpdir(), 'outside', 'guide.pdf'), page: 1}), space), undefined)
  assert.equal(toolFact({name: 'writing_editor', args: {action: 'create'}},
    result({success: true, saved: true, visible: true, path: join(tmpdir(), 'outside', 'draft.md')}), space), undefined)

  // Explicit win32-shaped paths exercise the Windows-absolute branch on every
  // host, so CI on POSIX still covers it and Windows covers it twice.
  const winSpace = 'C:\\Users\\tester\\work'
  const winWrite = toolFact({name: 'writing_editor', args: {action: 'create'}},
    result({success: true, saved: true, visible: true, path: 'C:\\Users\\tester\\work\\draft.md'}), winSpace)
  assert.equal(winWrite?.file, 'draft.md')
  const winRead = toolFact({name: 'reading_document', args: {action: 'open'}},
    result({path: 'C:\\Users\\tester\\work\\books\\guide.pdf', page: 2}), winSpace)
  assert.equal(winRead?.file, 'books/guide.pdf')
  for (const path of [
    'C:\\Users\\tester\\outside\\draft.md',
    'D:\\work\\draft.md',
    '\\\\server\\share\\guide.pdf',
    'C:\\Users\\tester\\work\\..\\outside.pdf',
    'C:\\Users\\tester\\work\\secret\\password.pdf',
  ]) {
    const call = {name: path.endsWith('.pdf') ? 'reading_document' : 'writing_editor', args: {action: path.endsWith('.pdf') ? 'open' : 'create'}}
    const payload = call.name === 'reading_document'
      ? {path, page: 1}
      : {success: true, saved: true, visible: true, path}
    assert.equal(toolFact(call, result(payload), winSpace), undefined, path)
  }
})
