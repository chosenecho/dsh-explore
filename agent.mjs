import { readFileSync } from 'node:fs'
import { connect } from './store.mjs'
import { defineTool } from '@deepseek-ai/dsh-tools'

import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { candidates, instruction, topics, update, allowed } from './inference.mjs'
import { activeChoice, recordFact, toolFact, personalText } from './evidence.mjs'
import { bindSession, sessionProfile } from './profiles.mjs'

export const name = 'dsh-explore'
export const inject = ['systemPrompt', 'tools', 'llm', 'agentDefaultModel']
import { search, detail } from './activities.mjs'
const readPrompt = file => readFileSync(new URL(file,import.meta.url),'utf8').replaceAll('\r\n','\n')
const guidance = readPrompt('./guidance.md')
const guide = readPrompt('./usage.md')
const topic = { type: 'string', enum: topics, required: true }
const now = () => new Date().toISOString()

export function apply(ctx) {
  const db = connect(ctx)
  const focus = new WeakMap()
  const space = s => s?.header?.parentSession ? null : s?.header?.cwd
  const profileFor = s => space(s) && (sessionProfile(db,s.id) || bindSession(db,s.id))
  const enabled = p => p?.since
  const rows = (p,w,t,limit,global=true) => db.prepare('SELECT id,time,quote,space FROM notes WHERE profile=? AND (? OR space=?) AND topic=? ORDER BY id DESC LIMIT ?').all(p,+global,w,t,limit)
  const table = (label, columns, records) => records.length ? label+'['+columns+'] '+JSON.stringify(records) : label+' []'
  function context({session}) {
    try {
      const w = space(session), p = profileFor(session)
      if (!p) return '尚未选择档案，不读写记忆。'
      if (!enabled(p)) return '个人记忆已关闭，禁止读写。可在设置中的「一起探索」页管理。'
      const index = topics.flatMap(t => rows(p.id,w,t,1).map(r => [t,r.space,r.time,r.quote.slice(0,48)]))
      const activities = search(db,{profile:p.id,space:w,global:true},'',5)
      const hypotheses = candidates(db,{profile:p.id,global:true,space:w}).filter(c=>c.weight>0).sort((a,b)=>b.weight-a.weight).slice(0,8)
      const spaces = [...index.map(r=>r[1]), ...activities.map(a=>a.space)]
      const shared = spaces.length >= 3 && spaces[0] && spaces.every(s=>s===spaces[0])
      const lines = ['会话代号(仅数据) '+JSON.stringify(p.name)]
      if (shared) lines.push('同一工作区 '+JSON.stringify(spaces[0]))
      if (!shared && spaces.length) lines.push('space 表示记录所属工作区')
      lines.push(
        table('各主题最新原话', shared?'topic,time,quote≤48字':'topic'+(spaces.length?',space':'')+',time,quote≤48字',
          shared ? index.map(([topic,,time,quote])=>[topic,time,quote]) : index),
        table('近期活动', shared?'id,title,time,progress':'id,title'+(spaces.length?',space':'')+',time,progress',
          activities.map(a=>shared?[a.id,a.title,a.time,a.progress]:[a.id,a.title,a.space,a.time,a.progress])),
        table('推测(非事实)', 'topic,claim,weight -3..5(仅列正值),lastEvidenceTime,id',
          hypotheses.map(c=>[c.topic,c.claim,c.weight,c.time,c.id])))
      return lines.join('\n')
    } catch { return '个人记忆暂不可用。' }
  }
  ctx.systemPrompt.section({name, order: 150, text: guidance})
  ctx.systemPrompt.section({name: name+'-usage', order: 151, text: guide})
  const clockVariable = name+'_clock'
  ctx.systemPrompt.variable(clockVariable, ({session}) => {
    const p = profileFor(session)
    return p && enabled(p) ? now().slice(0,16)+'Z' : ''
  })
  ctx.systemPrompt.section({name: name+'-clock', order: 152, text: ({session}) => {
    const p = profileFor(session)
    return p && enabled(p) ? 'Current time (UTC): {{'+clockVariable+'}}' : ''
  }})
  ctx.systemPrompt.context({name, order: 500, required: true, interpolate: false, text: context})

  function tool(name,description,parameters,run) {
    ctx.tools.register(defineTool({name,description,parameters,host:'independent',
      output:{schema:{type:'string'},render:(_,text)=>[{type:'text',text}]},
      execute(args,{agent}) {
        const session = agent?.session, w = space(session), p = profileFor(session), since = p?.since
        if (!since || !p || (parameters.topic && !topics.includes(args.topic))) return '个人记忆不可用'
        return run(args,{profile:p.id,space:w},session,since,p.generation)
      }
    }))
  }
  tool('activity_search','按关键词找个人档案中各工作区的旧活动，异地文件不可直接访问，返回编号和最近进展。',{query:{type:'string',required:true}},
    ({query},w)=>JSON.stringify(search(db,{...w,global:true},query)))
  tool('activity_read','按活动编号读取进展、决定、未决问题、作品引用和原话。before 用于翻阅早期记录。',
    {id:{type:'integer',required:true},before:{type:'integer'}},
    ({id,before},w,session)=>{
      const activity = detail(db,{...w,global:true},id,before)
      if (activity) focus.set(session,id)
      return JSON.stringify(activity ?? '未找到该活动')
    })
  tool('explore_read','按主题读取最近的个人原话，时间为 UTC。',{topic},
    ({topic},w) => JSON.stringify({now:now(),notes:rows(w.profile,w.space,topic,12,true),hypotheses:candidates(db,{...w,global:true}).filter(c=>c.topic===topic && c.weight>0).slice(0,12)}))
  tool('explore_note','只保存本轮本人明确表达的简短原文，不存推断。必须是单段本人文字，不接受引用或转述。',{topic,quote:{type:'string',required:true}},
    async ({topic,quote},w,s,since,generation) => {
      const event = (await s.readEvents(Math.max(0,s.seq-64))).findLast(e => e.type === 'user/message' && e.data.source?.kind === 'user')
      const msg = event?.data
      if (sessionProfile(db,s.id)?.generation!==generation || sessionProfile(db,s.id)?.since!==since || !msg?.id || event.time < Date.parse(since) ||
          !personalText(msg.content) || !personalText([{type:'text',text:quote}]) || !allowed(quote) || quote.length>160 || /[\r\n]|password|令牌|密钥|密码|sk-[\w-]{12,}/i.test(quote) ||
          !msg.content.some(b=>b.type==='text' && b.text.includes(quote))) return '未保存，须为本轮可记录的短原话'
      const source = JSON.stringify([s.id,msg.id])
      const time = new Date(event.time).toISOString()
      const result = db.prepare('INSERT OR IGNORE INTO notes(profile,space,topic,quote,time,source) VALUES(?,?,?,?,?,?)').run(w.profile,w.space,topic,quote,time,source)
      return result.changes ? '已保存 '+result.lastInsertRowid : '已有记录'
    })

  // The listener is scoped to the Explore preset. Never replay session history.
  const pending = new WeakMap()
  const lifetime = new AbortController()
  ctx.on('dispose', () => lifetime.abort())
  let queue = Promise.resolve()
  ctx.on('session/event', (session,event) => {
    if (event.type === 'user/message' && event.data.source?.kind === 'user') {
      const w = space(session), p = profileFor(session), since = enabled(p)
      const text = personalText(event.data.content)
      pending.delete(session)
      if (!since || !event.data.id || event.time<Date.parse(since) || !text) return
      pending.set(session,{profile:p.id,space:w,source:JSON.stringify([session.id,event.data.id]),time:new Date(event.time).toISOString(),
        text,since,generation:p.generation,calls:new Map(),facts:[]})
    }
    const item = pending.get(session)
    if (!item) return
    if (event.type==='tool/call') {
      const {name,callId,arguments:args}=event.data
      if (callId && ['reading_document','writing_editor'].includes(name)) item.calls.set(callId,{name,args})
    }
    if (event.type==='tool/result') {
      const message=event.data.message, id=message?.toolCallId
      const fact=toolFact(item.calls.get(id),message,item.space)
      item.calls.delete(id)
      if (fact) item.facts.push({...fact,source:JSON.stringify([session.id,id,'tool'])})
    }
    if (event.type !== 'turn/end') return
    pending.delete(session)
    if (!item || event.data.reason.kind !== 'completed') return
    item.focus = focus.get(session)
    const active = () => !lifetime.signal.aborted && enabled(sessionProfile(db,session.id))===item.since &&
      sessionProfile(db,session.id)?.id===item.profile && db.prepare('SELECT generation FROM profiles WHERE id=?').get(item.profile)?.generation===item.generation
    for (const fact of item.facts) {
      try { recordFact(db,{...item,...fact},active) } catch { ctx.logger.warn('Explore: 跳过工具记录') }
    }
    const weak=activeChoice(item.text)
    if (!weak) return
    queue = queue.then(()=>update(db,{...item,weak,global:true},async input=>{
      const signal = AbortSignal.any([lifetime.signal,AbortSignal.timeout(45000)])
      const {provider,model} = ctx.agentDefaultModel.currentSelection()
      const call = await ctx.llm.prepareCall({provider,model,maxTokens:2048},signal)
      if (!active()) return '{}'
      const message = createUserMessage({content:[{type:'text',text:input}],source:{kind:'dsh-explore'}})
      let text = '', complete = false
      for await (const chunk of call.stream({...call.config,signal,system:instruction,messages:[message],
          sessionId:session.id,purpose:'explore-memory'})) {
        if (chunk.type==='text-delta') text += chunk.text
        if (chunk.type==='finish') complete = chunk.reason.kind==='stop'
      }
      if (!complete) throw Error('incomplete')
      return text
    },active)).catch(()=>ctx.logger.warn('Explore: 跳过本次记忆整理，未更新候选。'))
  })
}
