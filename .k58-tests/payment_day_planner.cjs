'use strict';
/*
 K58 isolated prototype ONLY. It reads the verified K57 projection and returns
 same-customer/same-project/same-date payment summaries. Never writes Store,
 changes a due date, attributes bank cash, or allocates a common receipt.
 This prototype is not loaded by the formal ERP HTML.
*/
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
    if(!row||typeof row!=='object'){review.push({sourceNo:'來源不明',reasons:['無有效應收來源']});continue;}
    const arId=asId(row.id),billingId=asId(row.billingId);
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
      review.push({id:arId,sourceNo:asId(row.sourceNo)||arId||'無來源編號',
        customerName:asId(row.customerName),projectName:asId(row.projectName),reasons});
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
      review.push({id:arId,sourceNo:asId(row.sourceNo)||arId,
        customerName:asId(row.customerName),projectName:asId(row.projectName),reasons});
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
      review.push({id:arId,sourceNo:asId(row.sourceNo)||arId,
        customerName:asId(row.customerName),projectName:asId(row.projectName),
        reasons:['彙總金額超過安全數值範圍']});
      continue;
    }
    group.remainingCents+=outstanding;
    group.retentionCents+=retentionDue;
    group.records.push({id:arId,billingId,sourceNo:asId(row.sourceNo)||billingId,
      billingDate:asId(row.billingDate),remaining:outstanding/100,
      retentionDue:retentionDue/100,alreadySettled:received/100,
      bankVerifiedCredit:bankCredit/100,bankStatus:asId(row.bankStatus)});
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

function markup(result) {
  const rows=result.groups.map(group=>{
    const label=group.confirmed?'原單約定':'預估・需人工確認';
    return '<details class="k58-group"><summary><strong>'+
      escaped(group.customerName)+'｜'+escaped(group.projectName)+'</strong>　'+
      escaped(group.dueDate)+'　'+escaped(label)+'　'+group.records.length+
      ' 張原單　預計未收 '+format(group.remaining)+'</summary>'+
      '<p>保留款另列 '+format(group.retentionSeparate)+
      '；預計日期不是銀行入帳，無自動沖銷。</p><ul>'+
      group.records.map(row=>'<li>'+escaped(row.sourceNo)+'｜請款日 '+
        escaped(row.billingDate||'待核對')+'｜本期未收 '+
        format(row.remaining)+'｜已確認銀行來源入帳 '+format(row.bankVerifiedCredit)+
        '</li>').join('')+'</ul></details>';
  }).join('');
  const reviews=result.review.length?'<p class="k58-review" role="note">'+
    result.review.length+' 張來源待核對原單不計入預計合計：'+
    result.review.map(row=>escaped(row.sourceNo)).join('、')+'</p>':'';
  return '<section class="k58-preview" aria-label="K58 隔離試算：同日預計放款">'+
    '<h2>同日預計放款｜唯讀試算</h2>'+
    '<p>僅加總經 K57 核實的本期未收；以原始建商與案場 ID、日期和可信度分組。'+
    '已確認與推估日期分開，保留款、銀行入帳、已結清均不重複計算。</p>'+
    (rows||'<p>目前沒有可信的待放款原單可彙總。</p>')+
    reviews+'<p>已結清原單另計 '+result.settled.length+
    ' 張，不重列為待收款。</p></section>';
}
module.exports=Object.freeze({summarize,markup});
