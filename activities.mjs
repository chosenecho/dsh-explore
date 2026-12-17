import { isAbsolute, resolve } from 'node:path'
import { realpathSync, statSync } from 'node:fs'

export const activityInstruction = `同一次整理还要识别值得以后接着做的实践，包括没有文件的阅读、访谈、运动等。仅有兴趣、计划、请AI代做、询问旧事或虚构内容时省略 activity。有本人已做的具体进展时，在上面 JSON 顶层增加：
"activity":{"title":"简短稳定的活动名","progress":"本次实际进展","decision":"已决定什么","question":"尚未解决什么","file":"原话中的工作区相对路径","related":3,"reason":"相关依据"}
只需 title 和 progress，其余无依据就省略。activities 是既有活动；继续时用其 id 数字替代 title，保持同一件事。related 只填有明确联系的另一活动编号。仅根据原话，不虚构路径或结果。每项描述不超过80字。新建时不用 id。`

// Never open a model-selected file. Verify a literal path in the user's quote.
function available(space,file) {
  if (!file || !isAbsolute(space) || /[:\\]/.test(file) ||
      file.split('/').some(part=>!part || part.startsWith('.'))) return false
  try {
    const path = resolve(space,file)
    return realpathSync(path)===path && statSync(path).isFile()
  } catch { return false }
}

export function search(db,opts,query='',limit=12,focus=null) {
  const {profile,space,global=false} = typeof opts==='string' ? {profile:1,space:opts} : opts
  return db.prepare(`SELECT a.id,a.title,a.space,n.time,e.progress
    FROM activities a JOIN activity_events e ON e.note=(
      SELECT max(note) FROM activity_events WHERE activity=a.id)
    JOIN notes n ON n.id=e.note AND n.profile=a.profile AND n.space=a.space WHERE a.profile=? AND (? OR a.space=?) AND
      (?='' OR instr(lower(a.title),lower(?)) OR EXISTS (
        SELECT 1 FROM activity_events x JOIN notes m ON m.id=x.note
        WHERE x.activity=a.id AND m.profile=a.profile AND m.space=a.space AND instr(lower(concat_ws(' ',m.quote,x.progress,x.decision,x.question,x.file)),lower(?))))
    ORDER BY (a.id IS ?) DESC,n.time DESC,n.id DESC LIMIT ?`).all(profile,+global,space,query,query,query,focus,limit)
}

export function record(db,opts,note,quote,a,recent,allowed,toolFile=null) {
  const {profile,space}=opts.profile ? opts : {profile:1,space:opts}
  const clean = s => allowed(s) && s.length<=80 && !/[\r\n]/.test(s) ? s.trim() : null
  if (!clean(a?.progress)) return
  let id = a.id
  if (id == null || id===0) {
    const title = clean(a.title)
    if (!title || title.length>40) return
    db.prepare('INSERT OR IGNORE INTO activities(profile,space,title) VALUES(?,?,?)').run(profile,space,title)
    id = db.prepare('SELECT id FROM activities WHERE profile=? AND space=? AND title=?').get(profile,space,title).id
  } else if (!recent.some(x=>x.id===id)) return
  const related = clean(a.reason) && a.related!==id && recent.some(x=>x.id===a.related) ? a.related : null
  const literal = clean(a.file)
  // Only verified tool results supply a separate file reference. Model claims still require a literal quote.
  const file = toolFile ?? (literal && quote.includes(literal) ? literal : null)
  db.prepare(`INSERT INTO activity_events(note,activity,progress,decision,question,file,related,reason)
    VALUES(?,?,?,?,?,?,?,?)`).run(note,id,clean(a.progress),clean(a.decision),clean(a.question),
      file && available(space,file) ? file : null,related,related?clean(a.reason):null)
  return true
}

export function detail(db,opts,id,before=Number.MAX_SAFE_INTEGER) {
  const {profile,space}=opts.profile ? opts : {profile:1,space:opts}
  const item = db.prepare('SELECT id,title,space FROM activities WHERE profile=? AND (? OR space=?) AND id=?').get(profile,opts.global?1:0,space,id)
  if (!item) return
  const events = db.prepare(`SELECT e.note,n.time,n.source,n.quote,e.progress,e.decision,e.question,e.file,
      a.id AS related,a.title AS relatedTitle,CASE WHEN a.id IS NOT NULL THEN e.reason END AS reason
    FROM activity_events e JOIN notes n ON n.id=e.note LEFT JOIN activities a ON a.id=e.related AND a.profile=n.profile AND a.space=n.space
    WHERE n.profile=? AND (? OR n.space=?) AND e.activity=? AND e.note<? ORDER BY e.note DESC LIMIT 13`).all(profile,+!!opts.global,item.space,id,before)
  const more = events.length>12
  if (more) events.pop()
  for (const e of events) if (e.file) e.available=item.space===space && available(space,e.file)
  return {...item,events,before:more?events.at(-1).note:null}
}
