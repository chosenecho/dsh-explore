import test from 'node:test'
import assert from 'node:assert/strict'
import { personalText, activeChoice, toolFact, recordFact } from './evidence.mjs'
import { createProfile } from './profiles.mjs'
import { connect } from './store.mjs'
import { detail, search } from './activities.mjs'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

test('long tool paths survive search and resume without merging same-named files', t => {
  const home=realpathSync(mkdtempSync(join(tmpdir(),'explore-together-long-')))
  process.env.DSH_HOME=home
  const db=connect({on(_,close){t.after(()=>{close();rmSync(home,{recursive:true})})}})
  const opts={profile:createProfile(db,'long').id,space:home}
  const result=path=>({content:[{type:'text',text:JSON.stringify({path,page:2,success:true,visible:true,saved:true})}]})
  const read={name:'reading_document',args:{action:'open'}}
  for (const dir of ['A','B','C']) {
    const folder=dir+'资料'.repeat(42), name=dir==='C'?'draft.md':'book.pdf'
    mkdirSync(join(home,folder))
    const file=folder+'/'+name
    writeFileSync(join(home,file),'')
    const fact=dir==='C'?toolFact({name:'writing_editor',args:{action:'create'}},result(file),home):toolFact(read,result(join(home,file)),home)
    assert.equal(recordFact(db,{...opts,...fact,source:dir,time:new Date().toISOString()},()=>true),true)
    const [item]=search(db,opts,file)
    const [event]=detail(db,opts,item.id).events
    assert.equal(event.file,file)
    assert.equal(event.available,true)
    assert.equal(detail(db,{...opts,space:tmpdir(),global:true},item.id).events[0].available,false)
    assert.match(event.progress,dir==='C'?/已保存并展示/:/第 2 页/)
  }
  assert.equal(search(db,opts).length,3)
  for (const path of ['../bad.pdf',join(tmpdir(),'outside.pdf'),'secret/password.pdf']) assert.equal(toolFact(read,result(path),home),undefined)
})

test('only single-segment first-person choices qualify as weak evidence', () => {
  assert.equal(activeChoice('我选择练习写作'),true)
  assert.equal(activeChoice('我喜欢阅读'),false)
  assert.equal(personalText([{type:'text',text:'我开始读书'}]),'我开始读书')
  assert.equal(personalText([{type:'text',text:'引用：我选择读书'}]),null)
  assert.equal(personalText([{type:'text',text:'我选择读书\n> 别人说的话'}]),null)
  assert.equal(personalText([{type:'text',text:'我选择读书'},{type:'text',text:'其它'}]),null)
})

test('tool outcomes count only successful and visible results', () => {
  const call={name:'writing_editor',args:{action:'create'}}
  const result=value=>({isError:false,content:[{type:'text',text:JSON.stringify(value)}]})
  assert.deepEqual(toolFact(call,result({success:true,saved:true,visible:true,path:'draft.md'})),
    {title:'写作 · draft.md',progress:'写作工具已保存并展示 draft.md'})
  assert.equal(toolFact(call,result({success:true,saved:false,visible:true,path:'draft.md'})),undefined)
  assert.equal(toolFact(call,result({success:true,saved:true,visible:false,path:'draft.md'})),undefined)
  assert.equal(toolFact(call,{isError:true,content:[]}),undefined)
  assert.deepEqual(toolFact({name:'reading_document',args:{action:'open'}},result({success:true,visible:true,path:'book.pdf',page:4})),
    {title:'阅读 · book.pdf',progress:'阅读工具已展示 book.pdf 第 4 页'})
  assert.equal(toolFact({name:'reading_document',args:{action:'open'}},result({success:true,visible:false,path:'book.pdf',page:4})),undefined)
})

test('verified tool facts stay profile-scoped and are inspectable across workspaces', t => {
  const home=mkdtempSync(join(tmpdir(),'explore-together-evidence-'))
  process.env.DSH_HOME=home
  const db=connect({on(_,close){t.after(()=>{close();rmSync(home,{recursive:true})})}})
  const p=createProfile(db,'A'), other=createProfile(db,'B')
  const active=()=>true
  assert.equal(recordFact(db,{profile:p.id,space:'/one',source:'tool-1',time:new Date().toISOString(),title:'写作 · x.md',progress:'已保存并展示'},active),true)
  assert.equal(search(db,{profile:p.id,space:'/two',global:true},'').length,1)
  assert.equal(search(db,{profile:other.id,space:'/two',global:true},'').length,0)
  assert.equal(recordFact(db,{profile:p.id,space:'/one',source:'tool-1',time:new Date().toISOString(),title:'写作 · x.md',progress:'已保存并展示'},active),false)
  assert.equal(recordFact(db,{profile:p.id,space:'/one',source:'tool-2',time:new Date().toISOString(),title:'写作 · y.md',progress:'已保存并展示'},()=>false),false)
})
