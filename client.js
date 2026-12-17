window.__ModuleLoader__.load({ id:'dsh-explore', factory(require) {
 const {createElement:h,useEffect,useState}=require('react')
 const muted={fontSize:13,color:'var(--dsw-alias-label-secondary)',lineHeight:1.6}
 const css=`.ex-settings{box-sizing:border-box;padding:0 24px 24px 0;max-width:760;margin:auto;width:100%;height:100%;overflow:auto;color:var(--dsw-alias-label-primary);font-size:14px;line-height:1.5}.ex-settings *{box-sizing:border-box}.ex-settings h2{font-size:20px;font-weight:600;margin:0 0 8px}.ex-settings h3{font-size:14px;font-weight:500;margin:24px 0 10px}.ex-muted{color:var(--dsw-alias-label-secondary)}.ex-group{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;overflow:hidden}.ex-row{padding:16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}.ex-row+.ex-row{border-top:1px solid var(--dsw-alias-border-l1)}.ex-name{flex:1;min-width:120px;overflow-wrap:anywhere}.ex-settings p{overflow-wrap:anywhere}.ex-settings button{font:inherit;color:inherit;border:0;border-radius:9px;background:transparent;min-height:36px;padding:6px 14px;cursor:pointer}.ex-settings button:hover:enabled{background:var(--dsw-alias-interactive-bg-hover)}.ex-settings button:disabled{opacity:.5;cursor:default}.ex-settings .ex-primary{background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted)}.ex-settings .ex-primary:hover:enabled{background:var(--dsw-alias-button-primary-hover)}.ex-settings input{font:inherit;color:inherit;width:100%;height:40px;padding:8px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-base)}.ex-settings label{display:block;flex:1;min-width:140px}.ex-settings label input{margin-top:6px}.ex-settings :is(input,button):focus-visible{outline:2px solid var(--dsw-alias-label-secondary);outline-offset:2px}.ex-settings .ex-danger,.ex-settings [role=alert]{color:var(--dsw-alias-state-error-primary)}.ex-settings [role=switch]{display:flex;align-items:center;gap:8px}.ex-settings [role=switch]::before{content:'';width:28px;height:16px;border:1px solid var(--dsw-alias-border-l2);border-radius:20px;background:var(--dsw-alias-bg-base);box-shadow:inset 12px 0 var(--dsw-alias-label-secondary)}.ex-settings [role=switch][aria-checked=true]::before{box-shadow:inset -12px 0 var(--dsw-alias-button-primary-fill)}@media(max-width:600px){.ex-settings{padding-right:8px}.ex-row{padding:12px}}`
 function Page(){
  const [data,setData]=useState(null),[name,setName]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[pending,setPending]=useState(null),[retry,setRetry]=useState(null)
  async function load(action='list',extra={}){setBusy(true);setError('');try{const r=await fetch('/explore/settings',{method:'POST',headers:{'X-Explore-Settings':'1','Content-Type':'application/json'},body:JSON.stringify({action,...extra})});if(!r.ok)throw Error();const next=await r.json();setData(next);setRetry(null);if(action==='create')setName('');if(action==='delete')setPending(null);if(action!=='list')window.dispatchEvent(new Event('explore-profile-change'));return true}catch{setError(action==='list'?'暂时无法加载个人档案。':'未能保存更改，当前内容已保留。');setRetry({action,extra});return false}finally{setBusy(false)}}
  useEffect(()=>{load()},[])
  const button=(label,fn,props={})=>h('button',{type:'button',disabled:busy,onClick:fn,...props},label)
  return h('section',{className:'ex-settings','aria-label':'一起探索设置','aria-busy':busy},h('style',null,css),h('h2',null,'一起探索'),h('p',{className:'ex-muted'},'切换档案仅影响新会话。'),
   error&&h('div',{role:'alert'},error,button('重试',()=>load(retry.action,retry.extra))),!data&&busy&&h('p',{role:'status',className:'ex-muted'},'加载中…'),
   data&&h('div',null,h('h3',null,'个人档案'),h('div',{className:'ex-group'},h('form',{className:'ex-row',onSubmit:e=>{e.preventDefault();if(name.trim())load('create',{name:name.trim()})}},h('label',null,'档案代号',h('input',{value:name,onChange:e=>setName(e.target.value),placeholder:'输入代号',maxLength:64})),h('button',{type:'submit',className:'ex-primary',disabled:busy||!name.trim()},'新建档案')),
    data.profiles.map(p=>h('div',{key:p.id,className:'ex-row'},h('div',{className:'ex-name'},p.name,p.id===data.bound?.id&&h('div',{className:'ex-muted'},'本会话档案')),button(p.id===data.current?.id?'已设为默认':'设为默认',()=>load('select',{id:p.id}),{disabled:busy||p.id===data.current?.id}),p.id===data.profile?.id&&button(p.since?'记忆已开启':'记忆已关闭',()=>load(p.since?'off':'on',{id:p.id}),{role:'switch','aria-checked':!!p.since,'aria-label':'个人记忆'})))),
    data.profile&&h('p',{className:'ex-muted'},data.profile.since?'关闭后不再记录或调用记忆。':'已关闭。对话中已有的内容不会撤回。'),h('h3',null,'已保存的记忆'),h('div',{className:'ex-group'},!data.notes?.length&&h('p',{className:'ex-row ex-muted'},'暂无记忆'),data.notes?.map(n=>h('article',{key:n.id,className:'ex-row'},h('div',{className:'ex-name'},h('div',{className:'ex-muted'},[n.topic,n.space,new Date(n.time).toLocaleString()].filter(Boolean).join(' · ')),h('p',null,n.quote),pending===n.id?h('div',{role:'group','aria-label':'删除记忆确认'},h('p',null,'删除后无法恢复。'),button('取消',()=>{setPending(null);setError('');setRetry(null);requestAnimationFrame(()=>document.getElementById('ex-delete-'+n.id)?.focus())}),button('确认删除',()=>load('delete',{id:n.id,profileId:data.profile?.id}),{className:'ex-danger'})):button('删除',()=>setPending(n.id),{id:'ex-delete-'+n.id,className:'ex-danger'}))))))
  )
 }
 function Owner({sessionId,useSessionStatus}) {
  const running=useSessionStatus(status=>status.get(sessionId)?.running)
  const [owner,setOwner]=useState(null)
  useEffect(()=>{
   let seq=0
   async function refresh(){
    const n=++seq
    try {
     const r=await fetch('/explore/settings',{method:'POST',headers:{'X-Explore-Settings':'1','Content-Type':'application/json'},body:JSON.stringify({action:'owner',sessionId})})
     const {bound}=await r.json()
     if(n===seq)setOwner(bound)
    } catch { if(n===seq)setOwner(null) }
   }
   setOwner(null);refresh()
   window.addEventListener('explore-profile-change',refresh)
   return ()=>{seq++;window.removeEventListener('explore-profile-change',refresh)}
  },[sessionId,running])
  return owner?h('span',{style:{...muted,maxWidth:150,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'},title:'此会话固定使用 '+owner.name},owner.name,owner.since?'':' · 记忆已关'):null
 }
 return {inject:['slots'],apply(ctx){
  const slot='conversation.session.header.actions'
  ctx.effect(()=>ctx.slots.inject(slot,()=>ctx.slots.register({name:slot,id:'explore-owner'},Owner)))
  ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'explore-memory',order:15,label:()=> '一起探索'},Page))}}
}})
