/* K62 — read-only due-date and collection verification queue.
   All amounts originate from K57/K58/K59 validated projections. No Store,
   Supabase, localStorage, bank, invoice, billing or payroll writers. */
(function(root,factory){
 const api=factory(root);
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root)root.KushePaymentReviewK62=api;
})(typeof window!=='undefined'?window:null,function(root){
 'use strict';
 const id=v=>String(v==null?'':v).trim();
 const safe=v=>id(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const date=v=>{
   const s=id(v);
   if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return '';
   const d=new Date(s+'T12:00:00Z');
   return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s?s:'';
 };
 const cents=v=>{
   if(typeof v!=='number'||!Number.isFinite(v)||v<0)return null;
   const n=Math.round(v*100);
   return Number.isSafeInteger(n)&&Math.abs(n/100-v)<1e-6?n:null;
 };
 const add=(a,b)=>{
   if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||
     !Number.isSafeInteger(a+b)||a+b<0)throw Error('K62 invalid amount total');
   return a+b;
 };
 const format=v=>'NT$'+new Intl.NumberFormat('zh-TW',{maximumFractionDigits:2}).format(v/100);
 function todayTaipei(){
   const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{
     timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'
   }).formatToParts(new Date()).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
   return p.year+'-'+p.month+'-'+p.day;
 }
 function afterDays(value,days){
   const d=new Date(value+'T12:00:00Z');
   d.setUTCDate(d.getUTCDate()+days);
   return d.toISOString().slice(0,10);
 }
 const tabs=Object.freeze([
   {key:'estimatedPast',title:'預估日已過',hint:'依建商週期暫估，尚未確認是否逾期',money:true},
   {key:'confirmedPast',title:'原單到期日已過',hint:'已超過原單所載日期，須核對是否到帳',money:true},
   {key:'soon',title:'未來 7 日到期',hint:'包含原單日期及明確標註的週期暫估',money:true},
   {key:'missing',title:'待補日期依據',hint:'尚無有效到期日，不擅自補寫原單',money:true},
   {key:'review',title:'來源待核對',hint:'來源或金額無法驗證，不列入金額合計',money:false}
 ]);
 // K70 only describes current-period book status. K57 already checks receipts,
 // deductions and legacy carry-forward. Only known source gaps may coexist
 // with that evidence. New or conflicting warnings always stay unclassified.
 const reviewLabels=Object.freeze({
   settled:'帳列已收，來源待核對',
   partial:'帳列部分收款，來源待核對',
   unknown:'收款狀態待核對'
 });
 const sourceGaps=Object.freeze([
   '沒有原請款單唯一來源',
   '部分收款尚未與唯一銀行流水核對',
   '應收已沖銷但沒有可核對的收款來源'
 ]);
 function bookStatus(source,g,r){
   const lacksBill=!id(r.billingId);
   if(!source||!id(r.id)||id(source.id)!==id(r.id)||
      !id(g.customerId)||id(source.customerId)!==id(g.customerId)||
      !id(g.projectId)||id(source.projectId)!==id(g.projectId)||
      id(source.billingId)!==id(r.billingId)||
      (id(source.sourceNo)||id(source.billingId)||id(source.id))!==id(r.sourceNo)||
      source.status!=='待核對'||!Array.isArray(source.issues)||!source.issues.length||
      !source.issues.every(issue=>sourceGaps.includes(issue))||
      source.issues.includes('沒有原請款單唯一來源')!==lacksBill||
      !Number.isSafeInteger(source.receiptCount)||source.receiptCount<0||
      source.issues.includes('應收已沖銷但沒有可核對的收款來源')!==(source.receiptCount===0))
     return 'unknown';
   const amount=cents(source.amount),paid=cents(source.received),open=cents(source.outstanding);
   if(amount===null||paid===null||open===null||amount<=0||paid<=0||paid>amount||
      amount-paid!==open)return 'unknown';
   // Do not infer a settled book status from contradictory K59 evidence, e.g.
   // a nonempty billing ID which actually occurs on multiple original rows.
   if(!Array.isArray(r.reasons)||!r.reasons.includes('原始帳務來源待核對')||
      !r.reasons.every(reason=>reason==='原始帳務來源待核對'||
        (lacksBill&&reason==='原單／應收缺少唯一來源')||
        (open===0&&reason==='已結清原單來源需核對')))return 'unknown';
   return open===0?'settled':'partial';
 }
 function groupAttributes(key,item){
   if(key==='missing'&&id(item.customerId))
     return ' data-k70-customer="'+safe(item.customerId)+'" data-k70-customer-name="'+safe(item.customerName)+'"';
   if(key!=='review')return '';
   const state=['settled','partial'].includes(item.reviewState)?item.reviewState:'unknown';
   return ' data-k70-review="'+state+'" data-k70-review-label="'+reviewLabels[state]+'"';
 }
 // Snapshot-local projection. Never attach retention to a principal bucket:
 // a settled principal drops out of K59 but can still have a retention balance.
 const retentionByPanel=new WeakMap(),actionsByPanel=new WeakMap();
 function retentionSummary(sources,cover,verified,seen){
   const settled=new Set((verified.settled||[]).map(r=>id(r.id)));
   const items=[];
   let total=0;
   for(const [key,r] of sources){
     const face=cents(r.retention),paid=cents(r.retentionReceived),due=cents(r.retentionDue);
     const open=cents(r.outstanding);
     if(!id(r.billingId)||!id(r.customerId)||!id(r.projectId)||
       !Array.isArray(r.issues)||r.issues.length||open===null||
       face===null||paid===null||due===null||due===0||face-paid!==due)continue;
     const closed=open===0;
     if(closed){
       if(r.status!=='本期已沖銷'||!settled.has(key)||cover.has(key))continue;
     }else if(!['本期未收','本期部分收款'].includes(r.status)||!cover.has(key)||
       (!seen.has(key)&&cover.get(key).row.bucket!=='missing'))continue;
     total=add(total,due);
     items.push(Object.freeze({
       id:key,key:JSON.stringify([key,id(r.billingId)]),sourceNo:id(r.sourceNo),
       customer:id(r.customerName),project:id(r.projectName),date:date(r.billingDate),
       closed,due,amount:format(due),original:format(face),released:format(paid)
     }));
   }
   items.sort((a,b)=>Number(b.closed)-Number(a.closed)||b.due-a.due||
     a.sourceNo.localeCompare(b.sourceNo,'zh-Hant'));
   return Object.freeze({items:Object.freeze(items),amount:format(total)});
 }
 // K74 uses the full verified ledger, including dates outside the reminder
 // window. One AR contributes to one customer only, never via a title match.
 const customerViews=new WeakMap(),reviewFacts=new WeakMap(),gapByDetail=new WeakMap();
 function customerView(cover,seen,verified,missing){
   const customers=new Map(),bills=new Set();
   if(!Array.isArray(verified.review))return null;
   const undated=new Map();
   for(const x of verified.review){
     if(x.bucket!=='missing')continue;
     if(undated.has(id(x.id)))return null;
     undated.set(id(x.id),id(x.billingId));
   }
   const byId=new Map(missing.map(item=>[item.id,item]));
   if(undated.size!==byId.size)return null;
   let total=0;
   for(const [key,{source:r,row}] of cover){
     const customer=id(r.customerId),bill=id(r.billingId),name=id(r.customerName);
     const undatedRow=byId.get(key),amount=cents(r.outstanding);
     const face=cents(r.amount),paid=cents(r.received);
     if(!customer||!bill||!name||bills.has(bill)||amount===null||amount<=0||
        (id(r.sourceNo)||bill)!==id(row.sourceNo)||
        date(r.dueDate)!==date(row.dueDate)||
        face===null||paid===null||face-paid!==amount||
        !Array.isArray(r.issues)||r.issues.length||
        !['本期未收','本期部分收款'].includes(r.status)||
        (undatedRow?(undated.get(key)!==bill||seen.has(key)):!seen.has(key)))return null;
     bills.add(bill);
     if(!customers.has(customer))customers.set(customer,{key:customer,name,items:[],sum:0,missing:0});
     const group=customers.get(customer);
     if(group.name!==name)return null;
     group.sum=add(group.sum,amount);
     total=add(total,amount);
     if(undatedRow)group.missing=add(group.missing,amount);
     group.items.push(Object.freeze({
       id:key,sourceNo:id(r.sourceNo),project:id(r.projectName),billingDate:date(r.billingDate),
       due:date(r.dueDate),kind:row.bucket,amount:format(amount),
       invoice:undatedRow?.invoice||'',reason:undatedRow?.reason||''
     }));
   }
   const groups=[...customers.values()].sort((a,b)=>b.sum-a.sum||a.name.localeCompare(b.name,'zh-Hant'));
   return Object.freeze({count:cover.size,total:format(total),groups:Object.freeze(groups.map(g=>{
     g.items.sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999')||
       a.billingDate.localeCompare(b.billingDate)||a.sourceNo.localeCompare(b.sourceNo,'zh-Hant'));
     return Object.freeze({key:g.key,name:g.name,items:Object.freeze(g.items),
       amount:format(g.sum),missing:g.missing?format(g.missing):''});
   }))});
 }
 function summarize(verified,coverage,rows,today,lookup){
   if(!date(today)||!verified||!Array.isArray(verified.groups)||
     !coverage||!Array.isArray(coverage.groups)||!Array.isArray(rows))
     throw Error('K62 verified K57/K58/K59 sources required');
   const end=afterDays(today,7);
   const sources=new Map(),cover=new Map(),review=[],missing=[];
   const out={today,until:end,totals:{},lists:{}};
   for(const t of tabs){out.totals[t.key]=0;out.lists[t.key]=[];}
   // Duplicate source IDs invalidate the monetary projection; never merge by name.
   for(const r of rows){
     if(!r||typeof r!=='object')throw Error('K62 malformed K57 projection');
     const key=id(r.id);
     if(!key)continue; // K57 explicitly marks unkeyed original as review.
     if(sources.has(key))throw Error('K62 duplicate K57 receivable id');
     sources.set(key,r);
   }
   for(const g of coverage.groups){
     if(!g||!Array.isArray(g.rows))throw Error('K62 malformed K59 group');
     for(const r of g.rows){
       if(!r||typeof r!=='object')throw Error('K62 malformed K59 row');
       if(r.bucket==='review'){
         const source=sources.get(id(r.id));
         const reasons=Array.isArray(r.reasons)?r.reasons.map(id):['原始來源尚未核對'];
         const warnings=Array.isArray(source?.issues)?source.issues.map(id):[];
         const state=bookStatus(source,g,r);
         const item={sourceNo:id(r.sourceNo)||'來源待核對',
           customerName:id(g.customerName),projectName:id(g.projectName),
           displayedNo:id(source?.sourceNo),recordDate:date(source?.billingDate),
           reviewState:state,
           reasons:[...new Set([...warnings,...reasons])].filter(Boolean)};
         // An unverified balance is never a collection target. Only an
         // explicit disclosure may show a reconciled legacy book difference.
         const gap=state==='partial'&&id(source.billingId)&&id(source.sourceNo)&&
           source.receiptCount===0&&warnings.length===1&&warnings[0]===sourceGaps[2];
         reviewFacts.set(item,{key:JSON.stringify([id(r.id),id(r.billingId),state]),
           gap:gap?format(cents(source.outstanding)):''});
         review.push(item);
         continue;
       }
       const key=id(r.id),bill=id(r.billingId);
       if(!key||!bill||cover.has(key)||!sources.has(key))
         throw Error('K62 K59 original not uniquely matched to K57');
       const source=sources.get(key);
       if(id(source.billingId)!==bill||id(source.customerId)!==id(g.customerId)||
         id(source.projectId)!==id(g.projectId)||source.status==='待核對'||
         (Array.isArray(source.issues)&&source.issues.length))
         throw Error('K62 unverified source or wrong original project');
       if(!['confirmed','estimated','missing'].includes(r.bucket))
         throw Error('K62 unsupported source classification');
       cover.set(key,{row:r,group:g,source});
     }
   }
   if(review.length!==coverage.review)throw Error('K62 review count mismatch');
   const seen=new Set();
   let confirmed=0,estimated=0;
   for(const g of verified.groups){
     if(!g||!Array.isArray(g.records)||typeof g.confirmed!=='boolean'||
       !date(g.dueDate))throw Error('K62 invalid K58 dated group');
     const total=cents(g.remaining);if(total===null)throw Error('K62 invalid K58 amount');
     let verifySum=0;
     for(const rec of g.records){
       const key=id(rec&&rec.id),bill=id(rec&&rec.billingId);
       if(!key||!bill||seen.has(key))throw Error('K62 repeated K58 original');
       seen.add(key);
       const ref=cover.get(key);
       if(!ref||ref.row.bucket!==(g.confirmed?'confirmed':'estimated')||
         id(ref.row.billingId)!==bill||date(ref.row.dueDate)!==g.dueDate||
         id(ref.group.customerId)!==id(g.customerId)||
         id(ref.group.projectId)!==id(g.projectId))
         throw Error('K62 verified day group does not match K59');
       const amount=cents(rec.remaining),truth=cents(ref.source.outstanding);
       if(amount===null||amount===0||truth!==amount)
         throw Error('K62 verified receivable money mismatch');
       verifySum=add(verifySum,amount);
       const item={
         id:key,sourceNo:id(rec.sourceNo),customerName:id(g.customerName),
         projectName:id(g.projectName),billingDate:id(rec.billingDate),
         dueDate:g.dueDate,confirmed:g.confirmed,amountCents:amount,
         cycleCutoffDate:id(rec.cycleCutoffDate),
         cycleNote:id(rec.cycleNote),cycleProvisional:rec.cycleProvisional===true
       };
       let type='';
       if(g.dueDate<today)type=g.confirmed?'confirmedPast':'estimatedPast';
       else if(g.dueDate<=end)type='soon';
       if(type){
         out.lists[type].push(item);
         out.totals[type]=add(out.totals[type],amount);
       }
       if(g.confirmed)confirmed++;else estimated++;
     }
     if(verifySum!==total)throw Error('K62 group balance did not reconcile');
   }
   for(const [key,ref] of cover){
     if(ref.row.bucket==='missing'){
       if(seen.has(key)||id(ref.row.dueDate)||id(ref.source.dueDate)||
         ref.source.dueConfirmed!==false||ref.source.isEstimated!==true||
         !['本期未收','本期部分收款'].includes(ref.source.status))
         throw Error('K62 invalid unconfigured date source');
       const amount=cents(ref.source.outstanding);
       if(amount===null||amount===0)throw Error('K62 missing-date money unverified');
       const evidence=lookup?.(ref.source);
       out.lists.missing.push({
         id:key,sourceNo:id(ref.row.sourceNo),
         customerId:id(ref.group.customerId),
         customerName:id(ref.group.customerName),
         projectName:id(ref.group.projectName),
         billingDate:id(ref.row.billingDate),dueDate:'',
         confirmed:false,amountCents:amount,
         invoice:id(evidence?.invoice),reasonCode:id(evidence?.reasonCode),
         reason:id(evidence?.reason)||'尚無有效放款日期，請確認建商付款條件及原單',
         cycleCutoffDate:'',cycleNote:'',cycleProvisional:false
       });
       out.totals.missing=add(out.totals.missing,amount);
     }else if(!seen.has(key))throw Error('K62 dated K59 original absent from K58');
   }
   if(confirmed!==coverage.confirmed||estimated!==coverage.estimated||
     out.lists.missing.length!==coverage.missing)
     throw Error('K62 K58/K59 category counts differ');
   out.lists.review=review;
   out.retention=retentionSummary(sources,cover,verified,seen);
   out.customers=coverage.eligibleUnpaid===cover.size?
     customerView(cover,seen,verified,out.lists.missing):null;
   for(const tab of tabs){
     out.lists[tab.key].sort((a,b)=>
       (tab.key==='review'?0:(tab.key==='missing'?
         id(a.billingDate).localeCompare(id(b.billingDate)):
         id(a.dueDate).localeCompare(id(b.dueDate))))||
       id(a.customerName).localeCompare(id(b.customerName),'zh-Hant')||
       id(a.projectName).localeCompare(id(b.projectName),'zh-Hant')||
       id(a.sourceNo).localeCompare(id(b.sourceNo)));
   }
   return out;
 }
 // Only the already verified missing-date bucket is eligible. Never scan
 // other buckets or add rendered currency. Missing evidence stays unclassified.
 const reasonsByPanel=new WeakMap();
 const reasonCodes=['date','unset','disabled','cycle','other'];
 function missingBreakdown(items,total){
   if(!Array.isArray(items)||!items.length||!Number.isSafeInteger(total)||total<=0)return null;
   const groups=new Map(),seen=new Set(),keys=[];
   for(const key of ['all',...reasonCodes])groups.set(key,{count:0,sum:0,customers:new Map()});
   for(const item of items){
     const amount=item?.amountCents,customer=id(item?.customerId),key=id(item?.id);
     if(!key||seen.has(key)||!customer||!Number.isSafeInteger(amount)||amount<=0||
        item.dueDate!==''||item.confirmed!==false||amount>total-groups.get('all').sum)return null;
     seen.add(key);
     const code=reasonCodes.includes(item.reasonCode)?item.reasonCode:'other';
     keys.push(code);
     for(const name of ['all',code]){
       const group=groups.get(name);
       group.sum=add(group.sum,amount);
       group.count++;
       const part=group.customers.get(customer)||{count:0,sum:0};
       part.sum=add(part.sum,amount);
       part.count++;
       group.customers.set(customer,part);
     }
   }
   if(groups.get('all').sum!==total)return null;
   const options=[];
   for(const [code,group] of groups){
     if(!group.count)continue;
     const subtotals=new Map();
     for(const [customer,part] of group.customers)
       subtotals.set(customer,Object.freeze({count:part.count,amount:format(part.sum)}));
     options.push(Object.freeze({code,count:group.count,amount:format(group.sum),
       forCustomer:key=>subtotals.get(key)}));
   }
   return Object.freeze({codes:Object.freeze(keys),options:Object.freeze(options)});
 }
 function bindReasons(panel,result){
   const items=result.lists.missing;
   if(!items.length)return;
   const originals=panel.querySelectorAll('[data-k62-view="missing"] details.k62-item');
   if(originals.length!==items.length||!items.every((r,i)=>
      originals[i].dataset.k70Customer===r.customerId&&
      originals[i].dataset.k62Item===JSON.stringify(['missing',r.id,i])))return;
   const model=missingBreakdown(items,result.totals.missing);
   if(model)reasonsByPanel.set(panel,model);
 }
 function markup(result,dashboard=false){
   if(!result)return '<section class="k62-panel commission-panel" aria-label="K62 工程款核對提醒">'+
     '<header><h2>收款待核對與到期提醒</h2>'+
     '<p role="note">來源暫時無法安全核對，已停止金額試算；請查看原始應收帳款。</p></header>'+
     '<button type="button" data-k62-ar>前往應收帳款查核</button></section>';
   const summary=tabs.map(t=>{
     const values=result.lists[t.key],count=values.length;
     return '<button type="button" class="k62-tile" data-k62-select="'+safe(t.key)+
       '" aria-pressed="false"><span>'+safe(t.title)+'</span>'+
       '<strong>'+safe(t.money?format(result.totals[t.key]):count+' 張')+'</strong>'+
       '<small>'+count+' 張原單｜'+safe(t.hint)+'</small></button>';
   }).join('');
   const detail=tabs.map(tab=>{
     const li=result.lists[tab.key].map((r,i)=>{
       const key=JSON.stringify([tab.key,reviewFacts.get(r)?.key||r.id||r.sourceNo,i]);
       const no=tab.money?r.sourceNo:r.displayedNo;
       const reason=tab.key==='review'?
         (r.reasons.length?r.reasons.join('；'):'來源待核對'):
         (r.reason||r.cycleNote||(r.confirmed?'請核對原單日期及實際收款':'建商週期暫估，請向建商確認'));
       const extra=tab.key==='missing'&&r.invoice?
         '<span class="k74-evidence"><span class="k74-invoice">'+safe(r.invoice)+
         '</span><span class="k74-reason">'+safe(r.reason)+'</span></span>':'';
       // Only the dashboard needs independently aligned cells. Keep the same
       // escaped text, source order and original disclosure for every view.
       const origin='<strong>'+safe(r.customerName)+'｜'+safe(r.projectName)+'</strong>'+
         '<small>'+(no?'原單 '+safe(no):'原單編號待核對')+'</small>';
       const due=tab.money?safe(r.dueDate||'日期待確認'):'';
       const balance=tab.money?safe(format(r.amountCents)):'';
       const line=dashboard&&tab.money?
         '<summary class="k79-line"><span class="k79-origin">'+origin+'</span>'+extra+
         '<span class="k79-terms"><span class="k79-date">'+due+'</span>'+
         '<span class="k79-divider" aria-hidden="true">｜</span>'+
         '<span class="k79-amount">'+balance+'</span></span></summary>':
         '<summary><span>'+origin+extra+'</span><span>'+(tab.money?due+'｜'+balance:
           (r.recordDate?'帳列 '+safe(r.recordDate):'來源待核對'))+'</span></summary>';
       return '<details class="k62-item" data-k62-item="'+safe(key)+'"'+groupAttributes(tab.key,r)+'>'+
         line+
         '<div class="k62-facts">'+
         (tab.money?'<p>原單未收：'+safe(format(r.amountCents))+
           '（不含保留款、非銀行新增入帳）</p>':'')+
         (r.billingDate?'<p>請款單日期：'+safe(r.billingDate)+'</p>':'')+
         (r.cycleCutoffDate?'<p>建議請款批次：'+safe(r.cycleCutoffDate)+'</p>':'')+
         (extra?'':'<p role="note">'+safe(reason)+'</p>')+'</div></details>';
     }).join('');
     return '<section class="k62-view" data-k62-view="'+safe(tab.key)+'" hidden>'+
       '<h3>'+safe(tab.title)+'（'+result.lists[tab.key].length+' 張）</h3>'+
       '<p class="k62-clarification">'+safe(tab.hint)+'</p>'+
       (li||'<p class="k62-empty">目前沒有需要在此分類追蹤的原單。</p>')+
       '</section>';
   }).join('');
   return '<section class="k62-panel commission-panel" aria-label="K62 工程款核對提醒">'+
     '<header><h2>收款待核對與到期提醒</h2>'+
     '<p>僅依 K57/K58/K59 已驗證原單顯示；週期推估日已過不代表建商違約，實際收款以銀行與應收來源為準。</p></header>'+
     '<div class="k62-grid">'+summary+'</div>'+
     '<div class="k62-details" data-k62-details hidden>'+detail+'</div>'+
     '<footer><span>唯讀追蹤，不變更任何原請款、應收日期、保留款、銀行或已收金額。</span>'+
     '<button type="button" data-k62-ar>前往應收帳款</button></footer></section>';
 }
 function mount(host,data,options={}){
   if(!host||!host.querySelector||!host.ownerDocument)return;
   const before=host.querySelector(':scope > .k62-panel');
   const selected=id(before?.dataset.k62Selected);
   const expanded=new Set(before?[...before.querySelectorAll('details.k62-item[open]')]
     .map(x=>x.getAttribute('data-k62-item')):[]);
   let result=null,rows;
   try{
     const cal=options.calendar||root?.KushePaymentCalendar;
     if(!root?.KushePaymentReality?.project||!root?.KushePaymentDayK58?.summarize||
        !root?.KushePaymentDateCoverageK59?.summarize)
       throw Error('K62 upstream projection unavailable');
     rows=root.KushePaymentReality.project(data,cal,options);
     const verified=root.KushePaymentDayK58.summarize(rows);
     const coverage=root.KushePaymentDateCoverageK59.summarize(rows);
     result=summarize(verified,coverage,rows,
       options.today===undefined?todayTaipei():options.today,
       host.id==='dashboard'?root?.KusheCollectionEvidenceK74?.createLookup?.(data,{includeReasonCode:true}):undefined);
   }catch(_){result=null;}
   const wrapper=host.ownerDocument.createElement('div');
   wrapper.innerHTML=markup(result,host.id==='dashboard');
   const panel=wrapper.firstElementChild;
   if(!panel)return;
   if(result){
     retentionByPanel.set(panel,result.retention);
     // The customer view must use the same Taipei day as the task list.
     customerViews.set(panel,result.customers&&Object.freeze({...result.customers,today:result.today}));
     // The seven-day list can mix today's dates with later ones and
     // confirmed terms with forecasts. Label each verified original before
     // the dashboard mirrors it. Never derive dates from the rendered text.
     if(host.id==='dashboard'){
       bindReasons(panel,result);
       // Bind to the actual K62 nodes, before grouping or mirroring. Never match by title.
       const attach=root?.KusheCollectionSourceK77?.createActions(data,rows);
       if(attach){
         const entries=new WeakMap();
         for(const {key,money} of tabs){
           if(!money)continue;
           const originals=panel.querySelectorAll('[data-k62-view="'+key+'"] details.k62-item');
           if(originals.length!==result.lists[key].length)continue;
           originals.forEach((node,i)=>{
             const item=result.lists[key][i];
             if(node.dataset.k62Item===JSON.stringify([key,item.id,i]))entries.set(node,item);
           });
         }
         actionsByPanel.set(panel,(target,source,kind)=>
           attach(target,kind==='task'?entries.get(source):source,kind));
       }
       const soon=panel.querySelectorAll('[data-k62-view="soon"] details.k62-item summary strong');
       if(soon.length===result.lists.soon.length)soon.forEach((name,i)=>{
         const row=result.lists.soon[i],today=row.dueDate===result.today;
         const label=host.ownerDocument.createElement('span');
         label.className='k75-date-state k76-due '+(today?'k75-today':'k75-upcoming');
         label.textContent=today?(row.confirmed?'今日到期':'今日預估放款'):
           (row.confirmed?'尚未到期':'預估日未到');
         name.after(label);
       });
     }
     const items=panel.querySelectorAll('[data-k62-view="review"] details.k62-item');
     if(items.length===result.lists.review.length)items.forEach((item,i)=>{
       const fact=reviewFacts.get(result.lists.review[i]);
       if(fact?.gap)gapByDetail.set(item,fact.gap);
     });
   }
   before?.remove();
   const top=host.querySelector(':scope > .k592-panel');
   const controls=host.querySelector(':scope > .k593-panel');
   if(top)top.insertAdjacentElement('afterend',panel);
   else if(controls)controls.insertAdjacentElement('beforebegin',panel);
   else host.insertBefore(panel,host.firstChild);
   const switchTo=(key,toggle=false)=>{
     const chosen=result&&tabs.some(t=>t.key===key)&&!(toggle&&key===panel.dataset.k62Selected)?key:'';
     panel.dataset.k62Selected=chosen;
     const details=panel.querySelector('[data-k62-details]');
     if(details)details.hidden=!chosen;
     panel.querySelectorAll('[data-k62-view]').forEach(x=>{
       x.hidden=x.getAttribute('data-k62-view')!==chosen;
     });
     panel.querySelectorAll('[data-k62-select]').forEach(x=>{
       x.setAttribute('aria-pressed',String(x.getAttribute('data-k62-select')===chosen));
     });
   };
   switchTo(selected);
   panel.querySelectorAll('[data-k62-select]').forEach(button=>{
     button.addEventListener('click',()=>switchTo(button.getAttribute('data-k62-select'),true));
   });
   panel.querySelectorAll('details.k62-item').forEach(el=>{
     if(expanded.has(el.getAttribute('data-k62-item')))el.open=true;
   });
   panel.querySelector('[data-k62-ar]')?.addEventListener('click',()=>{
     root?.KushePhase1?.navigate?.('receivables');
   });
   // K63 receives the same verified K62 read-only result; no additional account writes.
   if(root?.KushePaymentPriorityK63?.mount)
     root.KushePaymentPriorityK63.mount(host,result);
 }
 return Object.freeze({summarize,markup,mount,todayTaipei,retentionFor:panel=>retentionByPanel.get(panel),
   actionsFor:panel=>actionsByPanel.get(panel),
   missingBreakdown,reasonsFor:panel=>reasonsByPanel.get(panel),
   customersFor:panel=>customerViews.get(panel),gapFor:item=>gapByDetail.get(item)});
});
