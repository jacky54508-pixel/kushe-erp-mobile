(function(){
  'use strict';
  function committedPresentationWarning(error){
    const result=store.getLastStoreTransactionResult?.();
    try{if(result?.status==='COMMITTED_WITH_NOTIFICATION_WARNING'&&window.KusheRecovery?.showResult){window.KusheRecovery.showResult(result);return}}catch(_){}
    try{window.KushePhase1?.toast('資料已儲存，但畫面更新異常；請重新整理，請勿重送。')}catch(_){}
  }

  function bindImeSafeSearch(input,commit,refresh,delay=160){
    if(!input)return;
    if(window.KusheSearchInput?.bind){
      const billingSearch=Boolean(input.closest('#billingsApp'));
      return window.KusheSearchInput.bind(input,commit,refresh,{delay,
        active:()=>billingSearch?billingActive:receivableActive,
        resolve:()=>input.id?document.getElementById(input.id):document.querySelector('#receivablesApp .mobile-filter-bar input[type="search"]')});
    }
    let composing=false,timer=0;
    const cancel=()=>{window.clearTimeout(timer);timer=0};
    const run=()=>{cancel();timer=window.setTimeout(()=>{timer=0;refresh()},delay)};
    input.addEventListener('compositionstart',()=>{composing=true;cancel()});
    input.addEventListener('input',(event)=>{if(composing||event.isComposing){composing=true;cancel();return}commit(input.value);run()});
    input.addEventListener('compositionend',()=>{composing=false;commit(input.value);run()});
  }
  const $=(selector,root=document)=>root.querySelector(selector),$$=(selector,root=document)=>Array.from(root.querySelectorAll(selector));
  const store=window.KuSheERPStore;
  const esc=(value)=>String(value??'').replace(/[&<>"']/g,(char)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const money=(value)=>Number.isNaN(value)?'待核對':new Intl.NumberFormat('zh-TW',{style:'currency',currency:'TWD',maximumFractionDigits:0}).format(Number(value)||0);
  const businessDateFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'});
  const today=(date=new Date())=>{const parts=Object.fromEntries(businessDateFormatter.formatToParts(date).map((part)=>[part.type,part.value]));return `${parts.year}-${parts.month}-${parts.day}`};
  // Refresh only actual posting fields when an open form crosses Taipei midnight.
  function refreshPostingDate(event){
    const field=event.target;
    if(field?.matches?.('input[type="date"][data-posting-date]'))field.max=today();
  }
  for(const type of ['focusin','pointerdown','input'])window.addEventListener(type,refreshPostingDate,true);
  const monthOf=(value)=>String(value||'').slice(0,7);
  const stateFor=(id)=>store.getState().billings.find((row)=>row.id===id);
  const invoiceState=(row)=>['no_invoice','invoice_pending','invoiced'].includes(row?.invoiceStatus)?row.invoiceStatus:row?.invoiceNo?'invoiced':row?.sourceType==='daily-work'&&row?.hasInvoice===false?'no_invoice':'invoice_pending';
  const invoiceLabel=(status)=>status==='no_invoice'?'免開發票':status==='invoiced'?'已開發票':'待開發票';
  let billingActive=false,draftActive=false,ready=false,draft=null,pendingDetailId='',billingSelectionCustomer=null;
  const billingSelections=new Set();
  const billingFilters={month:'',customer:'',project:'',receipt:'',invoice:'',query:''};

  function sourceRef(detail){return {workItemId:detail.workItemId||'',sourceGroupKey:detail.sourceGroupKey||'',sourceItemIndex:detail.sourceItemIndex,dailyLogIds:[...(detail.dailyLogIds||[])],date:detail.date||'',pricingType:detail.pricingType||'actual',taxMode:detail.taxMode||'未稅',quotationId:detail.quotationId||'',quotationLineId:detail.quotationLineId||''}}
  function contractRef(detail){return {contractKey:detail.contractKey,quotationId:detail.quotationId,quotationLineId:detail.quotationLineId||'',quotationNo:detail.quotationNo||'',item:detail.item,contractAmount:detail.contractAmount,priorBilled:detail.billedAmount,billingAmount:Number(detail.billingAmount)||0,pricingType:'lump_sum'}}
  function selectedDetails(){return draft.details.filter((detail)=>draft.selected.has(detail.key))}
  function detailKey(detail,index){return detail.workItemId||`${detail.sourceGroupKey||'source'}:${detail.sourceItemIndex??index}`}
  function draftLines(details=selectedDetails()){
    const contracts=details.filter((detail)=>detail.sourceType==='contract').map((detail)=>({date:draft.date,house:'',item:detail.item,unit:'式',price:Number(detail.billingAmount)||0,qty:1,note:'總價／進度請款',pricingType:'lump_sum',taxMode:draft.taxMode||'未稅',sourceRefs:[],sourceContractRefs:[contractRef(detail)]})),actual=details.filter((detail)=>detail.sourceType!=='contract');
    if(draft.mode==='daily')return [...contracts,...actual.map((detail)=>({date:detail.date,house:String(detail.house||'').trim(),item:detail.item,unit:detail.unit,price:detail.price,qty:detail.qty,note:detail.note||'',pricingType:detail.pricingType||'actual',taxMode:detail.taxMode||'未稅',sourceRefs:[sourceRef(detail)]}))];
    const groups=new Map();
    actual.forEach((detail)=>{
      const house=String(detail.house||'').trim(),pricingType=detail.pricingType||'actual',taxMode=detail.taxMode||'未稅';
      const key=JSON.stringify([house,String(detail.item||''),String(detail.unit||''),Number(detail.price)||0,pricingType,taxMode]);
      if(!groups.has(key))groups.set(key,{date:detail.date,house,item:detail.item,unit:detail.unit,price:detail.price,qty:0,note:detail.note||'',pricingType,taxMode,dates:[],sourceRefs:[]});
      const row=groups.get(key);row.qty+=Number(detail.qty)||0;row.dates.push(detail.date);row.sourceRefs.push(sourceRef(detail));
    });
    return [...contracts,...[...groups.values()].map((line)=>({...line,date:[...new Set(line.dates)].sort().join('、'),note:line.note,sourceRefs:line.sourceRefs}))];
  }
  function draftValues(){
    const retentionChoice=$('[name="billingRetentionChoice"]:checked')?.value||(draft.retentionMode==='none'?'none':'has'),retentionMode=retentionChoice==='none'?'none':$('#billingRetentionMode')?.value||draft.retentionMode||'5';
    const invoiceChoice=$('[name="billingInvoiceChoice"]:checked')?.value||draft.invoiceChoice||'no_invoice',invoiceNo=invoiceChoice==='no_invoice'?'':$('#billingInvoiceNo')?.value||'';
    const chosen=selectedDetails(),actualDates=chosen.filter((detail)=>detail.sourceType!=='contract'&&detail.date).map((detail)=>detail.date).sort();return {customer:draft.customerId,customerName:draft.customerName,project:draft.projectId,projectName:draft.projectName,billingMonth:$('#draftBillingMonth')?.value||draft.billingMonth,periodStart:actualDates[0]||draft.periodStart,periodEnd:actualDates.at(-1)||draft.periodEnd,number:$('#draftBillingNumber')?.value||draft.number,date:$('#draftBillingDate')?.value||draft.date,dueDate:$('#billingDueDate')?.value??draft.dueDate??'',paymentTerms:$('#billingPaymentTerms')?.value??draft.paymentTerms??'',taxMode:$('#billingTaxMode')?.value||draft.taxMode,retentionMode,retentionRate:Number($('#billingRetentionRate')?.value)||0,retentionCustom:Number($('#billingRetentionCustom')?.value)||0,retentionBase:$('[name="billingRetentionBase"]:checked')?.value||draft.retentionBase||'taxIncluded',saveProjectRetentionDefault:false,invoiceStatus:invoiceChoice==='no_invoice'?'no_invoice':String(invoiceNo).trim()?'invoiced':'invoice_pending',hasInvoice:invoiceChoice!=='no_invoice',invoiceNo,invoiceDate:invoiceChoice==='no_invoice'?'':$('#billingInvoiceDate')?.value||'',note:$('#billingNote')?.value||'',lines:draftLines(chosen),sourceItemRefs:chosen.filter(detail=>detail.sourceType!=='contract').map(sourceRef),sourceContractRefs:chosen.filter(detail=>detail.sourceType==='contract').map(contractRef)};
  }
  function refreshDraftAmounts(){
    if(!draftActive)return;
    const values=draftValues(),totals=store.calculateBilling(values);
    $('#draftConstruction').textContent=money(totals.constructionAmount);$('#draftUntaxed').textContent=money(totals.untaxed);$('#draftTax').textContent=money(totals.tax);$('#draftGross').textContent=money(totals.grossTotal);$('#draftRetention').textContent=money(totals.retention);$('#draftReceivable').textContent=money(totals.receivable);
    const hasRetention=values.retentionMode!=='none',custom=values.retentionMode==='custom';$('#billingRetentionFields').hidden=!hasRetention;$('#billingRetentionBaseFields').hidden=!hasRetention;$('#billingRetentionRateWrap').hidden=!custom;$('#billingRetentionCustomWrap').hidden=!custom;
    const invoice=$('[name="billingInvoiceChoice"]:checked')?.value==='invoice_required';$('#billingInvoiceFields').hidden=!invoice;
    $('#draftSelectedCount').textContent=`已選 ${selectedDetails().length}／${draft.details.length} 筆來源`;
    window.KusheProjectBillingDefaults.describeDraft($('#billingProjectDefaultsSummary'),draft.projectDefaultsSnapshot,values);
  }
  function renderDraftLines(){
    const body=$('#billingDraftLines');if(!body)return;const sourceLines=draftLines(draft.details.filter(detail=>detail.sourceType!=='contract')),lines=window.KusheDisplaySort?.sortWorkRows?window.KusheDisplaySort.sortWorkRows(sourceLines):sourceLines;
    body.innerHTML=lines.map((line,index)=>{const refs=line.sourceRefs||[],keys=refs.map((ref)=>ref.workItemId||`${ref.sourceGroupKey}:${ref.sourceItemIndex}`);const all=keys.every((key)=>draft.selected.has(key));return `<tr><td><input type="checkbox" data-draft-line="${index}" ${all?'checked':''} aria-label="選取施工紀錄"></td><td>${esc(line.date)}</td><td>${esc(line.house||'—')}</td><td><b>${esc(line.item)}</b>${draft.mode==='merged'&&refs.length>1?`<small>${refs.length} 筆來源，原始 ID 完整保留</small>`:''}</td><td>${esc(line.unit)}</td><td class="num">${money(line.price)}</td><td class="num">${line.qty}</td><td class="num"><b>${money(line.qty*line.price)}</b></td><td>${esc(line.note||'—')}</td></tr>`}).join('')||'<tr><td colspan="9" class="billing-empty">尚未選取施工紀錄</td></tr>';
    $$('[data-draft-line]',body).forEach((input)=>input.onchange=()=>{const line=lines[Number(input.dataset.draftLine)];(line.sourceRefs||[]).forEach((ref)=>{const key=ref.workItemId||`${ref.sourceGroupKey}:${ref.sourceItemIndex}`;if(input.checked)draft.selected.add(key);else draft.selected.delete(key)});renderDraftLines();refreshDraftAmounts()});
    refreshDraftAmounts();
  }
  function renderContractDraftLines(){const body=$('#billingContractLines');if(!body)return;const contracts=draft.details.filter(detail=>detail.sourceType==='contract');body.innerHTML=contracts.map((detail,index)=>{const selected=draft.selected.has(detail.key),percent=detail.contractAmount?((Number(detail.billingAmount)||0)/detail.contractAmount*100):0;return `<tr><td><input type="checkbox" data-contract-select="${index}" ${selected?'checked':''}></td><td><b>${esc(detail.item)}</b><small>${esc(detail.quotationNo||'')}</small></td><td class="num">${money(detail.contractAmount)}</td><td class="num">${money(detail.billedAmount)}</td><td class="num">${money(detail.remainingAmount)}</td><td><input class="billing-contract-percent" data-contract-percent="${index}" type="number" min="0" max="100" step="0.01" value="${percent||''}" placeholder="%"></td><td><input class="billing-contract-amount" data-contract-amount="${index}" type="number" min="0" max="${detail.remainingAmount}" step="1" value="${detail.billingAmount||''}" placeholder="本次金額"></td></tr>`}).join('');
    $$('[data-contract-select]',body).forEach(input=>input.onchange=()=>{const detail=contracts[Number(input.dataset.contractSelect)];if(input.checked){if(!detail.billingAmount)detail.billingAmount=detail.remainingAmount;draft.selected.add(detail.key)}else draft.selected.delete(detail.key);renderContractDraftLines();renderDraftLines()});
    $$('[data-contract-amount]',body).forEach(input=>input.oninput=()=>{const index=Number(input.dataset.contractAmount),detail=contracts[index],value=Math.min(detail.remainingAmount,Math.max(0,Number(input.value)||0));detail.billingAmount=value;if(value>0)draft.selected.add(detail.key);else draft.selected.delete(detail.key);$(`[data-contract-select="${index}"]`,body).checked=value>0;$(`[data-contract-percent="${index}"]`,body).value=value&&detail.contractAmount?Number((value/detail.contractAmount*100).toFixed(2)):'';refreshDraftAmounts()});
    $$('[data-contract-percent]',body).forEach(input=>input.oninput=()=>{const index=Number(input.dataset.contractPercent),detail=contracts[index],value=Math.min(100,Math.max(0,Number(input.value)||0));detail.billingAmount=Math.min(detail.remainingAmount,Math.round(detail.contractAmount*value/100));if(detail.billingAmount>0)draft.selected.add(detail.key);else draft.selected.delete(detail.key);$(`[data-contract-select="${index}"]`,body).checked=detail.billingAmount>0;$(`[data-contract-amount="${index}"]`,body).value=detail.billingAmount||'';refreshDraftAmounts()});
  }
  function renderDraft(){
    if(!draftActive||!draft)return;const host=$('#billingDraftApp');
    host.innerHTML=`<section class="commissions-heading billing-page-heading"><div><h1>建立請款單</h1><p>總價進度與實做實算施工可分開選取，亦可合併建立同一張請款單</p></div><div class="billing-heading-actions"><button class="commission-secondary" id="cancelBillingDraft" type="button">返回待請款施工</button><button class="commission-primary" id="confirmBilling" type="button">確認建立請款單</button></div></section><section class="commission-panel billing-document-head"><label><span>客戶</span><b>${esc(store.customerDisplayName?.(draft,draft.customerName)||draft.customerName)}</b></label><label><span>案場</span><b>${esc(draft.projectName)}</b></label><label><span>請款期間</span><input id="draftBillingMonth" type="month" value="${esc(draft.billingMonth)}"></label><label><span>請款單號</span><input id="draftBillingNumber" value="${esc(draft.number)}"></label><label><span>請款日期</span><input id="draftBillingDate" type="date" value="${esc(draft.date)}"></label></section>${draft.details.some(detail=>detail.sourceType==='contract')?`<section class="commission-panel billing-lines-panel billing-contract-panel"><header class="billing-section-head"><div><h2>總價／進度請款</h2><p>可輸入本次請款百分比或金額；累計不得超過合約總價。</p></div></header><div class="commission-table-wrap"><table class="commission-table billing-contract-table"><thead><tr><th>選取</th><th>總價工程項目</th><th class="num">合約總價</th><th class="num">累計已請</th><th class="num">剩餘未請</th><th>本次 %</th><th>本次請款金額</th></tr></thead><tbody id="billingContractLines"></tbody></table></div></section>`:''}<section class="commission-panel billing-lines-panel" ${draft.details.some(detail=>detail.sourceType!=='contract')?'':'hidden'}><header class="billing-section-head"><div><h2>實做實算施工明細</h2><p>只列出尚未請款的實際施工來源。</p></div><div class="billing-mode-switch"><button type="button" data-billing-mode="merged" class="${draft.mode==='merged'?'is-active':''}">① 自動彙整請款</button><button type="button" data-billing-mode="daily" class="${draft.mode==='daily'?'is-active':''}">② 保留每日明細</button></div></header><div class="commission-table-wrap"><table class="commission-table billing-draft-table"><thead><tr><th>選取</th><th>施工日期</th><th>施工項目</th><th>單位</th><th class="num">單價</th><th class="num">數量</th><th class="num">小計</th><th>備註</th></tr></thead><tbody id="billingDraftLines"></tbody></table></div>${draft.mode==='merged'?'<p class="billing-merge-hint">自動彙整依「戶別＋品項＋單位＋單價＋計價方式＋稅別」合併；不同日期、不同員工可合併請款，但每筆每日施工來源仍完整保留，員工抽成／點工不會合併。</p>':''}</section><p id="draftSelectedCount" class="billing-source-count"></p><section class="billing-config-grid"><article class="commission-panel billing-options"><h2>稅務與保留款</h2><p id="billingProjectDefaultsSummary" class="billing-project-defaults" role="status"></p><small class="billing-defaults-scope">本張可調整；不修改案場設定或既有請款單。</small><div class="billing-field-grid"><label><span>金額方式</span><select id="billingTaxMode"><option value="未稅" ${draft.taxMode==='未稅'?'selected':''}>未稅</option><option value="含稅" ${draft.taxMode==='含稅'?'selected':''}>含稅</option></select></label><label><span>保留款</span><select id="billingRetentionMode"><option value="none">無保留款</option><option value="5">5%</option><option value="10">10%</option><option value="custom">自訂</option></select></label><label id="billingRetentionRateWrap" hidden><span>自訂比例 %</span><input id="billingRetentionRate" type="number" min="0" max="100" step="0.1" value="0"></label><label id="billingRetentionCustomWrap" hidden><span>自訂金額</span><input id="billingRetentionCustom" type="number" min="0" step="1" value="0"></label></div><hr><label class="billing-invoice-toggle"><input id="billingHasInvoice" type="checkbox"><span>是否開立發票</span></label><div id="billingInvoiceFields" class="billing-field-grid" hidden><label><span>發票號碼</span><input id="billingInvoiceNo" placeholder="可於之後補填"></label><label><span>發票日期</span><input id="billingInvoiceDate" type="date" value="${today()}"></label></div><label class="billing-note"><span>請款備註</span><textarea id="billingNote" placeholder="付款方式、工程說明或其他備註"></textarea></label></article><article class="commission-panel billing-totals"><h2>金額摘要</h2><dl><div><dt>施工／進度金額</dt><dd id="draftConstruction">$0</dd></div><div><dt>未稅金額</dt><dd id="draftUntaxed">$0</dd></div><div><dt>稅額 5%</dt><dd id="draftTax">$0</dd></div><div class="billing-total-main"><dt>本次請款總額</dt><dd id="draftGross">$0</dd></div><div><dt>－ 保留款</dt><dd id="draftRetention">$0</dd></div><div class="billing-receivable-main"><dt>本次應收金額</dt><dd id="draftReceivable">$0</dd></div></dl></article></section>`;
    const paymentDays=draft.collectionDefaults.defaultPaymentDays;
    $('.billing-config-grid',host).insertAdjacentHTML('beforebegin',`<section class="commission-panel billing-options billing-collection-settings"><h2>預計收款與付款條件</h2><div class="billing-field-grid"><label><span>預計收款日（選填）</span><input id="billingDueDate" type="date" min="${esc(draft.date)}" value="${esc(draft.dueDate||'')}"></label><label class="billing-note"><span>付款條件（選填）</span><textarea id="billingPaymentTerms" maxlength="1000" placeholder="例如：每月 25 日結算，次月 10 日匯款">${esc(draft.paymentTerms||'')}</textarea></label></div><p class="billing-defaults-scope">${paymentDays!==''?`案場設定：請款後 ${paymentDays} 天。可依本次約定調整預計收款日。`:'可依客戶約定填寫；尚未確定可留空。'}只用於收款追蹤，實際收款仍以入帳紀錄為準。</p>${paymentDays!==''?'<button type="button" class="commission-secondary" id="billingRecalculateDueDate">依案場天數重算</button>':''}<p id="billingCollectionError" role="alert" hidden></p></section>`);
    const refreshCollectionDate=()=>{
      const error=$('#billingCollectionError');error.hidden=true;error.textContent='';
      draft.date=$('#draftBillingDate').value;$('#billingDueDate').min=draft.date;
      if(draft.collectionDateMode==='auto')try{$('#billingDueDate').value=store.planBillingCollection(draft.collectionDefaults,draft.date).dueDate;}catch(problem){$('#billingDueDate').value='';error.textContent=problem.message;error.hidden=false;}
    };
    $('#billingDueDate').addEventListener('input',()=>{draft.collectionDateMode='manual';});
    $('#draftBillingDate').addEventListener('change',refreshCollectionDate);
    $('#billingRecalculateDueDate')?.addEventListener('click',()=>{draft.collectionDateMode='auto';refreshCollectionDate();});
    $('#billingDraftLines').closest('table').tHead.rows[0].cells[1].insertAdjacentHTML('afterend','<th>戶別</th>');
    const retentionSelect=$('#billingRetentionMode'),retentionWrap=retentionSelect.closest('label');retentionWrap.outerHTML=`<div class="billing-retention-config"><fieldset class="billing-invoice-choice"><legend>保留款設定</legend><label><input type="radio" name="billingRetentionChoice" value="none" ${draft.retentionMode==='none'?'checked':''}><span>無保留款</span></label><label><input type="radio" name="billingRetentionChoice" value="has" ${draft.retentionMode!=='none'?'checked':''}><span>有保留款</span></label></fieldset><label id="billingRetentionFields"><span>保留比例</span><select id="billingRetentionMode"><option value="5">5%</option><option value="10">10%</option><option value="custom">自訂</option></select></label><fieldset id="billingRetentionBaseFields" class="billing-invoice-choice"><legend>保留款計算基準</legend><label><input type="radio" name="billingRetentionBase" value="preTax" ${draft.retentionBase==='preTax'?'checked':''}><span>未稅金額</span></label><label><input type="radio" name="billingRetentionBase" value="taxIncluded" ${draft.retentionBase!=='preTax'?'checked':''}><span>含稅金額</span></label></fieldset></div>`;$('#billingRetentionMode').value=draft.retentionMode==='none'?'5':draft.retentionMode;$('#billingRetentionRate').value=draft.retentionRate||0;$('#billingRetentionCustom').value=draft.retentionCustom||0;
    const invoiceToggle=$('.billing-invoice-toggle');invoiceToggle.outerHTML=`<fieldset class="billing-invoice-choice"><legend>發票狀態</legend><label><input type="radio" name="billingInvoiceChoice" value="no_invoice" ${draft.invoiceChoice!=='invoice_required'?'checked':''}><span>不開發票</span></label><label><input type="radio" name="billingInvoiceChoice" value="invoice_required" ${draft.invoiceChoice==='invoice_required'?'checked':''}><span>需要開發票</span></label></fieldset>`;
    $('#billingNote').value=draft.note||'';$('#billingInvoiceNo').value=draft.invoiceNo||'';$('#billingInvoiceDate').value=draft.invoiceDate||today();
    renderContractDraftLines();renderDraftLines();
    $$('[data-billing-mode]').forEach((button)=>button.onclick=()=>{
      const values=draftValues();
      Object.assign(draft,{taxMode:values.taxMode,retentionMode:values.retentionMode,retentionRate:values.retentionRate,retentionCustom:values.retentionCustom,retentionBase:values.retentionBase,invoiceChoice:values.hasInvoice?'invoice_required':'no_invoice',invoiceNo:values.invoiceNo,invoiceDate:values.invoiceDate,note:values.note,date:values.date,dueDate:values.dueDate,paymentTerms:values.paymentTerms,number:values.number,billingMonth:values.billingMonth});
      draft.mode=button.dataset.billingMode;renderDraft();
    });
    ['billingTaxMode','billingRetentionMode','billingRetentionRate','billingRetentionCustom'].forEach((id)=>$(`#${id}`).onchange=refreshDraftAmounts);$$('[name="billingRetentionChoice"],[name="billingRetentionBase"]').forEach((input)=>input.onchange=refreshDraftAmounts);$$('[name="billingInvoiceChoice"]').forEach((input)=>input.onchange=()=>{draft.invoiceChoice=input.value;refreshDraftAmounts()});
    $('#billingRetentionCustom').oninput=refreshDraftAmounts;$('#billingRetentionRate').oninput=refreshDraftAmounts;
    $('#cancelBillingDraft').onclick=()=>window.KushePhase1.navigate('unbilled-work');
    $('#confirmBilling').onclick=async()=>{const button=$('#confirmBilling');button.disabled=true;try{const dateInput=$('#draftBillingDate');if(!dateInput.value||!dateInput.checkValidity()){dateInput.focus();throw new Error('請填寫有效的請款日期');}const values=draftValues();if(!values.sourceItemRefs.length&&!values.sourceContractRefs.length)throw new Error('請至少選擇一筆實做實算施工或總價進度款');const billing=await store.createBilling(values);draft=null;pendingDetailId=billing.id;window.KushePhase1.toast(`請款單 ${billing.number} 已建立並同步應收`);window.KushePhase1.navigate('billings')}catch(error){window.KushePhase1.toast(error.message||String(error));button.disabled=false}};
  }
  function startDraft(row,filter={}){
    const actual=(row.details||[]).map((detail,index)=>({...detail,sourceType:'daily-work',key:detailKey(detail,index)})),contracts=(row.contractDetails||[]).map((detail)=>({...detail,sourceType:'contract',key:detail.contractKey,billingAmount:0})),details=[...contracts,...actual];
    const actualDates=actual.map((detail)=>detail.date).filter(Boolean).sort(),fallbackDates=contracts.map((detail)=>detail.date).filter(Boolean).sort(),dates=actualDates.length?actualDates:fallbackDates;
    const data=store.getState(),project=data.projects.find((item)=>item.id===row.projectId),quote=[...(data.quotations||[])].filter(item=>item.status==='已確認'&&item.project===row.projectId).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')))[0],retentionMode=['5','10','custom'].includes(project?.defaultRetentionMode)?project.defaultRetentionMode:'none',prior=[...(data.billings||[])].filter((item)=>item.project===row.projectId).sort((a,b)=>String(b.date||b.createdAt||'').localeCompare(String(a.date||a.createdAt||'')))[0],invoiceChoice=['no_invoice','invoice_required'].includes(project?.defaultInvoiceChoice)?project.defaultInvoiceChoice:prior?(prior.invoiceStatus==='no_invoice'?'no_invoice':'invoice_required'):'no_invoice';
    draft={customerId:row.customerId,customerName:row.customerName,projectId:row.projectId,projectName:row.projectName,billingMonth:filter.month||monthOf(row.latest)||monthOf(today()),periodStart:dates[0]||'',periodEnd:dates.at(-1)||'',date:today(),number:store.nextBillingNumber(today()),taxMode:quote?.taxMode|| (project?.defaultTaxMode==='含稅'?'含稅':'未稅'),retentionMode,retentionRate:store.num(project?.defaultRetentionRate),retentionCustom:store.num(project?.defaultRetentionAmount),retentionBase:project?.defaultRetentionBase==='preTax'?'preTax':'taxIncluded',invoiceChoice,mode:'merged',details,selected:new Set(actual.map((detail)=>detail.key))};
    draft.projectDefaultsSnapshot={configured:['none','5','10','custom'].includes(project?.defaultRetentionMode)&&['no_invoice','invoice_required'].includes(project?.defaultInvoiceChoice),retentionMode:draft.retentionMode,retentionRate:draft.retentionRate,retentionCustom:draft.retentionCustom,retentionBase:draft.retentionBase,hasInvoice:invoiceChoice==='invoice_required'};
    draft.collectionDefaults=store.billingCollectionDefaults(project||{});
    Object.assign(draft,store.planBillingCollection(draft.collectionDefaults,draft.date),{collectionDateMode:'auto'});
    window.KushePhase1.navigate('billing-draft');
  }
  function billingFinancialForDisplay(id,data=store.getState()){const ui=window.KusheBillingAllowance;if(ui?.forBilling)return ui.forBilling(id,data);const ledger=data?.meta?.billingAllowances;if(ledger===undefined||Array.isArray(ledger)&&!ledger.length)return null;return store.billingFinancialState?.(id,data)||{valid:false,issues:['折讓核對元件未完整載入，請重新整理。'],hasAllowanceHistory:true,status:'待核對'}}
  function receivableFinancialForDisplay(id,data=store.getState()){const ui=window.KusheBillingAllowance;if(ui?.forReceivable)return ui.forReceivable(id,data);const ledger=data?.meta?.billingAllowances;if(ledger===undefined||Array.isArray(ledger)&&!ledger.length)return null;return store.receivableFinancialState?.(id,data)||{valid:false,issues:['折讓核對元件未完整載入，請重新整理。'],hasAllowanceHistory:true,status:'待核對'}}
  function financialReceipt(row,state=store.getState()){
    const financial=billingFinancialForDisplay(row.id,state);
    if(!financial)return store.billingReceiptState(row);
    if(financial.valid===false)return {receivable:state.receivables.find(ar=>String(ar.id)===String(row.receivableId)||String(ar.billingId)===String(row.id)),received:NaN,unreceived:NaN,status:'待核對',financial};
    const settlement=financial.settlement,receivable=state.receivables.find(ar=>String(ar.id)===String(financial.receivableId||row.receivableId))||state.receivables.find(ar=>String(ar.billingId)===String(row.id));
    return {receivable,received:settlement.received,unreceived:settlement.outstanding,status:financial.valid===false?'待核對':settlement.outstanding>0?(settlement.received>0?'部分收款':'未收'):'已收',financial};
  }
  function buildBillingPresentation(row,state=store.getState()){
    const receipt=financialReceipt(row,state),financial=receipt.financial,invoice=invoiceState(row),customerName=store.customerDisplayName?.(row,row.customerName||'',state)??(row.customerName||state.customers.find((item)=>item.id===row.customer)?.name||''),projectName=row.projectName||state.projects.find((item)=>item.id===row.project)?.name||'';
    const mappedLines=(store.billingDocumentLines?store.billingDocumentLines(row):(row.lines||[])).map((line,index)=>{const type=line.pricingType==='lump_sum'?'lump_sum':'actual',contractIndex=(row.lines||[]).slice(0,index+1).filter((item)=>item.pricingType==='lump_sum').length-1,ref=(line.sourceContractRefs||[])[0]||(row.sourceContractRefs||[])[contractIndex]||{};return {...line,type,subtotal:type==='lump_sum'?store.num(ref.billingAmount??line.price):Math.round(store.num(line.qty)*store.num(line.price)),sourceCaption:line.sourceType==='historical-supplement'?'歷史補登（不產生施工）':type==='lump_sum'?'總價進度':`${(line.sourceRefs||[]).length} 筆施工`}}),lines=window.KusheDisplaySort?.sortWorkRows?window.KusheDisplaySort.sortWorkRows(mappedLines):mappedLines;
    return {...row,sourceRecord:row,customerName,projectName,receipt,financial,invoice,invoiceText:invoiceLabel(invoice),originalGrossAmount:row.grossTotal||store.num(row.amount)+store.num(row.tax),grossAmount:financial?.valid===false?NaN:financial?.effective?.grossTotal??(row.grossTotal||store.num(row.amount)+store.num(row.tax)),receivableAmount:financial?.valid===false?NaN:financial?.effective?.receivable??row.total,retentionAmount:financial?.valid===false?NaN:financial?.effective?.retention??row.retention,retentionOutstanding:financial?.valid===false?NaN:financial?.settlement?.retentionOutstanding??Math.max(0,store.num(row.retention)-store.num(row.retentionReceived)),canEdit:store.billingEditable(row.id),canDelete:store.billingDeletable(row.id),lineCount:lines.length,houseCount:new Set(lines.map((line)=>String(line.house||'').trim()).filter(Boolean)).size,lines};
  }
  function billingRows(){
    const state=store.getState(),match=(row,f)=>{
      const receipt=financialReceipt(row,state),query=f.query.toLocaleLowerCase('zh-Hant');
      if(f.month&&monthOf(row.date)!==f.month)return false;if(f.customer&&row.customer!==f.customer)return false;if(f.project&&row.project!==f.project)return false;if(f.receipt&&receipt.status!==f.receipt)return false;if(f.invoice&&invoiceState(row)!==f.invoice)return false;
      return !query||`${row.number} ${store.customerDisplayName?.(row,row.customerName||'',state)??(row.customerName||'')} ${row.customerName||''} ${row.projectName||''} ${row.invoiceNo||''}`.toLocaleLowerCase('zh-Hant').includes(query);
    };
    return (billingDocumentGroupsApi()?billingDocumentGroupsApi().filterRows(state.billings,'billing',billingFilters,match):state.billings.filter(r=>match(r,billingFilters))).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
  }
  function renderMobileBillingCards(rows){return `<section class="mobile-billings" aria-label="請款單手機清單">${rows.map((row)=>{const selected=billingSelections.has(row.id),disabled=!selected&&Boolean(billingSelectionCustomer)&&!window.KusheBillingBundlePrint.sameCustomer(billingSelectionCustomer,row.sourceRecord),secondary=[['日期',row.date],['明細',`${row.lineCount} 筆`],['戶別',row.houseCount?`${row.houseCount} 戶`:''],['保留款',store.num(row.retentionAmount)>0?money(row.retentionAmount):''],['發票',row.invoiceText],['發票號碼',row.invoiceNo]].filter(([,value])=>value!==''&&value!=null);return `<article class="mobile-card mobile-billing-card"><header><div><span>${esc(row.customerName||'—')}</span><h3>${esc(row.projectName||'—')}</h3><small>${esc(row.number||'—')}${row.financial?.hasAllowance?' · 已有折讓':''}</small></div><div class="mobile-billing-amount"><span>應收金額</span><strong>${money(row.receivableAmount)}</strong><em class="commission-status ${row.receipt.status==='已收'?'settled':row.receipt.status==='部分收款'?'partial':''}">${esc(row.receipt.status)}</em></div></header><div class="mobile-meta-row">${secondary.map(([label,value])=>`<span><small>${esc(label)}</small><b>${esc(value)}</b></span>`).join('')}</div><label class="mobile-billing-bundle"><input type="checkbox" data-billing-bundle-select="${esc(row.id)}" ${selected?'checked':''} ${disabled?'disabled title="合併請款只能選擇同一客戶／設計公司的請款單"':''}><span>選入合併請款 PDF</span></label><div class="mobile-action-primary"><button class="commission-link" type="button" data-billing-detail="${esc(row.id)}">查看</button><button class="commission-link" type="button" data-billing-discount-readonly="${esc(row.id)}">議價／折讓</button>${row.canEdit?`<button class="commission-link" type="button" data-billing-edit="${esc(row.id)}">編輯</button>`:''}</div>${row.canDelete?`<details class="mobile-action-more"><summary>更多操作</summary><div class="mobile-action-more-panel"><button class="commission-secondary danger" type="button" data-billing-delete="${esc(row.id)}">刪除請款單</button></div></details>`:''}</article>`}).join('')||'<p class="billing-empty">此篩選條件下沒有請款單。</p>'}</section>`}
  function renderMobileBillingDetail(row){return `<div class="mobile-billing-detail">${row.lines.map((line)=>{const meta=[['戶別',line.house],['數量／單位',`${line.qty??0} ${line.unit||''}`.trim()],['單價',line.sourceType==='historical-supplement'?'$'+Number(line.price).toLocaleString('zh-TW',{maximumFractionDigits:4}):money(line.price)],['小計',money(line.subtotal)],['來源',line.sourceCaption]].filter(([,value])=>value!==''&&value!=null);return `<article class="mobile-detail-card"><span>${esc(line.date||'—')}</span><h4>${esc(line.item||'—')}</h4><div class="mobile-meta-row">${meta.map(([label,value])=>`<span><small>${esc(label)}</small><b>${esc(value)}</b></span>`).join('')}</div></article>`}).join('')||'<p class="billing-empty">沒有請款明細。</p>'}</div>`}
  function selectOptions(rows,selected,label){const state=store.getState(),key=['customers','projects','banks'].find((name)=>rows===state[name]),source=key?store.masterOptions(key):rows;return `<option value="">${label}</option>${source.map((row)=>`<option value="${esc(row.id)}" ${row.id===selected?'selected':''}>${esc(row.name||'—')}</option>`).join('')}`}
  // P31-2: keep the document action visible in the original selection toolbar.
  // Readiness checks are UI-only: no loading, repair, grouping, or persistence here.
  function billingDocumentGroupsApi(){
    const api=window.KusheBillingGroups;
    return api&&['filterRows','mountList','activeFor','openEditor'].every(key=>typeof api[key]==='function')
      &&['externalBillingDocumentIndex','externalBillingContext','saveExternalBillingDocument'].every(key=>typeof store[key]==='function')?api:null;
  }
  function billingDocumentEntryNotice(message){
    const node=$('#billingDocumentEntryNotice');if(!node)return;
    node.textContent=message||'';node.hidden=!message;
  }
  function billingSelectionToolbar(rows){
    const count=rows.length,ready=Boolean(billingDocumentGroupsApi());
    const hint=!ready?'對外合併功能未完整載入。請先保留未儲存內容，再重新整理 BETA；不要清除瀏覽器資料。':count<2?'請勾選同一客戶至少 2 張原請款單。':'可編輯合併後的對外明細；原發票與應收各自保留。';
    return `<section class="billing-bundle-toolbar billing-document-actions" aria-label="請款文件操作" data-entry-version="p31-2-actions-1"><div class="billing-document-selection"><span class="billing-document-count" aria-hidden="true">${count}</span><div><strong aria-live="polite">已選 ${count} 張<span class="billing-document-customer">${count?esc(store.customerDisplayName?.(rows[0],rows[0]?.customerName||'同一客戶')??(rows[0]?.customerName||'同一客戶')):''}</span></strong><p class="billing-document-hint" id="billingDocumentEntryHint">${ready?esc(hint):'只整理對外文件，不新增施工、發票或應收。'}</p></div></div><div class="billing-document-buttons"><button class="commission-primary" id="createExternalBillingDocument" data-bg-create type="button" aria-describedby="billingDocumentEntryHint billingDocumentEntryNotice" ${count<2||!ready?'disabled':''}><span class="billing-document-plus" aria-hidden="true">＋</span><span>建立對外合併請款</span></button><button class="commission-secondary" id="exportBillingBundle" type="button" title="直接組合原單內容，不編輯對外明細" ${count>=2?'':'disabled'}>原單合併 PDF</button><button class="billing-document-clear" id="clearBillingBundleSelection" type="button" ${count?'':'disabled'}>清除選取</button></div><div class="billing-document-extra" data-bg-document-tools hidden></div><p id="billingDocumentEntryNotice" class="billing-document-entry-notice" role="status" aria-live="polite" ${ready?'hidden':''}>${ready?'':esc(hint)}</p></section>`;
  }
  function openSelectedExternalBillingDocument(){
    const api=billingDocumentGroupsApi(),rows=selectedBillingRows();
    if(!api){billingDocumentEntryNotice('對外合併功能未完整載入。請先保留未儲存內容，再重新整理 BETA；不要清除瀏覽器資料。');return}
    if(rows.length<2){billingDocumentEntryNotice('請先勾選同一客戶至少 2 張原請款單。');return}
    // The existing editor performs source, customer, membership and amount validation.
    // Opening it does not save a document; explicit confirmation remains required.
    try{api.openEditor(rows.map(row=>String(row.id)))}catch(error){billingDocumentEntryNotice('無法開啟對外合併請款：'+(error.message||String(error))+'。尚未儲存，原單不變。')}
  }
  function billingCustomerIdentity(row){return window.KusheBillingBundlePrint?.customerIdentity(row)||''}
  function selectedBillingRows(){const rows=store.getState().billings||[],byId=new Map(rows.map((row)=>[row.id,row]));for(const id of [...billingSelections])if(!byId.has(id))billingSelections.delete(id);const selected=[...billingSelections].map((id)=>byId.get(id)).filter(Boolean);billingSelectionCustomer=selected[0]||null;return selected}
  function clearBillingSelection(shouldRender=true){billingSelections.clear();billingSelectionCustomer=null;if(shouldRender&&billingActive)renderBillingList()}
  function toggleBillingSelection(row,checked){const identity=billingCustomerIdentity(row);if(checked){if(!identity){window.KushePhase1.toast('此請款缺少可辨識的客戶資料，無法加入合併請款');return false}if(billingSelectionCustomer&&!window.KusheBillingBundlePrint.sameCustomer(billingSelectionCustomer,row)){window.KushePhase1.toast('合併請款只能選擇同一客戶／設計公司的請款單');return false}billingSelectionCustomer=row;billingSelections.add(row.id)}else{billingSelections.delete(row.id);if(!billingSelections.size)billingSelectionCustomer=null}return true}
  function billingPrintDisplayAmounts(view){
    if(window.KusheBillingAdjustmentPrint)return window.KusheBillingAdjustmentPrint.displayAmounts(view);
    if(view.billingAdjustment)throw new Error('折讓列印核對元件尚未載入，請重新整理。');
    return {untaxed:view.salesAmount,tax:view.taxAmount,grossTotal:view.totalAmount,retention:view.retentionAmount,receivable:view.receivableAmount};
  }
  function openCombinedBillingConfirm(){
    const rows=selectedBillingRows();
    if(rows.length<2){window.KushePhase1.toast('請至少選擇 2 張請款單');return}
    let view;try{view=window.KusheBillingBundlePrint.buildCombinedView(rows)}catch(error){window.KushePhase1.toast(error.message||String(error));return}
    closeOverlay();
    const overlay=document.createElement('div'),dateLabel=view.dateStart===view.dateEnd?view.dateStart:`${view.dateStart} ～ ${view.dateEnd}`,hasAdjustment=Boolean(view.billingAdjustment),currentTotals=billingPrintDisplayAmounts({...view.totals,billingAdjustment:view.billingAdjustment});
    overlay.className='erp-detail-overlay billing-bundle-confirm-layer';
    overlay.innerHTML=`<section class="erp-detail-card billing-bundle-confirm" role="dialog" aria-modal="true" aria-labelledby="billingBundleConfirmTitle"><header><div><span>對外 PDF Bundle</span><h2 id="billingBundleConfirmTitle">確認合併匯出請款 PDF</h2><p>${esc(view.customer)}｜${view.projects.length} 個案場</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><div class="erp-detail-body"><div class="billing-bundle-meta"><span>客戶<b>${esc(view.customer)}</b></span><span>選取請款單<b>${view.billings.length} 張</b></span><span>案場數<b>${view.projects.length} 個</b></span><span>請款日期範圍<b>${esc(dateLabel||'—')}</b></span><span class="wide">來源請款單號<b>${view.billings.map((row)=>esc(row.number||'—')).join('、')}</b></span></div>${hasAdjustment?`<p class="billing-bundle-safety-note" data-bundle-adjustment-note>下列為已納入正式折讓／撤銷的目前金額。原施工明細保留；原請款總額 ${money(view.totals.totalAmount)}，累計有效折讓 ${money(view.billingAdjustment.adjustment.grossTotal)}。</p>`:''}<div class="commission-table-wrap"><table class="commission-table billing-bundle-confirm-table"><thead><tr><th>案場</th><th>請款單號</th><th class="num">${hasAdjustment?'目前請款總額':'請款總額'}</th><th class="num">保留款</th><th class="num">本期應收</th></tr></thead><tbody>${view.billings.map((row)=>{const amounts=billingPrintDisplayAmounts(row);return `<tr><td><b>${esc(row.projectName||'—')}</b></td><td>${esc(row.number||'—')}</td><td class="num">${money(amounts.grossTotal)}</td><td class="num">${money(amounts.retention)}</td><td class="num"><b>${money(amounts.receivable)}</b></td></tr>`}).join('')}</tbody></table></div><dl class="billing-bundle-totals" ${hasAdjustment?'data-bundle-current-summary':''}><div><dt>${hasAdjustment?'目前請款總額':'請款總額'}</dt><dd>${money(currentTotals.grossTotal)}</dd></div><div><dt>保留款合計</dt><dd>${money(currentTotals.retention)}</dd></div><div class="emphasis"><dt>本期應收合計</dt><dd>${money(currentTotals.receivable)}</dd></div></dl><p class="billing-bundle-safety-note">僅組合對外 PDF；原請款單、案場、應收與收款資料維持各自獨立。</p></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button>${hasAdjustment?'<button type="button" class="commission-secondary" data-export-original-billing-bundle>原請款留存 PDF</button>':''}<button type="button" class="commission-primary" data-export-billing-bundle>${hasAdjustment?'匯出目前合併 PDF':'匯出合併 PDF'}</button></footer></section>`;
    document.body.appendChild(overlay);
    $$('[data-close-detail]',overlay).forEach((button)=>button.onclick=closeOverlay);overlay.onclick=(event)=>{if(event.target===overlay)closeOverlay()};overlay.onkeydown=(event)=>{if(event.key==='Escape')closeOverlay()};
    const exportBundle=(edition)=>{try{const data=store.getState(),freshRows=rows.map(row=>data.billings.find(item=>String(item.id)===String(row.id)));if(freshRows.some(row=>!row))throw new Error('來源請款已變動，請重新選取並核對。');const fresh=window.KusheBillingBundlePrint.buildCombinedView(freshRows);if(JSON.stringify(fresh)!==JSON.stringify(view))throw new Error('請款、折讓或收款已更新，請關閉後重新核對目前合併金額。');window.KusheBillingBundlePrint.export(freshRows,{edition})}catch(error){window.KushePhase1.toast(error.message||String(error))}};
    $('[data-export-billing-bundle]',overlay).onclick=()=>exportBundle('current');
    $('[data-export-original-billing-bundle]',overlay)?.addEventListener('click',()=>exportBundle('original'));
  }
  // P40-15: when a source belongs to a confirmed merged document, preview the WHOLE
  // document once; never recalculate a constituent bill as a separate concession.
  function openBillingDiscountReadOnly(id,fromReceivables=false){
    try{
      // P40-15B fail closed: never silently fall back to standalone discount if
      // the original belongs to an ACTIVE combined document whose index is stale.
      const docs=store.getState()?.meta?.externalBillingDocuments;
      if(docs!==undefined&&!Array.isArray(docs))throw Error('合併請款來源格式待核對，停止試算');
      const joined=(docs||[]).filter(d=>d?.status==='active'&&Array.isArray(d.sourceIds)&&d.sourceIds.some(sourceId=>String(sourceId)===String(id)));
      if(joined.length>1)throw Error('同一張請款出現在多個有效合併文件，停止試算');
      const g=window.KusheBillingGroups?.activeFor(id);
      if(joined.length&&(!g||String(g.document?.id)!==String(joined[0].id)))
        throw Error('此請款已納入合併文件，但來源或版本待核對，禁止改以單筆折讓試算');
      if(g){
        if(!window.KusheBillingAllowance)throw Error('折讓入帳元件尚未載入，請重新整理');
        window.KusheBillingAllowance.open({externalDocumentId:g.document.id,fromReceivables});
      }else{
        if(!window.KusheBillingAllowance)throw Error('折讓入帳元件尚未載入，請重新整理');
        window.KusheBillingAllowance.open({billingId:id,fromReceivables});
      }
    }catch(error){window.KushePhase1.toast(error.message||String(error))}
  }
  function renderBillingList(){if(!billingActive)return;const state=store.getState(),rows=billingRows().map((row)=>buildBillingPresentation(row,state)),month=billingFilters.month||monthOf(today()),monthly=state.billings.filter((row)=>monthOf(row.date)===month),monthReceipt=monthly.map((row)=>financialReceipt(row,state));const billed=monthly.reduce((sum,row)=>sum+store.num(row.grossTotal||store.num(row.amount)+store.num(row.tax)),0),received=monthReceipt.reduce((sum,row)=>sum+row.received,0),unreceived=monthReceipt.reduce((sum,row)=>sum+row.unreceived,0),retention=monthly.reduce((sum,row)=>sum+buildBillingPresentation(row,state).retentionOutstanding,0);
    const selectedRows=selectedBillingRows(),selectedCount=selectedRows.length;
    $('#billingsApp').innerHTML=`<section class="commissions-heading"><div><h1>請款單管理</h1><p>管理每日施工請款、保留款、發票與應收狀態</p></div><button class="commission-primary" id="billingFromWork" type="button">＋ 從施工紀錄產生</button></section><section class="commission-kpis billing-kpis"><article data-kpi="billing.total" role="button" tabindex="0" aria-label="查看本月請款對應明細" aria-expanded="false"><span>本月請款</span><strong>${money(billed)}</strong><small>${monthly.length} 張請款單</small></article><article data-kpi="billing.received" role="button" tabindex="0" aria-label="查看本月請款已沖銷對應明細" aria-expanded="false"><span>本月已收</span><strong>${money(received)}</strong><small>依應收收款紀錄</small></article><article data-kpi="billing.open" role="button" tabindex="0" aria-label="查看本月請款未沖銷對應明細" aria-expanded="false"><span>本月未收</span><strong>${money(unreceived)}</strong><small>支援部分收款</small></article><article data-kpi="billing.retention" role="button" tabindex="0" aria-label="查看保留款未收對應明細" aria-expanded="false"><span>保留款未收</span><strong>${money(retention)}</strong><small>待後續收回</small></article></section><section class="commission-panel commission-filters"><div class="billing-filter-grid"><label><span>月份</span><input id="billingMonthFilter" type="month" value="${esc(billingFilters.month)}"></label><label><span>客戶</span><select id="billingCustomerFilter">${selectOptions(state.customers,billingFilters.customer,'全部客戶')}</select></label><label><span>案場</span><select id="billingProjectFilter">${selectOptions(state.projects,billingFilters.project,'全部案場')}</select></label><label><span>收款狀態</span><select id="billingReceiptFilter"><option value="">全部狀態</option><option ${billingFilters.receipt==='未收'?'selected':''}>未收</option><option ${billingFilters.receipt==='部分收款'?'selected':''}>部分收款</option><option ${billingFilters.receipt==='已收'?'selected':''}>已收</option></select></label><label><span>發票狀態</span><select id="billingInvoiceFilter"><option value="">全部發票狀態</option><option value="issued" ${billingFilters.invoice==='issued'?'selected':''}>已開立</option><option value="pending" ${billingFilters.invoice==='pending'?'selected':''}>未開立</option></select></label><label><span>搜尋</span><input id="billingQueryFilter" type="search" value="${esc(billingFilters.query)}" placeholder="單號、客戶、案場、發票"></label></div></section>${billingSelectionToolbar(selectedRows)}${renderMobileBillingCards(rows)}<section class="commission-panel billing-list-panel billing-desktop-list"><div class="commission-table-wrap"><table class="commission-table billing-list-table"><thead><tr><th class="billing-bundle-select-column">選取</th><th>請款單號</th><th>日期</th><th>客戶</th><th>案場</th><th class="num">請款金額</th><th class="num">保留款</th><th class="num">應收金額</th><th class="num">已收</th><th class="num">未收</th><th>發票</th><th>狀態</th><th>操作</th></tr></thead><tbody>${rows.map((row)=>{const receipt=row.receipt,editable=row.canEdit,deletable=row.canDelete,invoice=row.invoice,selected=billingSelections.has(row.id),disabled=!selected&&Boolean(billingSelectionCustomer)&&!window.KusheBillingBundlePrint.sameCustomer(billingSelectionCustomer,row);return `<tr><td class="billing-bundle-select-cell"><input type="checkbox" data-billing-bundle-select="${esc(row.id)}" ${selected?'checked':''} ${disabled?'disabled title="合併請款只能選擇同一客戶／設計公司的請款單"':''} aria-label="選取請款單 ${esc(row.number||'')}"></td><td><b>${esc(row.number||'—')}</b></td><td>${esc(row.date||'—')}</td><td>${esc(store.customerDisplayName?.(row,row.customerName||'—',state)??(row.customerName||state.customers.find((item)=>item.id===row.customer)?.name||'—'))}</td><td>${esc(row.projectName||state.projects.find((item)=>item.id===row.project)?.name||'—')}</td><td class="num">${money(row.grossAmount)}</td><td class="num">${money(row.retentionAmount)}</td><td class="num"><b>${money(row.receivableAmount)}</b></td><td class="num">${money(receipt.received)}</td><td class="num">${money(receipt.unreceived)}</td><td><div class="invoice-list-cell"><span class="invoice-status-badge ${invoice}">${row.invoiceText}</span><small>${esc(row.invoiceNo||'—')}</small></div></td><td><span class="commission-status ${receipt.status==='已收'?'settled':receipt.status==='部分收款'?'partial':''}">${receipt.status}</span></td><td><div class="billing-row-actions k40-row-actions"><button class="commission-link" type="button" data-billing-detail="${esc(row.id)}">查看</button><details class="k40-row-menu" data-k40-row-menu><summary aria-label="${esc(row.number||row.projectName||'請款單')}：更多操作">更多</summary><div class="k40-row-menu-panel" data-k40-row-menu-panel><button class="commission-link" type="button" data-billing-discount-readonly="${esc(row.id)}">議價／折讓</button>${editable?`<button class="commission-link" type="button" data-billing-edit="${esc(row.id)}">編輯</button>`:''}${deletable?`<button class="commission-secondary danger compact" type="button" data-billing-delete="${esc(row.id)}">刪除</button>`:''}</div></details></div></td></tr>`}).join('')||'<tr><td colspan="13" class="billing-empty">此篩選條件下沒有請款單。</td></tr>'}</tbody></table></div></section>`;
    const invoiceFilter=$('#billingInvoiceFilter');invoiceFilter.innerHTML=`<option value="">全部發票狀態</option><option value="no_invoice" ${billingFilters.invoice==='no_invoice'?'selected':''}>免開發票</option><option value="invoice_pending" ${billingFilters.invoice==='invoice_pending'?'selected':''}>待開發票</option><option value="invoiced" ${billingFilters.invoice==='invoiced'?'selected':''}>已開發票</option>`;
    $('#billingFromWork').onclick=()=>window.KushePhase1.navigate('unbilled-work');
    const bindings=[['billingMonthFilter','month'],['billingCustomerFilter','customer'],['billingProjectFilter','project'],['billingReceiptFilter','receipt'],['billingInvoiceFilter','invoice']];bindings.forEach(([id,key])=>$(`#${id}`).onchange=(event)=>{billingFilters[key]=event.target.value;renderBillingList()});bindImeSafeSearch($('#billingQueryFilter'),(value)=>{billingFilters.query=value},renderBillingList,160);$$('[data-billing-bundle-select]').forEach((input)=>input.onchange=()=>{const row=stateFor(input.dataset.billingBundleSelect);if(!row||!toggleBillingSelection(row,input.checked)){input.checked=false;return}renderBillingList()});$('#clearBillingBundleSelection').onclick=()=>clearBillingSelection();$('#exportBillingBundle').onclick=openCombinedBillingConfirm;$('#createExternalBillingDocument').onclick=openSelectedExternalBillingDocument;$$('[data-billing-detail]').forEach((button)=>button.onclick=()=>openBillingDetail(button.dataset.billingDetail));$$('[data-billing-discount-readonly]').forEach((button)=>button.onclick=()=>openBillingDiscountReadOnly(button.dataset.billingDiscountReadonly));$$('[data-billing-edit]').forEach((button)=>button.onclick=()=>openBillingEditor(button.dataset.billingEdit));$$('[data-billing-delete]').forEach((button)=>button.onclick=()=>confirmDeleteBilling(button.dataset.billingDelete));
    if(pendingDetailId){const id=pendingDetailId;pendingDetailId='';setTimeout(()=>openBillingDetail(id),0)}
  }
  function closeOverlay(){document.querySelector('.erp-detail-overlay')?.remove()}
  function retentionEditorMode(row){return store.billingRetentionKind(row)}
  function billingCollectionEditValues(form,row){
    const ar=store.billingReceiptState(row).receivable||{},prior={dueDate:ar.dueDate??row.dueDate??'',paymentTerms:row.paymentTerms??ar.paymentTerms??''},changes={};
    for(const key of ['dueDate','paymentTerms']){const input=form.elements[key];if(input&&input.value!==prior[key])changes[key]=input.value;}
    return changes;
  }
  function billingEditValues(form,row){const retentionKind=$('[name="retentionKind"]',form).value,invoiceChoice=$('[name="invoiceChoice"]:checked',form)?.value||'no_invoice',lines=$$('[data-billing-edit-line]',form).map((tr)=>{const type=tr.dataset.pricingType;return {id:tr.dataset.lineId||'',contractKey:tr.dataset.contractKey||'',date:$('[name="lineDate"]',tr).value,item:$('[name="lineItem"]',tr).value,unit:$('[name="lineUnit"]',tr).value,qty:type==='lump_sum'?1:$('[name="lineQty"]',tr).value,price:type==='lump_sum'?$('[name="lineBillingAmount"]',tr).value:$('[name="linePrice"]',tr).value,billingAmount:type==='lump_sum'?$('[name="lineBillingAmount"]',tr).value:undefined}});return {date:$('[name="date"]',form).value,...billingCollectionEditValues(form,row),billingMonth:$('[name="billingMonth"]',form).value,periodStart:$('[name="periodStart"]',form).value,periodEnd:$('[name="periodEnd"]',form).value,number:$('[name="number"]',form).value,taxMode:$('[name="taxMode"]',form).value,retentionMode:['5','10'].includes(retentionKind)?retentionKind:retentionKind.startsWith('custom_')?'custom':'none',retentionRate:retentionKind==='custom_rate'?$('[name="retentionRate"]',form).value:0,retentionCustom:retentionKind==='custom_amount'?$('[name="retentionCustom"]',form).value:0,retentionBase:$('[name="retentionBase"]',form).value,invoiceStatus:invoiceChoice==='no_invoice'?'no_invoice':'invoice_pending',invoiceNo:invoiceChoice==='no_invoice'?'':$('[name="invoiceNo"]',form).value,invoiceDate:invoiceChoice==='no_invoice'?'':$('[name="invoiceDate"]',form).value,note:$('[name="note"]',form).value,lines};}
  function refreshBillingEditor(form,row){const values=billingEditValues(form,row),totals=store.calculateBilling(values),kind=$('[name="retentionKind"]',form).value;$$('[data-billing-edit-line]',form).forEach((tr)=>{const type=tr.dataset.pricingType,amount=type==='lump_sum'?Number($('[name="lineBillingAmount"]',tr).value)||0:(Number($('[name="lineQty"]',tr).value)||0)*(Number($('[name="linePrice"]',tr).value)||0);$('[data-line-subtotal]',tr).textContent=money(Math.round(amount))});$('#billingEditRetentionRate',form).hidden=kind!=='custom_rate';$('#billingEditRetentionCustom',form).hidden=kind!=='custom_amount';$('#billingEditInvoiceFields',form).hidden=values.invoiceStatus==='no_invoice';[['editConstruction',totals.constructionAmount],['editUntaxed',totals.untaxed],['editTax',totals.tax],['editGross',totals.grossTotal],['editRetention',totals.retention],['editReceivable',totals.receivable]].forEach(([id,value])=>{const node=$(`#${id}`,form);if(node)node.textContent=!kind&&['editRetention','editReceivable'].includes(id)?'待確認':money(value)})}
  function openBillingEditor(id){const row=stateFor(id);if(!row)return;if(!store.billingEditable(id)){window.KushePhase1.toast('此請款已進入收款／正式帳務流程，金額資料已鎖定');return}const mode=retentionEditorMode(row),invoice=invoiceState(row);closeOverlay();const overlay=document.createElement('div');overlay.className='erp-detail-overlay';overlay.innerHTML=`<section class="erp-detail-card" role="dialog" aria-modal="true"><header><div><span>安全編輯請款單</span><h2>${esc(row.number||'—')}</h2><p>${esc(store.customerDisplayName?.(row,row.customerName||'—')??(row.customerName||'—'))}｜${esc(row.projectName||'—')}（客戶與案場不可修改）</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><form id="billingEditForm"><div class="erp-detail-body"><div class="billing-document-head"><label><span>請款日期</span><input name="date" type="date" value="${esc(row.date||today())}" required></label><label><span>請款期間／月份</span><input name="billingMonth" type="month" value="${esc(row.billingMonth||monthOf(row.date))}" required></label><label><span>請款單號</span><input name="number" value="${esc(row.number||'')}" required></label><label><span>稅額方式</span><select name="taxMode"><option value="未稅" ${row.taxMode!=='含稅'?'selected':''}>未稅</option><option value="含稅" ${row.taxMode==='含稅'?'selected':''}>含稅</option></select></label><label><span>期間起日</span><input name="periodStart" type="date" value="${esc(row.periodStart||'')}"></label><label><span>期間迄日</span><input name="periodEnd" type="date" value="${esc(row.periodEnd||'')}"></label></div><section class="billing-options billing-collection-settings"><h2>預計收款與付款條件</h2><div class="billing-field-grid"><label><span>預計收款日（選填）</span><input name="dueDate" type="date" value="${esc(store.billingReceiptState(row).receivable?.dueDate??row.dueDate??'')}" min="${esc(row.date||'')}"></label><label><span>付款條件（選填）</span><textarea name="paymentTerms" maxlength="1000">${esc(row.paymentTerms??store.billingReceiptState(row).receivable?.paymentTerms??'')}</textarea></label></div></section><div class="commission-table-wrap billing-edit-table-wrap"><table class="commission-table billing-edit-table"><colgroup><col class="billing-edit-date"><col class="billing-edit-house"><col class="billing-edit-item"><col class="billing-edit-unit"><col class="billing-edit-qty"><col class="billing-edit-price"><col class="billing-edit-subtotal"><col class="billing-edit-source"></colgroup><thead><tr><th>施工日期</th><th>戶別</th><th>施工項目</th><th>單位</th><th class="num">數量</th><th class="num">單價</th><th class="num">小計</th><th>來源</th></tr></thead><tbody>${(row.lines||[]).map((line,index)=>{const type=line.pricingType==='lump_sum'?'lump_sum':'actual',contractIndex=(row.lines||[]).slice(0,index+1).filter((item)=>item.pricingType==='lump_sum').length-1,ref=(line.sourceContractRefs||[])[0]||(row.sourceContractRefs||[])[contractIndex]||{},subtotal=type==='lump_sum'?store.num(ref.billingAmount??line.price):Math.round(store.num(line.qty)*store.num(line.price));return `<tr data-billing-edit-line data-line-id="${esc(line.id||'')}" data-pricing-type="${type}" data-contract-key="${esc(ref.contractKey||'')}"><td><input name="lineDate" value="${esc(line.date||row.date||'')}"></td><td class="billing-edit-house-value"><span class="billing-edit-house-pill">${esc(line.house||'—')}</span></td><td><input name="lineItem" value="${esc(line.item||'')}" required></td><td><input name="lineUnit" value="${esc(line.unit||'')}"></td><td>${type==='lump_sum'?'<span>1</span>':`<input name="lineQty" type="number" min="0" step="any" value="${store.num(line.qty)}">`}</td><td>${type==='lump_sum'?`<input name="lineBillingAmount" type="number" min="1" step="1" value="${store.num(ref.billingAmount??line.price)}" aria-label="本次請款金額">`:`<input name="linePrice" type="number" min="0" step="any" value="${store.num(line.price)}">`}</td><td class="num"><b data-line-subtotal>${money(subtotal)}</b></td><td><span class="billing-edit-source-caption">${type==='lump_sum'?'總價進度':`${(line.sourceRefs||[]).length} 筆施工`}</span></td></tr>`}).join('')}</tbody></table></div><section class="billing-config-grid"><article class="commission-panel billing-options"><h2>稅務、保留款與發票</h2><div class="billing-field-grid"><label><span>保留款</span><select name="retentionKind" required>${mode==='custom_review'?'<option value="" selected disabled>請確認自訂金額或比例</option>':''}<option value="none" ${mode==='none'?'selected':''}>無保留款</option><option value="5" ${mode==='5'?'selected':''}>5%</option><option value="10" ${mode==='10'?'selected':''}>10%</option><option value="custom_rate" ${mode==='custom_rate'?'selected':''}>自訂比例</option><option value="custom_amount" ${mode==='custom_amount'?'selected':''}>自訂金額</option></select></label><label><span>計算基準</span><select name="retentionBase"><option value="preTax" ${row.retentionBase==='preTax'?'selected':''}>未稅金額</option><option value="taxIncluded" ${row.retentionBase!=='preTax'?'selected':''}>含稅金額</option></select></label><label id="billingEditRetentionRate"><span>自訂比例 %</span><input name="retentionRate" type="number" min="0" max="100" step="0.1" value="${store.num(row.retentionRate)}"></label><label id="billingEditRetentionCustom"><span>自訂金額</span><input name="retentionCustom" type="number" min="0" step="1" value="${['custom_amount','custom_review'].includes(mode)?store.num(row.retentionCustom??row.retentionAmount??row.retention):0}"></label></div><fieldset class="billing-invoice-choice"><legend>發票狀態</legend><label><input name="invoiceChoice" type="radio" value="no_invoice" ${invoice==='no_invoice'?'checked':''}><span>不開發票</span></label><label><input name="invoiceChoice" type="radio" value="invoice_required" ${invoice!=='no_invoice'?'checked':''}><span>需要開發票</span></label></fieldset><div id="billingEditInvoiceFields" class="billing-field-grid"><label><span>發票號碼</span><input name="invoiceNo" value="${esc(row.invoiceNo||'')}" placeholder="尚未取得可先留空"></label><label><span>發票日期</span><input name="invoiceDate" type="date" value="${esc(row.invoiceDate||row.date||today())}"></label></div><label class="billing-note"><span>請款備註</span><textarea name="note">${esc(row.note||'')}</textarea></label></article><article class="commission-panel billing-totals"><h2>金額摘要</h2><dl><div><dt>施工／進度金額</dt><dd id="editConstruction">$0</dd></div><div><dt>未稅金額</dt><dd id="editUntaxed">$0</dd></div><div><dt>稅額 5%</dt><dd id="editTax">$0</dd></div><div class="billing-total-main"><dt>本次請款總額</dt><dd id="editGross">$0</dd></div><div><dt>－ 保留款</dt><dd id="editRetention">$0</dd></div><div class="billing-receivable-main"><dt>本次應收金額</dt><dd id="editReceivable">$0</dd></div></dl></article></section></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary">儲存修改</button></footer></form></section>`;document.body.appendChild(overlay);$$('[data-close-detail]',overlay).forEach((button)=>button.onclick=closeOverlay);overlay.onclick=(event)=>{if(event.target===overlay)closeOverlay()};const form=$('#billingEditForm',overlay);form.elements.date.addEventListener('input',()=>{form.elements.dueDate.min=form.elements.date.value;});$('.billing-edit-table-wrap',form).scrollLeft=0;$$('input,select,textarea',form).forEach((input)=>{input.addEventListener('input',()=>refreshBillingEditor(form,row));input.addEventListener('change',()=>refreshBillingEditor(form,row))});refreshBillingEditor(form,row);form.onsubmit=async(event)=>{event.preventDefault();const submit=$('button[type="submit"]',form);submit.disabled=true;try{if(!form.elements.retentionKind.value)throw new Error('請先確認保留款為自訂金額或自訂比例');const updated=await store.updateBilling(id,billingEditValues(form,row));closeOverlay();renderBillingList();openBillingDetail(updated.id);window.KushePhase1.toast(`請款單 ${updated.number} 已更新，應收同步完成`)}catch(error){window.KushePhase1.toast(error.message||String(error));submit.disabled=false}}}
  async function confirmDeleteBilling(id){const row=stateFor(id);if(!row)return;if(!store.billingDeletable(id)){window.KushePhase1.toast('此請款已進入收款／正式帳務流程，無法刪除');return}if(!window.confirm(`確定刪除請款單 ${row.number||''}？\n對應應收會一併移除，施工來源會恢復為未請款。\n此動作無法復原。`))return;try{await store.deleteBilling(id);closeOverlay();renderBillingList();window.KushePhase1.toast(`請款單 ${row.number||''} 已刪除，應收與待請款來源已同步恢復`)}catch(error){window.KushePhase1.toast(error.message||String(error))}}
  function openBillingDetail(id){
    const sourceRow=stateFor(id);if(!sourceRow)return;const documentInfo=store.billingDocumentState?.(id);const row=buildBillingPresentation(sourceRow),receipt=row.receipt,lines=row.lines,editable=row.canEdit,deletable=row.canDelete;closeOverlay();const overlay=document.createElement('div');overlay.className='erp-detail-overlay';
    overlay.innerHTML=`<section class="erp-detail-card" role="dialog" aria-modal="true"><header><div><span>請款單</span><h2>${esc(row.number||'—')}</h2><p>${esc(row.customerName||'—')}｜${esc(row.projectName||'—')}</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><div class="erp-detail-body"><div class="billing-detail-meta"><span>請款日期<b>${esc(row.date||'—')}</b></span><span>預計收款日<b>${esc(receipt.receivable?.dueDate||row.dueDate||'未設定')}</b></span>${row.paymentTerms?`<span>付款條件<b>${esc(row.paymentTerms)}</b></span>`:''}<span>請款期間<b>${esc(row.periodStart||row.billingMonth||'—')} ～ ${esc(row.periodEnd||row.billingMonth||'—')}</b></span><span>稅額方式<b>${esc(row.taxMode||'未稅')}</b></span><span>發票號碼<b>${esc(row.invoiceNo||'尚未開立')}</b></span></div><div class="commission-table-wrap billing-desktop-detail"><table class="commission-table"><thead><tr><th>施工日期</th><th>施工項目</th><th>單位</th><th class="num">單價</th><th class="num">數量</th><th class="num">小計</th><th>來源</th></tr></thead><tbody>${lines.map((line)=>`<tr><td>${esc(line.date||'—')}</td><td><b>${esc(line.item||'—')}</b>${line.sourceType==='historical-supplement'&&line.house?`<small>${esc(line.house)}</small>`:''}</td><td>${esc(line.unit||'—')}</td><td class="num">${line.sourceType==='historical-supplement'?'$'+Number(line.price).toLocaleString('zh-TW',{maximumFractionDigits:4}):money(line.price)}</td><td class="num">${line.qty||0}</td><td class="num">${money(line.subtotal)}</td><td>${esc(line.sourceCaption||'—')}</td></tr>`).join('')}</tbody></table></div>${renderMobileBillingDetail(row)}<div class="billing-detail-summary"><span>未稅金額<b>${money(row.amount)}</b></span><span>稅額<b>${money(row.tax)}</b></span><span>請款總額<b>${money(row.grossAmount)}</b></span><span>保留款<b>${money(row.retentionAmount)}</b></span><span>應收金額<b>${money(row.receivableAmount)}</b></span><span>未收餘額<b>${money(receipt.unreceived)}</b></span></div>${editable?'':'<p class="billing-merge-hint">此請款已進入收款／正式帳務流程，金額資料已鎖定。</p>'}<form class="billing-invoice-editor" id="billingInvoiceEditor"><label><input name="hasInvoice" type="checkbox" ${row.hasInvoice||row.invoiceNo?'checked':''}> 是否開立發票</label><label><span>發票號碼</span><input name="invoiceNo" value="${esc(row.invoiceNo||'')}" placeholder="可於請款建立後補填"></label><label><span>發票日期</span><input name="invoiceDate" type="date" value="${esc(row.invoiceDate||row.date||today())}"></label><button type="submit" class="commission-secondary">儲存發票資料</button></form></div><footer><button type="button" class="commission-secondary" data-close-detail>關閉</button>${editable?`<button type="button" class="commission-secondary" data-edit-billing="${esc(row.id)}">編輯請款單</button>`:''}${deletable?`<button type="button" class="commission-secondary danger" data-delete-billing="${esc(row.id)}">刪除請款單</button>`:''}<button type="button" class="commission-secondary" data-billing-discount-readonly>議價／折讓紀錄</button>${receipt.receivable?`<button type="button" class="commission-primary" data-open-receivable="${esc(receipt.receivable.id)}">查看應收帳款</button>`:''}</footer></section>`;
    document.body.appendChild(overlay);
    const detailHeader=$('.erp-detail-card>header',overlay),closeButton=$('[data-close-detail]',detailHeader);
    if(detailHeader&&closeButton){const actions=document.createElement('div'),hasPrintHistory=Boolean(row.financial?.hasAllowanceHistory);actions.className='billing-print-actions';actions.innerHTML='<button type="button" class="commission-primary" data-export-billing>'+(hasPrintHistory?'目前請款 PDF':'匯出 PDF')+'</button><button type="button" class="commission-secondary" data-print-billing>'+(hasPrintHistory?'列印目前請款':'列印')+'</button>'+(hasPrintHistory?'<button type="button" class="commission-secondary" data-export-original-billing>原請款留存 PDF</button>':'');detailHeader.insertBefore(actions,closeButton);$('[data-export-billing]',actions).onclick=()=>window.KusheBillingPrint?.export(sourceRow,{edition:'current'});$('[data-print-billing]',actions).onclick=()=>window.KusheBillingPrint?.print(sourceRow,{edition:'current'});$('[data-export-original-billing]',actions)?.addEventListener('click',()=>window.KusheBillingPrint?.export(sourceRow,{edition:'original'}))}
    $$('[data-close-detail]',overlay).forEach((button)=>button.onclick=closeOverlay);overlay.onclick=(event)=>{if(event.target===overlay)closeOverlay()};$('[data-edit-billing]',overlay)?.addEventListener('click',()=>openBillingEditor(id));$('[data-billing-discount-readonly]',overlay)?.addEventListener('click',()=>openBillingDiscountReadOnly(id));$('[data-delete-billing]',overlay)?.addEventListener('click',()=>confirmDeleteBilling(id));$('[data-open-receivable]',overlay)?.addEventListener('click',()=>{pendingReceivableId=receipt.receivable.id;closeOverlay();window.KushePhase1.navigate('receivables')});
    const currentInvoiceStatus=invoiceState(row),invoiceEditor=$('#billingInvoiceEditor',overlay),metaInvoice=$$('.billing-detail-meta>span',overlay)[3];if(metaInvoice)metaInvoice.innerHTML=`發票狀態<b><span class="invoice-status-badge ${currentInvoiceStatus}">${invoiceLabel(currentInvoiceStatus)}</span></b>`;
    invoiceEditor.innerHTML=`<fieldset class="billing-invoice-choice"><legend>發票狀態</legend><label><input name="invoiceChoice" type="radio" value="no_invoice" ${currentInvoiceStatus==='no_invoice'?'checked':''}><span>不開發票</span></label><label><input name="invoiceChoice" type="radio" value="invoice_required" ${currentInvoiceStatus!=='no_invoice'?'checked':''}><span>需要開發票</span></label></fieldset><div class="billing-invoice-edit-fields" id="billingInvoiceEditFields"><label><span>發票號碼</span><input name="invoiceNo" value="${esc(row.invoiceNo||'')}" placeholder="尚未取得可先留空"></label><label><span>發票日期</span><input name="invoiceDate" type="date" value="${esc(row.invoiceDate||row.date||today())}"></label></div><button type="submit" class="commission-secondary">儲存發票資料</button>`;
    const allowanceFinancial=row.financial,protectedAmounts=!documentInfo||documentInfo.protected||Boolean(allowanceFinancial?.hasAllowanceHistory)||allowanceFinancial?.valid===false,expectedSnapshot=documentInfo?.snapshot;
    if(allowanceFinancial?.hasAllowanceHistory||allowanceFinancial?.valid===false)$('.billing-detail-summary',overlay).insertAdjacentHTML('afterend',window.KusheBillingAllowance?.summary(allowanceFinancial)||'');
    if(protectedAmounts)$$('[name="invoiceChoice"]',invoiceEditor).forEach(input=>input.disabled=true);
    const feedback=document.createElement('p');feedback.className='billing-document-feedback';feedback.setAttribute('role','status');feedback.hidden=true;invoiceEditor.append(feedback);
    const submitButton=$('button[type="submit"]',invoiceEditor);let saving=false,committed=false;
    const syncInvoiceEditor=()=>{
      const choice=$('[name="invoiceChoice"]:checked',overlay)?.value||'no_invoice';$('#billingInvoiceEditFields',overlay).hidden=choice==='no_invoice';
      if(protectedAmounts){
        if(documentInfo){const totals=documentInfo.amounts;[totals.untaxed,totals.tax,totals.grossTotal,totals.retention,totals.receivable,allowanceFinancial?.valid===false?NaN:allowanceFinancial?.settlement?.outstanding??totals.unreceived].forEach((value,index)=>{const label=$$('.billing-detail-summary b',overlay)[index];if(label)label.textContent=value===null?'待核對':money(value)})}
        return;
      }
      if(saving||committed||invoiceEditor.dataset.submitLocked)return;
      let totals;
      try{
        totals=store.billingInvoicePreview(id,choice);
        submitButton.disabled=false;feedback.hidden=true;
      }catch(error){
        submitButton.disabled=true;feedback.hidden=false;feedback.setAttribute('role','alert');
        feedback.textContent=error.message||'請先核對保留款設定';
        $$('.billing-detail-summary b',overlay).slice(0,6).forEach(label=>{label.textContent='待核對'});
        return;
      }
      [totals.untaxed,totals.tax,totals.grossTotal,totals.retention,totals.receivable,Math.max(0,totals.receivable-receipt.received)].forEach((value,index)=>{const label=$$('.billing-detail-summary b',overlay)[index];if(label)label.textContent=money(value)});
    };
    $$('[name="invoiceChoice"]',overlay).forEach(input=>input.onchange=syncInvoiceEditor);syncInvoiceEditor();
    const safeClose=()=>{if(!saving)closeOverlay()};$$('[data-close-detail]',overlay).forEach(button=>button.onclick=safeClose);overlay.onclick=event=>{if(event.target===overlay)safeClose()};
    if(!documentInfo||allowanceFinancial?.valid===false||(allowanceFinancial?.hasAllowanceHistory&&currentInvoiceStatus!=='invoice_pending')||(protectedAmounts&&documentInfo.issues.length)){submitButton.disabled=true;feedback.hidden=false;feedback.textContent=allowanceFinancial?.valid===false?(allowanceFinancial.issues||[]).join('；'):allowanceFinancial?.hasAllowanceHistory&&currentInvoiceStatus!=='invoice_pending'?'已有折讓歷程，原發票及免開票條件已鎖定。':documentInfo?.issues.join('；')||'程式版本未完整載入，請重新開啟核對。'}
    if(protectedAmounts)submitButton.textContent='儲存票號／日期';
    invoiceEditor.onsubmit=async event=>{
      event.preventDefault();if(saving||committed||submitButton.disabled||invoiceEditor.dataset.submitLocked)return;
      const fd=new FormData(invoiceEditor),values={invoiceChoice:fd.get('invoiceChoice')||(currentInvoiceStatus==='no_invoice'?'no_invoice':'invoice_required'),invoiceNo:fd.get('invoiceNo'),invoiceDate:fd.get('invoiceDate'),expectedSnapshot};
      saving=true;overlay.inert=true;submitButton.disabled=true;feedback.hidden=false;feedback.textContent='正在儲存，請勿重複送出。';
      try{if(allowanceFinancial?.hasAllowanceHistory){if(currentInvoiceStatus==='no_invoice')throw new Error('此單免開發票且已有折讓，發票條件已鎖定');await store.saveInvoice({invoiceType:'output',sourceId:id,billingId:id,invoiceNumber:values.invoiceNo,invoiceDate:values.invoiceDate,status:values.invoiceNo?'issued':'pending',expectedFinancialSnapshot:allowanceFinancial.snapshot})}else await store.updateBillingInvoice(id,values)}catch(error){
        saving=false;overlay.inert=false;const blocked=error.transactionStatus==='RECOVERY_REQUIRED';invoiceEditor.dataset.submitLocked=blocked?'true':'';submitButton.disabled=blocked;feedback.setAttribute('role','alert');feedback.textContent=blocked?'儲存狀態待核對，請勿重送或清除資料。':'未儲存：'+(error.message||String(error));return;
      }
      committed=true;saving=false;overlay.inert=false;
      try{closeOverlay();renderBillingList();openBillingDetail(id);window.KushePhase1.toast((values.invoiceChoice==='no_invoice')===(currentInvoiceStatus==='no_invoice')?'發票資料已儲存，原帳款金額未變':'發票狀態已同步至請款與應收')}catch(error){committedPresentationWarning(error)}
    };
    window.KusheHistoricalBilling?.mount(overlay,sourceRow,documentInfo,()=>{closeOverlay();renderBillingList();openBillingDetail(id)});

  }
  async function activateBilling(options={}){billingActive=true;draftActive=false;if(!ready){await store.load();ready=true}if(!billingActive)return;renderBillingList();if(options.searchTargetId)openSearchDocument('billings',options.searchTargetId,options)}
  async function activateDraft(){draftActive=true;billingActive=false;if(!ready){await store.load();ready=true}if(!draft){window.KushePhase1.toast('請先從待請款施工選擇案場');window.KushePhase1.navigate('unbilled-work');return}renderDraft()}
  function deactivateBilling(){if(document.querySelector('.k42-search-detail-overlay[data-search-detail-kind="billings"]'))closeSearchDocument?.(false);billingActive=false;window.KusheSearchInput?.cancelWithin($('#billingsApp'));clearBillingSelection(false)}function deactivateDraft(){draftActive=false}

  let receivableActive=false,pendingReceivableId='';const receivableFilters={view:'outstanding',month:'',receiptMonth:'',receiptBasis:'',customer:'',project:'',status:'',overdue:'',invoice:'',query:''},openReceiptHistories=new Set();
  function receivableRows(){const state=store.getState(),q=receivableFilters.query.toLocaleLowerCase('zh-Hant');return state.receivables.filter((row)=>{const status=store.num(row.received)>=store.num(row.amount)&&store.num(row.amount)>0?'已收':store.num(row.received)>0?'部分收款':'未收';return(!receivableFilters.month||monthOf(row.date)===receivableFilters.month)&&(!receivableFilters.status||status===receivableFilters.status)&&(!q||`${row.sourceNo||''} ${store.customerDisplayName?.(row,row.customerName||'',state)??(row.customerName||'')} ${row.customerName||''} ${row.projectName||''} ${row.invoiceNo||''}`.toLocaleLowerCase('zh-Hant').includes(q))}).sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')))}
  function renderReceivables(){if(!receivableActive)return;const rows=receivableRows(),state=store.getState(),total=rows.reduce((sum,row)=>sum+store.num(row.amount),0),received=rows.reduce((sum,row)=>sum+store.num(row.received),0);$('#receivablesApp').innerHTML=`<section class="commissions-heading"><div><h1>應收帳款</h1><p>由正式請款單建立，支援分次收款與銀行連動</p></div></section><section class="unbilled-summary receivable-summary"><article><span>應收金額</span><strong>${money(total)}</strong><small>${rows.length} 筆</small></article><article><span>已收金額</span><strong>${money(received)}</strong><small>累計收款</small></article><article><span>未收金額</span><strong>${money(Math.max(0,total-received))}</strong><small>尚待收款</small></article></section><section class="commission-panel commission-filters"><div class="receivable-filter-grid"><label><span>月份</span><input id="receivableMonth" type="month" value="${esc(receivableFilters.month)}"></label><label><span>收款狀態</span><select id="receivableStatus"><option value="">全部狀態</option><option ${receivableFilters.status==='未收'?'selected':''}>未收</option><option ${receivableFilters.status==='部分收款'?'selected':''}>部分收款</option><option ${receivableFilters.status==='已收'?'selected':''}>已收</option></select></label><label><span>搜尋</span><input id="receivableQuery" type="search" value="${esc(receivableFilters.query)}" placeholder="請款單、客戶、案場、發票"></label></div></section><section class="commission-panel"><div class="commission-table-wrap"><table class="commission-table receivable-table"><thead><tr><th>日期</th><th>請款單號</th><th>客戶</th><th>案場</th><th class="num">應收金額</th><th class="num">已收金額</th><th class="num">未收金額</th><th>發票號碼</th><th>狀態</th><th>操作</th></tr></thead><tbody>${rows.map((row)=>{const outstanding=Math.max(0,store.num(row.amount)-store.num(row.received)),status=outstanding<=0&&store.num(row.amount)>0?'已收':store.num(row.received)>0?'部分收款':'未收';return `<tr><td>${esc(row.date||'—')}</td><td><b>${esc(row.sourceNo||'—')}</b></td><td>${esc(store.customerDisplayName?.(row,row.customerName||'—',state)??(row.customerName||state.customers.find((item)=>item.id===row.customer)?.name||'—'))}</td><td>${esc(row.projectName||state.projects.find((item)=>item.id===row.project)?.name||'—')}</td><td class="num">${money(row.amount)}</td><td class="num">${money(row.received)}</td><td class="num"><b>${money(outstanding)}</b></td><td>${esc(row.invoiceNo||'—')}</td><td><span class="commission-status ${status==='已收'?'settled':status==='部分收款'?'partial':''}">${status}</span></td><td>${outstanding>0?`<button class="commission-link" type="button" data-receive="${esc(row.id)}">新增收款</button>`:'—'}</td></tr>`}).join('')||'<tr><td colspan="10" class="billing-empty">此篩選條件下沒有應收帳款。</td></tr>'}</tbody></table></div></section>`;
    $('#receivableMonth').onchange=(event)=>{receivableFilters.month=event.target.value;renderReceivables()};$('#receivableStatus').onchange=(event)=>{receivableFilters.status=event.target.value;renderReceivables()};bindImeSafeSearch($('#receivableQuery'),(value)=>{receivableFilters.query=value},renderReceivables,160);$$('[data-receive]').forEach((button)=>button.onclick=()=>openReceipt(button.dataset.receive));if(pendingReceivableId){const id=pendingReceivableId;pendingReceivableId='';setTimeout(()=>openReceipt(id),0)}
  }
  function openReceipt(id){const state=store.getState(),ar=state.receivables.find((row)=>row.id===id);if(!ar)return;const outstanding=Math.max(0,store.num(ar.amount)-store.num(ar.received));closeOverlay();const overlay=document.createElement('div');overlay.className='erp-detail-overlay';overlay.innerHTML=`<section class="erp-detail-card receipt-card" role="dialog" aria-modal="true"><header><div><span>新增收款</span><h2>${esc(ar.sourceNo||'應收帳款')}</h2><p>可分次收款；只有累計收足後才會標記已收。</p></div><button type="button" data-close-detail>×</button></header><form id="newReceiptForm"><div class="erp-detail-body"><div class="billing-detail-summary"><span>應收金額<b>${money(ar.amount)}</b></span><span>已收金額<b>${money(ar.received)}</b></span><span>未收金額<b>${money(outstanding)}</b></span><span>實際入帳<b id="receiptNetPreview">${money(outstanding)}</b></span></div><div class="receipt-form-grid"><label><span>收款日期</span><input name="date" type="date" value="${today()}" required></label><label><span>本次收款金額</span><input name="amount" type="number" min="1" max="${outstanding}" value="${outstanding}" required></label><label><span>收款銀行帳戶</span><select name="bankId" required><option value="">請選擇帳戶</option>${state.banks.map((bank)=>`<option value="${esc(bank.id)}">${esc(bank.name||bank.bank||bank.account||'銀行帳戶')}</option>`).join('')}</select></label><label><span>收款方式</span><select name="paymentMethod"><option>銀行轉帳</option><option>現金</option><option>支票</option><option>其他</option></select></label><label><span>手續費</span><input name="fee" type="number" min="0" step="1" value="0"></label><label><span>手續費負擔方式</span><select name="feePayer"><option value="company">公司負擔</option><option value="counterparty">付款人負擔</option></select></label><label><span>備註</span><input name="note" placeholder="匯款末五碼或收款說明"></label></div></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary">確認收款</button></footer></form></section>`;document.body.appendChild(overlay);$$('[data-close-detail]',overlay).forEach((button)=>button.onclick=closeOverlay);const form=$('#newReceiptForm',overlay),refresh=()=>{const amount=Math.max(0,Number($('[name="amount"]',form).value)||0),fee=Math.max(0,Number($('[name="fee"]',form).value)||0),company=$('[name="feePayer"]',form).value==='company';$('#receiptNetPreview',overlay).textContent=money(company?Math.max(0,amount-fee):amount)};['amount','fee','feePayer'].forEach((name)=>$('[name="'+name+'"]',form).oninput=refresh);form.onsubmit=async(event)=>{event.preventDefault();const submit=$('button[type="submit"]',event.currentTarget);submit.disabled=true;try{const fd=new FormData(event.currentTarget);await store.addReceipt({receivableId:id,date:fd.get('date'),amount:fd.get('amount'),bankId:fd.get('bankId'),paymentMethod:fd.get('paymentMethod'),fee:fd.get('fee'),feePayer:fd.get('feePayer'),note:fd.get('note')});closeOverlay();window.KushePhase1.toast('收款已儲存，應收餘額與銀行資料已同步');renderReceivables()}catch(error){window.KushePhase1.toast(error.message||String(error));submit.disabled=false}}}

  const retentionStatus=(amount,received,current)=>{const total=store.num(amount),paid=store.num(received);if(total<=0)return 'no_retention';if(paid>=total)return 'collected';if(paid>0)return 'partial';return current==='claimable'?'claimable':'holding'},retentionLabel=(status)=>({no_retention:'無保留款',holding:'保留中',claimable:'可請領',partial:'部分收回',collected:'已收回'}[status]||'保留中');
  const receivableView=(row,state)=>{
    const billing=originalBillingForReceivable(row,state),financial=row.id?receivableFinancialForDisplay(row.id,state):null,invalid=financial?.valid===false,effective=invalid?{untaxed:NaN,tax:NaN,grossTotal:NaN,retention:NaN,receivable:NaN}:financial?.effective,settlement=invalid?{received:NaN,outstanding:NaN,retentionReceived:NaN,retentionOutstanding:NaN}:financial?.settlement;
    const amount=effective?.receivable??store.num(row.amount),received=settlement?.received??store.num(row.received),outstanding=settlement?.outstanding??Math.max(0,amount-received),dueDate=row.dueDate||'',invoiceStatus=invoiceState(billing||row),retention=effective?.retention??store.num(billing?.retentionAmount??billing?.retention??row.retentionAmount??row.retention),retentionReceived=settlement?.retentionReceived??store.num(row.retentionReceived??billing?.retentionReceived),retentionOutstanding=settlement?.retentionOutstanding??Math.max(0,store.num(row.remainingRetention??retention-retentionReceived)),retentionStatusValue=retentionStatus(retention,retentionReceived,row.retentionStatus||billing?.retentionStatus),status=financial?.valid===false?'待核對':outstanding>0?(received>0?'部分收款':'未收'):financial?(retentionOutstanding>0?'本期已收清':'全部收清'):(retention>0&&retentionOutstanding<=0?'全部收清':'本期已收清');
    return {...row,billing,financial,amount,received,outstanding,status,dueDate,invoiceStatus,customerName:store.customerDisplayName?.(row,row.customerName||billing?.customerName||'—',state)??(row.customerName||billing?.customerName||state.customers.find((item)=>item.id===row.customer)?.name||'—'),projectName:row.projectName||billing?.projectName||state.projects.find((item)=>item.id===row.project)?.name||'—',billingDate:billing?.date||row.date||'',billingGross:effective?.grossTotal??(store.num(billing?.taxIncludedAmount??billing?.grossTotal??row.taxIncludedAmount??row.grossTotal)||amount+retention),retention,retentionReceived,retentionOutstanding,retentionStatus:retentionStatusValue,overdue:Boolean(dueDate&&dueDate<today()&&outstanding>0)};
  };
  function receiptDetailMarkup(id,state){const history=state.receipts.filter((receipt)=>receipt.receivableId===id).sort((a,b)=>String(b.date).localeCompare(String(a.date))),retentionHistory=(state.retentionReceipts||[]).filter((receipt)=>receipt.receivableId===id).sort((a,b)=>String(b.date).localeCompare(String(a.date))),row=receivableView(state.receivables.find((item)=>item.id===id)||{},state);return `<tr class="receipt-history-row" data-receipt-detail="${esc(id)}"><td colspan="12"><h3>本期收款紀錄</h3>${history.length?`<div class="receipt-history-scroll"><table class="receipt-detail-table"><thead><tr><th>收款日期</th><th class="num">本次收款</th><th>銀行帳戶</th><th>收款方式</th><th class="num">手續費</th><th class="num">實際入帳</th><th>備註</th><th>操作</th></tr></thead><tbody>${history.map((receipt)=>{const bank=state.banks.find((item)=>item.id===(receipt.bankAccountId||receipt.bankId));return `<tr><td>${esc(receipt.date||'—')}</td><td class="num">${money(receipt.amount)}</td><td>${esc(bank?.name||bank?.bank||bank?.account||'—')}</td><td>${esc(receipt.paymentMethod||'銀行轉帳')}</td><td class="num">${money(receipt.fee)}</td><td class="num">${money(receipt.netAmount??store.num(receipt.amount)-store.num(receipt.fee))}</td><td>${esc(receipt.note||'—')}</td><td><button class="commission-link" type="button" data-edit-receipt="${esc(receipt.id)}">編輯</button><button class="commission-link" type="button" data-delete-receipt="${esc(receipt.id)}">刪除</button></td></tr>`}).join('')}</tbody></table></div>`:`<div class="receipt-empty-state"><span>尚無收款紀錄</span>${row.outstanding>0?`<button class="commission-secondary compact" type="button" data-empty-receive="${esc(id)}">＋ 新增收款</button>`:''}</div>`}<h3>保留款收回紀錄</h3>${retentionHistory.length?`<div class="receipt-history-scroll"><table class="receipt-detail-table"><thead><tr><th>收回日期</th><th class="num">本次收回</th><th>銀行帳戶</th><th>收款方式</th><th class="num">手續費</th><th>備註</th><th>操作</th></tr></thead><tbody>${retentionHistory.map((receipt)=>{const bank=state.banks.find((item)=>item.id===(receipt.bankAccountId||receipt.bankId));return `<tr><td>${esc(receipt.date||'—')}</td><td class="num">${money(receipt.amount)}</td><td>${esc(bank?.name||bank?.bank||bank?.account||'未指定')}</td><td>${esc(receipt.paymentMethod||'銀行轉帳')}</td><td class="num">${money(receipt.fee)}</td><td>${esc(receipt.note||'—')}</td><td><button class="commission-link" type="button" data-edit-retention-receipt="${esc(receipt.retentionReceiptId||receipt.id)}">編輯</button><button class="commission-link" type="button" data-delete-retention-receipt="${esc(receipt.retentionReceiptId||receipt.id)}">刪除</button></td></tr>`}).join('')}</tbody></table></div>`:`<div class="receipt-empty-state"><span>${row.retention>0?'尚無保留款收回紀錄':'此筆無保留款'}</span>${row.retentionOutstanding>0?`<button class="commission-secondary compact" type="button" data-empty-retention-receive="${esc(id)}">＋ 收回保留款</button>`:''}</div>`}</td></tr>`}
  function toggleReceivableDetail(id,force){const main=$$('[data-expand-receivable]').find((row)=>row.dataset.expandReceivable===id);if(!main)return;let detail=main.nextElementSibling?.matches(`[data-receipt-detail]`)?main.nextElementSibling:null;const expanded=force===undefined?!main.classList.contains('is-expanded'):Boolean(force);if(expanded&&!detail){const displayed=store.getState();main.insertAdjacentHTML('afterend',receiptDetailMarkup(id,displayed));detail=main.nextElementSibling;$$('[data-source-toggle]',detail).forEach((toggle)=>toggle.onclick=(event)=>{event.stopPropagation();const originalIndex=toggle.dataset.sourceToggle,expanded=toggle.getAttribute('aria-expanded')==='true';$$('[data-source-parent-line]',detail).filter((row)=>row.dataset.sourceParentLine===originalIndex).forEach((row)=>{row.hidden=expanded});toggle.setAttribute('aria-expanded',String(!expanded));toggle.textContent=expanded?'查看來源 '+toggle.dataset.sourceCount+'筆':'收合來源'});const emptyButton=$('[data-empty-receive]',detail),retentionButton=$('[data-empty-retention-receive]',detail);if(emptyButton)emptyButton.onclick=(event)=>{event.stopPropagation();openReceipt(id)};if(retentionButton)retentionButton.onclick=(event)=>{event.stopPropagation();openRetentionReceipt(id)};$$('[data-edit-receipt]',detail).forEach((button)=>button.onclick=(event)=>{event.stopPropagation();openEditReceipt(button.dataset.editReceipt)});$$('[data-delete-receipt]',detail).forEach((button)=>button.onclick=(event)=>{event.stopPropagation();deleteReceiptAction(button.dataset.deleteReceipt,id,displayed)});$$('[data-edit-retention-receipt]',detail).forEach((button)=>button.onclick=(event)=>{event.stopPropagation();openEditRetentionReceipt(button.dataset.editRetentionReceipt)});$$('[data-delete-retention-receipt]',detail).forEach((button)=>button.onclick=(event)=>{event.stopPropagation();deleteRetentionReceiptAction(button.dataset.deleteRetentionReceipt,id,displayed)});}if(detail)detail.hidden=!expanded;main.classList.toggle('is-expanded',expanded);main.setAttribute('aria-expanded',String(expanded));const button=$('[data-expand-button]',main);if(button){button.setAttribute('aria-expanded',String(expanded));button.setAttribute('aria-label',expanded?'收合收款歷程':'查看收款歷程');button.textContent=expanded?'收合歷程':'收款歷程'}if(expanded)openReceiptHistories.add(id);else openReceiptHistories.delete(id);renderMobileReceivableDetail(id)}
  let receivableOverview;
  receivableRows=function(){
    const state=store.getState(),receiptMonths=receivableFilters.receiptMonth?receivableReceiptMonthsById(state,receivableFilters.receiptBasis):new Map(),all=state.receivables.map(row=>receivableView(row,state));
    const match=(row,f)=>{const q=f.query.toLocaleLowerCase('zh-Hant');if(f.view==='outstanding'&&row.outstanding<=0&&row.retentionOutstanding<=0)return false;if(f.view==='settled'&&(row.financial?.valid===false||row.outstanding>0||row.retentionOutstanding>0))return false;if(f.month&&monthOf(row.billingDate)!==f.month)return false;if(f.receiptMonth&&!receiptMonths.get(String(row.id||''))?.has(f.receiptMonth))return false;if(f.customer&&row.customer!==f.customer)return false;if(f.project&&row.project!==f.project)return false;if(f.status&&row.status!==f.status&&!(f.status==='本期已收清'&&row.status==='全部收清'))return false;if(f.overdue==='overdue'&&!row.overdue)return false;if(f.invoice&&row.invoiceStatus!==f.invoice)return false;const deductionText=(state.receipts||[]).filter((receipt)=>String(receipt.receivableId||'')===String(row.id)).flatMap((receipt)=>store.receiptDeductions(receipt)).map((deduction)=>`${deduction.category} ${deduction.note||''}`).join(' ');return !q||`${row.sourceNo||''} ${row.customerName} ${row.projectName} ${row.invoiceNo||row.billing?.invoiceNo||''} ${deductionText}`.toLocaleLowerCase('zh-Hant').includes(q)};
    const groups=billingDocumentGroupsApi();
    const select=filters=>groups?groups.filterRows(all,'receivable',filters,match):all.filter(r=>match(r,filters));
    const plan=window.KusheReceivableOverview?.select(all,receivableFilters,select,
      groups?.receivableGroups?.()||[],receiptHistoryReview(state)?.gaps);
    receivableOverview=plan?.overview;
    return (plan?.rows??select(receivableFilters)).sort((a,b)=>String(b.billingDate).localeCompare(String(a.billingDate)));
  };
  renderReceivables=function(){if(!receivableActive)return;const state=store.getState(),rows=receivableRows(),all=state.receivables.map((row)=>receivableView(row,state)),month=monthOf(today()),total=all.reduce((sum,row)=>sum+row.amount,0),monthReceived=state.receipts.filter((row)=>monthOf(row.date)===month).reduce((sum,row)=>sum+store.num(row.amount),0),open=all.reduce((sum,row)=>sum+row.outstanding,0),overdue=all.filter((row)=>row.overdue).reduce((sum,row)=>sum+row.outstanding,0),retention=state.billings.reduce((sum,row)=>sum+Math.max(0,store.num(row.retention)-store.num(row.retentionReceived)),0);
    $('#receivablesApp').innerHTML=`<section class="commissions-heading"><div><h1>應收帳款</h1><p>管理請款應收、分次收款與銀行實際入帳</p></div></section><section class="commission-kpis receivable-kpis"><article data-kpi="ar.total" role="button" tabindex="0" aria-label="查看應收總額對應明細" aria-expanded="false"><span>應收總額</span><strong>${money(total)}</strong><small>${all.length} 筆請款應收</small></article><article class="is-success" data-kpi="ar.cash" role="button" tabindex="0" aria-label="查看本月收款本金對應明細" aria-expanded="false"><span>本月已收</span><strong>${money(monthReceived)}</strong><small>${esc(month)} 收款</small></article><article class="is-warning" data-kpi="ar.open" role="button" tabindex="0" aria-label="查看未收帳款對應明細" aria-expanded="false"><span>未收帳款</span><strong>${money(open)}</strong><small>含部分收款餘額</small></article><article class="is-warning" data-kpi="ar.overdue" role="button" tabindex="0" aria-label="查看逾期應收對應明細" aria-expanded="false"><span>逾期應收</span><strong>${money(overdue)}</strong><small>${all.filter((row)=>row.overdue).length} 筆逾期</small></article><article data-kpi="ar.retention" role="button" tabindex="0" aria-label="查看保留款未收對應明細" aria-expanded="false"><span>保留款未收</span><strong>${money(retention)}</strong><small>待後續收回</small></article></section><section class="commission-panel commission-filters"><div class="receivable-filter-grid"><label><span>月份</span><input id="receivableMonth" type="month" value="${esc(receivableFilters.month)}"></label><label><span>客戶</span><select id="receivableCustomer">${selectOptions(state.customers,receivableFilters.customer,'全部客戶')}</select></label><label><span>案場</span><select id="receivableProject">${selectOptions(state.projects,receivableFilters.project,'全部案場')}</select></label><label><span>收款狀態</span><select id="receivableStatus"><option value="">全部狀態</option>${['未收','部分收款','已收清'].map((value)=>`<option ${receivableFilters.status===value?'selected':''}>${value}</option>`).join('')}</select></label><label><span>逾期</span><select id="receivableOverdue"><option value="">全部</option><option value="overdue" ${receivableFilters.overdue==='overdue'?'selected':''}>只看逾期</option></select></label><label><span>發票狀態</span><select id="receivableInvoice"><option value="">全部發票狀態</option><option value="no_invoice" ${receivableFilters.invoice==='no_invoice'?'selected':''}>免開發票</option><option value="invoice_pending" ${receivableFilters.invoice==='invoice_pending'?'selected':''}>待開發票</option><option value="invoiced" ${receivableFilters.invoice==='invoiced'?'selected':''}>已開發票</option></select></label><label class="receivable-search"><span>關鍵字</span><input id="receivableQuery" type="search" value="${esc(receivableFilters.query)}" placeholder="請款單、客戶、案場、發票"></label></div></section><section class="commission-panel billing-list-panel"><div class="commission-table-wrap"><table class="commission-table receivable-table"><thead><tr><th>請款單號</th><th>客戶</th><th>案場</th><th>請款日期</th><th class="num">應收金額</th><th class="num">已收</th><th class="num">未收</th><th class="num">保留款</th><th>發票狀態</th><th>收款狀態</th><th>操作</th></tr></thead><tbody>${rows.map((row)=>{const history=state.receipts.filter((receipt)=>receipt.receivableId===row.id).sort((a,b)=>String(b.date).localeCompare(String(a.date))),opened=openReceiptHistories.has(row.id);return `<tr><td><b>${esc(row.sourceNo||'—')}</b>${row.dueDate?`<small class="receivable-due ${row.overdue?'is-overdue':''}">到期 ${esc(row.dueDate)}</small>`:''}</td><td>${esc(row.customerName)}</td><td>${esc(row.projectName)}</td><td>${esc(row.billingDate||'—')}</td><td class="num">${money(row.amount)}</td><td class="num">${money(row.received)}</td><td class="num"><b>${money(row.outstanding)}</b></td><td class="num">${money(row.retention)}</td><td><span class="invoice-status-badge ${row.invoiceStatus}">${invoiceLabel(row.invoiceStatus)}</span></td><td><span class="commission-status ${row.status==='已收清'?'settled':row.status==='部分收款'?'partial':''}">${row.status}</span></td><td><div class="receivable-actions">${row.outstanding>0?`<button class="commission-primary compact" type="button" data-receive="${esc(row.id)}">收款</button>`:''}<button class="commission-link" type="button" data-history="${esc(row.id)}">${opened?'收合':'收款歷程'} (${history.length})</button></div></td></tr>${opened?`<tr class="receipt-history-row"><td colspan="11">${history.length?`<div class="receipt-history"><h3>收款歷程</h3><table><thead><tr><th>日期</th><th class="num">本次收款</th><th>銀行帳戶</th><th>收款方式</th><th class="num">手續費</th><th class="num">實際入帳</th><th>備註</th></tr></thead><tbody>${history.map((receipt)=>{const bank=state.banks.find((item)=>item.id===receipt.bankId);return `<tr><td>${esc(receipt.date||'—')}</td><td class="num">${money(receipt.amount)}</td><td>${esc(bank?.name||bank?.bank||bank?.account||'—')}</td><td>${esc(receipt.paymentMethod||'銀行轉帳')}</td><td class="num">${money(receipt.fee)}</td><td class="num">${money(receipt.netAmount??store.num(receipt.amount)-store.num(receipt.fee))}</td><td>${esc(receipt.note||'—')}</td></tr>`}).join('')}</tbody></table></div>`:'<p class="receipt-history-empty">尚無收款紀錄。</p>'}</td></tr>`:''}`}).join('')||'<tr><td colspan="11" class="billing-empty">此篩選條件下沒有應收帳款。</td></tr>'}</tbody></table></div></section>`;
    [['receivableMonth','month'],['receivableCustomer','customer'],['receivableProject','project'],['receivableStatus','status'],['receivableOverdue','overdue'],['receivableInvoice','invoice']].forEach(([id,key])=>$(`#${id}`).onchange=(event)=>{receivableFilters[key]=event.target.value;renderReceivables()});bindImeSafeSearch($('#receivableQuery'),(value)=>{receivableFilters.query=value},renderReceivables,160);$$('[data-receive]').forEach((button)=>button.onclick=()=>openReceipt(button.dataset.receive));$$('[data-history]').forEach((button)=>button.onclick=()=>{const id=button.dataset.history;if(openReceiptHistories.has(id))openReceiptHistories.delete(id);else openReceiptHistories.add(id);renderReceivables()});if(pendingReceivableId){const id=pendingReceivableId;pendingReceivableId='';setTimeout(()=>openReceipt(id),0)}
  };
  openReceipt=function(id){const state=store.getState(),ar=state.receivables.find((row)=>row.id===id);if(!ar)return;const outstanding=Math.max(0,store.num(ar.amount)-store.num(ar.received));if(!outstanding){window.KushePhase1.toast('此筆應收已收清');return}closeOverlay();const token=`receipt-${id}-${Date.now()}-${Math.random().toString(36).slice(2)}`,overlay=document.createElement('div');overlay.className='erp-detail-overlay';overlay.innerHTML=`<section class="erp-detail-card receipt-card" role="dialog" aria-modal="true"><header><div><span>應收帳款收款</span><h2>${esc(ar.sourceNo||'應收帳款')}</h2><p>支援分次收款；銀行只增加扣除手續費後的實際入帳金額。</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><form id="newReceiptForm"><div class="erp-detail-body"><div class="billing-detail-summary receipt-preview"><span>應收金額<b>${money(ar.amount)}</b></span><span>已收金額<b>${money(ar.received)}</b></span><span>未收金額<b>${money(outstanding)}</b></span><span>本次沖帳<b id="receiptPreviewAmount">${money(outstanding)}</b></span><span>手續費<b id="receiptPreviewFee">$0</b></span><span>實際入帳<b id="receiptPreviewNet">${money(outstanding)}</b></span><span>收款後未收<b id="receiptPreviewOpen">$0</b></span></div><div class="receipt-form-grid"><label><span>收款日期</span><input name="date" type="date" value="${today()}" required></label><label><span>本次收款金額</span><input name="amount" type="number" min="1" max="${outstanding}" value="${outstanding}" required></label><label><span>收款銀行帳戶</span><select name="bankId" required><option value="">請選擇帳戶</option>${state.banks.map((bank)=>`<option value="${esc(bank.id)}">${esc(bank.name||bank.bank||bank.account||'銀行帳戶')}</option>`).join('')}</select></label><label><span>收款方式</span><select name="paymentMethod"><option>銀行轉帳</option><option>現金</option><option>支票</option><option>其他</option></select></label><label><span>手續費</span><input name="fee" type="number" min="0" step="1" value="0"></label><label><span>手續費負擔方式</span><select name="feePayer"><option value="company">公司負擔</option><option value="counterparty">付款人負擔</option></select></label><label><span>備註</span><input name="note" placeholder="匯款末五碼或收款說明"></label></div></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary">確認收款</button></footer></form></section>`;document.body.appendChild(overlay);$$('[data-close-detail]',overlay).forEach((button)=>button.onclick=closeOverlay);const form=$('#newReceiptForm',overlay),refresh=()=>{const amount=Math.max(0,Number($('[name="amount"]',form).value)||0),fee=Math.max(0,Number($('[name="fee"]',form).value)||0),company=$('[name="feePayer"]',form).value==='company';$('#receiptPreviewAmount',overlay).textContent=money(amount);$('#receiptPreviewFee',overlay).textContent=money(fee);$('#receiptPreviewNet',overlay).textContent=money(company?Math.max(0,amount-fee):amount);$('#receiptPreviewOpen',overlay).textContent=money(Math.max(0,outstanding-amount))};['amount','fee','feePayer'].forEach((name)=>$(`[name="${name}"]`,form).oninput=refresh);form.onsubmit=async(event)=>{event.preventDefault();const submit=$('button[type="submit"]',form);submit.disabled=true;try{const fd=new FormData(form);await store.addReceipt({receivableId:id,date:fd.get('date'),amount:fd.get('amount'),bankId:fd.get('bankId'),paymentMethod:fd.get('paymentMethod'),fee:fd.get('fee'),feePayer:fd.get('feePayer'),note:fd.get('note'),idempotencyKey:token});closeOverlay();openReceiptHistories.add(id);window.KushePhase1.toast('收款已儲存，應收餘額、銀行與 Dashboard 已同步');renderReceivables()}catch(error){window.KushePhase1.toast(error.message||String(error));submit.disabled=false}}};
  renderReceivables=function(){if(!receivableActive)return;openReceiptHistories.clear();const state=store.getState(),rows=receivableRows(),all=state.receivables.map((row)=>receivableView(row,state)),month=monthOf(today()),total=all.reduce((sum,row)=>sum+row.billingGross,0),monthReceived=state.receipts.filter((row)=>monthOf(row.date)===month).reduce((sum,row)=>sum+store.num(row.amount),0),open=all.reduce((sum,row)=>sum+row.outstanding,0),overdue=all.filter((row)=>row.overdue).reduce((sum,row)=>sum+row.outstanding,0),retention=all.reduce((sum,row)=>sum+row.retentionOutstanding,0);
    $('#receivablesApp').innerHTML=`<section class="commissions-heading"><div><h1>應收帳款</h1><p>管理本期應收、分次收款與獨立保留款</p></div></section><section class="commission-kpis receivable-kpis"><article data-kpi="ar.total" role="button" tabindex="0" aria-label="查看應收總額對應明細" aria-expanded="false"><span>應收總額</span><strong>${money(total)}</strong><small>請款總額，含實際保留款</small></article><article class="is-success" data-kpi="ar.cash" role="button" tabindex="0" aria-label="查看本月收款本金對應明細" aria-expanded="false"><span>本月已收</span><strong>${money(monthReceived)}</strong><small>${esc(month)} 收款</small></article><article class="is-warning" data-kpi="ar.open" role="button" tabindex="0" aria-label="查看未沖銷應收對應明細" aria-expanded="false"><span>本期未收</span><strong>${money(open)}</strong><small>不含保留款待收</small></article><article class="is-warning" data-kpi="ar.overdue" role="button" tabindex="0" aria-label="查看逾期應收對應明細" aria-expanded="false"><span>逾期應收</span><strong>${money(overdue)}</strong><small>不計正常保留期間</small></article><article data-kpi="ar.retention" role="button" tabindex="0" aria-label="查看保留款待收對應明細" aria-expanded="false"><span>保留款待收</span><strong>${money(retention)}</strong><small>僅統計實際設定保留款</small></article></section><section class="commission-panel commission-filters"><div class="receivable-filter-grid"><label><span>月份</span><input id="receivableMonth" type="month" value="${esc(receivableFilters.month)}"></label><label><span>客戶</span><select id="receivableCustomer">${selectOptions(state.customers,receivableFilters.customer,'全部客戶')}</select></label><label><span>案場</span><select id="receivableProject">${selectOptions(state.projects,receivableFilters.project,'全部案場')}</select></label><label><span>收款狀態</span><select id="receivableStatus"><option value="">全部狀態</option>${['未收','部分收款','本期已收清'].map((value)=>`<option value="${value}" ${receivableFilters.status===value?'selected':''}>${value}</option>`).join('')}</select></label><label><span>逾期</span><select id="receivableOverdue"><option value="">全部</option><option value="overdue" ${receivableFilters.overdue==='overdue'?'selected':''}>只看逾期</option></select></label><label><span>發票狀態</span><select id="receivableInvoice"><option value="">全部發票狀態</option><option value="no_invoice" ${receivableFilters.invoice==='no_invoice'?'selected':''}>免開發票</option><option value="invoice_pending" ${receivableFilters.invoice==='invoice_pending'?'selected':''}>待開發票</option><option value="invoiced" ${receivableFilters.invoice==='invoiced'?'selected':''}>已開發票</option></select></label><label class="receivable-search"><span>關鍵字</span><input id="receivableQuery" type="search" value="${esc(receivableFilters.query)}" placeholder="請款單、客戶、案場、發票"></label></div></section><section class="commission-panel billing-list-panel"><div class="commission-table-wrap"><table class="commission-table receivable-table"><thead><tr><th>請款單號</th><th>客戶</th><th>案場</th><th>請款日期</th><th class="num">請款總額</th><th class="num">本期應收</th><th class="num">已收</th><th class="num">本期未收</th><th>保留款</th><th>發票狀態</th><th>收款狀態</th><th>操作</th></tr></thead><tbody>${rows.map((row)=>{const history=state.receipts.filter((receipt)=>receipt.receivableId===row.id).sort((a,b)=>String(b.date).localeCompare(String(a.date))),opened=openReceiptHistories.has(row.id),retentionCell=row.retention>0?`<span class="retention-amount">${money(row.retentionOutstanding)}</span><span class="retention-status-badge ${row.retentionStatus}">${retentionLabel(row.retentionStatus)}</span>`:'<span class="retention-status-badge no_retention">無保留款</span>';return `<tr class="receivable-main-row ${opened?'is-expanded':''}" data-expand-receivable="${esc(row.id)}" tabindex="0" aria-expanded="${opened}"><td><b>${esc(row.sourceNo||'—')}</b>${history.length?`<span class="receipt-count-badge">${history.length} 次收款</span>`:''}${row.dueDate?`<small class="receivable-due ${row.overdue?'is-overdue':''}">到期 ${esc(row.dueDate)}</small>`:''}</td><td>${esc(row.customerName)}</td><td>${esc(row.projectName)}</td><td>${esc(row.billingDate||'—')}</td><td class="num">${money(row.billingGross)}</td><td class="num">${money(row.amount)}</td><td class="num">${money(row.received)}</td><td class="num"><b>${money(row.outstanding)}</b></td><td>${retentionCell}</td><td><span class="invoice-status-badge ${row.invoiceStatus}">${invoiceLabel(row.invoiceStatus)}</span></td><td><span class="commission-status ${row.status==='本期已收清'?'settled':row.status==='部分收款'?'partial':''}">${row.status}</span>${row.status==='本期已收清'&&row.retentionOutstanding>0?`<small class="retention-open-note">保留款待收 ${money(row.retentionOutstanding)}</small>`:''}</td><td><div class="receivable-actions">${row.outstanding>0?`<button class="commission-primary compact" type="button" data-receive="${esc(row.id)}">收款</button>`:''}<button class="receivable-expand" type="button" data-expand-button="${esc(row.id)}" aria-label="${opened?'收合':'展開'}明細" aria-expanded="${opened}">${opened?'收合明細':'展開明細'}</button></div></td></tr>${opened?`<tr class="receipt-history-row"><td colspan="12">${history.length?`<div class="receipt-history"><table><thead><tr><th>收款日期</th><th class="num">本次收款</th><th>銀行帳戶</th><th>收款方式</th><th class="num">手續費</th><th class="num">實際入帳</th><th>備註</th></tr></thead><tbody>${history.map((receipt)=>{const bank=state.banks.find((item)=>item.id===receipt.bankId);return `<tr><td>${esc(receipt.date||'—')}</td><td class="num">${money(receipt.amount)}</td><td>${esc(bank?.name||bank?.bank||bank?.account||'—')}</td><td>${esc(receipt.paymentMethod||'銀行轉帳')}</td><td class="num">${money(receipt.fee)}</td><td class="num">${money(receipt.netAmount??store.num(receipt.amount)-store.num(receipt.fee))}</td><td>${esc(receipt.note||'—')}</td></tr>`}).join('')}</tbody></table></div>`:'<p class="receipt-history-empty">尚無收款紀錄。</p>'}</td></tr>`:''}`}).join('')||'<tr><td colspan="12" class="billing-empty">此篩選條件下沒有應收帳款。</td></tr>'}</tbody></table></div></section>`;
    $$('.retention-status-badge.no_retention').forEach((badge)=>{if(!badge.parentElement.querySelector('.retention-amount'))badge.insertAdjacentHTML('beforebegin',`<span class="retention-amount">${money(0)}</span>`)});
    [['receivableMonth','month'],['receivableCustomer','customer'],['receivableProject','project'],['receivableStatus','status'],['receivableOverdue','overdue'],['receivableInvoice','invoice']].forEach(([id,key])=>$(`#${id}`).onchange=(event)=>{receivableFilters[key]=event.target.value;renderReceivables()});bindImeSafeSearch($('#receivableQuery'),(value)=>{receivableFilters.query=value},renderReceivables,160);$$('[data-receive]').forEach((button)=>button.onclick=(event)=>{event.stopPropagation();openReceipt(button.dataset.receive)});$$('[data-expand-button]').forEach((button)=>button.onclick=(event)=>{event.stopPropagation();toggleReceivableDetail(button.dataset.expandButton)});$$('[data-expand-receivable]').forEach((row)=>{row.onclick=null;row.onkeydown=null;row.removeAttribute('tabindex');row.removeAttribute('role')});if(pendingReceivableId){const id=pendingReceivableId;pendingReceivableId='';setTimeout(()=>openReceipt(id),0)}
  };
  const openReceiptWithExistingSummary=openReceipt;
  openReceipt=function(id){openReceiptWithExistingSummary(id);const overlay=document.querySelector('.erp-detail-overlay'),state=store.getState(),ar=state.receivables.find((row)=>row.id===id),summary=overlay?$('.receipt-preview',overlay):null;if(!ar||!summary||summary.querySelector('[data-retention-summary]'))return;const billing=state.billings.find((row)=>row.id===ar.billingId||String(row.number||'')===String(ar.sourceNo||'')),retention=Math.max(0,store.num(billing?.retention??ar.retention)-store.num(ar.retentionReceived??billing?.retentionReceived)),item=document.createElement('span');item.dataset.retentionSummary='';item.innerHTML=`保留款待收<b>${money(retention)}</b>`;summary.children[2]?.insertAdjacentElement('afterend',item)};
  function openEditReceipt(id){const state=store.getState(),receipt=state.receipts.find((row)=>row.id===id);if(!receipt)return;const ar=state.receivables.find((row)=>row.id===receipt.receivableId);if(!ar)return;const otherReceived=state.receipts.filter((row)=>row!==receipt&&row.receivableId===ar.id).reduce((sum,row)=>sum+store.num(row.amount),0),maximum=Math.max(0,store.num(ar.amount)-otherReceived),selectedBank=receipt.bankAccountId||receipt.bankId||'';closeOverlay();const overlay=document.createElement('div');overlay.className='erp-detail-overlay';overlay.innerHTML=`<section class="erp-detail-card receipt-card" role="dialog" aria-modal="true"><header><div><span>應收帳款</span><h2>編輯一般收款</h2><p>${esc(store.customerDisplayName?.(receipt,ar.customerName||'—',state)??(ar.customerName||'—'))}｜${esc(ar.projectName||'—')}</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><form id="editReceiptForm"><div class="erp-detail-body"><div class="billing-detail-summary receipt-preview"><span>本期應收<b>${money(ar.amount)}</b></span><span>其他收款<b>${money(otherReceived)}</b></span><span>本次收款<b id="editReceiptPreview">${money(receipt.amount)}</b></span><span>修改後未收<b id="editReceiptOpenPreview">${money(Math.max(0,store.num(ar.amount)-otherReceived-store.num(receipt.amount)))}</b></span><span>實際入帳<b id="editReceiptNetPreview">${money(receipt.netAmount??receipt.amount)}</b></span></div><div class="receipt-form-grid"><label><span>收款日期</span><input name="date" type="date" value="${esc(receipt.date||today())}" required></label><label><span>本次收款金額</span><input name="amount" type="number" min="1" max="${maximum}" value="${store.num(receipt.amount)}" required></label><label><span>入帳銀行帳戶</span><select name="bankId" required><option value="">請選擇帳戶</option>${state.banks.map((bank)=>`<option value="${esc(bank.id)}" ${bank.id===selectedBank?'selected':''}>${esc(bank.name||bank.bank||bank.account||'銀行帳戶')}</option>`).join('')}</select></label><label><span>收款方式</span><select name="paymentMethod">${['銀行轉帳','現金','支票','其他'].map((value)=>`<option ${receipt.paymentMethod===value?'selected':''}>${value}</option>`).join('')}</select></label><label><span>手續費</span><input name="fee" type="number" min="0" step="1" value="${store.num(receipt.fee)}"></label><label><span>手續費負擔方式</span><select name="feePayer"><option value="company" ${receipt.feePayer!=='counterparty'?'selected':''}>公司負擔</option><option value="counterparty" ${receipt.feePayer==='counterparty'?'selected':''}>付款人負擔</option></select></label><label><span>備註</span><input name="note" value="${esc(receipt.note||'')}"></label></div><p>修改金額或銀行帳戶時，原銀行交易會以相同來源紀錄安全更新，不會重複入帳。</p></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary">儲存修改</button></footer></form></section>`;document.body.appendChild(overlay);$$('[data-close-detail]',overlay).forEach((button)=>button.onclick=closeOverlay);const form=$('#editReceiptForm',overlay),input=$('[name="amount"]',form),refresh=()=>{const amount=Math.max(0,Number(input.value)||0),fee=Math.max(0,Number($('[name="fee"]',form).value)||0),company=$('[name="feePayer"]',form).value==='company';$('#editReceiptPreview',overlay).textContent=money(amount);$('#editReceiptOpenPreview',overlay).textContent=money(Math.max(0,store.num(ar.amount)-otherReceived-amount));$('#editReceiptNetPreview',overlay).textContent=money(company?Math.max(0,amount-fee):amount)};['amount','fee','feePayer'].forEach((name)=>$('[name="'+name+'"]',form).oninput=refresh);form.onsubmit=async(event)=>{event.preventDefault();const submit=$('button[type="submit"]',form);submit.disabled=true;try{const fd=new FormData(form);await store.updateReceipt(id,{date:fd.get('date'),amount:fd.get('amount'),bankId:fd.get('bankId'),paymentMethod:fd.get('paymentMethod'),fee:fd.get('fee'),feePayer:fd.get('feePayer'),note:fd.get('note')});closeOverlay();openReceiptHistories.add(ar.id);renderReceivables();setTimeout(()=>toggleReceivableDetail(ar.id,true),0);window.KushePhase1.toast('收款與銀行交易已同步更新')}catch(error){window.KushePhase1.toast(error.message||String(error));submit.disabled=false}}}
  function openRetentionReceipt(id){
    const state=store.getState(),ar=state.receivables.find(item=>item.id===id);
    if(!ar)return;
    const row=receivableView(ar,state),remaining=row.retentionOutstanding;
    if(row.financial?.valid===false)return window.KushePhase1.toast('帳款資料待核對，請先核對保留款與折讓紀錄');
    if(remaining<=0)return window.KushePhase1.toast('此筆保留款已全部收回');
    let capacity,snapshot;
    try{
      capacity=store.receivableChequeCapacity(id,'retention');
      // A stale Store would silently register a retention cheque as ordinary AR.
      if(capacity.purpose!=='retention')throw Error('保留款功能版本不一致，請重新整理後再試');
      if(capacity.inconsistent||capacity.outstanding!==remaining)throw Error('保留款餘額或待兌現金額不一致，請先核對');
      snapshot=store.receivableChequeSnapshot(id);
    }catch(error){return window.KushePhase1.toast(error.message||String(error))}
    const {reserved,available}=capacity;
    closeOverlay();
    if(!available){
      window.KusheCheques?.openManager({receivableId:id,filter:'pending'});
      return window.KushePhase1.toast('剩餘保留款已全數登記支票，請先核對待兌現紀錄');
    }
    const token=`retention-${id}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const overlay=document.createElement('div');
    overlay.className='erp-detail-overlay';
    overlay.innerHTML=`<section class="erp-detail-card receipt-card" role="dialog" aria-modal="true"><header><div><span>應收帳款</span><h2>收回保留款</h2><p>${esc(row.customerName)}｜${esc(row.projectName)}</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header>
      <form id="retentionReceiptForm"><div class="erp-detail-body"><div class="billing-detail-summary receipt-preview"><span>原請款總額<b>${money(row.billingGross)}</b></span><span>原保留款<b>${money(row.retention)}</b></span><span>已收回保留款<b>${money(row.retentionReceived)}</b></span><span>剩餘保留款<b>${money(remaining)}</b></span><span>本次收回<b id="retentionReceiptPreview"></b></span><span>收回後剩餘<b id="retentionRemainingPreview"></b></span><span>本次入帳<b id="retentionNetPreview"></b></span></div>${reserved?'<p class="cheque-entry-note">保留款待兌現 '+money(reserved)+'，本次最多可收回或登記 '+money(available)+'。</p>':''}
      <div class="receipt-form-grid">
        <label><span>收回日期</span><input name="date" type="date" data-posting-date max="${today()}" value="${today()}" required></label>
        <label><span>本次收回金額</span><input name="amount" type="number" min="1" max="${available}" value="${available}" step="1" required></label>
        <label><span>收款方式</span><select name="paymentMethod"><option>銀行轉帳</option><option>現金</option><option>支票</option><option>其他</option></select></label>
        <label><span>入帳銀行帳戶</span><select name="bankAccountId" required><option value="">請選擇帳戶</option>${state.banks.map((bank)=>`<option value="${esc(bank.id)}">${esc(bank.name||bank.bank||bank.account||'銀行帳戶')}</option>`).join('')}</select></label>
        <label><span>手續費</span><input name="fee" type="number" min="0" step="1" value="0"></label>
        <label><span>手續費負擔方式</span><select name="feePayer"><option value="company">公司負擔</option><option value="counterparty">付款人負擔</option></select></label>
        <label><span>備註</span><input name="note" placeholder="保留款收回說明"></label>
      </div><p data-retention-help aria-live="polite"></p></div>
      <footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary">確認收回</button></footer></form></section>`;
    document.body.appendChild(overlay);
    const form=$('#retentionReceiptForm',overlay),fields=form.elements,submit=$('button[type="submit"]',form);
    const ticket=window.KusheCheques?.bindRetentionTicket?.(form);
    if(!ticket)fields.paymentMethod.querySelectorAll('option').forEach(option=>{if(option.value==='支票')option.disabled=true});
    const summary=(id,label,value)=>{
      const node=$('#'+id,form);
      node.parentElement.firstChild.textContent=label;
      node.textContent=money(value);
    };
    const refresh=()=>{
      const cheque=fields.paymentMethod.value==='支票',amount=Math.max(0,Number(fields.amount.value)||0);
      const fee=fields.feePayer.value==='company'?Math.max(0,Number(fields.fee.value)||0):0;
      ticket?.show(cheque);
      for(const field of [fields.bankAccountId,fields.fee,fields.feePayer]){
        field.disabled=cheque;
        field.closest('label').hidden=cheque;
        field.closest('label').style.display=cheque?'none':'';
      }
      fields.bankAccountId.required=!cheque;
      fields.date.max=today();
      fields.date.closest('label').querySelector('span').textContent=cheque?'收票日期':'收回日期';
      fields.amount.closest('label').querySelector('span').textContent=cheque?'支票票面金額':'本次收回金額';
      summary('retentionReceiptPreview',cheque?'本次收票面額':'本次收回',amount);
      summary('retentionRemainingPreview',cheque?'登記後待收':'收回後剩餘',cheque?remaining:Math.max(0,remaining-amount));
      $('#retentionNetPreview',form).textContent=money(cheque?0:Math.max(0,amount-fee));
      $('[data-retention-help]',form).textContent=cheque?
        '收票只預留保留款，尚未入帳。銀行實際入帳後，請到「管理支票」確認兌現。':
        '確認後將建立一筆保留款收回及對應的銀行收入。';
      submit.textContent=cheque?'登記待兌現支票':'確認收回';
    };
    form.addEventListener('input',refresh);
    form.addEventListener('change',refresh);
    refresh();
    $$('[data-close-detail]',overlay).forEach(button=>button.onclick=()=>overlay.remove());
    form.onsubmit=async event=>{
      event.preventDefault();
      if(submit.disabled||!form.reportValidity())return;
      submit.disabled=true;
      const card=form.closest('section'),cheque=fields.paymentMethod.value==='支票';
      card.inert=true;
      try{
        if(snapshot!==store.receivableChequeSnapshot(id))throw Error('保留款或支票已變動，請重新開啟核對');
        const common={amount:fields.amount.value,note:fields.note.value,idempotencyKey:token,expectedSnapshot:snapshot};
        if(cheque){
          if(!ticket)throw Error('支票功能尚未完整載入，請重新整理');
          await store.saveReceivableCheque(id,{...ticket.read(),...common});
        }else{
          await store.addRetentionReceipt({...common,receivableId:id,date:fields.date.value,bankAccountId:fields.bankAccountId.value,
            paymentMethod:fields.paymentMethod.value,fee:fields.fee.value,feePayer:fields.feePayer.value});
        }
      }catch(error){
        card.inert=false;
        submit.disabled=['RECOVERY_FAILED','RECEIPT_WRITES_BLOCKED'].includes(error?.code)||error.transactionStatus==='RECOVERY_REQUIRED';
        window.KusheCheques?.receiptError?.(form,error);
        window.KushePhase1.toast(error.message||String(error));
        return;
      }
      try{
        overlay.remove();
        openReceiptHistories.add(id);
        renderReceivables();
        setTimeout(()=>toggleReceivableDetail(id,true),0);
        const result=store.getLastStoreTransactionResult?.();
        if(result?.status==='COMMITTED_WITH_NOTIFICATION_WARNING')committedPresentationWarning();
        else window.KushePhase1.toast(cheque?'保留款支票已登記待兌現，銀行尚未入帳':'保留款收回與銀行入帳已同步');
      }catch(error){committedPresentationWarning(error)}
    };
  }
  function openEditRetentionReceipt(id){const state=store.getState(),receipt=(state.retentionReceipts||[]).find((row)=>row.id===id||row.retentionReceiptId===id);if(!receipt)return;if(receipt.chequeId)return window.KusheCheques?.openDetail(receipt.receivableId,receipt.chequeId);
    const issue=store.retentionReceiptChangeIssue?.(id,state);
    if(issue)return window.KushePhase1.toast(issue);
    const ar=state.receivables.find((row)=>row.id===receipt.receivableId);if(!ar)return;const row=receivableView(ar,state);if(row.financial?.valid===false)return window.KushePhase1.toast('帳款資料待核對，請先核對保留款與折讓紀錄');let capacity,snapshot;
    try{
      capacity=store.receivableChequeCapacity(ar.id,'retention');
      if(capacity.purpose!=='retention'||capacity.inconsistent||capacity.outstanding!==row.retentionOutstanding)throw Error('保留款支票額度待核對，請重新整理');
      snapshot=store.receivableChequeSnapshot(ar.id);
    }catch(error){return window.KushePhase1.toast(error.message||String(error))}
    const otherReceived=row.retentionReceived-store.num(receipt.amount),maximum=capacity.available+store.num(receipt.amount),selectedBank=receipt.bankAccountId||receipt.bankId||'';closeOverlay();const overlay=document.createElement('div');overlay.className='erp-detail-overlay';overlay.innerHTML=`<section class="erp-detail-card receipt-card" role="dialog" aria-modal="true"><header><div><span>應收帳款</span><h2>編輯保留款收回</h2><p>${esc(row.customerName)}｜${esc(row.projectName)}</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><form id="editRetentionReceiptForm"><div class="erp-detail-body"><div class="billing-detail-summary receipt-preview"><span>原請款總額<b>${money(row.billingGross)}</b></span><span>原保留款<b>${money(row.retention)}</b></span><span>目前已收回<b>${money(row.retentionReceived)}</b></span><span>目前剩餘<b>${money(row.retentionOutstanding)}</b></span><span>修改後已收回<b id="editRetentionReceivedPreview">${money(otherReceived+store.num(receipt.amount))}</b></span><span>修改後剩餘<b id="editRetentionRemainingPreview">${money(Math.max(0,row.retention-otherReceived-store.num(receipt.amount)))}</b></span><span>實際入帳<b id="editRetentionNetPreview">${money(receipt.netAmount??receipt.amount)}</b></span></div>${capacity.reserved?'<p class="cheque-entry-note">保留款待兌現 '+money(capacity.reserved)+'，本筆最多可收回 '+money(maximum)+'。</p>':''}<div class="receipt-form-grid"><label><span>收回日期</span><input name="date" type="date" data-posting-date max="${today()}" value="${esc(receipt.date||today())}" required></label><label><span>本次收回金額</span><input name="amount" type="number" min="1" max="${maximum}" value="${store.num(receipt.amount)}" required></label><label><span>銀行帳戶</span><select name="bankAccountId" required><option value="">請選擇帳戶</option>${state.banks.map((bank)=>`<option value="${esc(bank.id)}" ${bank.id===selectedBank?'selected':''}>${esc(bank.name||bank.bank||bank.account||'銀行帳戶')}</option>`).join('')}</select></label><label><span>收款方式</span><select name="paymentMethod">${['銀行轉帳','現金','支票','其他'].filter(method=>method!=='支票'||receipt.paymentMethod==='支票').map((value)=>`<option ${receipt.paymentMethod===value?'selected':''}>${value}</option>`).join('')}</select></label><label><span>手續費</span><input name="fee" type="number" min="0" step="1" value="${store.num(receipt.fee)}"></label><label><span>手續費負擔方式</span><select name="feePayer"><option value="company" ${receipt.feePayer!=='counterparty'?'selected':''}>公司負擔</option><option value="counterparty" ${receipt.feePayer==='counterparty'?'selected':''}>付款人負擔</option></select></label><label><span>備註</span><input name="note" value="${esc(receipt.note||'')}" placeholder="保留款收回說明"></label></div><p>修改金額或銀行帳戶時，原銀行交易會以相同來源安全更新，不會重複入帳。</p></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary">儲存修改</button></footer></form></section>`;document.body.appendChild(overlay);$$('[data-close-detail]',overlay).forEach((button)=>button.onclick=closeOverlay);const form=$('#editRetentionReceiptForm',overlay),amountInput=$('[name="amount"]',form),refresh=()=>{const amount=Math.max(0,Number(amountInput.value)||0),fee=Math.max(0,Number($('[name="fee"]',form).value)||0),company=$('[name="feePayer"]',form).value==='company';$('#editRetentionReceivedPreview',overlay).textContent=money(otherReceived+amount);$('#editRetentionRemainingPreview',overlay).textContent=money(Math.max(0,row.retention-otherReceived-amount));$('#editRetentionNetPreview',overlay).textContent=money(company?Math.max(0,amount-fee):amount)};['amount','fee','feePayer'].forEach((name)=>$('[name="'+name+'"]',form).oninput=refresh);form.onsubmit=async(event)=>{event.preventDefault();const submit=$('button[type="submit"]',form);if(submit.disabled)return;submit.disabled=true;try{if(snapshot!==store.receivableChequeSnapshot(ar.id))throw Error('保留款或支票已變動，請重新開啟核對');const fd=new FormData(form);await store.updateRetentionReceipt(receipt.retentionReceiptId||receipt.id,{expectedSnapshot:snapshot,date:fd.get('date'),amount:fd.get('amount'),bankAccountId:fd.get('bankAccountId'),paymentMethod:fd.get('paymentMethod'),fee:fd.get('fee'),feePayer:fd.get('feePayer'),note:fd.get('note')})}catch(error){window.KushePhase1.toast(error.message||String(error));submit.disabled=false;return}try{closeOverlay();openReceiptHistories.add(ar.id);renderReceivables();setTimeout(()=>toggleReceivableDetail(ar.id,true),0);const result=store.getLastStoreTransactionResult?.();if(result?.status==='COMMITTED_WITH_NOTIFICATION_WARNING')committedPresentationWarning();else window.KushePhase1.toast('保留款收回與銀行交易已同步更新')}catch(error){committedPresentationWarning(error)}}}
  async function openAccountingDelete(id){let preview;try{preview=await store.receivableAccountingDeletePreview(id)}catch(error){window.KushePhase1.toast(error.message||String(error));return}closeOverlay();const overlay=document.createElement('div');overlay.className='erp-detail-overlay';overlay.innerHTML=`<section class="erp-detail-card receipt-card" role="dialog" aria-modal="true" aria-labelledby="accountingDeleteTitle"><header><div><span>應收帳務安全刪除</span><h2 id="accountingDeleteTitle">確定刪除這筆帳務？</h2><p>${esc(preview.billingNo||'—')}</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><div class="erp-detail-body"><div class="billing-detail-summary receipt-preview"><span>客戶<b>${esc(store.customerDisplayName?.({receivableId:id},preview.customerName||'—')??(preview.customerName||'—'))}</b></span><span>案場<b>${esc(preview.projectName||'—')}</b></span><span>請款日期<b>${esc(preview.billingDate||'—')}</b></span><span>請款單號<b>${esc(preview.billingNo||'—')}</b></span><span>請款總額<b>${money(preview.grossTotal)}</b></span><span>一般收款筆數<b>${preview.receiptCount}</b></span><span>保留款收回筆數<b>${preview.retentionReceiptCount}</b></span></div><p role="alert"><strong>此操作將同步刪除／沖回相關收款、保留款、銀行交易、應收帳款及請款單，並將原施工來源恢復為未請款。此操作無法復原。</strong></p></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="button" class="commission-secondary danger" data-confirm-accounting-delete>確認刪除整筆帳務</button></footer></section>`;document.body.appendChild(overlay);$$('[data-close-detail]',overlay).forEach((button)=>button.onclick=closeOverlay);overlay.onclick=(event)=>{if(event.target===overlay)closeOverlay()};$('[data-confirm-accounting-delete]',overlay).onclick=async(event)=>{const button=event.currentTarget;button.disabled=true;try{await store.deleteReceivableAccounting(id);openReceiptHistories.delete(id);closeOverlay();renderReceivables();window.KushePhase1.toast('帳務已安全刪除，收款與銀行交易已沖回，原施工已恢復未請款。')}catch(error){window.KushePhase1.toast(error.message||String(error));button.disabled=false}}}
  function verifiedLegacyReceivablePrincipalForMonth(state,month){
    const clean=(value)=>String(value||'').trim(),receivables=Array.isArray(state.receivables)?state.receivables:[],receipts=Array.isArray(state.receipts)?state.receipts:[],retentionReceipts=Array.isArray(state.retentionReceipts)?state.retentionReceipts:[],transactions=Array.isArray(state.bankTransactions)?state.bankTransactions:[],receiptIds=new Set(receipts.map((row)=>clean(row.id)).filter(Boolean)),receiptTransactionIds=new Set(receipts.map((row)=>clean(row.bankTransactionId)).filter(Boolean)),retentionIds=new Set(retentionReceipts.flatMap((row)=>[clean(row.id),clean(row.retentionReceiptId)]).filter(Boolean)),usedTransactionIds=new Set();
    const isModernReceiptTransaction=(row)=>receiptTransactionIds.has(clean(row.id))||receiptIds.has(clean(row.receiptId))||receiptIds.has(clean(row.sourceId))&&['receipt','receivable_receipt'].includes(clean(row.sourceType).toLowerCase());
    const isRetentionTransaction=(row)=>retentionIds.has(clean(row.retentionReceiptId))||retentionIds.has(clean(row.sourceId))||clean(row.sourceType).toLowerCase()==='retention_receipt'||/保留款/.test(`${row.category||''} ${row.description||''} ${row.note||''}`);
    const isReceivableIncome=(row)=>{const direction=clean(row.direction).toLowerCase(),type=clean(row.type).toLowerCase(),sourceType=clean(row.sourceType).toLowerCase(),semantic=`${sourceType} ${row.category||''} ${row.description||''} ${row.note||''}`;if(direction&&direction!=='in'||/expense|支出|付款/.test(type))return false;if(!direction&&!['income','收入','收款','入帳'].some((value)=>type.includes(value)))return false;if(/payable|salary|payroll|manual|應付|薪資|廠商付款/i.test(semantic))return false;return /receivable|receipt|應收|收款|入帳/i.test(semantic)};
    const principalMatches=(row,principal)=>{const fee=Math.max(0,store.num(row.fee)),values=[row.receiptAmount,row.amount,row.actualCredit,row.netAmount].filter((value)=>value!==undefined&&value!==null&&value!=='').map((value)=>store.num(value));return values.some((value)=>value===principal||row.feePayer==='company'&&value+fee===principal)};
    const eligible=(row,receivable,principal)=>{const id=clean(receivable.id),sourceType=clean(row.sourceType).toLowerCase();if(!clean(row.id)||isModernReceiptTransaction(row)||isRetentionTransaction(row)||!isReceivableIncome(row)||!principalMatches(row,principal))return false;if(row.receivableId&&clean(row.receivableId)!==id)return false;if(sourceType==='receivable'&&row.sourceId&&clean(row.sourceId)!==id)return false;return true};
    return receivables.reduce((sum,receivable)=>{const principal=store.num(receivable.legacyReceived),id=clean(receivable.id);if(principal<=0||!id)return sum;let candidates=transactions.filter((row)=>eligible(row,receivable,principal)&&(clean(row.receivableId)===id||clean(row.sourceType).toLowerCase()==='receivable'&&clean(row.sourceId)===id));if(candidates.length>1)return sum;if(candidates.length===0){const sourceNo=clean(receivable.sourceNo);if(!sourceNo||receivables.filter((row)=>clean(row.sourceNo)===sourceNo).length!==1)return sum;candidates=transactions.filter((row)=>eligible(row,receivable,principal)&&clean(row.sourceNo)===sourceNo)}if(candidates.length!==1)return sum;const transaction=candidates[0],transactionId=clean(transaction.id);if(usedTransactionIds.has(transactionId)||monthOf(transaction.date)!==month)return sum;usedTransactionIds.add(transactionId);return sum+principal},0)
  }
  // Month filters never infer a day from an incomplete or impossible ledger date.
  function receiptDateMonth(value){
    if(typeof value!=='string'||!/^(?!00)\d{4}-\d{2}-\d{2}$/.test(value))return '';
    const [year,month,day]=value.split('-').map(Number);
    return new Date(Date.UTC(year,month-1,day)).toISOString().slice(0,10)===value?value.slice(0,7):'';
  }
  function collectionMonth(row){
    const date=row.collectionType==='employee_cash'?store.employeeCashCollectionDate?.(row):row.date;
    return receiptDateMonth(date);
  }
  // Keep bank-first lookup for the default view. Explicit bank dates never fall back to collection dates.
  function actualReceiptMonth(receipt,state,retention=false){
    const clean=(value)=>String(value||'').trim(),transactions=Array.isArray(state.bankTransactions)?state.bankTransactions:[],transactionId=clean(receipt.bankTransactionId),receiptId=clean(receipt.retentionReceiptId||receipt.id),explicit=transactionId?transactions.filter((row)=>clean(row.id)===transactionId):[];
    const explicitMonth=explicit.length===1&&receiptDateMonth(explicit[0].date);
    if(explicitMonth)return explicitMonth;
    const sourceTypes=retention?['retention_receipt']:['receipt','receivable_receipt'],linked=receiptId?transactions.filter((row)=>(clean(row.sourceId)===receiptId&&sourceTypes.includes(clean(row.sourceType).toLowerCase()))||(retention?clean(row.retentionReceiptId)===receiptId:clean(row.receiptId)===receiptId)):[];
    return (linked.length===1&&receiptDateMonth(linked[0].date))||collectionMonth(receipt);
  }
  function verifiedLegacyReceiptMonths(receivable,state,review){
    const principal=store.num(receivable.legacyReceived),months=new Set();
    if(principal<=0)return months;
    const blocked=new Set((review?.postingIssues||[]).map(issue=>issue.index));
    const candidateMonths=new Set();
    // Keep rejected entries in the ambiguity checks without using their dates.
    const bankTransactions=(state.bankTransactions||[]).map((row,index)=>{
      const month=receiptDateMonth(row.date);
      if(!month||blocked.has(index)||review?.repeated?.has(row))return {...row,date:''};
      candidateMonths.add(month);
      return row;
    });
    const isolatedState={...state,bankTransactions,receivables:(state.receivables||[]).map((row)=>row===receivable?row:{...row,legacyReceived:0})};
    candidateMonths.forEach((month)=>{if(verifiedLegacyReceivablePrincipalForMonth(isolatedState,month)===principal)months.add(month)});
    return months;
  }
  function receivableReceiptMonthsById(state,basis=''){
    const clean=value=>String(value||'').trim(),receivables=Array.isArray(state.receivables)?state.receivables:[];
    const result=new Map(receivables.map(row=>[clean(row.id),new Set()]));
    const byId=new Map(receivables.map(row=>[clean(row.id),row]));
    const review=basis==='bank'?receiptHistoryReview(state):null;
    const resolve=row=>{
      const direct=byId.get(clean(row.receivableId));
      if(direct)return direct;
      if(row.receivableId||!row.billingId)return null;
      const matches=receivables.filter(item=>clean(item.billingId)===clean(row.billingId));
      return matches.length===1?matches[0]:null;
    };
    const add=(row,retention)=>{
      const receivable=resolve(row);
      if(!receivable)return;
      let month;
      if(basis==='bank'){
        const entry=review?.byRow.get(row);
        if(!entry||entry.issue||entry.matches.length!==1)return;
        month=receiptDateMonth(entry.matches[0].date);
      }else if(basis==='collection')month=collectionMonth(row);
      else month=actualReceiptMonth(row,state,retention);
      if(month)result.get(clean(receivable.id)).add(month);
    };
    (state.receipts||[]).forEach(row=>add(row,false));
    (state.retentionReceipts||[]).forEach(row=>add(row,true));
    // A legacy credit proves a bank date only. It cannot supply a collection day.
    if(basis!=='collection'&&(basis!=='bank'||review))receivables.forEach(row=>{
      verifiedLegacyReceiptMonths(row,state,review).forEach(month=>result.get(clean(row.id)).add(month));
    });
    return result;
  }
  const renderReceivablesWithRetention=renderReceivables;
  renderReceivables=function(){renderReceivablesWithRetention();if(!receivableActive)return;const state=store.getState(),month=monthOf(today()),retentionMonth=(state.retentionReceipts||[]).filter((row)=>monthOf(row.date)===month).reduce((sum,row)=>sum+store.num(row.amount),0),legacyMonth=verifiedLegacyReceivablePrincipalForMonth(state,month),monthCard=$$('.receivable-kpis article')[1];if(monthCard){const value=$('strong',monthCard);if(value)value.textContent=money(state.receipts.filter((row)=>monthOf(row.date)===month).reduce((sum,row)=>sum+store.num(row.amount),0)+retentionMonth+legacyMonth)}$$('[data-expand-receivable]').forEach((tr)=>{const id=tr.dataset.expandReceivable,ar=state.receivables.find((item)=>item.id===id);if(!ar)return;const row=receivableView(ar,state),actions=$('.receivable-actions',tr),status=$('.commission-status',tr),retentionCell=tr.children[8];if(status){status.textContent=row.status;status.classList.toggle('settled',row.status==='本期已收清'||row.status==='全部收清');status.classList.toggle('partial',row.status==='部分收款')}if(retentionCell&&row.retention>0){retentionCell.innerHTML=`<span class="retention-amount">${money(row.retentionOutstanding)}</span><span class="retention-status-badge ${row.retentionStatus}">${row.retentionOutstanding<=0?'已收回':row.retentionReceived>0?`已收 ${money(row.retentionReceived)} / 尚餘 ${money(row.retentionOutstanding)}`:'保留款待收'}</span>`}if(actions&&row.retentionOutstanding>0&&!$('[data-retention-receive]',actions)){const button=document.createElement('button');button.type='button';button.className='commission-secondary compact';button.dataset.retentionReceive=id;button.textContent='收回保留款';actions.insertBefore(button,$('[data-expand-button]',actions));button.onclick=(event)=>{event.stopPropagation();openRetentionReceipt(id)}}})};
  const renderReceivablesWithSafeAccountingDelete=renderReceivables;
  renderReceivables=function(){renderReceivablesWithSafeAccountingDelete();if(!receivableActive)return;$$('[data-expand-receivable]').forEach((tr)=>{const id=tr.dataset.expandReceivable,actions=$('.receivable-actions',tr);if(!actions||$('[data-delete-accounting]',actions))return;const button=document.createElement('button');button.type='button';button.className='commission-secondary compact danger';button.dataset.deleteAccounting=id;button.textContent='刪除整筆帳務';button.title='刪除前將檢查收款、銀行與請款關聯';actions.insertBefore(button,$('[data-expand-button]',actions));button.onclick=(event)=>{event.stopPropagation();openAccountingDelete(id)}})};
  const receiptDetailMarkupWithoutPanel=receiptDetailMarkup;
  receiptDetailMarkup=function(id,state){return receiptDetailMarkupWithoutPanel(id,state).replace('<td colspan="12">','<td colspan="7"><div class="receivable-detail-panel">').replace(/<\/td><\/tr>$/,'</div></td></tr>')};
  // P20 AR Actions-2: presentation only. Keep all original accounting handlers.
  let receivableMoreClose=null,receivableMoreSerial=0;
  function closeReceivableMore(restoreFocus=false){receivableMoreClose?.(restoreFocus)}
  function inactiveReceivableAction(text,className){
    const button=document.createElement('button');
    button.type='button';button.className=className;button.disabled=true;button.textContent=text;
    return button;
  }
  function receivableMoreActions(deleteButton){
    const wrapper=document.createElement('div'),trigger=document.createElement('button'),panel=document.createElement('div');
    wrapper.className='receivable-more-actions';trigger.type='button';trigger.className='receivable-more-toggle';trigger.textContent='更多';
    panel.className='receivable-more-panel';panel.id='receivable-more-'+(++receivableMoreSerial);panel.hidden=true;
    panel.setAttribute('role','group');panel.setAttribute('aria-label','帳務進階操作');
    trigger.setAttribute('aria-expanded','false');trigger.setAttribute('aria-controls',panel.id);trigger.setAttribute('aria-label','更多帳務操作');
    const originalDelete=deleteButton.onclick;
    deleteButton.className='receivable-action-delete';deleteButton.textContent='刪除帳務';
    deleteButton.onclick=(event)=>{closeReceivableMore();return originalDelete?.call(deleteButton,event)};
    const note=document.createElement('small');note.textContent='刪除前仍須通過原有確認';
    panel.append(deleteButton,note);wrapper.append(trigger,panel);
    trigger.onclick=(event)=>{
      event.preventDefault();event.stopPropagation();
      const wasOpen=trigger.getAttribute('aria-expanded')==='true';closeReceivableMore();if(wasOpen)return;
      // Portal avoids clipping at the table's horizontal scroll boundary / last row.
      document.body.append(panel);panel.hidden=false;trigger.setAttribute('aria-expanded','true');
      const box=trigger.getBoundingClientRect(),viewportWidth=document.documentElement.clientWidth,viewportHeight=window.innerHeight;
      panel.style.width=Math.min(204,Math.max(0,viewportWidth-16))+'px';
      const bounds=panel.getBoundingClientRect();
      panel.style.left=Math.max(8,Math.min(box.right-bounds.width,viewportWidth-bounds.width-8))+'px';
      panel.style.top=Math.max(8,Math.min(box.bottom+bounds.height+6<=viewportHeight-8?box.bottom+6:box.top-bounds.height-6,viewportHeight-bounds.height-8))+'px';
      const close=(restoreFocus=false)=>{
        if(receivableMoreClose!==close)return;
        receivableMoreClose=null;trigger.setAttribute('aria-expanded','false');panel.hidden=true;wrapper.append(panel);
        document.removeEventListener('pointerdown',outside,true);document.removeEventListener('keydown',key,true);
        document.removeEventListener('focusin',focusOutside,true);document.removeEventListener('scroll',scrolled,true);window.removeEventListener('resize',scrolled);
        if(restoreFocus&&trigger.isConnected)trigger.focus({preventScroll:true});
      };
      const outside=(e)=>{if(!panel.contains(e.target)&&!trigger.contains(e.target))close()};
      const focusOutside=(e)=>{if(!panel.contains(e.target)&&e.target!==trigger)close()};
      const scrolled=()=>{
        const now=trigger.getBoundingClientRect();
        // Ignore a queued scroll event from bringing the trigger into view.
        if(Math.abs(now.left-box.left)>1||Math.abs(now.top-box.top)>1||document.documentElement.clientWidth!==viewportWidth||window.innerHeight!==viewportHeight)close();
      };
      const key=(e)=>{
        if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close(true)}
        else if(e.key==='Tab'&&panel.contains(document.activeElement)){
          e.preventDefault();const backwards=e.shiftKey;close(true);
          if(!backwards){
            const targets=[...document.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')].filter(node=>!node.disabled&&node.tabIndex>=0&&node.getClientRects().length&&!node.closest('[hidden],[inert]'));
            targets[targets.indexOf(trigger)+1]?.focus();
          }
        }
      };
      receivableMoreClose=close;
      document.addEventListener('pointerdown',outside,true);document.addEventListener('keydown',key,true);
      document.addEventListener('focusin',focusOutside,true);document.addEventListener('scroll',scrolled,true);window.addEventListener('resize',scrolled);
      deleteButton.focus({preventScroll:true});
    };
    return wrapper;
  }
  function compactReceivableTable(){
    const table=$('#receivablesApp .receivable-table');if(!table)return;const header=$(':scope>thead>tr',table);if(header)header.innerHTML='<th>請款資訊</th><th>客戶／案場</th><th class="num">本期應收</th><th>收款進度</th><th class="num">保留款</th><th>狀態</th><th>操作</th>';$$(':scope>tbody>tr>td[colspan]',table).forEach((cell)=>{cell.colSpan=7});const state=store.getState();
    $$('.receivable-main-row',table).forEach((row)=>{const cells=[...row.children];if(cells.length!==12)return;const id=row.dataset.expandReceivable,source=state.receivables.find((item)=>item.id===id),view=source?receivableView(source,state):null,make=(className)=>{const td=document.createElement('td');td.className=className;return td};
      const billingInfo=make('receivable-billing-info'),billingTop=document.createElement('div'),sourceNo=$('b',cells[0]),receiptCount=$('.receipt-count-badge',cells[0]),billingDate=document.createElement('small'),billingMeta=document.createElement('div'),due=$('.receivable-due',cells[0]);billingTop.className='receivable-billing-top';billingDate.className='receivable-billing-date';billingMeta.className='receivable-billing-meta';if(sourceNo)billingTop.append(sourceNo);billingDate.textContent=cells[3].textContent.trim();if(receiptCount){receiptCount.classList.add('receivable-billing-chip');billingMeta.append(receiptCount)}if(due){due.classList.add('receivable-billing-chip','is-due');billingMeta.append(due)}billingInfo.append(billingTop,billingDate,billingMeta);
      const party=make('receivable-party');party.innerHTML=`<strong>${esc(cells[1].textContent.trim())}</strong><small>${esc(cells[2].textContent.trim())}</small>`;
      const amount=make('receivable-period-amount num');amount.innerHTML=`<strong>${esc(cells[5].textContent.trim())}</strong><small>請款總額 ${esc(cells[4].textContent.trim())}</small>`;
      const progress=make(`receivable-progress ${view&&view.outstanding>0?'is-open':'is-settled'}`);progress.innerHTML=view&&view.outstanding>0?`<strong>未收 ${esc(cells[7].textContent.trim())}</strong><small>已收 ${esc(cells[6].textContent.trim())}</small>`:`<span class="receivable-paid-badge">已收清</span><small>已收 ${esc(cells[6].textContent.trim())}</small>`;
      const retention=cells[8];retention.className='receivable-retention num';if(!$('.retention-amount',retention)){const zero=document.createElement('span');zero.className='retention-amount';zero.textContent=money(0);retention.prepend(zero)}const status=make('receivable-status-stack'),invoiceBadge=$('.invoice-status-badge',cells[9]),collectionBadge=$('.commission-status',cells[10]);if(invoiceBadge){if(invoiceBadge.classList.contains('no_invoice'))invoiceBadge.textContent='不開發票';status.append(invoiceBadge)}if(collectionBadge)status.append(collectionBadge);
      const actions=cells[11];actions.className='receivable-actions-cell';const actionGroup=$('.receivable-actions',actions);
      if(actionGroup){
        const collectButton=$('[data-receive]',actionGroup),retentionButton=$('[data-retention-receive]',actionGroup),expandButton=$('[data-expand-button]',actionGroup),deleteButton=$('[data-delete-accounting]',actionGroup);
        const primaryRow=document.createElement('div'),secondaryRow=document.createElement('div');
        primaryRow.className='receivable-action-primary-row';secondaryRow.className='receivable-action-secondary-row';
        if(collectButton){collectButton.classList.add('receivable-action-collect');primaryRow.append(collectButton)}
        else primaryRow.append(inactiveReceivableAction('本期已收清','receivable-action-collect'));
        if(retentionButton){retentionButton.classList.add('receivable-action-retention');retentionButton.textContent='收保留款';primaryRow.append(retentionButton)}
        else primaryRow.append(inactiveReceivableAction(view&&view.retention>0?'保留款已收':'無保留款','receivable-action-retention'));
        if(expandButton){
          const historyButton=document.createElement('button');historyButton.type='button';historyButton.className='receivable-history-link';historyButton.dataset.expandButton=id;
          historyButton.textContent=openReceiptHistories.has(id)?'收合歷程':'收款歷程';historyButton.setAttribute('aria-label',openReceiptHistories.has(id)?'收合收款歷程':'查看收款歷程');historyButton.setAttribute('aria-expanded',String(openReceiptHistories.has(id)));
          historyButton.onclick=(event)=>{event.stopPropagation();toggleReceivableDetail(id)};secondaryRow.append(historyButton);
          expandButton.removeAttribute('data-expand-button');expandButton.dataset.viewReceivableBilling=id;expandButton.className='receivable-detail-link';expandButton.textContent='查看請款單';expandButton.setAttribute('aria-label','查看對應請款單');expandButton.removeAttribute('aria-expanded');
          expandButton.onclick=(event)=>{event.stopPropagation();openReceivableBilling(id)};secondaryRow.append(expandButton);
        }
        if(deleteButton)secondaryRow.append(receivableMoreActions(deleteButton));
        actionGroup.replaceChildren(primaryRow,secondaryRow);
      }
      row.replaceChildren(billingInfo,party,amount,progress,retention,status,actions)
    })
  }
  const receivableViewTabs = [['outstanding', '待收款'], ['settled', '已沖銷完'], ['all', '全部']];
  const renderReceivablesWithViewTabs=renderReceivables;
  const receiptBasisOptions=[['','入帳優先'],['collection','收款日（含代收）'],['bank','銀行入帳日']];
  const receiptBasisHint='「入帳優先」在沒有入帳日時按收款日查詢。查員工代收日請選「收款日」，查已核對的繳回款請選「銀行入帳日」。';
  renderReceivables=function(){
    renderReceivablesWithViewTabs();
    if(!receivableActive)return;
    const panel=$('#receivablesApp .commission-filters');
    if(!panel)return;
    panel.insertAdjacentHTML('afterbegin',`<div class="receivable-view-switch" role="group" aria-label="應收帳款查帳篩選">${receivableViewTabs.map(([value,label])=>`<button type="button" class="${receivableFilters.view===value?'is-active':''}" data-receivable-view="${value}" aria-pressed="${receivableFilters.view===value}">${label}</button>`).join('')}</div>`);
    const monthLabel=$('#receivableMonth',panel)?.closest('label');
    if(monthLabel){
      const label=$('span',monthLabel);
      if(label)label.textContent='應收月份';
      const options=receiptBasisOptions.map(([value,text])=>`<option value="${value}" ${value===receivableFilters.receiptBasis?'selected':''}>${text}</option>`).join('');
      monthLabel.insertAdjacentHTML('afterend',`<label><span>月份依據</span><select id="receivableReceiptBasis">${options}</select></label><label><span>收款月份</span><input id="receivableReceiptMonth" type="month" value="${esc(receivableFilters.receiptMonth)}"></label>`);
    }
    for(const [id,key] of [['receivableReceiptMonth','receiptMonth'],['receivableReceiptBasis','receiptBasis']]){
      const control=$('#'+id,panel);
      if(control)control.onchange=()=>{receivableFilters[key]=control.value;renderReceivables()};
    }
    panel.insertAdjacentHTML('beforeend','<p class="receivable-filter-note" style="margin:10px 0 0;color:#718096;font-size:12px">應收月份按請款／應收建立日。'+receiptBasisHint+'</p>');
    $$('[data-receivable-view]',panel).forEach((button)=>button.onclick=()=>{const value=button.dataset.receivableView;if(receivableFilters.view===value)return;receivableFilters.view=value;renderReceivables()});
    compactReceivableTable();
  };
  const customerDeductionCategories=store.CUSTOMER_DEDUCTION_CATEGORIES||['垃圾清運費','清潔費','修繕／缺失扣款','管理費／水電','工安／罰款','代墊／代扣','其他扣款'];
  function deductionOptions(selected){return customerDeductionCategories.map((value)=>'<option '+(value===selected?'selected':'')+'>'+esc(value)+'</option>').join('')}
  function deductionRowMarkup(row={}){return '<div class="customer-deduction-row" data-deduction-id="'+esc(row.id||'')+'"><label><span>類別</span><select name="deductionCategory">'+deductionOptions(row.category||customerDeductionCategories[0])+'</select></label><label><span>金額</span><input name="deductionAmount" type="number" min="1" step="1" value="'+(store.num(row.amount)||'')+'" placeholder="0"></label><label class="customer-deduction-note"><span>說明／備註</span><input name="deductionNote" value="'+esc(row.note||'')+'" placeholder="扣款原因或說明"></label><button type="button" class="customer-deduction-remove" aria-label="刪除此扣款">刪除</button></div>'}
  function receiptEditor(ar,receipt=null){
    if(receipt?.chequeId)return window.KusheCheques?.openDetail(ar.id,receipt.chequeId);
    if(cashDeposited(receipt))return window.KushePhase1.toast('這筆代收款已繳回，無法直接編輯。請從員工代收款核對繳回紀錄。');
    const issue=receipt&&store.receiptChangeIssue?.(receipt.id);
    if(issue)return window.KushePhase1.toast(issue);
    const state=store.getState(),financial=receivableFinancialForDisplay(ar.id,state);if(financial?.valid===false){window.KushePhase1.toast((financial.issues||[]).map(x=>typeof x==='string'?x:x.message||x.code).join('；')||'帳款待核對');return}
    // Don't render the formal balance as a proposed payment, even as the
    // browser's defaultValue. The maximum remains the verified balance.
    const pendingBill = !receipt && state.meta?.billingNegotiations?.length && originalBillingForReceivable(ar,state);
    const pendingGroup = pendingBill && window.KusheBillingGroups?.activeFor?.(pendingBill.id);
    const pendingNegotiation = pendingBill && negotiationHint(pendingBill.id,pendingGroup?.document?.id,state);
    const editing=Boolean(receipt),otherReceived=financial?financial.settlement.received-(editing?store.receiptSettlementAmount(receipt):0):store.num(ar.legacyReceived)+(state.receipts||[]).filter((row)=>row!==receipt&&row.receivableId===ar.id).reduce((sum,row)=>sum+store.receiptSettlementAmount(row),0),reserved=financial?.settlement.pendingChequeReserved??(Array.isArray(ar.receivableCheques)?ar.receivableCheques.filter(c=>c.status==='pending'&&c.purpose!=='retention').reduce((sum,c)=>sum+store.num(c.reservedAmount),0):0),maximum=Math.max(0,(financial?.effective.receivable??store.num(ar.amount))-otherReceived-reserved),cash=editing?store.receiptCashAmount(receipt):pendingNegotiation?'':maximum,deductions=editing?store.receiptDeductions(receipt):[],selectedBank=receipt?.bankAccountId||receipt?.bankId||'',retention=financial?.settlement.retentionOutstanding??Math.max(0,store.num(ar.retentionAmount??ar.retention)-store.num(ar.retentionReceived)),employeeCash=receipt?.collectionType==='employee_cash',selectedCollector=receipt?.collectorEmployeeId||'';
    let expectedSnapshot;
    try{
      expectedSnapshot=store.receivableChequeSnapshot?.(ar.id);
      if(!expectedSnapshot)throw new Error('無法核對應收紀錄，請重新整理後再開啟收款。');
    }catch(error){return window.KushePhase1.toast(error.message||String(error))}
    const collectorNames=new Map();
    for(const employee of state.employees){
      const name=String(employee.name||'').trim();
      collectorNames.set(name,(collectorNames.get(name)||0)+1);
    }
    const collectorOptions=state.employees.map(employee=>{
      const name=String(employee.name||'').trim();
      const label=collectorNames.get(name)>1?name+'（編號 '+employee.id+'）':name;
      return '<option value="'+esc(employee.id)+'" '+(String(employee.id)===String(selectedCollector)?'selected':'')+'>'+esc(label||'—')+'</option>';
    }).join('');
    const receiptSubmitKey=editing?'':`receipt-${ar.id}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    closeOverlay();
    const overlay=document.createElement('div');overlay.className='erp-detail-overlay';
    overlay.innerHTML='<section class="erp-detail-card receipt-card customer-deduction-modal" role="dialog" aria-modal="true"><header><div><span>應收帳款</span><h2>'+(editing?'編輯收款與客戶扣款':esc(ar.sourceNo||'新增收款'))+'</h2><p>銀行收款會同步銀行入帳；員工現金代收只沖銷應收，先標記「待繳回」。</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><form id="receiptEditorForm"><div class="erp-detail-body"><div class="billing-detail-summary receipt-preview customer-settlement-preview"><span>應收餘額<b>'+money(maximum)+'</b></span><span>本次客戶付款<b id="customerCashPreview">'+money(cash)+'</b></span><span>客戶扣款合計<b id="customerDeductionPreview">'+money(store.receiptDeductionAmount(receipt||{}))+'</b></span><span>本次沖銷應收<b id="customerSettlementPreview">'+money(editing?store.receiptSettlementAmount(receipt):cash)+'</b></span><span>銀行實際入帳<b id="customerBankPreview">'+money(employeeCash?0:(receipt?.netAmount??cash))+'</b></span><span>沖銷後未收<b id="customerOutstandingPreview">'+money(Math.max(0,maximum-(editing?store.receiptSettlementAmount(receipt):cash)))+'</b></span><span>保留款待收<b>'+money(retention)+'</b></span></div><div class="receipt-form-grid"><label><span>收款日期</span><input name="date" type="date" data-posting-date max="'+today()+'" value="'+esc(receipt?.date||today())+'" required></label><label><span>本次客戶付款</span><input name="cashAmount" type="number" min="0" max="'+maximum+'" step="1" value="'+cash+'" required></label><label><span>收款類型</span><select name="collectionType" '+(editing?'disabled':'')+'><option value="bank" '+(!employeeCash?'selected':'')+'>公司直接收款／入銀行</option><option value="employee_cash" '+(employeeCash?'selected':'')+'>員工現金代收</option></select></label><label data-collector-field '+(employeeCash?'':'hidden')+'><span>代收員工</span><select name="collectorEmployeeId"><option value="">請選擇代收員工</option>'+collectorOptions+'</select></label><label data-bank-field><span>收款銀行帳戶</span><select name="bankId"><option value="">請選擇帳戶</option>'+state.banks.map((bank)=>'<option value="'+esc(bank.id)+'" '+(bank.id===selectedBank?'selected':'')+'>'+esc(bank.name||bank.bank||bank.account||'銀行帳戶')+'</option>').join('')+'</select></label><label data-bank-field><span>收款方式</span><select name="paymentMethod">'+['銀行轉帳','現金','支票','其他'].map((value)=>'<option '+(receipt?.paymentMethod===value?'selected':'')+'>'+value+'</option>').join('')+'</select></label><label data-bank-field><span>銀行手續費</span><input name="fee" type="number" min="0" step="1" value="'+store.num(receipt?.fee)+'"></label><label data-bank-field><span>手續費負擔方式</span><select name="feePayer"><option value="company" '+(receipt?.feePayer!=='counterparty'?'selected':'')+'>公司負擔</option><option value="counterparty" '+(receipt?.feePayer==='counterparty'?'selected':'')+'>付款人負擔</option></select></label><label class="receipt-note-field"><span>備註</span><input name="note" value="'+esc(receipt?.note||'')+'" placeholder="匯款末五碼、現場代收說明或其他備註"></label></div><p data-employee-cash-note '+(employeeCash?'':'hidden')+' style="margin:12px 0 0;color:#8b611c;font-size:12px">員工代收後會立即沖銷應收，但不增加銀行餘額；現金先標記為「員工保管中／待繳回」。</p><section class="customer-deduction-editor"><header><div><h3>建設／客戶扣款</h3><p>垃圾清運、清潔、修繕缺失、管理水電、工安罰款、代墊代扣等，可新增多筆。</p></div><button type="button" class="commission-secondary compact" data-add-deduction>＋ 新增扣款</button></header><div data-deduction-rows></div><p class="customer-deduction-retention-note">保留款請使用既有保留款收回流程，不屬於客戶扣款。</p></section></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary">'+(editing?'儲存修改':'確認收款')+'</button></footer></form></section>';
    document.body.appendChild(overlay);
    const form=$('#receiptEditorForm',overlay),rowsHost=$('[data-deduction-rows]',form),cashInput=$('[name="cashAmount"]',form),feeInput=$('[name="fee"]',form),feePayer=$('[name="feePayer"]',form),bankSelect=$('[name="bankId"]',form),paymentMethod=$('[name="paymentMethod"]',form),collectionType=$('[name="collectionType"]',form),collectorSelect=$('[name="collectorEmployeeId"]',form),collectorField=$('[data-collector-field]',form),employeeNote=$('[data-employee-cash-note]',form);
    if (pendingNegotiation) {
      const reminder = document.createElement('p');
      reminder.dataset.negReceipt = '';
      reminder.textContent = pendingNegotiation + '。請填本次實收，議價差額不列入客戶扣款。';
      $('.erp-detail-body',form).prepend(reminder);
      cashInput.placeholder = '輸入本次實際收款';
    }
    const bindRows=()=>{$$('.customer-deduction-remove',rowsHost).forEach((button)=>button.onclick=()=>{button.closest('.customer-deduction-row').remove();refresh()})};
    deductions.forEach((row)=>rowsHost.insertAdjacentHTML('beforeend',deductionRowMarkup(row)));bindRows();
    const readDeductions=()=>$$('.customer-deduction-row',rowsHost).map((row)=>({id:row.dataset.deductionId||'',category:$('[name="deductionCategory"]',row).value,amount:$('[name="deductionAmount"]',row).value,note:$('[name="deductionNote"]',row).value}));
    const refresh=()=>{const cashAmount=Math.max(0,Number(cashInput.value)||0),deductionAmount=readDeductions().reduce((sum,row)=>sum+Math.max(0,Number(row.amount)||0),0),settlement=cashAmount+deductionAmount,isEmployeeCash=collectionType.value==='employee_cash',fee=Math.max(0,Number(feeInput.value)||0),company=feePayer.value==='company';collectorField.hidden=!isEmployeeCash;collectorField.style.display=isEmployeeCash?'grid':'none';employeeNote.hidden=!isEmployeeCash;employeeNote.style.display=isEmployeeCash?'block':'none';collectorSelect.required=isEmployeeCash;$$('[data-bank-field]',form).forEach((field)=>{field.hidden=isEmployeeCash;field.style.display=isEmployeeCash?'none':'grid'});if(isEmployeeCash){bankSelect.required=false;bankSelect.disabled=true;feeInput.value='0';feeInput.disabled=true;feePayer.disabled=true;paymentMethod.disabled=true}else if(cashAmount<=0){feeInput.value='0';feeInput.disabled=true;feePayer.disabled=true;bankSelect.required=false;bankSelect.disabled=true;paymentMethod.disabled=false}else{feeInput.disabled=false;feePayer.disabled=false;bankSelect.disabled=false;bankSelect.required=true;paymentMethod.disabled=false}$('#customerCashPreview',overlay).textContent=money(cashAmount);$('#customerDeductionPreview',overlay).textContent=money(deductionAmount);$('#customerSettlementPreview',overlay).textContent=money(settlement);$('#customerBankPreview',overlay).textContent=money(isEmployeeCash||cashAmount<=0?0:company?Math.max(0,cashAmount-fee):cashAmount);$('#customerOutstandingPreview',overlay).textContent=money(Math.max(0,maximum-settlement));window.KusheCheques?.syncReceiptEditor?.(form)};
    $('[data-add-deduction]',form).onclick=()=>{rowsHost.insertAdjacentHTML('beforeend',deductionRowMarkup());bindRows();refresh();const row=rowsHost.lastElementChild;$('[name="deductionCategory"]',row)?.focus()};
    form.addEventListener('input',refresh);form.addEventListener('change',refresh);refresh();
    const chequeEntry=window.KusheCheques?.bindReceiptEditor({form,ar,receipt,refresh});
    const close=()=>closeOverlay();$$('[data-close-detail]',overlay).forEach((button)=>button.onclick=close);overlay.onclick=(event)=>{if(event.target===overlay)close()};
    form.onsubmit=async(event)=>{event.preventDefault();const submit=event.submitter||$('button[type="submit"]',form);if(submit.disabled)return;submit.disabled=true;let isEmployeeCash=false,isCheque=false;try{isEmployeeCash=collectionType.value==='employee_cash';const values={date:form.elements.date.value,cashAmount:form.elements.cashAmount.value,amount:form.elements.cashAmount.value,collectionType:isEmployeeCash?'employee_cash':'bank',collectorEmployeeId:isEmployeeCash?collectorSelect.value:'',collectedAt:isEmployeeCash?form.elements.date.value:'',handoverStatus:isEmployeeCash?'pending':'',bankId:isEmployeeCash||form.elements.bankId.disabled?'':form.elements.bankId.value,paymentMethod:isEmployeeCash?'員工現金代收':paymentMethod.value,fee:isEmployeeCash||form.elements.fee.disabled?0:form.elements.fee.value,feePayer:isEmployeeCash||form.elements.feePayer.disabled?'company':form.elements.feePayer.value,note:form.elements.note.value,deductions:readDeductions()};isCheque=Boolean(chequeEntry?.isCheque());if(isCheque){chequeEntry.check();const ticket={...chequeEntry.read(),amount:values.cashAmount,note:values.note,deductions:values.deductions,idempotencyKey:receiptSubmitKey};chequeEntry.lock(true);try{await store.saveReceivableCheque(ar.id,ticket)}finally{chequeEntry.lock(false)}}else if(editing){
      if(store.receivableChequeSnapshot(ar.id)!==expectedSnapshot)
        throw new Error('此筆收款已變動，已保留輸入。請核對收款歷程，取消後重新開啟。');
      if(isEmployeeCash){
        const selected=state.employees.filter(row=>String(row.id)===values.collectorEmployeeId);
        if(selected.length!==1)throw new Error('所選代收員工無法唯一確認，請先核對。');
        values.expectedCollectorName=String(selected[0].name||'').trim();
      }
      await store.updateReceipt(receipt.id,{...values,expectedSnapshot});
    }else{
      // Let the Store verify a retry after a lost response, even if its
      // successful posting changed the amounts shown by the form.
      const retry=(store.getState().receipts||[]).some(row=>row.idempotencyKey===receiptSubmitKey);
      if(!retry&&store.receivableChequeSnapshot(ar.id)!==expectedSnapshot)
        throw new Error('此筆應收或收款紀錄已變動，已保留輸入。請核對收款歷程，取消後重新開啟。');
      await store.addReceipt({...values,receivableId:ar.id,idempotencyKey:receiptSubmitKey,expectedSnapshot});
    }}catch(error){window.KushePhase1.toast(error.message||String(error));window.KusheCheques?.receiptError?.(form,error);submit.disabled=['RECOVERY_FAILED','RECEIPT_WRITES_BLOCKED'].includes(error?.code)||error.transactionStatus==='RECOVERY_REQUIRED';return}try{close();openReceiptHistories.add(ar.id);renderReceivables();setTimeout(()=>toggleReceivableDetail(ar.id,true),0);const result=store.getLastStoreTransactionResult?.();if(result?.status==='COMMITTED_WITH_NOTIFICATION_WARNING')committedPresentationWarning();else window.KushePhase1.toast(isCheque?'支票已登記為待兌現；銀行未入帳、應收尚未沖銷':isEmployeeCash?'員工代收已記錄；應收已沖銷，現金待繳回':'收款已儲存，應收沖銷、銀行入帳與案場扣款已同步')}catch(error){committedPresentationWarning(error)}};
  }
  openReceipt=function(id){const data=store.getState(),ar=data.receivables.find((row)=>row.id===id);if(!ar)return;const row=receivableView(ar,data);if(row.financial?.valid===false)return window.KushePhase1.toast('此筆帳款待核對，請先查看折讓與收款紀錄');if(row.outstanding<=0)return window.KushePhase1.toast('此筆應收已收清');receiptEditor(ar)};
  openEditReceipt=function(id){const state=store.getState(),receipt=state.receipts.find((row)=>row.id===id),ar=receipt&&state.receivables.find((row)=>row.id===receipt.receivableId);if(receipt&&ar)receiptEditor(ar,receipt)};
  // Requirement 3: selectors below only read the published Store snapshot.
  const detailText=(value)=>typeof value==='string'||typeof value==='number'?String(value).trim():'';
  const detailNumber=(value)=>((typeof value==='number'||typeof value==='string'&&value.trim()!=='')&&Number.isFinite(Number(value)))?Number(value):null;
  const detailMoney=(value)=>detailNumber(value)===null?'—':money(value);
  function openReceivableBilling(id){
    const state=store.getState(),ar=(state.receivables||[]).find((row)=>String(row.id)===String(id));
    const billing=ar?originalBillingForReceivable(ar,state):null;
    if(!billing){window.KushePhase1.toast('找不到唯一對應請款單，請確認資料關聯');return}
    openBillingDetail(billing.id);
  }
  function originalBillingForReceivable(ar,state){
    const id=detailText(ar.billingId),number=detailText(ar.sourceNo),billings=state.billings||[];
    const matches=id?billings.filter(b=>detailText(b.id)===id):number?billings.filter(b=>detailText(b.number)===number):[];
    if(matches.length!==1)return null;
    const billing=matches[0];
    if(billing.receivableId&&detailText(billing.receivableId)!==detailText(ar.id))return null;
    if(number&&detailText(billing.number)&&number!==detailText(billing.number))return null;
    if(number&&billings.filter(b=>detailText(b.number)===number).length>1)return null;
    for(const field of ['customer','project']){
      const left=detailText(ar[field]||ar[field+'Id']),right=detailText(billing[field]||billing[field+'Id']);
      if(left&&right&&left!==right)return null;
    }
    return billing;
  }
  function originalDailySources(line,billing,state){
    const refs=Array.isArray(line.sourceRefs)?line.sourceRefs:[],rows=[],seen=new Set();let incomplete=refs.length===0;
    for(const ref of refs){
      if(!ref||typeof ref!=='object'){incomplete=true;continue}
      const workId=detailText(ref.workItemId),groupId=detailText(ref.sourceGroupKey),hasIndex=ref.sourceItemIndex!==undefined&&ref.sourceItemIndex!==null,index=detailNumber(ref.sourceItemIndex);
      const ids=Array.isArray(ref.dailyLogIds)?ref.dailyLogIds.map(detailText):[],logs=state.dailyLogs||[];
      if((hasIndex&&(!Number.isInteger(index)||index<0))||(!workId&&!(hasIndex&&(groupId||ids.length)))||ids.some(id=>!id||logs.filter(log=>detailText(log.id)===id).length!==1)){incomplete=true;continue}
      const copies=[];
      for(const log of logs){
        if(groupId&&detailText(log.groupId||log.id)!==groupId||ids.length&&!ids.includes(detailText(log.id)))continue;
        (Array.isArray(log.items)?log.items:[]).forEach((item,itemIndex)=>{
          if(!item||workId&&detailText(item.workItemId)!==workId||hasIndex&&itemIndex!==index)return;
          copies.push({log,item,index:itemIndex});
        });
      }
      const contexts=new Set(copies.map(c=>JSON.stringify([detailText(c.log.groupId||c.log.id),c.index])));
      if(!copies.length||contexts.size!==1||ids.some(id=>!copies.some(c=>detailText(c.log.id)===id))){incomplete=true;continue}
      const conflicts=copies.some(({log,item})=>{
        for(const field of ['customer','project']){
          const source=detailText(log[field]||log[field+'Id']),target=detailText(billing[field]||billing[field+'Id']);
          if(source&&target&&source!==target)return true;
        }
        if(item.billingId&&detailText(item.billingId)!==detailText(billing.id))return true;
        if(!item.billingId&&log.billingId&&detailText(log.billingId)!==detailText(billing.id))return true;
        if(ref.date&&detailText(ref.date)!==detailText(log.date))return true;
        return ['quotationId','quotationLineId'].some(key=>detailText(ref[key])&&detailText(ref[key])!==detailText(item[key]));
      });
      const content=({log,item})=>JSON.stringify([detailText(log.date),...['house','item','unit','workItemId','quotationId','quotationLineId','taxMode','pricingType'].map(key=>detailText(item[key])),...['qty','price','subtotal','untaxedSubtotal'].map(key=>detailNumber(item[key]))]);
      if(conflicts||new Set(copies.map(content)).size!==1){incomplete=true;continue}
      const first=copies[0],key=JSON.stringify([detailText(first.item.workItemId),detailText(first.log.groupId||first.log.id),first.index]);
      if(!seen.has(key)){seen.add(key);rows.push({...first,ref,key})}
    }
    return {rows,incomplete};
  }
  function originalBillingDates(line){
    const date=detailText(line.date);if(date&&!date.includes('、'))return date;
    const dates=[...(date?date.split('、'):[]),...(Array.isArray(line.dates)?line.dates:[]),...(Array.isArray(line.sourceRefs)?line.sourceRefs:[]).map(ref=>ref?.date)].map(detailText).filter(Boolean);
    return [...new Set(dates)].join('、')||'—';
  }
  function billingSourceDifference(line,sources){
    if(sources.incomplete||!sources.rows.length)return false;
    const items=sources.rows.map(row=>row.item),qty=detailNumber(line.qty);
    if(qty!==null&&items.every(item=>detailNumber(item.qty)!==null)&&qty!==items.reduce((sum,item)=>sum+detailNumber(item.qty),0))return true;
    if(items.some(item=>['house','item','unit'].some(key=>detailText(line[key])&&detailText(item[key])&&detailText(line[key])!==detailText(item[key]))||detailNumber(line.price)!==null&&detailNumber(item.price)!==null&&detailNumber(line.price)!==detailNumber(item.price)))return true;
    const date=detailText(line.date),dates=sources.rows.map(row=>detailText(row.ref.date||row.log.date)).filter(Boolean);
    return Boolean(date&&!date.includes('、')&&dates.some(value=>value!==date));
  }
  function billingSingleSourceDisplayEqual(line,{log,item,ref}){
    const text=(value)=>detailText(value)||'—';
    return text(line.house)===text(item.house)
      &&originalBillingDates(line)===text(ref.date||log.date)
      &&text(line.item)===text(item.item)
      &&text(line.unit)===text(item.unit)
      &&detailNumber(line.qty)===detailNumber(item.qty)
      &&detailNumber(line.price)===detailNumber(item.price)
      &&detailNumber(line.subtotal)===detailNumber(item.untaxedSubtotal??item.subtotal);
  }
  function buildOriginalBillingPresentation(billing,state){
    if(!billing)return {resolved:false,groups:[]};
    const lines=Array.isArray(billing.lines)?billing.lines:[];
    const wrapped=lines.map((line,originalIndex)=>({line,originalIndex})),displayLines=window.KusheDisplaySort?.sortWorkRows?window.KusheDisplaySort.sortWorkRows(wrapped,{date:(entry)=>originalBillingDates(entry.line),house:(entry)=>entry.line?.house,item:(entry)=>entry.line?.item}):wrapped.sort((a,b)=>window.KusheDisplaySort.compareHouse(a.line?.house,b.line?.house)||a.originalIndex-b.originalIndex);
    const displayRows=displayLines.map(({line,originalIndex})=>{
      const house=detailText(line?.house),subtotal=detailNumber(line?.subtotal);
      if(!line||typeof line!=='object')return {house,originalIndex,subtotal,warning:true,incomplete:true};
      const sources=originalDailySources(line,billing,state),cells=[detailText(line.house)||'—',originalBillingDates(line),detailText(line.item)||'—',detailText(line.unit)||'—',detailNumber(line.qty)===null?'—':detailText(line.qty)];
      const sourceDifferent=billingSourceDifference(line,sources);
      const sourceMatch=sources.rows.length===1&&!sources.incomplete&&!sourceDifferent&&billingSingleSourceDisplayEqual(line,sources.rows[0]);
      const sourceItems=sources.rows.map(({log,item,ref,key})=>({key,values:[detailText(item.house)||'—',detailText(ref.date||log.date)||'—',detailText(item.item)||'—',detailText(item.unit)||'—',detailNumber(item.qty)===null?'—':detailText(item.qty),detailMoney(item.price),detailMoney(item.untaxedSubtotal??item.subtotal)]}));
      return {house,originalIndex,subtotal,warning:sources.incomplete||sourceDifferent,values:[...cells,detailMoney(line.price),detailMoney(line.subtotal)],sourceItems,sourceCount:sources.rows.length,sourceMatch,sourceIncomplete:sources.incomplete,sourceDifferent};
    });
    const groups=[],byHouse=new Map();
    for(const row of displayRows){
      const known=row.house&&row.house!=='—',key=known?'house:'+row.house:'line:'+row.originalIndex;
      let group=byHouse.get(key);
      if(!group){group={key:row.originalIndex,house:known?row.house:'—',rows:[]};byHouse.set(key,group);groups.push(group)}
      group.rows.push(row);
    }
    groups.forEach(group=>{group.total=group.rows.every(row=>row.subtotal!==null)?group.rows.reduce((sum,row)=>sum+row.subtotal,0):null;group.warnings=group.rows.filter(row=>row.warning).length});
    return {resolved:true,billingId:billing.id,groups};
  }
  function originalBillingDetailMarkup(billing,state){
    const presentation=buildOriginalBillingPresentation(billing,state);
    if(!presentation.resolved)return '<h3>原請款細項</h3><p data-billing-unresolved>無法確認唯一原請款單</p>';
    const rows=presentation.groups.map(group=>{
      const lines=group.rows.map(row=>{
        if(row.incomplete)return '<tr><td colspan="7">原請款列資料不完整</td></tr>';
        const sourceControl=row.sourceMatch?'':row.sourceCount?'<button class="receivable-source-toggle" type="button" data-source-toggle="'+row.originalIndex+'" data-source-count="'+row.sourceCount+'" aria-expanded="false">查看來源 '+row.sourceCount+'筆</button>':'';
        let html='<tr data-original-billing-line="'+row.originalIndex+'">'+row.values.map((value,index)=>'<td'+(index>=5?' class="num"':'')+'>'+esc(value)+(index===2?sourceControl:'')+'</td>').join('')+'</tr>';
        html+=row.sourceItems.map(source=>'<tr data-original-daily-source="'+esc(source.key)+'" data-source-parent-line="'+row.originalIndex+'" hidden>'+source.values.map((value,index)=>'<td'+(index>=5?' class="num"':'')+'>'+(index===2?'<span class="receivable-source-label">↳ 來源｜不另計</span>':'')+esc(value)+'</td>').join('')+'</tr>').join('');
        if(row.sourceIncomplete)html+='<tr><td colspan="7" data-source-incomplete>原施工來源資料不完整</td></tr>';
        if(row.sourceDifferent)html+='<tr><td colspan="7" data-source-difference>請款內容與原施工來源已有差異，以目前請款單內容為準。</td></tr>';
        return html;
      }).join('');
      const detail='<tr class="receivable-house-detail" data-house-detail="'+group.key+'" hidden><td colspan="4"><div class="receipt-history-scroll"><table class="receipt-detail-table original-billing-detail-table" data-original-billing="'+esc(presentation.billingId)+'"><thead><tr><th>戶別</th><th>日期</th><th>品項</th><th>單位</th><th>數量</th><th>單價</th><th>小計</th></tr></thead><tbody>'+lines+'</tbody></table></div></td></tr>';
      return '<tr class="receivable-house-summary" data-house-summary="'+group.key+'"><td><strong>'+esc(group.house)+'</strong></td><td>'+group.rows.length+' 筆明細<span class="receivable-house-chevron" aria-hidden="true">▼</span>'+(group.warnings?'<span class="receivable-house-warning">⚠ '+group.warnings+' 筆需確認</span>':'')+'</td><td class="num">'+(group.total===null?'—':detailMoney(group.total))+'</td><td><button type="button" class="receivable-house-toggle" data-house-toggle="'+group.key+'" aria-expanded="false">展開明細</button></td></tr>'+detail;
    }).join('');
    return '<h3>原請款細項</h3><div class="receivable-house-wrap"><table class="receipt-detail-table receivable-house-table"><thead><tr><th>戶別</th><th>明細</th><th class="num">金額合計</th><th>操作</th></tr></thead><tbody>'+ (rows||'<tr><td colspan="4">原請款細項資料不完整</td></tr>')+'</tbody></table></div>';
  }
  function customerPaymentLabel(history){
    return history.some(r=>r.collectionType==='employee_cash')?'客戶付款':'實際匯款';
  }
  function receivableDetailSummary(ar,row,billing,history,showRetention){
    const gap=historyReview?.gaps?.get(String(ar.id).trim());
    const cash=history.reduce((sum,receipt)=>sum+store.receiptCashAmount(receipt),0),deductions=history.reduce((sum,receipt)=>sum+store.receiptDeductionAmount(receipt),0);
    const gross=billing?row.billingGross:ar.taxIncludedAmount??ar.grossTotal;
    const values=[...(row.financial?.hasAllowance?[['原請款總額',row.financial.original.grossTotal],['累計有效折讓',row.financial.original.grossTotal-row.financial.effective.grossTotal]]:[]),['調整後請款總額',gross],['本期應收',row.amount],['已沖銷',row.received],['未收',row.outstanding],[customerPaymentLabel(history),gap?NaN:cash],['客戶扣款',gap?NaN:deductions]];
    if(showRetention)values.push(['保留款',row.retention],['已收保留款',row.retentionReceived],['未收保留款',row.retentionOutstanding]);
    const recorded=history.reduce((sum,receipt)=>sum+store.receiptSettlementAmount(receipt),0),legacy=row.received!==recorded;
    return (row.financial?.valid===false?(window.KusheBillingAllowance?.summary(row.financial)||'<p role="alert">帳款資料待核對</p>'):'')+'<h3>帳務摘要</h3><div class="receipt-history-scroll"><table class="receipt-detail-table receivable-detail-summary"><tbody>'+values.map(([label,value])=>'<tr data-summary="'+label+'"><th scope="row">'+label+'</th><td class="num">'+(Number.isNaN(value)?'待核對':detailMoney(value))+'</td></tr>').join('')+'</tbody></table></div>'+(gap?'<p role="status">收款待核對。'+esc(gap.reason)+'</p>':legacy?'<p>含歷史累計沖銷，'+customerPaymentLabel(history)+'與客戶扣款僅列可驗證收款紀錄，無法由歷史累計推定銀行淨入帳。</p>':'');
  }
  receiptDetailMarkup=function(id,state){
    const {history,payments,retentions}=receivableHistoryPresentation(state,id);
    const ar=state.receivables.find(item=>item.id===id)||{},billing=originalBillingForReceivable(ar,state),row=receivableView(ar,{...state,billings:billing?[billing]:[]}),showRetention=row.retention>0||retentions.length>0;
    const receiptRows=payments.map(payment=>{
      const chequeReceipt=state.receipts.find(r=>r.id===payment.id&&r.chequeId);
      const issue=store.receiptChangeIssue?.(payment.id,state);
      const edit=payment.deposited?'':'<button class="commission-link" type="button" data-edit-receipt="'+esc(payment.id)+'">編輯</button>';
      const remove='<button class="commission-link" type="button" data-delete-receipt="'+esc(payment.id)+'">'+(payment.employeeCash?'刪除收款':'刪除')+'</button>';
      const v=payment.values,deductionHtml=payment.deductions.length?'<ul class="receipt-deduction-list">'+payment.deductions.map(item=>'<li><strong>'+esc(item.category)+'</strong><span>'+item.amount+(item.note?' · '+esc(item.note):'')+'</span></li>').join('')+'</ul>':'—';
      return '<tr><td>'+esc(v[0])+'</td><td class="num">'+v[1]+'</td><td>'+deductionHtml+'</td><td class="num"><b>'+v[3]+'</b></td><td>'+esc(v[4])+'</td><td class="num">'+v[5]+'</td><td>'+esc(v[6])+'</td><td>'+(chequeReceipt?'<button class="commission-link" type="button" data-edit-receipt="'+esc(payment.id)+'">支票 '+esc(chequeReceipt.chequeNumber)+' 明細</button>':issue?'<span role="status">'+esc(issue)+'</span>':edit+remove)+'</td></tr>';
    }).join('');
    const retentionRows=retentions.map(retention=>{
      const issue=store.retentionReceiptChangeIssue?.(retention.id,state);
      const v=retention.values;
      return '<tr><td>'+esc(v[0])+'</td><td class="num">'+v[1]+'</td><td>'+esc(v[2])+'</td><td>'+esc(v[3])+'</td><td class="num">'+v[4]+'</td><td>'+esc(v[5])+'</td><td>'+(retention.chequeId?'<button class="commission-link" type="button" data-edit-retention-receipt="'+esc(retention.id)+'">支票 '+esc(retention.chequeNumber)+' 明細</button>':issue?'<span role="status">'+esc(issue)+'</span>':'<button class="commission-link" type="button" data-edit-retention-receipt="'+esc(retention.id)+'">編輯</button><button class="commission-link" type="button" data-delete-retention-receipt="'+esc(retention.id)+'">刪除</button>')+'</td></tr>';
    }).join('');
    return '<tr class="receipt-history-row" data-receipt-detail="'+esc(id)+'"><td colspan="7"><div class="receivable-detail-panel">'+receivableDetailSummary(ar,row,billing,history,showRetention)+'<h3>本期收款紀錄</h3>'+(history.length?'<div class="receipt-history-scroll"><table class="receipt-detail-table customer-settlement-history"><thead><tr><th>收款日期</th><th class="num">'+customerPaymentLabel(history)+'</th><th>客戶扣款</th><th class="num">本次沖銷</th><th>銀行／代收狀態</th><th class="num">銀行實際入帳</th><th>備註</th><th>操作</th></tr></thead><tbody>'+receiptRows+'</tbody></table></div>':'<div class="receipt-empty-state"><span>尚無收款紀錄</span>'+(row.outstanding>0?'<button class="commission-secondary compact" type="button" data-empty-receive="'+esc(id)+'">＋ 新增收款</button>':'')+'</div>')+(showRetention?'<h3>保留款收回紀錄</h3>'+(retentions.length?'<div class="receipt-history-scroll"><table class="receipt-detail-table"><thead><tr><th>收回日期</th><th class="num">本次收回</th><th>銀行帳戶</th><th>收款方式</th><th class="num">手續費</th><th>備註</th><th>操作</th></tr></thead><tbody>'+retentionRows+'</tbody></table></div>':'<div class="receipt-empty-state"><span>'+(row.retention>0?'尚無保留款收回紀錄':'此筆無保留款')+'</span>'+(row.retentionOutstanding>0?'<button class="commission-secondary compact" type="button" data-empty-retention-receive="'+esc(id)+'">＋ 收回保留款</button>':'')+'</div>'):'')+'</div></td></tr>';
  };
  const renderReceivablesWithoutCustomerDeductionKpi=renderReceivables;
  renderReceivables=function(){renderReceivablesWithoutCustomerDeductionKpi();if(!receivableActive)return;const state=store.getState(),month=monthOf(today()),deductionTotal=(state.receipts||[]).filter((row)=>monthOf(row.date)===month).reduce((sum,row)=>sum+store.receiptDeductionAmount(row),0),card=$$('.receivable-kpis article')[1],small=card&&$('small',card);if(small)small.textContent=month+' 實際現金｜客戶扣款 '+money(deductionTotal)};
  function receiptDisplayNet(receipt){const cash=store.receiptCashAmount(receipt);return receipt.netAmount===undefined?Math.max(0,cash-(receipt.feePayer==='company'?store.num(receipt.fee):0)):store.num(receipt.netAmount)}
  const receivableStatusText=status=>status==='本期已收清'?'本期已沖銷':status==='部分收款'?'部分沖銷':status;
  function clarifyReceivableSettlementLabels(){
    const cards=$$('.receivable-kpis article');if(cards[1])$('span',cards[1]).textContent='本月收款本金';if(cards[2])$('span',cards[2]).textContent='未沖銷應收';
    const header=$('#receivablesApp .billing-list-panel > .commission-table-wrap > .receivable-table > thead > tr');if(header?.children[3])header.children[3].textContent='應收沖銷';
    $$('.receivable-progress').forEach((progress)=>{const strong=$('strong',progress),small=$('small',progress),badge=$('.receivable-paid-badge',progress);if(strong&&strong.textContent.startsWith('未收 '))strong.textContent=strong.textContent.replace(/^未收 /,'未沖銷 ');if(small&&small.textContent.startsWith('已收 '))small.textContent=small.textContent.replace(/^已收 /,'已沖銷 ');if(badge)badge.textContent='已沖銷完成'});
    $$('#receivableStatus option').forEach((option)=>{if(option.value)option.textContent=receivableStatusText(option.value)});
    $$('#receivablesApp .commission-status').forEach((badge)=>{badge.textContent=receivableStatusText(badge.textContent)});
  }
  const renderReceivablesWithSettlementLabels=renderReceivables;
  renderReceivables=function(){renderReceivablesWithSettlementLabels();if(receivableActive)clarifyReceivableSettlementLabels()};
  const toggleReceivableDetailWithSettlementLabels=toggleReceivableDetail;
  const receivableHouseExpanded=new Map();
  const receivableSourceExpanded=new Map();
  const receivableHouseStateKey=(id,key)=>JSON.stringify([String(id),String(key)]);
  function toggleHouseGroup(id,key){
    const stateKey=receivableHouseStateKey(id,key),expanded=!receivableHouseExpanded.has(stateKey);
    if(expanded)receivableHouseExpanded.set(stateKey,true);else receivableHouseExpanded.delete(stateKey);
    const main=$$('#receivablesApp [data-expand-receivable]').find(row=>row.dataset.expandReceivable===String(id));
    const detail=main?.nextElementSibling?.matches('[data-receipt-detail]')?main.nextElementSibling:null;
    const summary=detail?$$('[data-house-summary]',detail).find(row=>row.dataset.houseSummary===String(key)):null;
    const row=detail?$$('[data-house-detail]',detail).find(item=>item.dataset.houseDetail===String(key)):null;
    const button=summary?.querySelector('[data-house-toggle]');
    if(row)row.hidden=!expanded;
    if(button){button.setAttribute('aria-expanded',String(expanded));button.textContent=expanded?'收合明細':'展開明細'}
    summary?.classList.toggle('is-expanded',expanded);
    const chevron=summary?.querySelector('.receivable-house-chevron');if(chevron)chevron.textContent=expanded?'▲':'▼';
    renderMobileReceivableDetail(id);
    return expanded;
  }
  function toggleSourceGroup(id,index){
    const stateKey=receivableHouseStateKey(id,index),expanded=!receivableSourceExpanded.has(stateKey);
    if(expanded)receivableSourceExpanded.set(stateKey,true);else receivableSourceExpanded.delete(stateKey);
    const main=$$('#receivablesApp [data-expand-receivable]').find(row=>row.dataset.expandReceivable===String(id));
    const detail=main?.nextElementSibling?.matches('[data-receipt-detail]')?main.nextElementSibling:null;
    if(detail){
      $$('[data-source-parent-line]',detail).filter(row=>row.dataset.sourceParentLine===String(index)).forEach(row=>{row.hidden=!expanded});
      const button=$$('[data-source-toggle]',detail).find(item=>item.dataset.sourceToggle===String(index));
      if(button){button.setAttribute('aria-expanded',String(expanded));button.textContent=expanded?'收合來源':'查看來源 '+button.dataset.sourceCount+'筆'}
    }
    renderMobileReceivableDetail(id);
    return expanded;
  }
  toggleReceivableDetail=function(id,force){
    const result=toggleReceivableDetailWithSettlementLabels(id,force);
    const main=$$('[data-expand-receivable]').find(row=>row.dataset.expandReceivable===id),detail=main?.nextElementSibling;
    if(detail?.matches('[data-receipt-detail]')){
      $$('[data-source-toggle]',detail).forEach(button=>{
        const index=button.dataset.sourceToggle,expanded=receivableSourceExpanded.has(receivableHouseStateKey(id,index));
        $$('[data-source-parent-line]',detail).filter(row=>row.dataset.sourceParentLine===index).forEach(row=>{row.hidden=!expanded});
        button.setAttribute('aria-expanded',String(expanded));button.textContent=expanded?'收合來源':'查看來源 '+button.dataset.sourceCount+'筆';
        button.onclick=event=>{event.stopPropagation();toggleSourceGroup(id,index)};
      });
      $$('[data-house-summary]',detail).forEach(summary=>{
        const key=summary.dataset.houseSummary;if(!receivableHouseExpanded.has(receivableHouseStateKey(id,key)))return;
        const row=$$('[data-house-detail]',detail).find(item=>item.dataset.houseDetail===key);if(row)row.hidden=false;
        summary.classList.add('is-expanded');const button=summary.querySelector('[data-house-toggle]');if(button){button.setAttribute('aria-expanded','true');button.textContent='收合明細'}
        const chevron=summary.querySelector('.receivable-house-chevron');if(chevron)chevron.textContent='▲';
      });
      $$('[data-house-toggle]',detail).forEach(button=>button.onclick=event=>{event.stopPropagation();toggleHouseGroup(id,button.dataset.houseToggle)});
      $$('[data-house-summary]',detail).forEach(summary=>summary.onclick=event=>{
        if(!window.matchMedia('(max-width: 620px)').matches||event.target.closest?.('button,a,input,select,textarea,label'))return;
        const button=summary.querySelector('[data-house-toggle]');
        if(button)toggleHouseGroup(id,button.dataset.houseToggle);
      });
    }
    clarifyReceivableSettlementLabels();
    return result;
  };
  function clarifyBillingSettlementLabels(){
    const cards=$$('#billingsApp .billing-kpis article');if(cards[1]){$('span',cards[1]).textContent='本月請款已沖銷';$('small',cards[1]).textContent='依本月請款之應收結算'}if(cards[2])$('span',cards[2]).textContent='本月請款未沖銷';
    const headers=$$('#billingsApp .billing-list-table thead th');if(headers[8])headers[8].textContent='已沖銷';if(headers[9])headers[9].textContent='未沖銷';
    $$('#billingsApp :is(.billing-list-table, .mobile-billing-card) .commission-status').forEach((badge)=>{if(badge.textContent==='已收')badge.textContent='已沖銷';else if(badge.textContent==='部分收款')badge.textContent='部分沖銷'});
  }
  const renderBillingListWithSettlementLabels=renderBillingList;
  renderBillingList=function(){const result=renderBillingListWithSettlementLabels();if(billingActive)clarifyBillingSettlementLabels();return result};
  // P18-1B: both layouts consume the same read-only receivable presentation values.
  const mobileReceivableNode=(tag,className,value)=>{const node=document.createElement(tag);if(className)node.className=className;if(value!==undefined)node.textContent=String(value);return node};
  const mobileReceivablePresentations=new Map();
  async function deleteReceiptAction(receiptId,receivableId,displayed){
    try{
      const preview=store.reversalReview('deleteReceipt',receiptId,displayed);
      const state=store.getState(),receipt=state.receipts.find(r=>String(r.id)===String(receiptId));
      const cash=receipt?.collectionType==='employee_cash';
      const deposited=cashDeposited(receipt);
      let message=preview.message;
      if(cash){
        message+='\n'+cashConfirmation(receipt,state)+'\n刪除整筆收款會移除客戶付款紀錄，未收金額將增加 '+money(store.receiptSettlementAmount(receipt))+'。';
        message+=deposited?'\n若要保留客戶付款，請取消並到員工代收款選「撤銷繳回」。':'\n此筆尚未繳回，銀行餘額不變。';
      }
      if(!window.confirm(message))return;
      await store.deleteReceipt(receiptId,{expectedReversalSnapshot:preview.snapshot});
      openReceiptHistories.add(receivableId);renderReceivables();setTimeout(()=>toggleReceivableDetail(receivableId,true),0);
      window.KushePhase1.toast(cash&&!deposited?'已刪除待繳回收款，銀行餘額不變':'收款已刪除，銀行入帳已沖回')}
    catch(error){window.KushePhase1.toast(error.message||String(error))}
  }
  async function deleteRetentionReceiptAction(receiptId,receivableId,displayed){
    try{
      const issue=store.retentionReceiptChangeIssue?.(receiptId);
      if(issue)throw Error(issue);
      const preview=store.reversalReview('deleteRetentionReceipt',receiptId,displayed);
      if(!window.confirm(preview.message))return;
      await store.deleteRetentionReceipt(receiptId,{expectedReversalSnapshot:preview.snapshot});openReceiptHistories.add(receivableId);renderReceivables();setTimeout(()=>toggleReceivableDetail(receivableId,true),0);window.KushePhase1.toast('保留款收回紀錄已刪除，銀行入帳已沖回')}
    catch(error){window.KushePhase1.toast(error.message||String(error))}
  }
  function mobileReceivableField(label,value){
    if(value===undefined||value===null||value===''||value==='—')return null;
    const field=mobileReceivableNode('div','mobile-meta-row');
    field.append(mobileReceivableNode('span','',label),mobileReceivableNode('strong','',value));
    return field;
  }
  function mobileReceivableItem(values,labels){
    const item=mobileReceivableNode('article','mobile-detail-item');
    values.forEach((value,index)=>{const field=mobileReceivableField(labels[index],value);if(field)item.append(field)});
    return item;
  }
  function mobileBillingDetailItem(values){
    const [house,date,itemName,unit,qty,unitPrice,subtotal]=values;
    const item=mobileReceivableNode('article','mobile-detail-item mobile-billing-line');
    const top=mobileReceivableNode('div','mobile-detail-item__top');
    [house,date].forEach(value=>{if(value&&value!=='—')top.append(mobileReceivableNode('span','',value))});
    if(top.children.length)item.append(top);
    if(itemName&&itemName!=='—')item.append(mobileReceivableNode('strong','mobile-detail-item__title',itemName));
    const quantity=[qty,unit].filter(value=>value&&value!=='—').join(' ');
    if(quantity)item.append(mobileReceivableNode('div','mobile-detail-item__meta',quantity));
    const amountRow=mobileReceivableNode('div','mobile-detail-item__amount-row');
    if(unitPrice&&unitPrice!=='—')amountRow.append(mobileReceivableNode('span','','單價 '+unitPrice));
    if(subtotal&&subtotal!=='—')amountRow.append(mobileReceivableNode('strong','','小計 '+subtotal));
    if(amountRow.children.length)item.append(amountRow);
    return item;
  }
  function receiptNetAmount(receipt){return receipt.netAmount??store.receiptCashAmount(receipt)-store.num(receipt.fee)}
  function receivablePaymentHistory(state,id){return (state.receipts||[]).filter(item=>item.receivableId===id).sort((a,b)=>String(b.date).localeCompare(String(a.date)))}
  function receivableRetentionHistory(state,id){return (state.retentionReceipts||[]).filter(item=>item.receivableId===id).sort((a,b)=>String(b.date).localeCompare(String(a.date)))}
  const receivableHistoryPresentations=new Map();
  let historyReview, historyState;
  function buildPaymentPresentation(history,state,review){
    return history.map(receipt=>{
      const bank=state.banks.find(item=>item.id===(receipt.bankAccountId||receipt.bankId));
      const deductions=store.receiptDeductions(receipt).map(item=>({category:item.category,amount:money(item.amount),note:item.note||''}));
      const deductionText=deductions.map(item=>item.category+' '+item.amount+(item.note?' · '+item.note:'')).join('、')||'—';
      const issue=review?.byRow.get(receipt)?.issue;
      const employeeCash=receipt.collectionType==='employee_cash',deposited=cashDeposited(receipt),pending=employeeCash&&!deposited;
      const identity=employeeCash?cashIdentity(receipt,state):null;
      const bankName=bank?.name||bank?.bank||bank?.account||(store.receiptCashAmount(receipt)>0?'—':'無銀行入帳');
      const bankOrCollector=identity?[identity.employee,identity.receipt,pending?'待繳回':bankName].join(' · '):bankName;
      const label=issue ? bankOrCollector+' · '+issue.reason
        : receipt.handedOverAt ? bankOrCollector+' · '+receipt.handedOverAt+' 已繳回' : bankOrCollector;
      return {id:receipt.id,employeeCash,deposited,deductions,values:[receipt.date||'—',money(store.receiptCashAmount(receipt)),
        deductionText,money(store.receiptSettlementAmount(receipt)),label,
        issue?'待核對':money(pending?0:receiptDisplayNet(receipt)),receipt.note||'—']};
    });
  }
  function buildRetentionPresentation(history,state,review){
    return history.map(receipt=>{
      const bank=state.banks.find(item=>item.id===(receipt.bankAccountId||receipt.bankId));
      const issue=review?.byRow.get(receipt)?.issue;
      const label=(bank?.name||bank?.bank||bank?.account||'未指定')+(issue?' · 入帳待核對 · '+issue.reason:'');
      return {id:receipt.retentionReceiptId||receipt.id,chequeId:receipt.chequeId,chequeNumber:receipt.chequeNumber,values:[receipt.date||'—',money(receipt.amount),label,receipt.paymentMethod||'銀行轉帳',money(receipt.fee),receipt.note||'—']};
    });
  }
  function receiptHistoryReview(state){
    if(historyState!==state){
      historyState=state;
      receivableHistoryPresentations.clear();
      historyReview=window.KusheBanks?.receiptReview?.(state);
    }
    return historyReview;
  }
  function receivableHistoryPresentation(state,id){
    const key=String(id);
    receiptHistoryReview(state);
    if(receivableHistoryPresentations.has(key))return receivableHistoryPresentations.get(key);
    const history=receivablePaymentHistory(state,id),retentionHistory=receivableRetentionHistory(state,id);
    const presentation={history,payments:buildPaymentPresentation(history,state,historyReview),
      retentions:buildRetentionPresentation(retentionHistory,state,historyReview)};
    receivableHistoryPresentations.set(key,presentation);
    return presentation;
  }
  function buildMobileReceivablePresentation(row,state){
    const ar=(state.receivables||[]).find(item=>String(item.id)===String(row.id));
    const billing=ar?originalBillingForReceivable(ar,state):null;
    const detail=buildOriginalBillingPresentation(billing,state);
    const {payments,retentions}=receivableHistoryPresentation(state,row.id);
    const gap=historyReview?.gaps?.get(String(row.id).trim());
    return {row,id:String(row.id),projectName:row.projectName||'—',customerName:row.customerName||'—',outstanding:row.outstanding,status:row.status,statusText:receivableStatusText(row.status),sourceNo:row.sourceNo,billingDate:row.billingDate,dueDate:row.dueDate,received:row.received,retention:row.retention,retentionOutstanding:row.retentionOutstanding,invoiceStatus:row.invoiceStatus,detail,payments,retentions,gap};
  }
  function mobileReceivableSection(title,items,labels,id,kind){
    const displayed=historyState||store.getState();
    const stack=mobileReceivableNode('section','mobile-detail-stack');
    stack.append(mobileReceivableNode('h4','',title));
    if(!items.length){stack.append(mobileReceivableNode('p','mobile-detail-note','尚無紀錄'));return stack}
    items.forEach(entry=>{
      const item=mobileReceivableItem(entry.values,labels);
      const actions=mobileReceivableNode('div','mobile-action-row');
      const edit=mobileReceivableNode('button','mobile-secondary-action','編輯');
      edit.type='button';edit.onclick=()=>kind==='payment'?openEditReceipt(entry.id):openEditRetentionReceipt(entry.id);
      const remove=mobileReceivableNode('button','mobile-danger-action',entry.employeeCash?'刪除收款':'刪除');
      remove.type='button';remove.onclick=()=>kind==='payment'?deleteReceiptAction(entry.id,id,displayed):deleteRetentionReceiptAction(entry.id,id,displayed);
      const chequeReceipt=kind==='payment'?(store.getState().receipts||[]).find(r=>r.id===entry.id&&r.chequeId):entry.chequeId&&entry;
      const issue=kind==='payment'?store.receiptChangeIssue?.(entry.id):store.retentionReceiptChangeIssue?.(entry.id);
      if(chequeReceipt){edit.textContent='支票 '+chequeReceipt.chequeNumber+' 明細';actions.append(edit)}
      else if(issue)actions.append(mobileReceivableNode('span','mobile-detail-note',issue));
      else if(entry.deposited)actions.append(remove);
      else actions.append(edit,remove);
      item.append(actions);stack.append(item);
    });
    return stack;
  }
  function renderMobileReceivableDetail(id){
    const model=mobileReceivablePresentations.get(String(id));
    const card=$$('#receivablesApp [data-mobile-receivable]').find(item=>item.dataset.mobileReceivable===String(id));
    if(!model||!card)return;
    const expanded=openReceiptHistories.has(id),holder=$('.mobile-receivable-detail',card),button=$('[data-mobile-expand]',card);
    holder.hidden=!expanded;button.setAttribute('aria-expanded',String(expanded));button.textContent=expanded?'收合歷程':'收款歷程';
    if(!expanded)return;
    holder.replaceChildren();
    if(model.gap)holder.append(mobileReceivableNode('p','mobile-detail-note','收款待核對。'+model.gap.reason));
    holder.append(mobileReceivableSection('本期收款紀錄',model.payments,['收款日期','客戶付款','客戶扣款','本次沖銷','銀行／代收狀態','銀行實際入帳','備註'],id,'payment'));
    if(model.retention>0||model.retentions.length)holder.append(mobileReceivableSection('保留款收回紀錄',model.retentions,['收回日期','本次收回','銀行帳戶','收款方式','手續費','備註'],id,'retention'));
  }
  let mobileReceivableMoreOpen=false;
  function renderMobileReceivableFilters(panel,state){
    const bar=mobileReceivableNode('div','mobile-filter-bar');
    const control=(label,key,tag,options)=>{
      const wrap=mobileReceivableNode('label','mobile-filter-control');wrap.append(mobileReceivableNode('span','',label));
      const input=document.createElement(tag);
      if(tag==='input'){input.type=key==='query'?'search':'month';if(key==='query')input.placeholder='請款單、客戶、案場、發票'}
      else options.forEach(([value,text])=>{const option=document.createElement('option');option.value=value;option.textContent=text;input.append(option)});
      if(key==='receiptMonth')input.id='mobileReceivableReceiptMonth';
      if(key==='receiptBasis')input.id='mobileReceivableReceiptBasis';
      input.value=receivableFilters[key]||'';
      if(key==='query')bindImeSafeSearch(input,(value)=>{receivableFilters[key]=value},renderReceivables,160);
      else input.addEventListener('change',()=>{receivableFilters[key]=input.value;renderReceivables()});
      wrap.append(input);return wrap;
    };
    bar.append(control('搜尋','query','input'));
    const views=mobileReceivableNode('div','mobile-filter-views');
    receivableViewTabs.forEach(([value,label])=>{
      const button=mobileReceivableNode('button',receivableFilters.view===value?'is-active':'',label);
      button.type='button';button.setAttribute('aria-pressed',String(receivableFilters.view===value));
      button.onclick=()=>{if(receivableFilters.view===value)return;receivableFilters.view=value;renderReceivables()};
      views.append(button);
    });
    bar.append(views);
    const common=mobileReceivableNode('div','mobile-filter-common');
    common.append(control('應收月份','month','input'),control('收款狀態','status','select',[['','全部狀態'],['未收',receivableStatusText('未收')],['部分收款',receivableStatusText('部分收款')],['本期已收清',receivableStatusText('本期已收清')]]));
    bar.append(common);
    const more=mobileReceivableNode('details','mobile-filter-more');more.append(mobileReceivableNode('summary','','更多篩選'));
    const master=(name,label)=>[['','全部'+label],...store.masterOptions(name).map(row=>[String(row.id),row.name||'—'])];
    more.open=mobileReceivableMoreOpen;
    more.addEventListener('toggle',()=>{if(more.isConnected)mobileReceivableMoreOpen=more.open});
    more.append(control('月份依據','receiptBasis','select',receiptBasisOptions),control('收款月份','receiptMonth','input'));
    more.append(control('客戶','customer','select',master('customers','客戶')),control('案場','project','select',master('projects','案場')));
    more.append(control('逾期','overdue','select',[['','全部'],['overdue','只看逾期']]),control('發票狀態','invoice','select',[['','全部發票狀態'],['no_invoice','免開發票'],['invoice_pending','待開發票'],['invoiced','已開發票']]));
    bar.append(more);panel.append(bar);
  }
  const renderReceivablesBeforeMobilePilot=renderReceivables;
  renderReceivables=function(){
    receivableHouseExpanded.clear();receivableSourceExpanded.clear();
    receivableHistoryPresentations.clear();
    historyState=historyReview=null;
    const result=renderReceivablesBeforeMobilePilot();if(!receivableActive)return result;
    const app=$('#receivablesApp'),panel=$('.commission-filters',app),list=$('.billing-list-panel',app),state=store.getState();
    const review=receiptHistoryReview(state);
    const card=$$('.receivable-kpis article',app)[1];
    if(card && [...(review?.gaps?.values()||[])].some(issue=>issue.months.includes(monthOf(today())))){
      $('strong',card).textContent='待核對';
      $('small',card).textContent='收款明細缺漏，請核對客戶扣款與銀行流水';
    }
    if(!panel||!list)return result;
    renderMobileReceivableFilters(panel,state);
    $$('[data-expand-receivable]',app).forEach((rowNode)=>{
      const id=rowNode.dataset.expandReceivable,actions=$('.receivable-actions',rowNode),historyButton=$('[data-expand-button]',rowNode);
      if(actions&&!rowNode.querySelector('[data-view-receivable-billing]')){
        const button=document.createElement('button');button.className='commission-link';button.type='button';button.dataset.viewReceivableBilling=id;button.textContent='查看請款單';button.onclick=(event)=>{event.stopPropagation();openReceivableBilling(id)};
        actions.insertBefore(button,historyButton?.parentNode===actions?historyButton:null);
      }
      if(historyButton){const opened=openReceiptHistories.has(id);historyButton.setAttribute('aria-label',opened?'收合收款歷程':'查看收款歷程');historyButton.textContent=opened?'收合歷程':'收款歷程'}
    });
    const mobile=mobileReceivableNode('div','mobile-receivables');list.append(mobile);
    mobileReceivablePresentations.clear();
    receivableRows().forEach(row=>{
      const model=buildMobileReceivablePresentation(row,state);mobileReceivablePresentations.set(model.id,model);
      const card=mobileReceivableNode('article','mobile-record-card');card.dataset.mobileReceivable=model.id;
      const header=mobileReceivableNode('header','mobile-record-card__header');
      const title=mobileReceivableNode('div','mobile-record-card__title');title.append(mobileReceivableNode('strong','',model.projectName),mobileReceivableNode('span','',model.customerName));header.append(title);
      const amount=mobileReceivableNode('div','mobile-record-card__amount');amount.append(mobileReceivableNode('small','','未沖銷'),mobileReceivableNode('strong','',money(model.outstanding)));header.append(amount);card.append(header);
      card.append(mobileReceivableNode('span','mobile-status-badge',model.statusText));
      const meta=mobileReceivableNode('div','mobile-card-grid');
      [['請款單號',model.sourceNo],['請款日期',model.billingDate],['到期日',model.dueDate],['已沖銷',money(model.received)],['保留款',model.retention>0?money(model.retention):''],['發票狀態',invoiceLabel(model.invoiceStatus)],['收款紀錄',model.payments.length?model.payments.length+' 次收款':'']].forEach(([label,value])=>{const field=mobileReceivableField(label,value);if(field)meta.append(field)});
      card.append(meta);
      const actions=mobileReceivableNode('div','receivable-actions receivable-actions--mobile');
      const primaryActions=mobileReceivableNode('div','receivable-action-primary-row');
      const secondaryActions=mobileReceivableNode('div','receivable-action-secondary-row');
      if(model.outstanding>0){const collect=mobileReceivableNode('button','receivable-action-collect','收款');collect.type='button';collect.onclick=()=>openReceipt(row.id);primaryActions.append(collect)}
      else primaryActions.append(inactiveReceivableAction('本期已收清','receivable-action-collect'));
      if(model.retentionOutstanding>0){const retention=mobileReceivableNode('button','receivable-action-retention','收保留款');retention.type='button';retention.onclick=()=>openRetentionReceipt(row.id);primaryActions.append(retention)}
      else primaryActions.append(inactiveReceivableAction(model.retention>0?'保留款已收':'無保留款','receivable-action-retention'));
      const expand=mobileReceivableNode('button','receivable-history-link',openReceiptHistories.has(row.id)?'收合歷程':'收款歷程');
      expand.type='button';expand.dataset.mobileExpand='';expand.setAttribute('aria-expanded',String(openReceiptHistories.has(row.id)));
      expand.onclick=()=>toggleReceivableDetail(row.id);secondaryActions.append(expand);
      const viewBilling=mobileReceivableNode('button','receivable-detail-link','查看請款單');
      viewBilling.type='button';viewBilling.onclick=()=>openReceivableBilling(row.id);secondaryActions.append(viewBilling);
      const deletion=mobileReceivableNode('button','receivable-action-delete','刪除帳務');deletion.type='button';deletion.onclick=(event)=>{event.stopPropagation();openAccountingDelete(row.id)};
      secondaryActions.append(receivableMoreActions(deletion));actions.append(primaryActions,secondaryActions);
      card.append(actions);const detail=mobileReceivableNode('div','mobile-receivable-detail');detail.hidden=true;card.append(detail);mobile.append(card);
      if(openReceiptHistories.has(row.id))renderMobileReceivableDetail(row.id);
    });
    if(!mobile.children.length)mobile.append(mobileReceivableNode('p','mobile-detail-item','此篩選條件下沒有應收帳款。'));
    return result;
  };
  // P19-2A-3: employee cash collection visibility and management view.
  function cashDeposited(receipt){
    return receipt?.collectionType==='employee_cash'&&receipt.handoverStatus==='completed';
  }
  function cashIdentity(receipt,state){
    if(store.employeeCashIdentity)return store.employeeCashIdentity(receipt,state);
    const id=String(receipt.collectorEmployeeId||'');
    const name=state.employees?.find(e=>String(e.id)===id)?.name||receipt.collectorEmployeeName||'未指定員工';
    return {employee:id?name+'（編號 '+id+'）':name,receipt:'代收單號 '+(receipt.id||'待核對')};
  }
  function cashConfirmation(receipt,state){
    const identity=cashIdentity(receipt,state);
    const note=String(receipt.note||'').trim().replace(/\s+/g,' ');
    const summary=note.length>100?note.slice(0,100)+'…':note;
    return ['代收員工　'+identity.employee,identity.receipt,summary&&'原收款備註　'+summary].filter(Boolean).join('\n');
  }
  function cashReference(identity,receipt){
    const note=receipt.note?'<small style="display:block;white-space:normal;overflow-wrap:anywhere">原收款備註　'+esc(receipt.note)+'</small>':'';
    return '<small data-employee-cash-identity style="display:block;white-space:normal;overflow-wrap:anywhere">'+esc(identity.receipt)+'</small>'+note;
  }
  const employeeCashFilters={month:'',monthBasis:'collected',employee:'',project:'',status:'',query:''};
  const employeeCashStatus=(receipt)=>receipt?.handoverStatus==='completed'?'completed':'pending';
  const employeeCashStatusLabel=(receipt)=>employeeCashStatus(receipt)==='completed'?'已繳回':'待繳回';
  function employeeCashReceiptRows(state=store.getState()){
    const query=String(employeeCashFilters.query||'').trim().toLocaleLowerCase('zh-Hant');
    return (state.receipts||[]).filter((receipt)=>receipt?.collectionType==='employee_cash').map((receipt)=>{
      const ar=(state.receivables||[]).find((row)=>String(row.id||'')===String(receipt.receivableId||'')),billId=String(ar?.billingId||receipt.billingId||'');
      const bills=(state.billings||[]).filter(row=>billId?String(row.id)===billId:ar?.sourceNo&&row.number===ar.sourceNo);
      const billing=bills.length===1?bills[0]:null,identity=cashIdentity(receipt,state),projectId=String(ar?.project||billing?.project||''),project=(state.projects||[]).find((row)=>String(row.id||'')===projectId),customerId=String(ar?.customer||billing?.customer||project?.customer||''),customer=(state.customers||[]).find((row)=>String(row.id||'')===customerId),status=employeeCashStatus(receipt);
      const issue=store.employeeCashRecordIssue?.(receipt,state)||'';
      const handoverBank=(state.banks||[]).find((row)=>String(row.id||'')===String(receipt.handoverBankId||receipt.bankAccountId||receipt.bankId||''));
      return {receipt,receivableId:String(receipt.receivableId||''),date:String(receipt.collectedAt||receipt.date||''),employeeId:String(receipt.collectorEmployeeId||''),employeeName:identity.employee,identity,projectId,projectName:ar?.projectName||billing?.projectName||project?.name||'—',customerName:store.customerDisplayName?.(receipt,ar?.customerName||billing?.customerName||'—',state)??(ar?.customerName||billing?.customerName||customer?.name||'—'),billingNo:ar?.sourceNo||billing?.number||'—',amount:store.receiptCashAmount(receipt),status,issue,statusLabel:issue?'待核對':employeeCashStatusLabel(receipt),handoverDate:String(receipt.handedOverAt||receipt.handoverDate||''),handoverBankName:handoverBank?.name||handoverBank?.bank||handoverBank?.account||''};
    }).filter((row)=>{
      if(employeeCashFilters.month){
        const month=employeeCashFilters.monthBasis==='handover'?receiptDateMonth(row.handoverDate):collectionMonth(row.receipt);
        if(month!==employeeCashFilters.month)return false;
      }
      if(employeeCashFilters.employee&&row.employeeId!==employeeCashFilters.employee)return false;
      if(employeeCashFilters.project&&row.projectId!==employeeCashFilters.project)return false;
      if(employeeCashFilters.status&&row.status!==employeeCashFilters.status)return false;
      return !query||`${row.employeeName} ${row.identity.receipt} ${row.receipt.note||''} ${row.projectName} ${row.customerName} ${row.billingNo} ${row.handoverBankName}`.toLocaleLowerCase('zh-Hant').includes(query);
    }).sort((a,b)=>String(b.date).localeCompare(String(a.date))||String(b.receipt.createdAt||'').localeCompare(String(a.receipt.createdAt||'')));
  }
  function pendingEmployeeCashForReceivable(state,receivableId){
    return (state.receipts||[]).filter((receipt)=>receipt?.collectionType==='employee_cash'&&employeeCashStatus(receipt)==='pending'&&String(receipt.receivableId||'')===String(receivableId||''));
  }
  function employeeCashInlineText(rows){
    if(!rows.length)return '';
    const total=rows.reduce((sum,row)=>sum+store.receiptCashAmount(row),0);
    if(rows.length===1){const row=rows[0],name=cashIdentity(row,store.getState()).employee;return `${name}｜${String(row.collectedAt||row.date||'').replaceAll('-','/')}｜代收 ${money(store.receiptCashAmount(row))}｜待繳回`}
    return `員工代收 ${rows.length} 筆｜待繳回 ${money(total)}`;
  }
  function enhanceEmployeeCashReceivableRows(){
    const state=store.getState();
    $$('#receivablesApp .receivable-main-row').forEach((row)=>{
      const rows=pendingEmployeeCashForReceivable(state,row.dataset.expandReceivable),progress=$('.receivable-progress',row);if(!progress)return;
      $('.employee-cash-inline-summary',progress)?.remove();
      if(rows.length){const note=document.createElement('span');note.className='employee-cash-inline-summary';note.textContent=employeeCashInlineText(rows);progress.append(note)}
    });
    $$('#receivablesApp [data-mobile-receivable]').forEach((card)=>{
      $('.employee-cash-mobile-summary',card)?.remove();const rows=pendingEmployeeCashForReceivable(state,card.dataset.mobileReceivable);if(!rows.length)return;
      const note=document.createElement('div');note.className='employee-cash-mobile-summary';note.innerHTML='<span>員工代收待繳回</span><strong>'+esc(employeeCashInlineText(rows))+'</strong>';const grid=$('.mobile-card-grid',card);if(grid)grid.after(note);else card.append(note);
    });
  }
  function employeeCashFilterOptions(rows,selected,label){return '<option value="">全部'+label+'</option>'+rows.map((row)=>'<option value="'+esc(row.id)+'" '+(String(row.id)===String(selected||'')?'selected':'')+'>'+esc(row.name||'—')+'</option>').join('')}
  function openEmployeeCashHandover(receiptId,displayed){
    let preview;
    try{preview=store.reversalReview('completeEmployeeCashHandover',receiptId,displayed)}
    catch(error){return window.KushePhase1.toast(error.message||String(error))}
    const state=store.getState(),receipt=(state.receipts||[]).find((row)=>String(row.id||'')===String(receiptId||''));if(!receipt)return window.KushePhase1.toast('找不到員工代收紀錄');
    if(receipt.collectionType!=='employee_cash'||employeeCashStatus(receipt)!=='pending')return window.KushePhase1.toast('此筆員工代收款目前不可執行繳回');
    const day=today(),collected=store.employeeCashCollectionDate?.(receipt);
    if(!collected||collected>day)return window.KushePhase1.toast('代收日期待核對，請先確認原收款紀錄。');
    const identity=cashIdentity(receipt,state),ar=(state.receivables||[]).find((row)=>String(row.id||'')===String(receipt.receivableId||'')),amount=store.receiptCashAmount(receipt);
    closeOverlay();const overlay=document.createElement('div');overlay.className='erp-detail-overlay';
    overlay.innerHTML='<section class="erp-detail-card receipt-card" role="dialog" aria-modal="true"><header><div><span>員工代收款</span><h2>確認繳回</h2></div><button type="button" data-close-detail aria-label="關閉">×</button></header><form id="employeeCashHandoverForm"><div class="erp-detail-body">'+cashReference(identity,receipt)+'<div class="billing-detail-summary receipt-preview"><span>代收員工<b style="white-space:normal;overflow-wrap:anywhere">'+esc(identity.employee)+'</b></span><span>代收日期<b>'+esc(collected)+'</b></span><span>代收金額<b>'+money(amount)+'</b></span><span>請款單<b>'+esc(ar?.sourceNo||'—')+'</b></span></div><div class="receipt-form-grid"><label><span>繳回日期</span><input name="date" type="date" data-posting-date min="'+esc(collected)+'" max="'+day+'" value="'+day+'" required></label><label><span>入帳帳戶</span><select name="bankId" required><option value="">請選擇帳戶</option>'+state.banks.map((bank)=>'<option value="'+esc(bank.id)+'">'+esc(bank.name||bank.bank||bank.account||'銀行帳戶')+'</option>').join('')+'</select></label><label class="receipt-note-field"><span>繳回備註</span><input name="note" placeholder="例如：現金已繳回公司"></label></div><p style="margin:12px 0 0;color:#63758a;font-size:11px">確認後款項將存入所選帳戶，已沖銷的應收金額不變。</p></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary">確認繳回</button></footer></form></section>';
    document.body.appendChild(overlay);$$('[data-close-detail]',overlay).forEach((button)=>button.onclick=closeOverlay);
    const form=$('#employeeCashHandoverForm',overlay);form.onsubmit=async(event)=>{event.preventDefault();const submit=event.submitter||$('button[type="submit"]',form);if(!submit||submit.disabled)return;submit.disabled=true;try{await store.completeEmployeeCashHandover(receipt.id,{expectedReversalSnapshot:preview.snapshot,date:form.elements.date.value,bankId:form.elements.bankId.value,note:form.elements.note.value})}catch(error){window.KushePhase1.toast(error.message||String(error));submit.disabled=false;return}try{closeOverlay();renderReceivables();const result=store.getLastStoreTransactionResult?.();if(result?.status==='COMMITTED_WITH_NOTIFICATION_WARNING')committedPresentationWarning();else window.KushePhase1.toast('員工代收款已確認繳回並完成入帳')}catch(error){committedPresentationWarning(error)}};
  }
  async function cancelEmployeeCashHandoverAction(receiptId,displayed){
    const state=store.getState(),receipt=(state.receipts||[]).find((row)=>String(row.id||'')===String(receiptId||''));if(!receipt)return window.KushePhase1.toast('找不到員工代收紀錄');
    if(receipt.collectionType!=='employee_cash'||employeeCashStatus(receipt)!=='completed')return window.KushePhase1.toast('此筆目前不是已繳回狀態');
    try{
      const preview=store.reversalReview('cancelEmployeeCashHandover',receipt.id,displayed);
      if(!window.confirm(preview.message+'\n'+cashConfirmation(receipt,state)))return;
      await store.cancelEmployeeCashHandover(receipt.id,{expectedReversalSnapshot:preview.snapshot});renderReceivables();window.KushePhase1.toast('已撤銷繳回，這筆代收款已恢復為待繳回')}catch(error){window.KushePhase1.toast(error.message||String(error))}
  }
  function cashReviewNotice(row){
    return '<small data-employee-cash-review style="display:block;white-space:normal;overflow-wrap:anywhere">'+esc(row.issue)+'</small>';
  }
  function renderEmployeeCashPanel(){
    const app=$('#receivablesApp'),state=store.getState();if(!app)return;
    const rows=employeeCashReceiptRows(state),pending=rows.filter((row)=>row.status==='pending'),completed=rows.filter((row)=>row.status==='completed'),pendingTotal=pending.reduce((sum,row)=>sum+row.amount,0),completedTotal=completed.reduce((sum,row)=>sum+row.amount,0),holders=new Set(pending.map((row)=>row.employeeId||row.employeeName).filter(Boolean)).size;
    const panel=document.createElement('section');panel.id='employeeCashReceivablePanel';panel.className='commission-panel employee-cash-panel';
    const employees=store.masterOptions('employees').map(row=>({
      id:row.id,name:cashIdentity({collectorEmployeeId:row.id,collectorEmployeeName:row.name},state).employee
    }));
    const desktopRows=rows.map((row)=>'<tr class="employee-cash-row '+(row.status==='completed'?'is-completed':'is-pending')+'"><td class="employee-cash-date-cell"><span>代收日期</span><strong>'+esc(row.date||'—')+'</strong></td><td><strong style="white-space:normal;overflow-wrap:anywhere">'+esc(row.employeeName)+'</strong></td><td><strong>'+esc(row.customerName)+'</strong><small>'+esc(row.projectName)+'</small></td><td>'+esc(row.billingNo)+cashReference(row.identity,row.receipt)+'</td><td class="num"><strong>'+money(row.amount)+'</strong></td><td><span class="employee-cash-status '+(row.status==='pending'?'is-pending':'is-completed')+'">'+esc(row.statusLabel)+'</span></td><td class="employee-cash-handover-cell"><span>繳回日期</span><strong>'+esc(row.handoverDate||'—')+'</strong></td><td class="employee-cash-handover-cell"><span>入帳帳戶</span><strong>'+esc(row.handoverBankName||'—')+'</strong></td><td>'+(row.issue?cashReviewNotice(row):row.status==='pending'?'<button type="button" class="commission-primary compact" data-employee-cash-handover="'+esc(row.receipt.id)+'">確認繳回</button>':'<div class="employee-cash-completed-actions"><span class="employee-cash-status is-completed">已完成</span><button type="button" class="employee-cash-cancel-button" data-employee-cash-cancel="'+esc(row.receipt.id)+'"><span aria-hidden="true">↶</span> 撤銷繳回</button></div>')+'</td></tr>').join('')||'<tr><td colspan="9" class="billing-empty">目前沒有符合條件的員工代收款。</td></tr>';
    const mobileRows=rows.map((row)=>'<article class="employee-cash-mobile-card '+(row.status==='completed'?'is-completed':'is-pending')+'"><header><div><span>代收日期 '+esc(row.date||'—')+'</span><h3 style="white-space:normal;overflow-wrap:anywhere">'+esc(row.employeeName)+'</h3></div><strong>'+money(row.amount)+'</strong></header><dl><div><dt>案場</dt><dd>'+esc(row.projectName)+'</dd></div><div><dt>請款單</dt><dd>'+esc(row.billingNo)+cashReference(row.identity,row.receipt)+'</dd></div><div><dt>客戶</dt><dd>'+esc(row.customerName)+'</dd></div><div><dt>狀態</dt><dd>'+esc(row.statusLabel)+'</dd></div><div class="employee-cash-handover-info"><dt>繳回日期</dt><dd>'+esc(row.handoverDate||'—')+'</dd></div><div class="employee-cash-handover-info"><dt>入帳帳戶</dt><dd>'+esc(row.handoverBankName||'—')+'</dd></div></dl>'+(row.issue?cashReviewNotice(row):row.status==='pending'?'<button type="button" class="commission-primary compact" data-employee-cash-handover="'+esc(row.receipt.id)+'">確認繳回</button>':'<button type="button" class="employee-cash-cancel-button is-mobile" data-employee-cash-cancel="'+esc(row.receipt.id)+'"><span aria-hidden="true">↶</span> 撤銷繳回</button>')+'</article>').join('')||'<p class="employee-cash-empty">目前沒有符合條件的員工代收款。</p>';
    panel.innerHTML='<header class="employee-cash-heading"><div><h2>員工代收款</h2><p>直接查看哪位員工在什麼日期代收多少工程款，以及是否已繳回公司。</p></div></header><div class="employee-cash-kpis"><article data-kpi="employee-cash.pending" role="button" tabindex="0" aria-label="查看待繳回總額對應明細" aria-expanded="false"><span>待繳回總額</span><strong>'+money(pendingTotal)+'</strong><small>'+pending.length+' 筆待辦</small></article><article data-kpi="employee-cash.pending-count" role="button" tabindex="0" aria-label="查看待繳回筆數對應明細" aria-expanded="false"><span>待繳回筆數</span><strong>'+pending.length+'</strong><small>尚未入公司帳戶</small></article><article data-kpi="employee-cash.completed" role="button" tabindex="0" aria-label="查看已繳回總額對應明細" aria-expanded="false"><span>已繳回總額</span><strong>'+money(completedTotal)+'</strong><small>'+completed.length+' 筆已入帳</small></article><article data-kpi="employee-cash.completed-count" role="button" tabindex="0" aria-label="查看已繳回筆數對應明細" aria-expanded="false"><span>已繳回筆數</span><strong>'+completed.length+'</strong><small>可依繳回月份稽核</small></article><article data-kpi="employee-cash.holders" role="button" tabindex="0" aria-label="查看持有現金員工對應明細" aria-expanded="false"><span>持有現金員工</span><strong>'+holders+'</strong><small>目前仍有待繳回</small></article></div><div class="employee-cash-filters"><label><span>月份依據</span><select id="employeeCashMonthBasis"><option value="collected" '+(employeeCashFilters.monthBasis==='collected'?'selected':'')+'>依代收月份</option><option value="handover" '+(employeeCashFilters.monthBasis==='handover'?'selected':'')+'>依繳回月份</option></select></label><label><span>月份</span><input id="employeeCashMonth" type="month" value="'+esc(employeeCashFilters.month)+'"></label><label><span>員工</span><select id="employeeCashEmployee">'+employeeCashFilterOptions(employees,employeeCashFilters.employee,'員工')+'</select></label><label><span>案場</span><select id="employeeCashProject">'+employeeCashFilterOptions(store.masterOptions('projects'),employeeCashFilters.project,'案場')+'</select></label><label><span>狀態</span><select id="employeeCashStatus"><option value="">全部狀態</option><option value="pending" '+(employeeCashFilters.status==='pending'?'selected':'')+'>待繳回</option><option value="completed" '+(employeeCashFilters.status==='completed'?'selected':'')+'>已繳回</option></select></label><label class="employee-cash-search"><span>搜尋</span><input id="employeeCashQuery" type="search" value="'+esc(employeeCashFilters.query)+'" placeholder="員工、單號、備註、案場、客戶或帳戶"></label><button class="commission-clear" id="employeeCashClear" type="button">清除篩選</button></div><div class="employee-cash-table-wrap"><table class="commission-table employee-cash-table"><thead><tr><th>代收日期</th><th>員工</th><th>客戶／案場</th><th>請款單</th><th class="num">代收金額</th><th>狀態</th><th>繳回日期</th><th>入帳帳戶</th><th>操作</th></tr></thead><tbody>'+desktopRows+'</tbody></table></div><div class="employee-cash-mobile-list">'+mobileRows+'</div>';
    const list=$('.billing-list-panel',app),kpis=$('.receivable-kpis',app),filterGrid=$('.receivable-filter-grid',app),mobileFilter=$('.mobile-filter-bar',app);if(list)list.style.display='none';if(kpis)kpis.style.display='none';if(filterGrid)filterGrid.style.display='none';if(mobileFilter)mobileFilter.style.display='none';const filters=$('.commission-filters',app);if(filters)filters.after(panel);else app.append(panel);
    $('#employeeCashMonthBasis',panel).onchange=(event)=>{employeeCashFilters.monthBasis=event.target.value==='handover'?'handover':'collected';renderReceivables()};$('#employeeCashMonth',panel).onchange=(event)=>{employeeCashFilters.month=event.target.value;renderReceivables()};
    $('#employeeCashEmployee',panel).onchange=(event)=>{employeeCashFilters.employee=event.target.value;renderReceivables()};
    $('#employeeCashProject',panel).onchange=(event)=>{employeeCashFilters.project=event.target.value;renderReceivables()};
    $('#employeeCashStatus',panel).onchange=(event)=>{employeeCashFilters.status=event.target.value;renderReceivables()};
    bindImeSafeSearch($('#employeeCashQuery',panel),(value)=>{employeeCashFilters.query=value},renderReceivables,160);
    $('#employeeCashClear',panel).onclick=()=>{Object.assign(employeeCashFilters,{month:'',monthBasis:'collected',employee:'',project:'',status:'',query:''});renderReceivables()};
    $$('[data-employee-cash-handover]',panel).forEach((button)=>button.onclick=()=>openEmployeeCashHandover(button.dataset.employeeCashHandover,state));
    $$('[data-employee-cash-cancel]',panel).forEach((button)=>button.onclick=()=>cancelEmployeeCashHandoverAction(button.dataset.employeeCashCancel,state));
  }
  const renderReceivablesBeforeEmployeeCashManagement=renderReceivables;
  renderReceivables=function(){
    closeReceivableMore();
    const result=renderReceivablesBeforeEmployeeCashManagement();if(!receivableActive)return result;
    const panel=$('#receivablesApp .commission-filters'),switcher=panel&&$('.receivable-view-switch',panel);
    // P21: expose the same read-only cash view on the compact mobile navigation.
    [switcher,panel&&$('.mobile-filter-views',panel)].filter(Boolean).forEach(target=>{if($('[data-receivable-view="employee_cash"]',target))return;const button=document.createElement('button');button.type='button';button.dataset.receivableView='employee_cash';button.textContent='員工代收款';button.setAttribute('aria-pressed',String(receivableFilters.view==='employee_cash'));button.classList.toggle('is-active',receivableFilters.view==='employee_cash');button.onclick=()=>{receivableFilters.view='employee_cash';renderReceivables()};target.append(button)});
    if(receivableFilters.view==='employee_cash'){
      renderEmployeeCashPanel();
      const heading=$('#employeeCashReceivablePanel .employee-cash-heading');
      if(heading){const back=document.createElement('button');back.type='button';back.className='commission-secondary';back.dataset.employeeCashBack='';back.textContent='返回應收帳款';back.onclick=()=>{receivableFilters.view='outstanding';renderReceivables()};heading.append(back)}
    }else enhanceEmployeeCashReceivableRows();
    window.KusheCheques?.enhanceReceivables($('#receivablesApp'));
    return result;
  };
  // P31: decorate the original lists only after all original controls are bound.
  const renderBillingsBeforeDocumentGroups=renderBillingList;
  renderBillingList=function(){
    if(billingActive&&billingDocumentGroupsApi())for(const id of [...billingSelections])if(billingDocumentGroupsApi().activeFor(id))billingSelections.delete(id);
    const result=renderBillingsBeforeDocumentGroups();
    if(billingActive)billingDocumentGroupsApi()?.mountList($('#billingsApp'),'billing',{selected:selectedBillingRows,render:renderBillingList});
    return result;
  };
  const renderReceivablesBeforeDocumentGroups=renderReceivables;
  // K29: rearrange existing read-only markup; keep every bound source/action node.
  function compactReceivableGroups(root){
    if(!root)return;
    $$('[data-bg-group]',root).forEach(group=>{
      if(group.classList.contains('ar-compact-group'))return;
      const sibling=group.nextElementSibling;
      const details=sibling?.dataset.bgDetails===group.dataset.bgGroup?sibling:group;
      const originals=$('.bg-originals',details);
      if(!originals)return;
      group.classList.add('ar-compact-group');
      const audit=$('.bg-document-date',group);
      const stamp=audit&&$('.bg-document-stamp',audit),history=audit&&$('[data-bg-history]',audit);
      if(stamp||history){
        const version=document.createElement('div');version.className='ar-group-version';
        const label=document.createElement('strong');label.textContent='文件版本';version.append(label);
        if(stamp)version.append(stamp);
        if(history)version.append(history);
        originals.prepend(version);
      }
      // Reuse the original invoice labels, without inferring a new invoice state.
      const status=group.matches('tr')?$('[data-bg-column="狀態"]',group):$('.bg-identity',group);
      const badges=$$('.bg-source-invoice .invoice-status-badge',originals);
      if(status&&badges.length){
        const invoice=document.createElement('div');invoice.className='ar-group-invoices';
        const label=document.createElement('small');label.textContent='原單發票';invoice.append(label);
        const seen=new Set();
        badges.forEach(badge=>{const value=badge.textContent.trim();if(seen.has(value))return;seen.add(value);invoice.append(badge.cloneNode(true))});
        status.append(invoice);
      }
      const toggle=$('[data-bg-expand]',group);
      if(toggle)toggle.title='展開原單與文件版本';
    });
  }
  renderReceivables=function(){
    const result=renderReceivablesBeforeDocumentGroups();
    if(receivableActive){
      const root=$('#receivablesApp');
      billingDocumentGroupsApi()?.mountList(root,'receivable',{render:renderReceivables,employeeCash:receivableFilters.view==='employee_cash'});
      compactReceivableGroups(root);
    }
    return result;
  };
  let closeSearchDocument=null;
  function openSearchDocument(kind,id,options={}){
    const identity=()=>{const gate=window.KusheAuthGate,user=gate?.user?.(),context=gate?.companyContext?.();return user?.id&&String(context?.userId||'')===String(user.id)&&context?.companyId&&context?.status==='active'&&context?.shadowVerified===true?JSON.stringify([user.id,context.userId,context.companyId,context.role,context.status]):''},binding=identity();
    const allowed=()=>Boolean(binding)&&identity()===binding&&window.KusheAuthGate?.canView?.(kind)&&!(document.querySelector('#appShell')?.hidden)&&(kind==='billings'?billingActive:receivableActive);
    if(!allowed())return;
    const state=store.getState(),matches=(state[kind]||[]).filter(row=>String(row.id)===String(id));
    if(matches.length!==1){window.KushePhase1.toast('找不到唯一對應單據，請重新搜尋');options.onSearchClose?.();return}
    closeSearchDocument?.(false);
    const source=matches[0],isBilling=kind==='billings',row=isBilling?buildBillingPresentation(source,state):receivableView(source,state),label=isBilling?'請款單':'應收帳款',number=isBilling?row.number||row.sourceNo:row.sourceNo||row.invoiceNo;
    let content='';
    if(isBilling){
      const values=[['調整後請款金額',row.grossAmount],['本期應收',row.receivableAmount],['本期已沖銷',row.receipt.received],['本期未收',row.receipt.unreceived],['保留款待收',row.retentionOutstanding]];
      content='<h3>帳務摘要</h3><div class="receipt-history-scroll"><table class="receipt-detail-table receivable-detail-summary"><tbody>'+values.map(([name,value])=>'<tr><th scope="row">'+esc(name)+'</th><td class="num">'+detailMoney(value)+'</td></tr>').join('')+'</tbody></table></div><h3>請款明細</h3><div class="commission-table-wrap billing-desktop-detail"><table class="commission-table"><thead><tr><th>戶別</th><th>施工項目</th><th>單位</th><th class="num">數量</th><th class="num">小計</th></tr></thead><tbody>'+row.lines.map(line=>'<tr><td>'+esc(line.house||'—')+'</td><td>'+esc(line.item||'—')+'</td><td>'+esc(line.unit||'—')+'</td><td class="num">'+esc(line.qty??'—')+'</td><td class="num">'+detailMoney(line.subtotal)+'</td></tr>').join('')+'</tbody></table></div>'+renderMobileBillingDetail(row);
      if(row.financial?.valid===false)content='<p role="alert">帳款資料待核對，金額以核對結果為準。</p>'+content;
    }else{
      const {history,payments,retentions}=receivableHistoryPresentation(state,source.id);
      content=receivableDetailSummary(source,row,row.billing,history,row.retention>0||retentions.length>0);
      if(payments.length)content+='<h3>本期收款紀錄</h3><div class="receipt-history-scroll"><table class="receipt-detail-table"><thead><tr><th>日期</th><th class="num">'+customerPaymentLabel(history)+'</th><th class="num">本次沖銷</th></tr></thead><tbody>'+payments.map(payment=>'<tr><td>'+esc(payment.values[0])+'</td><td class="num">'+esc(payment.values[1])+'</td><td class="num">'+esc(payment.values[3])+'</td></tr>').join('')+'</tbody></table></div>';
    }
    const overlay=document.createElement('div');overlay.className='erp-detail-overlay k42-search-detail-overlay';overlay.dataset.searchDetailKind=kind;overlay.dataset.searchDetailId=String(id);
    overlay.innerHTML='<section class="erp-detail-card" role="dialog" aria-modal="true" aria-labelledby="searchDocumentTitle"><header><div><span>'+label+' · 唯讀明細</span><h2 id="searchDocumentTitle">'+esc(number||'未編號')+'</h2><p>'+esc(row.customerName||'—')+'｜'+esc(row.projectName||'—')+'</p></div><button type="button" data-close-search-document aria-label="關閉並返回搜尋結果">×</button></header><div class="erp-detail-body"><div class="billing-detail-meta"><span>日期<b>'+esc(source.date||'—')+'</b></span><span>發票號碼<b>'+esc(source.invoiceNo||'—')+'</b></span></div>'+content+(source.note?'<h3>備註</h3><p>'+esc(source.note)+'</p>':'')+'</div><footer><button type="button" class="commission-secondary" data-close-search-document>返回搜尋結果</button></footer></section>';
    // These compact read-only tables live outside the list's scoped responsive styles.
    $$('.receipt-detail-table,.billing-desktop-detail .commission-table',overlay).forEach(table=>{table.style.minWidth='0';$$('th,td',table).forEach(cell=>{cell.style.whiteSpace='normal';cell.style.overflowWrap='anywhere';cell.style.fontSize='13px'})});
    const shell=document.querySelector('#appShell'),wasInert=shell?.inert;
    if(shell)shell.inert=true;document.body.appendChild(overlay);
    let closed=false;
    const observer=new MutationObserver(()=>{if(!overlay.isConnected||!allowed())close(false)}),close=(restore=true)=>{if(closed)return;closed=true;observer.disconnect();window.removeEventListener('kushe:data-updated',invalidate);overlay.remove();if(shell)shell.inert=wasInert;if(closeSearchDocument===close)closeSearchDocument=null;if(restore)options.onSearchClose?.()},invalidate=()=>close(false);
    closeSearchDocument=close;
    if(shell)observer.observe(shell,{attributes:true,attributeFilter:['hidden']});observer.observe(document.body,{attributes:true,attributeFilter:['data-route'],childList:true});window.addEventListener('kushe:data-updated',invalidate);
    $$('[data-close-search-document]',overlay).forEach(button=>button.onclick=()=>close());
    overlay.onclick=event=>{if(event.target===overlay)close()};
    overlay.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close()}else if(event.key==='Tab'){const buttons=$$('[data-close-search-document]',overlay),first=buttons[0],last=buttons.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}}};
    $('[data-close-search-document]',overlay).focus({preventScroll:true});
  }
  async function activateReceivables(options={}){receivableActive=true;if(!ready){await store.load();ready=true}if(!receivableActive)return;renderReceivables();if(options.searchTargetId)openSearchDocument('receivables',options.searchTargetId,options)}function deactivateReceivables(){if(document.querySelector('.k42-search-detail-overlay[data-search-detail-kind="receivables"]'))closeSearchDocument?.(false);closeReceivableMore();receivableActive=false;window.KusheSearchInput?.cancelWithin($('#receivablesApp'))}
  window.addEventListener('kushe:data-updated',()=>{if(billingActive)renderBillingList();if(receivableActive)renderReceivables()});
  window.addEventListener('kushe:billing-groups-ready',()=>{if(document.querySelector('.erp-detail-overlay'))return;if(billingActive)renderBillingList();if(receivableActive)renderReceivables()});
  window.KusheBilling={activate:activateBilling,deactivate:deactivateBilling,activateDraft,deactivateDraft,startDraft,render:renderBillingList,openDetail:openBillingDetail};
  window.KusheReceivables={activate:activateReceivables,deactivate:deactivateReceivables,render:renderReceivables};
  function negotiationHint(billingId,externalDocumentId,data) {
    const rows = data.meta?.billingNegotiations;
    if (!Array.isArray(rows) || !rows.some(r => externalDocumentId
      ? r?.externalDocumentId === externalDocumentId : r?.billingId === billingId)) return '';
    const view = store.billingNegotiationView?.(externalDocumentId ? {externalDocumentId} : {billingId});
    if (!view?.valid || view.latest?.kind !== 'record') return '';
    const label = externalDocumentId ? '整組議價' : '議價';
    return view.stale ? label+'紀錄待核對' :
      label+'後 '+money(view.latest.targetGross)+' · 差額 '+money(view.latest.difference)+' 待處理';
  }
  // Reuse the billing entry point. A receivable, a project and a saved merged
  // document each have different identifiers. Never pass any of them as a bill.
  function receivableDiscounts() {
    const identity = () => {
      const gate = window.KusheAuthGate, user = gate?.user?.(), ctx = gate?.companyContext?.();
      if (!receivableActive || !user?.id || !ctx?.companyId || ctx.userId !== user.id ||
          ctx.status !== 'active' || ctx.shadowVerified !== true ||
          !gate.canWrite?.('billings') || !gate.canWrite?.('receivables')) return '';
      return JSON.stringify([user.id, ctx.companyId, ctx.role]);
    };
    const binding = identity();
    if (!binding || !window.KusheBillingAllowance?.open || !window.KusheBillingGroups?.activeFor) return;
    const state = store.getState(), docs = state.meta?.externalBillingDocuments;
    if (docs !== undefined && !Array.isArray(docs)) return;
    const active = (docs || []).filter(doc => doc?.status === 'active');
    if (active.some(doc => !doc.id || !Array.isArray(doc.sourceIds) || !doc.sourceIds.length)) return;

    return (models, groupId) => {
      if (!models.length || models.some(m => !m?.row.billing?.id || m.gap ||
          m.row.financial?.valid === false || m.statusText?.includes('待核對'))) return;
      const ids = models.map(m => String(m.row.billing.id));
      if (new Set(ids).size !== ids.length || (!groupId && ids.length !== 1)) return;
      const joined = active.filter(doc => doc.sourceIds.some(id => ids.includes(String(id))));
      if (joined.length > 1) return;
      const doc = joined[0];
      if (groupId && (!doc || String(doc.id) !== groupId || ids.length !== doc.sourceIds.length ||
          !ids.every(id => doc.sourceIds.includes(id)))) return;
      // A group member shown in raw mode must still use the whole document.
      const matches = () => {
        const group = window.KusheBillingGroups.activeFor(ids[0]);
        return doc ? group?.canGroup && group.document.id === doc.id &&
          group.document.sourceIds.length === doc.sourceIds.length &&
          group.document.sourceIds.every((id,i) => id === doc.sourceIds[i]) : !group;
      };
      if (!matches()) return;
      return {merged: !!doc, negotiation:negotiationHint(ids[0],doc?.id,state), open() {
        if (identity() !== binding || document.querySelector('#appShell')?.hidden ||
            state !== store.getState() || !matches()) {
          window.KushePhase1.toast('權限或單據已更新，請重新開啟應收帳款後再核對。');
          return;
        }
        // Validate every member, including any not shown by the raw-list filter.
        for (const id of doc?.sourceIds || ids) {
          const f = store.billingFinancialState?.(id, state);
          const shown = models.find(m => String(m.row.billing.id) === id);
          if (!f?.valid || f.billingId !== id || !f.receivableId ||
              (shown && f.receivableId !== shown.id)) {
            window.KushePhase1.toast('請款與應收來源待核對，請先查看原請款單。');
            return;
          }
        }
        openBillingDiscountReadOnly(ids[0],true);
      }};
    };
  }
  // K33 RETENTION UI BRIDGE BEGIN
  const renderReceivablesBeforeRetentionClaims=renderReceivables;
  renderReceivables=function(){
    const result=renderReceivablesBeforeRetentionClaims();
    if(receivableActive)window.KusheRetentionClaims?.enhanceReceivables($('#receivablesApp'));
    if(receivableActive && receivableFilters.view!=='employee_cash'){
      window.KusheReceivableList?.mount($('#receivablesApp'), mobileReceivablePresentations, {
        money, invoiceLabel, toggleReceivableDetail, overview:receivableOverview, discount:receivableDiscounts(),
        clearQuery:()=>{receivableFilters.query=''}
      });
    }
    return result;
  };
  window.KusheReceivables.render=renderReceivables;
  window.KusheReceivables.openRetentionReceipt=openRetentionReceipt;
  // K33 RETENTION UI BRIDGE END

  // P21: read-only KPI destinations; original calculations and save paths are unchanged.
  function kpiLegacyReceiptRows(state,month){
    const clean=(value)=>String(value||'').trim(),receivables=Array.isArray(state.receivables)?state.receivables:[],receipts=Array.isArray(state.receipts)?state.receipts:[],retentionReceipts=Array.isArray(state.retentionReceipts)?state.retentionReceipts:[],transactions=Array.isArray(state.bankTransactions)?state.bankTransactions:[],receiptIds=new Set(receipts.map((row)=>clean(row.id)).filter(Boolean)),receiptTransactionIds=new Set(receipts.map((row)=>clean(row.bankTransactionId)).filter(Boolean)),retentionIds=new Set(retentionReceipts.flatMap((row)=>[clean(row.id),clean(row.retentionReceiptId)]).filter(Boolean)),usedTransactionIds=new Set();
    const isModernReceiptTransaction=(row)=>receiptTransactionIds.has(clean(row.id))||receiptIds.has(clean(row.receiptId))||receiptIds.has(clean(row.sourceId))&&['receipt','receivable_receipt'].includes(clean(row.sourceType).toLowerCase());
    const isRetentionTransaction=(row)=>retentionIds.has(clean(row.retentionReceiptId))||retentionIds.has(clean(row.sourceId))||clean(row.sourceType).toLowerCase()==='retention_receipt'||/保留款/.test(`${row.category||''} ${row.description||''} ${row.note||''}`);
    const isReceivableIncome=(row)=>{const direction=clean(row.direction).toLowerCase(),type=clean(row.type).toLowerCase(),sourceType=clean(row.sourceType).toLowerCase(),semantic=`${sourceType} ${row.category||''} ${row.description||''} ${row.note||''}`;if(direction&&direction!=='in'||/expense|支出|付款/.test(type))return false;if(!direction&&!['income','收入','收款','入帳'].some((value)=>type.includes(value)))return false;if(/payable|salary|payroll|manual|應付|薪資|廠商付款/i.test(semantic))return false;return /receivable|receipt|應收|收款|入帳/i.test(semantic)};
    const principalMatches=(row,principal)=>{const fee=Math.max(0,store.num(row.fee)),values=[row.receiptAmount,row.amount,row.actualCredit,row.netAmount].filter((value)=>value!==undefined&&value!==null&&value!=='').map((value)=>store.num(value));return values.some((value)=>value===principal||row.feePayer==='company'&&value+fee===principal)};
    const eligible=(row,receivable,principal)=>{const id=clean(receivable.id),sourceType=clean(row.sourceType).toLowerCase();if(!clean(row.id)||isModernReceiptTransaction(row)||isRetentionTransaction(row)||!isReceivableIncome(row)||!principalMatches(row,principal))return false;if(row.receivableId&&clean(row.receivableId)!==id)return false;if(sourceType==='receivable'&&row.sourceId&&clean(row.sourceId)!==id)return false;return true};
    return receivables.reduce((sum,receivable)=>{const principal=store.num(receivable.legacyReceived),id=clean(receivable.id);if(principal<=0||!id)return sum;let candidates=transactions.filter((row)=>eligible(row,receivable,principal)&&(clean(row.receivableId)===id||clean(row.sourceType).toLowerCase()==='receivable'&&clean(row.sourceId)===id));if(candidates.length>1)return sum;if(candidates.length===0){const sourceNo=clean(receivable.sourceNo);if(!sourceNo||receivables.filter((row)=>clean(row.sourceNo)===sourceNo).length!==1)return sum;candidates=transactions.filter((row)=>eligible(row,receivable,principal)&&clean(row.sourceNo)===sourceNo)}if(candidates.length!==1)return sum;const transaction=candidates[0],transactionId=clean(transaction.id);if(usedTransactionIds.has(transactionId)||monthOf(transaction.date)!==month)return sum;usedTransactionIds.add(transactionId);sum.push({id:transactionId,cells:[transaction.date,receivable.sourceNo,store.customerDisplayName?.(receivable,receivable.customerName||'',state)??receivable.customerName,receivable.projectName,'歷史已核對收款',money(principal),money(principal),money(0),money(transaction.amount)]});return sum},[])
  }

  function kpiArRows(action,options={}) {
    const data=store.getState(),month=options.month||monthOf(today());
    if(action==='cash'){
      const review=window.KusheBanks?.receiptReview?.(data);
      const pending=[];
      for(const [id,issue] of review?.gaps||[]){
        if(!issue.months.includes(month))continue;
        const ar=data.receivables.find(row=>String(row.id).trim()===id);
        pending.push({cells:[issue.date,ar.sourceNo,store.customerDisplayName?.(ar,ar.customerName||'',data)??ar.customerName,
          ar.projectName,'收款明細缺漏','待核對','待核對','待核對','入帳待核對']});
      }
      const sourceLabel = row => {
        if (row.collectionType!=='employee_cash') return '一般收款';
        const handover = employeeCashStatus(row)==='completed' ?
          '繳回入帳日 '+(row.handedOverAt || row.handoverDate || '待核對') : '待繳回';
        const identity=cashIdentity(row,data);
        return '員工代收 · 代收日 '+(row.collectedAt || row.date || '待核對')+' · '+handover+' · '+identity.employee+' · '+identity.receipt;
      };
      const cells=(row,type)=>{const ar=data.receivables.find(x=>x.id===row.receivableId)||{},cash=type==='保留款收回'?store.num(row.amount):store.receiptCashAmount(row);return {id:row.id,cells:[row.date,ar.sourceNo,store.customerDisplayName?.(row,ar.customerName||'',data)??ar.customerName,ar.projectName,type,money(row.amount),money(cash),money(type==='保留款收回'?0:store.receiptDeductionAmount(row)),review?.byRow.get(row)?.issue?'入帳待核對':row.collectionType==='employee_cash'&&employeeCashStatus(row)==='pending'?'待繳回（未入銀行）':money(receiptDisplayNet(row))]}};
      return {title:month+' 收款來源明細',scope:'依收款日列示一般收款、保留款及已核對歷史本金。員工代收按代收月列示，繳回後首頁與報表按銀行入帳月列示。',columns:['收款日期','請款單','客戶','案場','來源','字卡計入金額','實際現金','客戶扣款','銀行入帳／狀態'],rows:[...data.receipts.filter(r=>monthOf(r.date)===month).map(r=>cells(r,sourceLabel(r))),...(data.retentionReceipts||[]).filter(r=>monthOf(r.date)===month).map(r=>cells(r,'保留款收回')),...kpiLegacyReceiptRows(data,month),...pending]};
    }
    const tests={total:()=>true,open:r=>r.outstanding>0,overdue:r=>r.overdue,retention:r=>r.retentionOutstanding>0};
    const titles={total:'全部應收來源',open:'未沖銷應收明細',overdue:'逾期應收明細',retention:'保留款待收明細'};if(!tests[action])return null;
    const rows=data.receivables.map(r=>receivableView(r,data)).filter(tests[action]);
    return {title:titles[action],scope:'全期資料，與此字卡相同範圍；本期未沖銷與保留款分開顯示，不修改原清單篩選。',columns:['請款日期','請款單','客戶','案場','請款總額','未沖銷應收','保留款待收'],rows:rows.map(r=>({id:r.id,cells:[r.billingDate,r.sourceNo,r.customerName,r.projectName,money(r.billingGross),money(r.outstanding),money(r.retentionOutstanding)]}))};
  }
  // P21 KPI-2: drawer-specific projection only; card calculations and saved rows stay unchanged.
  function kpiArDrawerModel(action,options={}) {
    const value=kpiArRows(action,options);if(!value)return value;
    const pair=[{label:'請款單／日期',index:1,secondaryIndex:0},{label:'客戶／案場',index:2,secondaryIndex:3}];
    const amount=(label,index,emphasis=false)=>({label,index,numeric:true,emphasis});
    if(action==='cash'){
      value.drawer={title:'本月收款本金明細',scopeLabel:(options.month||monthOf(today()))+' · 依收款日期',summaryIndex:5,summaryLabel:'字卡計入金額',columns:[...pair,{label:'來源',index:4},amount('字卡計入金額',5,true),amount('實際現金',6),amount('客戶扣款',7),amount('銀行入帳／狀態',8)]};
      return value;
    }
    const data=store.getState(),byId=new Map(data.receivables.map(row=>[row.id,receivableView(row,data)]));
    value.rows=value.rows.map(row=>{
      const view=byId.get(row.id),due=view?.dueDate||'',days=(Date.parse(today()+'T00:00:00Z')-Date.parse(due+'T00:00:00Z'))/86400000;
      return {...row,dueDate:due,overdueDays:Number.isFinite(days)?Math.max(0,Math.floor(days))+' 天':'—',retentionTotal:money(view?.retention||0),retentionCollected:money(view?.retentionReceived||0)};
    });
    const variants={
      total:{title:'應收總額明細',scopeLabel:'全部期間 · 包含保留款',summaryIndex:4,summaryLabel:'請款總額',columns:[...pair,amount('請款總額',4,true),amount('未沖銷應收',5),amount('保留款待收',6)]},
      open:{title:'未沖銷應收明細',scopeLabel:'全部期間 · 不含保留款待收',summaryIndex:5,summaryLabel:'未沖銷應收',columns:[...pair,amount('未沖銷應收',5,true),amount('請款總額',4),amount('保留款待收',6)]},
      overdue:{title:'逾期應收明細',scopeLabel:'全部期間 · 依原到期日判斷',summaryIndex:5,summaryLabel:'逾期未沖銷',columns:[...pair,{label:'到期日／逾期天數',field:'dueDate',secondaryField:'overdueDays'},amount('請款總額',4),amount('未沖銷應收',5,true)]},
      retention:{title:'保留款待收明細',scopeLabel:'全部期間 · 僅實際設定保留款',summaryIndex:6,summaryLabel:'保留款待收',columns:[...pair,{label:'保留款總額',field:'retentionTotal',numeric:true},{label:'已收回',field:'retentionCollected',numeric:true},amount('尚待收回',6,true)]}
    };
    value.drawer=variants[action];return value;
  }
  window.KusheKpi.register('ar',{anchor:'.receivable-kpis',active:()=>receivableActive,read:kpiArDrawerModel});
  window.KusheKpi.register('billing',{anchor:'.billing-kpis',active:()=>billingActive,read(action){
    const data=store.getState(),month=billingFilters.month||monthOf(today()),tests={total:()=>true,received:r=>r.receipt.received>0,open:r=>r.receipt.unreceived>0,retention:r=>r.retentionOutstanding>0};if(!tests[action])return null;
    const rows=data.billings.filter(r=>monthOf(r.date)===month).map(r=>buildBillingPresentation(r,data)).filter(tests[action]);
    return {title:month+' 請款對應明細',scope:'原請款按請款日期月份；餘額含正式折讓。已沖銷包含部分沖銷，不是按銀行收款月份。',columns:['請款日期','請款單','客戶','案場','原請款總額','已沖銷','未沖銷','保留款未收'],rows:rows.map(r=>({id:r.id,cells:[r.date,r.number,r.customerName,r.projectName,money(r.originalGrossAmount),money(r.receipt.received),money(r.receipt.unreceived),money(r.retentionOutstanding)]}))};
  }});
  window.KusheKpi.register('employee-cash',{anchor:'.employee-cash-kpis',active:()=>receivableActive,read(action){
    const rows=employeeCashReceiptRows(store.getState()),completed=action.startsWith('completed'),pending=action.startsWith('pending')||action==='holders';if(!completed&&!pending)return null;
    const matches=rows.filter(r=>r.status===(completed?'completed':'pending'));
    if(action==='holders'){
      const groups=new Map();matches.forEach(r=>{const k=r.employeeId||r.employeeName,e=groups.get(k)||{id:k,name:r.employeeName,count:0,amount:0};e.count++;e.amount+=r.amount;groups.set(k,e)});
      return {title:'持有現金員工',scope:'沿用目前代收款篩選；同一員工只列一筆，不執行繳回。',columns:['員工','待繳回筆數','待繳回金額'],rows:[...groups.values()].map(r=>({id:r.id,cells:[r.name,r.count,money(r.amount)]}))};
    }
    return {title:completed?'已繳回代收款':'待繳回代收款',scope:'沿用目前代收款月份、員工、案場與搜尋條件；只供查看。',columns:['代收日期','員工','請款單','客戶','案場','金額','狀態','繳回日期','代收識別'],rows:matches.map(r=>({id:r.receipt.id,cells:[r.date,r.employeeName,r.billingNo,r.customerName,r.projectName,money(r.amount),r.statusLabel,r.handoverDate,r.identity.receipt]}))};
  }});

}());
