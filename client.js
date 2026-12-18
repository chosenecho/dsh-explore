window.__ModuleLoader__.load({ id:'dsh-explore', factory(require) {
 const {createElement:h,useEffect,useState}=require('react')
 const muted={fontSize:13,color:'var(--dsw-alias-label-secondary)',lineHeight:1.6}
 const TOPICS=['物质条件','社会关系','身份','经历','能力','兴趣','观念','活动','可能性']
 const TOPIC_ICONS={'物质条件':'house','社会关系':'people','身份':'user','经历':'mountain','能力':'feather','兴趣':'heart','观念':'bulb','活动':'book','可能性':'compass'}
 const NAV=[['about','关于我','home'],['activities','我的活动','book'],['timeline','记忆历程','clock'],['manage','记忆管理','archive']]
 const PATHS={
  compass:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M16 8l-3 5-5 3 3-5z',
  home:'M3 20q0-7 9-7t9 7M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  book:'M12 6Q7 2 2 5v15q5-3 10 0 5-3 10 0V5q-5-3-10 1v14',
  clock:'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l4 2',
  archive:'M3 4h18v5H3zM5 9v11h14V9m-9 4h4',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  right:'M9 5l7 7-7 7',
  left:'M15 5l-7 7 7 7',
  star:'M10 3Q9 11 2 12q7 1 8 9 1-8 8-9-7-1-8-9ZM19 2v6m-3-3h6',
  heart:'M12 21 3 12C-2 4 8 0 12 7c4-7 14-3 9 5Z',
  feather:'M3 21 15 9M6 18V12L14 4a5 5 0 0 1 7 7l-7 7H6m5-4h7',
  bulb:'M9 21h6M9 17q0-2-2-4a7 7 0 1 1 10 0q-2 2-2 4z',
  mountain:'M2 20 10 5l8 15H2m12-8 3-5 6 13h-5',
  people:'M2 20q0-6 7-6t7 6M12 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0m4-3a3 3 0 0 1 0 6m1 4q5 0 5 6',
  user:'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21q0-7 8-7t8 7',
  house:'M3 10l9-8 9 8v11h-7v-7h-4v7H3Z'
 }
 function Icon({name,size=18}) {
  return h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':'true','focusable':'false'},h('path',{d:PATHS[name]||PATHS.compass}))
 }
 const css=`
 .ex-space{box-sizing:border-box;height:100%;min-height:0;display:flex;flex-direction:column;overflow:hidden;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:14px/1.65 'Segoe UI','Microsoft YaHei UI',sans-serif}
 .ex-space *{box-sizing:border-box}.ex-space h1,.ex-space h2,.ex-space h3,.ex-space p{margin:0}.ex-space h1{font-size:29px;line-height:1.35;letter-spacing:.4px;font-weight:600}.ex-space h2{font-size:19px;line-height:1.45;font-weight:600}.ex-space h3{font-size:15px;line-height:1.55;font-weight:600}.ex-space small{font-size:12px;color:var(--dsw-alias-label-secondary)}
 .ex-space button{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:36px;padding:7px 11px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}.ex-space button:hover:enabled{background:var(--dsw-alias-interactive-bg-hover)}.ex-space button:disabled{opacity:.5;cursor:default}.ex-space button:focus-visible,.ex-space input:focus-visible,.ex-space summary:focus-visible{outline:2px solid var(--dsw-alias-label-secondary);outline-offset:2px}
 .ex-space input{width:100%;min-height:40px;padding:8px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-base);color:inherit;font:inherit}.ex-space input::placeholder{color:var(--dsw-alias-label-secondary)}
 .ex-rail{display:grid;grid-template-columns:auto minmax(0,1fr);grid-template-areas:"brand identity" "nav nav";align-items:center;gap:12px 20px;min-width:0;padding:16px 24px 0;background:var(--dsw-alias-bg-layer-1);border-bottom:1px solid var(--dsw-alias-border-l1);overflow:visible}
 .ex-brand{grid-area:brand;display:flex;align-items:center;gap:9px;padding:0 5px;font-size:17px;font-weight:600}.ex-brand-mark{display:grid;place-items:center;color:var(--dsw-alias-button-primary-fill)}
 .ex-identity{grid-area:identity;display:flex;align-items:center;justify-self:end;gap:10px;margin:0}.ex-avatar{display:grid;place-items:center;flex:none;width:37px;height:37px;border-radius:50%;background:var(--dsw-alias-interactive-bg-hover);border:1px solid var(--dsw-alias-border-l1);font-size:16px;font-weight:600}.ex-id-copy{min-width:0}.ex-id-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}.ex-presence{display:flex;align-items:center;gap:5px;color:var(--dsw-alias-label-secondary);font-size:12px}.ex-presence::before{content:'';width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-button-primary-fill)}.ex-presence.is-off::before{background:var(--dsw-alias-label-secondary)}
 .ex-nav{grid-area:nav;display:flex;flex-direction:row;gap:4px;overflow-x:auto}.ex-nav-item{justify-content:center!important;width:auto;min-height:40px!important;padding:9px 14px!important;gap:10px!important;white-space:nowrap}.ex-nav-item.is-active{background:var(--dsw-alias-interactive-bg-hover);font-weight:600}.ex-rail-note{display:none}
 .ex-main{flex:1;min-height:0;min-width:0;overflow:auto}.ex-page{width:100%;max-width:1080px;margin:0 auto;padding:28px 28px 80px}.ex-head{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;margin-bottom:24px}.ex-head-copy{min-width:0}.ex-sub{margin-top:5px!important;color:var(--dsw-alias-label-secondary);font-size:13px}.ex-search-button{flex:none;min-height:38px!important;padding:8px 12px!important;border:1px solid var(--dsw-alias-border-l1)!important;color:var(--dsw-alias-label-secondary);font-size:13px}.ex-search-button:hover:enabled{color:var(--dsw-alias-label-primary)}
 .ex-hero{position:relative;isolation:isolate;display:flex;align-items:center;min-height:226px;overflow:hidden;padding:27px 31px;border:1px solid var(--dsw-alias-border-l1);border-radius:16px;background:var(--dsw-alias-bg-layer-1);background:linear-gradient(112deg,color-mix(in srgb,var(--dsw-alias-button-primary-fill) 9%,var(--dsw-alias-bg-layer-1)),var(--dsw-alias-bg-layer-1) 67%)}.ex-hero-copy{position:relative;z-index:1;width:72%;max-width:700px}.ex-eyebrow{display:flex;align-items:center;gap:7px;color:var(--dsw-alias-button-primary-fill);font-size:13px;font-weight:600}.ex-portrait{margin:12px 0 10px!important;font-size:15px;line-height:1.95;letter-spacing:.2px}.ex-hero-note{color:var(--dsw-alias-label-secondary);font-size:12px!important}.ex-link-button{padding:6px 0!important;min-height:32px!important;color:var(--dsw-alias-button-primary-fill);font-size:13px!important}.ex-link-button:hover:enabled{background:transparent!important;text-decoration:underline}.ex-land{position:absolute;right:0;bottom:0;z-index:-1;width:55%;height:100%;color:var(--dsw-alias-button-primary-fill);opacity:.9;pointer-events:none}
 .ex-section{margin-top:31px}.ex-section-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:12px}.ex-section-title{display:flex;align-items:center;gap:8px}.ex-section-note{color:var(--dsw-alias-label-secondary);font-size:12px}.ex-topic-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.ex-topic{display:flex!important;flex-direction:column;align-items:stretch!important;justify-content:flex-start!important;gap:10px!important;min-width:0;padding:16px!important;border:1px solid var(--dsw-alias-border-l1)!important;border-radius:13px!important;background:var(--dsw-alias-bg-layer-1)!important;text-align:left}.ex-topic:hover:enabled{border-color:var(--dsw-alias-label-secondary)!important}.ex-topic-top{display:flex;align-items:center;gap:9px;min-width:0}.ex-topic-icon{display:grid;place-items:center;flex:none;width:31px;height:31px;border-radius:9px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}.ex-topic-name{flex:1;min-width:0;font-weight:600}.ex-topic-preview{display:-webkit-box;overflow:hidden;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.75;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}.ex-topic-count{color:var(--dsw-alias-label-secondary);font-size:12px}
 .ex-record-list{display:flex;flex-direction:column;border-top:1px solid var(--dsw-alias-border-l1)}.ex-record-line{justify-content:flex-start!important;width:100%;gap:12px!important;padding:14px 6px!important;border-radius:0!important;border-bottom:1px solid var(--dsw-alias-border-l1)!important;align-items:flex-start!important}.ex-record-icon{display:grid;place-items:center;flex:none;width:31px;height:31px;margin-top:1px;border-radius:9px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}.ex-record-copy{display:flex;flex-direction:column;gap:4px;flex:1;min-width:0}.ex-record-title{font-size:14px;line-height:1.65;font-weight:500;overflow-wrap:anywhere}.ex-record-meta{display:flex;align-items:center;flex-wrap:wrap;gap:5px 9px;color:var(--dsw-alias-label-secondary);font-size:12px}.ex-chevron{flex:none;margin-top:6px;color:var(--dsw-alias-label-secondary)}
 .ex-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:210px;padding:26px 18px;text-align:center;border:1px dashed var(--dsw-alias-border-l2);border-radius:13px;background:var(--dsw-alias-bg-layer-1)}.ex-empty-icon{display:grid;place-items:center;width:43px;height:43px;margin-bottom:11px;border-radius:12px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}.ex-empty-title{font-weight:600}.ex-empty-copy{max-width:420px;margin-top:5px!important;color:var(--dsw-alias-label-secondary);font-size:13px}
 .ex-activity-list{display:flex;flex-direction:column;gap:12px}.ex-activity-card{padding:20px 22px;border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-layer-1)}.ex-activity-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}.ex-activity-title{overflow-wrap:anywhere}.ex-activity-date{flex:none;color:var(--dsw-alias-label-secondary);font-size:12px;padding-top:4px}.ex-activity-progress{margin-top:11px!important;font-size:15px;line-height:1.8;overflow-wrap:anywhere}.ex-activity-question{display:flex;flex-direction:column;gap:3px;margin-top:14px;padding:11px 13px;border-radius:9px;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1)}.ex-label{color:var(--dsw-alias-label-secondary);font-size:12px}.ex-question-text{font-size:14px;line-height:1.7;overflow-wrap:anywhere}.ex-activity-meta{display:flex;flex-wrap:wrap;gap:7px;margin-top:12px}.ex-tag{display:inline-flex;align-items:center;min-height:23px;padding:2px 8px;border-radius:6px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5}.ex-activity-actions{display:flex;justify-content:flex-end;margin-top:12px}
 .ex-timeline{position:relative;margin-left:4px;padding-left:27px;border-left:1px solid var(--dsw-alias-border-l1)}.ex-timeline-item{position:relative;display:flex;align-items:flex-start;gap:13px;margin-bottom:9px}.ex-timeline-item::before{content:'';position:absolute;left:-32px;top:18px;width:9px;height:9px;border-radius:50%;background:var(--dsw-alias-button-primary-fill);box-shadow:0 0 0 4px var(--dsw-alias-bg-base)}.ex-timeline-date{flex:none;width:78px;padding-top:12px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5}.ex-timeline-card{flex:1;min-width:0}.ex-timeline-card button{display:flex!important;flex-direction:column;align-items:flex-start!important;justify-content:flex-start!important;gap:4px!important;width:100%;padding:10px 12px!important;border:1px solid transparent!important;border-radius:10px!important}.ex-timeline-card button:hover:enabled{border-color:var(--dsw-alias-border-l1)!important;background:var(--dsw-alias-bg-layer-1)!important}.ex-timeline-title{font-size:14px;font-weight:500;line-height:1.75;overflow-wrap:anywhere}.ex-timeline-source{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.55}.ex-more-button{display:flex!important;margin:13px auto 0;border:1px solid var(--dsw-alias-border-l1)!important;color:var(--dsw-alias-label-secondary);font-size:13px!important}
 .ex-detail-page{width:100%;max-width:840px;margin:0 auto;padding:24px 28px 80px}.ex-detail-nav{display:flex;align-items:center;justify-content:space-between;margin-bottom:16px}.ex-back{min-height:34px!important;padding:6px 8px!important;margin-left:-8px;color:var(--dsw-alias-label-secondary);font-size:13px!important}.ex-detail-card{padding:0 1px}.ex-detail-meta{display:flex;align-items:center;flex-wrap:wrap;gap:7px;margin-bottom:9px}.ex-detail-title{font-size:25px!important;line-height:1.55!important;overflow-wrap:anywhere}.ex-lead{margin-top:12px!important;color:var(--dsw-alias-label-secondary);line-height:1.85;font-size:14px}.ex-detail-section{margin-top:29px}.ex-section-label{display:block;margin-bottom:10px;color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:600;letter-spacing:.4px}.ex-quote-list{display:flex;flex-direction:column;gap:10px}.ex-quote{padding:14px 16px;border-left:2px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);border-radius:0 9px 9px 0}.ex-quote p{font-size:14px;line-height:1.85;overflow-wrap:anywhere}.ex-quote-time{display:block;margin-top:6px;color:var(--dsw-alias-label-secondary);font-size:12px}.ex-change-list{display:flex;flex-direction:column;gap:8px}.ex-change{display:flex;flex-direction:column;gap:4px;padding:12px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px}.ex-change-label{color:var(--dsw-alias-label-secondary);font-size:12px}.ex-change .ex-link-button{padding:0!important;min-height:28px!important;justify-content:flex-start}
 .ex-source-details{margin-top:9px;color:var(--dsw-alias-label-secondary);font-size:12px}.ex-source-details summary{width:fit-content;cursor:pointer}.ex-source-details>span{display:block;margin-top:5px;overflow-wrap:anywhere}.ex-source-details .ex-quote-list{margin-top:8px}
 .ex-action-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:27px}.ex-primary-button{background:var(--dsw-alias-button-primary-fill)!important;color:var(--dsw-alias-label-primary-inverted)!important}.ex-primary-button:hover:enabled{background:var(--dsw-alias-button-primary-hover)!important}.ex-secondary-button{border:1px solid var(--dsw-alias-border-l2)!important}.ex-danger-button{color:var(--dsw-alias-state-error-primary)!important}.ex-confirm{display:flex;align-items:center;flex-wrap:wrap;gap:7px;padding:9px 11px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);font-size:13px}.ex-inline-note{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.7}
 .ex-control-card{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:19px 20px;border:1px solid var(--dsw-alias-border-l1);border-radius:13px;background:var(--dsw-alias-bg-layer-1)}.ex-control-copy{min-width:0}.ex-control-copy b{display:block;font-size:15px}.ex-control-copy p{margin-top:3px!important;color:var(--dsw-alias-label-secondary);font-size:13px}.ex-switch{display:inline-flex!important;align-items:center;flex:none;gap:8px!important;padding:5px 7px!important;font-size:11px!important;color:var(--dsw-alias-label-secondary)}.ex-switch-track{display:block;width:30px;height:18px;padding:2px;border-radius:20px;background:var(--dsw-alias-border-l2)}.ex-switch-track.is-on{background:var(--dsw-alias-button-primary-fill)}.ex-switch-dot{display:block;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-bg-base);transition:transform .16s ease}.ex-switch-track.is-on .ex-switch-dot{transform:translateX(12px)}
 .ex-profile-settings{margin-top:9px;border:1px solid var(--dsw-alias-border-l1);border-radius:11px;background:var(--dsw-alias-bg-base)}.ex-profile-settings summary{padding:11px 14px;color:var(--dsw-alias-label-secondary);font-size:13px;cursor:pointer}.ex-profile-body{padding:0 14px 14px;border-top:1px solid var(--dsw-alias-border-l1)}.ex-profile-form{display:flex;gap:8px;align-items:center;margin:13px 0}.ex-profile-form input{flex:1;min-width:0}.ex-profile-row{display:flex;align-items:center;gap:10px;min-height:42px;padding:7px 0;border-top:1px solid var(--dsw-alias-border-l1)}.ex-profile-info{flex:1;min-width:0;display:flex;align-items:center;flex-wrap:wrap;gap:6px}.ex-profile-name{font-size:13px;overflow-wrap:anywhere}.ex-badge{display:inline-flex;padding:1px 6px;border-radius:5px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:11px}.ex-profile-body>.ex-inline-note{margin-top:8px!important}
 .ex-tabs{display:flex;gap:4px;margin:25px 0 8px;border-bottom:1px solid var(--dsw-alias-border-l1)}.ex-tab{min-height:38px!important;padding:8px 12px!important;margin-bottom:-1px;border-radius:8px 8px 0 0!important;color:var(--dsw-alias-label-secondary);font-size:13px!important}.ex-tab.is-active{color:var(--dsw-alias-label-primary);box-shadow:inset 0 -2px 0 var(--dsw-alias-button-primary-fill)}.ex-manage-list{display:flex;flex-direction:column}.ex-manage-row{display:flex;align-items:flex-start;gap:14px;padding:15px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}.ex-manage-copy{flex:1;min-width:0}.ex-manage-title{font-size:14px;font-weight:500;line-height:1.75;overflow-wrap:anywhere}.ex-manage-meta{display:flex;align-items:center;flex-wrap:wrap;gap:5px 8px;margin-top:4px;color:var(--dsw-alias-label-secondary);font-size:12px}.ex-manage-actions{display:flex;align-items:center;flex-wrap:wrap;justify-content:flex-end;gap:3px;flex:none}.ex-manage-actions button{min-height:32px!important;padding:5px 8px!important;font-size:12px!important}.ex-notes-more{display:flex!important;margin:10px auto 0;color:var(--dsw-alias-label-secondary);font-size:13px!important}
 .ex-activity-event{padding:15px 0;border-top:1px solid var(--dsw-alias-border-l1)}.ex-event-head{display:flex;align-items:center;justify-content:space-between;gap:10px}.ex-event-progress{font-size:14px;line-height:1.8;overflow-wrap:anywhere}.ex-event-detail{margin-top:8px!important;padding:9px 11px;border-radius:8px;background:var(--dsw-alias-bg-layer-1);font-size:13px;line-height:1.75}.ex-event-quote{margin-top:9px!important;padding-left:11px;border-left:2px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.75;overflow-wrap:anywhere}.ex-file-row{display:flex;align-items:center;flex-wrap:wrap;gap:7px;margin-top:8px;color:var(--dsw-alias-label-secondary);font-size:12px}.ex-land path{vector-effect:non-scaling-stroke}
 .ex-space>.ex-loading{grid-column:1/-1}.ex-loading{display:flex;align-items:center;justify-content:center;gap:10px;height:100%;min-height:240px;color:var(--dsw-alias-label-secondary)}.ex-spinner{display:inline-block;width:17px;height:17px;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-label-secondary);border-radius:50%;animation:ex-spin .9s linear infinite}.ex-alert{display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:10px 12px;margin:0 0 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-state-error-primary);font-size:13px}.ex-onboarding{display:flex;align-items:center;justify-content:center;min-height:100%;padding:34px}.ex-onboarding-card{width:100%;max-width:430px;padding:28px;border:1px solid var(--dsw-alias-border-l1);border-radius:15px;background:var(--dsw-alias-bg-layer-1)}.ex-onboarding-card h2{margin-top:15px}.ex-onboarding-card p{margin:8px 0 18px!important;color:var(--dsw-alias-label-secondary)}.ex-onboarding-card form{display:flex;gap:8px}.ex-onboarding-card input{flex:1;min-width:0}.ex-inline-loading{display:flex;align-items:center;gap:9px;padding:40px 5px;color:var(--dsw-alias-label-secondary)}@keyframes ex-spin{to{transform:rotate(360deg)}}
 @media(max-width:1100px){.ex-topic-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.ex-hero-copy{width:69%}}
 @media(max-width:820px){.ex-space{height:auto;min-height:100%;overflow:visible}.ex-rail{padding:12px 12px 0;gap:10px 12px;border-bottom:1px solid var(--dsw-alias-border-l1);overflow:visible}.ex-brand{padding:0 5px}.ex-identity{display:none}.ex-nav{margin-top:0;gap:2px}.ex-nav-item{min-height:42px!important;padding:8px 10px!important;font-size:12px!important}.ex-main{overflow:visible}.ex-page{padding:20px 16px 64px}.ex-detail-page{padding:17px 16px 64px}.ex-topic-grid{gap:9px}.ex-hero{padding:21px 20px;min-height:230px;align-items:flex-start}.ex-hero-copy{width:100%}.ex-land{width:100%;height:145px;opacity:.55}.ex-portrait{font-size:14px}.ex-head{align-items:center}.ex-search-button span{display:none}.ex-search-button{padding:8px!important}.ex-control-card{padding:15px}.ex-manage-row{flex-wrap:wrap}.ex-manage-actions{flex:1 1 100%;justify-content:flex-start;padding-left:0}}
 @media(max-width:520px){.ex-space h1{font-size:25px}.ex-nav{gap:0;justify-content:space-between}.ex-nav-item{flex:1;min-width:0;padding:8px 5px!important;gap:5px!important;font-size:11px!important}.ex-topic-grid{grid-template-columns:1fr}.ex-activity-card{padding:16px}.ex-timeline-date{width:48px}.ex-timeline-item{gap:8px}.ex-profile-form{flex-wrap:wrap}.ex-profile-form input{flex-basis:100%}.ex-profile-form button{flex:1}.ex-control-card{align-items:flex-start;flex-direction:column;gap:11px}.ex-switch{padding-left:0!important}.ex-detail-title{font-size:22px!important}.ex-action-row{gap:5px}.ex-manage-actions button{padding:6px 7px!important}.ex-onboarding-card{padding:22px}.ex-onboarding-card form{flex-wrap:wrap}.ex-onboarding-card input{flex-basis:100%}.ex-onboarding-card button{width:100%}}
 @media(prefers-reduced-motion:reduce){.ex-spinner{animation-duration:1.8s}.ex-switch-dot{transition:none}}
 `
 async function api(action,extra={}) {
  const response=await fetch('/explore/settings',{method:'POST',headers:{'X-Explore-Settings':'1','Content-Type':'application/json'},body:JSON.stringify({action,...extra})})
  if(!response.ok) throw Error('请求失败')
  return response.json()
 }
 function fmtDate(value,style) {
  if(!value) return ''
  const date=new Date(value)
  if(Number.isNaN(date.getTime())) return ''
  if(style==='short') return (date.getMonth()+1)+' 月 '+date.getDate()+' 日'
  if(style==='month') return date.getFullYear()+'.'+String(date.getMonth()+1).padStart(2,'0')+'.'+String(date.getDate()).padStart(2,'0')
  return date.getFullYear()+' 年 '+(date.getMonth()+1)+' 月 '+date.getDate()+' 日'
 }
 function fmtDateTime(value) {
  if(!value) return ''
  const date=new Date(value)
  if(Number.isNaN(date.getTime())) return ''
  return fmtDate(value)+' '+String(date.getHours()).padStart(2,'0')+':'+String(date.getMinutes()).padStart(2,'0')
 }
 function recordTime(record) { return Date.parse(record.lastEvidence||record.last_support||record.firstEvidence||'')||0 }
 function sortRecent(records) { return [...records].sort((a,b)=>recordTime(b)-recordTime(a)||b.id-a.id) }
 function activeRecords(data) { return (data?.records||[]).filter(record=>!record.archived&&record.claim) }
 function recordsForTopic(data,topic) { return sortRecent(activeRecords(data).filter(record=>(record.topics||[]).includes(topic))) }
 function kindLabel(kind) { return {fact:'事实',state:'状态',hypothesis:'推测',activity:'活动'}[kind]||'记忆' }
 function judgmentLabel(judgment) { return {weak_support:'支持',strong_support:'较强支持',confirm:'确认',weak_counter:'反证',strong_counter:'较强反证',deny:'否定',related:'相关背景'}[judgment]||'相关背景' }
 function portraitRecords(records) {
  const candidates=records.filter(record=>!record.archived&&record.claim)
  const sorted=sortRecent(candidates)
  const topics=new Set(),selected=[]
  for(const record of sorted) {
   const related=(record.topics||[]).filter(topic=>TOPICS.includes(topic))
   if(selected.length&&related.length&&related.every(topic=>topics.has(topic))) continue
   related.forEach(topic=>topics.add(topic))
   selected.push(record)
   if(selected.length===3) break
  }
  return selected
 }
 function stripEnd(text) { return String(text||'').trim().replace(/[。；;.!！?？]+$/u,'') }
 function Empty({icon,title,copy}) {
  return h('div',{className:'ex-empty'},h('span',{className:'ex-empty-icon'},h(Icon,{name:icon||'book',size:22})),h('p',{className:'ex-empty-title'},title),h('p',{className:'ex-empty-copy'},copy))
 }
 function Loading({label}) {
  return h('div',{className:'ex-loading',role:'status'},h('span',{className:'ex-spinner','aria-hidden':'true'}),h('span',null,label||'正在读取…'))
 }
 function InlineLoading({label}) {
  return h('div',{className:'ex-inline-loading',role:'status'},h('span',{className:'ex-spinner','aria-hidden':'true'}),h('span',null,label||'正在读取…'))
 }
 function Land() {
  return h('svg',{className:'ex-land',viewBox:'0 0 520 250',preserveAspectRatio:'xMidYMax slice','aria-hidden':'true'},
   h('circle',{cx:373,cy:63,r:32,fill:'currentColor',opacity:.1}),
   h('path',{d:'M0 147Q87 88 161 126T308 112T457 85L520 73V188H0Z',fill:'currentColor',opacity:.08}),
   h('path',{d:'M0 140Q109 113 193 144T381 134L520 98V185H0Z',fill:'currentColor',opacity:.1}),
   h('path',{d:'M0 171Q155 160 259 177T520 140V250H0Z',fill:'currentColor',opacity:.08}),
   h('path',{d:'M271 183h82m-47 7h65m-109 8h78m-42 9h55m-75 15h31',fill:'none',stroke:'currentColor',strokeWidth:1.5,strokeLinecap:'round',opacity:.35}),
   h('path',{d:'M426 228q-5-55-16-74m15 75q-7-31-26-42m26 44q2-33 17-56m10 53q2-62 28-91m-19 87q-1-36-16-58m16 62q7-30 32-41',fill:'none',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round',opacity:.45}),
   h('path',{d:'M155 75q10-3 17 7 3-11 15-12m11-13q7 0 10 5 3-7 9-9',fill:'none',stroke:'currentColor',strokeWidth:1.5,strokeLinecap:'round',opacity:.4})
  )
 }
 function Header({title,subtitle,onSearch}) {
  return h('header',{className:'ex-head'},h('div',{className:'ex-head-copy'},h('h1',null,title),subtitle&&h('p',{className:'ex-sub'},subtitle)),onSearch&&h('button',{type:'button',className:'ex-search-button','aria-label':'搜索记忆',onClick:onSearch},h(Icon,{name:'search',size:16}),h('span',null,'搜索记忆')))
 }
 function RecordLine({record,onOpen}) {
  const topic=(record.topics||[]).find(value=>TOPICS.includes(value))
  return h('button',{type:'button',className:'ex-record-line',onClick:()=>onOpen(record.id)},
   h('span',{className:'ex-record-icon'},h(Icon,{name:TOPIC_ICONS[topic]||'book',size:17})),
   h('span',{className:'ex-record-copy'},h('span',{className:'ex-record-title'},record.claim),h('span',{className:'ex-record-meta'},h('span',null,kindLabel(record.kind)),record.archived&&h('span',null,'已归档'),topic&&h('span',null,topic),record.kind==='hypothesis'&&h('span',null,'证据分 '+(record.score??0)),fmtDate(record.lastEvidence||record.last_support,'short')&&h('span',null,fmtDate(record.lastEvidence||record.last_support,'short')))),
   h('span',{className:'ex-chevron'},h(Icon,{name:'right',size:15}))
  )
 }
 function AboutPage({data,openTopic,openRecord,openDetail,onTimeline}) {
  const records=activeRecords(data)
  const portrait=portraitRecords(data.records||[])
  const recent=sortRecent(records).slice(0,4)
  const overview=portrait.length?portrait.map(record=>stripEnd(record.claim)).join('。')+'。':''
  return h('div',{className:'ex-page'},h(Header,{title:'关于我',subtitle:'看看记忆里留下了哪些认识，以及它们从何而来。',onSearch:()=>openDetail({type:'search'})}),
   h('section',{className:'ex-hero'},h(Land),
    h('div',{className:'ex-hero-copy'},h('div',{className:'ex-eyebrow'},h(Icon,{name:'star',size:17}),'记忆中的概览'),
     portrait.length?h('p',{className:'ex-portrait'},overview):h('p',{className:'ex-portrait'},'还没有足够的记忆形成概览。'),
     portrait.length?h('p',{className:'ex-hero-note'},'这里把几条覆盖不同方面的整理结果放在一起，没有另外生成一段判断。'):h('p',{className:'ex-hero-note'},'在正常对话中积累的内容，会逐渐出现在这里。'),
     portrait.length&&h('button',{type:'button',className:'ex-link-button',onClick:()=>openDetail({type:'portrait'})},'查看概览引用的记忆',h(Icon,{name:'right',size:15}))
    )
   ),
   h('section',{className:'ex-section'},h('div',{className:'ex-section-head'},h('h2',{className:'ex-section-title'},'从不同角度了解你'),h('span',{className:'ex-section-note'},'9 个维度')),
    h('div',{className:'ex-topic-grid'},TOPICS.map(topic=>{const list=recordsForTopic(data,topic),latest=list[0];return h('button',{key:topic,type:'button',className:'ex-topic',onClick:()=>openTopic(topic)},h('span',{className:'ex-topic-top'},h('span',{className:'ex-topic-icon'},h(Icon,{name:TOPIC_ICONS[topic],size:17})),h('span',{className:'ex-topic-name'},topic),h('span',{className:'ex-chevron',style:{marginTop:0}},h(Icon,{name:'right',size:14}))),h('span',{className:'ex-topic-preview'},latest?latest.claim:'还没有相关记录'),h('span',{className:'ex-topic-count'},list.length?list.length+' 条记录':'等待记忆积累'))}))
   ),
   h('section',{className:'ex-section'},h('div',{className:'ex-section-head'},h('h2',{className:'ex-section-title'},'最近的变化'),h('button',{type:'button',className:'ex-link-button',onClick:onTimeline},'全部历程',h(Icon,{name:'right',size:14}))),
    recent.length?h('div',{className:'ex-record-list'},recent.map(record=>h(RecordLine,{key:record.id,record,onOpen:openRecord}))):h(Empty,{icon:'clock',title:'还没有整理后的记忆',copy:'经历和认识会在这里留下时间线。'})
   )
  )
 }
 function ActivitiesPage({data,openActivity,onSearch}) {
  return h('div',{className:'ex-page'},h(Header,{title:'我的活动',subtitle:'你做过的具体事情，以及它们留下的进展。',onSearch}),
   data.activities.length?h('div',{className:'ex-activity-list'},data.activities.map(activity=>h('article',{key:activity.id,className:'ex-activity-card'},
    h('div',{className:'ex-activity-head'},h('h2',{className:'ex-activity-title'},activity.title),h('span',{className:'ex-activity-date'},fmtDate(activity.time,'short'))),
    h('p',{className:'ex-activity-progress'},activity.progress),
    activity.question&&h('div',{className:'ex-activity-question'},h('span',{className:'ex-label'},'未解决的问题'),h('span',{className:'ex-question-text'},activity.question)),
    (activity.decision||activity.file||activity.relatedTitle)&&h('div',{className:'ex-activity-meta'},activity.decision&&h('span',{className:'ex-tag'},'决定 · '+activity.decision),activity.file&&h('span',{className:'ex-tag'},'文件 · '+activity.file),activity.relatedTitle&&h('span',{className:'ex-tag'},'相关 · '+activity.relatedTitle)),
    h('div',{className:'ex-activity-actions'},h('button',{type:'button',className:'ex-link-button',onClick:()=>openActivity(activity.id)},'查看活动历程',h(Icon,{name:'right',size:15})))
   ))):h(Empty,{icon:'book',title:'还没有活动记录',copy:'当你完成或推进一件具体的事情，进展和未解决的问题会出现在这里。'})
  )
 }
 function TimelinePage({data,openRecord,openActivity,limit,more,onSearch}) {
  const records=activeRecords(data).map(record=>({key:'r'+record.id,type:'record',time:record.lastEvidence||record.last_support||record.firstEvidence||'',record,title:record.claim,meta:kindLabel(record.kind)+((record.topics||[]).length?' · '+(record.topics||[])[0]:'')}))
  const events=data.events.map((event,index)=>({key:'e'+index,type:'event',time:event.time,event,title:event.progress,meta:'活动进展 · '+event.title}))
  const items=[...records,...events].sort((a,b)=>(Date.parse(b.time)||0)-(Date.parse(a.time)||0))
  return h('div',{className:'ex-page'},h(Header,{title:'记忆历程',subtitle:'按时间回看经历和认识的变化。',onSearch}),
   items.length?h('div',{className:'ex-timeline'},items.slice(0,limit).map(item=>h('div',{key:item.key,className:'ex-timeline-item'},h('time',{className:'ex-timeline-date'},fmtDate(item.time,'short')),h('div',{className:'ex-timeline-card'},h('button',{type:'button',onClick:()=>item.type==='record'?openRecord(item.record.id):openActivity(item.event.activityId)},h('span',{className:'ex-record-meta'},item.meta),h('span',{className:'ex-timeline-title'},item.title),h('span',{className:'ex-timeline-source'},item.type==='record'?'来自整理后的记忆':'来自「'+item.event.title+'」')))))):h(Empty,{icon:'clock',title:'还没有记忆历程',copy:'经历留下之后，可以在这里按时间回看。'}),
   items.length>limit&&h('button',{type:'button',className:'ex-more-button',onClick:more},'展开更早的记忆',h(Icon,{name:'right',size:14}))
  )
 }
 function ManagePage({data,status,busy,error,profileName,setProfileName,onCreate,onSelect,onToggle,onRecord,onArchive,onDeleteRecord,onDeleteNote,onMoreNotes,pending,setPending,manageTab,setManageTab}) {
  const records=data.records.filter(record=>!record.archived),archived=data.records.filter(record=>record.archived),notes=data.notes||[]
  const statusText=!data.enabled?'已关闭。对话中已有的内容不会撤回。':status?.state==='processing'?'正在整理最近的对话…':status?.state==='failed'?'最近一次整理未完成，后续消息仍可继续整理。':'记忆已开启，会在正常对话中逐渐积累。'
  const itemPending=key=>pending===key
  function confirmButtons(key,yes,label) { return h('span',{className:'ex-confirm',role:'group','aria-label':'删除确认'},h('span',null,label),h('button',{type:'button',disabled:busy,onClick:()=>setPending(null)},'取消'),h('button',{type:'button',className:'ex-danger-button',disabled:busy,onClick:yes},'确认删除')) }
  return h('div',{className:'ex-page'},h(Header,{title:'记忆管理',subtitle:'查看、归档或删除记忆。',onSearch:()=>{setManageTab('search')}}),
   h('div',{className:'ex-control-card'},h('div',{className:'ex-control-copy'},h('b',null,data.profile.name),h('p',{role:'status'},statusText)),
    h('button',{type:'button',className:'ex-switch',role:'switch','aria-checked':!!data.enabled,'aria-label':'个人记忆',disabled:busy,onClick:onToggle},h('span',{className:'ex-switch-track'+(data.enabled?' is-on':''),'aria-hidden':'true'},h('span',{className:'ex-switch-dot'})),h('span',null,data.enabled?'已开启':'已关闭'))
   ),
   h('details',{className:'ex-profile-settings'},h('summary',null,'档案设置 · '+data.profiles.length+' 个档案'),
    h('div',{className:'ex-profile-body'},h('form',{className:'ex-profile-form',onSubmit:event=>{event.preventDefault();onCreate()}},h('input',{value:profileName,onChange:event=>setProfileName(event.target.value),placeholder:'输入档案代号','aria-label':'档案代号',maxLength:64}),h('button',{type:'submit',className:'ex-secondary-button',disabled:busy||!profileName.trim()},'新建档案')),
     data.profiles.map(profile=>h('div',{key:profile.id,className:'ex-profile-row'},h('div',{className:'ex-profile-info'},h('span',{className:'ex-profile-name'},profile.name),profile.id===data.current?.id&&h('span',{className:'ex-badge'},'默认'),profile.id===data.bound?.id&&h('span',{className:'ex-badge'},'本会话')),profile.id!==data.current?.id&&h('button',{type:'button',className:'ex-secondary-button',disabled:busy,onClick:()=>onSelect(profile.id)},'设为默认'))),
     h('p',{className:'ex-inline-note'},'切换默认档案只影响新会话。当前会话仍使用已绑定的档案。')
    )
   ),
   h('div',{className:'ex-tabs',role:'tablist','aria-label':'记忆分类'},[['records','整理后的记忆'],['notes','原话'],['archived','已归档']].map(([id,label])=>h('button',{key:id,type:'button',role:'tab','aria-selected':manageTab===id,className:'ex-tab'+(manageTab===id?' is-active':''),onClick:()=>setManageTab(id)},label))),
   manageTab!=='notes'&&h('div',{role:'tabpanel',className:'ex-manage-list'},(manageTab==='archived'?archived:records).length?(manageTab==='archived'?archived:records).map(record=>h('article',{key:record.id,className:'ex-manage-row'},h('div',{className:'ex-manage-copy'},h('p',{className:'ex-manage-title'},record.claim),h('div',{className:'ex-manage-meta'},h('span',null,kindLabel(record.kind)),...(record.topics||[]).map(topic=>h('span',{key:topic},topic)),record.kind==='hypothesis'&&h('span',null,'证据分 '+(record.score??0)),h('span',null,fmtDate(record.lastEvidence||record.last_support,'short')))),h('div',{className:'ex-manage-actions'},h('button',{type:'button',className:'ex-link-button',onClick:()=>onRecord(record.id)},'查看依据'),h('button',{type:'button',disabled:busy,onClick:()=>onArchive(record,!record.archived)},record.archived?'取消归档':'归档'),itemPending('record-'+record.id)?confirmButtons('record-'+record.id,()=>onDeleteRecord(record.id),'原话会保留'):h('button',{type:'button',className:'ex-danger-button',disabled:busy,onClick:()=>setPending('record-'+record.id)},'删除')))):h(Empty,{icon:'archive',title:manageTab==='archived'?'没有归档的记忆':'还没有整理后的记忆',copy:manageTab==='archived'?'归档的记忆会保留在这里。':'当对话产生可以回看的认识，它们会出现在这里。'})),
   manageTab==='notes'&&h('div',{role:'tabpanel',className:'ex-manage-list'},notes.length?notes.map(note=>h('article',{key:note.id,className:'ex-manage-row'},h('div',{className:'ex-manage-copy'},h('p',{className:'ex-manage-title'},note.quote),h('div',{className:'ex-manage-meta'},h('span',null,fmtDateTime(note.time)),note.topic&&h('span',null,note.topic))),h('div',{className:'ex-manage-actions'},itemPending('note-'+note.id)?confirmButtons('note-'+note.id,()=>onDeleteNote(note.id),'删除后无法恢复'):h('button',{type:'button',className:'ex-danger-button',disabled:busy,onClick:()=>setPending('note-'+note.id)},'删除')))):h(Empty,{icon:'book',title:'还没有保存的原话',copy:'记忆会保留支持它的原始表达，方便回看。'}),data.more&&h('button',{type:'button',className:'ex-notes-more',disabled:busy,onClick:onMoreNotes},'查看更早的原话',h(Icon,{name:'right',size:14}))),
   data.profile&&((data.counts?.records||0)>(data.records?.length||0)||(data.counts?.notes||0)>notes.length)&&h('p',{className:'ex-inline-note',style:{marginTop:'15px'}},'这里展示最近载入的记忆；更早的内容仍保留在档案中。')
  )
 }
 function SearchPage({profileId,query,setQuery,openRecord,openActivity}) {
  const [result,setResult]=useState(null),[searching,setSearching]=useState(false),[searchError,setSearchError]=useState('')
  useEffect(()=>{
   let live=true;const q=query.trim()
   if(!q){setResult(null);setSearching(false);setSearchError('');return()=>{live=false}}
   setResult(null);setSearching(true);setSearchError('')
   const timer=setTimeout(()=>{api('space-search',{profileId,query:q}).then(next=>{if(live)setResult(next)}).catch(()=>{if(live)setSearchError('搜索没有完成，请稍后重试。')}).finally(()=>{if(live)setSearching(false)})},180)
   return()=>{live=false;clearTimeout(timer)}
  },[profileId,query])
  const q=query.trim(),records=result?.records||[],activities=result?.activities||[],notes=result?.notes||[]
  const empty=!!result&&!records.length&&!activities.length&&!notes.length
  const recordSection=records.length>0&&h('section',null,
   h('span',{className:'ex-section-label'},'记忆'),
   h('div',{className:'ex-record-list'},records.map(record=>h(RecordLine,{key:record.id,record,onOpen:openRecord})))
  )
  const activitySection=activities.length>0&&h('section',{className:'ex-detail-section'},
   h('span',{className:'ex-section-label'},'活动'),
   h('div',{className:'ex-activity-list'},activities.map(activity=>h('button',{key:activity.id,type:'button',className:'ex-secondary-button',style:{justifyContent:'space-between'},onClick:()=>openActivity(activity.id)},h('span',null,activity.title),h(Icon,{name:'right',size:15}))))
  )
  const noteSection=notes.length>0&&h('section',{className:'ex-detail-section'},
   h('span',{className:'ex-section-label'},'原话'),
   h('div',{className:'ex-quote-list'},notes.map(note=>h('div',{key:note.id,className:'ex-quote'},h('p',null,note.quote),h('time',{className:'ex-quote-time'},fmtDateTime(note.time)))))
  )
  const reachedLimit=result?.more&&(result.more.records||result.more.activities||result.more.notes)
  return h('div',{className:'ex-detail-page'},
   h('div',{className:'ex-detail-nav'},h('span',{className:'ex-section-label',style:{margin:0}},'搜索整个档案')),
   h('div',{className:'ex-head',style:{marginBottom:'18px'}},h('input',{type:'search',value:query,onChange:event=>setQuery(event.target.value),placeholder:'搜索记忆、活动或原话…','aria-label':'搜索记忆',maxLength:200,autoFocus:true})),
   !q&&h('p',{className:'ex-lead'},'输入关键词，会在当前档案的整理记忆、活动和原话中查找。'),
   q&&searching&&h(InlineLoading,{label:'正在搜索整个档案…'}),
   searchError&&h('div',{className:'ex-alert',role:'alert'},searchError),
   q&&result&&h('div',{className:'ex-detail-section',style:{marginTop:'6px'}},
    recordSection,activitySection,noteSection,
    empty&&h(Empty,{icon:'search',title:'没有找到相关记忆',copy:'换一个词试试，或输入更具体的内容。'}),
    reachedLimit&&h('p',{className:'ex-inline-note',style:{marginTop:'18px'}},'部分结果已达到显示上限；输入更具体的关键词可以缩小范围。')
   )
  )
 }
 function DetailNav({onBack,label}) { return h('div',{className:'ex-detail-nav'},h('button',{type:'button',className:'ex-back',onClick:onBack},h(Icon,{name:'left',size:16}),'返回'),h('span',{className:'ex-inline-note'},label||'一起试试 · Try Together')) }
 function RecordDetail({record,detailData,data,loading,error,onBack,onRetry,onOpenRecord,onArchive,onDelete,pending,setPending,busy}) {
  if(loading) return h('div',{className:'ex-detail-page'},h(DetailNav,{onBack}),h(InlineLoading,{label:'正在读取这条记忆…'}))
  if(error||!detailData) return h('div',{className:'ex-detail-page'},h(DetailNav,{onBack}),h('div',{className:'ex-alert',role:'alert'},error||'这条记忆暂时无法读取。',h('button',{type:'button',className:'ex-secondary-button',onClick:onRetry},'重试')))
  const item=detailData
  const related=(item.corrections||[]).map(correction=>{
   const otherId=correction.from_record===item.id?correction.to_record:correction.from_record
   const other=(data.records||[]).find(record=>record.id===otherId)
   const label=correction.relation==='correction'
    ?(correction.to_record===item.id?'由此前的理解修正而来':'后来被新的理解修正')
    :correction.relation==='ended'?'后来结束了':'后来重新开始'
   return {key:correction.id,label,otherId,other,evidence:correction.evidence||[]}
  })
  const explanation=item.kind==='hypothesis'?'这是一条尚待证实的理解。证据分 '+(item.score??0)+' 表示它目前获得的支持程度，并不是概率。':item.kind==='activity'?'这是在你推进某项活动时留下的理解。':'这是从你的表达中整理出的'+kindLabel(item.kind)+'。'
  const key='record-'+item.id
  const evidence=item.evidence?.length
   ?h('div',{className:'ex-quote-list'},item.evidence.map((proof,index)=>h('blockquote',{key:index,className:'ex-quote'},
    h('p',null,proof.quote),
    h('div',{className:'ex-quote-time'},h('span',null,judgmentLabel(proof.judgment)),' · ',h('time',null,fmtDateTime(proof.time))),
    (proof.session||proof.message)&&h('details',{className:'ex-source-details'},h('summary',null,'来源标识'),h('span',null,'会话 '+proof.session+' · 消息 '+proof.message))
   )))
   :h('p',{className:'ex-inline-note'},'当前没有可显示的原话依据。')
  const changes=related.map(change=>h('div',{key:change.key,className:'ex-change'},
   h('span',{className:'ex-change-label'},change.label),
   change.other
    ?h('button',{type:'button',className:'ex-link-button',onClick:()=>onOpenRecord(change.otherId)},change.other.claim,h(Icon,{name:'right',size:14}))
    :h('span',{className:'ex-inline-note'},'关联的记忆编号 #'+change.otherId),
   change.evidence.length>0&&h('details',{className:'ex-source-details'},
    h('summary',null,'查看这条变化的原话'),
    h('div',{className:'ex-quote-list'},change.evidence.map((proof,index)=>h('blockquote',{key:proof.note+'-'+proof.start+'-'+index,className:'ex-quote'},h('p',null,proof.quote),h('time',{className:'ex-quote-time'},fmtDateTime(proof.time)))))
   )
  ))
  const actions=h('div',{className:'ex-action-row'},
   h('button',{type:'button',className:'ex-secondary-button',disabled:busy,onClick:()=>onArchive(item,!item.archived)},item.archived?'取消归档':'归档'),
   pending===key
    ?h('span',{className:'ex-confirm'},h('span',null,'原话仍会保留'),h('button',{type:'button',onClick:()=>setPending(null)},'取消'),h('button',{type:'button',className:'ex-danger-button',disabled:busy,onClick:()=>onDelete(item.id)},'确认删除'))
    :h('button',{type:'button',className:'ex-danger-button',disabled:busy,onClick:()=>setPending(key)},'删除这条记忆')
  )
  return h('div',{className:'ex-detail-page'},
   h(DetailNav,{onBack}),
   h('article',{className:'ex-detail-card'},
    h('div',{className:'ex-detail-meta'},
     h('span',{className:'ex-tag'},kindLabel(item.kind)),
     ...(item.topics||[]).map(topic=>h('span',{key:topic,className:'ex-tag'},topic)),
     (item.valid_from||item.valid_to)&&h('span',{className:'ex-tag'},'时间 · '+(item.valid_from||'更早')+' 至 '+(item.valid_to||'现在')),
     h('span',{className:'ex-inline-note'},fmtDate(item.lastEvidence||item.last_support))
    ),
    h('h1',{className:'ex-detail-title'},item.claim||'这条记忆已失效'),
    h('p',{className:'ex-lead'},explanation),
    h('section',{className:'ex-detail-section'},h('span',{className:'ex-section-label'},'你的原话'),evidence),
    related.length>0&&h('section',{className:'ex-detail-section'},h('span',{className:'ex-section-label'},'认识的变化'),h('div',{className:'ex-change-list'},changes)),
    actions
   )
  )
 }
 function ActivityDetail({activity,loading,error,busy,onBack,onRetry,onOpenActivity,onMore}) {
  if(loading&&!activity) return h('div',{className:'ex-detail-page'},h(DetailNav,{onBack}),h(InlineLoading,{label:'正在读取活动历程…'}))
  if(error&&!activity) return h('div',{className:'ex-detail-page'},h(DetailNav,{onBack}),h('div',{className:'ex-alert',role:'alert'},error,h('button',{type:'button',className:'ex-secondary-button',onClick:onRetry},'重试')))
  if(!activity) return h('div',{className:'ex-detail-page'},h(DetailNav,{onBack}),h(Empty,{icon:'book',title:'没有找到这个活动',copy:'它可能不在当前档案中。'}))
  const events=activity.events||[],latest=events[0],related=new Map()
  for(const event of events) if(event.relatedTitle&&!related.has(event.related)) related.set(event.related,event)
  return h('div',{className:'ex-detail-page'},h(DetailNav,{onBack}),h('article',{className:'ex-detail-card'},
   h('div',{className:'ex-detail-meta'},h('span',{className:'ex-tag'},'活动'),latest&&h('span',{className:'ex-inline-note'},fmtDate(latest.time))),
   h('h1',{className:'ex-detail-title'},activity.title),
   latest&&h('p',{className:'ex-activity-progress',style:{marginTop:'16px'}},latest.progress),
   latest?.question&&h('div',{className:'ex-activity-question'},h('span',{className:'ex-label'},'未解决的问题'),h('span',{className:'ex-question-text'},latest.question)),
   related.size>0&&h('section',{className:'ex-detail-section'},h('span',{className:'ex-section-label'},'相关活动'),h('div',{className:'ex-change-list'},[...related.values()].map(event=>h('div',{key:event.related,className:'ex-change'},h('span',{className:'ex-change-label'},event.reason||'相关经历'),h('button',{type:'button',className:'ex-link-button',onClick:()=>onOpenActivity(event.related)},event.relatedTitle,h(Icon,{name:'right',size:14})))))),
   h('section',{className:'ex-detail-section'},h('span',{className:'ex-section-label'},'活动历程'),
    events.length?events.map((event,index)=>h('article',{key:event.note??index,className:'ex-activity-event'},h('div',{className:'ex-event-head'},h('h3',{className:'ex-event-progress'},event.progress),h('time',{className:'ex-inline-note'},fmtDate(event.time))),event.decision&&h('p',{className:'ex-event-detail'},'决定 · '+event.decision),event.question&&h('p',{className:'ex-event-detail'},'还在想 · '+event.question),event.quote&&h('p',{className:'ex-event-quote'},'“'+event.quote+'”'),event.file&&h('div',{className:'ex-file-row'},h('span',{className:'ex-tag'},'文件引用'),h('span',null,event.file),h('span',null,event.available?'当前可用':'需在来源工作区查看')))):h('p',{className:'ex-inline-note'},'这个活动还没有可显示的事件。'),
    activity.before!=null&&h('button',{type:'button',className:'ex-more-button',disabled:busy,onClick:onMore},'查看更早的记录',h(Icon,{name:'right',size:14}))
   )
  ))
 }
 function Page() {
  const [data,setData]=useState(null),[status,setStatus]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [nav,setNav]=useState('about'),[detailStack,setDetailStack]=useState([]),[detailData,setDetailData]=useState(null),[detailError,setDetailError]=useState(''),[detailBusy,setDetailBusy]=useState(false)
  const [manageTab,setManageTab]=useState('records'),[search,setSearch]=useState(''),[profileName,setProfileName]=useState(''),[pending,setPending]=useState(null),[timelineLimit,setTimelineLimit]=useState(100)
  const detail=detailStack.length?detailStack[detailStack.length-1]:null
  async function fetchState() {
   const snapshot=await api('space')
   let memoryStatus=null
   if(snapshot.profile) memoryStatus=(await api('memory-status',{profileId:snapshot.profile.id})).status??null
   return {snapshot,memoryStatus}
  }
  async function reload() { const result=await fetchState();setData(result.snapshot);setStatus(result.memoryStatus) }
  useEffect(()=>{let live=true;setBusy(true);fetchState().then(result=>{if(live){setData(result.snapshot);setStatus(result.memoryStatus)}}).catch(()=>{if(live)setError('无法加载个人空间。请稍后重试。')}).finally(()=>{if(live)setBusy(false)});return()=>{live=false}},[])
  useEffect(()=>{let live=true;setDetailData(null);setDetailError('');if(!detail||!data?.profile)return
   const profileId=data.profile.id
   if(detail.type==='record') api('memory-read',{profileId,id:detail.id}).then(result=>{if(live)setDetailData(result.memory)}).catch(()=>{if(live)setDetailError('无法读取这条记忆。')})
   if(detail.type==='activity') api('activity-read',{profileId,id:detail.id}).then(result=>{if(live)setDetailData(result.activity)}).catch(()=>{if(live)setDetailError('无法读取这个活动。')})
   return()=>{live=false}
  },[detail?.type,detail?.id,detail?.nonce,data?.profile?.id])
  async function mutate(action,extra={}) {
   if(busy)return false
   setBusy(true);setError('')
   try {
    await api(action,{profileId:data?.profile?.id,...extra});await reload();setPending(null);return true
   } catch {setError('操作没有完成，已有记忆保持不变。');return false} finally {setBusy(false)}
  }
  function go(section) {setNav(section);setDetailStack([]);setSearch('');setPending(null)}
  function open(detailValue) {setPending(null);setDetailStack(stack=>[...stack,detailValue])}
  function back() {setPending(null);setDetailStack(stack=>stack.slice(0,-1))}
  function openRecord(id) {open({type:'record',id})}
  function openActivity(id) {id&&open({type:'activity',id})}
  async function archive(record,archived) {const done=await mutate('memory-archive',{id:record.id,archived});if(done)setDetailStack([])}
  async function deleteRecord(id) {const done=await mutate('memory-delete',{id});if(done)setDetailStack([])}
  async function deleteNote(id) {await mutate('delete',{id})}
  async function createProfile() {const name=profileName.trim();if(!name)return;const done=await mutate('create',{name});if(done){setProfileName('');setNav('about');setDetailStack([])}}
  async function moreNotes() {
   const last=data.notes?.at(-1)?.id;if(!last)return
   setBusy(true);setError('')
   try {const page=await api('list',{profileId:data.profile.id,before:last});setData(current=>({...current,notes:[...current.notes,...page.notes],more:page.more}))} catch {setError('未能读取更早的原话。')} finally {setBusy(false)}
  }
  async function moreActivity() {
   if(!detailData||detailData.before==null)return
   setDetailBusy(true);setDetailError('')
   try {const result=await api('activity-read',{profileId:data.profile.id,id:detail.id,before:detailData.before});if(result.activity)setDetailData({...result.activity,events:[...detailData.events,...result.activity.events]})} catch {setDetailError('未能读取更早的活动记录。')} finally {setDetailBusy(false)}
  }
  function retryDetail() {setDetailStack(stack=>{if(!stack.length)return stack;const copy=[...stack];copy[copy.length-1]={...copy[copy.length-1],nonce:(copy[copy.length-1].nonce||0)+1};return copy})}
  if(!data) return h('section',{className:'ex-space','aria-label':'一起试试 · Try Together 个人空间'},h('style',null,css),error?h('div',{className:'ex-main'},h('div',{className:'ex-page'},h('div',{className:'ex-alert',role:'alert'},error,h('button',{type:'button',className:'ex-secondary-button',onClick:()=>{setError('');setBusy(true);reload().catch(()=>setError('无法加载个人空间。')).finally(()=>setBusy(false))}}, '重试')))):h(Loading,{label:'正在打开个人空间…'}))
  if(!data.profile) return h('section',{className:'ex-space','aria-label':'一起试试 · Try Together 个人空间','aria-busy':busy},h('style',null,css),
   h('aside',{className:'ex-rail'},h('div',{className:'ex-brand'},h('span',{className:'ex-brand-mark'},h(Icon,{name:'compass',size:25})),h('span',null,'一起试试 · Try Together'))),
   h('div',{className:'ex-main'},h('div',{className:'ex-onboarding'},h('div',{className:'ex-onboarding-card'},h('span',{className:'ex-empty-icon'},h(Icon,{name:'compass',size:22})),h('h2',null,'建立你的个人空间'),h('p',null,'给这个空间一个代号，开始记录关于你的经历、兴趣和活动。记忆会在正常对话中逐渐积累。'),h('form',{onSubmit:event=>{event.preventDefault();createProfile()}},h('input',{value:profileName,onChange:event=>setProfileName(event.target.value),placeholder:'输入档案代号','aria-label':'档案代号',maxLength:64}),h('button',{type:'submit',className:'ex-primary-button',disabled:busy||!profileName.trim()},'新建档案')),error&&h('p',{className:'ex-alert',role:'alert',style:{marginTop:'12px',marginBottom:0}},error))))
  )
  const rootPage={about:'about',activities:'activities',timeline:'timeline',manage:'manage'}[nav]
  let content
  if(detail) {
   if(detail.type==='record') content=h(RecordDetail,{record:detail,detailData:detailData?.id===detail.id?detailData:null,data,loading:!!data.profile&&detailData?.id!==detail.id&&!detailError,error:detailError,onBack:back,onRetry:retryDetail,onOpenRecord:openRecord,onArchive:archive,onDelete:deleteRecord,pending,setPending,busy})
   else if(detail.type==='activity') content=h(ActivityDetail,{activity:detailData?.id===detail.id?detailData:null,loading:!!data.profile&&detailData?.id!==detail.id&&!detailError,error:detailError,busy:detailBusy,onBack:back,onRetry:retryDetail,onOpenActivity:openActivity,onMore:moreActivity})
   else if(detail.type==='topic') {const topic=detail.topic,list=recordsForTopic(data,topic);content=h('div',{className:'ex-detail-page'},h(DetailNav,{onBack:back,label:topic}),h('h1',{className:'ex-detail-title'},topic),h('p',{className:'ex-lead'},list.length?'从已有记忆中看到的'+topic+'。点击任意一条，可以查看原话和判断依据。':'这个维度还没有可显示的记忆。'),list.length>0&&h('div',{className:'ex-record-list',style:{marginTop:'24px'}},list.map(record=>h(RecordLine,{key:record.id,record,onOpen:openRecord}))))}
   else if(detail.type==='portrait') {const list=portraitRecords(data.records||[]);content=h('div',{className:'ex-detail-page'},h(DetailNav,{onBack:back,label:'记忆中的概览'}),h('h1',{className:'ex-detail-title'},'概览引用了哪些记忆'),h('p',{className:'ex-lead'},'首页把下面这些覆盖不同方面的整理结果放在一起，没有另外生成一段判断。展开任意一条，可以回看原始表达和判断依据。'),h('div',{className:'ex-record-list',style:{marginTop:'24px'}},list.map(record=>h(RecordLine,{key:record.id,record,onOpen:openRecord}))))}
   else if(detail.type==='search') content=h(SearchPage,{profileId:data.profile.id,query:search,setQuery:setSearch,openRecord,openActivity})
  } else if(nav==='about') content=h(AboutPage,{data,openTopic:topic=>open({type:'topic',topic}),openRecord,openDetail:open,onTimeline:()=>go('timeline')})
  else if(nav==='activities') content=h(ActivitiesPage,{data,openActivity:openActivity,onSearch:()=>open({type:'search'})})
  else if(nav==='timeline') content=h(TimelinePage,{data,openRecord,openActivity,limit:timelineLimit,more:()=>setTimelineLimit(value=>value+100),onSearch:()=>open({type:'search'})})
  else content=h(ManagePage,{data,status,busy,error,profileName,setProfileName,onCreate:createProfile,onSelect:id=>mutate('select',{id}),onToggle:()=>mutate(data.enabled?'off':'on',{id:data.profile.id}),onRecord:openRecord,onArchive:archive,onDeleteRecord:deleteRecord,onDeleteNote:deleteNote,onMoreNotes:moreNotes,pending,setPending,manageTab,setManageTab:tab=>{if(tab==='search'){setManageTab('records');setDetailStack([{type:'search'}]);setSearch('')}else setManageTab(tab)}})
  return h('section',{className:'ex-space','aria-label':'一起试试 · Try Together 个人空间','aria-busy':busy},h('style',null,css),
   h('aside',{className:'ex-rail'},h('div',{className:'ex-brand'},h('span',{className:'ex-brand-mark'},h(Icon,{name:'compass',size:25})),h('span',null,'一起试试 · Try Together')),h('div',{className:'ex-identity'},h('span',{className:'ex-avatar'},(data.profile.name||'我').trim().slice(0,1)),h('div',{className:'ex-id-copy'},h('span',{className:'ex-id-name'},data.profile.name),h('span',{className:'ex-presence'+(data.enabled?'':' is-off')},data.enabled?'记忆已开启':'记忆已关闭'))),h('nav',{className:'ex-nav','aria-label':'个人空间导航'},NAV.map(([id,label,icon])=>h('button',{key:id,type:'button',className:'ex-nav-item'+(!detail&&nav===id?' is-active':''),'aria-current':!detail&&nav===id?'page':undefined,onClick:()=>go(id)},h(Icon,{name:icon,size:18}),h('span',null,label)))),h('p',{className:'ex-rail-note'},'这里只显示当前档案。切换档案请前往记忆管理。')),
   h('main',{className:'ex-main'},error&&h('div',{className:'ex-page',style:{paddingBottom:0}},h('div',{className:'ex-alert',role:'alert'},error,h('button',{type:'button',className:'ex-secondary-button',onClick:()=>setError('')},'知道了'))),content)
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
  ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'explore-memory',order:15,label:()=> '一起试试 · Try Together'},Page))}}
}})
