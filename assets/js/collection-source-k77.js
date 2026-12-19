/* K77: one read-only disclosure for a K57 verified AR and its original bill.
   Never join by visible customer/project names, dates, or document numbers. */
(function(root,factory){
  'use strict';
  const api=factory(root);
  if(typeof module==='object'&&module.exports)module.exports={createLookup:api.createLookup};
  if(root)root.KusheCollectionSourceK77=Object.freeze({createActions:api.createActions});
})(typeof window==='undefined'?null:window,function(root){
  'use strict';
  const id=v=>typeof v==='string'?v.trim():Number.isSafeInteger(v)?String(v):'';
  const list=v=>Array.isArray(v)?v:[];
  const agrees=(v,key)=>v==null||v===''||Boolean(key&&id(v)===key);
  const number=new Intl.NumberFormat('zh-TW',{maximumFractionDigits:2});
  function amount(v){
    if(typeof v==='string'&&/^\d+(?:\.\d+)?$/.test(v.trim()))v=Number(v);
    return Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*100))?v:null;
  }
  const money=v=>amount(v)===null?'待核對':'NT$'+number.format(amount(v));
  function unique(rows,field='id'){
    const map=new Map();
    for(const row of list(rows)){
      const k=id(row?.[field]);
      if(k)map.set(k,map.has(k)?null:row);
    }
    return map;
  }

  // K57 owns all accounting, including allowances, payments and bank checks.
  // Reject extra reverse links, even if one forward link looks correct.
  function createLookup(data,rows){
    const ar=unique(data.receivables),bill=unique(data.billings),source=unique(rows);
    const reverseAr=unique(data.receivables,'billingId'),reverseBill=unique(data.billings,'receivableId');
    const receipts=new Map(),blocked=new Set(),receiptIds=new Map();
    for(const [kind,records] of [['current',data.receipts],['retention',data.retentionReceipts]]){
      for(const rec of list(records)){
        const key=id(rec?.receivableId),b=id(rec?.billingId),rid=id(rec?.id);
        const other=receiptIds.get(rid);
        if(!rid||other||!agrees(rec?.retentionReceiptId,kind==='retention'?rid:'')){
          blocked.add(key);
          if(other)blocked.add(other.key);
        }
        receiptIds.set(rid,{key});
        if(b){
          const owner=id(bill.get(b)?.receivableId)||id(reverseAr.get(b)?.id);
          if(key!==owner){blocked.add(key);blocked.add(owner);}
        }
        if(!receipts.has(key))receipts.set(key,[]);
        receipts.get(key).push({kind,rec});
      }
    }
    return function lookup(key){
      const r=source.get(key),a=ar.get(key),bid=id(r?.billingId),b=bill.get(bid);
      if(!a||!b||blocked.has(key)||!id(r.customerId)||!id(r.projectId)||
        !Array.isArray(r.issues)||r.issues.length||
        !['本期未收','本期部分收款','本期已沖銷'].includes(r.status)||
        ![r.amount,r.received,r.outstanding,r.retention,r.retentionReceived,r.retentionDue]
          .every(v=>typeof v==='number'&&amount(v)!==null))return null;
      if(!(id(a.billingId)||id(b.receivableId))||
         !agrees(a.billingId,bid)||!agrees(b.receivableId,key)||
         (reverseAr.has(bid)&&reverseAr.get(bid)!==a)||
         (reverseBill.has(key)&&reverseBill.get(key)!==b)||
         !agrees(a.sourceNo,id(r.sourceNo))||!agrees(b.number,id(r.sourceNo)))return null;
      const history=receipts.get(key)||[];
      const belongs=x=>agrees(x.customer,r.customerId)&&agrees(x.customerId,r.customerId)&&
        agrees(x.project,r.projectId)&&agrees(x.projectId,r.projectId);
      if(!belongs(a)||!belongs(b)||history.some(({rec})=>!belongs(rec)||!agrees(rec.billingId,bid))||
         history.filter(x=>x.kind==='current').length!==r.receiptCount)return null;
      return {row:r,bill:b,ar:a,history};
    };
  }

  function principal(){
    const gate=root?.KusheAuthGate,ctx=gate?.companyContext?.();
    if(!ctx?.companyId||!ctx.userId||ctx.status!=='active'||!ctx.shadowVerified||
      gate.user?.()?.id!==ctx.userId||
      !['dashboard','billings','receivables','banks'].every(k=>gate.canView?.(k)===true))return '';
    return JSON.stringify([ctx.companyId,ctx.userId,ctx.role]);
  }
  function node(tag,cls,text){
    const el=root.document.createElement(tag);
    if(cls)el.className=cls;
    if(text!==undefined)el.textContent=text;
    return el;
  }
  function pair(parent,title,value,cls=''){
    const line=node('div','k77-pair '+cls);
    line.append(node('span','',title),node('strong','',value));
    parent.append(line);
  }
  function documentLines(body,bill){
    const lines=list(root.KuSheERPStore.billingDocumentLines?.(bill)??bill.lines);
    const section=node('details','k77-lines');
    section.append(node('summary','','原請款單明細（'+lines.length+' 項）'));
    for(const line of lines){
      const label=[id(line?.house||line?.unitName||line?.building),
        id(line?.item||line?.name||line?.description)||'項目待核對'].filter(Boolean).join(' · ');
      const qty=amount(line?.qty??line?.quantity),price=amount(line?.price??line?.unitPrice);
      const rate=qty!==null&&price!==null?'　'+qty+id(line.unit)+' × NT$'+price:'';
      pair(section,label+rate,money(line?.subtotal??line?.amount));
    }
    if(!lines.length)section.append(node('p','k77-note','原單未提供可核對的項目明細。'));
    body.append(section);
  }
  function receiptHistory(body,source){
    const {history,ar}=source;
    body.append(node('h3','','收款紀錄'));
    if(!history.length)body.append(node('p','k77-note','尚無可核對的分筆收款紀錄。'));
    for(const [label,value] of [['本期歷史結轉',ar.legacyReceived],['保留款歷史結轉',ar.legacyRetentionReceived]]){
      if(amount(value)>0)pair(body,label,money(value));
    }
    for(const {kind,rec} of history){
      const current=kind==='current';
      const title=[id(rec.date)||'日期待核對',current?'本期收款':'保留款收回',
        rec.collectionType==='employee_cash'?'員工代收':id(rec.paymentMethod)].filter(Boolean).join(' · ');
      pair(body,title,money(current?rec.cashAmount??rec.amount:rec.amount),'k77-receipt-'+kind);
      if(current){
        if(amount(rec.deductionAmount)>0)pair(body,'客戶扣款',money(rec.deductionAmount));
        else if(rec.deductionAmount==null)for(const d of list(rec.deductions))pair(body,'客戶扣款',money(d?.amount));
      }
      if(amount(rec.fee)>0)pair(body,'手續費',money(rec.fee));
    }
    body.append(node('p','k77-note','已收為帳列沖銷金額，可能含扣款或歷史結轉。實際入帳以銀行流水為準。'));
  }
  function build(source,reason,kind){
    const {row:r,bill}=source;
    const dialog=node('dialog','k77-dialog');
    dialog.setAttribute('aria-labelledby','k77-title');
    const head=node('div','k77-head'),title=node('h2','','請款與應收明細');
    title.id='k77-title';
    const close=node('button','k77-close','關閉');
    close.type='button';
    close.autofocus=true;
    close.addEventListener('click',()=>dialog.close());
    head.append(title,node('span','k77-tag','唯讀'),close);
    const body=node('div','k77-body');
    const name=node('div','k77-name',r.customerName);
    body.append(name,node('div','k77-project',r.projectName));
    const totals=node('div','k77-totals');
    pair(totals,'本期應收',money(r.amount));
    pair(totals,'帳列已收',money(r.received));
    pair(totals,'本期未收',money(r.outstanding));
    body.append(totals);
    if(r.retention>0){
      const held=node('div','k77-held');
      pair(held,'保留款原額',money(r.retention));
      pair(held,'已收回',money(r.retentionReceived));
      pair(held,'待收回',money(r.retentionDue));
      body.append(held);
    }
    body.append(node('h3','','原請款單'));
    pair(body,'請款單號',id(bill.number)||id(r.sourceNo)||'單號待核對');
    pair(body,'請款日期',id(bill.date)||'日期待核對');
    if(amount(bill.grossTotal)!==null)pair(body,'原單總額（含保留款）',money(bill.grossTotal));
    if(r.dueDate||r.outstanding>0)
      pair(body,r.dueConfirmed?'本期約定到期日':'本期預估放款日',r.dueDate||'待補日期依據');
    if(kind==='retention'){
      body.append(node('p','k77-reason','保留款返還日請另依合約與驗收條件核對。'));
    }else{
      const note=reason||r.cycleNote||(!r.dueDate?'請核對原單與建商放款週期。':
        r.dueConfirmed?'請按約定日期核對收款。':'依放款週期推估，尚待建商確認。');
      body.append(node('p','k77-reason',note));
    }
    documentLines(body,bill);
    receiptHistory(body,source);
    dialog.append(head,body);
    return dialog;
  }

  // The dashboard replaces its nodes every ten seconds. Retain the opener's
  // identity in memory only. A new snapshot or session invalidates the view.
  const targets=new WeakMap();
  function show(button,source,reason,kind,valid){
    const doc=button.ownerDocument,host=button.closest('#dashboard'),shell=host?.closest('#appShell');
    if(!shell||!button.isConnected||button.closest('[hidden]')||!valid()||
       doc.querySelector('dialog.k77-dialog[open]'))return;
    const dialog=build(source,reason,kind),key=targets.get(button);
    const frame=button.closest('.page-frame'),top=frame?.scrollTop;
    const find=()=>[...host.querySelectorAll('button.k77-action')]
      .find(b=>targets.get(b)===key&&b.getClientRects().length);
    const check=()=>{
      if(!valid()||shell.hidden||host.hidden||!find())dialog.close();
    };
    const observer=new root.MutationObserver(check);
    observer.observe(shell,{attributes:true,attributeFilter:['hidden']});
    observer.observe(host,{attributes:true,attributeFilter:['hidden'],childList:true,subtree:true});
    root.addEventListener('kushe:data-updated',check);
    dialog.addEventListener('close',()=>{
      observer.disconnect();
      root.removeEventListener('kushe:data-updated',check);
      dialog.remove();
      if(!valid()||host.hidden||shell.hidden)return;
      const origin=find();
      if(origin){
        origin.focus({preventScroll:true});
        if(frame)frame.scrollTop=top;
      }
    },{once:true});
    doc.body.append(dialog);
    dialog.showModal();
  }
  function createActions(data,rows){
    const owner=principal();
    if(!owner||!root.HTMLDialogElement?.prototype.showModal||
       !Object.isFrozen(data)||root.KuSheERPStore?.getState?.()!==data)return null;
    const valid=()=>root.KuSheERPStore?.getState?.()===data&&principal()===owner;
    const lookup=createLookup(data,rows);
    return function attach(target,item,kind){
      if(!target||!item?.id)return;
      const source=lookup(item.id);
      if(!source){
        target.append(node('span','k77-unavailable','原單關聯待核對，暫不開啟。'));
        return;
      }
      const button=node('button','k77-action','查看請款與應收');
      button.type='button';
      button.setAttribute('aria-haspopup','dialog');
      const r=source.row;
      button.setAttribute('aria-label','查看請款與應收，'+r.projectName+' '+r.sourceNo);
      targets.set(button,JSON.stringify([kind,r.id,r.billingId]));
      button.addEventListener('click',()=>show(button,source,item.reason,kind,valid));
      target.append(button);
    };
  }
  return {createLookup,createActions};
});
