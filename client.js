window.__ModuleLoader__.load({ id:'dsh-explore-together', factory(require) {
 const {createElement:h,useEffect,useState}=require('react')
 const TOPIC_ICONS={'物质生活条件':'house','社会关系':'people','身份与社会处境':'user','个人经历':'mountain','知识与能力':'feather','兴趣与欲望':'heart','价值与观念':'bulb','活动与作品':'book','尚未实现的可能性':'compass'}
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
  house:'M3 10l9-8 9 8v11h-7v-7h-4v7H3Z',
  file:'M6 2h8l4 4v16H6zM14 2v4h4M9 12h6M9 16h6',
  folder:'M3 6h6l2 2h10v11H3z',
  trash:'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  eye:'M2 12q10-13 20 0-10 13-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0'
 }
 function Icon({name,size=18}) {
  return h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':'true','focusable':'false'},h('path',{d:PATHS[name]||PATHS.compass}))
 }
 const css=`
 .ex-space{box-sizing:border-box;height:100%;min-height:0;display:flex;flex-direction:column;overflow:hidden;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:14px/1.65 'Segoe UI','Microsoft YaHei UI',sans-serif}
 .ex-space *{box-sizing:border-box}.ex-space h1,.ex-space h2,.ex-space h3,.ex-space p{margin:0}.ex-space h1{font-size:28px;line-height:1.35;letter-spacing:.3px;font-weight:600}.ex-space h2{font-size:18px;line-height:1.45;font-weight:600}.ex-space h3{font-size:15px;line-height:1.55;font-weight:600}.ex-space small{font-size:12px;color:var(--dsw-alias-label-secondary)}
 .ex-space button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:34px;padding:6px 10px;border:0;border-radius:8px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}.ex-space button:hover:enabled{background:var(--dsw-alias-interactive-bg-hover)}.ex-space button:disabled{opacity:.5;cursor:default}.ex-space button:focus-visible,.ex-space input:focus-visible,.ex-space summary:focus-visible{outline:2px solid var(--dsw-alias-label-secondary);outline-offset:2px}
 .ex-space input{width:100%;min-height:40px;padding:8px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:10px;background:var(--dsw-alias-bg-base);color:inherit;font:inherit}.ex-space input::placeholder{color:var(--dsw-alias-label-secondary)}
 .ex-rail{display:grid;grid-template-columns:auto minmax(0,1fr);grid-template-areas:"brand identity" "nav nav";align-items:center;gap:12px 20px;min-width:0;padding:16px 24px 0;background:var(--dsw-alias-bg-layer-1);border-bottom:1px solid var(--dsw-alias-border-l1);overflow:visible}
 .ex-brand{grid-area:brand;display:flex;align-items:center;gap:9px;padding:0 5px;font-size:17px;font-weight:600}.ex-brand-mark{display:grid;place-items:center;color:var(--dsw-alias-button-primary-fill)}
 .ex-identity{grid-area:identity;display:flex;align-items:center;justify-self:end;gap:10px;margin:0}.ex-avatar{display:grid;place-items:center;flex:none;width:37px;height:37px;border-radius:50%;background:var(--dsw-alias-interactive-bg-hover);border:1px solid var(--dsw-alias-border-l1);font-size:16px;font-weight:600}.ex-id-copy{min-width:0}.ex-id-name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}.ex-presence{display:flex;align-items:center;gap:5px;color:var(--dsw-alias-label-secondary);font-size:12px}.ex-presence::before{content:'';width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-button-primary-fill)}.ex-presence.is-off::before{background:var(--dsw-alias-label-secondary)}
 .ex-nav{grid-area:nav;display:flex;flex-direction:row;gap:4px;overflow-x:auto}.ex-nav-item{justify-content:center!important;width:auto;min-height:40px!important;padding:9px 14px!important;gap:9px!important;white-space:nowrap}.ex-nav-item.is-active{background:var(--dsw-alias-interactive-bg-hover);font-weight:600}
 .ex-main{flex:1;min-height:0;min-width:0;overflow:auto}.ex-page{width:100%;max-width:1080px;margin:0 auto;padding:28px 28px 80px}.ex-detail-page{width:100%;max-width:880px;margin:0 auto;padding:24px 28px 80px}
 .ex-head{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;margin-bottom:22px}.ex-head-copy{min-width:0}.ex-sub{margin-top:5px!important;color:var(--dsw-alias-label-secondary);font-size:13px}.ex-search-button{flex:none;min-height:38px!important;padding:8px 12px!important;border:1px solid var(--dsw-alias-border-l1)!important;color:var(--dsw-alias-label-secondary);font-size:13px}.ex-search-button:hover:enabled{color:var(--dsw-alias-label-primary)}
 .ex-card{padding:18px 20px;border:1px solid var(--dsw-alias-border-l1);border-radius:13px;background:var(--dsw-alias-bg-layer-1)}
 .ex-index-card{padding:20px 22px;border:1px solid var(--dsw-alias-border-l1);border-radius:15px;background:var(--dsw-alias-bg-layer-1);background:linear-gradient(112deg,color-mix(in srgb,var(--dsw-alias-button-primary-fill) 7%,var(--dsw-alias-bg-layer-1)),var(--dsw-alias-bg-layer-1) 62%)}
 .ex-index-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:11px}.ex-eyebrow{display:flex;align-items:center;gap:7px;color:var(--dsw-alias-button-primary-fill);font-size:13px;font-weight:600}.ex-index-note{color:var(--dsw-alias-label-secondary);font-size:12px}
 .ex-index-text,.ex-markdown{white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.9 'Segoe UI','Microsoft YaHei UI',sans-serif;color:var(--dsw-alias-label-primary)}
 .ex-index-text{padding:14px 16px;border-radius:10px;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l1);max-height:340px;overflow:auto}
 .ex-markdown{padding:16px 18px;border-radius:11px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1)}
 .ex-section{margin-top:29px}.ex-section-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:12px}.ex-section-title{display:flex;align-items:center;gap:8px}.ex-section-note{color:var(--dsw-alias-label-secondary);font-size:12px}
 .ex-topic-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
 .ex-topic{display:flex!important;flex-direction:column;align-items:stretch!important;justify-content:flex-start!important;gap:9px!important;min-width:0;padding:15px 16px!important;border:1px solid var(--dsw-alias-border-l1)!important;border-radius:13px!important;background:var(--dsw-alias-bg-layer-1)!important;text-align:left}.ex-topic:hover:enabled{border-color:var(--dsw-alias-label-secondary)!important}
 .ex-topic-top{display:flex;align-items:center;gap:9px;min-width:0}.ex-topic-icon{display:grid;place-items:center;flex:none;width:30px;height:30px;border-radius:9px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}.ex-topic-name{flex:1;min-width:0;font-weight:600;overflow-wrap:anywhere}.ex-topic-preview{color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.75;overflow-wrap:anywhere;display:-webkit-box;overflow:hidden;-webkit-line-clamp:3;-webkit-box-orient:vertical}.ex-topic-meta{display:flex;align-items:center;gap:8px;color:var(--dsw-alias-label-secondary);font-size:12px}
 .ex-chevron{flex:none;color:var(--dsw-alias-label-secondary)}
 .ex-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:190px;padding:26px 18px;text-align:center;border:1px dashed var(--dsw-alias-border-l2);border-radius:13px;background:var(--dsw-alias-bg-layer-1)}.ex-empty-icon{display:grid;place-items:center;width:43px;height:43px;margin-bottom:11px;border-radius:12px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}.ex-empty-title{font-weight:600}.ex-empty-copy{max-width:440px;margin-top:5px!important;color:var(--dsw-alias-label-secondary);font-size:13px}
 .ex-tag{display:inline-flex;align-items:center;gap:4px;min-height:23px;padding:2px 8px;border-radius:6px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5;white-space:nowrap}
 .ex-tag.is-warn{color:var(--dsw-alias-state-error-primary)}
 .ex-link-button{padding:5px 0!important;min-height:30px!important;color:var(--dsw-alias-button-primary-fill);font-size:13px!important}.ex-link-button:hover:enabled{background:transparent!important;text-decoration:underline}
 .ex-record-list{display:flex;flex-direction:column;border-top:1px solid var(--dsw-alias-border-l1)}.ex-record-line{justify-content:flex-start!important;width:100%;gap:12px!important;padding:13px 6px!important;border-radius:0!important;border-bottom:1px solid var(--dsw-alias-border-l1)!important;align-items:flex-start!important}.ex-record-icon{display:grid;place-items:center;flex:none;width:31px;height:31px;margin-top:1px;border-radius:9px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary)}.ex-record-copy{display:flex;flex-direction:column;gap:3px;flex:1;min-width:0}.ex-record-title{font-size:14px;line-height:1.65;font-weight:500;overflow-wrap:anywhere}.ex-record-meta{display:flex;align-items:center;flex-wrap:wrap;gap:5px 9px;color:var(--dsw-alias-label-secondary);font-size:12px}
 .ex-activity-list{display:flex;flex-direction:column;gap:12px}.ex-activity-card{padding:19px 21px;border:1px solid var(--dsw-alias-border-l1);border-radius:14px;background:var(--dsw-alias-bg-layer-1)}.ex-activity-head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px}.ex-activity-title{overflow-wrap:anywhere}.ex-activity-date{flex:none;color:var(--dsw-alias-label-secondary);font-size:12px;padding-top:4px}
 .ex-activity-event{padding:15px 0;border-top:1px solid var(--dsw-alias-border-l1)}.ex-activity-event:first-child{border-top:0;padding-top:4px}.ex-event-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;margin-bottom:9px}
 .ex-activity-fields{display:flex;flex-direction:column;gap:8px}.ex-field{display:grid;grid-template-columns:96px minmax(0,1fr);gap:10px;align-items:start}.ex-field-label{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.85;padding-top:1px}.ex-field-value{min-width:0;font-size:14px;line-height:1.8;overflow-wrap:anywhere}.ex-field-value .ex-quote-list{margin-top:2px}
 .ex-field-value.ex-progress{font-size:15px;font-weight:500}
 .ex-quote-list{display:flex;flex-direction:column;gap:8px}.ex-quote{padding:11px 14px;border-left:2px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);border-radius:0 9px 9px 0}.ex-quote.is-invalid{border-left-color:var(--dsw-alias-state-error-primary)}.ex-quote-head{display:flex;align-items:center;flex-wrap:wrap;gap:7px;margin-bottom:4px}.ex-quote p{font-size:14px;line-height:1.8;overflow-wrap:anywhere}.ex-quote-date{color:var(--dsw-alias-label-secondary);font-size:12px}.ex-invalid-tag{color:var(--dsw-alias-state-error-primary);font-size:12px;font-weight:600}.ex-activity-card .ex-quote{background:var(--dsw-alias-bg-base)}
 .ex-alert{display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:10px 12px;margin:0 0 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-state-error-primary);font-size:13px;line-height:1.7}
 .ex-notice{display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:10px 12px;margin:0 0 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.7;overflow-wrap:anywhere}
 .ex-warning{margin:0 0 14px;padding:10px 12px;border:1px solid var(--dsw-alias-state-error-primary);border-radius:9px;color:var(--dsw-alias-state-error-primary);font-size:13px;line-height:1.7;overflow-wrap:anywhere}
 .ex-action-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:24px}.ex-primary-button{background:var(--dsw-alias-button-primary-fill)!important;color:var(--dsw-alias-label-primary-inverted)!important}.ex-primary-button:hover:enabled{background:var(--dsw-alias-button-primary-hover)!important}.ex-secondary-button{border:1px solid var(--dsw-alias-border-l2)!important}.ex-danger-button{color:var(--dsw-alias-state-error-primary)!important}.ex-confirm{display:inline-flex;align-items:center;flex-wrap:wrap;gap:7px;padding:7px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);font-size:13px}.ex-inline-note{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.7;overflow-wrap:anywhere}
 .ex-detail-nav{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:16px}.ex-back{min-height:34px!important;padding:6px 8px!important;margin-left:-8px;color:var(--dsw-alias-label-secondary);font-size:13px!important}
 .ex-detail-meta{display:flex;align-items:center;flex-wrap:wrap;gap:7px;margin-bottom:9px}.ex-detail-title{font-size:24px!important;line-height:1.5!important;overflow-wrap:anywhere}.ex-lead{margin-top:11px!important;color:var(--dsw-alias-label-secondary);line-height:1.85;font-size:14px;overflow-wrap:anywhere}
 .ex-detail-section{margin-top:25px}.ex-section-label{display:block;margin-bottom:10px;color:var(--dsw-alias-label-secondary);font-size:12px;font-weight:600;letter-spacing:.4px}
 .ex-link-list{display:flex;flex-direction:column;gap:6px}.ex-link-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}.ex-link-row>span{overflow-wrap:anywhere}.ex-link-missing{color:var(--dsw-alias-label-secondary);font-size:13px}
 .ex-timeline{position:relative;margin-left:4px;padding-left:27px;border-left:1px solid var(--dsw-alias-border-l1)}.ex-timeline-item{position:relative;display:flex;align-items:flex-start;gap:13px;margin-bottom:9px}.ex-timeline-item::before{content:'';position:absolute;left:-32px;top:18px;width:9px;height:9px;border-radius:50%;background:var(--dsw-alias-button-primary-fill);box-shadow:0 0 0 4px var(--dsw-alias-bg-base)}.ex-timeline-date{flex:none;width:78px;padding-top:12px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5}.ex-timeline-card{flex:1;min-width:0}.ex-timeline-card button{display:flex!important;flex-direction:column;align-items:flex-start!important;justify-content:flex-start!important;gap:4px!important;width:100%;padding:10px 12px!important;border:1px solid transparent!important;border-radius:10px!important}.ex-timeline-card button:hover:enabled{border-color:var(--dsw-alias-border-l1)!important;background:var(--dsw-alias-bg-layer-1)!important}.ex-timeline-title{font-size:14px;font-weight:500;line-height:1.75;overflow-wrap:anywhere}.ex-timeline-source{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.55;overflow-wrap:anywhere}
 .ex-more-button{display:flex!important;margin:13px auto 0;border:1px solid var(--dsw-alias-border-l1)!important;color:var(--dsw-alias-label-secondary);font-size:13px!important}
 .ex-control-card{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:19px 20px;border:1px solid var(--dsw-alias-border-l1);border-radius:13px;background:var(--dsw-alias-bg-layer-1)}.ex-control-copy{min-width:0}.ex-control-copy b{display:block;font-size:15px}.ex-control-copy p{margin-top:3px!important;color:var(--dsw-alias-label-secondary);font-size:13px}.ex-switch{display:inline-flex!important;align-items:center;flex:none;gap:8px!important;padding:5px 7px!important;font-size:11px!important;color:var(--dsw-alias-label-secondary)}.ex-switch-track{display:block;width:30px;height:18px;padding:2px;border-radius:20px;background:var(--dsw-alias-border-l2)}.ex-switch-track.is-on{background:var(--dsw-alias-button-primary-fill)}.ex-switch-dot{display:block;width:14px;height:14px;border-radius:50%;background:var(--dsw-alias-bg-base);transition:transform .16s ease}.ex-switch-track.is-on .ex-switch-dot{transform:translateX(12px)}
 .ex-profile-settings{margin-top:10px;border:1px solid var(--dsw-alias-border-l1);border-radius:11px;background:var(--dsw-alias-bg-base)}.ex-profile-settings summary{padding:11px 14px;color:var(--dsw-alias-label-secondary);font-size:13px;cursor:pointer}.ex-profile-body{padding:0 14px 14px;border-top:1px solid var(--dsw-alias-border-l1)}.ex-profile-form{display:flex;gap:8px;align-items:center;margin:13px 0}.ex-profile-form input{flex:1;min-width:0}.ex-profile-row{display:flex;align-items:center;flex-wrap:wrap;gap:10px;min-height:42px;padding:7px 0;border-top:1px solid var(--dsw-alias-border-l1)}.ex-profile-rename{display:flex;align-items:center;gap:8px;flex:1 1 260px;min-width:0;margin:0}.ex-profile-rename input{flex:1;min-width:0;min-height:34px;padding:6px 10px}.ex-profile-rename button{flex:none;min-height:34px!important;padding:6px 10px!important;font-size:12px!important}.ex-profile-info{flex:0 1 auto;min-width:0;display:flex;align-items:center;flex-wrap:wrap;gap:6px}.ex-profile-name{font-size:13px;overflow-wrap:anywhere}.ex-badge{display:inline-flex;padding:1px 6px;border-radius:5px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);font-size:11px}.ex-profile-body>.ex-inline-note{margin-top:8px!important}
 .ex-tabs{display:flex;gap:4px;margin:24px 0 6px;border-bottom:1px solid var(--dsw-alias-border-l1);overflow-x:auto}.ex-tab{min-height:38px!important;padding:8px 12px!important;margin-bottom:-1px;border-radius:8px 8px 0 0!important;color:var(--dsw-alias-label-secondary);font-size:13px!important;white-space:nowrap}.ex-tab.is-active{color:var(--dsw-alias-label-primary);box-shadow:inset 0 -2px 0 var(--dsw-alias-button-primary-fill)}
 .ex-manage-list{display:flex;flex-direction:column}.ex-manage-row{display:flex;align-items:flex-start;gap:14px;padding:14px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}.ex-manage-copy{flex:1;min-width:0}.ex-manage-title{font-size:14px;font-weight:500;line-height:1.75;overflow-wrap:anywhere}.ex-manage-desc{margin-top:2px!important;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.7;overflow-wrap:anywhere}.ex-manage-meta{display:flex;align-items:center;flex-wrap:wrap;gap:5px 8px;margin-top:4px;color:var(--dsw-alias-label-secondary);font-size:12px;overflow-wrap:anywhere}.ex-manage-actions{display:flex;align-items:center;flex-wrap:wrap;justify-content:flex-end;gap:3px;flex:none;max-width:60%}.ex-manage-actions button{min-height:32px!important;padding:5px 8px!important;font-size:12px!important}.ex-manage-row.is-dir .ex-manage-title{color:var(--dsw-alias-label-secondary)}
 .ex-audit-row{display:flex;flex-direction:column;gap:3px;padding:11px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}.ex-audit-head{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:13px;font-weight:500}.ex-audit-body{color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.7;overflow-wrap:anywhere}
 .ex-search-input{margin-bottom:16px}.ex-result-title{font-size:14px;font-weight:600;overflow-wrap:anywhere}.ex-result-snippet{margin-top:3px!important;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.75;overflow-wrap:anywhere}
 .ex-space>.ex-loading{grid-column:1/-1}.ex-loading{display:flex;align-items:center;justify-content:center;gap:10px;height:100%;min-height:240px;color:var(--dsw-alias-label-secondary)}.ex-spinner{display:inline-block;width:17px;height:17px;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-label-secondary);border-radius:50%;animation:ex-spin .9s linear infinite}.ex-onboarding{display:flex;align-items:center;justify-content:center;min-height:100%;padding:34px}.ex-onboarding-card{width:100%;max-width:430px;padding:28px;border:1px solid var(--dsw-alias-border-l1);border-radius:15px;background:var(--dsw-alias-bg-layer-1)}.ex-onboarding-card h2{margin-top:15px}.ex-onboarding-card p{margin:8px 0 18px!important;color:var(--dsw-alias-label-secondary)}.ex-onboarding-card form{display:flex;gap:8px}.ex-onboarding-card input{flex:1;min-width:0}.ex-inline-loading{display:flex;align-items:center;gap:9px;padding:40px 5px;color:var(--dsw-alias-label-secondary)}@keyframes ex-spin{to{transform:rotate(360deg)}}
 @media(max-width:1100px){.ex-topic-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
 @media(max-width:820px){.ex-space{height:auto;min-height:100%;overflow:visible}.ex-rail{padding:12px 12px 0;gap:10px 12px;border-bottom:1px solid var(--dsw-alias-border-l1)}.ex-identity{display:none}.ex-nav{gap:2px}.ex-nav-item{min-height:42px!important;padding:8px 10px!important;font-size:12px!important}.ex-main{overflow:visible}.ex-page{padding:20px 16px 64px}.ex-detail-page{padding:17px 16px 64px}.ex-topic-grid{gap:9px}.ex-head{align-items:center}.ex-search-button span{display:none}.ex-search-button{padding:8px!important}.ex-control-card{padding:15px}.ex-manage-row{flex-wrap:wrap}.ex-manage-actions{flex:1 1 100%;justify-content:flex-start;max-width:100%}.ex-field{grid-template-columns:minmax(0,1fr);gap:1px}}
 @media(max-width:520px){.ex-space h1{font-size:24px}.ex-nav{gap:0;justify-content:space-between}.ex-nav-item{flex:1;min-width:0;padding:8px 5px!important;gap:5px!important;font-size:11px!important}.ex-topic-grid{grid-template-columns:1fr}.ex-activity-card{padding:15px}.ex-timeline-date{width:50px}.ex-timeline-item{gap:8px}.ex-profile-form{flex-wrap:wrap}.ex-profile-form input{flex-basis:100%}.ex-profile-form button{flex:1}.ex-profile-rename{flex-wrap:wrap}.ex-profile-rename input{flex-basis:100%}.ex-profile-rename button{flex:1}.ex-control-card{align-items:flex-start;flex-direction:column;gap:11px}.ex-switch{padding-left:0!important}.ex-detail-title{font-size:21px!important}.ex-action-row{gap:5px}.ex-onboarding-card{padding:22px}.ex-onboarding-card form{flex-wrap:wrap}.ex-onboarding-card input{flex-basis:100%}.ex-onboarding-card button{width:100%}.ex-index-card{padding:16px}.ex-index-text{padding:11px 12px}.ex-markdown{padding:12px 13px}}
 @media(prefers-reduced-motion:reduce){.ex-spinner{animation-duration:1.8s}.ex-switch-dot{transition:none}}
 `
 const ERROR_TEXT={invalid_request:'请求没有通过校验，请刷新后重试。',invalid_path:'这个路径无法读取。',not_found:'这个文件不存在，可能已被移动或删除。',stale:'文件刚刚发生了变化，请刷新后重试。',conflict:'文件与索引记录不一致，操作已停止。',forbidden:'这个操作不被允许。',evidence_not_found:'这条原话不存在，可能已被删除。',archive_failed:'归档没有完成，档案内容保持不变。',delete_failed:'删除没有完成，档案内容保持不变。',internal:'操作没有完成，请稍后重试。'}
 function errorMessage(error) {
  const code=error&&error.code
  return (code&&ERROR_TEXT[code])||'操作没有完成，请稍后重试。'
 }
 async function api(action,extra={}) {
  const response=await fetch('/explore-together/settings',{method:'POST',headers:{'X-Explore-Together-Settings':'1','Content-Type':'application/json'},body:JSON.stringify({action,...extra})})
  let payload=null
  try { payload=await response.json() } catch {}
  if(!response.ok) { const error=Error((payload&&payload.error)||'request_failed'); error.code=payload&&payload.error; throw error }
  return payload||{}
 }
 // The main-view session is the SessionSummary retained by mainView (the same
 // rule the settings shell uses). Root-scoped slot components receive the
 // global useSessions hook as a standard prop; the owner props only carry close.
 function selectMainSessionId(state) {
  if(!state||!state.byId) return undefined
  for (const session of Object.values(state.byId)) {
   if(session&&session.retainedBy&&(session.retainedBy.mainView||0)>0) return session.id
  }
  return undefined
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
 function fmtSize(size) {
  if(!Number.isFinite(size)) return ''
  if(size<1024) return size+' B'
  return (size/1024).toFixed(1)+' KB'
 }
 function kindLabel(kind) {
  return {root:'主题文件',child:'子文件',activity:'活动事件',index:'自动索引',archive:'归档文件',directory:'目录',file:'文件'}[kind]||'文件'
 }
  function actionLabel(action) {
   return {create:'新建',replace:'改写',delete:'删除',move:'移动',trash:'删除',remove:'删除',archive:'归档',unarchive:'取消归档',restore:'恢复',split:'拆分',merge:'合并',evidence_delete:'删除原话',deleteEvidence:'删除原话',rebuild:'重建索引',ensure:'初始化'}[action]||String(action||'变更')
  }
  function validateProfileName(value) {
   if(typeof value!=='string') return {error:'档案名称不能为空。'}
   const name=value.trim()
   if(!name) return {error:'档案名称不能为空。'}
   if(name.length>64) return {error:'档案名称最多 64 个字符（当前 '+name.length+' 个）。'}
   if(/\p{Cc}/u.test(name)) return {error:'档案名称不能包含控制字符。'}
   return {name}
  }
  function profileDrafts(snapshot) {
   const drafts={}
   for(const item of (snapshot&&snapshot.profiles)||[]) drafts[item.id]=item.name
   return drafts
  }
  function Empty({icon,title,copy}) {
  return h('div',{className:'ex-empty'},h('span',{className:'ex-empty-icon'},h(Icon,{name:icon||'book',size:22})),h('p',{className:'ex-empty-title'},title),h('p',{className:'ex-empty-copy'},copy))
 }
 function Loading({label}) {
  return h('div',{className:'ex-loading',role:'status'},h('span',{className:'ex-spinner','aria-hidden':'true'}),h('span',null,label||'正在读取…'))
 }
 function InlineLoading({label}) {
  return h('div',{className:'ex-inline-loading',role:'status'},h('span',{className:'ex-spinner','aria-hidden':'true'}),h('span',null,label||'正在读取…'))
 }
 function Header({title,subtitle,onSearch}) {
  return h('header',{className:'ex-head'},h('div',{className:'ex-head-copy'},h('h1',null,title),subtitle&&h('p',{className:'ex-sub'},subtitle)),onSearch&&h('button',{type:'button',className:'ex-search-button','aria-label':'搜索记忆',onClick:onSearch},h(Icon,{name:'search',size:16}),h('span',null,'搜索记忆')))
 }
 function CitationList({citations}) {
  if(!citations||!citations.length) return h('p',{className:'ex-inline-note'},'这份文件没有引用原话依据。')
  return h('div',{className:'ex-quote-list'},citations.map((citation,index)=>{
   const invalid=citation.valid===false||citation.deleted
   return h('div',{key:'c'+String(citation.id)+'-'+index,className:'ex-quote'+(invalid?' is-invalid':'')},
    h('div',{className:'ex-quote-head'},h('span',{className:'ex-tag'},'原话 #'+citation.id),citation.time&&h('time',{className:'ex-quote-date'},fmtDateTime(citation.time)),invalid&&h('span',{className:'ex-invalid-tag'},'依据已删除、需复核')),
    citation.quote?h('p',null,citation.quote):h('p',{className:'ex-inline-note'},'原话已删除，无法再核对。')
   )
  }))
 }
 function LinkList({links,onOpen}) {
  const rows=(links||[]).filter(link=>link.kind!=='evidence')
  if(!rows.length) return h('p',{className:'ex-inline-note'},'这份文件没有链接到其他文件。')
  return h('div',{className:'ex-link-list'},rows.map((link,index)=>{
   const key='l'+index
   if(link.kind==='file'&&link.exists){
    return h('div',{key,className:'ex-link-row'},h('button',{type:'button',className:'ex-link-button',onClick:()=>onOpen&&onOpen(link.path)},h(Icon,{name:'file',size:14}),link.label||link.path),h('span',{className:'ex-inline-note'},link.path),link.archived&&h('span',{className:'ex-tag'},'已归档'))
   }
   if(link.kind==='directory') return h('div',{key,className:'ex-link-row'},h('span',{className:'ex-tag'},'目录'),h('span',null,link.label||link.path),h('span',{className:'ex-inline-note'},link.path))
   if(link.kind==='external') return h('div',{key,className:'ex-link-row'},h('span',{className:'ex-tag'},'外部链接'),h('span',null,link.label||link.target))
   if(link.kind==='file') return h('div',{key,className:'ex-link-row'},h('span',{className:'ex-link-missing'},(link.label||link.path)+' · 链接指向的文件不存在'),h('span',{className:'ex-inline-note'},link.path))
   return h('div',{key,className:'ex-link-row'},h('span',{className:'ex-link-missing'},(link.label||'链接')+' 无法解析'))
  }))
 }
 function ActivityFields({activity,onOpenFile}) {
  const a=activity||{}
  const fields=[]
  fields.push(h('div',{key:'progress',className:'ex-field'},h('span',{className:'ex-field-label'},'进展'),h('div',{className:'ex-field-value ex-progress'},a.progress||'—')))
  if(a.decision) fields.push(h('div',{key:'decision',className:'ex-field'},h('span',{className:'ex-field-label'},'决定'),h('div',{className:'ex-field-value'},a.decision)))
  if(a.question) fields.push(h('div',{key:'question',className:'ex-field'},h('span',{className:'ex-field-label'},'待解决问题'),h('div',{className:'ex-field-value'},a.question)))
  if(a.file||a.receipt) fields.push(h('div',{key:'file',className:'ex-field'},h('span',{className:'ex-field-label'},'文件引用'),h('div',{className:'ex-field-value'},a.file?h('span',null,a.file):null,a.receipt&&h('div',{className:'ex-inline-note'},'工具回执 · '+(a.receipt.tool||'工具操作')+' · '+(a.receipt.path||'')))))
  if(a.related||a.reason) fields.push(h('div',{key:'related',className:'ex-field'},h('span',{className:'ex-field-label'},'相关活动'),h('div',{className:'ex-field-value'},a.relatedTitle||a.related||'',a.reason&&h('div',{className:'ex-inline-note'},'联系依据 · '+a.reason))))
  fields.push(h('div',{key:'evidence',className:'ex-field'},h('span',{className:'ex-field-label'},'原话依据'),h('div',{className:'ex-field-value'},h(CitationList,{citations:a.evidence||[]}))))
  return h('div',{className:'ex-activity-fields'},fields)
 }
 function AuditList({rows}) {
  if(!rows||!rows.length) return h('p',{className:'ex-inline-note'},'还没有操作记录。')
  return h('div',null,rows.map((row,index)=>h('div',{key:'op'+(row.id!=null?row.id:index),className:'ex-audit-row'},
   h('div',{className:'ex-audit-head'},h('span',{className:'ex-tag'},actionLabel(row.action)),row.path&&h('span',null,row.path),row.time&&h('time',{className:'ex-inline-note'},fmtDateTime(row.time))),
   h('div',{className:'ex-audit-body'},
    row.afterSha&&h('span',null,'版本 '+(row.beforeSha?String(row.beforeSha).slice(0,8)+' → ':'')+String(row.afterSha).slice(0,8)+' '),
    row.evidenceIds&&row.evidenceIds.length>0&&h('span',null,'· 原话 '+row.evidenceIds.map(id=>'#'+id).join('、')+' '),
    row.activityId&&h('span',null,'· 活动 '+row.activityId+(row.eventId?' / '+row.eventId:'')+' '),
    row.detail&&h('span',null,'· '+(typeof row.detail==='string'?row.detail:JSON.stringify(row.detail)))
   )
  )))
 }
 function AboutPage({data,openFile,openSearch,onTimeline}) {
  const memory=data.memory||{},index=memory.index||{},roots=memory.roots||[],timeline=memory.timeline||[],counts=memory.counts||{}
  const recent=timeline.slice(0,4)
  return h('div',{className:'ex-page'},h(Header,{title:'关于我',subtitle:'文件记忆里留下了哪些认识，以及它们从何而来。',onSearch:openSearch}),
   h('section',{className:'ex-index-card'},
    h('div',{className:'ex-index-head'},h('div',{className:'ex-eyebrow'},h(Icon,{name:'star',size:17}),'自动生成的总览 · MEMORY.md'),h('span',{className:'ex-index-note'},index.length!=null?(index.length+(index.limit?' / '+index.limit:'')+' 字符'):'')),
    h('div',{className:'ex-index-text',role:'article','aria-label':'自动生成的记忆索引'},index.content||'九类记忆暂无记录。'),
    h('p',{className:'ex-inline-note',style:{marginTop:'10px'}},'这段索引由九份主题文件的名称与描述自动生成，可能包含推测、错误或过期；点开任一主题文件可以看到正文、子文件、逐条依据与原话日期。')
   ),
   h('section',{className:'ex-section'},h('div',{className:'ex-section-head'},h('h2',{className:'ex-section-title'},'九个方向'),h('span',{className:'ex-section-note'},'9 类主题文件')),
    h('div',{className:'ex-topic-grid'},roots.map(root=>h('button',{key:root.path,type:'button',className:'ex-topic',disabled:!root.exists,title:root.exists?'':'这份主题文件当前不存在（已归档或已删除）',onClick:()=>root.exists&&openFile(root.path)},
     h('span',{className:'ex-topic-top'},h('span',{className:'ex-topic-icon'},h(Icon,{name:TOPIC_ICONS[root.name]||'book',size:17})),h('span',{className:'ex-topic-name'},root.name||root.path),h('span',{className:'ex-chevron'},h(Icon,{name:'right',size:14}))),
     h('span',{className:'ex-topic-preview'},root.description||'暂无记录'),
     h('span',{className:'ex-topic-meta'},h('span',null,root.updated?'更新于 '+fmtDate(root.updated,'month'):'尚未更新'),(root.children||0)>0&&h('span',null,'· '+(root.children)+' 份子文件'),(root.invalidEvidenceRefs||0)>0&&h('span',{className:'ex-invalid-tag'},'依据需复核'))
    ))
   )),
   h('section',{className:'ex-section'},h('div',{className:'ex-section-head'},h('h2',{className:'ex-section-title'},'最近的变化'),h('button',{type:'button',className:'ex-link-button',onClick:onTimeline},'全部历程',h(Icon,{name:'right',size:14}))),
    recent.length?h('div',{className:'ex-record-list'},recent.map(item=>h('button',{key:item.key,type:'button',className:'ex-record-line',disabled:!item.path,onClick:()=>item.path&&openFile(item.path)},
     h('span',{className:'ex-record-icon'},h(Icon,{name:item.kind==='activity'?'book':'file',size:17})),
     h('span',{className:'ex-record-copy'},h('span',{className:'ex-record-title'},item.title),h('span',{className:'ex-record-meta'},item.meta&&h('span',null,item.meta),item.time&&h('span',null,fmtDateTime(item.time)))),
     item.path&&h('span',{className:'ex-chevron'},h(Icon,{name:'right',size:15}))
    ))):h(Empty,{icon:'clock',title:'还没有文件变化',copy:'当对话中的模型在需要时更新记忆文件，变化会出现在这里。'}),
    counts.evidence>0&&h('p',{className:'ex-inline-note',style:{marginTop:'12px'}},'档案里保存了 '+counts.evidence+' 条原话依据，可在「记忆管理」中查看或删除。')
   )
  )
 }
 function ActivitiesPage({data,openFile,openSearch}) {
  const groups=(data.memory&&data.memory.activityGroups)||[]
  return h('div',{className:'ex-page'},h(Header,{title:'我的活动',subtitle:'你在具体事情上的进展、决定和还没解决的问题，来自活动事件文件。',onSearch:openSearch}),
   groups.length?h('div',{className:'ex-activity-list'},groups.map(group=>h('article',{key:group.activityId,className:'ex-activity-card'},
    h('div',{className:'ex-activity-head'},h('h2',{className:'ex-activity-title'},group.title||group.activityId),h('span',{className:'ex-activity-date'},fmtDate(group.latestTime||(group.events[0]&&group.events[0].time),'short'))),
    (group.events||[]).map((event,index)=>h('div',{key:event.path||event.eventId||index,className:'ex-activity-event'},
     h('div',{className:'ex-event-head'},h('span',{className:'ex-inline-note'},event.time?fmtDateTime(event.time):''),event.path&&h('button',{type:'button',className:'ex-link-button',onClick:()=>openFile(event.path)},'查看活动记录文件',h(Icon,{name:'right',size:13}))),
     h(ActivityFields,{activity:event,onOpenFile:openFile})
    ))
   ))):h(Empty,{icon:'book',title:'还没有活动记录',copy:'当模型在对话中记录一件具体事情的进展、决定或未决问题时，活动事件会出现在这里。'})
  )
 }
 function TimelinePage({data,openFile,openSearch}) {
  const items=(data.memory&&data.memory.timeline)||[]
  return h('div',{className:'ex-page'},h(Header,{title:'记忆历程',subtitle:'按时间回看活动事件与文件变化；这里只用于审计与追溯，不提供旧版本恢复。',onSearch:openSearch}),
   items.length?h('div',{className:'ex-timeline'},items.map(item=>h('div',{key:item.key,className:'ex-timeline-item'},
    h('time',{className:'ex-timeline-date'},fmtDate(item.time,'short')),
    h('div',{className:'ex-timeline-card'},h('button',{type:'button',disabled:!item.path,onClick:()=>item.path&&openFile(item.path)},
     h('span',{className:'ex-record-meta'},item.meta&&h('span',null,item.meta),item.time&&h('span',null,fmtDateTime(item.time))),
     h('span',{className:'ex-timeline-title'},item.title),
     item.detail&&h('span',{className:'ex-timeline-source'},item.detail)
    ))
   ))):h(Empty,{icon:'clock',title:'还没有记忆历程',copy:'活动事件与文件变更记录会按时间出现在这里。'})
  )
 }
 function SearchPage({profileId,sessionId,query,setQuery,openFile}) {
  const [result,setResult]=useState(null),[searching,setSearching]=useState(false),[searchError,setSearchError]=useState('')
  useEffect(()=>{
   let live=true;const q=query.trim()
   if(!q){setResult(null);setSearching(false);setSearchError('');return()=>{live=false}}
   setResult(null);setSearching(true);setSearchError('')
   const timer=setTimeout(()=>{api('space-search',{profileId,sessionId,query:q}).then(next=>{if(live)setResult(next)}).catch(()=>{if(live)setSearchError('搜索没有完成，请稍后重试。')}).finally(()=>{if(live)setSearching(false)})},180)
   return()=>{live=false;clearTimeout(timer)}
  },[profileId,sessionId,query])
  const q=query.trim(),results=(result&&result.results)||[],total=result&&typeof result.total==='number'?result.total:results.length
  return h('div',{className:'ex-detail-page'},
   h('div',{className:'ex-detail-nav'},h('span',{className:'ex-section-label',style:{margin:0}},'搜索整个档案')),
   h('div',{className:'ex-search-input'},h('input',{type:'search',value:query,onChange:event=>setQuery(event.target.value),placeholder:'搜索记忆文件与归档…','aria-label':'搜索记忆',maxLength:200,autoFocus:true})),
   !q&&h('p',{className:'ex-lead'},'输入关键词，会在当前档案的活动记忆文件、活动事件文件以及已归档文件中查找；结果会标出归档状态。'),
   q&&searching&&h(InlineLoading,{label:'正在搜索整个档案…'}),
   searchError&&h('div',{className:'ex-alert',role:'alert'},searchError),
   q&&result&&h('div',{className:'ex-detail-section',style:{marginTop:'6px'}},
    results.length?h('div',null,
     h('p',{className:'ex-inline-note',style:{marginBottom:'8px'}},'找到 '+total+' 个相关文件'+(total>results.length?'（显示前 '+results.length+' 个）':'')),
     h('div',{className:'ex-record-list'},results.map(item=>h('button',{key:item.path,type:'button',className:'ex-record-line',onClick:()=>openFile(item.path)},
      h('span',{className:'ex-record-icon'},h(Icon,{name:item.archived?'archive':'file',size:17})),
      h('span',{className:'ex-record-copy'},h('span',{className:'ex-result-title'},item.title||item.path),item.snippet&&h('span',{className:'ex-result-snippet'},item.snippet),h('span',{className:'ex-record-meta'},h('span',null,item.path),item.archived&&h('span',{className:'ex-tag'},'已归档'),item.updated&&h('span',null,'更新于 '+fmtDate(item.updated,'month')))),
      h('span',{className:'ex-chevron'},h(Icon,{name:'right',size:15}))
     )))
    ):h(Empty,{icon:'search',title:'没有找到相关记忆',copy:'换一个词试试，或输入更具体的内容。'})
   )
  )
 }
 function DetailNav({onBack,label}) { return h('div',{className:'ex-detail-nav'},h('button',{type:'button',className:'ex-back',onClick:onBack},h(Icon,{name:'left',size:16}),'返回'),h('span',{className:'ex-inline-note'},label||'一起探索 · Explore Together')) }
 function FileDetail({profileId,sessionId,path,data,onBack,onOpenFile,revision}) {
  const [file,setFile]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[nonce,setNonce]=useState(0)
  useEffect(()=>{
   let live=true;setLoading(true);setError('')
   api('file-read',{profileId,sessionId,path}).then(result=>{if(live){setFile(result.file||null);if(!result.file)setError('这个文件暂时无法读取。')}}).catch(err=>{if(live){setFile(null);setError(errorMessage(err))}}).finally(()=>{if(live)setLoading(false)})
   return()=>{live=false}
  },[profileId,sessionId,path,revision,nonce])
  if(loading&&!file) return h('div',{className:'ex-detail-page'},h(DetailNav,{onBack}),h(InlineLoading,{label:'正在读取记忆文件…'}))
  if(error||!file) return h('div',{className:'ex-detail-page'},h(DetailNav,{onBack}),h('div',{className:'ex-alert',role:'alert'},error||'这个文件暂时无法读取。',h('button',{type:'button',className:'ex-secondary-button',onClick:()=>setNonce(n=>n+1)},'重试')))
  const invalid=file.invalidEvidenceRefs||[],activity=file.activity||null
  return h('div',{className:'ex-detail-page'},h(DetailNav,{onBack,label:'记忆文件'}),
   h('article',{className:'ex-detail-card'},
    h('div',{className:'ex-detail-meta'},h('span',{className:'ex-tag'},kindLabel(file.kind)),file.archived&&h('span',{className:'ex-tag'},'已归档'),file.updated&&h('span',{className:'ex-inline-note'},'更新于 '+fmtDateTime(file.updated)),file.size!=null&&h('span',{className:'ex-inline-note'},fmtSize(file.size))),
    h('h1',{className:'ex-detail-title'},file.name||(activity&&activity.activityTitle)||file.path),
    h('p',{className:'ex-lead'},h('span',{className:'ex-inline-note',style:{marginRight:'8px'}},file.path),file.description||(activity?'':'')),
    file.archived&&h('p',{className:'ex-inline-note',style:{marginTop:'12px'}},'这份文件在归档区中，不参与默认的索引与召回；这里可以显式查看。'),
    invalid.length>0&&h('div',{className:'ex-warning',role:'alert',style:{marginTop:'15px'}},'这份记忆引用了已删除的原话（'+invalid.map(id=>'#'+id).join('、')+'），相关依据已失效、需复核。文件正文不会自动改写。'),
    activity&&h('section',{className:'ex-detail-section'},h('span',{className:'ex-section-label'},'活动固定栏目'),h('div',{className:'ex-card'},h(ActivityFields,{activity,onOpenFile:onOpenFile}))),
    h('section',{className:'ex-detail-section'},h('span',{className:'ex-section-label'},activity?'活动补充说明（只读 Markdown）':'文件正文（只读 Markdown）'),h('div',{className:'ex-markdown'},file.body!=null&&file.body!==''?file.body:(activity?'（没有补充说明）':'（正文为空）'))),
    !activity&&h('section',{className:'ex-detail-section'},h('span',{className:'ex-section-label'},'依据与原话'),h(CitationList,{citations:file.citations||[]})),
    h('section',{className:'ex-detail-section'},h('span',{className:'ex-section-label'},'链接与子文件'),h(LinkList,{links:file.links||[],onOpen:onOpenFile})),
    h('section',{className:'ex-detail-section'},h('span',{className:'ex-section-label'},'这个文件的变更记录（只读审计）'),h(AuditList,{rows:file.audit||[]})),
    h('p',{className:'ex-inline-note',style:{marginTop:'18px'}},'记忆文件由插件与模型工具维护，这里只能查看，不能直接编辑；也不提供恢复旧版本的操作。')
   )
  )
 }
  function ManagePage({data,busy,error,onDismissError,notice,profileName,setProfileName,renameDrafts,onRenameDraft,onRename,onCreate,onSelect,onToggle,onView,onArchive,onDeleteFile,onDeleteEvidence,onMoreEvidence,pending,setPending,manageTab,setManageTab,onSearch}) {
  const memory=data.memory||{},files=memory.files||[],evidence=memory.evidence||[],audit=memory.audit||[]
  const active=files.filter(file=>!file.archived),archived=files.filter(file=>file.archived)
  const profile=data.profile,enabled=!!data.enabled
  const statusText=!enabled?'已关闭：不会在对话中注入或更新记忆，已有文件不会撤回。':'已开启：模型在当前对话中按需更新记忆，平时只加载自动生成的索引。'
  function confirmButtons(key,yes,label) { return h('span',{className:'ex-confirm',role:'group','aria-label':'删除确认'},h('span',null,label),h('button',{type:'button',disabled:busy,onClick:()=>setPending(null)},'取消'),h('button',{type:'button',className:'ex-danger-button',disabled:busy,onClick:yes},'确认删除')) }
  function fileRow(file) {
   const key='file:'+file.path
   const deleteLabel='删除'
   const deleteWarning=file.kind==='root'?'将永久移除这份根文件，它不会自动重建，索引中该方向会显示“暂无记录”':file.isDirectory?'将删除这个目录及其下所有子文件':'将删除这份文件'
   return h('article',{key:file.path,className:'ex-manage-row'+(file.isDirectory?' is-dir':'')},
    h('div',{className:'ex-manage-copy'},
     h('p',{className:'ex-manage-title'},file.isDirectory?h('span',null,h(Icon,{name:'folder',size:14}),' ',file.path):(file.name&&file.name!==file.path?h('span',null,file.name):h('span',null,file.path))),
     !file.isDirectory&&file.path!==file.name&&h('p',{className:'ex-manage-desc'},file.path),
     file.description&&h('p',{className:'ex-manage-desc'},file.description),
     h('div',{className:'ex-manage-meta'},h('span',{className:'ex-tag'},kindLabel(file.kind)),file.updated&&h('span',null,'更新于 '+fmtDateTime(file.updated)),file.size!=null&&!file.isDirectory&&h('span',null,fmtSize(file.size)),file.archived&&h('span',{className:'ex-tag'},'已归档'),file.invalidEvidenceRefs>0&&h('span',{className:'ex-invalid-tag'},'依据需复核'))
    ),
    h('div',{className:'ex-manage-actions'},
     !file.isDirectory&&h('button',{type:'button',className:'ex-link-button',onClick:()=>onView(file.path)},h(Icon,{name:'eye',size:14}),'查看'),
     file.archivable&&h('button',{type:'button',disabled:busy,onClick:()=>onArchive(file.path,!file.archived)},file.archived?'取消归档':'归档'),
     pending===key
      ?h('span',{className:'ex-confirm',role:'group','aria-label':'删除确认'},h('span',null,deleteWarning+'；不会删除原话证据。'),h('button',{type:'button',disabled:busy,onClick:()=>setPending(null)},'取消'),h('button',{type:'button',className:'ex-danger-button',disabled:busy,onClick:()=>onDeleteFile(file.path)},'确认删除'))
      :file.deletable&&h('button',{type:'button',className:'ex-danger-button',disabled:busy,onClick:()=>setPending(key)},deleteLabel)
    )
   )
  }
  const counts={files:active.filter(f=>!f.isDirectory).length,archived:archived.filter(f=>!f.isDirectory).length,evidence:evidence.length,audit:audit.length}
  return h('div',{className:'ex-page'},h(Header,{title:'记忆管理',subtitle:'按档案开关、切换，查看、归档或删除记忆文件与原话依据。',onSearch}),
   h('div',{className:'ex-control-card'},h('div',{className:'ex-control-copy'},h('b',null,profile.name),h('p',{role:'status'},statusText)),
    h('button',{type:'button',className:'ex-switch',role:'switch','aria-checked':enabled,'aria-label':'个人记忆',disabled:busy,onClick:onToggle},h('span',{className:'ex-switch-track'+(enabled?' is-on':''),'aria-hidden':'true'},h('span',{className:'ex-switch-dot'})),h('span',null,enabled?'已开启':'已关闭'))
   ),
   h('details',{className:'ex-profile-settings',open:true},h('summary',null,'档案设置 · '+data.profiles.length+' 个档案'),
    h('div',{className:'ex-profile-body'},h('form',{className:'ex-profile-form',onSubmit:event=>{event.preventDefault();onCreate()}},h('input',{value:profileName,onChange:event=>setProfileName(event.target.value),placeholder:'输入档案名称','aria-label':'新档案名称',maxLength:64}),h('button',{type:'submit',className:'ex-secondary-button',disabled:busy||!profileName.trim()},'新建档案')),
     data.profiles.map(item=>{
      const draft=renameDrafts[item.id]!==undefined?renameDrafts[item.id]:item.name
      const isDefault=item.id===data.current?.id,isBound=item.id===data.bound?.id
      return h('div',{key:item.id,className:'ex-profile-row'},
       h('form',{className:'ex-profile-rename',onSubmit:event=>{event.preventDefault();onRename(item.id,draft)}},
        h('input',{value:draft,onChange:event=>onRenameDraft(item.id,event.target.value),placeholder:'输入档案名称','aria-label':'修改档案「'+item.name+'」的名称',autoComplete:'off',disabled:busy}),
        h('button',{type:'submit',className:'ex-secondary-button',disabled:busy},'保存名称')
       ),
       (isDefault||isBound||!item.since)&&h('div',{className:'ex-profile-info'},isDefault&&h('span',{className:'ex-badge'},'默认'),isBound&&h('span',{className:'ex-badge'},'本会话'),!item.since&&h('span',{className:'ex-badge'},'已关闭')),
       !isDefault&&h('button',{type:'button',className:'ex-secondary-button',disabled:busy,onClick:()=>onSelect(item.id)},'设为默认')
      )
     }),
     h('p',{className:'ex-inline-note'},'档案名称只用于展示和识别：保存名称不会移动记忆文件，也不会改变档案目录或会话绑定。每个档案有独立的一组记忆文件。切换默认档案只影响新会话；当前会话仍使用首次绑定时确定的档案。')
    )
   ),
   error&&h('div',{className:'ex-alert',role:'alert',style:{marginTop:'14px'}},error,h('button',{type:'button',className:'ex-secondary-button',onClick:()=>onDismissError&&onDismissError()},'知道了')),
   notice&&h('div',{className:'ex-notice',role:'status',style:{marginTop:'14px'}},notice),
   h('div',{className:'ex-tabs',role:'tablist','aria-label':'记忆管理分类'},[['files','文件 · '+counts.files],['archive','已归档 · '+counts.archived],['evidence','原话依据 · '+counts.evidence],['audit','操作审计 · '+counts.audit]].map(([id,label])=>h('button',{key:id,type:'button',role:'tab','aria-selected':manageTab===id,className:'ex-tab'+(manageTab===id?' is-active':''),onClick:()=>{setPending(null);setManageTab(id)}},label))),
   manageTab==='files'&&h('div',{role:'tabpanel',className:'ex-manage-list'},active.length?active.map(fileRow):h(Empty,{icon:'file',title:'还没有活动记忆文件',copy:'关闭开关不影响已有文件；开启后，模型会在当前对话中按需更新九类主题文件。'})),
   manageTab==='archive'&&h('div',{role:'tabpanel',className:'ex-manage-list'},archived.length?archived.map(fileRow):h(Empty,{icon:'archive',title:'没有归档的文件',copy:'归档的文件会移到 .archive 中，不参与自动索引与默认召回；可在“搜索”中显式查找。'})),
   manageTab==='evidence'&&h('div',{role:'tabpanel',className:'ex-manage-list'},evidence.length?evidence.map(item=>{
    const key='evidence:'+item.id
    const refs=item.referencedBy||[]
    return h('article',{key:item.id,className:'ex-manage-row'},
     h('div',{className:'ex-manage-copy'},h('p',{className:'ex-manage-title'},'“'+item.quote+'”'),h('div',{className:'ex-manage-meta'},h('span',{className:'ex-tag'},'原话 #'+item.id),item.time&&h('span',null,fmtDateTime(item.time)),h('span',null,refs.length?'被 '+refs.length+' 份文件引用':'当前没有文件引用')),refs.length>0&&h('p',{className:'ex-manage-desc'},'引用它的文件：'+refs.join('、'))),
     h('div',{className:'ex-manage-actions'},pending===key
      ?h('span',{className:'ex-confirm',role:'group','aria-label':'删除确认'},h('span',null,'删除后无法恢复；引用它的文件会标记为需复核'),h('button',{type:'button',disabled:busy,onClick:()=>setPending(null)},'取消'),h('button',{type:'button',className:'ex-danger-button',disabled:busy,onClick:()=>onDeleteEvidence(item.id)},'确认删除'))
      :h('button',{type:'button',className:'ex-danger-button',disabled:busy,onClick:()=>setPending(key)},'删除原话'))
    )
   }):h(Empty,{icon:'book',title:'还没有保存的原话证据',copy:'只有模型显式调用记忆工具时，当前用户消息里的原话才会写入证据账本。'}),memory.moreEvidence&&h('button',{type:'button',className:'ex-more-button',disabled:busy,onClick:onMoreEvidence},'加载更早的原话',h(Icon,{name:'right',size:14}))),
   manageTab==='audit'&&h('div',{role:'tabpanel',className:'ex-manage-list'},audit.length?h('div',null,h('p',{className:'ex-inline-note',style:{marginBottom:'6px'}},'审计只用于追溯“何时、基于哪条原话、改了哪个文件”；不保存可恢复的全文快照，也没有恢复旧版本的操作。'),audit.map((row,index)=>h('div',{key:'op'+(row.id!=null?row.id:index),className:'ex-audit-row'},h('div',{className:'ex-audit-head'},h('span',{className:'ex-tag'},actionLabel(row.action)),row.path&&h('span',null,row.path),row.time&&h('time',{className:'ex-inline-note'},fmtDateTime(row.time))),h('div',{className:'ex-audit-body'},row.beforeSha||row.afterSha?h('span',null,'版本 '+(row.beforeSha?String(row.beforeSha).slice(0,8)+' → ':'')+(row.afterSha?String(row.afterSha).slice(0,8):'（无）')+' '):null,row.evidenceIds&&row.evidenceIds.length>0&&h('span',null,'· 原话 '+row.evidenceIds.map(id=>'#'+id).join('、')+' '),row.activityId&&h('span',null,'· 活动 '+row.activityId+(row.eventId?' / '+row.eventId:'')+' '),row.detail&&h('span',null,'· '+(typeof row.detail==='string'?row.detail:JSON.stringify(row.detail))))))):h(Empty,{icon:'clock',title:'还没有操作审计',copy:'记忆文件的新建、改写、移动、归档与删除都会留下审计记录。'}))
  )
 }
 function Page({useSessions}) {
  const sessionId=typeof useSessions==='function'?useSessions(selectMainSessionId):undefined
  const [data,setData]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
  const [nav,setNav]=useState('about'),[stack,setStack]=useState([]),[manageTab,setManageTab]=useState('files'),[search,setSearch]=useState(''),[profileName,setProfileName]=useState(''),[renameDrafts,setRenameDrafts]=useState({}),[pending,setPending]=useState(null),[revision,setRevision]=useState(0)
  const detail=stack.length?stack[stack.length-1]:null
  async function loadSpace() { const snapshot=await api('space',{sessionId}); setData(snapshot); setRenameDrafts(profileDrafts(snapshot)); setRevision(value=>value+1); return snapshot }
  useEffect(()=>{
   let live=true
   setData(null);setBusy(true);setError('');setNotice('');setPending(null);setStack([]);setRenameDrafts({})
   api('space',{sessionId}).then(snapshot=>{if(live){setData(snapshot);setRenameDrafts(profileDrafts(snapshot));setRevision(value=>value+1)}}).catch(()=>{if(live)setError('无法加载个人空间，请稍后重试。')}).finally(()=>{if(live)setBusy(false)})
   return()=>{live=false}
  },[sessionId])
  function go(section) {setNav(section);setStack([]);setSearch('');setPending(null);setNotice('');setError('')}
  function open(detailValue) {setPending(null);setNotice('');setError('');setStack(items=>[...items,detailValue])}
  function back() {setPending(null);setStack(items=>items.slice(0,-1))}
  function openFile(path) {if(path)open({type:'file',path})}
  function openSearch() {open({type:'search'});setSearch('')}
  async function mutate(action,extra={},after,errorText) {
   if(busy)return false
   setBusy(true);setError('');setNotice('')
   try {
    const result=await api(action,{sessionId,...extra})
    const snapshot=await loadSpace()
    setPending(null)
    if(typeof after==='function')after(result,snapshot)
    try { window.dispatchEvent(new Event('explore-together-profile-change')) } catch {}
    return true
   } catch(err) {setError(errorText||errorMessage(err));return false} finally {setBusy(false)}
  }
  async function createProfile() {const name=profileName.trim();if(!name)return;await mutate('create',{name},(_,snapshot)=>{setProfileName('');setNav('about');setStack([]);setManageTab('files');setNotice('已创建档案「'+name+'」，并初始化 MEMORY.md 与九份主题文件。')})}
  async function selectProfile(id) {await mutate('select',{id},(_,snapshot)=>{const item=snapshot.profiles.find(p=>p.id===id);setNotice('已将「'+(item?item.name:'档案')+'」设为默认档案；只影响新会话。')})}
  async function saveProfileName(id,rawName) {const checked=validateProfileName(rawName);if(checked.error){setError(checked.error);setNotice('');return false}return await mutate('rename',{id,name:checked.name},(_,snapshot)=>{const item=(snapshot.profiles||[]).find(p=>p.id===id);const saved=item?item.name:checked.name;setNotice('已保存档案名称「'+saved+'」；记忆文件目录和会话绑定保持不变。')},'档案名称没有保存成功：请确认档案仍然存在，且名称不超过 64 个字符、不含控制字符，然后重试。')}
  function setRenameDraft(id,value) {setRenameDrafts(drafts=>({...drafts,[id]:value}))}
  async function toggle(profileId) {const turningOn=!data.enabled;await mutate(turningOn?'on':'off',{id:profileId},(_,snapshot)=>{setNotice(snapshot.enabled?'记忆已开启：模型会在当前对话中按需更新记忆。':'记忆已关闭：不会在对话中注入或更新记忆，已有文件不会撤回。')})}
  async function archiveFile(path,archived) {await mutate('memory-archive',{path,archived},(_,snapshot)=>{setNotice((archived?'已归档 ':'已取消归档 ')+path+'。'+(archived?'归档后不参与自动索引与默认召回；可在“搜索”中显式查找。':''));if(archived)setStack(items=>items.filter(item=>!(item.type==='file'&&item.path===path)))})}
  async function deleteFile(path) {await mutate('memory-delete',{path},(result,snapshot)=>{const removed=(result&&result.deleted)||[];setNotice('已处理 '+path+(removed.length>1?'（连同子项共 '+removed.length+' 项）':'')+'；原话证据仍保留在档案中。');setStack(items=>items.filter(item=>!(item.type==='file'&&(item.path===path||String(item.path).startsWith(path.replace(/\/+$/,'')+'/')))))})}
  async function deleteEvidence(id) {await mutate('evidence-delete',{id},(result,snapshot)=>{const paths=(result&&(result.invalidPaths||result.paths))||[];setNotice('已删除原话 #'+id+(paths.length?'；以下文件需复核：'+paths.join('、'):'；没有文件引用这条原话。'))})}
  async function moreEvidence() {const last=data.memory?.evidence?.at(-1)?.id;if(last==null)return;setBusy(true);setError('');setNotice('');try{const page=await api('evidence',{sessionId,before:last});setData(current=>({...current,memory:{...current.memory,evidence:[...(current.memory.evidence||[]),...(page.evidence||[])],moreEvidence:!!page.more}}))}catch(err){setError(errorMessage(err))}finally{setBusy(false)}}
  if(!data) return h('section',{className:'ex-space','aria-label':'一起探索 · Explore Together 个人空间'},h('style',null,css),error?h('div',{className:'ex-main'},h('div',{className:'ex-page'},h('div',{className:'ex-alert',role:'alert'},error,h('button',{type:'button',className:'ex-secondary-button',onClick:()=>{setError('');setBusy(true);api('space',{sessionId}).then(snapshot=>{setData(snapshot);setRenameDrafts(profileDrafts(snapshot));setRevision(value=>value+1)}).catch(()=>setError('无法加载个人空间，请稍后重试。')).finally(()=>setBusy(false))}},'重试')))):h(Loading,{label:'正在打开个人空间…'}))
  if(!data.profile) return h('section',{className:'ex-space','aria-label':'一起探索 · Explore Together 个人空间','aria-busy':busy},h('style',null,css),
   h('aside',{className:'ex-rail'},h('div',{className:'ex-brand'},h('span',{className:'ex-brand-mark'},h(Icon,{name:'compass',size:25})),h('span',null,'一起探索 · Explore Together'))),
   h('div',{className:'ex-main'},h('div',{className:'ex-onboarding'},h('div',{className:'ex-onboarding-card'},h('span',{className:'ex-empty-icon'},h(Icon,{name:'compass',size:22})),h('h2',null,'创建档案'),h('p',null,'还没有可用的档案。给这个档案起个名称，开始记录关于你的经历、兴趣和活动。九类主题记忆文件会保存在这个档案自己的目录中，模型在当前对话中按需更新。'),h('form',{onSubmit:event=>{event.preventDefault();createProfile()}},h('input',{value:profileName,onChange:event=>setProfileName(event.target.value),placeholder:'输入档案名称','aria-label':'新档案名称',maxLength:64}),h('button',{type:'submit',className:'ex-primary-button',disabled:busy||!profileName.trim()},'新建档案')),error&&h('p',{className:'ex-alert',role:'alert',style:{marginTop:'12px',marginBottom:0}},error))))
  )
  let content
  if(detail) {
   if(detail.type==='file') content=h(FileDetail,{profileId:data.profile.id,sessionId,path:detail.path,data,onBack:back,onOpenFile:openFile,revision})
   else if(detail.type==='search') content=h(SearchPage,{profileId:data.profile.id,sessionId,query:search,setQuery:setSearch,openFile})
  } else if(nav==='about') content=h(AboutPage,{data,openFile,openSearch,onTimeline:()=>go('timeline')})
  else if(nav==='activities') content=h(ActivitiesPage,{data,openFile,openSearch})
  else if(nav==='timeline') content=h(TimelinePage,{data,openFile,openSearch})
  else content=h(ManagePage,{data,busy,error,onDismissError:()=>setError(''),notice,profileName,setProfileName,renameDrafts,onRenameDraft:setRenameDraft,onRename:saveProfileName,onCreate:createProfile,onSelect:selectProfile,onToggle:()=>toggle(data.profile.id),onView:openFile,onArchive:archiveFile,onDeleteFile:deleteFile,onDeleteEvidence:deleteEvidence,onMoreEvidence:moreEvidence,pending,setPending,manageTab,setManageTab,onSearch:openSearch})
  return h('section',{className:'ex-space','aria-label':'一起探索 · Explore Together 个人空间','aria-busy':busy},h('style',null,css),
   h('aside',{className:'ex-rail'},h('div',{className:'ex-brand'},h('span',{className:'ex-brand-mark'},h(Icon,{name:'compass',size:25})),h('span',null,'一起探索 · Explore Together')),h('div',{className:'ex-identity'},h('span',{className:'ex-avatar'},(data.profile.name||'我').trim().slice(0,1)),h('div',{className:'ex-id-copy'},h('span',{className:'ex-id-name'},data.profile.name),h('span',{className:'ex-presence'+(data.enabled?'':' is-off')},data.enabled?'记忆已开启':'记忆已关闭'))),h('nav',{className:'ex-nav','aria-label':'个人空间导航'},NAV.map(([id,label,icon])=>h('button',{key:id,type:'button',className:'ex-nav-item'+(!detail&&nav===id?' is-active':''),'aria-current':!detail&&nav===id?'page':undefined,onClick:()=>go(id)},h(Icon,{name:icon,size:18}),h('span',null,label)))),h('p',{className:'ex-rail-note'},sessionId?(data.bound?'这里显示当前会话绑定的档案。切换档案请前往记忆管理。':'当前会话尚未绑定档案，这里暂时显示默认档案；会话首次使用记忆时会固定到该档案。'):'未识别到当前会话，这里显示的是默认档案；默认档案影响新会话。')),
   h('main',{className:'ex-main'},!detail&&nav!=='manage'&&error&&h('div',{className:'ex-page',style:{paddingBottom:0}},h('div',{className:'ex-alert',role:'alert'},error,h('button',{type:'button',className:'ex-secondary-button',onClick:()=>setError('')},'知道了'))),content)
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
     const r=await fetch('/explore-together/settings',{method:'POST',headers:{'X-Explore-Together-Settings':'1','Content-Type':'application/json'},body:JSON.stringify({action:'owner',sessionId})})
     if(!r.ok) throw Error('owner request failed')
     const {bound}=await r.json()
     if(n===seq)setOwner(bound||null)
    } catch { if(n===seq)setOwner(null) }
   }
   setOwner(null);refresh()
   window.addEventListener('explore-together-profile-change',refresh)
   return ()=>{seq++;window.removeEventListener('explore-together-profile-change',refresh)}
  },[sessionId,running])
  return owner?h('span',{style:{fontSize:13,color:'var(--dsw-alias-label-secondary)',lineHeight:1.6,maxWidth:180,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'},title:'此会话固定使用「'+owner.name+'」· '+(owner.since?'记忆已开启':'记忆已关闭')},owner.name,owner.since?'':' · 记忆已关'):null
 }
 return {inject:['slots'],apply(ctx){
  const slot='conversation.session.header.actions'
  ctx.effect(()=>ctx.slots.inject(slot,()=>ctx.slots.register({name:slot,id:'explore-together-owner'},Owner)))
  ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'explore-together-memory',order:15,label:()=> '一起探索 · Explore Together'},Page))}}
}})
