/* K59.2 compact payment command board; no Store, cloud, bank, receipt or PDF writes.
   Currency aggregates exclusively from K58 verified per-source AR groups. */
(function(root,factory){
 const api=factory(root);
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.KushePaymentCompactK592=api;
})(typeof window!=='undefined'?window:null,function(root){
'use strict';
const val=v=>String(v==null?'':v).trim();
const esc=v=>val(v).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const date=s=>{
 s=val(s);if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return '';
 const d=new Date(s+'T12:00:00Z');
 return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s?s:'';
};
const localDate=()=>{
 // K61: stable Asia/Taipei date for both phones and desktops in any TZ.
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{
   timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'
 }).formatToParts(new Date()).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
 return parts.year+'-'+parts.month+'-'+parts.day;
};
const fmt=cents=>'NT$'+new Intl.NumberFormat('zh-TW',{maximumFractionDigits:2}).format(cents/100);
function summarize(verified,coverage,today){
 if(!verified||!Array.isArray(verified.groups)||!coverage||
    !Array.isArray(coverage.groups)||!date(today))
   throw Error('K59.2 missing verified K58/K59 projection or date');
 const end=new Date(today+'T12:00:00Z');end.setUTCDate(end.getUTCDate()+7);
 const last=end.toISOString().slice(0,10),month=today.slice(0,7);
 const allowed=new Map();
 for(const g of coverage.groups)for(const row of g.rows){
   if(row.bucket==='confirmed'||row.bucket==='estimated')allowed.set(row.id,row);
 }
 const out={today,month:0,soon:0,overdue:0,missing:coverage.missing,
   review:coverage.review,monthGroups:[],soonGroups:[],overdueGroups:[],missingGroups:[]};
 const add=(field,cents,g,groupField)=>{
   const sum=out[field]+cents;
   if(!Number.isSafeInteger(sum)||sum<0)throw Error('K59.2 unsafe currency sum');
   out[field]=sum;out[groupField].push(g);
 };
 const seen=new Set();
 for(const g of verified.groups){
   const due=date(g.dueDate),amount=g.remaining;
   const cents=typeof amount==='number'?Math.round(amount*100):NaN;
   if(!due||!Number.isSafeInteger(cents)||cents<0||
      Math.abs(cents/100-amount)>0.000001||!Array.isArray(g.records))
     throw Error('K59.2 unverified money or calendar date');
   for(const record of g.records){
     const rid=val(record.id),row=allowed.get(rid);
     if(!rid||seen.has(rid)||!row||
       row.bucket!==(g.confirmed?'confirmed':'estimated')||row.dueDate!==due)
       throw Error('K59.2 K57/K58 classification conflict');
     seen.add(rid);
   }
   if(due.slice(0,7)===month)add('month',cents,g,'monthGroups');
   if(due>=today&&due<=last)add('soon',cents,g,'soonGroups');
   // A builder schedule estimate is NOT a confirmed overdue payment.
   if(g.confirmed===true&&due<today)add('overdue',cents,g,'overdueGroups');
 }
 out.missingGroups=coverage.groups.map(g=>({
    customerName:g.customerName,projectName:g.projectName,
    records:g.rows.filter(r=>r.bucket==='missing')
  })).filter(g=>g.records.length);
 if(!Number.isSafeInteger(out.missing)||out.missing<0||!Number.isSafeInteger(out.review)||out.review<0)
   throw Error('K59.2 invalid coverage counts');
 return out;
}
function markup(s){
 if(!s)return '<section class="k592-panel commission-panel" aria-label="工程款預計收款唯讀摘要">'+
  '<header><h2>工程款收款管理</h2><p>來源目前無法安全核對，已停止金額預估。</p></header>'+
  '<button type="button" data-k592-original>開啟原始應收日期核對</button></section>';
 const cards=[
  ['month','本月預計收款',fmt(s.month),'含本月到期未收及週期預估'],
  ['soon','未來 7 天放款',fmt(s.soon),'今日起 7 天內的預計放款'],
  ['overdue','已逾期未收',fmt(s.overdue),'僅計原單約定日，不含預估'],
  ['missing','待設定放款日',s.missing+' 張','日期尚無可信來源']
 ];
 const groupMarkup=g=>{
   const key=JSON.stringify([g.customerId,g.projectId,g.dueDate,g.confirmed]);
   return '<details class="k592-group" data-k592-key="'+esc(key)+'">'+
     '<summary><strong>'+esc(g.customerName)+'｜'+esc(g.projectName)+'</strong>'+
     '<span>'+esc(g.dueDate)+'｜'+(g.confirmed?'約定日期':'週期預估')+
     '｜'+fmt(Math.round(g.remaining*100))+'</span></summary>'+
     '<ul>'+g.records.map(r=>'<li><strong>'+esc(r.sourceNo)+'</strong>'+
       '<span>請款日 '+esc(r.billingDate||'待核對')+'</span>'+
       '<span>本期未收 '+fmt(Math.round(r.remaining*100))+'</span>'+
       (r.cycleCutoffDate?'<span>建議請款批次 '+esc(r.cycleCutoffDate)+'</span>':'')+
       (r.cycleNote?'<small>'+esc(r.cycleNote)+'</small>':'')+
       '</li>').join('')+'</ul></details>';
 };
 const missing=s.missingGroups.map(g=>{
   const key=JSON.stringify([g.customerName,g.projectName,'missing']);
   return '<details class="k592-group" data-k592-key="'+esc(key)+'">'+
     '<summary><strong>'+esc(g.customerName)+'｜'+esc(g.projectName)+'</strong>'+
     '<span>'+g.records.length+' 張待設定原單</span></summary>'+
     '<ul>'+g.records.map(r=>'<li><strong>'+esc(r.sourceNo)+'</strong>'+
       '<span>請款日 '+esc(r.billingDate||'待核對')+'</span>'+
       '<span>無安全日期來源</span></li>').join('')+'</ul></details>';
 }).join('');
 const views=[['month',s.monthGroups.map(groupMarkup).join('')],
  ['soon',s.soonGroups.map(groupMarkup).join('')],
  ['overdue',s.overdueGroups.map(groupMarkup).join('')],
  ['missing',missing]].map(([key,body])=>
  '<div data-k592-view="'+esc(key)+'" hidden>'+
   (body||'<p class="k592-empty">目前沒有符合此分類的原始請款單。</p>')+
   '</div>').join('');
 return '<section class="k592-panel commission-panel" aria-label="工程款預計收款唯讀摘要">'+
   '<header><h2>工程款收款管理</h2>'+
   '<p>只讀追蹤本月、即將到期與已逾期工程款，保留款不併入；所有金額來自 K58 已核對的未收原單。</p></header>'+
   '<div class="k592-tiles">'+cards.map(c=>
     '<button type="button" class="k592-card" data-k592-select="'+esc(c[0])+
       '" aria-pressed="false"><span>'+esc(c[1])+'</span><strong>'+esc(c[2])+
       '</strong><small>'+esc(c[3])+'</small></button>').join('')+'</div>'+
   '<p class="k592-note">預計放款不等於建商核定或銀行入帳；週期預估不算確定逾期。'+
      '另有 '+s.review+' 張來源待核對，未列入金額。</p>'+
   '<section class="k592-details" data-k592-details hidden aria-label="所選分類原始請款">'+views+'</section>'+
   '<footer><button type="button" class="k592-original" data-k592-original>'+
    '查看完整來源／日期分類</button>'+
   '<button type="button" class="k592-go-ar" data-k592-ar>前往應收帳款</button></footer></section>';
}
function mount(host,data,options={}){
 if(!host||!host.querySelector)return;
 const old=host.querySelector(':scope > .k592-panel');
 const lastSelection=old?.dataset.k592Selection||'';
 const oldOriginal=old?.dataset.k592Original==='true';
 const openKeys=new Set(old?[...old.querySelectorAll('details.k592-group[open]')]
  .map(d=>d.getAttribute('data-k592-key')):[]);
 const original=host.querySelector(':scope > .k59-coverage-panel');
 let summary=null;
 try{
   if(!root?.KushePaymentReality?.project||
      !root?.KushePaymentDayK58?.summarize||
      !root?.KushePaymentDateCoverageK59?.summarize)throw Error('source not ready');
   const rows=root.KushePaymentReality.project(data,options.calendar||root.KushePaymentCalendar,options);
   const verified=root.KushePaymentDayK58.summarize(rows);
   const coverage=root.KushePaymentDateCoverageK59.summarize(rows);
   summary=summarize(verified,coverage,options.today===undefined?localDate():options.today);
 }catch(_){summary=null;}
 const holder=host.ownerDocument.createElement('div');
 holder.innerHTML=markup(summary);
 const panel=holder.firstElementChild;
 if(!panel)return;
 old?.remove();
 if(original)original.insertAdjacentElement('beforebegin',panel);
 else host.insertAdjacentElement?host.prepend(panel):host.appendChild(panel);
 if(original)original.hidden=!oldOriginal;
 panel.dataset.k592Original=String(oldOriginal);
 const select=(key,toggle=false)=>{
   if(!summary)return;
   let chosen=['month','soon','overdue','missing'].includes(key)?key:'';
   // Re-clicking the selected KPI closes its source list, without altering finance.
   if(toggle&&chosen===panel.dataset.k592Selection)chosen='';
   panel.dataset.k592Selection=chosen;
   const detail=panel.querySelector('[data-k592-details]');
   if(detail)detail.hidden=!chosen;
   panel.querySelectorAll('[data-k592-view]').forEach(el=>{
     el.hidden=el.dataset.k592View!==chosen;
   });
   panel.querySelectorAll('[data-k592-select]').forEach(el=>{
     el.setAttribute('aria-pressed',String(el.dataset.k592Select===chosen));
   });
 };
 select(lastSelection);
 panel.querySelectorAll('details.k592-group').forEach(el=>{
   if(openKeys.has(el.getAttribute('data-k592-key')))el.open=true;
 });
 panel.querySelectorAll('[data-k592-select]').forEach(el=>
   el.addEventListener('click',()=>select(el.dataset.k592Select,true)));
 panel.querySelector('[data-k592-original]')?.addEventListener('click',()=>{
   if(!original)return;
   original.hidden=!original.hidden;
   panel.dataset.k592Original=String(!original.hidden);
 });
 panel.querySelector('[data-k592-ar]')?.addEventListener('click',()=>
   root.KushePhase1?.navigate?.('receivables'));
}
return Object.freeze({summarize,markup,mount});
});