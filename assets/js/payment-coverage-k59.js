/* K59.1 - read-only payment-date coverage from K57 validated AR projections.
   Does not infer dates, post cash, modify Store or access Supabase. */
(function(root,factory){
  const api=factory(root);
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.KushePaymentDateCoverageK59=api;
})(typeof window!=='undefined'?window:null,function(root){
'use strict';
const id=value=>String(value==null?'':value).trim();
const html=value=>id(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\'':'&#39;'}[ch]));
const date=value=>{
  const s=id(value);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(s))return '';
  const d=new Date(s+'T12:00:00Z');
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s?s:'';
};
const balance=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;
const statusLabel=Object.freeze({
  confirmed:'原單約定日期',
  estimated:'建商週期預估',
  missing:'尚未設定日期',
  review:'來源待核對'
});
function summarize(rows){
  if(!Array.isArray(rows))throw Error('K59.1 requires K57 array of receivable projections');
  const arCounts=new Map(),billCounts=new Map();
  for(const r of rows){
    const a=id(r&&r.id),b=id(r&&r.billingId);
    if(a)arCounts.set(a,(arCounts.get(a)||0)+1);
    if(b)billCounts.set(b,(billCounts.get(b)||0)+1);
  }
  const result={confirmed:0,estimated:0,missing:0,review:0,settled:0,
    unknownBalance:0,eligibleUnpaid:0,withDate:0,coveragePercent:null,groups:[]};
  const groups=new Map();
  for(let i=0;i<rows.length;i++){
    const r=rows[i],arId=id(r&&r.id),billingId=id(r&&r.billingId);
    const amount=balance(r&&r.amount),received=balance(r&&r.received),
      outstanding=balance(r&&r.outstanding);
    const causes=[];
    if(!arId||!billingId||arCounts.get(arId)!==1||billCounts.get(billingId)!==1)
      causes.push('原單／應收缺少唯一來源');
    if(!id(r&&r.customerId)||!id(r&&r.projectId))
      causes.push('客戶／案場識別待核對');
    if(r&&r.status==='待核對'||Array.isArray(r&&r.issues)&&r.issues.length)
      causes.push('原始帳務來源待核對');
    if(amount===null||received===null||outstanding===null||
      Math.abs(amount-received-outstanding)>0.02)
      causes.push('本期未收金額待核對');
    if(r&&r.status!=='待核對'&&outstanding>0&&
      !['本期未收','本期部分收款'].includes(r.status))
      causes.push('原始應收狀態不一致');
    if(outstanding===0&&!causes.length){result.settled++;continue;}
    // A source with unknown outstanding is not silently asserted to be unpaid.
    if(outstanding===null)result.unknownBalance++;
    // A review row is visible but excluded from the dated coverage denominator.
    let bucket='review',due='',reasons=causes;
    if(!causes.length&&outstanding>0){
      due=date(r.dueDate);
      const confirmed=r.dueConfirmed===true&&r.isEstimated===false&&
        ['約定到期日','原請款到期日'].includes(r.dueKind);
      const estimated=r.dueConfirmed===false&&r.isEstimated===true&&
        r.dueKind==='建商週期預估';
      const noDate=!id(r.dueDate)&&r.dueConfirmed===false&&r.isEstimated===true;
      if(due&&confirmed)bucket='confirmed';
      else if(due&&estimated)bucket='estimated';
      else if(noDate)bucket='missing';
      else {
        reasons=[...causes,'放款日期或可信度來源不一致'];
      }
    } else if(outstanding===0)reasons=[...causes,'已結清原單來源需核對'];
    else if(outstanding===null)reasons=[...causes,'無法確認本期是否未收'];
    result[bucket]++;
    const key=JSON.stringify([id(r&&r.customerId),id(r&&r.projectId)]);
    let group=groups.get(key);
    if(!group){
      group={customerId:id(r&&r.customerId),projectId:id(r&&r.projectId),
        customerName:id(r&&r.customerName)||'建商待核對',
        projectName:id(r&&r.projectName)||'案場待核對',
        rows:[]};
      groups.set(key,group);
    }
    group.rows.push({
      id:arId,billingId,sourceNo:id(r&&r.sourceNo)||billingId||arId||'無來源編號',
      billingDate:date(r&&r.billingDate),dueDate:due,bucket,
      reasons:[...new Set(reasons)],
      status:statusLabel[bucket],
      cycleCutoffDate:date(r&&r.cycleCutoffDate),
      cycleNote:id(r&&r.cycleNote),cycleProvisional:r&&r.cycleProvisional===true
    });
  }
  result.eligibleUnpaid=result.confirmed+result.estimated+result.missing;
  result.withDate=result.confirmed+result.estimated;
  result.coveragePercent=result.eligibleUnpaid?
    Math.round(result.withDate*100/result.eligibleUnpaid):null;
  result.groups=[...groups.values()].sort((a,b)=>
    a.customerName.localeCompare(b.customerName,'zh-Hant')||
    a.projectName.localeCompare(b.projectName,'zh-Hant'));
  return result;
}
function markup(result){
  const count=key=>String(result[key]||0);
  const showGroup=g=>{
    const key=JSON.stringify([g.customerId,g.projectId]);
    return '<details class="k59-coverage-group" data-k59-key="'+html(key)+'">'+
      '<summary><strong>'+html(g.customerName)+'｜'+html(g.projectName)+'</strong>'+
      '<span>'+g.rows.length+' 張待追蹤原單</span></summary>'+
      '<div class="k59-coverage-rows">'+g.rows.map(row=>
        '<article class="k59-coverage-row" data-k59-kind="'+html(row.bucket)+'">'+
        '<strong>'+html(row.sourceNo)+'</strong>'+
        '<span class="k59-kind">'+html(row.status)+'</span>'+
        '<span>'+html(row.dueDate||'日期待設定／待核對')+'</span>'+
        '<small>請款日 '+html(row.billingDate||'待核對')+'</small>'+
        (row.cycleCutoffDate?'<small>建議請款批次 '+html(row.cycleCutoffDate)+
          (row.cycleProvisional?'（案場沿用待確認）':'（批次待確認）')+'</small>':'')+
        (row.cycleNote?'<p role="note">'+html(row.cycleNote)+'</p>':'')+
        (row.reasons.length?'<p role="note">'+html(row.reasons.join('；'))+'</p>':'')+
        '</article>').join('')+'</div></details>';
  };
  const known=result.eligibleUnpaid;
  return '<section class="k59-coverage-panel commission-panel" aria-label="K59.1 預計放款日期資料覆蓋率唯讀看板">'+
    '<header><h2>應收預計放款日期覆蓋率</h2>'+
    '<p>只採用 K57 唯一原單與已核對來源；不為舊單補日期，也不將預估放款視為已入帳。</p></header>'+
    '<div class="k59-stats">'+
      '<div><span>原單約定日期</span><strong data-k59-count="confirmed">'+count('confirmed')+'</strong></div>'+
      '<div><span>建商週期預估</span><strong data-k59-count="estimated">'+count('estimated')+'</strong></div>'+
      '<div><span>日期待設定</span><strong data-k59-count="missing">'+count('missing')+'</strong></div>'+
      '<div><span>來源待核對</span><strong data-k59-count="review">'+count('review')+'</strong></div>'+
    '</div><p class="k59-coverage-note">可核對本期未收原單：'+known+
    ' 張；其中有日期依據 '+result.withDate+' 張'+
    (known?'（'+result.coveragePercent+'%）':'（尚無可計算覆蓋率資料）')+
    '。來源異常 '+result.review+' 張另列，不納入覆蓋率分母。'+
    (result.unknownBalance?'其中 '+result.unknownBalance+' 張無法確認是否未收。':'')+
    '</p>'+
    (result.groups.length?result.groups.map(showGroup).join(''):
      '<p class="k59-empty">目前沒有需追蹤的未收來源。</p>')+
    '<footer><p>來源有疑義一律保持「待核對」，不自動補期日、不寫入應收、不沖銷或分配收款。</p>'+
    '<button class="commission-secondary" type="button" data-k59-ar-open>前往應收帳款核對</button></footer>'+
    '</section>';
}
function mount(host,data,options={}){
  if(!host||!host.querySelector||!root?.KushePaymentReality?.project)return;
  const previous=host.querySelector(':scope > .k59-coverage-panel');
  const openKeys=new Set(previous?
    [...previous.querySelectorAll('details.k59-coverage-group[open]')]
      .map(el=>el.getAttribute('data-k59-key')):[]);
  let result;
  try {
    result=summarize(root.KushePaymentReality.project(
      data,options.calendar||root.KushePaymentCalendar,options));
  }catch(_){
    // Do not fabricate coverage numbers in unexpected calculation failures.
    result={confirmed:0,estimated:0,missing:0,review:1,settled:0,
      unknownBalance:1,eligibleUnpaid:0,withDate:0,coveragePercent:null,
      groups:[{customerId:'',projectId:'',customerName:'來源待核對',
        projectName:'資料讀取異常',rows:[{id:'',sourceNo:'系統來源待核對',
          billingDate:'',dueDate:'',bucket:'review',
          status:'來源待核對',reasons:['無法驗證 K57 財務投影']}]}]};
  }
  const holder=host.ownerDocument.createElement('div');
  holder.innerHTML=markup(result);
  const panel=holder.firstElementChild;
  if(!panel)return;
  previous?.remove();
  const k58=host.querySelector(':scope > .k58-panel');
  const k50=host.querySelector(':scope > .k50-calendar-panel');
  const anchor=k58||k50;
  if(anchor)anchor.insertAdjacentElement('beforebegin',panel);
  else host.appendChild(panel);
  panel.querySelectorAll('details.k59-coverage-group').forEach(el=>{
    if(openKeys.has(el.getAttribute('data-k59-key')))el.open=true;
  });
  panel.querySelector('[data-k59-ar-open]')?.addEventListener(
    'click',()=>root.KushePhase1?.navigate?.('receivables'));
}
return Object.freeze({summarize,markup,mount});
});