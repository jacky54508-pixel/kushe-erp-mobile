/* K58: read-only date-grouped expected payment summary.
   Source: validated K57 receivable projections. No Store writes, no bank
   allocation, no automatic posting, no edit/deletion. */
(function(root,factory){
  const api=factory(root);
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.KushePaymentDayK58=api;
})(typeof window!=='undefined'?window:null,function(root){
'use strict';
const asId = value => String(value == null ? '' : value).trim();
const validDate = value => {
  const s=asId(value);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;
  const d=new Date(s+'T12:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===s;
};
const cents = value => {
  if(typeof value!=='number'||!Number.isFinite(value)||value<0)return null;
  const rounded=Math.round(value*100);
  return Number.isSafeInteger(rounded)&&Math.abs(rounded/100-value)<=0.000001 ? rounded : null;
};
const escaped = value => asId(value).replace(/[&<>"']/g, ch =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const format = amount => 'NT$'+new Intl.NumberFormat('zh-TW',{
  minimumFractionDigits:0,maximumFractionDigits:2}).format(amount);

function summarize(rows) {
  if(!Array.isArray(rows))throw Error('K58 requires an array of K57 projections');
  const seenAr=new Map(),seenBilling=new Map();
  for(const row of rows){
    const ar=asId(row&&row.id),billing=asId(row&&row.billingId);
    if(ar)seenAr.set(ar,(seenAr.get(ar)||0)+1);
    if(billing)seenBilling.set(billing,(seenBilling.get(billing)||0)+1);
  }
  const groups=new Map(),review=[],settled=[];
  for(const row of rows){
    const reasons=[];
    if(!row||typeof row!=='object'){review.push({sourceNo:'來源不明',bucket:'review',reasons:['無有效應收來源']});continue;}
    const arId=asId(row.id),billingId=asId(row.billingId);
    const exclude=(bucket='review')=>review.push({
      id:arId,billingId,sourceNo:asId(row.sourceNo)||arId||'無來源編號',bucket,
      customerName:asId(row.customerName),projectName:asId(row.projectName),reasons
    });
    if(!arId||!billingId||seenAr.get(arId)!==1||seenBilling.get(billingId)!==1)
      reasons.push('原請款／應收 ID 不存在或重複');
    if(!asId(row.customerId)||!asId(row.projectId))
      reasons.push('建商或案場唯一識別不足');
    if(row.status==='待核對'||(Array.isArray(row.issues)&&row.issues.length))
      reasons.push('K57 原始單據有待核對事項');
    if(!['本期未收','本期部分收款','本期已沖銷'].includes(row.status))
      reasons.push('本期狀態不是已驗證來源');
    const amount=cents(row.amount),received=cents(row.received),
      outstanding=cents(row.outstanding),retention=cents(row.retention),
      retentionReceived=cents(row.retentionReceived),retentionDue=cents(row.retentionDue),
      bankCredit=cents(row.bankCredit),retentionCredit=cents(row.retentionCredit);
    if([amount,received,outstanding,retention,retentionReceived,retentionDue,
      bankCredit,retentionCredit].some(v=>v===null)||
       amount!==null&&received!==null&&outstanding!==null&&amount!==received+outstanding||
       retention!==null&&retentionReceived!==null&&retentionDue!==null&&
       retention!==retentionReceived+retentionDue)
      reasons.push('應收／保留款金額來源無法一致核對');
    if(bankCredit!==null&&received!==null&&bankCredit>received||
       retentionCredit!==null&&retentionReceived!==null&&retentionCredit>retentionReceived)
      reasons.push('銀行入帳與已沖銷來源不一致');
    if(reasons.length){
      exclude();
      continue;
    }
    if(outstanding===0){
      settled.push({id:arId,sourceNo:asId(row.sourceNo)||arId});
      continue;
    }
    if(!validDate(row.dueDate) ||
       row.dueConfirmed===true && (row.isEstimated!==false ||
       !['約定到期日','原請款到期日'].includes(row.dueKind)) ||
       row.dueConfirmed===false && (row.isEstimated!==true ||
       row.dueKind!=='建商週期預估') ||
       typeof row.dueConfirmed!=='boolean')
      reasons.push('放款日期尚未獲得唯一有效來源');
    if(reasons.length){
      // K59 missing dates are a subset of K58's non-forecast rows. All
      // source and balance checks above must pass before assigning this tag.
      const missing=!asId(row.dueDate)&&row.dueConfirmed===false&&
        row.isEstimated===true&&['本期未收','本期部分收款'].includes(row.status);
      exclude(missing?'missing':'review');
      continue;
    }
    const key=JSON.stringify([asId(row.customerId),asId(row.projectId),
      row.dueDate,row.dueConfirmed]);
    let group=groups.get(key);
    if(!group){
      group={customerId:asId(row.customerId),projectId:asId(row.projectId),
        customerName:asId(row.customerName),projectName:asId(row.projectName),
        dueDate:row.dueDate,confirmed:row.dueConfirmed,remainingCents:0,
        retentionCents:0,records:[]};
      groups.set(key,group);
    }
    if(!Number.isSafeInteger(group.remainingCents+outstanding) ||
       !Number.isSafeInteger(group.retentionCents+retentionDue)){
      reasons.push('彙總金額超過安全數值範圍');
      exclude();
      continue;
    }
    group.remainingCents+=outstanding;
    group.retentionCents+=retentionDue;
    group.records.push({id:arId,billingId,sourceNo:asId(row.sourceNo)||billingId,
      billingDate:asId(row.billingDate),remaining:outstanding/100,
      retentionDue:retentionDue/100,alreadySettled:received/100,
      bankVerifiedCredit:bankCredit/100,bankStatus:asId(row.bankStatus),
      cycleCutoffDate:asId(row.cycleCutoffDate),cycleNote:asId(row.cycleNote),
      cycleProvisional:row.cycleProvisional===true});
  }
  return {
    groups:[...groups.values()].map(g=>({
      customerId:g.customerId,projectId:g.projectId,customerName:g.customerName,
      projectName:g.projectName,dueDate:g.dueDate,
      dateLabel:g.confirmed?'原單約定日期':'建商週期預估',
      confirmed:g.confirmed,remaining:g.remainingCents/100,
      retentionSeparate:g.retentionCents/100,records:g.records.slice()
    })).sort((a,b)=>a.dueDate.localeCompare(b.dueDate)||
      a.customerName.localeCompare(b.customerName,'zh-Hant')||
      a.projectName.localeCompare(b.projectName,'zh-Hant')||
      Number(b.confirmed)-Number(a.confirmed)),
    review,settled
  };
}

// Preserve the original fallback keys for downstream joins without exposing
// an internal receivable or billing ID as an original document number.
function displayNumber(row){
  const number=asId(row.sourceNo);
  return escaped(number&&number!==asId(row.id)&&number!==asId(row.billingId)
    ?number:'原單編號待核對');
}
function excludedList(key,title,unit,items){
  if(!items.length)return '';
  return '<details class="k58-review" data-k72-excluded="'+key+'">'+
    '<summary>'+title+' · '+items.length+' '+unit+'</summary>'+
    '<ul class="k58-bill-list">'+items.map(row=>
      '<li><strong>'+displayNumber(row)+'</strong><span>'+
      escaped(row.customerName||'建商待核對')+'｜'+escaped(row.projectName||'案場待核對')+
      '</span></li>').join('')+'</ul></details>';
}

function markup(summary) {
  if(!summary)return '<section class="k58-panel commission-panel" aria-label="K58 同日預計放款唯讀彙總">'+
    '<header><h2>同日預計放款彙總</h2><p role="note">來源無法核對，暫停顯示預計放款金額及筆數。</p></header>'+
    '<button class="commission-secondary" type="button" data-k58-ar-open>前往應收帳款查核</button></section>';
  const groups=summary.groups||[], reviews=summary.review||[], settled=summary.settled||[];
  const expected=groups.reduce((total,group)=>total+group.remaining,0);
  const confirmed=groups.filter(x=>x.confirmed).reduce((total,group)=>total+group.remaining,0);
  const estimated=groups.filter(x=>!x.confirmed).reduce((total,group)=>total+group.remaining,0);
  const groupHtml=groups.map(group=>{
    const key=JSON.stringify([group.customerId,group.projectId,group.dueDate,group.confirmed]);
    const type=group.confirmed?'原單約定日期':'建商週期預估・待人工確認';
    return '<details class="k58-day-group" data-k58-key="'+escaped(key)+'">'+
      '<summary><span class="k58-day-main"><strong>'+escaped(group.customerName||'建商待核對')+
      '｜'+escaped(group.projectName||'案場待核對')+'</strong>'+
      '<small>'+escaped(group.dueDate)+'｜'+escaped(type)+'｜'+group.records.length+' 張原單</small></span>'+
      '<span class="k58-day-amount">'+format(group.remaining)+'</span></summary>'+
      '<div class="k58-day-detail"><p>本期未收彙總，不含保留款 '+format(group.retentionSeparate)+
      '；已確認銀行入帳僅供核對，不重複計為預計放款。</p>'+
      '<ul class="k58-bill-list">'+group.records.map(row=>
        '<li><strong>'+displayNumber(row)+'</strong><span>請款日 '+escaped(row.billingDate||'待核對')+
        '</span><span>本期未收 '+format(row.remaining)+
        '</span><span>銀行核對入帳 '+format(row.bankVerifiedCredit)+
        '</span>'+
        (row.cycleCutoffDate?'<span>建議請款批次 '+escaped(row.cycleCutoffDate)+'</span>':'')+
        (row.cycleNote?'<small role="note">'+escaped(row.cycleNote)+'</small>':'')+
        '</li>').join('')+'</ul></div></details>';
  }).join('');
  const caution=reviews.length?'<p class="k58-empty" role="note">以下項目未列入預計放款合計，點選分類查看明細。</p>'+
    excludedList('missing','待補日期依據','張',reviews.filter(r=>r.bucket==='missing'))+
    excludedList('review','來源待核對','筆',reviews.filter(r=>r.bucket!=='missing')):'';
  return '<section class="k58-panel commission-panel" aria-label="K58 同日預計放款唯讀彙總">'+
    '<header><h2>同日預計放款彙總</h2><p>同建商、同案場與同一天分組，各張原單保留獨立帳務。'+
    '預估放款不代表建商核准或銀行入帳。</p></header>'+
    '<div class="k58-summary-stats" aria-label="尚未收款的預計彙總">'+
    '<div><span>本期預計待收合計</span><strong>'+format(expected)+'</strong></div>'+
    '<div><span>原單約定日期</span><strong>'+format(confirmed)+'</strong></div>'+
    '<div><span>建商週期預估</span><strong>'+format(estimated)+'</strong></div></div>'+
    (groupHtml||'<p class="k58-empty">目前沒有可核對預計日期的未收原單，請至應收帳款查核。</p>')+
    caution+'<footer><p>保留款不併入本期未收；來源無法核對則排除合計。'+
    '不修改任何應收、發票、銀行、薪資或抽成，也不做跨月共同收款分配。</p>'+
    '<button class="commission-secondary" type="button" data-k58-ar-open>前往應收帳款查核</button></footer>'+
    '<small class="k58-settled">本期款已結清 '+settled.length+' 張，保留款另列。</small></section>';
}
function mount(host,data,options={}) {
  if(!host||!host.querySelector||!root||!root.KushePaymentReality?.project)return;
  const before=host.querySelector(':scope > .k58-panel');
  const openKeys=new Set(before ? [...before.querySelectorAll('details.k58-day-group[open]')].map(
    node=>node.getAttribute('data-k58-key')):[]);
  const openExcluded=new Set(before?[...before.querySelectorAll('details[data-k72-excluded][open]')]
    .map(node=>node.dataset.k72Excluded):[]);
  // The dashboard calls K50.refresh repeatedly. Preserve open groups on rerender.
  const cal=options.calendar||root.KushePaymentCalendar;
  let summary;
  try {
    summary=summarize(root.KushePaymentReality.project(data,cal,options));
  } catch (_) {
    // Unexpected source errors fail closed: do not show any calculated forecast.
    summary=null;
  }
  const doc=host.ownerDocument,holder=doc.createElement('div');
  holder.innerHTML=markup(summary);
  const panel=holder.firstElementChild;
  if(!panel)return;
  before?.remove();
  const calendar=host.querySelector(':scope > .k50-calendar-panel');
  if(calendar)calendar.insertAdjacentElement('beforebegin',panel);
  else host.appendChild(panel);
  panel.querySelectorAll('details.k58-day-group').forEach(node=>{
    if(openKeys.has(node.getAttribute('data-k58-key')))node.open=true;
  });
  panel.querySelectorAll('details[data-k72-excluded]').forEach(node=>{
    if(openExcluded.has(node.dataset.k72Excluded))node.open=true;
  });
  const navigate=panel.querySelector('[data-k58-ar-open]');
  navigate?.addEventListener('click',()=>root.KushePhase1?.navigate?.('receivables'));
}
return Object.freeze({summarize,markup,mount});
});
