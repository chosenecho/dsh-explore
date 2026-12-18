import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from './store.mjs'
import { createProfile, setEnabled, bindSession } from './profiles.mjs'
const hooks = registerHooks({resolve(name,ctx,next) {
  if (['@deepseek-ai/dsh-tools','@deepseek-ai/dsh-llm'].includes(name)) return {shortCircuit:true,url:'data:text/javascript,export const defineTool=x=>x,createUserMessage=x=>x'}
  return next(name,ctx)
}})
const {apply,getMemoryStatus} = await import('./agent.mjs')
const {recordFact} = await import('./evidence.mjs')
const awaitStatus = await import('./memory-status.mjs')
const tick = () => new Promise(resolve=>setTimeout(resolve,10))
async function until(fn) { for(let i=0;i<100;i++) { if(fn()) return; await tick() } assert.fail('background queue did not settle') }
const empty = {records:[],judgments:[],merges:[],corrections:[]}
function host(t,answer=()=>empty) {
  const home=mkdtempSync(join(tmpdir(),'explore-agent-')), old=process.env.DSH_HOME
  process.env.DSH_HOME=home
  const handlers=new Map(),tools=[],prompts=[],calls=[],logs=[]
  const ctx={on(name,fn) { handlers.set(name,[...(handlers.get(name)??[]),fn]) },
    logger:{warn(x){logs.push(x)}},tools:{register(x){tools.push(x)}},
    systemPrompt:{variable(){},context(x){prompts.push(x)}},agentDefaultModel:{currentSelection(){return {provider:'mock',model:'mock'}}},
    llm:{async prepareCall(config,signal) { return {config,async *stream(input) {
      calls.push(input)
      const value=await answer(JSON.parse(input.messages[0].content[0].text),calls.length,signal)
      if(signal.aborted) throw Error('aborted')
      yield {type:'text-delta',text:typeof value==='string'?value:JSON.stringify(value)}
      yield {type:'finish',reason:{kind:'stop'}}
    }} }} }
  const db=connect(ctx),p=createProfile(db,'test')
  const {clearMemoryStatus}=awaitStatus
  clearMemoryStatus(p.id)
  apply(ctx)
  const session=id=>({id,header:{cwd:home}}),s=session('s1')
  const emit=(type,data,owner=s)=>{for(const fn of handlers.get('session/event')??[]) fn(owner,{type,data,time:Date.now()+20})}
  const user=(id,text,owner=s)=>emit('user/message',{id,source:{kind:'user'},content:[{type:'text',text}]},owner)
  let disposed=false
  const dispose=()=>{if(!disposed){disposed=true;for(const fn of (handlers.get('dispose')??[]).toReversed()) fn()}}
  t.after(()=>{dispose();if(old===undefined)delete process.env.DSH_HOME;else process.env.DSH_HOME=old;rmSync(home,{recursive:true,force:true})})
  return {db,p,s,session,emit,user,calls,logs,tools,prompts,dispose}
}
test('live consecutive user messages organize immediately once and keep each session boundary',async t=>{
  let release
  const gate=new Promise(r=>release=r),inputs=[]
  const h=host(t,async (input,n)=>{inputs.push(input);if(n===1)await gate;return empty})
  h.user('a','我小时候学过钢琴');h.user('b','家里还有电子琴');h.user('b','家里还有电子琴')
  const other=h.session('s2');h.user('c','周末想试试木工',other)
  await until(()=>h.calls.length===1)
  assert.equal(h.calls[0].purpose,'explore-memory');release()
  await until(()=>h.calls.length===3 && getMemoryStatus(h.p.id)?.state==='idle')
  h.user('b','家里还有电子琴');await tick();assert.equal(h.calls.length,3)
  assert.match(JSON.stringify(inputs[1]),/小时候学过钢琴/)
  assert.doesNotMatch(JSON.stringify(inputs[2]),/小时候学过钢琴|家里还有电子琴/)
})
test('failed message is visible without leaking text and next message continues without retry',async t=>{
  const h=host(t,(_,n)=>{if(n===1)throw Error('正文隐私');return empty})
  h.user('a','这是正文隐私')
  await until(()=>getMemoryStatus(h.p.id)?.state==='failed')
  assert.match(h.prompts[0].text({session:h.s}),/本次个人记忆整理失败/)
  assert.doesNotMatch(h.logs.join(''),/正文隐私/)
  h.user('b','我喜欢电影');await until(()=>h.calls.length===2 && getMemoryStatus(h.p.id)?.state==='idle')
  assert.ok(getMemoryStatus(h.p.id).lastFailure)
  h.user('a','这是正文隐私');await tick();assert.equal(h.calls.length,2)
})
for(const action of ['close','delete','dispose']) test(action+' prevents in-flight result from writing back',async t=>{
  let release;const gate=new Promise(r=>release=r)
  const h=host(t,async()=>{await gate;return empty})
  h.user('a','我会弹琴');await until(()=>h.calls.length===1)
  if(action==='close')setEnabled(h.db,h.p.id,false)
  if(action==='delete')h.db.prepare('DELETE FROM notes WHERE profile=?').run(h.p.id)
  if(action==='dispose')h.dispose()
  release();await tick();await tick()
  if(action!=='dispose')assert.equal(h.db.prepare('SELECT count(*) n FROM memory_records').get().n,0)
})
test('completed tool receipts still store independent activity facts',async t=>{
  const h=host(t)
  h.user('a','帮我写文章')
  h.emit('tool/call',{name:'writing_editor',callId:'call1',arguments:{action:'create'}})
  h.emit('tool/result',{message:{toolCallId:'call1',content:[{type:'text',text:JSON.stringify({success:true,visible:true,saved:true,path:'draft.md'})}]}})
  h.emit('turn/end',{reason:{kind:'completed'}})
  assert.equal(h.db.prepare('SELECT count(*) n FROM activity_events').get().n,1)
  await until(()=>h.calls.length===1 && getMemoryStatus(h.p.id)?.state==='idle')
  assert.equal(h.calls.length,1)
})

test('ordinary user activity enters memory during the existing organizing request and resumes later',async t=>{
  const h=host(t,input=>{
    const source=input.sources[0]
    return {...empty,activity:{title:'木椅制作',progress:'完成第一版',question:'椅背角度待定',note:source.id,quote:'今天我完成了木椅第一版，椅背角度还没决定。'}}
  })
  h.user('activity','今天我完成了木椅第一版，椅背角度还没决定。')
  await until(()=>h.calls.length===1&&getMemoryStatus(h.p.id)?.state==='idle')
  const later=h.session('activity-followup')
  assert.match(h.prompts[0].text({session:later}),/木椅制作/)
  const search=h.tools.find(x=>x.name==='activity_search')
  const items=JSON.parse(search.execute({query:'木椅'},{agent:{session:later}}))
  assert.equal(items[0].title,'木椅制作')
  assert.equal(items[0].progress,'完成第一版')
  const read=h.tools.find(x=>x.name==='activity_read')
  assert.match(read.execute({id:items[0].id},{agent:{session:later}}),/椅背角度还没决定/)
})

test('activity progress is available to a later session of the same profile',t=>{
  const h=host(t)
  writeFileSync(join(h.s.header.cwd,'draft.md'),'synthetic draft')
  assert.equal(recordFact(h.db,{profile:h.p.id,space:h.s.header.cwd,source:'saved-work',
    time:'2026-12-18T00:00:00.000Z',title:'街区旁白',progress:'完成初稿',file:'draft.md'},()=>true),true)
  const later=h.session('later')
  const context=h.prompts[0].text({session:later})
  assert.match(context,/街区旁白/)
  assert.match(context,/完成初稿/)
  const tool=(name,args)=>h.tools.find(x=>x.name===name).execute(args,{agent:{session:later}})
  const activities=JSON.parse(tool('activity_search',{query:'旁白'}))
  assert.equal(activities[0].title,'街区旁白')
  const detail=JSON.parse(tool('activity_read',{id:activities[0].id}))
  assert.equal(detail.events[0].progress,'完成初稿')
  assert.equal(detail.events[0].file,'draft.md')
})

test('activity progress does not cross profile boundaries on a shared workspace',t=>{
  const h=host(t)
  const other=createProfile(h.db,'other')
  bindSession(h.db,'other-session',other.id)
  assert.equal(recordFact(h.db,{profile:h.p.id,space:h.s.header.cwd,source:'private-work',
    time:'2026-12-18T00:00:00.000Z',title:'未公开的练习',progress:'完成第一步'},()=>true),true)
  const otherSession=h.session('other-session')
  assert.doesNotMatch(h.prompts[0].text({session:otherSession}),/未公开的练习|完成第一步/)
  const tool=h.tools.find(x=>x.name==='activity_search')
  assert.equal(JSON.parse(tool.execute({query:'练习'},{agent:{session:otherSession}})).length,0)
  const id=h.db.prepare('SELECT id FROM activities').get().id
  const read=h.tools.find(x=>x.name==='activity_read')
  assert.equal(JSON.parse(read.execute({id},{agent:{session:otherSession}})),'未找到该活动')
})

test('disabled and in-flight activity messages stay out of the timeline after re-enabling',async t=>{
  let release
  const gate=new Promise(resolve=>{release=resolve})
  const h=host(t,async input=>{
    await gate
    const [n]=input.sources
    return {...empty,activity:{title:'观鸟',progress:n.text,note:n.id,quote:n.text}}
  })
  h.user('before','拍到白鹭')
  await until(()=>h.calls.length===1)
  setEnabled(h.db,h.p.id,false)
  h.user('off','拍到夜鹭')
  setEnabled(h.db,h.p.id,true)
  release()
  h.user('after','拍到苍鹭')
  await until(()=>h.calls.length===2 && getMemoryStatus(h.p.id)?.state==='idle')
  assert.deepEqual(h.db.prepare('SELECT progress FROM activity_events').all().map(e=>e.progress),['拍到苍鹭'])
  assert.doesNotMatch(JSON.stringify(h.calls[1]),/夜鹭|白鹭/)
  assert.equal(h.db.prepare('SELECT count(*) n FROM notes WHERE quote LIKE ?').get('%夜鹭%').n,0)
})

test('a committed fact is available to context, topic and management tools',async t=>{
  const h=host(t,input=>({...empty,records:[{ref:'f',kind:'fact',claim:'小时候学过钢琴',topics:['经历'],evidence:[{note:input.sources[0].id,quote:'学过钢琴'}]}]}))
  h.user('music','我小时候学过钢琴')
  await until(()=>h.calls.length===1 && getMemoryStatus(h.p.id)?.state==='idle')
  const tool=(name,args)=>JSON.parse(h.tools.find(x=>x.name===name).execute(args,{agent:{session:h.s}}))
  assert.match(h.prompts[0].text({session:h.s}),/小时候学过钢琴/)
  const [record]=tool('explore_read',{topic:'经历'}).memory
  assert.equal(record.kind,'fact')
  const id=record.id
  assert.equal(tool('explore_memory',{action:'read',id}).claim,record.claim)
  tool('explore_memory',{action:'archive',id})
  assert.equal(tool('explore_memory',{action:'search',query:'钢琴'})[0].id,id)
  assert.equal(tool('explore_memory',{action:'delete',id}).originalQuotesRetained,true)
  assert.equal(h.db.prepare('SELECT count(*) n FROM notes').get().n,1)
})

test('refused and mixed private messages never collect tool receipts or leak into later context',async t=>{
  const inputs=[]
  const h=host(t,input=>{inputs.push(input);return empty})
  h.user('private','不要记住我喜欢木工')
  h.emit('tool/call',{name:'writing_editor',callId:'private',arguments:{action:'create'}})
  h.emit('tool/result',{message:{toolCallId:'private',content:[{type:'text',text:JSON.stringify({success:true,visible:true,saved:true,path:'secret.md'})}]}})
  h.emit('turn/end',{reason:{kind:'completed'}})
  assert.equal(h.db.prepare('SELECT count(*) n FROM activity_events').get().n,0)
  h.user('mixed','我喜欢音乐。不要记住我喜欢木工')
  await tick(); assert.equal(h.calls.length,0)
  h.emit('tool/call',{name:'writing_editor',callId:'mixed',arguments:{action:'create'}})
  h.emit('tool/result',{message:{toolCallId:'mixed',content:[{type:'text',text:JSON.stringify({success:true,visible:true,saved:true,path:'secret.md'})}]}})
  h.emit('turn/end',{reason:{kind:'completed'}})
  assert.equal(h.db.prepare('SELECT count(*) n FROM activity_events').get().n,0)
  h.user('next','我只有周末有空')
  await until(()=>h.calls.length===1 && getMemoryStatus(h.p.id)?.state==='idle')
  assert.doesNotMatch(JSON.stringify(inputs),/木工/)
})
test('generation invalidation clears historical context before another message',async t=>{
  const inputs=[]
  const h=host(t,input=>{inputs.push(input);return empty})
  h.user('first','删除前的个人信息')
  await until(()=>h.calls.length===1 && getMemoryStatus(h.p.id)?.state==='idle')
  h.db.prepare('DELETE FROM notes WHERE profile=?').run(h.p.id)
  h.user('next','这是新的表达')
  await until(()=>h.calls.length===2 && getMemoryStatus(h.p.id)?.state==='idle')
  assert.doesNotMatch(JSON.stringify(inputs[1]),/删除前的个人信息/)
})


test('positive structured hypotheses feed context and topic reads before display limits',async t=>{
  const h=host(t)
  const insert=h.db.prepare("INSERT INTO memory_records(profile,kind,claim,subject,score,last_support) VALUES(?,'hypothesis',?,'user',?,?)")
  const addTopic=h.db.prepare('INSERT INTO memory_topics(record,topic) VALUES(?,?)')
  for(let i=0;i<60;i++) {
    const id=insert.run(h.p.id,'标签'+i,i===0?5:1,new Date(Date.UTC(2026,0,1,0,i)).toISOString()).lastInsertRowid
    addTopic.run(id,'兴趣')
  }
  const archived=insert.run(h.p.id,'归档推测',5,new Date(Date.UTC(2026,0,2)).toISOString()).lastInsertRowid
  addTopic.run(archived,'兴趣')
  h.db.prepare('UPDATE memory_records SET archived=1 WHERE id=?').run(archived)
  const context=h.prompts[0].text({session:h.s})
  const row=JSON.parse(context.split('\n').find(line=>line.startsWith('推测(非事实)')).split('] ')[1])
  assert.equal(row.length,8)
  assert.equal(row[0][1],'标签0')
  assert.ok(!row.some(x=>x[1]==='归档推测'))
  const read=JSON.parse(h.tools.find(x=>x.name==='explore_read').execute({topic:'兴趣'},{agent:{session:h.s}}))
  assert.equal(read.hypotheses.length,12)
  assert.equal(read.hypotheses[0].claim,'标签0')
  assert.deepEqual(read.hypotheses[0].topics,['兴趣'])
  assert.ok(!read.hypotheses.some(x=>x.claim==='归档推测'))
})


const factAnswer = input => ({...empty,records:[{ref:'f',kind:'fact',claim:'用户会弹琴',topics:['能力'],evidence:[{note:input.sources[0].id,quote:input.sources[0].text}]}]})
test('privacy boundary preserves older bound receipts and rejects newer tool calls',async t=>{
  const h=host(t)
  h.user('old','帮我写文章')
  h.emit('tool/call',{name:'writing_editor',callId:'old-call',arguments:{action:'create'}})
  h.user('private','不要记住我的私人内容')
  h.emit('tool/call',{name:'writing_editor',callId:'private-call',arguments:{action:'create'}})
  for(const id of ['old-call','private-call','old-call']) h.emit('tool/result',{message:{toolCallId:id,content:[{type:'text',text:JSON.stringify({success:true,visible:true,saved:true,path:id+'.md'})}]}})
  h.emit('turn/end',{reason:{kind:'completed'}})
  assert.equal(h.db.prepare('SELECT count(*) n FROM activity_events').get().n,1)
  assert.match(h.db.prepare("SELECT quote FROM notes WHERE topic='工具结果'").get().quote,/old-call/)
  await until(()=>getMemoryStatus(h.p.id)?.state==='idle')
})
test('assistant references are contextual only and privacy boundaries reject following assistant text',async t=>{
  const inputs=[],h=host(t,input=>{inputs.push(input);return empty})
  h.user('a','我正在考虑学琴')
  h.emit('assistant/message',{source:{kind:'model'},content:[{type:'reasoning',text:'隐藏内容'},{type:'text',text:'你是说周末学钢琴吗？'}]})
  h.user('b','是的')
  await until(()=>h.calls.length===2 && getMemoryStatus(h.p.id)?.state==='idle')
  assert.match(JSON.stringify(inputs[1].context),/周末学钢琴/)
  assert.doesNotMatch(JSON.stringify(inputs[1].sources),/周末学钢琴|隐藏内容/)
  h.user('private','不要记住我住在秘密地址')
  h.emit('assistant/message',{source:{kind:'model'},content:[{type:'text',text:'你的秘密地址知道了'}]})
  h.user('c','我只有周末有空')
  await until(()=>h.calls.length===3 && getMemoryStatus(h.p.id)?.state==='idle')
  assert.doesNotMatch(JSON.stringify(inputs[2]),/秘密地址/)
})
for(const action of ['close-reopen','delete']) test(action+' rejects nonempty stale output and serializes the new generation',async t=>{
  let release
  const gate=new Promise(r=>release=r)
  const h=host(t,async(input,n)=>{if(n===1)await gate;return factAnswer(input)})
  h.user('old','我会弹琴')
  await until(()=>h.calls.length===1)
  if(action==='close-reopen'){setEnabled(h.db,h.p.id,false);setEnabled(h.db,h.p.id,true)}
  else h.db.prepare('DELETE FROM notes WHERE profile=?').run(h.p.id)
  h.user('new','我会弹琴')
  await tick();assert.equal(h.calls.length,1)
  release()
  await until(()=>h.calls.length===2 && getMemoryStatus(h.p.id)?.state==='idle')
  assert.equal(h.db.prepare('SELECT count(*) n FROM memory_records').get().n,1)
  assert.equal(h.db.prepare('SELECT count(*) n FROM memory_sources WHERE processed=1').get().n,1)
})
test('dispose clears status and blocks a nonempty result',async t=>{
  let release
  const gate=new Promise(r=>release=r),h=host(t,async input=>{await gate;return factAnswer(input)})
  h.user('a','我会弹琴');await until(()=>h.calls.length===1)
  h.dispose();assert.equal(getMemoryStatus(h.p.id),null)
  release();await tick();await tick()
  assert.equal(getMemoryStatus(h.p.id),null)
})
test('status drops obsolete transient fields and isolates failure by generation',()=>{
  const {setMemoryStatus,clearMemoryStatus}=awaitStatus,profile=999991
  setMemoryStatus(profile,{generation:1,state:'failed',message:'failed',time:'then',waiting:4,waitMs:8})
  const next=setMemoryStatus(profile,{generation:1,state:'idle',waiting:0})
  assert.equal(next.waitMs,undefined);assert.equal(next.message,undefined);assert.ok(next.lastFailure)
  assert.equal(setMemoryStatus(profile,{generation:2,state:'processing'}).lastFailure,undefined)
  clearMemoryStatus(profile)
})

test('explicit management remains available while disabled without automatic context',async t=>{
  const h=host(t,factAnswer)
  const manage=args=>JSON.parse(h.tools.find(x=>x.name==='explore_memory').execute(args,{agent:{session:h.s}}))
  h.user('a','我会弹琴');await until(()=>getMemoryStatus(h.p.id)?.state==='idle')
  const id=manage({action:'search',query:'弹琴'})[0].id
  assert.equal(manage({action:'disable'}).enabled,false)
  assert.match(h.prompts[0].text({session:h.s}),/个人记忆已关闭/)
  assert.doesNotMatch(h.prompts[0].text({session:h.s}),/用户会弹琴/)
  assert.equal(manage({action:'read',id}).id,id)
  const note=h.db.prepare('SELECT id FROM notes').get().id
  assert.equal(manage({action:'delete_note',id:note}).deleted,true)
  assert.equal(manage({action:'search',query:'弹琴'}).length,0)
  h.user('off','我会画画');await tick();assert.equal(h.calls.length,1)
  assert.equal(manage({action:'enable'}).enabled,true)
  h.user('on','我会弹琴');await until(()=>h.calls.length===2 && getMemoryStatus(h.p.id)?.state==='idle')
})
test('explicit memory number includes mandatory evidence despite unrelated wording',async t=>{
  const inputs=[],h=host(t,(input,n)=>{inputs.push(input);return n===1?factAnswer(input):empty})
  h.user('a','我会弹琴');await until(()=>getMemoryStatus(h.p.id)?.state==='idle')
  const id=h.db.prepare('SELECT id FROM memory_records').get().id
  h.user('b','请核对记忆 #'+id+'，这是明确指定的对象')
  await until(()=>h.calls.length===2 && getMemoryStatus(h.p.id)?.state==='idle')
  assert.ok(inputs[1].prior.some(record=>record.id===id && record.evidence.length))
})
test('different profiles keep independent waiting counts',async t=>{
  let release
  const gate=new Promise(r=>release=r),h=host(t,async(_,n)=>{if(n===1)await gate;return empty})
  h.user('a','我的第一条');h.user('b','我的第二条')
  const other=createProfile(h.db,'other'),s=h.session('other-session')
  h.user('c','其他档案的消息',s)
  await until(()=>h.calls.length===2 && getMemoryStatus(other.id)?.state==='idle')
  assert.equal(getMemoryStatus(other.id).waiting,0)
  release();await until(()=>h.calls.length===3 && getMemoryStatus(h.p.id)?.state==='idle')
  assert.equal(getMemoryStatus(h.p.id).waiting,0)
})

test('assistant credentials spanning text blocks never enter later context',async t=>{
  const inputs=[],h=host(t,input=>{inputs.push(input);return empty})
  h.user('a','我想学音乐')
  h.emit('assistant/message',{source:{kind:'model'},content:[{type:'text',text:'密码是'},{type:'text',text:'credential-value-123'}]})
  h.user('b','我想继续')
  await until(()=>h.calls.length===2 && getMemoryStatus(h.p.id)?.state==='idle')
  assert.doesNotMatch(JSON.stringify(inputs[1]),/credential-value-123|密码是/)
})

test('uncertain authorization is organized once with temporary source and excluded from subsequent context',async t=>{
  const inputs=[]
  const h=host(t,input=>{
    inputs.push(input)
    const n=input.sources[0]
    if(n.id>=0) return empty
    const quote='我想学钢琴。'
    return {...empty,records:[{ref:'wish',kind:'state',claim:'想学钢琴',topics:['可能性'],evidence:[{note:n.id,quote,start:0,end:quote.length}]}],saveScopes:[{note:n.id,start:0,end:quote.length}]}
  })
  const uncertain='我想学钢琴。后面这些情况是否应该保存，我还没想好。'
  h.user('uncertain',uncertain)
  await until(()=>h.calls.length===1 && getMemoryStatus(h.p.id)?.state==='idle')
  assert.ok(inputs[0].sources[0].id<0)
  assert.equal(inputs[0].sources[0].text,uncertain)
  assert.equal(h.db.prepare('SELECT count(*) n FROM notes').get().n,1)
  h.emit('assistant/message',{source:{kind:'model'},content:[{type:'text',text:'你想学钢琴，对吗？'}]})
  h.user('next','只有周末有空')
  await until(()=>h.calls.length===2 && getMemoryStatus(h.p.id)?.state==='idle')
  assert.deepEqual(inputs[1].context,[])
  assert.doesNotMatch(JSON.stringify(inputs[1]),/还没想好|你想学钢琴/)
})
test('uncertain authorization without approved scopes is not persisted or retained as context',async t=>{
  const inputs=[],h=host(t,input=>{inputs.push(input);return {...empty,saveScopes:[]}})
  h.user('uncertain','我有慢性病，这些可以保存吗？')
  await until(()=>h.calls.length===1 && getMemoryStatus(h.p.id)?.state==='idle')
  assert.ok(inputs[0].sources[0].id<0)
  assert.equal(h.db.prepare('SELECT count(*) n FROM notes').get().n,0)
  h.emit('assistant/message',{source:{kind:'model'},content:[{type:'text',text:'我会先不保存'}]})
  h.user('next','我周末有空')
  await until(()=>h.calls.length===2 && getMemoryStatus(h.p.id)?.state==='idle')
  assert.deepEqual(inputs[1].context,[])
  assert.doesNotMatch(JSON.stringify(inputs[1]),/慢性病|保存吗|先不保存/)
})
