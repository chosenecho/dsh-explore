import { allowed } from './inference.mjs'
import { record } from './activities.mjs'
import { createHash } from 'node:crypto'
import { posix, win32 } from 'node:path'

export function personalText(blocks) {
  if (!Array.isArray(blocks) || blocks.length!==1 || blocks[0].type!=='text') return null
  const text=blocks[0].text?.trim()
  return allowed(text) && text.length<=1600 && !/(?:^|[\r\n])\s*>|```|原文[：:]|引用[：:]|<quote/i.test(text) ? text : null
}
export const activeChoice = text => allowed(text) && /(?:^|[，。！？\s])我(?:选择|决定|想试试|改为|会继续|想尝试|更喜欢|想把|选了).+/u.test(text)

function workspaceFile(space,path) {
  if (!allowed(path) || /[\x00-\x1f]/.test(path) || path.split(/[\\/]/).includes('..')) return
  const api = space && win32.isAbsolute(space) && !posix.isAbsolute(space) ? win32 : posix
  if (api.isAbsolute(path)) {
    if (!space || !api.isAbsolute(space)) return
    path=api.relative(space,path)
  }
  const file=api.normalize(path).split(api.sep).join('/')
  if (!allowed(file) || /[:\\]/.test(file) || file.split('/').some(p=>!p || p.startsWith('.'))) return
  return file
}

export function toolFact(call,message,space) {
  if (!call || !message || message.isError) return
  try {
    const args=typeof call.args==='string'?JSON.parse(call.args):call.args
    const r=JSON.parse(message.content.find(b=>b.type==='text').text)
    if (!r || typeof r!=='object' || Array.isArray(r) || r.error) return
    const writing=call.name==='writing_editor', reading=call.name==='reading_document'
    if (!writing && !reading) return
    // writing_editor reports an explicit success envelope. reading_document
    // 0.3.0 `open` returns only {path,page} without success/visible flags, so
    // for reading those flags are optional; explicit failures are still refused.
    if (writing && !(r.success===true && r.visible===true && r.saved===true && ['create','replace','undo','redo'].includes(args?.action))) return
    if (reading && !(args?.action==='open' && (r.success===undefined || r.success===true) &&
        (r.visible===undefined || r.visible===true) && Number.isInteger(r.page) && r.page>0)) return
    const file=workspaceFile(space,r.path)
    if (!file) return
    // Titles are unique within a profile/workspace. Keep same-named files distinct.
    const name=posix.basename(file)
    const label=file.length<=35 ? file : name.slice(0,21).toWellFormed()+'…#'+createHash('sha256').update(file).digest('hex').slice(0,12)
    const ref=space ? {file} : {}
    if (writing) return {...ref,title:'写作 · '+label,progress:'写作工具已保存并展示 '+label}
    return {...ref,title:'阅读 · '+label,progress:'阅读工具已展示 '+label+' 第 '+r.page+' 页'}
  } catch { return }
}
export function recordFact(db,{profile,space,source,time,title,progress,file},active) {
  db.exec('BEGIN IMMEDIATE')
  try {
    if (!active() || !allowed(progress) || !allowed(title) || title.length>40) return false
    const row=db.prepare("INSERT OR IGNORE INTO notes(profile,space,topic,quote,time,source) VALUES(?,?,'工具结果',?,?,?)").run(profile,space,progress,time,source)
    if (!row.changes) return false
    if (!record(db,{profile,space},row.lastInsertRowid,progress,{title,progress},[],allowed,file)) return false
    db.exec('COMMIT')
    return true
  } finally { if(db.isTransaction) db.exec('ROLLBACK') }
}
