(function(){
  'use strict';
  const number=(value)=>{const parsed=Number(value);return Number.isFinite(parsed)?parsed:0};
  const text=(value)=>String(value??'').trim();
  const safeFile=(value)=>text(value).replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/g,'');
  const taipeiDate=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Taipei'});
  function buildView(settlement,state){
    if(!settlement || !Array.isArray(settlement.allocations) || !settlement.allocations.length)return null;
    const total=settlement.amount;
    if(!Number.isSafeInteger(total) || total<=0 ||
       settlement.allocations.some(row=>!Number.isSafeInteger(row?.amount)||row.amount<=0) ||
       settlement.allocations.reduce((sum,row)=>sum+row.amount,0)!==total)return null;
    const id=text(settlement.id);
    // Only version 2 carries verified house allocations and transfer evidence.
    // Never downgrade a damaged current statement to a principal-only original.
    const version=Number(settlement.allocationVersion??1);
    let transfer;
    if(version===2){
      const matches=(state?.bankTransactions||[]).filter(tx=>tx && (
        tx.id===settlement.bankTransactionId || tx.commissionSettlementId===id ||
        tx.sourceType==='project_commission_settlement' && tx.sourceId===id));
      const tx=matches[0];
      if(!id || matches.length!==1 ||
         window.KuSheERPStore?.payrollTransferIssue?.(settlement,tx,'commission')!=='')return null;
      transfer={fee:tx.fee,feePayer:tx.feePayer,employeeNetAmount:tx.employeeNetAmount,actualDebit:tx.actualDebit};
    }else if(version!==1 || settlement.selectionKeys || settlement.allocations.some(row=>row.allocationKey))return null;
    const employeeId=text(settlement.employeeId||settlement.employee),projectId=text(settlement.projectId||settlement.project),bankId=text(settlement.bankAccountId||settlement.bankId);
    const employee=(state?.employees||[]).find((row)=>text(row.id)===employeeId)||{},project=(state?.projects||[]).find((row)=>text(row.id)===projectId)||{},bank=(state?.banks||[]).find((row)=>text(row.id)===bankId)||{};
    const mappedAllocations=settlement.allocations.map((row)=>({
      date:text(row.date),
      house:text(row.house)||'未指定戶別',
      untaxedAmount:Math.max(0,number(row.untaxedAmount)),
      amount:row.amount
    })),allocations=window.KusheDisplaySort?.sortByHouse?window.KusheDisplaySort.sortByHouse(mappedAllocations,(row)=>row.house):mappedAllocations;
    return {
      title:'案場抽成結算單',
      companyName:'酷舍企業有限公司',
      employeeName:text(settlement.employeeName||employee.name)||'—',
      projectName:text(settlement.projectName||project.name)||'—',
      settlementDate:text(settlement.date)||'—',
      generatedDate:taipeiDate(),
      allocations,
      total,
      transfer,
      bankName:text(bank.name||bank.bank||bank.account)||'—',
      paymentMethod:text(settlement.paymentMethod)||'銀行轉帳',
      note:text(settlement.note),
      fileName:`${safeFile(`酷舍_案場抽成結算單_${text(settlement.employeeName||employee.name)||'員工'}_${text(settlement.projectName||project.name)||'案場'}_${text(settlement.date)||taipeiDate()}${id?'_'+id:''}`)}.pdf`
    };
  }
  function openView(settlement,state,autoPrint){
    const view=buildView(settlement,state);
    if(!view)return window.KushePhase1?.toast('結算單待核對，請確認各戶明細、結算總額與銀行流水後再列印。');
    const payload=encodeURIComponent(btoa(unescape(encodeURIComponent(JSON.stringify(view)))));
    const url=new URL(`commission-settlement-print.html?v=k81-6r-settlement-20261223-1&print=${autoPrint?'1':'0'}`,location.href);
    url.hash=payload;location.assign(url.href);
  }
  window.KusheCommissionSettlementPrint={open(settlement,state){openView(settlement,state,false)},export(settlement,state){openView(settlement,state,true)},buildView};
}());
