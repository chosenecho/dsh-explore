import { readFileSync } from 'node:fs'
import { connect } from './store.mjs'
import { defineTool } from '@deepseek-ai/dsh-tools'

import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { candidates, topics, allowed } from './inference.mjs'
import { recordFact, toolFact, personalText } from './evidence.mjs'
import { bindSession, sessionProfile, setEnabled, deleteNote } from './profiles.mjs'
import { organizeMemory, memoryInstruction, memoryBlocks, isAuthorizationUncertain } from './memory-organizer.mjs'
import { queryMemory, readMemory, deleteMemory, archiveMemory, isSourceKnown } from './memory-store.mjs'

import { memoryStatus, getMemoryStatus, setMemoryStatus } from './memory-status.mjs'
export { getMemoryStatus } from './memory-status.mjs'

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
  let history = new WeakMap(), pending = new WeakMap()
  const observedGeneration = new Map(), waitingByProfile = new Map()
  const waitingFor = profile => waitingByProfile.get(profile) ?? 0
  // Preserve the existing legacy vote reader. New organizing writes only to memory records.
  const invalidate = (profile,generation) => {
    const previous = observedGeneration.get(profile)
    if (previous !== undefined && previous !== generation) {
      memoryStatus.delete(profile)
      // Keep the queue chain. Captured generations reject stale weak session state.
    }
    observedGeneration.set(profile,generation)
  }
  const currentStatus = (profile,generation) => {
    invalidate(profile,generation)
    return getMemoryStatus(profile)
  }
  const space = s => s?.header?.parentSession ? null : s?.header?.cwd
  const profileFor = s => space(s) && (sessionProfile(db,s.id) || bindSession(db,s.id))
  const enabled = p => p?.since
  const rows = (p,w,t,limit,global=true) => db.prepare('SELECT id,time,quote,space FROM notes WHERE profile=? AND (? OR space=?) AND topic=? ORDER BY id DESC LIMIT ?').all(p,+global,w,t,limit)
  const table = (label, columns, records) => records.length ? label+'['+columns+'] '+JSON.stringify(records) : label+' []'
  function context(session) {
    try {
      const w = space(session), p = profileFor(session)
      if (p) invalidate(p.id,p.generation)
      if (!p) return '尚未选择档案，不读写记忆。'
      if (!enabled(p)) return '个人记忆已关闭，禁止读写。可在设置中的「一起试试 · Try Together」页管理。'
      const index = topics.flatMap(t => rows(p.id,w,t,1).map(r => [t,r.space,r.time,r.quote.slice(0,48)]))
      const activities = search(db,{profile:p.id,space:w,global:true},'',5)
      const hypotheses = candidates(db,{profile:p.id,global:true,space:w}).filter(c=>c.weight>0).sort((a,b)=>b.weight-a.weight).slice(0,8)
      const spaces = [...index.map(r=>r[1]), ...activities.map(a=>a.space)]
      const shared = spaces.length >= 3 && spaces[0] && spaces.every(s=>s===spaces[0])
      const lines = ['会话代号(仅数据) '+JSON.stringify(p.name)]
      if (shared) lines.push('同一工作区 '+JSON.stringify(spaces[0]))
      lines.push(
        table('各主题最新原话', shared?'topic,time,quote≤48字':'topic,space,time,quote≤48字',
          shared ? index.map(([topic,,time,quote])=>[topic,time,quote]) : index),
        table('近期活动', shared?'id,title,time,progress':'id,title,space,time,progress',
          activities.map(a=>shared?[a.id,a.title,a.time,a.progress]:[a.id,a.title,a.space,a.time,a.progress])),
        table('推测(非事实)', 'topic,claim,weight -3..5(仅列正值),lastEvidenceTime,id',
          hypotheses.map(c=>[c.topic,c.claim,c.weight,c.time,c.id])))
      const current = history.get(session)

      const query = current?.generation === p.generation ? current.messages.at(-1)?.text ?? '' : ''
      const status = currentStatus(p.id,p.generation)
      const memory = queryMemory(db,{profile:p.id,query,limit:20,includeEvidence:false})
      const packed = JSON.stringify(memory)
      if (packed.length>24000) lines.push('个人记忆上下文超出字符预算，未展示不完整的纠正关系。请用 explore_memory 分主题查看。')
      else if (memory.length) lines.push(table('个人记忆（有来源的陈述、状态、推测与活动）','records',memory))
      if (!query.trim() && memory.length) lines.push('当前未取得可用的用户查询，以上个人记忆仅为近期概览，未按本轮任务匹配。')
      if (status) lines.push(JSON.stringify(status))
      return lines.join('\n')
    } catch { return '个人记忆暂不可用。' }
  }
  const sessionOf = input => input.agent?.session ?? input.session
  ctx.systemPrompt.variable('explore_guidance', () => guidance.trim())
  ctx.systemPrompt.variable('explore_resume', () => guide.trim())
  ctx.systemPrompt.variable('explore_clock_line', input =>
    enabled(profileFor(sessionOf(input))) ? 'Current time (UTC): '+now().slice(0,16)+'Z' : '')
  // Keep user quotes literal and the minute clock out of retained memory snapshots.
  ctx.systemPrompt.context({name, order: 500, required: true, interpolate: false,
    text: input => context(sessionOf(input))})

  function tool(name,description,parameters,run,manageWhenDisabled=false) {
    ctx.tools.register(defineTool({name,description,parameters,host:'independent',
      output:{schema:{type:'string'},render:(_,text)=>[{type:'text',text}]},
      execute(args,{agent}) {
        const session = agent?.session, w = space(session), p = profileFor(session), since = p?.since
        if (!p || (!since && !manageWhenDisabled) || (parameters.topic && !topics.includes(args.topic))) return '个人记忆不可用'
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
    ({topic},w) => JSON.stringify({now:now(),notes:rows(w.profile,w.space,topic,12,true),hypotheses:candidates(db,{...w,global:true}).filter(c=>c.topic===topic && c.weight>0).slice(0,12),memory:queryMemory(db,{profile:w.profile,topic,limit:12})}))
  tool('explore_memory','仅按用户明确要求管理个人记忆，关闭时也可显式查看旧记录，禁止自行查找作个性化依据。delete 删除条目保留原话。delete_note 按原话编号删除原话并清理关联。enable/disable 仅在用户明确要求开启/关闭时调用。删除和开关不得自行执行。用户更正由当前消息整理并保留原话依据，关闭时不自动整理更正。status 查看状态。',
    {action:{type:'string',enum:['search','read','delete','delete_note','archive','status','enable','disable'],required:true},query:{type:'string'},id:{type:'integer'},archived:{type:'boolean'}},
    ({action,query,id,archived},w,session) => {
      if (action==='enable' || action==='disable') {
        const p=setEnabled(db,w.profile,action==='enable')
        if (p) { invalidate(p.id,p.generation); memoryStatus.delete(p.id); history.delete(session); pending.delete(session) }
        return JSON.stringify({enabled:!!p?.since,generation:p?.generation,status:getMemoryStatus(w.profile)})
      }
      if (action==='status') return JSON.stringify(currentStatus(w.profile,sessionProfile(db,session.id)?.generation) ?? {state:'idle'})
      if (action==='search') return JSON.stringify(queryMemory(db,{profile:w.profile,query:query ?? ''}))
      if (!Number.isSafeInteger(id) || id<1) return '需要有效的记忆编号'
      if (action==='delete_note') {
        const deleted=!!deleteNote(db,w.profile,id)
        if (deleted) { invalidate(w.profile,sessionProfile(db,session.id)?.generation); memoryStatus.delete(w.profile) }
        return JSON.stringify({deleted})
      }
      if (action==='read') return JSON.stringify(readMemory(db,{profile:w.profile,id}) ?? '未找到该记忆')
      if (action==='delete') return JSON.stringify({deleted:deleteMemory(db,{profile:w.profile,id}),originalQuotesRetained:true})
      return JSON.stringify(archiveMemory(db,{profile:w.profile,id,archived:archived ?? true}))
    },true)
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

  // No history replay. Each live user event owns one immutable input snapshot.
  const lifetime = new AbortController()
  const queues = new Map(), inFlight = new Set()
  ctx.on('dispose', () => {
    lifetime.abort(); queues.clear(); inFlight.clear(); waitingByProfile.clear()
    history = new WeakMap(); pending = new WeakMap()
    for (const profile of observedGeneration.keys()) memoryStatus.delete(profile)
    observedGeneration.clear()
  })
  const activeFor = (session,item) => () => !lifetime.signal.aborted &&
    !!enabled(sessionProfile(db,session.id)) && sessionProfile(db,session.id)?.since===item.since && sessionProfile(db,session.id)?.id===item.profile &&
    sessionProfile(db,session.id)?.generation===item.generation
  const report = (profile,generation) => {
    if (observedGeneration.get(profile)!==generation || db.prepare('SELECT generation FROM profiles WHERE id=?').get(profile)?.generation!==generation) return
    setMemoryStatus(profile,{state:'failed',generation,message:'本次个人记忆整理失败，未提交整理结果。后续消息仍可整理。',time:now(),waiting:waitingFor(profile)})
    ctx.logger.warn('Try Together: 本次个人记忆整理失败，未提交整理结果。')
  }
  ctx.on('session/event', (session,event) => {
    if (lifetime.signal.aborted) return
    if (event.type === 'assistant/message') {
      const p=profileFor(session), old=history.get(session), message=event.data
      if (p) invalidate(p.id,p.generation)
      if (enabled(p) && old?.generation===p.generation && old.acceptAssistant &&
          message.source?.kind==='model' && !message.hidden && !message.deleted && message.visible!==false && Array.isArray(message.content)) {
        const blocks=message.content.filter(b=>b.type==='text' && !b.hidden && b.visible!==false)
        const text=blocks.map(b=>b.text).join('\n')
        // Assistant text explains references only and is never an evidence source.
        if (text && memoryBlocks({blocks}).map(b=>b.text).join('\n')===text && allowed(text))
          history.set(session,{...old,messages:[...old.messages.slice(-3),{role:'assistant',session:session.id,text}]})
      }
    }
    if (event.type === 'user/message' && event.data.source?.kind === 'user') {
      const w = space(session), p = profileFor(session), since = enabled(p)
      if(p) invalidate(p.id,p.generation)
      if (!since || !event.data.id || event.time<Date.parse(since)) return
      try {
      const blocks = event.data.content?.map(b=>b.type==='text'?{type:b.type,text:b.text}:{type:b.type}) ?? []
      if (!blocks.length) return
      const item = {profile:p.id,session:session.id,space:w,source:JSON.stringify([session.id,event.data.id]),
        time:new Date(event.time).toISOString(),blocks,since,generation:p.generation,calls:new Map(),facts:[],acceptTools:allowed(blocks.filter(b=>b.type==='text').map(b=>b.text).join('\n'))}
      item.authorizationUncertain=isAuthorizationUncertain(item)
      const key = JSON.stringify([p.id,session.id,item.source])
      if (inFlight.has(key) || isSourceKnown(db,item)) return
      const safe = memoryBlocks(item,{deferAuthorization:item.authorizationUncertain})
      const priorItems=(pending.get(session) ?? []).filter(old=>activeFor(session,old)() && (old.calls.size || old.facts.length))
      if (!safe.length && !item.authorizationUncertain) {
        pending.set(session,[...priorItems,{...item,acceptTools:false}])
        history.delete(session)
        return
      }
      pending.set(session,[...priorItems,item])
      const old = history.get(session)
      const messages = old?.generation===p.generation ? old.messages : []
      item.context = item.authorizationUncertain ? [] : messages.slice(-4)
      // Restrictive directives are excluded from the next message's context as well.
      const text = safe.map(b=>b.text).join('\n')
      const originalText = blocks.filter(b=>b.type==='text').map(b=>b.text).join('\n')
      // Only explicit memory-number syntax binds mandatory candidates. Ordinary #numbers remain conversation text.
      item.requiredIds=[...new Set([...originalText.matchAll(/(?:记忆|推测|条目)\s*(?:编号\s*)?[#＃]\s*(\d+)/gu)].map(m=>Number(m[1])))]
      if (!item.authorizationUncertain && safe.map(b=>b.text).join('\n')===originalText && allowed(originalText)) history.set(session,{generation:p.generation,acceptAssistant:true,messages:[...messages.slice(-3),{role:'user',session:session.id,text,source:item.source}]})
      else { history.set(session,{generation:p.generation,acceptAssistant:false,messages:[]}) }
      const active = activeFor(session,item)
      inFlight.add(key)
      waitingByProfile.set(p.id,waitingFor(p.id)+1)
      const enqueued = Date.now()
      const work = (queues.get(p.id) ?? Promise.resolve()).then(async () => {
        waitingByProfile.set(p.id,Math.max(0,waitingFor(p.id)-1))
        if (!active()) return
        setMemoryStatus(p.id,{state:'processing',generation:p.generation,waiting:waitingFor(p.id),waitMs:Date.now()-enqueued})
        await organizeMemory(db,item,async input => {
          if (!active()) throw Error('inactive')
          const signal = AbortSignal.any([lifetime.signal,AbortSignal.timeout(45000)])
          const {provider,model} = ctx.agentDefaultModel.currentSelection()
          // Use host defaults for output length; surface any truncated or incomplete turn as failure.
          const call = await ctx.llm.prepareCall({provider,model},signal)
          if (!active()) throw Error('inactive')
          const message = createUserMessage({content:[{type:'text',text:input}],source:{kind:'dsh-explore'}})
          let text = '', complete = false
          for await (const chunk of call.stream({...call.config,signal,system:memoryInstruction,messages:[message],
              sessionId:session.id,purpose:'explore-memory'})) {
            if (chunk.type==='text-delta') text += chunk.text
            if (chunk.type==='finish') complete = chunk.reason.kind==='stop'
          }
          if (!complete || signal.aborted) throw Error('incomplete')
          return text
        },active)
        if (active() && observedGeneration.get(p.id)===p.generation) { const previous = getMemoryStatus(p.id); setMemoryStatus(p.id,{state:'idle',generation:p.generation,waiting:waitingFor(p.id),message:previous?.lastFailure?.message,time:previous?.lastFailure?.time}) }
      }).catch(() => { if (!lifetime.signal.aborted) report(p.id,p.generation) }).finally(() => {
        inFlight.delete(key)
        if (queues.get(p.id)===work) { queues.delete(p.id); waitingByProfile.delete(p.id) }
      })
      queues.set(p.id,work)
      } catch { report(p.id,p.generation) }
    }
    const items = pending.get(session)?.filter(item=>activeFor(session,item)())
    if (!items?.length) return
    if (event.type==='tool/call') {
      const {name,callId,arguments:args}=event.data
      if (callId && ['reading_document','writing_editor'].includes(name)) { const item=items.at(-1)?.acceptTools ? items.at(-1) : null; if (item) item.calls.set(callId,{name,args}) }
    }
    if (event.type==='tool/result') {
      const message=event.data.message, id=message?.toolCallId
      const item=items.find(item=>item.calls.has(id) && item.acceptTools)
      if (item) {
        const fact=toolFact(item.calls.get(id),message,item.space)
        item.calls.delete(id)
        if (fact) item.facts.push({...fact,source:JSON.stringify([session.id,id,'tool'])})
      }
    }
    if (event.type !== 'turn/end') return
    pending.delete(session)
    if (event.data.reason.kind !== 'completed') return
    for (const item of items) {
      const active = activeFor(session,item)
      for (const fact of item.facts) {
        try { recordFact(db,{...item,...fact},active) } catch { report(item.profile,item.generation) }
      }
    }
  })
}
