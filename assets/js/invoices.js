(function () {
  'use strict';
  const store=window.KuSheERPStore,$=(selector,root=document)=>root.querySelector(selector),$$=(selector,root=document)=>Array.from(root.querySelectorAll(selector));
  const esc=(value)=>String(value??'').replace(/[&<>"']/g,(char)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const money=(value)=>new Intl.NumberFormat('zh-TW',{style:'currency',currency:'TWD',maximumFractionDigits:0}).format(store.num(value));
  const businessDateFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'});
  const today=(date=new Date())=>{const parts=Object.fromEntries(businessDateFormatter.formatToParts(date).map((part)=>[part.type,part.value]));return `${parts.year}-${parts.month}-${parts.day}`};
  const monthOf=(value)=>String(value||'').slice(0,7),businessMonth=(date=new Date())=>today(date).slice(0,7);
  let active=false,ready=false;const filters={month:businessMonth(),type:'',status:'',query:''};
  const statusLabel=(value)=>value==='issued'?'已開票':value==='void'?'作廢':'待開票';
  const typeLabel=(value)=>value==='input'?'進項':'銷項';
  function closeModal(){document.querySelector('.erp-detail-overlay')?.remove()}
  function optionRows(rows,value,label){return rows.map((row)=>`<option value="${esc(row.id)}" ${String(row.id)===String(value)?'selected':''}>${esc(label(row))}</option>`).join('')}
  function visibleRows(all){const query=filters.query.trim().toLocaleLowerCase('zh-Hant');return all.filter((row)=>(!filters.month||row.status==='pending'||monthOf(row.invoiceDate)===filters.month)&&(!filters.type||row.invoiceType===filters.type)&&(!filters.status||row.status===filters.status)&&(!query||[row.invoiceNumber,row.party,row.projectName,row.sourceNo,row.note].filter(value=>value!=null).join(' ').toLocaleLowerCase('zh-Hant').includes(query))).sort((a,b)=>String(b.invoiceDate||'').localeCompare(String(a.invoiceDate||'')))}
  function billingFinancialForDisplay(id,data=store.getState()){const ui=window.KusheBillingAllowance;if(ui?.forBilling)return ui.forBilling(id,data);const ledger=data?.meta?.billingAllowances;if(ledger===undefined||Array.isArray(ledger)&&!ledger.length)return null;return store.billingFinancialState?.(id,data)||{valid:false,issues:['折讓核對元件未完整載入，請重新整理。'],hasAllowanceHistory:true,status:'待核對'}}
  function buildInvoicePresentation(row){
    const financial=row.invoiceType==='output'&&row.sourceType==='billing'?billingFinancialForDisplay(row.sourceId):null,statusText=(financial?.valid===false?'帳款待核對':statusLabel(row.status))+(financial?.hasAllowanceHistory?(row.status==='pending'?'・依折讓後金額開票':'・折讓另列'):''),typeText=typeLabel(row.invoiceType);
    return {...row,statusText,typeText,invoiceNumberText:row.invoiceNumber||statusText,partyText:row.party||'',projectPurpose:row.projectName||'',sourceText:row.sourceNo||'',financial,canEdit:!row.salesIssue&&!(financial?.hasAllowanceHistory&&row.status==='issued')&&financial?.valid!==false};
  }
  // invoiceRows() projects saved invoices in order, then virtual records.
  // A fallback billing/payable date is not proof of the original invoice date.
  function reviewedRows(){
    const rows=store.invoiceRows(),finance=window.KusheProjectFinance;
    if(!finance?.dateLabel)return rows;
    const data=store.getState(),saved=data.invoices || [];
    const bills=new Map();
    for(const bill of data.billings||[]){
      const id=String(bill.id);
      if(bill.id)bills.set(id,bills.has(id)?null:bill);
    }
    return rows.map((row,index)=>{
      if(row.status!=='issued')return row;
      const raw=saved[index],bill=row.invoiceType==='output' && row.sourceType==='billing'
        ? bills.get(String(row.sourceId)) : null;
      const dates=[];
      if(raw && String(raw.id||raw.invoiceId)===String(row.id)){
        dates.push(raw.invoiceDate,raw.date);
      }else if(!row.virtual){
        dates.push(row.invoiceDate);
      }
      const original=[...new Set(dates.filter(d=>d!=null && d!==''))];
      const missing=!original.length && !row.virtual;
      if(bill?.invoiceDate && !original.includes(bill.invoiceDate))original.push(bill.invoiceDate);
      const valid=original.length===1 && finance.revenueMonth(original[0]);
      if(!missing && valid && original[0]===row.invoiceDate)return row;
      const reasons=[];
      if(missing || !original.length)reasons.push('原發票日期空白');
      if(original.length>1)reasons.push('日期欄位不一致');
      if(original.length)reasons.push(original.map(finance.dateLabel).join('、'));
      if(!original.includes(row.invoiceDate) && row.invoiceDate)
        reasons.push('畫面帶入'+finance.dateLabel(row.invoiceDate));
      const reason='開票日待核對，'+reasons.join('，');
      const months=original.map(monthOf);
      return {...row,dateReview:{reason,months}};
    });
  }
  function invoiceIssue(row){
    const sales=row.invoiceType==='output'?row.salesIssue:'';
    if(row.status==='void')return sales||'';
    return [sales,!row.virtual&&row.inputIssue,row.dateReview?.reason].filter(Boolean).join('。');
  }
  function invoiceReviewText(issuedRows){
    const affected=issuedRows.filter(invoiceIssue);
    if(!affected.length)return '';
    // A conflicting legacy direction stays in its original tax bucket.
    const notices=[];
    for(const type of ['input','output']){
      const rows=affected.filter(row=>row.invoiceType===type);
      if(!rows.length)continue;
      const amount=key=>money(rows.reduce((sum,row)=>sum+store.num(row[key]),0));
      notices.push(`${rows.length} 筆${typeLabel(type)}發票待核對，稅額 ${amount('taxAmount')}、含稅 ${amount('grossAmount')}。`);
    }
    return `本月有 ${notices.join(' ')}總額仍包含這些發票，請展開明細核對原單。`;
  }
  // Keep the existing reports API. Both screens use the same monthly totals.
  function inputReviewSummary(issuedRows){
    const text=invoiceReviewText(issuedRows);
    return text?`<p role="status" data-input-review-summary style="background:#fff4e1;color:#824313;border-radius:8px;padding:10px 14px;line-height:1.6;overflow-wrap:anywhere">${esc(text)}</p>`:'';
  }
  function issueDetails(row){
    const reason=invoiceIssue(row);
    return reason?`<details data-invoice-issue style="max-width:18em;white-space:pre-line;overflow-wrap:anywhere;color:#824313"><summary style="cursor:pointer;font-weight:700">${typeLabel(row.invoiceType)}待核對</summary>${esc(reason)}</details>`:'';
  }
  function openOutput(row,options={}){
    const financial=billingFinancialForDisplay(row.sourceId),invoiceLocked=Boolean(financial?.hasAllowanceHistory&&row.status==='issued'),expectedFinancialSnapshot=financial?.snapshot;
    const overlay=document.createElement('div');overlay.className='erp-detail-overlay';
    if(options.fromGroup===true)overlay.style.zIndex='2450';
    const closeCurrent=()=>{overlay.remove();try{options.onClosed?.()}catch(error){window.KushePhase1?.toast(error.message||'請重新開啟發票對照')}};
    overlay.innerHTML=`<section class="erp-detail-card receipt-card invoice-editor-card" role="dialog" aria-modal="true"><header><div><span>銷項發票</span><h2>${esc(row.sourceNo||'請款單')}</h2><p>${esc(row.party||'—')}｜${esc(row.projectName||'—')}</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><form id="outputInvoiceForm"><div class="erp-detail-body"><div class="billing-detail-summary"><span>未稅金額<b>${money(row.netAmount)}</b></span><span>稅額<b>${money(row.taxAmount)}</b></span><span>含稅金額<b>${money(row.grossAmount)}</b></span></div><div class="receipt-form-grid"><label><span>發票狀態</span><select name="status"><option value="pending" ${row.status==='pending'?'selected':''}>待開票</option><option value="issued" ${row.status==='issued'?'selected':''}>已開票</option><option value="void" ${row.status==='void'?'selected':''}>作廢</option></select></label><label><span>發票號碼</span><input name="invoiceNumber" value="${esc(row.invoiceNumber)}"></label><label><span>發票日期</span><input name="invoiceDate" type="date" value="${esc(row.invoiceDate||today())}"></label><label class="payable-note-field"><span>備註</span><input name="note" value="${esc(row.note||'')}"></label></div><div data-output-invoice-review role="alert" hidden></div></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary">儲存發票</button></footer></form></section>`;
    document.body.appendChild(overlay);overlay.querySelectorAll('[data-close-detail]').forEach((button)=>button.onclick=closeCurrent);
    const invoiceForm=$('#outputInvoiceForm',overlay);if(financial?.hasAllowanceHistory){$('.erp-detail-body',invoiceForm).insertAdjacentHTML('afterbegin',window.KusheBillingAllowance?.summary(financial,row.status==='pending'?'原請款與待開票金額依據':'原票與折讓對照')||'');const note=document.createElement('p');note.className='allowance-note';note.textContent=row.status==='pending'?'本次將依上方有效未稅與稅額開票；這些開票前折讓不會在發票報表再次扣除。':'已開原票保留；正式折讓與撤銷另外列示。';$('.billing-detail-summary',invoiceForm).after(note);$('[name="status"] option[value="void"]',invoiceForm).disabled=true}
    if(invoiceLocked||financial?.valid===false){$$('input,select,button[type="submit"]',invoiceForm).forEach(input=>input.disabled=true);const note=document.createElement('p');note.className='allowance-error';note.textContent=invoiceLocked?'此已開原票已有折讓紀錄，原票資料保留。請由議價／折讓紀錄處理後續調整。':(financial.issues||[]).map(x=>typeof x==='string'?x:x.message||x.code).join('；');$('.erp-detail-body',invoiceForm).append(note)}
    if(invoiceLocked||financial?.valid===false)return;
    const warning=$('[data-output-invoice-review]',invoiceForm),submit=$('button[type="submit"]',invoiceForm);
    let saving=false;
    const refresh=()=>{
      const values={...Object.fromEntries(new FormData(invoiceForm).entries()),
        invoiceType:'output',sourceId:row.sourceId,billingId:row.sourceId};
      const review=store.invoiceEntryReview(values);
      const lockedSplit=Boolean(financial?.hasAllowanceHistory && review.confirmation);
      warning.textContent=lockedSplit?'已有折讓紀錄，請先核對重複的發票號碼。':review.message;
      warning.hidden=!warning.textContent;
      submit.disabled=saving || review.blocked || lockedSplit;
      return {values,review};
    };
    invoiceForm.addEventListener('input',refresh);
    invoiceForm.addEventListener('change',refresh);
    refresh();
    invoiceForm.onsubmit=async event=>{
      event.preventDefault();
      const {values,review}=refresh();
      if(submit.disabled)return;
      if(review.confirmation){
        if(!window.confirm(review.message+'\n確認為同一張發票分攤，並儲存本筆銷項金額？'))return;
        values.confirmedInvoiceSplit=review.confirmation;
      }
      if(financial?.hasAllowanceHistory)values.expectedFinancialSnapshot=expectedFinancialSnapshot;
      saving=true;
      submit.disabled=true;
      try{
        await store.saveInvoice(values,row.virtual?'':row.id);
      }catch(error){
        saving=false;
        refresh();
        window.KushePhase1.toast(error.message||String(error));
        return;
      }
      closeCurrent();render();window.KushePhase1.toast('銷項發票已更新');
      try{options.onSaved?.(row.sourceId)}catch(error){window.KushePhase1?.toast('已儲存原發票，合併視窗請重新開啟核對')}
    };
  }
  function openInput(row=null){
    const state=store.getState(),savedRow=Boolean(row && !row.virtual);
    const allowed=new Set(store.inputInvoiceSourceIds(savedRow?row.id:''));
    const payables=state.payables.filter(item=>allowed.has(String(item.id)) && (!row?.virtual || String(item.id)===String(row.sourceId)));
    if(row && (payables.length!==1 || (savedRow && !row.id))){
      window.KushePhase1.toast('發票或應付來源已變動，請重新開啟原發票核對。');return;
    }
    const selected=payables[0]?.id||'';
    const overlay=document.createElement('div');overlay.className='erp-detail-overlay';
    overlay.innerHTML=`<section class="erp-detail-card receipt-card invoice-editor-card" role="dialog" aria-modal="true"><header><div><span>進項發票</span><h2>${savedRow?'編輯進項發票':'新增進項發票'}</h2><p>${row?'依原應付來源登錄發票。':'選擇應付來源後，請核對帶入的計價金額。'}</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><form id="inputInvoiceForm"><div class="erp-detail-body"><div class="receipt-form-grid"><label><span>來源應付</span><select name="sourceId" required ${row?'disabled':''}><option value="">請選擇應付來源</option>${optionRows(payables,selected,(item)=>`${item.vendorName||item.payableNo||'應付'}｜${item.payableNo||item.sourceNo||''}｜${money(item.amount)}`)}</select></label><label><span>稅額模式</span><select name="taxMode"><option value="未稅" ${row?.taxMode!=='含稅'?'selected':''}>未稅</option><option value="含稅" ${row?.taxMode==='含稅'?'selected':''}>含稅</option></select></label><label><span>計價金額</span><input name="amount" type="number" min="0" step="1" value="${esc(row?(row.taxMode==='含稅'?row.grossAmount:row.netAmount):(payables.find((item)=>item.id===selected)?.amount||0))}" required></label><label><span>發票狀態</span><select name="status"><option value="pending" ${!row||row.status==='pending'?'selected':''}>待開票</option><option value="issued" ${row?.status==='issued'?'selected':''}>已開票</option><option value="void" ${row?.status==='void'?'selected':''}>作廢</option></select></label><label><span>發票號碼</span><input name="invoiceNumber" value="${esc(row?.invoiceNumber||row?.invoiceNo||row?.number||'')}"></label><label><span>發票日期</span><input name="invoiceDate" type="date" value="${esc(row?.invoiceDate||today())}"></label><label class="payable-note-field"><span>備註</span><input name="note" value="${esc(row?.note||'')}"></label></div><div class="billing-detail-summary"><span>未稅金額<b id="invoiceNet">$0</b></span><span>稅額<b id="invoiceTax">$0</b></span><span>含稅金額<b id="invoiceGross">$0</b></span></div><p data-monthly-invoice-note class="payable-fee-hint" hidden></p><div data-input-invoice-review role="alert" hidden></div></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary">儲存發票</button></footer></form></section>`;
    document.body.appendChild(overlay);$$('[data-close-detail]',overlay).forEach((button)=>button.onclick=closeModal);const form=$('#inputInvoiceForm',overlay);
    const source=form.elements.sourceId,mode=form.elements.taxMode,amount=form.elements.amount;
    const note=$('[data-monthly-invoice-note]',form),submit=$('button[type="submit"]',form);
    const warning=$('[data-input-invoice-review]',form),editId=savedRow?row.id:'';
    let saving=false;
    const refresh=()=>{
      const payable=payables.find((item)=>String(item.id)===source.value);
      const monthly=payable?.sourceType==='material-monthly';
      amount.readOnly=monthly;
      note.hidden=true;
      let values;
      if(monthly){
        try {
          values=store.materialMonthlySettlementPreview(payable.id);
          if(values.status!=='closed')throw new Error('請先到應付帳款完成月結');
          amount.value=mode.value==='含稅'?values.grossAmount:values.netAmount;
          note.textContent=`${values.month} 的未稅金額、稅額與含稅金額已於月結時核定。`;
        } catch(error) {
          amount.value='';
          note.textContent=error.message||'無法核對月結金額，請重新開啟帳款明細。';
          values=null;
        }
        note.hidden=false;
      }else{
        values=payable?store.invoiceAmounts(mode.value,amount.value):null;
        if(!payables.length && state.payables.some((item)=>item.sourceType==='material-monthly' && item.settlementStatus==='open')){
          note.textContent='請先到「應付帳款」核對廠商月結，再登錄進項發票。';
          note.hidden=false;
        }else if(!payables.length){
          note.textContent='目前沒有可新增進項發票的應付。已登錄的發票請從原列按「編輯」。';
          note.hidden=false;
        }
      }
      const review=payable && store.inputInvoiceReview({kind:'invoice',sourceId:source.value,editId,
        amount:amount.value,taxMode:mode.value,invoiceNumber:form.elements.invoiceNumber.value,
        invoiceDate:form.elements.invoiceDate.value,status:form.elements.status.value});
      warning.textContent=review?.message||'';
      warning.hidden=!review?.blocked;
      submit.disabled=saving || !payable || !values || Boolean(review?.blocked);
      $('#invoiceNet',form).textContent=values?money(values.netAmount):'—';
      $('#invoiceTax',form).textContent=values?money(values.taxAmount):'—';
      $('#invoiceGross',form).textContent=values?money(values.grossAmount):'—';
    };
    source.onchange=()=>{
      const payable=payables.find(item=>String(item.id)===source.value);
      mode.value='未稅';
      amount.value=payable?.amount??'';
      refresh();
    };
    for(const field of [mode,amount,form.elements.invoiceNumber,form.elements.status,form.elements.invoiceDate]){
      field.addEventListener('input',refresh);
      field.addEventListener('change',refresh);
    }
    refresh();
    form.onsubmit=async(event)=>{
      event.preventDefault();
      refresh();
      if(submit.disabled)return;
      saving=true;
      submit.disabled=true;
      try{
        await store.saveInvoice({...Object.fromEntries(new FormData(form).entries()),sourceId:source.value,invoiceType:'input'},editId);
      }catch(error){
        saving=false;
        refresh();
        window.KushePhase1.toast(error.message||String(error));
        return;
      }
      closeModal();render();window.KushePhase1.toast('進項發票已儲存');
    };
  }
  function mobileInvoiceCard(row){
    const meta=[['日期',row.invoiceDate||''],['未稅',money(row.netAmount)],['稅額',money(row.taxAmount)],['類型',row.typeText],['來源',row.sourceText],['案場／用途',row.projectPurpose]].filter(([,value])=>value&&value!=='—');
    return `<article class="mobile-record-card" data-mobile-invoice="${esc(row.id)}"><header class="mobile-record-card__header"><div class="mobile-record-card__title"><strong>${esc(row.invoiceNumberText)}</strong>${row.partyText?`<span>${esc(row.partyText)}</span>`:''}</div><div class="mobile-record-card__amount"><small>含稅金額</small><strong>${money(row.grossAmount)}</strong></div></header><span class="mobile-status-badge ${row.status==='void'?'is-void':row.status==='issued'?'is-issued':''}">${esc(row.statusText)}</span>${issueDetails(row)}<div class="mobile-card-grid">${meta.map(([label,value])=>`<div class="mobile-meta-row"><span>${label}</span><strong>${esc(value)}</strong></div>`).join('')}</div>${row.canEdit?`<div class="mobile-action-primary"><button class="mobile-primary-action" type="button" data-edit-invoice="${esc(row.id)}" data-source="${esc(row.sourceId)}">編輯</button></div>`:''}</article>`;
  }
  function invoiceAllowanceRows(month=filters.month){return (store.invoiceAllowanceRows?.()||[]).filter(row=>!month||monthOf(row.date)===month)}
  function allowanceCards(){const rows=invoiceAllowanceRows(),total=key=>rows.reduce((sum,r)=>sum+store.num(r[key]),0);return [['未稅','netAmount','net'],['稅額','taxAmount','tax'],['含稅','grossAmount','gross']].map(([label,key,action])=>'<article data-kpi="invoices.allowance-'+action+'" role="button" tabindex="0" aria-label="查看本期銷項折讓與撤銷'+label+'明細" aria-expanded="false"><span>本期銷項折讓／撤銷'+label+'</span><strong>'+money(total(key))+'</strong></article>').join('')}
  function allowancePanel(){
    const data=store.getState(),rows=invoiceAllowanceRows();
    return '<section class="commission-panel invoice-allowance-panel" data-invoice-allowances><header style="padding:16px"><h2>銷項折讓／撤銷明細</h2><p>已開票後的正式折讓依核定日期另列。開票前已納入發票金額的折讓不再扣除。</p></header><div class="commission-table-wrap"><table class="commission-table"><thead><tr><th>核定日期</th><th>原請款／原發票</th><th>類型／依據</th><th class="num">未稅調整</th><th class="num">稅額調整</th><th class="num">含稅調整</th></tr></thead><tbody>'+rows.map(r=>{const invoice=data.invoices.find(i=>String(i.id)===String(r.invoiceId));return '<tr><td>'+esc(r.date)+'</td><td>'+esc(r.billingNo)+'<small>'+esc(invoice?.invoiceNumber||invoice?.number||'原票待核對')+'</small></td><td>'+esc(r.eventType==='reverse'?'折讓撤銷':'正式折讓')+'<small>'+esc(r.reference)+'</small></td><td class="num">'+money(r.netAmount)+'</td><td class="num">'+money(r.taxAmount)+'</td><td class="num">'+money(r.grossAmount)+'</td></tr>'}).join('')+(rows.length?'':'<tr><td colspan="6">此月份沒有票後折讓／撤銷。</td></tr>')+'</tbody></table></div></section>';
  }
  function render(){
    if(!active)return;
    const all=reviewedRows(),rows=visibleRows(all).map(buildInvoicePresentation);
    const dates=window.KusheProjectFinance?.dateNotice?.('invoice',{invoices:all},filters.month)||'';
    const monthRows=all.filter((row)=>row.status==='issued'&&monthOf(row.invoiceDate)===filters.month),sum=(type,key)=>monthRows.filter((row)=>row.invoiceType===type).reduce((total,row)=>total+store.num(row[key]),0);
    $('#invoicesApp').innerHTML=`<section class="commissions-heading invoice-heading"><div><h1>發票管理</h1><p>以請款與應付為唯一來源，管理銷項、進項與開票狀態</p></div><button class="commission-primary" id="newInputInvoice" type="button">＋ 新增進項發票</button></section><section class="commission-kpis"><article data-kpi="invoices.output-net" role="button" tabindex="0" aria-label="查看銷項未稅對應明細" aria-expanded="false"><span>銷項未稅</span><strong>${money(sum('output','netAmount'))}</strong></article><article data-kpi="invoices.output-tax" role="button" tabindex="0" aria-label="查看銷項稅額對應明細" aria-expanded="false"><span>銷項稅額</span><strong>${money(sum('output','taxAmount'))}</strong></article><article data-kpi="invoices.output-gross" role="button" tabindex="0" aria-label="查看銷項含稅對應明細" aria-expanded="false"><span>銷項含稅</span><strong>${money(sum('output','grossAmount'))}</strong></article><article data-kpi="invoices.input-net" role="button" tabindex="0" aria-label="查看進項未稅對應明細" aria-expanded="false"><span>進項未稅</span><strong>${money(sum('input','netAmount'))}</strong></article><article data-kpi="invoices.input-tax" role="button" tabindex="0" aria-label="查看進項稅額對應明細" aria-expanded="false"><span>進項稅額</span><strong>${money(sum('input','taxAmount'))}</strong></article><article data-kpi="invoices.input-gross" role="button" tabindex="0" aria-label="查看進項含稅對應明細" aria-expanded="false"><span>進項含稅</span><strong>${money(sum('input','grossAmount'))}</strong></article>${allowanceCards()}</section>${inputReviewSummary(monthRows)}${dates}<section class="commission-panel commission-filters"><div class="payable-filter-grid invoice-filter-grid"><label class="invoice-month-filter"><span>發票月份</span><input id="invoiceMonth" type="month" value="${esc(filters.month)}"></label><label><span>類型</span><select id="invoiceType"><option value="">全部</option><option value="output" ${filters.type==='output'?'selected':''}>銷項</option><option value="input" ${filters.type==='input'?'selected':''}>進項</option></select></label><label><span>狀態</span><select id="invoiceStatus"><option value="">全部</option><option value="pending" ${filters.status==='pending'?'selected':''}>待開票</option><option value="issued" ${filters.status==='issued'?'selected':''}>已開票</option><option value="void" ${filters.status==='void'?'selected':''}>作廢</option></select></label><label class="invoice-query-filter"><span>搜尋發票</span><input id="invoiceQuery" type="search" value="${esc(filters.query)}" placeholder="發票號碼、客戶／廠商、來源單號或備註"></label><button class="commission-clear" id="invoiceQueryClear" type="button">清除搜尋</button></div><p class="payable-fee-hint">待開票尚無正式發票日期，不受發票月份限制。上方金額依發票月份統計，下方清單套用目前篩選。</p></section><section class="commission-panel billing-list-panel invoice-list-panel"><div class="commission-table-wrap invoice-desktop-table-wrap"><table class="commission-table"><thead><tr><th>類型</th><th>日期</th><th>發票號碼</th><th>客戶／廠商</th><th>案場／用途</th><th>來源</th><th class="num">未稅</th><th class="num">稅額</th><th class="num">含稅</th><th>狀態</th><th>操作</th></tr></thead><tbody>${rows.map((row)=>`<tr><td>${esc(row.typeText)}</td><td>${esc(row.invoiceDate||'—')}</td><td><b>${esc(row.invoiceNumber||'—')}</b>${issueDetails(row)}</td><td>${esc(row.partyText||'—')}</td><td>${esc(row.projectPurpose||'—')}</td><td>${esc(row.sourceText||'—')}</td><td class="num">${money(row.netAmount)}</td><td class="num">${money(row.taxAmount)}</td><td class="num"><b>${money(row.grossAmount)}</b></td><td><span class="commission-status ${row.status==='issued'?'settled':row.status==='void'?'overdue':''}">${esc(row.statusText)}</span></td><td>${row.canEdit?`<button class="commission-link" type="button" data-edit-invoice="${esc(row.id)}" data-source="${esc(row.sourceId)}">編輯</button>`:'—'}</td></tr>`).join('')||'<tr><td colspan="11" class="billing-empty">此篩選條件下沒有發票資料。</td></tr>'}</tbody></table></div><div class="mobile-invoices">${rows.map(mobileInvoiceCard).join('')||'<p class="mobile-invoice-empty">此篩選條件下沒有發票資料。</p>'}</div></section>${allowancePanel()}`;
    $('#newInputInvoice').onclick=()=>openInput();$('#invoiceMonth').onchange=(event)=>{filters.month=event.target.value;render()};$('#invoiceType').onchange=(event)=>{filters.type=event.target.value;render()};$('#invoiceStatus').onchange=(event)=>{filters.status=event.target.value;render()};
    window.KusheSearchInput?.bind($('#invoiceQuery'),value=>{filters.query=value},render,{delay:160,active:()=>active,resolve:()=>$('#invoiceQuery')});
    $('#invoiceQueryClear').onclick=()=>{window.KusheSearchInput?.cancelWithin($('#invoicesApp'));filters.query='';render();$('#invoiceQuery')?.focus()};
    $$('[data-edit-invoice]').forEach((button)=>button.onclick=()=>{const row=store.invoiceRows().find((item)=>String(item.id)===String(button.dataset.editInvoice)||item.virtual&&String(item.sourceId)===String(button.dataset.source));if(row?.invoiceType==='input')openInput(row);else if(row)openOutput(row)});window.KusheIcons?.render($('#invoicesApp'));
  }
  async function activate(){active=true;if(!ready){await store.load();ready=true}render()}
  function deactivate(){active=false;window.KusheSearchInput?.cancelWithin($('#invoicesApp'));closeModal()}
  // P39-INV-1: a group only opens the existing one-source sales invoice editor.
  // Never creates an invoice on a group ID and never distributes grouped amounts.
  function openOriginalBillingInvoice(billingId,options={}) {
    const id=String(billingId||'');
    const billings=store.getState().billings.filter(b=>String(b.id)===id);
    if(billings.length!==1)throw new Error('找不到唯一原請款單，停止編輯發票');
    const rows=store.invoiceRows().filter(row=>row.invoiceType==='output'&&
      row.sourceType==='billing'&&String(row.sourceId)===id);
    if(rows.length!==1)throw new Error('找不到唯一原請款發票。請由發票管理核對；不可直接改合併金額');
    if(billings[0].invoiceStatus==='no_invoice')
      throw new Error('原請款設定為免開發票，請先核對原單的發票設定');
    if(rows[0].salesIssue)throw new Error(rows[0].salesIssue);
    openOutput(rows[0],{...options,fromGroup:true});
    return {billingId:id,invoiceId:String(rows[0].id),readOnlyOpening:true};
  }
  window.addEventListener('kushe:data-updated',()=>{if(active)render()});
  window.KusheInvoices={activate,deactivate,render,openOriginalBillingInvoice,inputReviewSummary,reviewedRows};

  // P21: read-only KPI destinations; original calculations and save paths are unchanged.

  window.KusheKpi.register('invoices',{anchor:'#invoicesApp > .commission-kpis',active:()=>active,read(action,options={}){
    if(/^allowance-(net|tax|gross)$/.test(action)){const month=options.month??filters.month;return {title:(month||'全部月份')+' 銷項折讓／撤銷',scope:'只列已開票後的折讓；開票前已納入發票金額的折讓不再扣除。',columns:['核定日期','原請款','類型','依據','未稅調整','稅額調整','含稅調整'],rows:invoiceAllowanceRows(month).map(r=>({id:r.id,cells:[r.date,r.billingNo,r.eventType==='reverse'?'折讓撤銷':'正式折讓',r.reference,money(r.netAmount),money(r.taxAmount),money(r.grossAmount)]}))}}
    if(!/^(output|input)-(net|tax|gross)$/.test(action))return null;const type=action.split('-')[0],month=options.month??filters.month;
    const rows=reviewedRows().filter(r=>r.status==='issued'&&monthOf(r.invoiceDate)===month&&r.invoiceType===type);
    const review=invoiceReviewText(rows);
    return {
      title:(month||'未選月份')+' '+typeLabel(type)+'發票明細',
      scope:review||'只列本月份已開票資料，不包含待開票或作廢。未選月份時不代入今天。',
      columns:['發票日期','發票號碼','來源單號','客戶／廠商','案場／用途',...(review?['待核對原因']:[]),'未稅','稅額','含稅'],
      rows:rows.map(r=>({id:r.id,cells:[r.invoiceDate,r.invoiceNumber,r.sourceNo,r.party,r.projectName,
        ...(review?[invoiceIssue(r)||'—']:[]),money(r.netAmount),money(r.taxAmount),money(r.grossAmount)]}))
    };
  }});

}());
