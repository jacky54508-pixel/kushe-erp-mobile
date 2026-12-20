/* K74: static labels for verified missing-date rows. No dates, balances or
   document numbers are copied into the result. A display name is never a key. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.KusheCollectionEvidenceK74=api;
})(typeof window!=='undefined'?window:null,function(){
  'use strict';
  const review='發票待核對',unclear='日期依據待核對';
  const id=x=>typeof x==='string'?x.trim():'';
  const blank=x=>x==null||x==='';
  const agrees=(x,y)=>blank(x)||Boolean(id(y)&&id(x)===id(y));
  const list=xs=>Array.isArray(xs)?xs:[];
  function unique(xs,keys){
    const index=new Map();
    for(const item of list(xs)){
      for(const k of new Set(keys.map(key=>id(item?.[key])).filter(Boolean)))
        index.set(k,index.has(k)?null:item);
    }
    return key=>index.get(id(key));
  }
  function consistentGross(b,inv,adjusted){
    // Compare like-for-like totals only. Current principal can exclude retention.
    const values=[adjusted?null:b.grossTotal,inv.grossAmount,inv.total].filter(v=>!blank(v));
    const cents=values.map(v=>{
      if(typeof v!=='number'&&!(typeof v==='string'&&/^[0-9]+(?:[.][0-9]{1,2})?$/.test(v)))return null;
      const n=Number(v),scaled=Math.round(n*100);
      return n>=0&&Number.isSafeInteger(scaled)&&Math.abs(n-scaled/100)<1e-8?scaled:null;
    });
    return cents.every(v=>v!==null&&v===cents[0]);
  }
  // Give each missing-date item ONE reason at the point the existing label
  // is chosen. Do not parse localized display text, or substitute invoice dates.
  function missingReason(b,a,p,c,row){
    if(!blank(a.dueDate)||!blank(b.dueDate))
      return ['date','到期日需核對，請查原單及應收'];
    if(!id(row.billingDate))return ['date','未填到期日，請款日期需核對'];
    const mode=Object.hasOwn(p,'paymentCalendarMode')?p.paymentCalendarMode:'inherit';
    if(mode==='disabled')return ['disabled','未填到期日，案場已停用放款週期'];
    if(mode==='unset')return ['unset','未填到期日，案場未選擇放款週期'];
    if(mode!=='inherit'&&mode!=='override')return ['other',unclear];
    const rule=(mode==='override'?p:c).paymentCalendar;
    const scope=mode==='override'?'案場':'客戶';
    if(!rule||[false,'false',''].includes(rule.enabled))
      return ['unset','未填到期日，'+scope+'未設定放款週期'];
    return ['cycle','未填到期日，'+scope+'放款週期需核對'];
  }
  function createLookup(data,{includeReasonCode=false}={}){
    const evidence=(invoice,[reasonCode,reason])=>
      includeReasonCode?{invoice,reason,reasonCode}:{invoice,reason};
    const ar=unique(data?.receivables,['id']),bill=unique(data?.billings,['id']);
    const customer=unique(data?.customers,['id']),project=unique(data?.projects,['id']);
    const invoices=data?.invoices;
    // A post-allowance invoice can differ from the original gross. Only K57
    // owns the effective balance. This projection never recalculates it.
    const adjustments=list(data?.meta?.billingAllowances);
    const hasAdjustment=(b,a)=>adjustments.some(x=>id(x?.billingId)===b.id||id(x?.receivableId)===a.id);
    const byBill=unique(invoices,['billingId','sourceId']),bySource=unique(invoices,['sourceNo']);
    const byId=unique(invoices,['id','invoiceId']),byNumber=unique(invoices,['number','invoiceNumber']);
    const byAR=unique(invoices,['receivableId']);
    function status(b,a,r){
      if(!Array.isArray(invoices))return review;
      const inv=byBill(r.billingId);
      const state=b.invoiceStatus,number=id(b.invoiceNo);
      if([bySource(r.sourceNo),byAR(r.id),byNumber(number),byNumber(a.invoiceNo),byId(b.invoiceId)]
        .some(x=>x!==undefined&&x!==inv))return review;
      if(!agrees(a.invoiceStatus,state)||!agrees(a.invoiceNo,number)||(!number&&!blank(b.invoiceNo))||
        (!blank(b.hasInvoice)&&typeof b.hasInvoice!=='boolean'))return review;
      if(inv===undefined){
        if(number||b.invoiceId||state==='invoiced')return review;
        if(state==='no_invoice'||(!state&&b.sourceType==='daily-work'&&b.hasInvoice===false))
          return b.hasInvoice===true?review:'免開發票';
        return b.hasInvoice===false||state&&state!=='invoice_pending'?review:'未連結銷項';
      }
      // A matching source number can expose conflicts but cannot prove a link.
      if(!inv||inv.virtual||b.hasInvoice===false||!id(inv.id)||byId(inv.id)!==inv||
        !agrees(inv.invoiceId,inv.id)||!agrees(b.invoiceId,inv.id)||
        !(id(inv.billingId)||inv.sourceType==='billing')||
        !agrees(inv.billingId,r.billingId)||!agrees(inv.sourceId,r.billingId)||
        !agrees(inv.sourceType,'billing')||!agrees(inv.receivableId,r.id)||
        !agrees(inv.sourceNo,r.sourceNo)||!agrees(inv.customerId,r.customerId)||!agrees(inv.customer,r.customerId)||
        !agrees(inv.projectId,r.projectId)||!agrees(inv.project,r.projectId)||
        !(inv.type==='銷項'||inv.invoiceType==='output')||
        !agrees(inv.type,'銷項')||!agrees(inv.invoiceType,'output')||
        !agrees(inv.number,number)||!agrees(inv.invoiceNumber,number)||
        !consistentGross(b,inv,hasAdjustment(b,a))||inv.cancelled||inv.voided||inv.creditNoteId)
        return review;
      if(state==='invoice_pending'&&inv.status==='pending'&&!number)return '待開票';
      if(state==='invoiced'&&inv.status==='issued'&&number&&byNumber(number)===inv)
        return '已登錄發票號碼';
      return review;
    }
    return function lookup(row){
      const a=ar(row?.id),b=bill(row?.billingId),p=project(row?.projectId),c=customer(row?.customerId);
      if(!a||!b||!p||!c||(!id(a.billingId)&&!id(b.receivableId))||
        !agrees(a.billingId,b.id)||!agrees(b.receivableId,a.id)||!agrees(p.customer,c.id)||
        !agrees(a.sourceNo,row.sourceNo)||!agrees(b.number,row.sourceNo)||
        ![a,b].every(x=>agrees(x.customer,c.id)&&agrees(x.project,p.id)))
        return evidence(review,['other',unclear]);
      return evidence(status(b,a,row),missingReason(b,a,p,c,row));
    };
  }
  return Object.freeze({createLookup});
});
