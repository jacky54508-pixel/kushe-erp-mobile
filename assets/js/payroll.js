(function () {
  'use strict';
  function committedPresentationWarning(error){
    const result=store.getLastStoreTransactionResult?.();
    try{if(result?.status==='COMMITTED_WITH_NOTIFICATION_WARNING'&&window.KusheRecovery?.showResult){window.KusheRecovery.showResult(result);return}}catch(_){}
    try{window.KushePhase1?.toast('資料已儲存，但畫面更新異常；請重新整理，請勿重送。')}catch(_){}
  }
  const store=window.KuSheERPStore,$=(selector,root=document)=>root.querySelector(selector),$$=(selector,root=document)=>Array.from(root.querySelectorAll(selector));
  const esc=(value)=>String(value??'').replace(/[&<>"']/g,(char)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const businessDateFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'});
  const today=(date=new Date())=>{const parts=Object.fromEntries(businessDateFormatter.formatToParts(date).map((part)=>[part.type,part.value]));return `${parts.year}-${parts.month}-${parts.day}`};
  const money=(value)=>`$${new Intl.NumberFormat('zh-TW',{maximumFractionDigits:0}).format(Math.round(store.num(value)))}`;
  let active=false,ready=false,expanded='';
  let pendingNavigationTarget=null,activationToken=0,navigationFrame=null;
  const bankName=(id,state)=>state.banks.find((row)=>row.id===id)?.name||'未指定';
  function closeModal(){document.querySelector('.erp-detail-overlay')?.remove()}
  function groups(){return store.monthlyPayrollGroups()}
  function groupFor(reference){return groups().find((group)=>group.key===reference||group.recordIds.some((id)=>String(id)===String(reference)))}
  function performanceMap(month){return new Map((store.employeePerformanceSummary?.(month)||[]).map((row)=>[String(row.employeeId),row]))}
  const needsSourceReview=group=>Boolean(group.commissionReviews?.length||group.attendanceReviews?.length);
  const sourceWarning=group=>group.paymentEvidenceIssue?'付款待核對':group.attendanceReviews?.length?'出勤待核對':'抽成待核對';
  const payableFigure=(group,value)=>group.paymentEvidenceIssue?'待核對':money(value);
  const salaryFigure=(group,value)=>needsSourceReview(group)?'待核對':money(value);
  function sourceReviewMarkup(group){
    const evidence=group.paymentEvidenceIssue
      ? `<section class="payroll-transfer-review" data-payroll-evidence-review role="status"><h3>付款待核對</h3><p>${esc(group.paymentEvidenceIssue)}</p><p>原紀錄保留。核對前暫停付款、調整、刪除及輸出薪資單。</p></section>`
      : '';
    if(!needsSourceReview(group))return evidence;
    const work=group.attendanceReviews||[],commissions=group.commissionReviews||[];
    const items=[...work,...commissions].map(row=>{
      const isWork=row.attendanceId!==undefined;
      const source=group.sources.find(item=>item.review===row);
      const project=store.getState().projects?.find(item=>String(item.id)===row.projectId)?.name||row.projectName||source?.projectName;
      const kind=isWork?'出勤':row.sourceType==='daily-log'?'每日施工抽成':'請款單 '+(row.billingNumber||row.billingId||'待核對');
      const label=[row.date||source?.date||row.month,project,kind,source?.content].filter(Boolean).join(' · ');
      return `<li ${isWork?'data-attendance-id':'data-commission-id'}="${esc(row.attendanceId??row.commissionId)}">${esc(label)} <b>${money(row.amount)}</b></li>`;
    });
    const title=work.length?(commissions.length?'出勤及抽成來源待核對':'出勤重複或人員不符，待核對'):commissions.some(row=>row.sourceType==='daily-log')?'施工抽成重複或人員不符，待核對':'同來源抽成重複，待核對';
    return evidence+`<section class="project-settlement-blockers" data-commission-review><h3>${title}</h3><p>以下保留每筆原始金額。請核對施工、請款與已付款紀錄。</p><ol style="padding-inline-start:1.5em;white-space:normal;overflow-wrap:anywhere">${items.join('')}</ol></section>`;
  }
  // Keep the Store plan intact. Disputed sources are shown separately from commissions waiting for release.
  function displayPlan(plan){
    if(!plan.locked?.some(row=>row.sourceConflict))return plan;
    const locked=plan.locked.filter(row=>!row.sourceConflict);
    return {...plan,locked,lockedCommission:Math.round(locked.reduce((sum,row)=>sum+Math.max(0,store.num(row.amount)),0))};
  }
  function releaseRowsFor(group){
    return (store.commissionReleasePool?.()||[]).filter((row)=>String(row.employeeId||'')===String(group.employeeId||'')&&String(row.month||'')===String(group.month||''));
  }
  function payrollInsight(group,performanceByEmployee){
    const performance=performanceByEmployee.get(String(group.employeeId||''))||{performance:0,days:0,projectCount:0},plan=displayPlan(store.salaryPaymentPlan(group.key,[]));
    const releaseRows=releaseRowsFor(group),unlockedRows=releaseRows.filter((row)=>row.unlocked&&!row.settled),lockedRows=releaseRows.filter((row)=>!row.unlocked&&!row.settled),settledRows=releaseRows.filter((row)=>row.settled);
    return {
      performance:store.num(performance.performance),
      performanceDays:store.num(performance.days),
      performanceProjects:store.num(performance.projectCount),
      dayWagePayable:store.num(plan.baseOutstanding),
      unlockedCommission:store.num(plan.availableCommission),
      lockedCommission:store.num(plan.lockedCommission),
      settledCommission:store.num(plan.settledCommission),
      currentPayable:store.num(plan.currentPayable),
      paymentBlocked:Boolean(group.paymentEvidenceIssue)||!plan.allowed,
      paymentBlockers:plan.blockers||[],
      paymentEvidenceIssue:group.paymentEvidenceIssue,
      releaseRows,unlockedRows,lockedRows,settledRows
    };
  }
  function releaseStatusClass(row){return row.sourceConflict?'is-warning':row.settled?'settled':row.unlocked?'is-success':row.releaseStatus==='部分收款'?'partial':'is-warning'}
  function releaseStatusLabel(row){return row.sourceConflict?(row.settled?'已發 · 待核對':row.releaseStatus||'抽成來源待核對'):row.settled?'已發':row.releaseStatus||(row.unlocked?'可發':'付款條件待核對')}
  function releaseTermsLabel(row){
    const due=row.agreedDueDate||row.paymentTerms?.agreedDueDate;
    const terms=typeof row.paymentTerms==='string'?row.paymentTerms:row.paymentTerms?.paymentTerms||'';
    return [due?'約定付款日 '+due:'',terms].filter(Boolean).join(' · ');
  }
  function lockedCommissionReason(insight){
    const rows=insight?.lockedRows||[],reasons=[...new Set(rows.map(row=>String(row.releaseStatus||'付款條件待核對')))];
    return reasons.length?reasons.join('；'):'尚未符合已確認的付款約定';
  }
  function releaseSourceLabel(row){
    const customer=row.customerName||'—',project=row.projectName||'—',house=row.house||'未指定戶別',billing=(row.billingNumbers||[]).join('、');
    return {customer,project,house,billing:billing||'—'};
  }
  function releaseDisplayRows(insight){
    // Keep each source visible, but do not label a disputed allocation as paid or available.
    const rows=(insight?.releaseRows||[]).map(row=>insight.paymentEvidenceIssue
      ? {...row,sourceConflict:true,settled:false,releaseStatus:'付款待核對'} : row);
    if(!window.KusheDisplaySort)return rows;
    return rows.map((row,originalIndex)=>({row,originalIndex,source:releaseSourceLabel(row)})).sort((a,b)=>
      window.KusheDisplaySort.compareText(a.source.customer,b.source.customer)||
      window.KusheDisplaySort.compareText(a.source.project,b.source.project)||
      window.KusheDisplaySort.compareHouse(a.source.house,b.source.house)||
      a.originalIndex-b.originalIndex
    ).map((entry)=>entry.row);
  }
  function releaseTable(group,insight){
    const rows=releaseDisplayRows(insight);if(!rows.length)return '<p class="receipt-history-empty">目前沒有抽成來源。</p>';
    return `<div class="payroll-release-wrap"><table class="payroll-release-table"><thead><tr><th>建設公司</th><th>案場</th><th>戶別</th><th>請款單</th><th class="num">業績／抽成基數</th><th class="num">抽成</th><th>約定／發放狀態</th></tr></thead><tbody>${rows.map((row)=>{const source=releaseSourceLabel(row);return `<tr><td>${esc(source.customer)}</td><td>${esc(source.project)}</td><td>${esc(source.house)}</td><td>${esc(source.billing)}</td><td class="num">${money(row.untaxedAmount)}${row.commissionPolicy==='discounted-pretax-v1'?'<small class="payroll-release-note">新約定抽成基數</small>':''}</td><td class="num"><b>${money(row.amount)}</b></td><td><span class="commission-status ${releaseStatusClass(row)}">${esc(releaseStatusLabel(row))}</span>${releaseTermsLabel(row)?`<small class="payroll-release-note">${esc(releaseTermsLabel(row))}</small>`:''}${!row.sourceConflict&&!row.unlocked&&!row.settled?`<small class="payroll-release-note">${esc(row.releaseStatus||'付款條件待核對')}</small>`:''}</td></tr>`}).join('')}</tbody></table></div>`;
  }
  function releaseMobileCards(insight){
    const rows=releaseDisplayRows(insight);if(!rows.length)return '<p class="receipt-history-empty">目前沒有抽成來源。</p>';
    return '<div class="payroll-release-mobile-list">'+rows.map((row)=>{const source=releaseSourceLabel(row);return '<article class="payroll-release-mobile-card">'+payrollMobileFields([['建設公司',esc(source.customer)],['案場',esc(source.project)],['戶別',esc(source.house)],['請款單',esc(source.billing)],[row.commissionPolicy==='discounted-pretax-v1'?'抽成基數':'業績',money(row.untaxedAmount)],['抽成',money(row.amount)]])+'<footer><span class="commission-status '+releaseStatusClass(row)+'">'+esc(releaseStatusLabel(row))+'</span>'+(releaseTermsLabel(row)?'<small>'+esc(releaseTermsLabel(row))+'</small>':'')+(row.sourceConflict||row.unlocked||row.settled?'':'<small>'+esc(row.releaseStatus||'付款條件待核對')+'</small>')+'</footer></article>'}).join('')+'</div>';
  }
  const adjustmentAdditions=[['manualFuel','額外油資'],['meal','餐費'],['overtime','加班'],['bonus','獎金'],['allowance','其他津貼'],['other','其他加項']],adjustmentDeductions=[['advance','預支'],['laborInsurance','勞健保'],['incomeTax','所得稅'],['deduction','其他扣項']];
  const adjustmentDescriptions={other:['otherNote','其他加項說明','例如：日期／案場／補貼或代墊原因'],deduction:['deductionNote','其他扣項說明','例如：日期／案場／預支沖抵或扣款原因']};
  function adjustmentInputs(fields,group){
    // P29-4: keep the existing monetary/note names and writer; notes are next to their amount.
    return fields.map(([name,label])=>{
      const description=adjustmentDescriptions[name],amount=`<label class="payroll-adjustment-field"><span>${label}</span><span class="payroll-adjustment-money"><i aria-hidden="true">$</i><input name="${name}" aria-label="${label}" type="number" inputmode="numeric" min="0" step="1" value="${store.num(group[name])}"></span></label>`;
      return description?`<div class="payroll-inline-note-row">${amount}<label class="payroll-inline-note"><span>${description[1]} <small>選填</small></span><textarea name="${description[0]}" aria-label="${description[1]}" rows="2" placeholder="${description[2]}">${esc(group[description[0]]||'')}</textarea></label></div>`:amount;
    }).join('');
  }
  function projectCommissionBasisRows(group){
    const state=store.getState(),logs=(state.dailyLogs||[]).filter((log)=>String(log.employee||'')===String(group.employeeId||'')&&String(log.date||'').slice(0,7)===String(group.month||'')),map=new Map();
    logs.forEach((log)=>{const projectId=String(log.project||'');if(!projectId)return;const project=state.projects.find((row)=>String(row.id)===projectId),entry=map.get(projectId)||{projectId,projectName:project?.name||log.projectName||'—',commission:0,bases:new Set()};entry.commission+=store.num(log.commission);if(log.commissionAgreementId||log.commissionPolicy==='discounted-pretax-v1')entry.hasNewAgreement=true;entry.bases.add(log.commissionBasis==='taxIncluded'?'taxIncluded':'preTax');map.set(projectId,entry)});
    return [...map.values()].map((row)=>{const amounts=store.projectCommissionBasisAmounts(group.employeeId,group.month,row.projectId);return {...row,preTax:amounts.preTax,taxIncluded:amounts.taxIncluded,amountSource:amounts.source,resolved:amounts.resolved&&!row.hasNewAgreement,billingNumbers:amounts.billingNumbers||[],basis:row.bases.size===1?[...row.bases][0]:'mixed'}}).sort((a,b)=>a.projectName.localeCompare(b.projectName,'zh-Hant'));
  }
  function projectCommissionBasisSection(group){
    const rows=projectCommissionBasisRows(group);if(!rows.length)return '';
    return `<details class="payroll-adjustment-fold payroll-basis-fold"><summary><span>案場抽成基準 <small>${rows.length} 個案場</small></span><em>調整</em></summary><div class="payroll-fold-body"><p class="payroll-adjustment-hint">只更正這位員工、本月份所選案場；未修改的基準不重算。</p><div class="payroll-basis-rows">${rows.map(row=>`<article class="payroll-basis-row"><div class="payroll-basis-project"><strong>${esc(row.projectName)}</strong><small>${row.hasNewAgreement?'含新約定，依已保存比例與人工核定基數；此處不重新計算':row.resolved?(row.amountSource==='billing'?`請款單 ${esc(row.billingNumbers.join('、')||'已連結')}`:'尚未請款，依每日施工'):'請款關聯待核對；基準暫不可改'}</small></div><div class="payroll-basis-amount"><span>未稅／含稅</span><b>${money(row.preTax)} / ${money(row.taxIncluded)}</b></div><div class="payroll-basis-amount"><span>原抽成</span><b>${money(row.commission)}</b></div><label><span class="payroll-basis-label">計算基準</span><select name="projectCommissionBasis" data-project-id="${esc(row.projectId)}" data-original-basis="${esc(row.basis)}" aria-label="${esc(row.projectName)} 抽成計算基準" ${row.resolved?'':'disabled'}>${row.basis==='mixed'?'<option value="" selected>混合基準（保持原設定）</option>':''}<option value="preTax" ${row.basis==='preTax'?'selected':''}>未稅抽成</option><option value="taxIncluded" ${row.basis==='taxIncluded'?'selected':''}>含稅抽成</option></select></label></article>`).join('')}</div></div></details>`;
  }
  function adjustmentForm(group){
    const automatic=store.num(group.baseSalary)+store.num(group.commission)+store.num(group.sourceFuel),additions=adjustmentAdditions.reduce((sum,[name])=>sum+store.num(group[name]),0),deductions=adjustmentDeductions.reduce((sum,[name])=>sum+store.num(group[name]),0);
    return `<section class="erp-detail-card receipt-card payroll-adjustment-card payroll-adjustment-v2" role="dialog" aria-modal="true" aria-labelledby="payrollAdjustmentTitle"><header><div><span>薪資調整</span><h2 id="payrollAdjustmentTitle">${esc(group.employeeName)} <small>${esc(group.month)}</small></h2><p>僅調整所選員工與月份，不修改員工主檔。</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><form id="payrollAdjustmentForm" novalidate><div class="erp-detail-body">${sourceReviewMarkup(group)}<section class="payroll-auto-summary" aria-label="自動計入的薪資"><span>點工／出勤 <b>${money(group.baseSalary)}</b></span><span>原抽成 <b>${salaryFigure(group,group.commission)}</b></span><span>出勤油費 <b>${money(group.sourceFuel)}</b></span></section><section class="payroll-adjustment-main"><div class="payroll-adjustment-heading"><h3>本月加項</h3><small>額外油資另加，不覆蓋出勤油費</small></div><div class="payroll-adjustment-grid">${adjustmentInputs(adjustmentAdditions,group)}</div></section><details class="payroll-adjustment-fold" ${deductions>0||group.deductionNote?'open':''}><summary><span>本月扣項 <small id="payrollDeductionSummary">${deductions>0?money(deductions):'未設定'}</small></span><em>調整</em></summary><div class="payroll-fold-body payroll-adjustment-grid">${adjustmentInputs(adjustmentDeductions,group)}</div></details>${projectCommissionBasisSection(group)}<section class="payroll-month-note"><label><span>本月備註 <small>選填，可補充油資、餐費及其他說明</small></span><textarea name="adjustmentNote" aria-label="本月備註" rows="2" placeholder="例如：油資日期、補貼原因；代收工程款請另至應收帳款登記">${esc(group.payrollAdjustmentNote||'')}</textarea></label><details class="payroll-cash-help"><summary>員工在案場收現金，該記在哪裡？</summary><div><p><b>代收客戶工程款：</b>到「應收帳款 → 收款」，收款類型選「員工現金代收」，填員工、日期、金額與案場說明；繳回時再到「員工代收款」確認繳回。</p><p><b>薪資備註僅作說明：</b>不會沖銷應收、標記現金繳回或自動抵薪。請勿把代收工程款直接當成其他扣項，以免重複扣款。</p></div></details></section></div><footer class="payroll-adjustment-footer"><p class="payroll-adjustment-feedback" id="payrollAdjustmentFeedback" role="status" aria-live="polite" hidden></p><p class="payroll-basis-pending" id="payrollBasisPending" hidden>已變更抽成基準；儲存時重新核對，以下估算暫沿用原抽成。</p><div class="payroll-adjustment-totals"><span>自動薪資 <b id="payrollAutomaticTotal">${salaryFigure(group,automatic)}</b></span><span>＋ 加項 <b id="payrollAdditionTotal">${money(additions)}</b></span><span>－ 扣項 <b id="payrollDeductionTotal">${money(deductions)}</b></span></div><div class="payroll-adjustment-result"><span><span id="payrollAdjustedCaption">本月應領</span><small>含尚未符合付款條件的抽成，非本次可付款額</small></span><strong id="payrollAdjustedTotal">${salaryFigure(group,Math.max(0,automatic+additions-deductions))}</strong></div><div class="payroll-adjustment-buttons"><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary">儲存薪資調整</button></div></footer></form></section>`;
  }
  function openAdjustments(groupKey){
    const group=groupFor(groupKey);if(!group)return;const truth=store.payrollPaymentTruth(group);
    if(group.paymentEvidenceIssue)return window.KushePhase1.toast(group.paymentEvidenceIssue);
    if(truth.paid>0||truth.hasVerifiedPayment)return window.KushePhase1.toast('此月份已有薪資付款，已鎖定調整；請先核對付款紀錄。');
    if(!store.payrollAdjustmentSnapshot)return window.KushePhase1.toast('薪資程式版本未完整載入，請先重新整理後再操作。');
    const expectedAdjustmentSnapshot=store.payrollAdjustmentSnapshot(group.key);
    const overlay=document.createElement('div');overlay.className='erp-detail-overlay payroll-adjustment-overlay';overlay.innerHTML=adjustmentForm(group);document.body.appendChild(overlay);
    const form=$('#payrollAdjustmentForm',overlay),button=$('button[type="submit"]',form);let saving=false;
    const close=()=>{if(!saving)overlay.remove()};$$('[data-close-detail]',overlay).forEach(node=>node.onclick=close);
    const read=name=>{const value=Number($(`[name="${name}"]`,form).value);return Number.isFinite(value)&&value>0?Math.round(value):0};
    const changedBases=()=>Object.fromEntries($$('select[name="projectCommissionBasis"]',form).filter(select=>!select.disabled&&select.value&&select.value!==select.dataset.originalBasis).map(select=>[select.dataset.projectId,select.value]));
    const automatic=store.num(group.baseSalary)+store.num(group.commission)+store.num(group.sourceFuel);
    const feedback=(message,tone='error')=>{const node=$('#payrollAdjustmentFeedback',form);node.textContent=message;node.hidden=!message;node.dataset.tone=tone;node.setAttribute('role',tone==='error'?'alert':'status')};
    const refresh=()=>{
      const additions=adjustmentAdditions.reduce((sum,[name])=>sum+read(name),0),deductions=adjustmentDeductions.reduce((sum,[name])=>sum+read(name),0),changed=Object.keys(changedBases()).length>0;
      $('#payrollAutomaticTotal',form).textContent=salaryFigure(group,automatic);$('#payrollAdditionTotal',form).textContent=money(additions);$('#payrollDeductionTotal',form).textContent=money(deductions);$('#payrollAdjustedTotal',form).textContent=salaryFigure(group,Math.max(0,automatic+additions-deductions));$('#payrollDeductionSummary',form).textContent=deductions?money(deductions):'未設定';$('#payrollBasisPending',form).hidden=!changed;$('#payrollAdjustedCaption',form).textContent=changed?'目前估算':'本月應領';
    };
    [...adjustmentAdditions,...adjustmentDeductions].forEach(([name])=>$(`[name="${name}"]`,form).oninput=refresh);
    $$('select[name="projectCommissionBasis"]',form).forEach(select=>select.onchange=refresh);
    form.onsubmit=async event=>{
      event.preventDefault();if(saving||form.dataset.committed==='true'||form.dataset.submitLocked==='true')return;
      if(!form.checkValidity()){const invalid=$(':invalid',form);if(invalid){invalid.closest('details')?.setAttribute('open','');invalid.focus();invalid.reportValidity()}feedback('尚未儲存：金額請填 0 以上的整數。');return}
      const fd=new FormData(form),values=Object.fromEntries([...adjustmentAdditions,...adjustmentDeductions].map(([name])=>[name,fd.get(name)]));
      Object.assign(values,{adjustmentNote:fd.get('adjustmentNote'),otherNote:fd.get('otherNote'),deductionNote:fd.get('deductionNote'),projectCommissionBases:changedBases(),expectedAdjustmentSnapshot});
      const enabled=$$('input,select,textarea,button',overlay).filter(node=>!node.disabled);
      saving=true;enabled.forEach(node=>node.disabled=true);button.textContent='儲存中…';form.setAttribute('aria-busy','true');feedback('正在儲存，請勿重複送出。','status');
      try{await store.updatePayrollAdjustments(group.key,values)}catch(error){
        saving=false;form.setAttribute('aria-busy','false');
        if(error.transactionStatus==='RECOVERY_REQUIRED'){form.dataset.submitLocked='true';button.textContent='狀態待核對，請勿重送';feedback('儲存狀態待核對，請勿重送或清除資料。輸入已保留於本視窗。');$$('[data-close-detail]',overlay).forEach(node=>node.disabled=false)}
        else{enabled.forEach(node=>node.disabled=false);button.textContent='儲存薪資調整';feedback('未儲存：'+(error.message||String(error)))}
        return;
      }
      form.dataset.committed='true';saving=false;
      // A completed write must never be reported as failed because rendering/toast failed.
      try{overlay.remove();expanded=group.key;render();const result=store.getLastStoreTransactionResult?.();if(result?.status==='COMMITTED_WITH_NOTIFICATION_WARNING')committedPresentationWarning();else window.KushePhase1.toast('薪資調整已儲存（'+group.month+'）')}catch(error){committedPresentationWarning(error)}
    };
    overlay.addEventListener('keydown',event=>{
      if(event.isComposing)return;
      if(event.key==='Escape'){event.preventDefault();close();return}
      if(event.key==='Tab'){
        const focusable=$$('button,input,select,textarea,summary',overlay).filter(node=>!node.disabled&&node.getClientRects().length),first=focusable[0],last=focusable.at(-1);
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
      }
    });
    refresh();requestAnimationFrame(()=>$('[name="manualFuel"]',form)?.focus({preventScroll:true}));
  }
  function legacyPaymentForm(group,payment,state,token){
    const otherPaid=group.history.filter((row)=>row!==payment).reduce((sum,row)=>sum+store.num(row.amount),0),maximum=needsSourceReview(group)?store.num(payment?.amount):Math.max(0,store.num(group.total)-otherPaid),editing=Boolean(payment),selectedBank=payment?.bankAccountId||payment?.bankId||'',selectedPayer=payment?.feePayer==='recipient'?'recipient':'company';
    return `<section class="erp-detail-card receipt-card" role="dialog" aria-modal="true"><header><div><span>員工薪資付款</span><h2>${editing?'編輯薪資付款':esc(group.employeeName)}</h2><p>${esc(group.month||'—')}｜薪資總額 ${salaryFigure(group,group.total)}</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><form id="${editing?'editSalaryPaymentForm':'salaryPaymentForm'}"><div class="erp-detail-body"><div class="billing-detail-summary payable-preview"><span>薪資總額<b>${salaryFigure(group,group.total)}</b></span><span>已付金額<b>${money(group.paid)}</b></span><span>未付金額<b>${salaryFigure(group,group.outstanding)}</b></span><span>實際扣款<b id="salaryActualDebit">${money(payment?.actualDebit??(store.num(payment?.amount)||(needsSourceReview(group)?0:group.outstanding)))}</b></span></div><div class="receipt-form-grid"><label><span>付款日期</span><input name="date" type="date" data-posting-date max="${today()}" value="${esc(payment?.date||today())}" required></label><label><span>本次付款金額</span><input name="amount" type="number" min="1" max="${maximum}" value="${store.num(payment?.amount)||(needsSourceReview(group)?0:group.outstanding)}" required></label><label><span>付款銀行帳戶</span><select name="bankId" required><option value="">請選擇帳戶</option>${state.banks.map((bank)=>`<option value="${esc(bank.id)}" ${bank.id===selectedBank?'selected':''}>${esc(bank.name||bank.bank||bank.account||'銀行帳戶')}</option>`).join('')}</select></label><label><span>付款方式</span><select name="paymentMethod">${['銀行轉帳','現金','支票','其他'].map((value)=>`<option ${payment?.paymentMethod===value?'selected':''}>${value}</option>`).join('')}</select></label><label><span>手續費</span><input name="fee" type="number" min="0" step="1" value="${store.num(payment?.fee)}"></label><label><span>手續費負擔方式</span><select name="feePayer"><option value="company" ${selectedPayer==='company'?'selected':''}>公司負擔</option><option value="recipient" ${selectedPayer==='recipient'?'selected':''}>員工負擔</option></select></label><label class="payable-note-field"><span>備註</span><input name="note" value="${esc(payment?.note||'')}"></label></div></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary">${editing?'儲存修改':'確認付款'}</button></footer></form></section>`;
  }
  function paymentCommissionOptions(plan){
    return window.KusheCommissionPicker.render(plan,store.getState());
  }
  function sourceAwarePaymentForm(group,state){
    const plan=displayPlan(store.salaryPaymentPlan(group.key,[]));
    return '<section class="erp-detail-card receipt-card payroll-source-payment-card payroll-picker-v5" role="dialog" aria-modal="true" aria-labelledby="salaryPaymentTitle"><header><div><span>員工薪資付款</span><h2 id="salaryPaymentTitle">'+esc(group.employeeName)+'</h2><p>'+esc(group.month||'—')+'｜依各筆薪資與抽成已確認的付款約定給付</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><form id="salaryPaymentForm"><div class="erp-detail-body"><div class="payroll-payment-summary"><article><span>其他薪資可付</span><b>'+money(plan.baseOutstanding)+'</b></article><article><span>可發抽成</span><b>'+money(plan.availableCommission)+'</b></article><article class="is-muted"><span>待解鎖抽成</span><b>'+money(plan.lockedCommission)+'</b></article><article class="is-primary"><span>本次付款</span><b id="salaryPaymentSelectedTotal">'+money(plan.baseOutstanding)+'</b></article></div>'+sourceReviewMarkup(group)+(plan.blockers.length?'<div class="project-settlement-blockers">'+plan.blockers.map((row)=>'<p>'+esc(row.message)+'</p>').join('')+'</div>':'')+'<section class="payroll-payment-source-section"><header><div><h3>本次發放抽成</h3><p>勾選案場，一次選完目前可發項目；待解鎖自動排除，需要時再展開戶別。</p></div></header>'+paymentCommissionOptions(plan)+'</section><div class="receipt-form-grid"><label><span>付款日期</span><input name="date" type="date" data-posting-date max="'+today()+'" value="'+today()+'" required></label><label><span>本次付款金額</span><input name="amount" type="number" value="'+plan.baseOutstanding+'" readonly required></label><label><span>付款銀行帳戶</span><select name="bankId" required><option value="">請選擇帳戶</option>'+state.banks.map((bank)=>'<option value="'+esc(bank.id)+'">'+esc(bank.name||bank.bank||bank.account||'銀行帳戶')+'</option>').join('')+'</select></label><label><span>付款方式</span><select name="paymentMethod">'+['銀行轉帳','現金','支票','其他'].map((value)=>'<option>'+value+'</option>').join('')+'</select></label><label><span>手續費</span><input name="fee" type="number" min="0" step="1" value="0"></label><label><span>手續費負擔方式</span><select name="feePayer"><option value="company">公司負擔</option><option value="recipient">員工負擔</option></select></label><label class="payable-note-field"><span>備註</span><input name="note" value=""></label></div></div><footer class="cp-payment-footer"><p data-cp-feedback hidden tabindex="-1"></p><div class="cp-selection-total" data-cp-summary aria-live="polite">尚未選取抽成 · $0</div><div class="cp-payment-meta"><span>手續費 <b id="salaryPaymentFeePreview">$0</b></span><span>銀行實際扣款 <b id="salaryActualDebit">'+money(plan.baseOutstanding)+'</b></span></div><div class="cp-payment-result"><span>本次付款總額</span><b id="salaryPaymentAmountPreview">'+money(plan.baseOutstanding)+'</b></div><div class="cp-payment-buttons"><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary" '+(!plan.allowed||plan.baseOutstanding<=0?'disabled':'')+'>確認付款</button></div></footer></form></section>';
  }
  function openPayment(groupKey,paymentId=''){
    const state=store.getState(),payment=state.salaryPayments.find((row)=>row.id===paymentId),group=groupFor(payment?.payrollId||groupKey);
    if(!group)return;
    if(group.paymentEvidenceIssue)return window.KushePhase1.toast(group.paymentEvidenceIssue);
    if(payment){
      if(Number(payment.paymentAllocationVersion)===2)return window.KushePhase1.toast('新版來源式付款如需修改，請刪除後重新建立。');
      let expectedSalarySnapshot;
      try{
        expectedSalarySnapshot=store.salaryEditSnapshot?.(payment.id);
        if(!expectedSalarySnapshot)throw new Error('薪資付款核對功能尚未載入，請重新整理後再開啟。');
      }catch(error){return window.KushePhase1.toast(error.message||String(error))}
      const token='salary-edit-'+payment.id+'-'+Date.now(),overlay=document.createElement('div');overlay.className='erp-detail-overlay';overlay.innerHTML=legacyPaymentForm(group,payment,state,token);document.body.appendChild(overlay);$$('[data-close-detail]',overlay).forEach((button)=>button.onclick=closeModal);
      const form=$('form',overlay),refresh=()=>{const amount=Math.max(0,Number($('[name="amount"]',form).value)||0),fee=Math.max(0,Number($('[name="fee"]',form).value)||0),company=$('[name="feePayer"]',form).value==='company';$('#salaryActualDebit',overlay).textContent=money(company?amount+fee:amount)};['amount','fee','feePayer'].forEach((name)=>$('[name="'+name+'"]',form).oninput=refresh);
      form.onsubmit=async(event)=>{
        event.preventDefault();
        const button=$('button[type="submit"]',form);
        if(button.disabled)return;
        button.disabled=true;
        try{
          if(store.salaryEditSnapshot(payment.id)!==expectedSalarySnapshot)
            throw new Error('薪資付款或銀行紀錄已變更，已保留輸入。請核對付款歷程，取消後重新開啟。');
          const fd=new FormData(form);
          await store.updateSalaryPayment(payment.id,{expectedSalarySnapshot,date:fd.get('date'),amount:fd.get('amount'),
            bankId:fd.get('bankId'),paymentMethod:fd.get('paymentMethod'),fee:fd.get('fee'),feePayer:fd.get('feePayer'),note:fd.get('note')});
        }catch(error){window.KushePhase1.toast(error.message||String(error));button.disabled=false;return}
        try{closeModal();expanded=group.key;render();const result=store.getLastStoreTransactionResult?.();if(result?.status==='COMMITTED_WITH_NOTIFICATION_WARNING')committedPresentationWarning();else window.KushePhase1.toast('歷史薪資付款已更新')}catch(error){committedPresentationWarning(error)}
      };
      return;
    }
    if(!window.KusheCommissionPicker)return window.KushePhase1.toast('抽成選取介面尚未完整載入，請重新整理後再操作。');
    const initialPlan=store.salaryPaymentPlan(group.key,[]);if(!initialPlan.allowed)return window.KushePhase1.toast(initialPlan.blockers[0]?.message||'此月份目前不可付款');
    if(initialPlan.currentPayable<=0)return window.KushePhase1.toast(initialPlan.lockedCommission>0?'目前抽成尚未符合已確認的付款約定，請展開明細核對原因。':'此筆薪資目前沒有可付款金額。');
    const token='salary-'+group.primaryPayrollId+'-'+Date.now()+'-'+Math.random().toString(36).slice(2),overlay=document.createElement('div');overlay.className='erp-detail-overlay';overlay.innerHTML=sourceAwarePaymentForm(group,state);document.body.appendChild(overlay);$$('[data-close-detail]',overlay).forEach((button)=>button.onclick=closeModal);
    const form=$('form',overlay),selection=()=>$$('[name="commissionSelection"]:checked',form).map((input)=>input.value),refresh=()=>{const plan=store.salaryPaymentPlan(group.key,selection()),amount=plan.selectedPayable,fee=Math.max(0,Number($('[name="fee"]',form).value)||0),company=$('[name="feePayer"]',form).value==='company';$('[name="amount"]',form).value=amount;$('#salaryPaymentSelectedTotal',form).textContent=money(amount);$('#salaryPaymentAmountPreview',form).textContent=money(amount);$('#salaryPaymentFeePreview',form).textContent=money(fee);$('#salaryActualDebit',form).textContent=money(company?amount+fee:amount);$('button[type="submit"]',form).disabled=!plan.allowed||amount<=0};
    ['fee','feePayer'].forEach((name)=>$('[name="'+name+'"]',form).oninput=refresh);
    window.KusheCommissionPicker.bind(form,{getPlan:keys=>store.salaryPaymentPlan(group.key,keys),onChange:refresh});
    form.onsubmit=async(event)=>{event.preventDefault();const button=$('button[type="submit"]',form);if(button.disabled)return;button.disabled=true;try{const keys=selection(),plan=store.salaryPaymentPlan(group.key,keys),fd=new FormData(form),values={payrollId:group.primaryPayrollId,date:fd.get('date'),amount:plan.selectedPayable,commissionSelectionKeys:keys,bankId:fd.get('bankId'),paymentMethod:fd.get('paymentMethod'),fee:fd.get('fee'),feePayer:fd.get('feePayer'),note:fd.get('note'),idempotencyKey:token};await store.addSalaryPayment(values)}catch(error){window.KushePhase1.toast(error.message||String(error));button.disabled=false;return}try{closeModal();expanded=group.key;render();const result=store.getLastStoreTransactionResult?.();if(result?.status==='COMMITTED_WITH_NOTIFICATION_WARNING')committedPresentationWarning();else window.KushePhase1.toast('薪資付款已依可發來源完成並同步銀行')}catch(error){committedPresentationWarning(error)}};
  }
  function sourceTable(group){
    if(!group.sources.length)return '<p class="receipt-history-empty">尚無可追溯的薪資來源明細</p>';
    return `<table><thead><tr><th>日期</th><th>類型</th><th>案場</th><th>內容</th><th>數量／比例</th><th>單價／基準</th><th class="num">金額</th></tr></thead><tbody>${group.sources.map((source)=>`<tr><td>${esc(source.date||'—')}</td><td>${esc(source.type||'—')+(source.sourceConflict?' · 待核對':'')}</td><td>${esc(source.projectName||'—')}</td><td>${esc(source.content||'—')}</td><td>${esc(source.quantityLabel||'—')}</td><td>${esc(source.rateLabel||'—')}</td><td class="num">${money(source.amount)}</td></tr>`).join('')}</tbody></table>`;
  }
  // Payroll history stores a monthly share. Read full transfer details only
  // from the settlement and the unique debit checked by salaryPaymentPlan.
  function projectTransfer(payment,group,state,insight){
    const pending='<div data-project-transfer class="payroll-transfer-review">轉帳待核對，請查看原結算及銀行流水。</div>';
    if(!payment.projectSettlement || !insight || insight.paymentBlockers.some(row=>row.code==='SALARY_PAYMENT_EVIDENCE_INVALID'))return pending;
    const settlement=state.commissionSettlements?.find(row=>row.id===payment.settlementId);
    const tx=group.projectSettlementTransactions?.find(row=>row.id===payment.bankTransactionId);
    if(!settlement || !tx || !tx.id || tx.id!==settlement.bankTransactionId ||
       tx.sourceType!=='project_commission_settlement' || tx.sourceId!==settlement.id ||
       tx.commissionSettlementId!==settlement.id || tx.employee!==group.employeeId ||
       tx.project!==settlement.projectId || !Array.isArray(settlement.allocations))return pending;
    const {amount,fee,feePayer,actualDebit}=settlement;
    if(![amount,fee,actualDebit,tx.employeeNetAmount].every(n=>Number.isSafeInteger(n)&&n>=0) ||
       !['company','recipient'].includes(feePayer) || tx.feePayer!==feePayer || tx.fee!==fee ||
       tx.salaryAmount!==amount || tx.actualDebit!==actualDebit || tx.amount!==actualDebit ||
       tx.employeeNetAmount!==amount-(feePayer==='recipient'?fee:0) ||
       actualDebit!==amount+(feePayer==='company'?fee:0))return pending;
    const months=new Map();
    for(const share of settlement.allocations){
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(share.month) || !Number.isSafeInteger(share.amount) || share.amount<=0)return pending;
      months.set(share.month,(months.get(share.month)||0)+share.amount);
    }
    if(months.get(group.month)!==payment.amount || [...months.values()].reduce((sum,n)=>sum+n,0)!==amount)return pending;
    const split=months.size>1
      ? '<small>跨月分攤　'+[...months].sort().map(([month,n])=>esc(month)+' '+money(n)).join('、')+'。同一筆轉帳，勿重複加總。</small>'
      : '';
    return '<div data-project-transfer><span>轉帳本金 <b>'+money(amount)+'</b></span>'+
      '<span>手續費 <b>'+money(fee)+'</b>（'+(feePayer==='company'?'公司負擔':'員工負擔')+'）</span>'+
      '<span>員工實收 <b>'+money(tx.employeeNetAmount)+'</b></span>'+
      '<span>銀行實扣 <b>'+money(actualDebit)+'</b></span>'+split+'</div>';
  }
  function paymentHistoryActions(payment,group){
    if(group.paymentEvidenceIssue)return '<span class="commission-status is-warning">待核對（唯讀）</span>';
    if(payment.readOnly)return '<span class="commission-status is-settled">歷史付款（唯讀）</span>';
    const edit=Number(payment.paymentAllocationVersion)===2
      ? '<span class="commission-status is-settled">來源式付款</span>'
      : '<button class="commission-link" type="button" data-salary-edit="'+esc(payment.id)+'">編輯</button>';
    return edit+' <button class="commission-link" type="button" data-salary-delete="'+esc(payment.id)+'">刪除</button>';
  }
  // An orphaned project debit can appear as legacy history via the payroll
  // pointer. Preserve the row, but never present its full debit as a monthly share.
  function orphanProjectDebit(row,group){
    return row.legacy && group.verifiedLegacyTransactions?.some(tx=>tx.id===row.bankTransactionId &&
      (tx.sourceType==='project_commission_settlement'||tx.commissionSettlementId));
  }
  function missingSettlementNotice(group){
    if(group.missingProjectSettlementIds?.length)return '<p class="payroll-transfer-review">案場轉帳待核對，部分結算無法對應唯一的銀行流水。</p>';
    return group.history.length?'':'<p class="receipt-history-empty">尚無付款紀錄</p>';
  }
  function paymentTable(group,state,insight){
    const notice=missingSettlementNotice(group);
    if(!group.history.length)return notice;
    const hasProject=group.history.some(row=>row.projectSettlement||orphanProjectDebit(row,group));
    const headings=hasProject?'<th colspan="2">整筆轉帳明細</th>':'<th class="num">手續費</th><th class="num">實際扣款</th>';
    const rows=group.history.map(payment=>{
      const orphan=orphanProjectDebit(payment,group);
      const debit=payment.projectSettlement||orphan
        ? '<td colspan="2">'+projectTransfer(payment,group,state,insight)+'</td>'
        : hasProject
          ? '<td colspan="2">手續費 '+money(payment.fee)+'　實際扣款 '+money(payment.actualDebit??payment.amount)+'</td>'
          : '<td class="num">'+money(payment.fee)+'</td><td class="num">'+money(payment.actualDebit??payment.amount)+'</td>';
      return '<tr><td>'+esc(payment.date||'—')+'</td><td class="num">'+(payment.projectSettlement?'<small>本月分攤</small> ':'')+(orphan?'待核對':money(payment.amount))+'</td>'+
        '<td>'+esc(bankName(payment.bankAccountId||payment.bankId,state))+'</td><td>'+esc(payment.paymentMethod||'銀行轉帳')+'</td>'+
        debit+'<td>'+esc(payment.note||'—')+'</td><td>'+paymentHistoryActions(payment,group)+'</td></tr>';
    });
    return notice+'<table><thead><tr><th>付款日期</th><th class="num">'+(hasProject?'本月計入':'本次付款')+'</th><th>銀行帳戶</th><th>付款方式</th>'+
      headings+'<th>備註</th><th>操作</th></tr></thead><tbody>'+rows.join('')+'</tbody></table>';
  }
  function payrollGroupActions(group,presentation){
    const context=esc(`${group.employeeName} ${group.month}`),lockedReason='此月份已有付款紀錄，薪資調整已鎖定；請先核對付款紀錄。';
    const adjustment=presentation.adjustmentLocked?`<button class="payroll-action-secondary" type="button" disabled title="${lockedReason}" aria-label="${context} 薪資調整已鎖定">調整</button>`:`<button class="payroll-action-secondary" type="button" data-salary-adjust="${esc(group.key)}" aria-label="${context} 薪資調整">調整</button>`;
    const review=group.paymentEvidenceIssue||needsSourceReview(group);
    const reason=review?sourceWarning(group)+'，請展開明細':presentation.statusLabel==='付款鎖定'?'付款來源待核對，暫不可付款':presentation.waitingPayment?presentation.paymentReason:presentation.statusLabel==='已付款'?'此月份目前沒有可付餘額':'目前沒有可付款金額';
    const payment=presentation.canPay?`<button class="commission-primary payroll-action-pay" type="button" data-salary-pay="${esc(group.key)}" aria-label="${context} 開啟付款確認">付款</button>`:`<button class="payroll-action-pay" type="button" disabled title="${reason}" aria-label="${context} ${reason}">付款</button>`;
    const pdf=review
      ?`<button class="payroll-action-secondary" type="button" data-salary-pdf-blocked disabled title="${sourceWarning(group)}，暫停輸出薪資單" aria-label="${context} ${sourceWarning(group)}，暫停輸出薪資單">薪資單</button>`
      :`<button class="payroll-action-secondary" type="button" data-salary-pdf="${esc(group.key)}" aria-label="${context} 薪資單 PDF" title="查看／列印薪資單 PDF">薪資單</button>`;
    return `<span class="payroll-action-slot">${payment}</span><span class="payroll-action-slot">${adjustment}</span><span class="payroll-action-slot">${pdf}</span>`;
  }
  function payrollDetailButton(group,presentation){
    const label=presentation.open?'收合明細':'展開明細';
    return `<button class="payroll-detail-toggle" type="button" data-salary-expand="${esc(group.key)}" aria-expanded="${presentation.open}" aria-label="${esc(`${group.employeeName} ${group.month} ${label}`)}"><svg aria-hidden="true" focusable="false" width="14" height="14" viewBox="0 0 16 16"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg><span>${presentation.open?'收合':'明細'}</span></button>`;
  }
  function payrollMobileFields(fields){
    return '<dl class="payroll-mobile-fields">'+fields.map(([label,value,wide])=>'<div'+(wide?' class="payroll-transfer-field"':'')+'><dt>'+label+'</dt><dd>'+value+'</dd></div>').join('')+'</dl>';
  }
  function sourceMobileCards(group){
    if(!group.sources.length)return '<p class="receipt-history-empty">尚無可追溯的薪資來源明細</p>';
    return '<div class="payroll-source-list">'+group.sources.map((source)=>'<article class="payroll-source-card">'+payrollMobileFields([['日期',esc(source.date||'—')],['類型',esc(source.type||'—')+(source.sourceConflict?' · 待核對':'')],['案場',esc(source.projectName||'—')],['內容',esc(source.content||'—')],['數量／比例',esc(source.quantityLabel||'—')],['單價／基準',esc(source.rateLabel||'—')],['金額',money(source.amount)]])+'</article>').join('')+'</div>';
  }
  function paymentMobileCards(group,state,insight){
    const notice=missingSettlementNotice(group);
    if(!group.history.length)return notice;
    const cards=group.history.map(payment=>{
      const orphan=orphanProjectDebit(payment,group);
      const fields=[['付款日期',esc(payment.date||'—')],[payment.projectSettlement||orphan?'本月分攤':'本次付款',orphan?'待核對':money(payment.amount)],
        ['銀行帳戶',esc(bankName(payment.bankAccountId||payment.bankId,state))],['付款方式',esc(payment.paymentMethod||'銀行轉帳')]];
      if(payment.projectSettlement||orphan)fields.push(['整筆轉帳明細',projectTransfer(payment,group,state,insight),true]);
      else fields.push(['手續費',money(payment.fee)],['實際扣款',money(payment.actualDebit??payment.amount)]);
      fields.push(['備註',esc(payment.note||'—')]);
      return '<article class="payroll-payment-card">'+payrollMobileFields(fields)+
        '<div class="payroll-mobile-actions" aria-label="操作">'+paymentHistoryActions(payment,group)+'</div></article>';
    });
    return notice+'<div class="payroll-payment-list">'+cards.join('')+'</div>';
  }
  function payrollMobileCards(rows,presentations,state,insights){
    return '<div class="payroll-mobile-list">'+(rows.map((group)=>{const presentation=presentations.get(group),insight=insights.get(group);return '<article class="payroll-mobile-card"><header><div><p>'+esc(group.month||'—')+'</p>'+payrollDetailButton(group,presentation)+'<h2>'+esc(group.employeeName)+'</h2>'+(group.history.length?'<span class="receipt-count-badge">'+group.history.length+' 次付款</span>':'')+'</div><span class="commission-status '+presentation.statusClass+'">'+esc(presentation.statusLabel)+'</span></header>'+payrollMobileFields([['本月業績',money(insight.performance)],['日薪／點工可付',payableFigure(group,insight.dayWagePayable)],['可發抽成',payableFigure(group,insight.unlockedCommission)],['尚未符合付款條件',payableFigure(group,insight.lockedCommission)],['目前可付款',payableFigure(group,insight.currentPayable)]])+'<div class="payroll-mobile-actions payroll-primary-actions">'+payrollGroupActions(group,presentation)+'</div>'+(presentation.open?'<section class="payroll-mobile-detail">'+sourceReviewMarkup(group)+'<h3>可發抽成／約定狀態</h3>'+releaseMobileCards(insight)+'<h3>薪資來源明細</h3>'+sourceMobileCards(group)+'<h3>薪資付款紀錄</h3>'+paymentMobileCards(group,state,insight)+'</section>':'')+'</article>'}).join('')||'<p class="billing-empty">目前沒有薪資紀錄。</p>')+'</div>';
  }
  function render(){
    if(!active)return;
    const state=store.getState(),rows=groups(),months=[...new Set(rows.map((group)=>String(group.month||'')).filter(Boolean))],performanceByMonth=new Map(months.map((month)=>[month,performanceMap(month)]));
    const insights=new Map(rows.map((group)=>[group,payrollInsight(group,performanceByMonth.get(String(group.month||''))||new Map())]));
    const presentations=new Map(rows.map((group)=>{
      const insight=insights.get(group),waitingPayment=insight.currentPayable<=0&&insight.lockedCommission>0;
      const waitingReceipt=waitingPayment&&insight.lockedRows.length>0&&insight.lockedRows.every(row=>['未收款','部分收款','未請款','含未請款施工','未連結請款'].includes(row.releaseStatus));
      const statusLabel=group.paymentEvidenceIssue?'付款待核對':needsSourceReview(group)?(insight.paymentBlocked?'鎖定待核對':sourceWarning(group)):insight.paymentBlocked?'付款鎖定':waitingPayment?(waitingReceipt?'等待收款':'依約待付'):insight.currentPayable>0?'可付款':group.paid>0?'已付款':'無應付';
      return [group,{open:expanded===group.key,adjustmentLocked:Boolean(group.paymentEvidenceIssue)||group.paid>0||group.hasVerifiedPayment,canPay:insight.currentPayable>0&&!insight.paymentBlocked,waitingReceipt,waitingPayment,paymentReason:lockedCommissionReason(insight),statusLabel,statusClass:needsSourceReview(group)||insight.paymentBlocked||waitingPayment?'is-warning':insight.currentPayable>0?'partial':'settled'}];
    }));
    $('#payrollApp').innerHTML=`<section class="commissions-heading"><div><h1>薪資管理</h1><p>業績與薪資分開管理；抽成依每筆已確認的付款約定給付。新約定按約定付款日判斷，原有約定逐筆保留。</p></div></section>
      ${window.KusheProjectFinance?.dateNotice?.('payroll',state) || ''}
      <section class="commission-panel billing-list-panel"><div class="commission-table-wrap payroll-desktop-table"><table class="commission-table payroll-center-table payroll-actions-v4"><thead><tr><th>月份</th><th>員工</th><th class="num">本月業績</th><th class="num">日薪／點工可付</th><th class="num">可發抽成</th><th class="num">尚未符合付款條件</th><th class="num payroll-current-payable-head">目前可付款／狀態</th><th>操作</th></tr></thead><tbody>${rows.map((group)=>{const presentation=presentations.get(group),insight=insights.get(group),{open}=presentation;return `<tr><td><div class="payroll-month-cell"><span>${esc(group.month||'—')}</span>${payrollDetailButton(group,presentation)}</div></td><td><b>${esc(group.employeeName)}</b>${group.history.length?`<span class="receipt-count-badge">${group.history.length} 次付款</span>`:''}</td><td class="num"><b>${money(insight.performance)}</b></td><td class="num">${payableFigure(group,insight.dayWagePayable)}</td><td class="num"><b>${payableFigure(group,insight.unlockedCommission)}</b></td><td class="num">${payableFigure(group,insight.lockedCommission)}</td><td class="num payroll-current-payable"><b>${payableFigure(group,insight.currentPayable)}</b><span class="commission-status ${presentation.statusClass}">${esc(presentation.statusLabel)}</span></td><td><div class="payroll-row-actions">${payrollGroupActions(group,presentation)}</div></td></tr>${open?`<tr class="receipt-history-row"><td colspan="8"><section class="receipt-history payroll-center-detail">${sourceReviewMarkup(group)}<h3>抽成約定／發放狀態</h3>${releaseTable(group,insight)}<h3>薪資來源明細</h3>${sourceTable(group)}<h3>薪資付款紀錄</h3>${paymentTable(group,state,insight)}</section></td></tr>`:''}`}).join('')||'<tr><td colspan="8" class="billing-empty">目前沒有薪資紀錄。</td></tr>'}</tbody></table></div>${payrollMobileCards(rows,presentations,state,insights)}</section>`;
    $$('[data-salary-adjust]').forEach((button)=>button.onclick=()=>openAdjustments(button.dataset.salaryAdjust));
    $$('[data-salary-pay]').forEach((button)=>button.onclick=()=>openPayment(button.dataset.salaryPay));
    $$('[data-salary-pdf]').forEach((button)=>button.onclick=()=>{const group=groupFor(button.dataset.salaryPdf);if(group&&!group.paymentEvidenceIssue&&!needsSourceReview(group))window.KushePayrollPrint?.open(group)});
    $$('[data-salary-expand]').forEach((button)=>button.onclick=()=>{
      const key=button.dataset.salaryExpand,selector=button.closest('.payroll-mobile-list')?'.payroll-mobile-list':'.payroll-desktop-table';
      expanded=expanded===key?'':key;render();
      // Keep keyboard focus on the same employee/month after replacing the list.
      const host=$(selector,$('#payrollApp'));$$('[data-salary-expand]',host||$('#payrollApp')).find(node=>node.dataset.salaryExpand===key)?.focus({preventScroll:true});
    });
    $$('[data-salary-edit]').forEach((button)=>button.onclick=()=>{const payment=state.salaryPayments.find((row)=>row.id===button.dataset.salaryEdit);if(payment)openPayment('',payment.id)});
    $$('[data-salary-delete]').forEach((button)=>button.onclick=async()=>{try{const id=button.dataset.salaryDelete,preview=store.reversalReview('deleteSalaryPayment',id,state);if(!window.confirm(preview.message))return;await store.deleteSalaryPayment(id,{expectedReversalSnapshot:preview.snapshot});render();window.KushePhase1.toast('薪資付款已刪除，銀行餘額已還原')}catch(error){window.KushePhase1.toast(error.message||String(error))}});
    window.KusheIcons?.render($('#payrollApp'));
  }
  function cancelNavigationFrame(){
    if(navigationFrame!==null){window.cancelAnimationFrame(navigationFrame);navigationFrame=null;}
  }
  function prepareNavigationTarget(context={}){
    const employeeId=String(context?.employeeId??'').trim(),month=String(context?.month??'').trim();
    pendingNavigationTarget={employeeId,month,valid:Boolean(employeeId)&&/^\d{4}-(0[1-9]|1[0-2])$/.test(month)};
  }
  function scheduleNavigationScroll(groupKey,token){
    navigationFrame=window.requestAnimationFrame(()=>{
      navigationFrame=null;
      if(!active||token!==activationToken||document.body.dataset.route!=='payroll')return;
      const root=$('#payrollApp');
      const visible=(node)=>Boolean(node?.isConnected&&node.getClientRects().length);
      const button=root&&$$('[data-salary-expand]',root).find((node)=>node.dataset.salaryExpand===groupKey&&visible(node));
      const target=button?.closest('.payroll-mobile-card, tr');
      const frame=target?.closest('.page-frame');
      if(!visible(target)||!frame)return;
      // Measure the shell obstruction; only adjust its vertical scrolling position.
      const frameRect=frame.getBoundingClientRect(),topbar=$('.topbar');
      const desiredTop=Math.max(frameRect.top,topbar?.getBoundingClientRect().bottom??frameRect.top)+12;
      frame.scrollTop+=target.getBoundingClientRect().top-desiredTop;
    });
  }
  async function activate(){
    const target=pendingNavigationTarget;pendingNavigationTarget=null;
    const token=++activationToken;cancelNavigationFrame();active=true;
    if(!ready){await store.load();ready=true;}
    if(!active||token!==activationToken)return;
    if(!target){render();return;}
    if(document.body.dataset.route!=='payroll')return;
    expanded='';
    let message='',groupKey='';
    if(!target.valid)message='薪資定位資訊無效';
    else{
      const matches=groups().filter((group)=>group.employeeId===target.employeeId&&String(group.month||'').slice(0,7)===target.month);
      if(matches.length===1){groupKey=matches[0].key;expanded=groupKey;}
      else message=matches.length?'薪資資料匹配不唯一，請人工確認':'此員工此月份尚未建立薪資資料';
    }
    render();
    if(message)window.KushePhase1.toast(message);
    else scheduleNavigationScroll(groupKey,token);
  }
  function deactivate(){active=false;pendingNavigationTarget=null;activationToken+=1;cancelNavigationFrame();closeModal();}
  window.addEventListener('kushe:data-updated',()=>{if(active)render()});
  window.KushePayroll={activate,deactivate,render,prepareNavigationTarget};
}());
