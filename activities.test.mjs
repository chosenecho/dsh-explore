import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, renameSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { listProfiles } from './profiles.mjs'
import { createProfile } from './profiles.mjs'
import { connect } from './store.mjs'
import { update } from './inference.mjs'
import { detail, search } from './activities.mjs'

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(),'explore-together-activities-'))
  process.env.DSH_HOME=dir
  const space=join(dir,'work')
  mkdirSync(space)
  const db=connect({on(_,close){t.after(()=>{close();rmSync(dir,{recursive:true})})}})
  createProfile(db,'fixture')
  let seq=0
  async function send(text,activity,opts={}) {
    const input={space,source:String(++seq),time:new Date(seq*1000).toISOString(),text,...opts.input}
    let calls=0
    await update(db,input,async raw=>{
      calls++
      opts.inspect?.(JSON.parse(raw))
      return JSON.stringify({topic:'活动',votes:[['兴趣','观察自然',1]],activity})
    },opts.active??(()=>true))
    return calls
  }
  return {db,space,send}
}

test('fresh database has no placeholder profile',t=>{const {db}=setup(t);assert.equal(listProfiles(db).length,1)})
test('one analysis, no file required, cross-session progress, source deletion', async t=>{
  const {db,space,send}=setup(t)
  await send('有空想观察鸟')
  assert.deepEqual(search(db,space),[])
  assert.equal(await send('我开始每天观察河边的鸟了',{title:'河边观察',progress:'开始观察'}),1)
  await send('拍到了两只水鸟',{id:1,progress:'两只水鸟',question:'品种未定',decision:'只用手机'})
  assert.equal(search(db,space,'品种')[0].title,'河边观察')
  assert.equal(detail(db,space,1).events[0].decision,'只用手机')
  assert.equal(detail(db,'other',1),undefined)
  await send('不同工作区',{id:1,progress:'不能关联'},{input:{space:'other'}})
  assert.equal(detail(db,space,1).events.length,2)
  db.exec('DELETE FROM notes WHERE id=3')
  assert.equal(search(db,space)[0].progress,'开始观察')
  db.exec('DELETE FROM notes')
  assert.deepEqual(search(db,space),[])
})

test('verified reference, missing file, no traversal or fabricated file; links expire with source', async t=>{
  const {db,space,send}=setup(t)
  writeFileSync(join(space,'a.md'),'example')
  writeFileSync(join(space,'..','outside.md'),'outside')
  await send('采访了家人',{title:'口述史',progress:'完成采访'})
  await send('旁白在 a.md',{title:'纪录片',progress:'写好旁白',related:1,reason:'采访',file:'a.md'})
  assert.equal(search(db,space,'a.md')[0].id,2)
  const event=()=>detail(db,space,2).events[0]
  assert.equal(event().available,true)
  assert.equal(event().relatedTitle,'口述史')
  db.exec('DELETE FROM notes WHERE id=1')
  assert.equal(event().related,null)
  assert.equal(event().reason,null)
  renameSync(join(space,'a.md'),join(space,'b.md'))
  assert.equal(event().available,false)
  for(const [text,file] of [['我写了旁白','b.md'],['文件 ../outside.md','../outside.md'],['文件 lost.md','lost.md']]){
    await send(text,{id:2,progress:'更新',file})
    assert.equal(event().file,null)
  }
  if(process.platform!=='win32'){
    symlinkSync(join(space,'..','outside.md'),join(space,'link.md'))
    await send('文件 link.md',{id:2,progress:'更新',file:'link.md'})
    assert.equal(event().file,null)
  }
})

test('limited recent index, older lookup, paged timeline, disabled and refused messages',async t=>{
  const {db,space,send}=setup(t)
  for(let i=1;i<=10;i++)await send('活动记录'+i,{title:'散步'+i,progress:'地点'+i})
  assert.equal(search(db,space,'',5).length,5)
  assert.equal(search(db,space,'散步1')[1].id,1)
  for(let i=1;i<=14;i++)await send('今天走了'+i,{id:1,progress:'新记录'+i},{input:{focus:1}})
  const page=detail(db,space,1)
  assert.equal(page.events.length,12)
  assert.equal(detail(db,space,1,page.before).events.length,3)
  assert.equal(await send('别记这件事',{title:'忽略',progress:'无'}),0)
  assert.equal(await send('关闭',{title:'忽略',progress:'无'},{active:()=>false}),0)
  assert.equal(await send('重放',{title:'忽略',progress:'无'},{input:{source:'1'}}),0)
  assert.deepEqual(search(db,space,'忽略'),[])
})
