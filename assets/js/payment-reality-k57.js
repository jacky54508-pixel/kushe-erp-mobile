/* K57: read-only expected payment vs verified receipt projection.
   No Store writes, no network, no automatic allocation and no history migration.
   Billing/AR IDs are the only permitted source joins. */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.KushePaymentReality = api;
})(typeof window !== 'undefined' ? window : null, function (root) {
  'use strict';

  const array = (data, key) => Array.isArray(data && data[key]) ? data[key] : [];
  const id = value => String(value == null ? '' : value).trim();
  const exactDate = value => {
    const text = String(value == null ? '' : value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return '';
    const date = new Date(text + 'T12:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text ? text : '';
  };
  const nonnegative = value => {
    if (value === '' || value === null || value === undefined || typeof value === 'boolean') return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
  };
  const firstAmount = (values) => {
    for (const value of values) {
      const amount = nonnegative(value);
      if (amount !== null) return amount;
    }
    return null;
  };
  const safe = text => String(text == null ? '' : text).replace(/[&<>"']/g, ch =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const money = value => value === null ? '待核對' :
    'NT$' + new Intl.NumberFormat('zh-TW',{maximumFractionDigits:0}).format(Math.round(value));
  const indexById = list => {
    const map = new Map();
    for (const row of list) {
      const key = id(row && row.id);
      if (!key) continue;
      const matched = map.get(key) || [];
      matched.push(row);
      map.set(key, matched);
    }
    return map;
  };
  const one = (map, key) => {
    const rows = map.get(id(key)) || [];
    return rows.length === 1 ? rows[0] : null;
  };
  const issueOnce = (issues, message) => { if (!issues.includes(message)) issues.push(message); };

  const ambiguousBill='原請款單不存在或不唯一',missingBill='沒有原請款單唯一來源';
  function linkBilling(ar, byBill, byAr) {
    const requested = id(ar.billingId);
    const direct = requested ? (byBill.get(requested) || []) : [];
    const reverse = (byAr.get(id(ar.id)) || []);
    if (requested) {
      if (direct.length !== 1) return { billing:null,issue:ambiguousBill };
      const billing = direct[0];
      if (id(billing.receivableId) && id(billing.receivableId) !== id(ar.id))
        return { billing:null, issue:'請款單與應收帳款相互指向不一致' };
      if (reverse.some(row=>id(row.id)!==requested))
        return { billing:null, issue:'同一應收指向多筆請款單' };
      return { billing };
    }
    if (reverse.length === 1) {
      // A unique reverse link is insufficient when the same bill ID is reused.
      if (one(byBill,reverse[0].id)!==reverse[0]) return {billing:null,issue:ambiguousBill};
      return {billing:reverse[0]};
    }
    return { billing:null, issue:reverse.length ? '同一應收對應多筆請款單' : missingBill };
  }

  // K61: business invoice/AR dates always win. A schedule is only a read-only,
  // unconfirmed forecast, including pre-cutoff issues and legacy project previews.
  function expectedDate(ar,billing,project,customer,cal){
    const actual=exactDate(ar.dueDate);
    const billed=exactDate(billing&&billing.dueDate);
    if(actual)return {date:actual,kind:'約定到期日',confirmed:true};
    if(billed)return {date:billed,kind:'原請款到期日',confirmed:true};
    const issued=exactDate((billing&&billing.date)||ar.date);
    if(!billing||!issued||!project||!customer||!cal)
      return {date:'',kind:'未設定',confirmed:false};
    try{
      if(typeof cal.propose==='function'){
        const estimate=cal.propose(project,customer,issued);
        if(estimate&&exactDate(estimate.billingDate)&&
           exactDate(estimate.expectedPaymentDate)&&
           estimate.billingDate>=issued&&estimate.expectedPaymentDate>=issued)
          return {
            date:estimate.expectedPaymentDate,kind:'建商週期預估',confirmed:false,
            cycleCutoffDate:estimate.billingDate,
            cycleNote:estimate.note||'僅供建商週期暫估，尚未核定',
            cycleProvisional:estimate.provisional===true
          };
        return {date:'',kind:'需人工確認',confirmed:false};
      }
      // Compatibility with older read-only calendar callers. No date guessing.
      const selected=cal.snapshot(project,customer,issued.slice(0,7))
        .filter(c=>c.billingDate===issued);
      if(selected.length===1&&exactDate(selected[0].expectedPaymentDate))
        return {date:selected[0].expectedPaymentDate,kind:'建商週期預估',
          confirmed:false,cycleCutoffDate:issued,cycleNote:'原設定請款批次暫估'};
    }catch(_){ /* Bad or unavailable schedule fails closed, never posts accounting. */ }
    return {date:'',kind:'需人工確認',confirmed:false};
  }

  function amountView(ar, billing, financial) {
    // Never display raw/stale amounts as authoritative when allowance audit fails.
    if (financial && financial.valid === false) return {amount:null,received:null,outstanding:null,
      retention:null,retentionReceived:null,retentionDue:null,valid:false};
    const effective = financial && financial.effective;
    const settlement = financial && financial.settlement;
    const useFinance = financial && financial.valid !== false;
    const amount = firstAmount([useFinance && effective && effective.receivable, ar.amount]);
    const received = firstAmount([useFinance && settlement && settlement.received, ar.received]);
    const retention = firstAmount([
      useFinance && effective && effective.retention,
      ar.retentionAmount, ar.retention, billing && billing.retentionAmount, billing && billing.retention
    ]);
    const retentionReceived = firstAmount([useFinance && settlement && settlement.retentionReceived,ar.retentionReceived,
      billing && billing.retentionReceived, retention === 0 ? 0 : undefined]);
    const outstanding = firstAmount([useFinance && settlement && settlement.outstanding,
      amount !== null && received !== null ? Math.max(0, amount-received) : undefined]);
    const retentionDue = firstAmount([useFinance && settlement && settlement.retentionOutstanding,
      ar.remainingRetention,
      retention !== null && retentionReceived !== null ? Math.max(0,retention-retentionReceived) : undefined]);
    const valid = (!financial || financial.valid !== false) && [amount,received,retention,retentionReceived,outstanding,retentionDue].every(x=>x!==null)
      && received <= amount && retentionReceived <= retention
      && Math.abs(amount - received - outstanding) < 0.02
      && Math.abs(retention - retentionReceived - retentionDue) < 0.02;
    return {amount,received,outstanding,retention,retentionReceived,retentionDue,valid};
  }

  // Match the existing Store settlement truth: historical carry-forward +
  // each receipt's cash and customer deductions. Bank credits are SEPARATE
  // from this total (fees, deductions and employee handovers are not deposits).
  function settlementEvidence(ar, receipts, displayedReceived) {
    const legacy=nonnegative(ar.legacyReceived === undefined ? 0 : ar.legacyReceived);
    if(legacy===null || displayedReceived===null) return {valid:false,reason:'已沖銷金額缺少可核對來源'};
    let total=legacy;
    for(const receipt of receipts) {
      const cash=firstAmount([receipt.cashAmount,receipt.amount]);
      const explicitCash=nonnegative(receipt.cashAmount);
      const ordinaryCash=nonnegative(receipt.amount);
      const declaredDeduction=nonnegative(receipt.deductionAmount);
      let itemDeductions=null;
      if(Array.isArray(receipt.deductions)) {
        itemDeductions=0;
        for(const row of receipt.deductions) {
          const value=nonnegative(row && row.amount);
          if(value===null) return {valid:false,reason:'收款扣款明細無法核對'};
          itemDeductions+=value;
        }
      }
      if(cash===null || explicitCash!==null && ordinaryCash!==null &&
         Math.abs(explicitCash-ordinaryCash)>0.02 ||
         declaredDeduction!==null && itemDeductions!==null &&
         Math.abs(declaredDeduction-itemDeductions)>0.02)
        return {valid:false,reason:'收款金額或扣款明細不一致'};
      const deduction=declaredDeduction === null ? itemDeductions === null ? 0 : itemDeductions : declaredDeduction;
      const calculated=cash+deduction;
      const recorded=nonnegative(receipt.settlementAmount);
      if(recorded!==null && Math.abs(recorded-calculated)>0.02)
        return {valid:false,reason:'收款明細的沖銷金額不一致'};
      total+=calculated;
    }
    return Math.abs(total-displayedReceived)<=0.02 ?
      {valid:true,total} :
      {valid:false,total,reason:'應收已沖銷總額與原收款明細不一致'};
  }

  // K72 checks the entire snapshot before allocating any verified credit.
  // The same transaction cannot belong to two ARs or two kinds of receipts.
  function ambiguousTransactions(transactions,receipts,retentions) {
    const ids=new Set(),owners=new Map(),ambiguous=new Set();
    function claim(txId,kind,receiptId) {
      const key=id(txId),owner=kind+':'+id(receiptId);
      if(!key)return;
      if(owners.has(key)&&owners.get(key)!==owner)ambiguous.add(key);
      owners.set(key,owner);
    }
    for(const tx of transactions){
      const key=id(tx?.id);
      if(!key)continue;
      if(ids.has(key))ambiguous.add(key);
      ids.add(key);
      if(id(tx.receiptId))claim(key,'current',tx.receiptId);
      if(id(tx.retentionReceiptId))claim(key,'retention',tx.retentionReceiptId);
      if(id(tx.sourceId)){
        if(['receipt','receivable_receipt'].includes(id(tx.sourceType)))claim(key,'current',tx.sourceId);
        if(id(tx.sourceType)==='retention_receipt')claim(key,'retention',tx.sourceId);
      }
    }
    for(const r of receipts){
      if(!r)continue;
      claim(r.bankTransactionId,'current',r.id);
      claim(r.handoverTransactionId,'current',r.id);
    }
    for(const r of retentions)if(r)claim(r.bankTransactionId,'retention',r.id);
    return ambiguous;
  }

  function cents(value) {
    if(typeof value!=='number' && !(typeof value==='string' && /^\d+(?:\.\d+)?$/.test(value.trim())))return null;
    const amount=nonnegative(value);
    if(amount===null)return null;
    const n=Math.round(amount*100);
    return Number.isSafeInteger(n) && Math.abs(amount-n/100)<1e-6 ? n : null;
  }
  function retentionMatches(ar,retentions,received) {
    let total=cents(ar.legacyRetentionReceived===undefined?0:ar.legacyRetentionReceived);
    if(total===null)return false;
    for(const r of retentions){
      const amount=cents(r.amount);
      if(amount===null || !Number.isSafeInteger(total+amount))return false;
      total+=amount;
    }
    return total===cents(received);
  }
  function receiptNet(r) {
    // Deductions reduce AR but do not contribute to cash or pay a bank fee.
    const cash=cents(r.cashAmount===undefined?r.amount:r.cashAmount);
    const fee=cents(r.fee===undefined?0:r.fee),payer=id(r.feePayer);
    if(cash===null || fee===null || (r.amount!==undefined && cents(r.amount)!==cash) ||
       (fee>0 && !['company','counterparty'].includes(payer)))return null;
    const net=cash-(payer==='company'?fee:0);
    if(net<0 || (r.netAmount!==undefined && cents(r.netAmount)!==net))return null;
    return {cash,fee,payer,net};
  }
  const bankIdWarning='銀行流水編號重複或對應多筆收款';
  const netWarning='收款金額、手續費與入帳淨額不一致';
  // Exact receipt IDs + one inward bank source are needed to describe money
  // as a verified bank credit. Uncashed cheque / employee cash are not cash in bank.
  function receiptBankCheck(receipts,transactions,kind,cheques=[],ambiguous,warnings=[]) {
    let credited=0,verified=0,unverified=0,pendingCheque=0;
    const seen=new Set();
    const current=kind==='current';
    if(!ambiguous)ambiguous=ambiguousTransactions(transactions,current?receipts:[],current?[]:receipts);
    const allowed=current ? ['receipt','receivable_receipt'] : ['retention_receipt'];
    for (const receipt of receipts) {
      const receiptId=id(receipt && receipt.id);
      if (!receiptId) { unverified++; continue; }
      if(ambiguous.has(id(receipt.bankTransactionId)) || ambiguous.has(id(receipt.handoverTransactionId)) ||
          (id(receipt.bankTransactionId) && id(receipt.handoverTransactionId) &&
           id(receipt.bankTransactionId)!==id(receipt.handoverTransactionId))){
        issueOnce(warnings,bankIdWarning);unverified++;continue;
      }
      // A cheque is not bank cash before an explicitly cleared ticket with a
      // matching receipt ID and transaction ID (legacy settled cheques have
      // no chequeId and remain governed by ordinary historical bank evidence).
      const chequeId=id(receipt.chequeId);
      if (chequeId) {
        const ticket=cheques.filter(x=>id(x && x.id)===chequeId);
        const row=ticket[0];
        const kindMatches=current ?
          row?.purpose===undefined && row?.schema!=='kushe-retention-cheque-v1' :
          row?.purpose==='retention' && row.schema==='kushe-retention-cheque-v1' &&
          id(row.retentionReceiptId)===receiptId && id(receipt.retentionReceiptId)===receiptId &&
          id(row.number) && id(row.number)===id(receipt.chequeNumber) &&
          cents(row.amount)>0 && cents(row.amount)===cents(receipt.amount);
        if (ticket.length!==1 || !kindMatches || row.status!=='cleared' ||
            id(row.receiptId)!==receiptId || !id(receipt.bankTransactionId) ||
            id(row.bankTransactionId)!==id(receipt.bankTransactionId)) {
          if(current)pendingCheque++;
          else unverified++;
          continue;
        }
      }
      const pendingCash=current && receipt.collectionType==='employee_cash' &&
        receipt.handoverStatus==='pending';
      const matches=transactions.filter(tx => {
        if(!tx)return false;
        const source=id(tx.sourceType);
        const direct=id(current ? tx.receiptId : tx.retentionReceiptId)===receiptId;
        const related=allowed.includes(source)&&id(tx.sourceId)===receiptId;
        return (direct || related) &&
          (!id(receipt.bankTransactionId) || id(tx.id)===id(receipt.bankTransactionId));
      });
      if(matches.some(tx=>ambiguous.has(id(tx.id)))){
        issueOnce(warnings,bankIdWarning);unverified++;continue;
      }
      // A pending cash handover legitimately carries a zero net and no bank
      // entry. Never mislabel it as an incorrect fee or a verified deposit.
      if(pendingCash&&!matches.length&&!id(receipt.bankTransactionId)&&
          !id(receipt.handoverTransactionId)&&cents(receipt.netAmount)===0){
        pendingCheque++;
        continue;
      }
      const expected=receiptNet(receipt);
      if(!expected){issueOnce(warnings,netWarning);unverified++;continue;}
      if (matches.length!==1 || !id(matches[0].id) || seen.has(id(matches[0].id))) {
        if (pendingCash) pendingCheque++;
        else unverified++;
        continue;
      }
      const tx=matches[0], source=id(tx.sourceType);
      // Conflicting source IDs, payment types or bank accounts invalidate a
      // bank match even if one alias happens to equal the requested receipt.
      const directId=id(current ? tx.receiptId : tx.retentionReceiptId);
      const otherKindId=id(current ? tx.retentionReceiptId : tx.receiptId);
      const receiptBank=id(receipt.handoverBankId || receipt.bankAccountId || receipt.bankId);
      const transactionBank=id(tx.bankAccountId || tx.bankId);
      const amounts=[tx.actualCredit,tx.amount,tx.netAmount].filter(x=>x!==undefined);
      if(amounts.some(value=>cents(value)!==expected.net) ||
         (tx.receiptAmount!==undefined && cents(tx.receiptAmount)!==expected.cash) ||
         (tx.fee!==undefined && cents(tx.fee)!==expected.fee) ||
         (expected.fee>0 && id(tx.feePayer) && id(tx.feePayer)!==expected.payer)){
        issueOnce(warnings,netWarning);unverified++;continue;
      }
      // Preserve the original evidence rule for legacy receipts without a net.
      const hasNet=receipt.netAmount!==undefined || (receipt.amount!==undefined && cents(receipt.fee)===0);
      const conflicting= !allowed.includes(source) ||
        id(tx.sourceId) && id(tx.sourceId)!==receiptId ||
        directId && directId!==receiptId ||
        otherKindId ||
        id(tx.receivableId) && id(tx.receivableId)!==id(receipt.receivableId) ||
        receiptBank && transactionBank && receiptBank!==transactionBank ||
        (current ? chequeId && id(tx.chequeId) && id(tx.chequeId)!==chequeId :
          id(tx.chequeId)!==chequeId || chequeId && id(tx.chequeNumber)!==id(receipt.chequeNumber));
      if (tx.direction!=='in' || !amounts.length || !hasNet || conflicting || pendingCash) {
        unverified++;
        continue;
      }
      if(!Number.isSafeInteger(credited+expected.net)){
        issueOnce(warnings,netWarning);unverified++;continue;
      }
      seen.add(id(tx.id));
      credited+=expected.net;verified++;
    }
    return {credited:credited/100,verified,unverified,pendingCheque,count:receipts.length,
      status:unverified ? '待核對' : pendingCheque ? '支票／代收未入帳' :
      receipts.length ? '銀行已核對' : '無銀行入帳來源'};
  }

  function project(data,cal= root && root.KushePaymentCalendar,options={}) {
    const bills=array(data,'billings'),ars=array(data,'receivables'),
      customers=indexById(array(data,'customers')),projects=indexById(array(data,'projects')),
      byBill=indexById(bills),byAr=new Map();
    for(const bill of bills){
      const key=id(bill.receivableId);
      if(key)byAr.set(key,(byAr.get(key)||[]).concat(bill));
    }
    const arByBill=new Map();
    for(const ar of ars)if(id(ar.billingId))arByBill.set(id(ar.billingId),(arByBill.get(id(ar.billingId))||0)+1);
    const receiptIds=indexById(array(data,'receipts')),
      retentionIds=indexById(array(data,'retentionReceipts')),
      arIds=indexById(ars),chequeIds=indexById(ars.flatMap(ar=>array(ar,'receivableCheques')));
    const transactions=array(data,'bankTransactions');
    const ambiguous=ambiguousTransactions(transactions,array(data,'receipts'),array(data,'retentionReceipts'));
    const financeService=options.financeForReceivable ||
      (root && root.KusheBillingAllowance && root.KusheBillingAllowance.forReceivable);
    const allowanceLedger=data && data.meta && data.meta.billingAllowances;
    const results=[];
    let missingIndex=0;
    for(const ar of ars){
      const issues=[];
      if(!id(ar && ar.id)) {
        // Unkeyed legacy AR remains visible as a *review* placeholder, never silently skipped.
        missingIndex++;
        results.push({id:'',billingId:'',sourceNo:'無原單編號（待核對 '+missingIndex+'）',
          customerId:'',projectId:'',customerName:'來源待核對',projectName:'來源待核對',
          billingDate:'',dueDate:'',dueKind:'未設定',dueConfirmed:false,
          amount:null,received:null,outstanding:null,retention:null,
          retentionReceived:null,retentionDue:null,bankCredit:0,bankStatus:'無銀行入帳來源',
          bankVerifiedCount:0,retentionCredit:0,retentionBankStatus:'無銀行入帳來源',
          status:'待核對',issues:['應收帳款缺少唯一 ID，不可自動連結原單'],
          receiptCount:0,actualOverdue:false,isEstimated:true});
        continue;
      }
      if((arIds.get(id(ar.id))||[]).length!==1)issueOnce(issues,'應收帳款 ID 重複');
      const linked=linkBilling(ar,byBill,byAr),billing=linked.billing;
      if(linked.issue)issueOnce(issues,linked.issue);
      if(id(billing && billing.id) && arByBill.get(id(billing.id))>1)
        issueOnce(issues,'同一請款單被多筆應收引用');
      if(billing && ar.customer && billing.customer && id(ar.customer)!==id(billing.customer))
        issueOnce(issues,'客戶來源不一致');
      if(billing && ar.project && billing.project && id(ar.project)!==id(billing.project))
        issueOnce(issues,'案場來源不一致');
      const projectId=id(ar.project || (billing && billing.project));
      const customerId=id(ar.customer || (billing && billing.customer));
      const projectRow=one(projects,projectId),customer=one(customers,customerId);
      if(!projectRow)issueOnce(issues,'案場不存在或不唯一');
      if(!customer)issueOnce(issues,'建設公司不存在或不唯一');
      if(projectRow && id(projectRow.customer) && id(projectRow.customer)!==customerId)
        issueOnce(issues,'案場與建設公司主檔不一致');
      let finance=null;
      if(typeof financeService==='function'){
        try {finance=financeService(id(ar.id),data);}
        catch(_){issueOnce(issues,'折讓試算服務異常');}
      } else if(Array.isArray(allowanceLedger) && allowanceLedger.length)
        issueOnce(issues,'折讓試算服務未載入');
      if(finance && finance.valid === false) issueOnce(issues,'折讓／收款來源待核對');
      const values=amountView(ar,billing,finance);
      if(!values.valid)issueOnce(issues,'本期或保留款金額待核對');
      const expected=expectedDate(ar,billing,projectRow,customer,cal);
      const receipts=array(data,'receipts').filter(x=>id(x.receivableId)===id(ar.id));
      const retentions=array(data,'retentionReceipts').filter(x=>id(x.receivableId)===id(ar.id));
      const uniqueReceipts=receipts.every(x=>id(x.id) &&
        (receiptIds.get(id(x.id))||[]).length===1);
      const uniqueRetentions=retentions.every(x=>id(x.id) &&
        (retentionIds.get(id(x.id))||[]).length===1);
      if(!uniqueReceipts || !uniqueRetentions)
        issueOnce(issues,'收款單編號不存在或不唯一');
      // Duplicated AR and receipt IDs cannot safely attribute even one bank credit.
      const arIdUnique=(arIds.get(id(ar.id))||[]).length===1;
      const blocked={credited:0,verified:0,unverified:1,pendingCheque:0,count:0,status:'待核對'};
      const warnings=[];
      if(values.retentionReceived!==null && !retentionMatches(ar,retentions,values.retentionReceived))
        warnings.push('保留款已收金額與歷史結轉及收款明細不一致');
      const cheques=array(ar,'receivableCheques');
      for(const row of cheques){
        if(row?.purpose!=='retention')continue;
        if(!one(chequeIds,row.id) || row.schema!=='kushe-retention-cheque-v1' ||
           !['pending','cancelled','cleared'].includes(row.status)){
          issueOnce(warnings,'保留款支票識別或狀態待核對');
          continue;
        }
        // Also check the reverse link: a missing receipt or duplicated credit
        // must not be mistaken for a historical cheque with no ticket.
        const expected=row.status==='cleared'?1:0;
        if(retentions.filter(r=>id(r.chequeId)===id(row.id)).length!==expected ||
           transactions.filter(t=>id(t?.chequeId)===id(row.id)).length!==expected)
          issueOnce(warnings,'保留款支票與收回紀錄或銀行流水不一致');
      }
      let bank=arIdUnique && uniqueReceipts ?
        receiptBankCheck(receipts,transactions,'current',cheques,ambiguous,warnings) :
        {...blocked,count:receipts.length};
      let retentionBank=arIdUnique && uniqueRetentions ?
        receiptBankCheck(retentions,transactions,'retention',cheques,ambiguous,warnings) :
        {...blocked,count:retentions.length};
      if(bank.unverified>0 || retentionBank.unverified>0)
        issueOnce(issues,'部分收款尚未與唯一銀行流水核對');
      if(warnings.length || (linked.issue && linked.issue!==missingBill)){
        // Keep contradictory rows out of the book-status shortcuts and totals,
        // including any partial credit accumulated before detecting the issue.
        issues.push(...warnings);
        bank={...blocked,count:receipts.length};
        retentionBank={...blocked,count:retentions.length};
      }
      const settlement=settlementEvidence(ar,receipts,values.received);
      if(!settlement.valid) issueOnce(issues,settlement.reason);
      if(values.received!==null && values.received>0 && bank.count===0)
        issueOnce(issues,'應收已沖銷但沒有可核對的收款來源');
      const status=issues.length ? '待核對' : values.outstanding>0 ?
        (values.received>0?'本期部分收款':'本期未收') : '本期已沖銷';
      results.push({
        id:id(ar.id),billingId:id(billing && billing.id),sourceNo:String(ar.sourceNo || (billing && billing.number) || ''),
        customerId,projectId,customerName:customer && customer.name || ar.customerName || billing && billing.customerName || '未設定客戶',
        projectName:projectRow && projectRow.name || ar.projectName || billing && billing.projectName || '未設定案場',
        billingDate:exactDate((billing && billing.date)||ar.date),dueDate:expected.date,dueKind:expected.kind,
        cycleCutoffDate:expected.cycleCutoffDate||'',
        cycleNote:expected.cycleNote||'',
        cycleProvisional:expected.cycleProvisional===true,
        dueConfirmed:expected.confirmed,amount:values.amount,received:values.received,
        outstanding:values.outstanding,retention:values.retention,
        retentionReceived:values.retentionReceived,retentionDue:values.retentionDue,
        bankCredit:bank.credited,bankStatus:bank.status,bankVerifiedCount:bank.verified,
        retentionCredit:retentionBank.credited,retentionBankStatus:retentionBank.status,
        status,issues,receiptCount:bank.count,
        actualOverdue:issues.length===0&&expected.confirmed&&values.outstanding>0&&
          Boolean(options.today && exactDate(options.today) && expected.date<options.today),
        isEstimated:!expected.confirmed
      });
    }
    return results.sort((a,b)=>String(a.customerName).localeCompare(String(b.customerName),'zh-Hant')||
      String(a.projectName).localeCompare(String(b.projectName),'zh-Hant')||
      String(b.billingDate).localeCompare(String(a.billingDate))||a.id.localeCompare(b.id));
  }

  function groupRows(rows) {
    const groups=new Map();
    for(const row of rows){
      // Distinct ids avoid guessing that homonymous jobs share financial sources.
      const key=JSON.stringify([row.customerId,row.projectId]);
      let group=groups.get(key);
      if(!group) {group={customerId:row.customerId,projectId:row.projectId,
        customerName:row.customerName,projectName:row.projectName,rows:[]};groups.set(key,group);}
      group.rows.push(row);
    }
    return [...groups.values()];
  }

  function markup(data,cal,options={}) {
    const rows=project(data,cal,options),groups=groupRows(rows);
    const record=row=>{
      const caution=row.issues.length ? '<p class="k57-caution" role="note">'+safe(row.issues.join('；'))+'</p>' : '';
      const due=row.dueDate ? safe(row.dueDate)+'（'+safe(row.dueKind)+'）' : '待設定／待核對';
      const origin=safe(row.sourceNo||row.billingId||row.id);
      const cycleInfo=row.cycleCutoffDate ?
        '<div><dt>建議請款批次</dt><dd>'+safe(row.cycleCutoffDate)+
        (row.cycleProvisional?'（案場尚未確認沿用）':'（待確認歸屬）')+'</dd></div>' : '';
      const cycleNotice=row.cycleNote ?
        '<p class="k57-caution" role="note">'+safe(row.cycleNote)+'</p>' : '';
      return '<article class="k57-record" data-k57-ar="'+safe(row.id)+'">'+
       '<div class="k57-record-head"><strong>'+origin+'</strong><span class="k57-status" data-status="'+
         (row.status==='待核對'?'review':row.status==='本期已沖銷'?'done':'open')+'">'+safe(row.status)+'</span></div>'+
       '<dl class="k57-facts">'+
        '<div><dt>請款日</dt><dd>'+safe(row.billingDate||'—')+'</dd></div>'+
        '<div><dt>放款日期</dt><dd>'+due+'</dd></div>'+
        cycleInfo+
        '<div><dt>本期應收</dt><dd>'+money(row.amount)+'</dd></div>'+
        '<div><dt>本期已沖銷</dt><dd>'+money(row.received)+'</dd></div>'+
        '<div><dt>本期未收</dt><dd>'+money(row.outstanding)+'</dd></div>'+
        '<div><dt>保留款待收</dt><dd>'+money(row.retentionDue)+'</dd></div>'+
        '<div><dt>銀行核對入帳</dt><dd>'+money(row.bankCredit)+'（'+safe(row.bankStatus)+'）</dd></div>'+
        '<div><dt>保留款銀行入帳</dt><dd>'+money(row.retentionCredit)+'（'+safe(row.retentionBankStatus)+'）</dd></div>'+
       '</dl>'+cycleNotice+caution+'</article>';
    };
    return '<section class="k57-panel commission-panel" aria-label="建商預計放款與實際收款唯讀對照">'+
      '<header><h2>建商放款與實際收款對照</h2>'+
      '<p>以原請款單、應收及唯一收款／銀行來源核對。預計放款不等於實際入帳；未兌現支票不視為銀行入帳。</p></header>'+
      (groups.length ? groups.map(group=>'<details class="k57-project-group">'+
        '<summary><strong>'+safe(group.customerName)+'｜'+safe(group.projectName)+'</strong>'+
        '<span>'+group.rows.length+' 張應收原單</span></summary>'+
        '<div class="k57-records">'+group.rows.map(record).join('')+'</div></details>').join('')
        : '<p class="k57-empty">尚無應收帳款；請款週期提醒仍可於上方行事曆查看。</p>')+
      '<footer><p>各筆原單分別列示，不做跨月收款合併或自動沖銷。遇到資料來源歧義顯示「待核對」，不調整原帳。</p>'+
      '<button class="commission-secondary" type="button" data-k57-ar-open>前往應收帳款查核</button></footer></section>';
  }

  function mount(host,data,options={}) {
    if(!host || !host.querySelector) return;
    const previous=host.querySelector(':scope > .k57-panel');
    if(previous)previous.remove();
    const document=host.ownerDocument;
    const holder=document.createElement('div');
    const cal=options.calendar || root && root.KushePaymentCalendar;
    holder.innerHTML=markup(data,cal,{...options,today:options.today || ''});
    const panel=holder.firstElementChild;
    if(!panel)return;
    const calendarNode=host.querySelector(':scope > .k50-calendar-panel');
    if(calendarNode)calendarNode.insertAdjacentElement('afterend',panel);
    else host.appendChild(panel);
    const navigate=panel.querySelector('[data-k57-ar-open]');
    if(navigate)navigate.addEventListener('click',()=>root && root.KushePhase1 && root.KushePhase1.navigate &&
      root.KushePhase1.navigate('receivables'));
  }
  return Object.freeze({project,groupRows,markup,mount,receiptBankCheck});
});
