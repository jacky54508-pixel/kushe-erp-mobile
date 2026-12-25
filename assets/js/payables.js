(function () {
  'use strict';
  function committedPresentationWarning(error){
    const result=store.getLastStoreTransactionResult?.();
    try{if(result?.status==='COMMITTED_WITH_NOTIFICATION_WARNING'&&window.KusheRecovery?.showResult){window.KusheRecovery.showResult(result);return}}catch(_){}
    try{window.KushePhase1?.toast('資料已儲存，但畫面更新異常；請重新整理，請勿重送。')}catch(_){}
  }

  function bindImeSafeSearch(input,commit,refresh,delay=160){
    if(!input)return;
    if(window.KusheSearchInput?.bind)return window.KusheSearchInput.bind(input,commit,refresh,
      {delay,active:()=>active,resolve:()=>document.getElementById(input.id)});
    let composing=false,timer=0;
    const cancel=()=>{window.clearTimeout(timer);timer=0};
    const run=()=>{cancel();timer=window.setTimeout(()=>{timer=0;refresh()},delay)};
    input.addEventListener('compositionstart',()=>{composing=true;cancel()});
    input.addEventListener('input',(event)=>{if(composing||event.isComposing){composing=true;cancel();return}commit(input.value);run()});
    input.addEventListener('compositionend',()=>{composing=false;commit(input.value);run()});
  }

  const store = window.KuSheERPStore;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const money = (value) => new Intl.NumberFormat('zh-TW', {style:'currency',currency:'TWD',maximumFractionDigits:0}).format(store.num(value));
  const unitMoney=(value)=>`$${store.num(value).toLocaleString('en-US',{minimumFractionDigits:0,maximumFractionDigits:2})}`;
  const businessDateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Taipei', year:'numeric', month:'2-digit', day:'2-digit' });
  const today = (date = new Date()) => {
    const parts = Object.fromEntries(businessDateFormatter.formatToParts(date).map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const monthOf = (value) => String(value || '').slice(0, 7);
  const filters = {month:'',paymentMonth:'',vendor:'',project:'',category:'',status:'',query:''};
  const expandedVendorGroups = new Set();
  let active = false;
  let ready = false;
  let queryTimer = 0;
  let stickyScrollbar = null;
  let stickyScrollbarInner = null;
  let stickyTarget = null;
  let stickyFrame = 0;
  let syncingHorizontalScroll = false;
  const managedScrollContainers = new WeakSet();

  function ensureStickyScrollbar() {
    if (stickyScrollbar) return stickyScrollbar;
    stickyScrollbar = document.createElement('div');
    stickyScrollbar.className = 'payable-sticky-scrollbar';
    stickyScrollbar.setAttribute('role', 'scrollbar');
    stickyScrollbar.setAttribute('aria-label', '表格水平捲動');
    stickyScrollbar.setAttribute('aria-orientation', 'horizontal');
    stickyScrollbarInner = document.createElement('div');
    stickyScrollbarInner.className = 'payable-sticky-scrollbar-inner';
    stickyScrollbar.appendChild(stickyScrollbarInner);
    document.body.appendChild(stickyScrollbar);
    stickyScrollbar.addEventListener('scroll', () => {
      if (!stickyTarget || syncingHorizontalScroll) return;
      syncingHorizontalScroll = true;
      stickyTarget.scrollLeft = stickyScrollbar.scrollLeft;
      syncingHorizontalScroll = false;
      updateStickyAria();
    }, {passive:true});
    return stickyScrollbar;
  }
  function updateStickyAria() {
    if (!stickyScrollbar || !stickyTarget) return;
    stickyScrollbar.setAttribute('aria-valuemin', '0');
    stickyScrollbar.setAttribute('aria-valuemax', String(Math.max(0, stickyTarget.scrollWidth - stickyTarget.clientWidth)));
    stickyScrollbar.setAttribute('aria-valuenow', String(Math.round(stickyTarget.scrollLeft)));
  }
  function hideStickyScrollbar() {
    if (!stickyScrollbar) return;
    stickyScrollbar.classList.remove('is-visible');
    stickyScrollbar.setAttribute('aria-hidden', 'true');
    stickyTarget = null;
  }
  function registerScrollContainer(container) {
    container.classList.add('payable-scroll-managed');
    if (managedScrollContainers.has(container)) return;
    managedScrollContainers.add(container);
    container.addEventListener('scroll', () => {
      if (stickyTarget !== container || syncingHorizontalScroll || !stickyScrollbar) return;
      syncingHorizontalScroll = true;
      stickyScrollbar.scrollLeft = container.scrollLeft;
      syncingHorizontalScroll = false;
      updateStickyAria();
    }, {passive:true});
    container.addEventListener('wheel', (event) => {
      if (!event.shiftKey || container.scrollWidth <= container.clientWidth + 1) return;
      const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (!delta) return;
      event.preventDefault();
      container.scrollLeft += delta;
    }, {passive:false});
  }
  function visibleScrollTarget() {
    const host = $('#payablesApp');
    if (!host || host.closest('[hidden]') || document.body.dataset.route !== 'payables') return null;
    const viewportBottom = window.innerHeight - 18;
    return $$('.commission-table-wrap,.payable-detail-scroll,.payable-history-scroll', host).map((container) => {
      registerScrollContainer(container);
      const rect = container.getBoundingClientRect();
      const visibleHeight = Math.max(0, Math.min(rect.bottom, viewportBottom) - Math.max(rect.top, 70));
      const detailPriority = container.matches('.payable-detail-scroll,.payable-history-scroll') ? 100000 : 0;
      return {container,rect,visibleHeight,score:detailPriority + visibleHeight};
    }).filter((item) => item.container.scrollWidth > item.container.clientWidth + 1 && item.visibleHeight > 0)
      .sort((a,b) => b.score - a.score)[0] || null;
  }
  function refreshStickyScrollbar() {
    stickyFrame = 0;
    const selected = visibleScrollTarget();
    if (!selected) return hideStickyScrollbar();
    const bar = ensureStickyScrollbar();
    stickyTarget = selected.container;
    const left = Math.max(0, selected.rect.left);
    const right = Math.min(window.innerWidth, selected.rect.right);
    if (right - left < 80) return hideStickyScrollbar();
    bar.style.left = `${left}px`;
    bar.style.width = `${right - left}px`;
    stickyScrollbarInner.style.width = `${stickyTarget.scrollWidth}px`;
    bar.classList.add('is-visible');
    bar.setAttribute('aria-hidden', 'false');
    syncingHorizontalScroll = true;
    bar.scrollLeft = stickyTarget.scrollLeft;
    syncingHorizontalScroll = false;
    updateStickyAria();
  }
  function scheduleStickyScrollbar() {
    if (stickyFrame) return;
    stickyFrame = requestAnimationFrame(refreshStickyScrollbar);
  }
  document.addEventListener('scroll', scheduleStickyScrollbar, true);
  window.addEventListener('resize', scheduleStickyScrollbar);
  window.addEventListener('load', () => setTimeout(scheduleStickyScrollbar, 120));

  const PAYABLE_TARGET_CHANGED_MESSAGE = '操作帳款已變更，為避免誤操作已停止，請關閉後重新開啟。';
  function payableActionTarget(payableId) {
    const id = String(payableId || '').trim();
    const payable = store.getState()?.payables?.find((row) => String(row.id) === id);
    if (!id || !payable) throw new Error(PAYABLE_TARGET_CHANGED_MESSAGE);
    const issue = store.materialPaymentIssue?.(id);
    if (issue) throw new Error(issue);
    return {id,payableNo:String(payable.payableNo || payable.number || payable.sourceNo || '—')};
  }
  function assertPayablePreviewTarget(preview, target, idKey = 'payableId', rowKey = '') {
    const previewId = String(preview?.[idKey] || preview?.[rowKey]?.id || '');
    const previewNo = String(preview?.payableNo || preview?.[rowKey]?.payableNo || '');
    if (previewId !== target.id || (previewNo && previewNo !== target.payableNo)) throw new Error(PAYABLE_TARGET_CHANGED_MESSAGE);
  }
  function lockPayableModalTarget(overlay, target) {
    overlay.dataset.targetPayableId = target.id;
    overlay.dataset.targetPayableNo = target.payableNo;
  }
  function assertPayableModalTarget(overlay, target) {
    const current = payableActionTarget(target.id);
    if (overlay?.dataset.targetPayableId !== target.id
      || overlay?.dataset.targetPayableNo !== target.payableNo
      || current.payableNo !== target.payableNo) throw new Error(PAYABLE_TARGET_CHANGED_MESSAGE);
    return current;
  }
  function payableTargetError(error) {
    window.KushePhase1.toast(error?.message || PAYABLE_TARGET_CHANGED_MESSAGE);
  }
  function closeModal() { document.querySelector('.erp-detail-overlay')?.remove(); }
  function closePayableMenus() {
    $$('.payable-more-menu').forEach((menu) => menu.remove());
    $$('[data-payable-more]').forEach((button) => button.setAttribute('aria-expanded', 'false'));
  }
  document.addEventListener('click', (event) => { if (!event.target.closest('.payable-more')) closePayableMenus(); });
  function openPayableMenu(button, payableId) {
    const opening = button.getAttribute('aria-expanded') !== 'true';
    closePayableMenus();
    if (!opening) return;
    let target;
    try {
      target = payableActionTarget(payableId);
      if (String(button.dataset.payableMore || '') !== target.id) throw new Error(PAYABLE_TARGET_CHANGED_MESSAGE);
    } catch (error) {
      payableTargetError(error);
      return;
    }
    const menu = document.createElement('div');
    menu.className = 'payable-more-menu';
    menu.dataset.targetPayableId = target.id;
    menu.innerHTML = `<button class="payable-more-delete" type="button">刪除整筆帳務</button>`;
    document.body.appendChild(menu);
    button.setAttribute('aria-expanded', 'true');
    const rect = button.getBoundingClientRect(), width = 176;
    menu.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, rect.right - width))}px`;
    menu.style.top = `${rect.bottom + 5}px`;
    const menuRect = menu.getBoundingClientRect();
    if (menuRect.bottom > window.innerHeight - 8) menu.style.top = `${Math.max(8, rect.top - menuRect.height - 5)}px`;
    menu.onclick = (event) => event.stopPropagation();
    $('.payable-more-delete', menu).onclick = (event) => {
      event.stopPropagation();
      try {
        if (menu.dataset.targetPayableId !== target.id
          || String(button.dataset.payableMore || '') !== target.id) throw new Error(PAYABLE_TARGET_CHANGED_MESSAGE);
        payableActionTarget(target.id);
      } catch (error) {
        closePayableMenus();
        payableTargetError(error);
        return;
      }
      closePayableMenus();
      openPayableDelete(target.id);
    };
  }
  function selectOptions(rows, value, empty) {
    const state = store.getState(), key = ['vendors','projects','banks'].find((name) => rows === state[name]);
    const source = key ? store.masterOptions(key) : rows;
    return `<option value="">${empty}</option>${source.map((row) => `<option value="${esc(row.id)}" ${row.id === value ? 'selected' : ''}>${esc(row.name || '—')}</option>`).join('')}`;
  }
  function materialSource(payable) {
    if (payable.sourceType === 'manual-payable') return false;
    return /material|inventory/i.test(payable.sourceType || '') || payable.category === '材料採購';
  }
  const payableSourceLabels = {
    'inventory-receipt':'材料入庫應付',
    'material-project':'單筆材料應付',
    'material-merged':'合併材料應付',
    'material-monthly':'材料月結應付',
    'manual-payable':'手動新增應付',
    'project-cost':'案場成本應付'
  };
  function payableSourceLabel(value) {
    return payableSourceLabels[String(value || '').trim()] || '其他未確認帳務來源';
  }
  function payableReferenceLabel(value) {
    const labels = {
      'payable.usageIds[]':'此材料已包含在這筆合併應付中',
      'payable.sourceId':'此材料是這筆應付帳款的來源',
      'materialUsage.payableId':'此材料紀錄目前連結到這筆應付帳款'
    };
    const values = String(value || '').split('、').map((item) => item.trim()).filter(Boolean);
    return values.length ? values.map((item) => labels[item] || '其他實際帳務關聯').join('；') : '其他實際帳務關聯';
  }
  function payableBlockerLabel(row) {
    return ({
      notFound:'應付帳款',
      sourceType:'帳務來源',
      paid:'已付款金額',
      payments:'付款紀錄',
      bankTransactions:'銀行交易紀錄',
      invoiceNo:'進項發票號碼',
      invoiceStatus:'進項發票狀態',
      invoices:'進項發票紀錄',
      invoiceRecordCount:'進項發票紀錄',
      invoiceIdentity:'進項發票資料',
      materialUsages:'材料使用紀錄',
      sharedMaterialUsages:'此材料同時被其他應付帳款使用',
      inventoryReceipts:'材料入庫紀錄',
      projectCosts:'案場成本紀錄',
      unknownRelations:'其他未確認關聯'
    })[row?.key] || '安全檢查項目';
  }
  function payableBlockerMessage(row, context = {}) {
    const messages = {
      notFound:'找不到這筆應付帳款。',
      paid:'此筆已有付款金額，銀行對帳完成前不能刪除整筆帳務。',
      payments:'此筆已有付款紀錄，銀行對帳完成前不能刪除整筆帳務。',
      bankTransactions:'此筆已有關聯的銀行交易紀錄，銀行對帳完成前不能刪除整筆帳務。',
      invoiceNo:'此筆已有正式進項發票號碼，不能直接刪除。',
      invoiceStatus:'此筆已標記為正式進項發票，不能直接刪除。',
      invoices:'此筆已有進項發票紀錄，不能直接刪除。',
      invoiceIdentity:'進項發票資料缺少唯一識別，為避免誤刪已停止清理。',
      inventoryReceipts:'此筆已有材料入庫紀錄，不能直接清理。',
      projectCosts:'此筆已有案場成本紀錄，不能直接清理。',
      unknownRelations:'此筆存在其他未確認、缺失或衝突的關聯，為避免帳務斷鏈已停止清理。'
    };
    if (row?.key === 'sourceType') return context.sourceType === 'material-project'
      ? '此筆由材料使用紀錄建立，請先確認原始材料資料。'
      : context.sourceType === 'project-cost'
        ? '此筆由案場成本紀錄建立，請先從案場成本來源確認。'
        : '此筆不是可直接刪除的手動新增應付，未確認或歷史帳務來源一律停止刪除。';
    if (row?.key === 'sharedMaterialUsages') return context.hasPaidShared
      ? '另一筆應付帳款已有付款紀錄，目前不能刪除此材料或解除關聯，以免影響已付款金額與銀行帳務。'
      : '此筆材料已包含在另一筆應付帳款中，因此目前不能直接刪除，以免影響其他帳務。';
    if (row?.key === 'materialUsages') return context.cleanup
      ? '找不到可唯一對應的材料使用紀錄。'
      : '此筆已有材料使用紀錄，請先從原始材料資料確認。';
    if (row?.key === 'invoiceRecordCount') return Number(context.invoiceRecordCount) > 1
      ? '找到多筆關聯的進項發票紀錄，無法唯一確認要處理的資料。'
      : '找不到唯一對應的進項發票紀錄。';
    return messages[row?.key] || '此筆資料未通過安全檢查，目前不開放刪除或清理。';
  }
  function payableView(row, state, materialIssue = store.materialPaymentIssue?.(row.id) || '') {
    // Keep the original amounts and history available on a blocked bill.
    materialIssue = materialIssue || store.manualPaymentIssue?.(row.id) || '';
    const amount = store.num(row.amount);
    const paid = Math.min(amount, Math.max(0, store.num(row.paid)));
    const outstanding = Math.max(0, amount - paid);
    const dueDate = row.dueDate || '';
    const baseStatus = materialIssue ? '付款待核對' : outstanding <= 0 && amount > 0 ? '已付清' : paid > 0 ? '部分付款' : '未付款';
    const overdue = Boolean(dueDate && dueDate < today() && outstanding > 0);
    return {
      ...row, amount, paid, outstanding, dueDate, baseStatus, overdue, materialIssue,
      status: !materialIssue && overdue ? '逾期' : baseStatus,
      vendorName: row.vendorName || state.vendors.find((item) => item.id === row.vendor)?.name || '—',
      projectName: row.projectName || state.projects.find((item) => item.id === row.project)?.name || '—',
      category: row.category || (materialSource(row) ? '材料採購' : '廠商款項'),
      item: row.item || row.description || row.sourceNo || row.note || '—',
      payableNo: row.payableNo || row.number || row.sourceNo || '—'
    };
  }
  function historicalTaxPaymentTruth(payable, state = store.getState()) {
    const rows = (key) => Array.isArray(state?.[key]) ? state[key] : [];
    const clean = (value) => String(value || '').trim();
    const label = (value) => clean(value).replace(/\s+/g, '').toLocaleLowerCase('zh-Hant');
    const amount = (value) => Math.round(store.num(value));
    const payableId = clean(payable?.id);
    if (!payableId || clean(payable?.sourceType) !== 'material-merged' || !rows('payables').some((row) => clean(row.id) === payableId)) return null;

    const netAmount = amount(payable.amount), paidAmount = amount(payable.paid);
    if (netAmount <= 0 || paidAmount !== netAmount) return null;
    const vendorId = clean(payable.vendor || payable.vendorId);
    const vendorName = label(payable.vendorName || rows('vendors').find((row) => clean(row.id) === vendorId)?.name);
    const sourceNo = label(payable.sourceNo || payable.item);
    if ((!vendorId && !vendorName) || !sourceNo) return null;

    const usageIds = Array.isArray(payable.usageIds) ? payable.usageIds.map(clean).filter(Boolean) : [];
    const uniqueUsageIds = new Set(usageIds);
    const sourceUsageIds = new Set(clean(payable.sourceId).split(',').map(clean).filter(Boolean));
    if (!usageIds.length || uniqueUsageIds.size !== usageIds.length || sourceUsageIds.size !== uniqueUsageIds.size || [...uniqueUsageIds].some((id) => !sourceUsageIds.has(id))) return null;
    const materialUsages = usageIds.map((id) => rows('materialUsages').find((row) => clean(row.id) === id));
    if (materialUsages.some((row) => !row)) return null;
    const sameVendor = (row) => {
      const rowVendorId = clean(row?.vendor || row?.vendorId);
      if (vendorId && rowVendorId) return rowVendorId === vendorId;
      return Boolean(vendorName && label(row?.vendorName || row?.party || rows('vendors').find((vendor) => clean(vendor.id) === rowVendorId)?.name) === vendorName);
    };
    if (!materialUsages.every(sameVendor)) return null;
    const materialTotal = materialUsages.reduce((sum, row) => sum + amount(row.amount ?? store.num(row.quantity) * store.num(row.unitPrice)), 0);
    if (materialTotal !== netAmount) return null;

    const inputInvoices = rows('invoices').filter((row) => {
      const invoiceType = clean(row.invoiceType), type = clean(row.type);
      const invoiceNumber = clean(row.invoiceNumber || row.invoiceNo || row.number);
      const invoiceNet = amount(row.netAmount ?? row.amount);
      const invoiceTax = amount(row.taxAmount ?? row.tax);
      const invoiceGross = amount(row.grossAmount ?? row.total) || invoiceNet + invoiceTax;
      const invoiceSourceNo = label(row.sourceNo);
      return (invoiceType === 'input' || /進項/.test(type))
        && clean(row.status) !== 'void'
        && invoiceNumber
        && sameVendor(row)
        && label(row.party || row.vendorName || rows('vendors').find((vendor) => clean(vendor.id) === clean(row.vendorId || row.vendor))?.name) === vendorName
        && invoiceSourceNo === sourceNo
        && invoiceNet === netAmount
        && invoiceTax > 0
        && invoiceGross === invoiceNet + invoiceTax;
    });
    if (inputInvoices.length !== 1) return null;
    const invoice = inputInvoices[0];
    const taxAmount = amount(invoice.taxAmount ?? invoice.tax);
    const grossAmount = amount(invoice.grossAmount ?? invoice.total) || netAmount + taxAmount;

    const linkedPaymentTransactionIds = new Set(rows('payments').map((row) => clean(row.bankTransactionId)).filter(Boolean));
    const paymentIds = new Set(rows('payments').map((row) => clean(row.id)).filter(Boolean));
    const bankTransactions = rows('bankTransactions').filter((row) => {
      const directionText = `${clean(row.direction)} ${clean(row.type)} ${clean(row.category)}`;
      const bankId = clean(row.bankAccountId || row.bankId);
      const oldSourceId = clean(row.sourceId);
      const bankSourceNo = label(row.sourceNo);
      const bankAmount = amount(row.actualDebit ?? row.amount);
      return /out|支出|付款/.test(directionText)
        && /payable|應付/i.test(`${clean(row.sourceType)} ${clean(row.category)}`)
        && sameVendor(row)
        && bankSourceNo === sourceNo
        && bankAmount === grossAmount
        && /^\d{4}-\d{2}-\d{2}$/.test(clean(row.date))
        && bankId
        && rows('banks').some((bank) => clean(bank.id) === bankId)
        && oldSourceId
        && !rows('payables').some((other) => clean(other.id) === oldSourceId)
        && !linkedPaymentTransactionIds.has(clean(row.id))
        && !paymentIds.has(oldSourceId);
    });
    if (bankTransactions.length !== 1) return null;
    const bankTransaction = bankTransactions[0];
    const bankId = clean(bankTransaction.bankAccountId || bankTransaction.bankId);
    const bank = rows('banks').find((row) => clean(row.id) === bankId);
    return {
      verified: true,
      payableId,
      payableNo: payable.payableNo || payable.number || payable.sourceNo || '',
      vendorName: payable.vendorName || rows('vendors').find((row) => clean(row.id) === vendorId)?.name || '',
      sourceLabel: `${payable.category || '材料採購'}／${payableSourceLabel(payable.sourceType)}`,
      materialUsages,
      materialTotal,
      netAmount,
      taxAmount,
      grossAmount,
      invoice,
      invoiceNumber: invoice.invoiceNumber || invoice.invoiceNo || invoice.number || '',
      bankTransaction,
      bankAmount: amount(bankTransaction.actualDebit ?? bankTransaction.amount),
      bankDate: bankTransaction.date || '',
      bankName: bank?.name || bank?.bank || bank?.account || '銀行帳戶',
      paymentCount: 1
    };
  }
  function paymentDateIssue(date, cutoff) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000-'))
      return '付款日期缺漏或無效';
    const day = new Date(date + 'T00:00:00Z');
    if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0,10) !== date) return '付款日期無效';
    return cutoff && date > cutoff ? '付款日期晚於今天' : '';
  }
  function reviewInMonth(row, month) {
    if (!month) return true;
    if (!row.dateMonths) return monthOf(row.date) === month;
    // Undated items have no reliable period. Keep the warning visible without
    // assigning principal to a fallback date or the last instalment's month.
    return !row.dateMonths.length || row.dateMonths.includes(month);
  }
  // Resolve ownership on the full snapshot before applying any date or vendor filter.
  // Display only. Keep the original payable, payment and bank records untouched.
  function paymentAttribution(state) {
    const key = value => String(value || '').trim();
    const payables = state.payables || [], payments = state.payments || [], bank = state.bankTransactions || [];
    function index(records, field) {
      const groups = new Map();
      for (const row of records) {
        const id = key(row[field]);
        if (!id) continue;
        if (!groups.has(id)) groups.set(id, []);
        groups.get(id).push(row);
      }
      return groups;
    }
    const byPayable = index(payables, 'id'), byPayment = index(payments, 'id');
    const byDebit = index(bank, 'id'), bySource = index(bank, 'sourceId'), byAlias = index(bank, 'paymentId');
    const claims = index(payments, 'bankTransactionId');
    const otherClaims = index(['receipts','retentionReceipts','salaryPayments','commissionSettlements']
      .flatMap(name => state[name] || []), 'bankTransactionId');
    const formal = payments.filter(p => p.legacy !== true && !/^legacy-/i.test(key(p.id)));
    const formalPayables = new Set(formal.map(p => key(p.payableId)));
    const rows = [], review = [], months = new Map(), historical = new Map();
    const pending = new Map(), pendingPayables = new Set(), debits = new Map();
    const dateIssues = new Map(), dateConflicts = new Set(), cutoff = store.businessDate?.() || today();
    // Resolve once per bill, including unpaid receipts with no payment row yet.
    const materialIssues = new Map();
    for (const bill of payables) {
      const issue = store.materialPaymentIssue?.(bill.id);
      if (issue) materialIssues.set(key(bill.id), issue);
    }
    function flag(payment, reason, dateMonths) {
      const payableId = key(payment.payableId);
      const list = byPayable.get(payableId);
      const ap = list?.length === 1 ? list[0] : null;
      pending.set(payment, reason);
      pendingPayables.add(payableId);
      review.push({date:payment.date, dateMonths, payableId, vendor:ap?.vendorName, number:ap?.payableNo || ap?.sourceNo || '應付單待確認', reason});
    }
    function accept(row) {
      rows.push(row);
      if (!months.has(row.payableId)) months.set(row.payableId, new Set());
      months.get(row.payableId).add(monthOf(row.date));
    }
    for (const payment of formal) {
      const id = key(payment.id), payableId = key(payment.payableId), ref = key(payment.bankTransactionId);
      const amount = Math.max(0, store.num(payment.amount));
      // Keep all candidate dates, even for rejected links. A conflict can span months.
      const linked = new Set([...(byDebit.get(ref) || []), ...(bySource.get(id) || []), ...(byAlias.get(id) || [])]);
      debits.set(payment, linked);
      if (byPayable.get(payableId)?.length !== 1 || byPayment.get(id)?.length !== 1) {
        flag(payment, '付款或應付單編號缺漏、重複');
        continue;
      }
      const ap = byPayable.get(payableId)[0];
      if (/payroll|salary/i.test(ap.sourceType || '')) continue;
      const [debit] = linked;
      const uniqueDebit = linked.size === 1 && byDebit.get(key(debit.id))?.length === 1
        && (claims.get(key(debit.id)) || []).every(p => p === payment)
        && [key(debit.sourceId), key(debit.paymentId)].every(ref => !ref || ref === id);
      const mismatch = uniqueDebit && (payment.date ?? '') !== (debit.date ?? '');
      const dateIssue = mismatch ? '付款日期與銀行流水日期不一致（銀行日期：' + (debit.date || '缺漏') + '）'
        : paymentDateIssue(payment.date, cutoff);
      if (dateIssue) {
        if (mismatch) {
          dateConflicts.add(payableId);
          // Keep the original payment month searchable without counting disputed principal.
          if (!paymentDateIssue(payment.date, cutoff)) {
            if (!months.has(payableId)) months.set(payableId, new Set());
            months.get(payableId).add(monthOf(payment.date));
          }
        }
        if (mismatch || !dateIssues.has(payableId)) dateIssues.set(payableId, dateIssue);
        const dates = [payment.date, uniqueDebit && debit.date];
        flag(payment, dateIssue, dates.map(monthOf).filter(m => /^\d{4}-(0[1-9]|1[0-2])$/.test(m)));
        continue;
      }
      if (materialIssues.has(payableId)) {
        flag(payment, materialIssues.get(payableId));
        continue;
      }
      // Preserve older standalone payments with no bank reference in either direction.
      if (ref || linked.size) {
        const [tx] = linked;
        const tid = key(tx?.id);
        if (linked.size !== 1 || byDebit.get(tid)?.length !== 1 || (ref && tid !== ref)) {
          flag(payment, '銀行流水缺漏、重複或對應多筆');
          continue;
        }
        const issue = store.subcontractDebitIssue?.(state, payment, tx) || store.manualDebitIssue?.(state, payment, tx);
        if (issue) {
          flag(payment, issue);
          continue;
        }
        const reverse = [key(tx.sourceId), key(tx.paymentId)].filter(Boolean);
        const claimants = claims.get(tid) || [];
        const shared = claimants.some(other => other !== payment);
        const conflict = reverse.some(value => value !== id)
          || (key(tx.payableId) && key(tx.payableId) !== payableId)
          || [key(tx.vendorId),key(tx.vendor)].some(v => v && key(ap.vendor) && v !== key(ap.vendor))
          || (tx.payableAmount != null && tx.payableAmount !== '' && store.num(tx.payableAmount) !== amount)
          || (tx.sourceType && !['payable-payment','payable_payment','payment'].includes(tx.sourceType))
          || otherClaims.has(tid) || claimants.some(other => other.legacy === true || /^legacy-/i.test(key(other.id)));
        if (conflict || (shared && !reverse.length)) {
          flag(payment, conflict ? '銀行流水與付款來源不符' : '共用銀行流水，無法確認付款歸屬');
          continue;
        }
      }
      if (amount > 0) accept({id:payment.id,date:payment.date,payableId,amount,kind:'正式付款'});
    }
    // Legacy tax payments use the historical bank date and net amount. Never pick
    // the first statement when more than one matches the same historical debit.
    const history = [];
    for (const ap of payables) {
      const payableId = key(ap.id);
      if (!payableId || formalPayables.has(payableId)) continue;
      const truth = historicalTaxPaymentTruth(ap, state);
      if (truth?.verified) history.push({payableId, id:key(truth.bankTransaction.id), date:truth.bankDate, truth});
    }
    const histories = index(history, 'id');
    for (const item of history) {
      const {payableId, id, date, truth} = item;
      if (byPayable.get(payableId)?.length !== 1 || byDebit.get(id)?.length !== 1 ||
          histories.get(id)?.length !== 1 || otherClaims.has(id) || byPayment.has(key(truth.bankTransaction.paymentId))) {
        flag(item, '歷史銀行流水無法唯一核對');
        continue;
      }
      materialIssues.delete(payableId);
      historical.set(payableId, truth);
      accept({id,date,payableId,amount:truth.netAmount,kind:'已核對歷史付款'});
    }
    for (const id of materialIssues.keys()) pendingPayables.add(id);
    return {rows, review, months, historical, pending, pendingPayables, debits, materialIssues, dateIssues, dateConflicts};
  }

  function paymentReviewMarkup(entries) {
    if (!entries.length) return '';
    const lines = entries.map(row => [row.date || '日期待確認', row.vendor, row.number, row.reason].filter(Boolean).join(' · ')).sort();
    return `<details class="payable-account-warning" data-payment-review style="overflow-wrap:anywhere">
      <summary style="cursor:pointer"><strong>付款待核對 · ${lines.length} 筆</strong>（未計入付款本金）</summary>
      <p>日期不一致時兩個月份均提醒，無法判定月份時持續提醒。請核對原單與銀行流水，原單累計金額維持不變。</p>
      <ul>${lines.map(line => `<li>${esc(line)}</li>`).join('')}</ul></details>`;
  }
  function monthlyPaidPrincipal(state, month, payments = kpiMonthlyPaymentRows(state, month)) {
    return payments.reduce((sum, payment) => sum + payment.amount, 0);
  }
  function allRows(state = store.getState(), attribution = paymentAttribution(state)) {
    return state.payables.filter((row) => !/payroll|salary/i.test(row.sourceType || ''))
      .map((row) => {
        const id = String(row.id || '').trim();
        const view = payableView(row, state, attribution.materialIssues.get(id) || '');
        const issue = attribution.dateIssues.get(id);
        if (!issue) return view;
        // A matched historical pair may still be corrected. Never re-enable
        // actions already blocked by an ownership or bank conflict.
        const allowDateCorrection = !view.materialIssue && !attribution.dateConflicts.has(id);
        return {...view, allowDateCorrection, reviewMonths:attribution.months.get(id), materialIssue:[issue,view.materialIssue].filter(Boolean).join('。'),
          status:'付款待核對', baseStatus:'付款待核對'};
      });
  }
  function linkedMaterialLines(payable, state) {
    const usageIds = new Set((payable.usageIds || []).map(String));
    const usages = (state.materialUsages || []).filter((row) => usageIds.has(String(row.id)));
    const usageLines = usages.map((usage) => {
      const material = state.materials.find((row) => row.id === usage.material) || {};
      const project = state.projects.find((row) => row.id === usage.project) || {};
      const quantity = store.num(usage.quantity ?? usage.qty);
      const unitPrice = store.num(usage.unitPrice ?? usage.price ?? material.unitPrice);
      return {
        id: usage.id,
        projectId: usage.project || '',
        projectName: usage.projectName || project.name || '未指定案場',
        materialName: usage.materialName || material.name || '未命名材料',
        model: usage.model || usage.spec || material.model || '',
        unit: usage.unit || material.unit || '—',
        quantity,
        unitPrice,
        amount: usage.amount === undefined ? quantity * unitPrice : store.num(usage.amount),
        date: usage.date || '',
        source: payableBlockerLabel({key:'materialUsages'}),
        note: usage.note || ''
      };
    });
    const receiptLines = (state.inventoryReceipts || []).filter((row) => row.payableId === payable.id).map((receipt) => {
      const material = state.materials.find((row) => row.id === receipt.material) || {};
      const project = state.projects.find((row) => row.id === receipt.project) || {};
      const quantity = store.num(receipt.quantity ?? receipt.qty);
      const unitPrice = store.num(receipt.unitPrice ?? receipt.price ?? material.unitPrice);
      return {
        id: receipt.id,
        projectId: receipt.project || '',
        projectName: receipt.projectName || project.name || '庫存採購',
        materialName: receipt.materialName || material.name || '未命名材料',
        model: receipt.model || receipt.spec || material.model || '',
        unit: receipt.unit || material.unit || '—',
        quantity,
        unitPrice,
        amount: receipt.amount === undefined ? quantity * unitPrice : store.num(receipt.amount),
        date: receipt.date || '',
        source: payableBlockerLabel({key:'inventoryReceipts'}),
        note: receipt.note || ''
      };
    });
    return [...usageLines, ...receiptLines];
  }
  function projectLabel(payable, state) {
    const materialLines = linkedMaterialLines(payable, state);
    const names = [...new Set(materialLines.map((line) => line.projectName).filter((name) => name && name !== '未指定案場'))];
    if (names.length > 1) return `${names.length} 個案場`;
    if (names.length === 1) return names[0];
    return payable.projectName || state.projects.find((row) => row.id === payable.project)?.name || '—';
  }
  function filteredRows(state = store.getState(), payments, bills = allRows(state)) {
    // Deduplicate across the full ledger before applying vendor, project and search filters.
    const principal = new Map();
    if (filters.paymentMonth) {
      for (const {payableId, amount} of payments || kpiMonthlyPaymentRows(state, filters.paymentMonth)) {
        principal.set(payableId, (principal.get(payableId) || 0) + amount);
      }
    }
    const query = filters.query.trim().toLocaleLowerCase('zh-Hant');
    return bills.filter((row) => {
      if (filters.paymentMonth && !principal.has(String(row.id)) && !row.reviewMonths?.has(filters.paymentMonth)) return false;
      const materialLines = linkedMaterialLines(row, state);
      const relatedProjects = new Set(materialLines.map((line) => line.projectId).filter(Boolean));
      const projectMatch = !filters.project || row.project === filters.project || relatedProjects.has(filters.project);
      const searchableDetails = materialLines.map((line) => `${line.projectName} ${line.materialName} ${line.model}`).join(' ');
      return (!filters.month || monthOf(row.date) === filters.month)
        && (!filters.vendor || row.vendor === filters.vendor)
        && projectMatch
        && (!filters.category || row.category === filters.category)
        && (!filters.status || row.baseStatus === filters.status)
        && (!query || `${row.payableNo} ${row.vendorName} ${projectLabel(row,state)} ${row.category} ${row.item} ${row.note || ''} ${searchableDetails}`.toLocaleLowerCase('zh-Hant').includes(query));
    }).map((row) => filters.paymentMonth ? {...row, selectedPaid:principal.get(String(row.id))} : row)
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  }
  function buildSourcePresentation(payable, state) {
    if (!materialSource(payable)) return {kind:'expense',lines:[{date:payable.date || '—',projectName:payable.projectName || state.projects.find((row) => row.id === payable.project)?.name || '—',source:payable.category || payable.sourceNo || '其他',item:payable.item || payable.description || payable.sourceNo || '—',amount:payable.amount,note:payable.note || '—'}]};
    const lines = linkedMaterialLines(payable, state);
    const groups = new Map();
    lines.forEach((line) => {
      const key = line.projectId || line.projectName || 'unassigned';
      if (!groups.has(key)) groups.set(key, {name:line.projectName,lines:[]});
      groups.get(key).lines.push(line);
    });
    const sourceTotal = lines.reduce((sum, line) => sum + store.num(line.amount), 0);
    const expectedNet = payable.sourceType === 'material-monthly' ? payable.settlementNetAmount : payable.amount;
    const matches = Math.abs(sourceTotal - store.num(expectedNet)) < 0.5;
    return {kind:'material',lines,groups:[...groups.values()].map((group) => ({...group,subtotal:group.lines.reduce((sum, line) => sum + store.num(line.amount), 0)})),sourceTotal,matches,emptyNote:payable.note || payable.sourceNo || '僅保留應付彙總資料'};
  }
  function sourceDetailsMarkup(source, payable) {
    const isInventory=['inventory-receipt','material-monthly'].includes(payable.sourceType),heading=isInventory?'材料入庫明細':'材料使用明細';
    if (source.kind === 'expense') {
      const line=source.lines[0];
      return `<section class="payable-source-section"><header><div><h3>費用明細</h3><p>直接顯示此筆應付既有來源</p></div></header><div class="payable-detail-scroll"><table class="payable-expense-table"><thead><tr><th>日期</th><th>案場</th><th>類別／來源</th><th>項目／說明</th><th class="num">金額</th><th>備註</th></tr></thead><tbody><tr><td>${esc(line.date)}</td><td>${esc(line.projectName)}</td><td>${esc(line.source)}</td><td>${esc(line.item)}</td><td class="num"><b>${money(line.amount)}</b></td><td>${esc(line.note)}</td></tr></tbody></table></div></section>`;
    }
    if (!source.lines.length) return `<section class="payable-source-section"><header><div><h3>${heading}</h3><p>直接讀取既有材料來源</p></div></header><div class="payable-source-empty"><b>現有資料未保存可展開的逐筆材料明細</b><span>${esc(source.emptyNote)}</span></div></section>`;
    return `<section class="payable-source-section"><header><div><h3>${heading}</h3><p>${isInventory?'採購入庫':source.groups.length+' 個案場'}・${source.lines.length} 筆材料來源</p></div></header><div class="payable-material-groups">${source.groups.map((group) => `<article class="payable-material-group"><div class="payable-material-group-head"><b>${esc(group.name)}</b><span>${isInventory?'採購小計':'案場小計'} ${money(group.subtotal)}</span></div><div class="payable-detail-scroll"><table class="payable-source-table"><thead><tr><th>案場</th><th>材料名稱</th><th>規格／型號</th><th>單位</th><th class="num">數量</th><th class="num">單價</th><th class="num">小計</th><th>${isInventory?'入庫日期':'使用／紀錄日期'}</th></tr></thead><tbody>${group.lines.map((line) => `<tr><td>${esc(line.projectName)}</td><td><b>${esc(line.materialName)}</b></td><td>${esc(line.model || '—')}</td><td>${esc(line.unit)}</td><td class="num">${line.quantity}</td><td class="num">${unitMoney(line.unitPrice)}</td><td class="num"><b>${money(line.amount)}</b></td><td>${esc(line.date || '—')}</td></tr>`).join('')}</tbody></table></div></article>`).join('')}</div><div class="payable-source-total ${source.matches ? 'is-matched' : 'is-mismatch'}"><span>材料應付合計</span><strong>${money(source.sourceTotal)}</strong><small>${source.matches ? (payable.sourceType==='material-monthly'?'與月結未稅金額一致':'與應付金額一致') : `應付帳款金額 ${money(payable.amount)}，現有來源資料有差異`}</small></div></section>`;
  }
  function verifiedHistoricalPaymentMarkup(payable, truth) {
    return `<section class="payable-payment-section"><header><div><h3>付款紀錄</h3><p>${truth.paymentCount} 次付款（歷史資料已核對）</p></div></header><div class="payable-history-scroll"><table class="payable-detail-table payable-tax-payment-table"><thead><tr><th>付款日期</th><th class="num">未稅沖帳</th><th class="num">進項稅額</th><th class="num">銀行實際付款</th><th>銀行帳戶</th><th>付款狀態</th><th>備註</th></tr></thead><tbody><tr><td>${esc(truth.bankDate || '—')}</td><td class="num">${money(truth.netAmount)}</td><td class="num">${money(truth.taxAmount)}</td><td class="num"><b>${money(truth.bankAmount)}</b></td><td>${esc(truth.bankName)}</td><td><span class="commission-status settled">已完成</span></td><td>歷史付款資料，材料、發票與銀行金額已完整核對</td></tr></tbody></table></div></section>`;
  }
  function buildPaymentPresentation(payable, state, taxPayment, pending) {
    if (taxPayment?.verified) return {kind:'historical',count:taxPayment.paymentCount,rows:[{id:'',date:taxPayment.bankDate || '—',amount:taxPayment.netAmount,taxAmount:taxPayment.taxAmount,actualDebit:taxPayment.bankAmount,bankName:taxPayment.bankName,status:'已完成',note:'歷史付款資料，材料、發票與銀行金額已完整核對',editable:false,deletable:false}]};
    const rows=state.payments.filter((row) => row.payableId === payable.id).sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))).map((payment) => {
      const bank=state.banks.find((item) => item.id === payment.bankId);
      const editable = !payment.legacy && (!payable.materialIssue || payable.allowDateCorrection === true);
      const deletable = editable && !paymentDateIssue(payment.date);
      return {id:payment.id,needsReview:pending.has(payment),date:payment.date || '—',amount:payment.amount,bankName:bank?.name || bank?.bank || bank?.account || '—',method:payment.paymentMethod || '銀行轉帳',fee:payment.fee,actualDebit:payment.actualDebit ?? payment.amount,note:payment.note || '—',editable,deletable};
    });
    return {kind:'standard',count:rows.length,rows};
  }
  function paymentHistoryMarkup(payable, payments) {
    if (payments.kind==='historical') return verifiedHistoricalPaymentMarkup(payable, {...payments.rows[0],verified:true,paymentCount:payments.count,bankDate:payments.rows[0].date,netAmount:payments.rows[0].amount,bankAmount:payments.rows[0].actualDebit});
    return `<section class="payable-payment-section"><header><div><h3>付款紀錄</h3><p>${payments.count ? `${payments.count} 次付款` : '尚未付款'}</p></div></header>${payments.count ? `<div class="payable-history-scroll"><table class="payable-detail-table"><thead><tr><th>付款日期</th><th class="num">本次付款</th><th>銀行帳戶</th><th>付款方式</th><th class="num">手續費</th><th class="num">實際扣款</th><th>備註</th><th>操作</th></tr></thead><tbody>${payments.rows.map((payment) => `<tr><td>${esc(payment.date)}${payment.needsReview?' · 待核對':''}</td><td class="num">${money(payment.amount)}</td><td>${esc(payment.bankName)}</td><td>${esc(payment.method)}</td><td class="num">${money(payment.fee)}</td><td class="num">${money(payment.actualDebit)}</td><td>${esc(payment.note)}</td><td>${payment.editable?`<button class="commission-link" type="button" data-edit-payment="${esc(payment.id)}">編輯</button>${payment.deletable?`<button class="commission-link" type="button" data-delete-payment="${esc(payment.id)}">刪除</button>`:''}`:'—'}</td></tr>`).join('')}</tbody></table></div>` : `<div class="payable-empty-state"><span>尚無付款紀錄</span>${payable.canPay ? `<button class="commission-secondary compact" type="button" data-empty-pay="${esc(payable.id)}">＋ 新增付款</button>` : ''}</div>`}</section>`;
  }
  function taxPaymentDetailsMarkup(payable, truth) {
    if (!truth?.verified) return '';
    return `<section class="payable-tax-payment-section"><header><div><h3>實際付款資訊</h3><p>${esc(truth.sourceLabel)}；未稅應付與含稅銀行付款分開呈現</p></div></header><div class="payable-tax-payment-groups"><article><h4>應付資訊</h4><dl><div><dt>材料未稅</dt><dd>${money(truth.netAmount)}</dd></div><div><dt>稅額</dt><dd>${money(truth.taxAmount)}</dd></div><div><dt>含稅總額</dt><dd>${money(truth.grossAmount)}</dd></div><div><dt>付款狀態</dt><dd>已付清</dd></div></dl></article><article><h4>發票</h4><dl><div><dt>發票號碼</dt><dd>${esc(truth.invoiceNumber)}</dd></div><div><dt>未稅</dt><dd>${money(truth.netAmount)}</dd></div><div><dt>稅額</dt><dd>${money(truth.taxAmount)}</dd></div><div><dt>含稅</dt><dd>${money(truth.grossAmount)}</dd></div></dl></article><article><h4>銀行付款</h4><dl><div><dt>實際付款</dt><dd>${money(truth.bankAmount)}</dd></div><div><dt>銀行交易日期</dt><dd>${esc(truth.bankDate)}</dd></div><div><dt>付款銀行</dt><dd>${esc(truth.bankName)}</dd></div><div><dt>付款狀態</dt><dd>已完成</dd></div></dl></article></div><p class="payable-tax-history-note">此筆為歷史付款資料，原始舊應付關聯已不存在，但目前材料、發票與銀行付款可完整核對。</p></section>`;
  }
  function buildPayablePresentation(payable, state, attribution = paymentAttribution(state)) {
    const id = String(payable.id || '').trim();
    const taxPayment = attribution.historical.get(id), source = buildSourcePresentation(payable,state);
    // Resolve before the presentation replaces project IDs with labels.
    if (isSubcontract(payable) && payable.sourceType !== 'project-cost')
      source.costReview = reviewCosts(state,{kind:'manual',values:payable});
    const payments = buildPaymentPresentation(payable,state,taxPayment,attribution.pending);
    const paymentMonths = [...(attribution.months.get(id) || [])].sort();
    const projectNames=source.kind==='material'?[...new Set(source.lines.map((line)=>line.projectName).filter((name)=>name&&name!=='未指定案場'))]:[];
    const project=projectNames.length>1?`${projectNames.length} 個案場`:projectNames[0]||payable.projectName||state.projects.find((row)=>row.id===payable.project)?.name||'—';
    return {...payable,project,sourceLabel:payable.sourceNo||payable.item||payable.category,sourceTypeLabel:payableSourceLabel(payable.sourceType),paymentMonths,needsReview:attribution.pendingPayables.has(id),taxPayment,source,payments,canPay:!payable.materialIssue && payable.outstanding>0 && (payable.sourceType!=='material-monthly'||payable.settlementStatus==='closed')};
  }
  function materialReviewNotice(model) {
    return model.materialIssue
      ? `<p class="payable-account-warning" role="status" data-material-payment-review>${esc(model.materialIssue)}。${model.allowDateCorrection ? '請核對原單與銀行日期後再更正，異常付款未計入已付本金。' : '核對前僅供查閱。'}</p>`
      : '';
  }
  function detailMarkup(model) {
    return `<tr class="payable-history-row" data-payment-detail="${esc(model.id)}"><td colspan="9"><div class="payable-expanded-content">${materialReviewNotice(model)}${taxPaymentDetailsMarkup(model,model.taxPayment)}${sourceDetailsMarkup(model.source,model)}${savedCostReview(model.source)}${paymentHistoryMarkup(model,model.payments)}</div></td></tr>`;
  }
  function toggleDetail(id, model, displayed=store.getState()) {
    const main = $(`[data-expand-payable="${CSS.escape(id)}"]`);
    if (!main) {
      const card = $(`[data-mobile-payable="${CSS.escape(id)}"]`);
      if (!card) return;
      const region = card.closest('[data-vendor-region]');
      if (region?.hidden) setVendorExpanded(region.dataset.vendorRegion, true);
      setAccountHistoryExpanded(card, $('.mobile-payable-detail',card).hidden);
      return;
    }
    let detail = main.nextElementSibling?.matches('[data-payment-detail]') ? main.nextElementSibling : null;
    const expanded = !main.classList.contains('is-expanded');
    if (expanded && !detail) {
      main.insertAdjacentHTML('afterend', detailMarkup(model));
      detail = main.nextElementSibling;
      $('[data-empty-pay]', detail)?.addEventListener('click', (event) => { event.stopPropagation(); openPayment(id); });
      $$('[data-edit-payment]',detail).forEach((button)=>button.addEventListener('click',(event)=>{event.stopPropagation();openEditPayment(button.dataset.editPayment)}));
      $$('[data-delete-payment]',detail).forEach((button)=>button.addEventListener('click',(event)=>{event.stopPropagation();deletePaymentAction(button.dataset.deletePayment,id,true,displayed)}));
    }
    if (detail) detail.hidden = !expanded;
    main.classList.toggle('is-expanded', expanded);
    main.setAttribute('aria-expanded', String(expanded));
    const button = $('[data-expand-button]', main);
    if (button) {
      button.setAttribute('aria-expanded', String(expanded));
      button.setAttribute('aria-label', `${expanded ? '收合' : '展開'}應付明細`);
      $('span', button).textContent = expanded ? '⌃' : '⌄';
    }
    requestAnimationFrame(scheduleStickyScrollbar);
  }
  async function deletePaymentAction(paymentId, payableId, reopenDesktopDetail=true, displayed) {
    const data=store.getState(), bill=data.payables.find(row=>String(row.id)===String(payableId));
    const issue=store.materialPaymentIssue?.(payableId) || store.manualPaymentIssue?.(payableId) || (bill && store.subcontractLedgerIssue?.(data,bill));
    if(issue){window.KushePhase1.toast(issue);return}
    try{
      const preview=store.reversalReview('deletePayablePayment',paymentId,displayed);
      if(!window.confirm(preview.message))return;
      await store.deletePayablePayment(paymentId,{expectedReversalSnapshot:preview.snapshot});render();if(reopenDesktopDetail)setTimeout(()=>{const state=store.getState(),view=allRows().find((row)=>row.id===payableId);if(view)toggleDetail(payableId,buildPayablePresentation(view,state))},0);window.KushePhase1.toast('付款已刪除，銀行扣款已沖回')}
    catch(error){window.KushePhase1.toast(error.message||String(error))}
  }
  function openPayableTestCleanup(id) {
    let target, preview;
    try {
      target = payableActionTarget(id);
      preview = store.materialPayableTestCleanupPreview(target.id);
      assertPayablePreviewTarget(preview, target);
    }
    catch (error) { window.KushePhase1.toast(error.message || String(error)); return; }
    if (preview.allowed !== true) {
      const reason = preview.blockers.map((row) => row.message).join(' ');
      window.KushePhase1.toast(reason || '此組資料不可安全清理');
      return;
    }
    closeModal();
    const overlay = document.createElement('div');
    const invoiceRows = preview.invoices.map((row) => `<tr><td>${esc(row.invoiceNo || row.id || '—')}</td><td>${esc(row.date || '—')}</td><td>${esc(row.status === 'issued' ? '已開發票' : row.status === 'void' ? '已作廢' : '待開發票')}</td><td class="num">${money(row.amount)}</td></tr>`).join('');
    const usageRows = preview.materialUsages.map((row) => `<tr><td>${esc(row.date || '—')}</td><td>${esc(row.projectName || preview.projectName || '—')}</td><td>${esc(row.materialName || '—')}</td><td class="num">${money(row.amount)}</td></tr>`).join('');
    overlay.className = 'erp-detail-overlay';
    lockPayableModalTarget(overlay, target);
    overlay.innerHTML = `<section class="erp-detail-card payable-test-cleanup-modal" role="dialog" aria-modal="true" aria-labelledby="payableTestCleanupTitle"><header><div><span>受控測試資料清理</span><h2 id="payableTestCleanupTitle">材料 → 應付 → 進項發票</h2><p>${esc(preview.payableNo || '—')}</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><form id="payableTestCleanupForm" class="payable-test-cleanup-form"><div class="erp-detail-body"><div class="billing-detail-summary payable-test-cleanup-summary"><span>應付編號<b>${esc(preview.payableNo || '—')}</b></span><span>廠商／收款人<b>${esc(preview.vendorName || '—')}</b></span><span>案場<b>${esc(preview.projectName || '—')}</b></span><span>帳務來源<b>${esc(payableSourceLabel(preview.sourceType))}</b></span><span>應付金額<b>${money(preview.amount)}</b></span><span>已付金額<b>${money(preview.paid)}</b></span><span>付款紀錄數<b>${preview.paymentCount}</b></span><span>銀行交易紀錄數<b>${preview.bankTransactionCount}</b></span></div><section class="payable-test-cleanup-warning"><strong>此功能只適用於人工確認的測試資料。</strong><span>正式帳務與正式發票不得使用。系統只確認資料鏈符合安全清理條件，不會自行判定資料是否為測試資料。</span></section><section class="payable-test-chain"><h3>進項發票 <small>${preview.invoiceRecordCount} 筆</small></h3><div class="payable-test-chain-scroll"><table><thead><tr><th>發票號碼</th><th>日期</th><th>狀態</th><th class="num">金額</th></tr></thead><tbody>${invoiceRows}</tbody></table></div><h3>應付帳款 <small>1 筆</small></h3><div class="payable-test-chain-single"><span>${esc(preview.payableNo || '—')}</span><b>${esc(preview.vendorName || '—')}</b><em>${money(preview.amount)}</em></div><h3>材料使用紀錄 <small>${preview.materialUsageCount} 筆</small></h3><div class="payable-test-chain-scroll"><table><thead><tr><th>日期</th><th>案場</th><th>材料</th><th class="num">金額</th></tr></thead><tbody>${usageRows}</tbody></table></div></section><div class="payable-test-cleanup-confirm"><label><input type="checkbox" name="confirmed" required><span>我確認此整組資料為測試資料</span></label><label><span>清理原因（必填）</span><textarea name="reason" rows="3" maxlength="300" required placeholder="請輸入人工判定為測試資料的原因"></textarea></label></div></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-secondary danger">確認清理整組測試資料</button></footer></form></section>`;
    document.body.appendChild(overlay);
    $$('[data-close-detail]', overlay).forEach((button) => { button.onclick = closeModal; });
    overlay.onclick = (event) => { if (event.target === overlay) closeModal(); };
    $('#payableTestCleanupForm', overlay).onsubmit = async (event) => {
      event.preventDefault();
      const form = event.currentTarget, values = new FormData(form), confirmed = $('[name="confirmed"]', form).checked, reason = String(values.get('reason') || '').trim(), submitButton = $('button[type="submit"]', form);
      if (!confirmed) { window.KushePhase1.toast('請先確認整組資料為測試資料'); return; }
      if (!reason) { window.KushePhase1.toast('請輸入測試資料清理原因'); return; }
      if (!window.confirm(`最後確認清理「${preview.payableNo || preview.vendorName || '此組資料'}」的進項發票、材料使用與應付帳款？正式帳務不得使用，且此操作無法復原。`)) return;
      submitButton.disabled = true;
      try {
        assertPayableModalTarget(overlay, target);
        await store.cleanupMaterialPayableTestData(target.id, {confirmed:true,reason});
        closeModal();
        render();
        window.KushePhase1.toast('已安全清理材料測試資料鏈');
      } catch (error) {
        window.KushePhase1.toast(error.message || String(error));
        submitButton.disabled = false;
      }
    };
  }
  function openMergedPayableRepair(id) {
    let target, preview;
    try {
      target = payableActionTarget(id);
      preview = store.mergedPayableRepairPreview(target.id);
      assertPayablePreviewTarget(preview, target, 'duplicatePayableId', 'duplicatePayable');
    }
    catch (error) { window.KushePhase1.toast(error.message || String(error)); return; }
    if (preview.allowed !== true) {
      window.KushePhase1.toast(preview.blockers.map((row) => row.message).join(' ') || '此筆歷史帳務不可安全修復');
      return;
    }
    closeModal();
    const overlay = document.createElement('div');
    const paymentRows = preview.truePayments.map((row) => `<tr><td>${esc(row.date || '—')}</td><td class="num">${money(row.amount)}</td><td class="num">${money(row.fee)}</td><td class="num">${money(row.bankTransaction?.amount ?? row.actualDebit)}</td><td>${esc(row.bankName || '—')}</td><td>${esc(row.paymentMethod || '—')}</td></tr>`).join('');
    const materialRows = preview.materialUsages.map((row) => `<tr><td>${esc(row.materialName || '—')}</td><td>${esc(row.projectName || '—')}</td><td class="num">${money(row.amount)}</td></tr>`).join('');
    const merged = preview.mergedPayable, duplicate = preview.duplicatePayable, invoice = preview.testInvoice;
    overlay.className = 'erp-detail-overlay';
    lockPayableModalTarget(overlay, target);
    overlay.innerHTML = `<section class="erp-detail-card payable-merged-repair-modal" role="dialog" aria-modal="true" aria-labelledby="payableMergedRepairTitle">
      <header><div><span>受控歷史帳務整理</span><h2 id="payableMergedRepairTitle">歷史合併帳務修復</h2><p>${esc(target.payableNo)}</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header>
      <form id="payableMergedRepairForm" class="payable-test-cleanup-form"><div class="erp-detail-body">
        <section class="payable-merged-repair-notice"><strong>本次只整理帳務關聯，不會改變付款金額或銀行餘額。</strong><span>系統已逐筆核對真正付款、銀行交易、材料來源與歷史彙總；執行前仍需人工確認舊帳及進項發票為測試／歷史殘留資料。</span></section>
        <section class="payable-repair-section"><h3>目前操作的舊帳</h3><div class="billing-detail-summary payable-test-cleanup-summary"><span>應付編號<b>${esc(duplicate.payableNo || '—')}</b></span><span>廠商<b>${esc(duplicate.vendorName || '—')}</b></span><span>應付金額<b>${money(duplicate.amount)}</b></span><span>已付款<b>${money(duplicate.paid)}</b></span></div></section>
        <section class="payable-repair-section"><h3>將保留的正確合併帳款</h3><div class="billing-detail-summary payable-test-cleanup-summary"><span>應付編號<b>${esc(merged.payableNo || '—')}</b></span><span>廠商<b>${esc(merged.vendorName || '—')}</b></span><span>應付金額<b>${money(merged.amount)}</b></span><span>已付款<b>${money(preview.truePaymentTotal)}</b></span><span>手續費<b>${money(preview.trueFeeTotal)}</b></span><span>未付款<b>${money(Math.max(0, merged.amount - preview.truePaymentTotal))}</b></span></div></section>
        <section class="payable-repair-section"><h3>真正付款 <small>${preview.truePayments.length} 筆</small></h3><div class="payable-test-chain-scroll"><table><thead><tr><th>付款日期</th><th class="num">付款金額</th><th class="num">手續費</th><th class="num">銀行實際扣款</th><th>付款銀行</th><th>付款方式</th></tr></thead><tbody>${paymentRows}</tbody><tfoot><tr><th>合計</th><th class="num">${money(preview.truePaymentTotal)}</th><th class="num">${money(preview.trueFeeTotal)}</th><th class="num">${money(preview.bankActualDebitTotal)}</th><th colspan="2"></th></tr></tfoot></table></div></section>
        <section class="payable-repair-section"><h3>銀行影響</h3><div class="payable-bank-impact"><span>目前銀行實際支出<b>${money(preview.bankActualDebitTotal)}</b></span><span>修復後銀行實際支出<b>${money(preview.bankActualDebitTotal)}</b></span><span>差額<b>${money(0)}</b></span></div></section>
        <section class="payable-repair-section"><h3>保留的材料來源 <small>${preview.materialUsages.length} 筆</small></h3><div class="payable-test-chain-scroll"><table><thead><tr><th>材料名稱</th><th>案場</th><th class="num">材料金額</th></tr></thead><tbody>${materialRows}</tbody><tfoot><tr><th colspan="2">合計</th><th class="num">${money(preview.materialTotal)}</th></tr></tfoot></table></div></section>
        <section class="payable-repair-section is-removal"><h3>將清理的舊資料</h3><div class="payable-repair-removals"><span>重複舊應付<b>${esc(duplicate.payableNo || '—')}｜${money(duplicate.amount)}</b></span><span>測試進項發票<b>${esc(invoice?.invoiceNo || '—')}｜${money(invoice?.amount)}</b></span><span>歷史彙總顯示<b>${money(preview.legacySummary?.amount)}（無獨立銀行交易）</b></span></div></section>
        <details class="payable-diagnostic-technical"><summary>技術資訊</summary><dl><div><dt>保留的應付資料 ID</dt><dd>${esc(merged.id)}</dd></div><div><dt>清理的應付資料 ID</dt><dd>${esc(duplicate.id)}</dd></div><div><dt>歷史彙總 ID</dt><dd>${esc(preview.legacySummary?.id || '—')}</dd></div><div><dt>進項發票 ID</dt><dd>${esc(invoice?.id || '—')}</dd></div></dl></details>
        <div class="payable-test-cleanup-confirm"><label><input type="checkbox" name="confirmed" required><span>我確認上述舊帳與發票為測試／歷史殘留資料</span></label><label><span>修復原因（必填）</span><textarea name="reason" rows="3" maxlength="300" required placeholder="請輸入人工確認與本次關聯整理原因"></textarea></label></div>
      </div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-secondary danger">確認整理歷史帳務關聯</button></footer></form>
    </section>`;
    document.body.appendChild(overlay);
    $$('[data-close-detail]', overlay).forEach((button) => { button.onclick = closeModal; });
    overlay.onclick = (event) => { if (event.target === overlay) closeModal(); };
    $('#payableMergedRepairForm', overlay).onsubmit = async (event) => {
      event.preventDefault();
      const form = event.currentTarget, values = new FormData(form), confirmed = $('[name="confirmed"]', form).checked, reason = String(values.get('reason') || '').trim(), submitButton = $('button[type="submit"]', form);
      if (!confirmed) { window.KushePhase1.toast('請先確認舊帳與發票為測試／歷史殘留資料'); return; }
      if (!reason) { window.KushePhase1.toast('請輸入歷史帳務修復原因'); return; }
      if (!window.confirm(`最後確認整理「${merged.payableNo || '此筆合併應付'}」的付款、銀行與材料歸屬，並清理「${duplicate.payableNo || '舊帳'}」及其唯一測試進項發票？本次不會改變任何金額。`)) return;
      submitButton.disabled = true;
      try {
        assertPayableModalTarget(overlay, target);
        await store.repairMergedPayableHistory(target.id, {confirmed:true,reason});
        closeModal();
        render();
        window.KushePhase1.toast('已完成歷史合併帳務關聯整理');
      } catch (error) {
        window.KushePhase1.toast(error.message || String(error));
        submitButton.disabled = false;
      }
    };
  }
  function openPayableDelete(id) {
    let target, preview;
    try {
      target = payableActionTarget(id);
      preview = store.payableDeletePreview(target.id);
      assertPayablePreviewTarget(preview, target);
    }
    catch (error) { window.KushePhase1.toast(error.message || String(error)); return; }
    let testCleanupPreview = null;
    if (preview.allowed !== true) {
      try {
        testCleanupPreview = store.materialPayableTestCleanupPreview(target.id);
        assertPayablePreviewTarget(testCleanupPreview, target);
      }
      catch (error) { payableTargetError(error); return; }
    }
    const testCleanupAllowed = testCleanupPreview?.allowed === true;
    let mergedRepairPreview = null;
    if (preview.allowed !== true) {
      try {
        mergedRepairPreview = store.mergedPayableRepairPreview(target.id);
        assertPayablePreviewTarget(mergedRepairPreview, target, 'duplicatePayableId', 'duplicatePayable');
      }
      catch (error) { payableTargetError(error); return; }
    }
    const mergedRepairAllowed = mergedRepairPreview?.allowed === true;
    closeModal();
    const overlay = document.createElement('div');
    const sourceLabel = payableSourceLabel(preview.sourceType);
    const blockers = preview.blockers.map((row) => `<li><strong>${esc(payableBlockerLabel(row))}</strong><span>${esc(payableBlockerMessage(row, {sourceType:preview.sourceType,cleanup:false}))}</span></li>`).join('');
    const testCleanupBlocked = preview.allowed !== true && testCleanupPreview && testCleanupPreview.allowed !== true;
    const sharedHasPaid = testCleanupBlocked && (testCleanupPreview.sharedMaterialUsageDetails || []).some((usage) => (usage.otherPayables || []).some((other) => store.num(other.paid) > 0));
    const sharedUsageDetails = testCleanupBlocked ? (testCleanupPreview.sharedMaterialUsageDetails || []).map((usage) => {
      const relatedRows = (usage.otherPayables || []).map((other) => `<tr><td><strong>${esc(other.payableNo || '—')}</strong></td><td>${esc(other.vendorName || '—')}</td><td>${money(other.amount)}</td><td>${money(other.paid)}</td><td>${esc(payableSourceLabel(other.sourceType))}</td><td>${esc(payableReferenceLabel(other.referenceType))}</td></tr>`).join('');
      const technicalRows = (usage.otherPayables || []).map((other) => `<tr><td>${esc(other.payableNo || '—')}</td><td>${esc(other.payableId || '—')}</td><td>${esc(other.sourceType || '—')}</td><td>${esc(other.referenceType || '—')}</td></tr>`).join('');
      return `<article class="payable-shared-usage-detail"><h4>此材料同時出現在其他應付帳款</h4><dl><div><dt>材料名稱</dt><dd>${esc(usage.materialName || '—')}</dd></div><div><dt>案場</dt><dd>${esc(usage.projectName || '—')}</dd></div><div><dt>材料金額</dt><dd>${money(usage.amount)}</dd></div></dl><h4>目前帳款</h4><dl><div><dt>應付編號</dt><dd>${esc(usage.currentPayableNo || '—')}</dd></div></dl><h4>相關的另一筆帳款</h4><div class="payable-shared-usage-scroll"><table><thead><tr><th>應付編號</th><th>廠商</th><th>應付金額</th><th>已付款</th><th>帳務來源</th><th>關聯原因</th></tr></thead><tbody>${relatedRows}</tbody></table></div><details class="payable-diagnostic-technical"><summary>技術資訊</summary><dl><div><dt>材料紀錄 ID</dt><dd>${esc(usage.usageId || '—')}</dd></div><div><dt>應付資料 ID</dt><dd>${esc(usage.currentPayableId || '—')}</dd></div></dl><div class="payable-shared-usage-scroll"><table><thead><tr><th>應付編號</th><th>應付資料 ID</th><th>原始 sourceType</th><th>referenceType</th></tr></thead><tbody>${technicalRows}</tbody></table></div></details></article>`;
    }).join('') : '';
    const testCleanupBlockers = testCleanupBlocked ? testCleanupPreview.blockers.map((row) => `<li><strong>${esc(payableBlockerLabel(row))}</strong><span>${esc(payableBlockerMessage(row, {sourceType:testCleanupPreview.sourceType,cleanup:true,hasPaidShared:sharedHasPaid,invoiceRecordCount:testCleanupPreview.invoiceRecordCount}))}</span>${row.count !== undefined ? `<small>數量：${esc(row.count)}</small>` : ''}${row.key === 'sharedMaterialUsages' ? `${sharedUsageDetails}<p class="payable-shared-usage-warning">請先確認另一筆應付帳款是否也是測試資料。<br>目前不會自動解除或刪除任何關聯。</p>` : ''}</li>`).join('') : '';
    const testCleanupDiagnostic = testCleanupBlocked ? `<section class="payable-test-cleanup-diagnostic" aria-live="polite"><h3>測試資料清理安全檢查</h3><ul>${testCleanupBlockers}</ul><div class="payable-test-cleanup-diagnostic-summary"><span>進項發票紀錄<b>${testCleanupPreview.invoiceRecordCount}</b></span><span>材料使用紀錄<b>${testCleanupPreview.materialUsageCount}</b></span><span>其他應付共用材料<b>${testCleanupPreview.sharedMaterialUsageCount}</b></span><span>材料入庫紀錄<b>${testCleanupPreview.inventoryReceiptCount}</b></span><span>案場成本紀錄<b>${testCleanupPreview.projectCostCount}</b></span><span>其他未確認關聯<b>${testCleanupPreview.unknownRelationCount}</b></span><span>付款紀錄<b>${testCleanupPreview.paymentCount}</b></span><span>銀行交易紀錄<b>${testCleanupPreview.bankTransactionCount}</b></span></div><p>目前尚未通過測試資料安全清理條件，因此清理按鈕不開放。</p></section>` : '';
    overlay.className = 'erp-detail-overlay';
    lockPayableModalTarget(overlay, target);
    overlay.innerHTML = `<section class="erp-detail-card receipt-card payable-delete-modal" role="dialog" aria-modal="true" aria-labelledby="payableDeleteTitle"><header><div><span>應付帳款安全刪除</span><h2 id="payableDeleteTitle">刪除整筆帳務</h2><p>${esc(preview.payableNo || '—')}</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><div class="erp-detail-body"><div class="billing-detail-summary payable-delete-summary"><span>應付編號<b>${esc(preview.payableNo || '—')}</b></span><span>廠商／收款人<b>${esc(preview.vendorName || '—')}</b></span><span>案場<b>${esc(preview.projectName || '—')}</b></span><span>帳務來源<b>${esc(sourceLabel)}</b></span><span>應付金額<b>${money(preview.amount)}</b></span><span>已付金額<b>${money(preview.paid)}</b></span><span>付款紀錄數<b>${preview.paymentCount}</b></span><span>銀行交易紀錄數<b>${preview.bankTransactionCount}</b></span><span>發票狀態<b>${esc(preview.invoiceStatus)}</b></span><span>材料使用／入庫紀錄數<b>${preview.materialUsageCount + preview.inventoryReceiptCount}</b></span><span>案場成本紀錄數<b>${preview.projectCostCount}</b></span><span>其他未確認關聯數<b>${preview.unknownRelationCount}</b></span></div><section class="payable-delete-result ${preview.allowed ? 'is-allowed' : 'is-blocked'}" aria-live="polite"><h3>安全檢查結果</h3>${preview.allowed ? '<p>此筆為未付款手動新增應付，沒有付款、銀行、發票或來源關聯，可安全刪除。</p>' : `<ul>${blockers}</ul>`}${testCleanupAllowed ? '<p class="payable-test-cleanup-available">此筆材料資料鏈通過安全清理條件；僅在人工確認整組皆為測試資料時，才可進入受控清理。</p>' : ''}${mergedRepairAllowed ? '<p class="payable-merged-repair-available">付款、銀行與材料來源已通過歷史合併帳務逐筆核對；人工確認後可只整理關聯並清理舊帳。</p>' : ''}</section>${testCleanupDiagnostic}</div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button>${mergedRepairAllowed ? '<button type="button" class="commission-secondary danger" data-open-merged-payable-repair>歷史合併帳務修復</button>' : ''}${testCleanupAllowed ? '<button type="button" class="commission-secondary danger" data-open-payable-test-cleanup>測試資料安全清理</button>' : ''}${preview.allowed ? '<button type="button" class="commission-secondary danger" data-confirm-payable-delete>確認刪除此筆應付</button>' : ''}</footer></section>`;
    document.body.appendChild(overlay);
    $$('[data-close-detail]', overlay).forEach((button) => { button.onclick = closeModal; });
    overlay.onclick = (event) => { if (event.target === overlay) closeModal(); };
    const confirmButton = $('[data-confirm-payable-delete]', overlay);
    const testCleanupButton = $('[data-open-payable-test-cleanup]', overlay);
    const mergedRepairButton = $('[data-open-merged-payable-repair]', overlay);
    if (mergedRepairButton) mergedRepairButton.onclick = () => {
      try { assertPayableModalTarget(overlay, target); }
      catch (error) { payableTargetError(error); return; }
      openMergedPayableRepair(target.id);
    };
    if (testCleanupButton) testCleanupButton.onclick = () => {
      try { assertPayableModalTarget(overlay, target); }
      catch (error) { payableTargetError(error); return; }
      openPayableTestCleanup(target.id);
    };
    if (confirmButton) confirmButton.onclick = async () => {
      if (!window.confirm(`最後確認刪除未付款手動應付「${preview.payableNo || preview.vendorName || '此筆應付'}」？此操作無法復原。`)) return;
      confirmButton.disabled = true;
      try {
        assertPayableModalTarget(overlay, target);
        await store.deletePayable(target.id);
        closeModal();
        render();
        window.KushePhase1.toast('已安全刪除未付款手動應付帳款');
      } catch (error) {
        window.KushePhase1.toast(error.message || String(error));
        confirmButton.disabled = false;
      }
    };
  }
  function mobileSourceMarkup(model) {
    const source = model.source;
    if (source.kind === 'expense') {
      const line = source.lines[0];
      return `<div class="payable-account-expense"><strong>${esc(line.item)}</strong><span>${esc(line.projectName)} · ${esc(line.source)}</span>${line.note && line.note !== '—' ? `<p>${esc(line.note)}</p>` : ''}</div>${savedCostReview(source)}`;
    }
    if (!source.lines.length) return `<div class="payable-source-empty"><b>現有資料未保存可展開的逐筆材料明細</b><span>${esc(source.emptyNote)}</span></div>`;
    return `<div class="payable-account-lines">${source.lines.map((line) => `<div class="payable-material-line" data-account-source="${esc(line.id)}"><div class="payable-line-description"><strong>${esc(line.materialName)}</strong><span>${esc([line.date, line.projectName, line.model].filter((value) => value && value !== '—').join(' · '))}</span></div><div class="payable-line-value"><small>數量</small><span>${esc(line.quantity)} ${esc(line.unit)}</span></div><div class="payable-line-value"><small>單價</small><span>${unitMoney(line.unitPrice)}</span></div><div class="payable-line-value"><small>小計</small><strong>${money(line.amount)}</strong></div></div>`).join('')}</div>${!source.matches ? `<p class="payable-account-warning">材料來源合計 ${money(source.sourceTotal)}，應付帳款金額 ${money(model.amount)}，現有來源資料有差異。</p>` : ''}`;
  }

  function mobilePaymentMarkup(model) {
    const payments=model.payments;
    if(!payments.count)return `<section class="mobile-detail-stack"><h4>付款紀錄</h4><div class="mobile-detail-item"><span>${model.materialIssue?'找不到對應付款明細':'尚無付款紀錄'}</span></div></section>`;
    return `<section class="mobile-detail-stack"><h4>付款紀錄</h4>${payments.rows.map((payment)=>`<article class="mobile-detail-item"><div class="mobile-detail-item__top"><span>${esc(payment.date)}${payment.needsReview?' · 待核對':''}</span><strong>${money(payment.amount)}</strong></div>${payment.bankName?`<div class="mobile-meta-row"><span>銀行帳戶</span><strong>${esc(payment.bankName)}</strong></div>`:''}${payment.method?`<div class="mobile-meta-row"><span>付款方式</span><strong>${esc(payment.method)}</strong></div>`:''}${payment.fee!==undefined?`<div class="mobile-meta-row"><span>手續費</span><strong>${money(payment.fee)}</strong></div>`:''}<div class="mobile-meta-row"><span>${model.materialIssue?'原紀錄扣款':'實際扣款'}</span><strong>${money(payment.actualDebit)}</strong></div>${payment.note&&payment.note!=='—'?`<p class="mobile-detail-note">${esc(payment.note)}</p>`:''}${payment.editable?`<div class="mobile-action-row"><button type="button" data-mobile-edit-payment="${esc(payment.id)}">編輯</button>${payment.deletable?`<button class="mobile-danger-action" type="button" data-mobile-delete-payment="${esc(payment.id)}" data-payable-id="${esc(model.id)}">刪除</button>`:''}</div>`:''}</article>`).join('')}</section>`;
  }
  function mobilePayableCardMarkup(model, regionSuffix) {
    const regionId = `payable-account-payments-${regionSuffix}`;
    const source = model.source;
    const singleMaterial = source.kind === 'material' && source.lines.length === 1 ? source.lines[0] : null;
    const monthly = model.sourceType === 'material-monthly';
    const openMonth = monthly && model.settlementStatus === 'open';
    const title = monthly ? `${model.settlementMonth} 材料月結` : singleMaterial?.materialName || (source.kind === 'material' ? (source.lines.length ? `${source.lines.length} 項材料彙總` : '材料應付彙總') : source.lines[0]?.item || model.item);
    const caption = [singleMaterial?.date || model.date, model.payableNo, singleMaterial?.projectName || model.project, singleMaterial?.model].filter((value) => value && value !== '—').join(' · ');
    const review = Boolean(model.materialIssue);
    const meta = [[openMonth?'暫計應付（未稅）':'應付金額',money(model.amount)],[review?'原單已付紀錄':'已付金額',money(model.paid)],['未付金額',review?'待核對':money(model.outstanding)],['月結未稅',monthly && !openMonth ? money(model.settlementNetAmount) : ''],['月結稅額（5%）',monthly && !openMonth ? money(model.settlementTaxAmount) : ''],['含稅實付',model.taxPayment?.verified ? money(model.taxPayment.bankAmount) : ''],['應付日期',model.date],['應付單號',model.payableNo],['到期日',model.dueDate],['付款月份',model.paymentMonths.join('、')],['來源類型',model.sourceTypeLabel]].filter(([,value]) => value && value !== '—');
    const sourceMismatch = source.kind === 'material' && source.lines.length && !source.matches;
    return `<tbody class="payable-account-card" data-mobile-payable="${esc(model.id)}"><tr class="payable-account-summary"><td class="payable-account-item"><strong>${esc(title)}</strong><small>${esc(caption)}</small></td><td class="payable-account-quantity" data-column-label="數量">${singleMaterial ? `${esc(singleMaterial.quantity)} ${esc(singleMaterial.unit === '—' ? '' : singleMaterial.unit)}` : '—'}</td><td class="payable-account-unit-price" data-column-label="單價">${singleMaterial ? unitMoney(singleMaterial.unitPrice) : '—'}</td><td class="payable-account-total" data-column-label="應付"><strong>${money(model.amount)}</strong><span class="payable-account-state ${model.baseStatus === '已付清' ? 'is-settled' : model.overdue ? 'is-overdue' : model.baseStatus === '部分付款' ? 'is-partial' : ''}">${openMonth && !review?'待月結（未稅）':esc(model.status)}</span>${model.needsReview && !review ? '<small class="payable-account-mismatch">付款待核對</small>' : ''}${sourceMismatch ? '<small class="payable-account-mismatch">來源金額有差異</small>' : ''}</td><td class="payable-account-operation"><div class="payable-account-actions"><button class="commission-secondary compact" type="button" data-mobile-payable-expand aria-controls="${regionId}" aria-expanded="false">帳款明細</button>${openMonth && !review ? `<button class="commission-primary compact" type="button" data-review-monthly="${esc(model.id)}">核對月結</button>` : ''}${model.canPay ? `<button class="commission-primary compact" type="button" data-pay="${esc(model.id)}">付款</button>` : ''}${monthly || review ? '' : `<div class="payable-more"><button class="payable-more-toggle" type="button" data-payable-more="${esc(model.id)}" aria-label="${esc(model.payableNo !== '—' ? model.payableNo : model.item)}：更多帳款操作" aria-expanded="false">⋯</button></div>`}</div></td></tr><tr id="${regionId}" class="mobile-payable-detail payable-account-history" hidden><td colspan="5"><div class="payable-account-detail-content">${materialReviewNotice(model)}<dl class="payable-account-meta">${meta.map(([label,value]) => `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>${mobileSourceMarkup(model)}${taxPaymentDetailsMarkup(model,model.taxPayment)}${mobilePaymentMarkup(model)}</div></td></tr></tbody>`;
  }
  function setAccountHistoryExpanded(card, expanded) {
    const detail = $('.mobile-payable-detail', card), button = $('[data-mobile-payable-expand]', card);
    if (!detail || !button) return;
    detail.hidden = !expanded;
    button.setAttribute('aria-expanded', String(expanded));
    if (!button.dataset.collapsedLabel) button.dataset.collapsedLabel = button.textContent;
    button.textContent = expanded ? '收合明細' : button.dataset.collapsedLabel;
    requestAnimationFrame(scheduleStickyScrollbar);
  }
  // Display-only grouping: retain every payable and its original payment target.

  function buildVendorGroups(models, state) {
    const groups = new Map();
    const cleanName = (value) => String(value || '').trim();
    const vendorIdsByName = new Map();
    const countedPayables = new Set();
    state.vendors.forEach((vendor) => {
      const name = cleanName(vendor.name);
      if (!name || !vendor.id) return;
      if (!vendorIdsByName.has(name)) vendorIdsByName.set(name, new Set());
      vendorIdsByName.get(name).add(String(vendor.id));
    });
    models.forEach((model, index) => {
      let vendorId = String(model.vendor || '').trim();
      const matches = vendorIdsByName.get(cleanName(model.vendorName));
      if (!vendorId && matches?.size === 1) vendorId = [...matches][0];
      // Ambiguous or unknown recipients remain separate, even when names match.
      const key = vendorId ? `vendor:${vendorId}` : `payable:${model.id || index}`;
      if (!groups.has(key)) groups.set(key, {
        key, vendorName: state.vendors.find((vendor) => String(vendor.id) === vendorId)?.name || model.vendorName,
        models: [], amount: 0, paid: 0, outstanding: 0, selectedPaid: 0
      });
      const group = groups.get(key);
      group.models.push(model);
      group.amount += model.amount;
      group.paid += model.paid;
      if (model.selectedPaid && !countedPayables.has(String(model.id))) {
        group.selectedPaid += model.selectedPaid;
        countedPayables.add(String(model.id));
      }
      group.outstanding += model.outstanding;
    });
    return [...groups.values()].map((group) => {
      const dates = group.models.map((model) => model.date).filter(Boolean).sort();
      const projects = [...new Set(group.models.flatMap((model) => model.source?.kind === 'material' && model.source.lines.length ? model.source.lines.map((line) => line.projectName) : [model.project]).filter((value) => value && value !== '—'))];
      const categories = [...new Set(group.models.map((model) => model.category).filter(Boolean))];
      const overdue = group.models.some((model) => model.overdue);
      const reviewCount = group.models.filter((model) => model.materialIssue).length;
      const status = group.models.every((model) => model.baseStatus === '已付清') ? '已付清' : group.paid > 0 ? '部分付款' : '未付款';
      return {...group, date: dates.at(-1) || '—', dateRange: dates.length ? `${dates[0]}～${dates.at(-1)}` : '未指定日期',
        project: projects.length > 1 ? `${projects.length} 個案場` : projects[0] || '—',
        category: categories.length > 1 ? `${categories.length} 種類別` : categories[0] || '—',
        reviewCount, status: reviewCount ? '付款待核對' : overdue ? '含逾期' : status,
        statusClass: reviewCount ? 'is-warning' : overdue ? 'overdue' : status === '已付清' ? 'settled' : status === '部分付款' ? 'partial' : ''};
    });
  }
  function vendorToggleMarkup(group, regionId) {
    const expanded = expandedVendorGroups.has(group.key);
    const openMonths = group.models.filter((model) => model.sourceType === 'material-monthly' && model.settlementStatus === 'open').length;
    const paid = group.reviewCount ? `<span>${group.reviewCount} 筆待核對</span>` : filters.paymentMonth
      ? `<span>累計已付 ${money(group.paid)}</span><span>${esc(filters.paymentMonth)} 付款本金 ${money(group.selectedPaid)}</span>`
      : `<span>已付 ${money(group.paid)}</span>`;
    return `<button class="payable-vendor-toggle" type="button" data-vendor-toggle="${esc(group.key)}" aria-expanded="${expanded}" aria-controls="${regionId}" aria-label="${esc(group.vendorName)}：${expanded ? '收合明細' : '展開明細'}"><span class="payable-vendor-info"><span class="payable-vendor-title"><strong>${esc(group.vendorName)}</strong><span class="commission-status ${group.statusClass}">${esc(group.status)}</span></span><span class="payable-vendor-meta">${group.models.length} 筆帳款${openMonths ? ` · ${openMonths} 筆待月結` : ''}${group.project !== '—' ? ` · ${esc(group.project)}` : ''} · ${esc(group.category)}</span><span class="payable-vendor-totals"><span>應付 ${money(group.amount)}</span>${paid}</span></span><span class="payable-vendor-due"><small>尚未支付</small><strong>${group.reviewCount?'待核對':money(group.outstanding)}</strong></span><span class="payable-vendor-affordance"><span data-vendor-toggle-label>${expanded ? '收合明細' : '展開明細'}</span><span data-vendor-toggle-icon aria-hidden="true">${expanded ? '⌃' : '⌄'}</span></span></button>`;
  }

  function setVendorExpanded(key, expanded) {
    if (expanded) expandedVendorGroups.add(key); else expandedVendorGroups.delete(key);
    const root = $('#payablesApp');
    $$('[data-vendor-region]', root).filter((region) => region.dataset.vendorRegion === key).forEach((region) => { region.hidden = !expanded; });
    $$('[data-vendor-toggle]', root).filter((button) => button.dataset.vendorToggle === key).forEach((button) => {
      button.setAttribute('aria-expanded', String(expanded));
      button.setAttribute('aria-label', button.getAttribute('aria-label').replace(/：(展開|收合)明細$/, `：${expanded ? '收合' : '展開'}明細`));
      $('[data-vendor-toggle-label]', button).textContent = expanded ? '收合明細' : '展開明細';
      $('[data-vendor-toggle-icon]', button).textContent = expanded ? '⌃' : '⌄';
    });
    requestAnimationFrame(scheduleStickyScrollbar);
  }
  function vendorGroupMarkup(group, index) {
    const regionId = `payable-vendor-group-${index}`;
    return `<section class="payable-vendor-card ${group.statusClass === 'settled' ? 'is-settled' : ''}">${vendorToggleMarkup(group,regionId)}<div id="${regionId}" class="payable-vendor-accounts" data-vendor-region="${esc(group.key)}" ${expandedVendorGroups.has(group.key) ? '' : 'hidden'}><table class="payable-account-table" aria-label="${esc(group.vendorName)}帳款明細"><colgroup><col><col class="payable-col-quantity"><col class="payable-col-unit"><col class="payable-col-total"><col class="payable-col-actions"></colgroup><thead><tr><th scope="col">材料／帳款</th><th scope="col" class="num">數量</th><th scope="col" class="num">單價</th><th scope="col" class="num">應付金額</th><th scope="col" class="num">操作</th></tr></thead>${group.models.map((model,accountIndex) => mobilePayableCardMarkup(model,`${index}-${accountIndex}`)).join('')}</table><div class="payable-vendor-footer"><span>${group.models.length} 筆帳款</span><span>應付合計 <b>${money(group.amount)}</b></span></div></div></section>`;
  }

  function bindListEvents(models) {
    const displayed=store.getState();
    const modelById=new Map(models.map((model)=>[String(model.id),model]));
    $$('[data-vendor-toggle]', $('#payablesApp')).forEach((button) => {
      button.onclick = () => setVendorExpanded(button.dataset.vendorToggle, !expandedVendorGroups.has(button.dataset.vendorToggle));
    });
    [['payableMonth','month'],['payablePaymentMonth','paymentMonth'],['payableVendor','vendor'],['payableProject','project'],['payableCategory','category'],['payableStatus','status']].forEach(([id,key]) => {
      $(`#${id}`).onchange = (event) => { filters[key] = event.target.value; render(); };
    });
    bindImeSafeSearch($('#payableQuery'),(value)=>{filters.query=value},()=>{
      render();
      const input=$('#payableQuery');
      if(!window.KusheSearchInput?.bind){input?.focus();input?.setSelectionRange(input.value.length,input.value.length);}
    },140);
    $('#newPayable').onclick = openNewPayable;
    $$('[data-review-monthly]', $('#payablesApp')).forEach((button) => {
      button.onclick = () => openMonthlySettlement(button.dataset.reviewMonthly);
    });
    $$('[data-pay]').forEach((button) => { button.onclick = (event) => { event.stopPropagation(); openPayment(button.dataset.pay); }; });
    $$('[data-expand-button]').forEach((button) => { button.onclick = (event) => { event.stopPropagation();toggleDetail(button.dataset.expandButton,modelById.get(String(button.dataset.expandButton)),displayed);}; });
    $$('[data-payable-more]').forEach((button) => { button.onclick = (event) => {
      event.stopPropagation();
      openPayableMenu(button, button.dataset.payableMore);
    }; });
    $$('[data-expand-payable]').forEach((row) => {
      row.onclick = (event) => { if (!event.target.closest('button,a,input,select')) toggleDetail(row.dataset.expandPayable,modelById.get(String(row.dataset.expandPayable)),displayed); };
      row.onkeydown = (event) => {
        if ((event.key === 'Enter' || event.key === ' ') && !event.target.closest('button,a,input,select')) {
          event.preventDefault();
          toggleDetail(row.dataset.expandPayable,modelById.get(String(row.dataset.expandPayable)),displayed);
        }
      };
    });
    $$('[data-mobile-payable-expand]').forEach((button) => button.onclick = () => { const card = button.closest('[data-mobile-payable]'); setAccountHistoryExpanded(card, $('.mobile-payable-detail',card).hidden); });
    $$('[data-mobile-payable-delete]').forEach((button)=>button.onclick=()=>openPayableDelete(button.dataset.mobilePayableDelete));
    $$('[data-mobile-edit-payment]').forEach((button)=>button.onclick=()=>openEditPayment(button.dataset.mobileEditPayment));
    $$('[data-mobile-delete-payment]').forEach((button)=>button.onclick=()=>deletePaymentAction(button.dataset.mobileDeletePayment,button.dataset.payableId,false,displayed));
  }
  function render() {
    if (!active) return;
    const state = store.getState();
    const month = monthOf(today());
    const attribution = paymentAttribution(state);
    const currentPayments = kpiMonthlyPaymentRows(state, month, attribution);
    const currentPending = attribution.review.filter(row => reviewInMonth(row, month)).length;
    const review = attribution.review.filter(row => reviewInMonth(row, filters.paymentMonth));
    const selected = filters.paymentMonth === month ? currentPayments : kpiMonthlyPaymentRows(state, filters.paymentMonth, attribution);
    const all = allRows(state, attribution);
    const rows = filteredRows(state, selected, all);
    const models = rows.map(row => buildPayablePresentation(row,state,attribution));
    const groups = buildVendorGroups(models, state).sort((a,b) => Number(a.outstanding <= 0) - Number(b.outstanding <= 0));
    const reviewCount = all.filter(row => row.materialIssue).length;
    const dueReview = all.some(row => row.materialIssue && row.dueDate && row.dueDate < today());
    const total = all.reduce((sum, row) => sum + row.amount, 0);
    const monthPaid = monthlyPaidPrincipal(state, month, currentPayments);
    const open = all.reduce((sum, row) => sum + row.outstanding, 0);
    const overdue = all.filter((row) => row.overdue).reduce((sum, row) => sum + row.outstanding, 0);
    const monthAdded = all.filter((row) => monthOf(row.date) === month).reduce((sum, row) => sum + row.amount, 0);
    const categories = [...new Set(all.map((row) => row.category).filter(Boolean))].sort();
    $('#payablesApp').innerHTML = `<section class="commissions-heading"><div><h1>應付帳款</h1><p>管理廠商款項、分次付款與銀行實際扣款</p></div><button class="commission-primary" id="newPayable" type="button">＋ 新增應付</button></section>
      <section class="commission-kpis payable-kpis"><article data-kpi="ap.total" role="button" tabindex="0" aria-label="查看應付總額對應明細" aria-expanded="false"><span>應付總額</span><strong>${money(total)}</strong><small>${all.length} 筆應付${reviewCount ? ' · '+reviewCount+' 筆待核對' : ''}</small></article><article class="is-success" data-kpi="ap.paid" role="button" tabindex="0" aria-label="查看本月已付對應明細" aria-expanded="false"><span>本月已付</span><strong>${money(monthPaid)}</strong><small>${esc(month)} 付款${currentPending ? ' · ' + currentPending + ' 筆待核對' : ''}</small></article><article class="is-warning" data-kpi="ap.open" role="button" tabindex="0" aria-label="查看未付帳款對應明細" aria-expanded="false"><span>未付帳款</span><strong>${reviewCount ? '待核對' : money(open)}</strong><small>${reviewCount ? '請查閱應付明細' : '含部分付款餘額'}</small></article><article class="is-warning" data-kpi="ap.overdue" role="button" tabindex="0" aria-label="查看逾期應付對應明細" aria-expanded="false"><span>逾期應付</span><strong>${dueReview ? '待核對' : money(overdue)}</strong><small>已超過到期日</small></article><article data-kpi="ap.month" role="button" tabindex="0" aria-label="查看本月新增應付對應明細" aria-expanded="false"><span>本月新增應付</span><strong>${money(monthAdded)}</strong><small>${esc(month)} 新增</small></article></section>
      <section class="commission-panel commission-filters"><div class="payable-filter-grid"><label><span>應付月份</span><input id="payableMonth" type="month" value="${esc(filters.month)}"></label><label><span>付款月份</span><input id="payablePaymentMonth" type="month" value="${esc(filters.paymentMonth)}"></label><label><span>廠商／收款人</span><select id="payableVendor">${selectOptions(state.vendors,filters.vendor,'全部廠商／收款人')}</select></label><label><span>案場</span><select id="payableProject">${selectOptions(state.projects,filters.project,'全部案場')}</select></label><label><span>類別</span><select id="payableCategory"><option value="">全部類別</option>${categories.map((value) => `<option ${filters.category === value ? 'selected' : ''}>${esc(value)}</option>`).join('')}</select></label><label><span>付款狀態</span><select id="payableStatus"><option value="">全部狀態</option>${['未付款','部分付款','已付清',...(reviewCount || filters.status === '付款待核對' ? ['付款待核對'] : [])].map((value) => `<option ${filters.status === value ? 'selected' : ''}>${value}</option>`).join('')}</select></label><label class="payable-search" style="grid-column:1/-1"><span>關鍵字</span><input id="payableQuery" type="search" value="${esc(filters.query)}" placeholder="廠商、案場、材料或費用"></label></div><p class="payable-filter-note" style="margin:10px 0 0;color:#718096;font-size:12px">應付月份＝帳款建立月份｜付款月份＝實際付款月份</p>${paymentReviewMarkup(review)}</section>
      <section class="commission-panel billing-list-panel"><div class="payable-vendor-list-heading"><strong>${groups.length} 家廠商／收款人 · ${models.length} 筆帳款</strong><span>金額依目前篩選彙總，點廠商展開細項</span></div><div class="payable-vendor-list">${groups.map(vendorGroupMarkup).join('') || (filters.paymentMonth && review.length ? '<p class="billing-empty">此篩選條件下沒有可列入的付款本金，請查看上方待核對清單。</p>' : '<p class="billing-empty">此篩選條件下沒有應付帳款。</p>')}</div></section>`;
    bindListEvents(models);
    requestAnimationFrame(scheduleStickyScrollbar);
  }
  // Both entry points create a payable. Compare the original bill, never a
  // transfer date, installment amount, remaining balance or bank fee.
  const apText = value => String(value ?? '').trim();
  const apLabel = value => apText(value).normalize('NFKC').replace(/\s+/g,' ').toLocaleLowerCase('zh-Hant');
  const subcontractCategory = value => ['外包','外包/協力廠商','協力廠商'].includes(apLabel(value));
  const isSubcontract = row => subcontractCategory(row?.category) &&
    ['','manual-payable','manual','project-cost'].includes(apText(row?.sourceType));

  // Check the original links independently of the draft date, amount or category.
  // An edit with no surviving pointer could otherwise create a second payable.
  function costEditIssue(data, {costId, originalSubcontract, values}) {
    if(!costId)return '';
    const rows=data.projectCosts || [], originals=rows.filter(row=>apText(row.id)===costId);
    if(!originalSubcontract && !subcontractCategory(values.category) &&
        !originals.some(row=>subcontractCategory(row.category)))return '';
    if(originals.length!==1 || originals[0].id!==costId)
      return '已暫停儲存。無法唯一辨識原外包成本，請重新開啟原單核對。';
    const cost=originals[0], apId=apText(cost.payableId);
    const bills=(data.payables || []).filter(row=>
      (apId && apText(row.id)===apId) || apText(row.sourceId)===costId);
    const bill=bills[0];
    if(cost.createPayable || apId || bills.length){
      if(cost.createPayable!==true || !apId || cost.payableId!==apId || bills.length!==1 ||
          bill.id!==apId || bill.sourceType!=='project-cost' || bill.sourceId!==costId ||
          rows.some(row=>row!==cost && apText(row.payableId)===apId) || bill.usageIds?.length ||
          [data.materialUsages,data.inventoryReceipts].some(list=>list?.some(row=>apText(row.payableId)===apId)))
        return '已暫停儲存。原外包成本與應付單無法一一對應，請先核對原單，避免重複建立或誤改應付。';
    }
    // The writer preserves legacy aliases when assigning the selected vendor/project.
    for(const [key,label] of [['vendor','廠商'],['project','案場']]){
      const alias=key+'Id';
      if([cost,values.createPayable && bill].some(row=>apText(row?.[alias]) && row[alias]!==values[key]))
        return `已暫停儲存。所選${label}與原單保留的${label}編號不符，請先核對原單。`;
    }
    return '';
  }

  // Similar costs are leads for review, never proof that two jobs are the same.
  // An unsynchronised cost is still a cost, even when no payable exists.
  function reviewCosts(data, {kind, costId, values = {}}) {
    const none={status:'none',matches:[]};
    if(!['manual','cost'].includes(kind) || !subcontractCategory(values.category))return none;
    const project=apText(values.project || values.projectId), vendor=apText(values.vendor || values.vendorId);
    const amount=Math.round(Number(values.amount)), date=apText(values.date);
    if(!project || !date || !Number.isSafeInteger(amount) || amount<=0)return none;
    const costs=data.projectCosts || [], bills=data.payables || [];
    const name=(rows,id)=>id && rows?.find(row=>apText(row.id)===id)?.name;
    const site=name(data.projects,project) || values.projectName || '';
    const payee=name(data.vendors,vendor) || values.payeeName || values.vendorName || '';
    const aliases=(row,key)=>[...new Set([row[key],row[key+'Id']].map(apText).filter(Boolean))];
    const editing=kind==='cost' && apText(costId);
    const originals=editing ? costs.filter(row=>apText(row.id)===editing) : [];
    const matches=[];
    for(const row of costs){
      if(originals.length===1 && row===originals[0])continue;
      if(apText(row.date)!==date || Number(row.amount)!==amount || !subcontractCategory(row.category))continue;
      const sites=aliases(row,'project'), vendors=aliases(row,'vendor');
      const oldName=apText(row.projectName || row.projectLabel);
      if(sites.length ? !sites.includes(project) : !oldName || apLabel(oldName)!==apLabel(site))continue;
      const vendorName=vendors.length>1 ? '廠商資料不一致' : name(data.vendors,vendors[0]) || row.vendorName || row.payeeName || '';
      if(vendor && vendors.length ? !vendors.includes(vendor) :
          payee && vendorName && apLabel(payee)!==apLabel(vendorName))continue;

      const id=apText(row.id), apId=apText(row.payableId);
      const links=bills.filter(b=>(apId && apText(b.id)===apId) || (id && apText(b.sourceId)===id));
      const unique=id && costs.filter(r=>apText(r.id)===id).length===1;
      let link='review', number='';
      if(unique && sites.length===1 && vendors.length<=1){
        if(!links.length && !apId && (row.createPayable===false || row.createPayable==null))link='standalone';
        if(links.length===1 && apId && links[0].sourceType==='project-cost' &&
            links[0].id===apId && links[0].sourceId===id &&
            store.subcontractPaymentIssue?.(data,links[0],'cost')===''){
          link='synced';
          number=apText(links[0].payableNo || links[0].number);
        }
      }
      matches.push({id,link,number,date,amount,vendorName,projectName:sites.length>1?'案場資料不一致':site || oldName,
        item:apText(row.description || row.item), uncertain:!vendor || vendors.length!==1 || sites.length!==1});
    }
    if(!matches.length && kind==='cost')return none;
    return {status:matches.length?'similar':'missing',matches,amount,projectName:site};
  }

  function costLinkLabel(row) {
    if(row.link==='synced')return ('已同步應付 '+row.number).trim();
    return row.link==='standalone'?'未同步應付':'應付關聯待核對';
  }
  function costGuidance(review, kind) {
    if(kind==='cost')return '請核對施工內容。若是同一筆費用，請取消並編輯原成本，避免重複列入。';
    const note='手動應付不會自動列入案場成本。';
    if(kind==='detail')return note+'請先核對「材料／成本」，避免為同一筆費用再產生應付。';
    if(review.hasBills || review.matches.some(row=>row.link!=='standalone'))
      return note+'請先核對原成本和應付單號，同一筆費用請勿重複建單。';
    if(review.status==='similar')return note+'若是同一筆且尚無應付，可取消後編輯原成本，勾選同步應付。';
    return note+'若要同時列入成本，請改從案場「材料／成本」新增其他成本，勾選同步應付。';
  }
  function costMarkup(review, kind) {
    const title=review.status==='missing'?'未找到同日同額的相符外包成本':`有 ${review.matches.length} 筆相似外包成本`;
    return `<strong>${title}</strong><p>${esc(costGuidance(review,kind))}</p>`+
      review.matches.map(row=>`<div data-cost-match-id="${esc(row.id)}">
        <div><b>${esc(row.item || '未填說明')}</b><b>${money(row.amount)}</b></div>
        <span>${esc(row.date)} · ${esc(row.projectName || '案場待核對')} · ${esc(row.vendorName || '未指定廠商')}</span>
        <strong>${esc(costLinkLabel(row))}${row.uncertain?' · 請核對案場及廠商':''}</strong>
      </div>`).join('');
  }
  function savedCostReview(source) {
    const review=source.costReview;
    return review && review.status!=='none' ? `<div data-subcontract-costs>${costMarkup(review,'detail')}</div>` : '';
  }

  function subcontractReview(data, request) {
    const {kind, values = {}, costId, payableId} = request;
    const bills = data.payables || [], vendors = data.vendors || [], projects = data.projects || [];
    const empty = {matches:[]};
    const cost = kind === 'cost', transfer = kind === 'payment' || kind === 'editPayment';
    if(cost && !values.createPayable)return empty;
    const original = transfer ? bills.find(row=>row.id===payableId) : null;
    const target = transfer ? original : {
      date:values.date, amount:Math.round(Number(values.amount)), category:values.category,
      vendor:cost?values.vendor:values.vendorId, vendorName:values.payeeName,
      project:cost?values.project:values.projectId, item:cost?values.description:values.item
    };
    if(!isSubcontract(target) || !target.date || !(Number(target.amount)>0))return empty;
    let own = original;
    if(cost && costId) {
      // An unrelated bill cannot be exempted by a broken one-way pointer.
      const prior = (data.projectCosts || []).filter(row=>row.id===costId);
      const linked = bills.filter(row=>row.sourceType==='project-cost' && row.sourceId===costId);
      if(prior.length===1 && linked.length===1 && prior[0].payableId===linked[0].id)own=linked[0];
    }
    const vendorId = row => apText(row.vendor || row.vendorId);
    const projectId = row => apText(row.project || row.projectId);
    const vendorName = row => vendors.find(v=>apText(v.id)===vendorId(row))?.name || row.vendorName || '';
    const projectName = row => projects.find(p=>apText(p.id)===projectId(row))?.name || row.projectName || '';
    const item = row => apText(row.item || row.description);
    const vendor = vendorId(target), project = projectId(target);
    const name = apLabel(vendorName(target));
    if(!vendor && !name)return empty;
    const candidates = bills.filter(row=>{
      if(row===own || row.date!==target.date || Number(row.amount)!==Number(target.amount) || !isSubcontract(row))return false;
      if(vendor && vendorId(row)){
        if(vendor!==vendorId(row))return false;
      }else if(!name || name!==apLabel(vendorName(row)))return false;
      if(project && projectId(row))return project===projectId(row);
      // An unspecified site is a reason for manual review, not proof of identity.
      const a=apLabel(projectName(target)), b=apLabel(projectName(row));
      return !a || !b || a===b;
    });
    if(!candidates.length)return empty;
    const attribution = paymentAttribution(data);
    const totals = new Map(), uncertain = new Set(attribution.pendingPayables);
    for(const row of attribution.rows){
      const key = apText(row.payableId);
      totals.set(key,(totals.get(key)||0)+row.amount);
    }
    for(const p of data.payments || []) {
      if(p.legacy===true || /^legacy-/i.test(apText(p.id)) || !Number.isSafeInteger(Number(p.amount)) || Number(p.amount)<=0)
        uncertain.add(apText(p.payableId));
    }
    const seen = new Set();
    for(const bill of bills){
      const key = apText(bill.id);
      if(!key || seen.has(key))uncertain.add(key);
      seen.add(key);
    }
    const matches = candidates.map(row=>{
      const id = apText(row.id), amount = Number(row.amount), paid = Number(row.paid ?? 0);
      const same = vendor && vendor===vendorId(row) && project && project===projectId(row) &&
        item(target) && apLabel(item(target))===apLabel(item(row));
      const unverified = uncertain.has(id) || !Number.isSafeInteger(paid) || paid<0 || paid>amount ||
        (totals.get(id)||0)!==paid || (row.status==='已付清' && paid!==amount);
      return {id,number:apText(row.payableNo || row.number || row.sourceNo || id),date:row.date,
        source:row.sourceType==='project-cost'?'案場其他成本':row.sourceType?'手動應付':'舊應付',
        item:item(row),vendorName:vendorName(row),projectName:projectName(row),level:same?'same':'similar',
        amount,unverified,paid:unverified?null:paid,outstanding:unverified?null:amount-paid};
    });
    matches.sort((a,b)=>Number(b.level==='same')-Number(a.level==='same') || Number(b.paid)-Number(a.paid));
    return {matches,number:apText(original?.payableNo || original?.number || original?.id)};
  }

  function bindSubcontractReview(form, context) {
    const box=document.createElement('div');
    box.dataset.subcontractReview='';
    box.hidden=true;
    box.tabIndex=-1;
    box.setAttribute('role','status');
    box.setAttribute('aria-live','polite');
    const body=$('.erp-detail-body',form);
    const transfer=context.kind==='payment'||context.kind==='editPayment';
    const invoiceWarning=transfer?document.createElement('div'):null;
    if(invoiceWarning){
      invoiceWarning.dataset.inputInvoiceReview='';
      invoiceWarning.hidden=true;
      invoiceWarning.tabIndex=-1;
      invoiceWarning.setAttribute('role','alert');
      body.prepend(invoiceWarning);
    }
    const costs=transfer?null:document.createElement('div');
    if(costs){
      costs.dataset.subcontractCosts='';
      costs.setAttribute('role','status');
      costs.tabIndex=-1;
      body.append(costs);
    }
    if(transfer)body.prepend(box);else body.append(box);
    const amount=n=>n===null?'待核對':money(n);
    function sourceIssue(data) {
      const bill=data.payables.find(row=>row.id===context.payableId);
      if(!bill)return PAYABLE_TARGET_CHANGED_MESSAGE;
      if(context.paymentId && !data.payments.some(row=>row.id===context.paymentId && row.payableId===bill.id))
        return PAYABLE_TARGET_CHANGED_MESSAGE;
      if(typeof store.subcontractPaymentIssue!=='function' || typeof store.subcontractPaymentSnapshot!=='function')
        return '付款核對功能尚未載入。請重新整理後再試。';
      const reason=store.materialPaymentIssue?.(bill.id) || store.manualPaymentIssue?.(bill.id) || store.subcontractPaymentIssue(data,bill);
      if(reason)return reason;
      // Both records can change together while the user is looking at the old bill.
      return store.subcontractPaymentSnapshot(bill)===context.expectedSubcontractSource?'':PAYABLE_TARGET_CHANGED_MESSAGE;
    }
    function refresh(){
      const data=store.getState();
      const values=transfer?{}:Object.fromEntries(new FormData(form));
      if(context.kind==='cost'){
        values.project=context.project;
        values.createPayable=form.elements.createPayable.checked;
      }
      const issue=transfer ? sourceIssue(data) :
        context.kind==='cost' && costEditIssue(data,{...context,values});
      if(issue){
        // This is a broken source, not a similar bill that can be confirmed.
        box.dataset.subcontractIssue='';
        box.setAttribute('role','alert');
        box.setAttribute('aria-live','assertive');
        box.textContent=issue;
        box.hidden=false;
        if(transfer)$('button[type="submit"]',form).disabled=true;
        if(costs){costs.hidden=true;costs.replaceChildren()}
        return {blocked:true};
      }
      if(!transfer && box.hasAttribute('data-subcontract-issue')){
        delete box.dataset.subcontractIssue;
        box.setAttribute('role','status');
        box.setAttribute('aria-live','polite');
      }
      if(transfer){
        const review=store.inputInvoiceReview({kind:'payment',payableId:context.payableId},data);
        invoiceWarning.textContent=review.message;
        invoiceWarning.hidden=!review.blocked;
        if(review.blocked){
          box.hidden=true;
          $('button[type="submit"]',form).disabled=true;
          return {blocked:true,warning:invoiceWarning};
        }
      }
      const result=subcontractReview(data,{...context,values});
      if(costs){
        const review=reviewCosts(data,{...context,values});
        review.hasBills=result.matches.length>0;
        costs.hidden=review.status==='none';
        costs.innerHTML=costs.hidden?'':costMarkup(review,context.kind);
        if(!costs.hidden)result.costReview=review;
      }
      const {matches,number}=result;
      box.hidden=!matches.length;
      if(!matches.length){box.replaceChildren();return result}
      const title=number?`本單 ${esc(number)} · `:'';
      box.innerHTML=`<div class="subcontract-heading"><b>外包應付待核對</b><span>${matches.length} 張相似單據</span></div>
        <p>${title}以下原單日期、金額相同。請核對廠商、案場和施工內容，避免重複${transfer?'付款':'建單'}。</p>
        <div class="subcontract-list">${matches.map(row=>`<div data-match-id="${esc(row.id)}">
          <div class="subcontract-ref"><b>${esc(row.number||'單號待核對')}</b><span>${esc(row.date)} · ${esc(row.source)}</span></div>
          <div>${esc(row.vendorName||'廠商待核對')} ｜ ${esc(row.projectName||'未指定案場')} ｜ ${esc(row.item||'未填說明')}</div>
          <div class="subcontract-amounts"><span>原額 <b>${money(row.amount)}</b></span><span>已付 <b>${amount(row.paid)}</b></span><span>未付 <b>${amount(row.outstanding)}</b></span></div>
          <strong>${row.unverified?'付款資料待核對':row.outstanding===0?'已付清':row.paid>0?'部分付款':'未付款'} · ${row.level==='same'?'廠商、案場及項目相同':'請比對案場及項目'}</strong>
        </div>`).join('')}</div>`;
      return result;
    }
    if(!transfer) {
      const update=event=>{
        if(['category','date','vendorId','vendor','payeeName','projectId','amount','item','description','createPayable'].includes(event.target.name))refresh();
      };
      form.addEventListener('input',update);
      form.addEventListener('change',update);
    }
    refresh();
    // No remembered approval. Recheck on every attempt, including edits and Enter.
    return ()=>{
      const {matches,number,blocked,costReview,warning=box}=refresh();
      if(blocked){
        warning.focus({preventScroll:true});
        warning.scrollIntoView({block:'nearest',inline:'nearest'});
        return false;
      }
      if(!matches.length && !costReview)return true;
      const action=context.kind==='editPayment'?'修改付款':transfer?'付款':
        context.kind==='manual'?'只建立應付':form.elements.createPayable.checked?'儲存成本與應付':'儲存成本';
      const lines=matches.slice(0,4).map(row=>`${row.number}　原額 ${money(row.amount)}　已付 ${amount(row.paid)}　未付 ${amount(row.outstanding)}`);
      if(matches.length>4)lines.push(`另有 ${matches.length-4} 張，請返回表單核對。`);
      if(costReview){
        lines.push(costGuidance(costReview,context.kind));
        for(const row of costReview.matches.slice(0,3))
          lines.push(`${costLinkLabel(row)} · ${money(row.amount)} · ${row.item.slice(0,36) || '未填說明'}`);
        if(costReview.matches.length>3)lines.push(`另有 ${costReview.matches.length-3} 筆成本，請返回表單核對。`);
      }
      const title=costReview?'外包成本與應付待核對':'外包應付待核對';
      const message=`${title}${number?' · 本單 '+number:''}\n${lines.join('\n')}\n\n按「取消」可保留輸入。\n已核對原單，確定要繼續${action}嗎？`;
      if(window.confirm(message))return true;
      const notice=matches.length?box:costs;
      notice.focus({preventScroll:true});
      notice.scrollIntoView({block:'nearest',inline:'nearest'});
      return false;
    };
  }
  window.KusheSubcontract=Object.freeze({review:subcontractReview,reviewCosts,costEditIssue,subcontractCategory,bind:bindSubcontractReview});

  function openNewPayable() {
    const state = store.getState();
    const overlay = document.createElement('div');
    overlay.className = 'erp-detail-overlay';
    overlay.innerHTML = `<section class="erp-detail-card payable-modal" role="dialog" aria-modal="true"><header><div><span>應付帳款</span><h2>新增應付</h2><p>沿用廠商、案場與既有應付資料結構</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><form id="newPayableForm"><div class="erp-detail-body"><div class="receipt-form-grid"><label><span>日期</span><input name="date" type="date" value="${today()}" required></label><label><span>既有廠商／收款人</span><select name="vendorId">${selectOptions(state.vendors,'','請選擇既有主檔')}</select></label><label><span>新增收款人名稱</span><input name="payeeName" placeholder="主檔沒有時才輸入"></label><label><span>案場</span><select name="projectId">${selectOptions(state.projects,'','不指定案場')}</select></label><label><span>類別</span><select name="category"><option>材料採購</option><option>廠商款項</option><option>工程費用</option><option>外包／協力廠商</option><option>公司費用</option><option selected>其他</option></select></label><label><span>項目／說明</span><input name="item" required placeholder="款項內容"></label><label><span>應付金額</span><input name="amount" type="number" min="1" step="1" required></label><label><span>到期日</span><input name="dueDate" type="date"></label><label class="payable-note-field"><span>備註</span><textarea name="note" rows="3"></textarea></label></div></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary">儲存應付</button></footer></form></section>`;
    document.body.appendChild(overlay);
    $$('[data-close-detail]', overlay).forEach((button) => { button.onclick = closeModal; });
    const form=$('#newPayableForm',overlay);
    const checkSubcontract=bindSubcontractReview(form,{kind:'manual'});
    form.onsubmit = async (event) => {
      event.preventDefault();
      const button = $('button[type="submit"]', event.currentTarget);
      if(button.disabled || !checkSubcontract())return;
      button.disabled = true;
      try {
        const fd = new FormData(event.currentTarget);
        await store.savePayable(Object.fromEntries(fd.entries()));
        closeModal();
        window.KushePhase1.toast('應付帳款已新增');
        render();
      } catch (error) {
        window.KushePhase1.toast(error.message || String(error));
        button.disabled = false;
      }
    };
  }
  function openMonthlySettlement(id) {
    let target, preview;
    try {
      target = payableActionTarget(id);
      preview = store.materialMonthlySettlementPreview(id);
      assertPayablePreviewTarget(preview, target);
      if (preview.status !== 'open') throw new Error('此筆已完成月結，請重新開啟帳款明細。');
    } catch (error) { payableTargetError(error); return; }

    const overlay = document.createElement('div');
    overlay.className = 'erp-detail-overlay';
    lockPayableModalTarget(overlay, target);
    const lines = preview.receipts.map((receipt) => `<div class="payable-material-line" data-monthly-receipt="${esc(receipt.id)}">
      <div class="payable-line-description"><strong>${esc(receipt.materialName)}</strong><span>${esc(receipt.date)}</span></div>
      <div class="payable-line-value"><small>數量</small><span>${esc(receipt.quantity)} ${esc(receipt.unit)}</span></div>
      <div class="payable-line-value"><small>未稅單價</small><span>${unitMoney(receipt.unitPrice)}</span></div>
      <div class="payable-line-value"><small>未稅小計</small><strong>${money(receipt.amount)}</strong></div></div>`).join('');
    overlay.innerHTML = `<section id="materialMonthlySettlement" class="erp-detail-card receipt-card" role="dialog" aria-modal="true" aria-labelledby="materialMonthlyTitle">
      <header><div><h2 id="materialMonthlyTitle">核對材料月結</h2><p>${esc(preview.vendorName)} · ${esc(preview.month)} · ${preview.receipts.length} 筆進貨</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header>
      <div class="erp-detail-body"><div class="billing-detail-summary">
        <span>整月未稅合計<b data-monthly-net>${money(preview.netAmount)}</b></span><span>稅額（5%）<b data-monthly-tax>${money(preview.taxAmount)}</b></span><span>含稅應付<b data-monthly-gross>${money(preview.grossAmount)}</b></span>
      </div><div class="payable-account-lines">${lines}</div><p class="payable-fee-hint">請先核對廠商對帳單，這個月份結帳後即停止併入新進貨。實際匯款時再登記付款。</p></div>
      <footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="button" class="commission-primary" data-confirm-monthly>確認月結</button></footer></section>`;
    document.body.appendChild(overlay);
    const closeButtons = $$('[data-close-detail]',overlay);
    const returnFocus = () => {
      const key = CSS.escape(target.id);
      document.querySelector(`[data-review-monthly="${key}"],[data-pay="${key}"]`)?.focus();
    };
    const dismiss = () => { overlay.remove(); returnFocus(); };
    closeButtons.forEach((button) => { button.onclick = dismiss; });
    const submit = $('[data-confirm-monthly]',overlay);
    closeButtons[0].focus();
    overlay.onkeydown = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); dismiss(); return; }
      if (event.key !== 'Tab') return;
      const last = submit.disabled ? closeButtons.at(-1) : submit;
      if (event.shiftKey && document.activeElement === closeButtons[0]) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); closeButtons[0].focus(); }
    };
    submit.onclick = async () => {
      if (submit.disabled) return;
      submit.disabled = true;
      try {
        assertPayableModalTarget(overlay, target);
        await store.closeMaterialMonthlySettlement(target.id, preview.snapshot);
      } catch (error) {
        dismiss();
        payableTargetError(error);
        return;
      }
      overlay.remove();
      try { render(); returnFocus(); window.KushePhase1.toast('已完成月結，可登記付款及進項發票'); }
      catch (error) { committedPresentationWarning(error); }
    };
  }
  function openPayment(id) {
    const state = store.getState();
    const payable = state.payables.find((row) => row.id === id);
    if (!payable) return;
    const row = payableView(payable, state);
    if (row.materialIssue) return window.KushePhase1.toast(row.materialIssue);
    if (row.sourceType === 'material-monthly' && row.settlementStatus !== 'closed') return openMonthlySettlement(id);
    if (!row.outstanding) return window.KushePhase1.toast('此筆應付已付清');
    let expectedPayableSnapshot;
    try { expectedPayableSnapshot=store.payablePostingSnapshot?.(id); }
    catch (error) { return window.KushePhase1.toast(error.message || String(error)); }
    closeModal();
    const token = `payment-${id}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const overlay = document.createElement('div');
    overlay.className = 'erp-detail-overlay';
    overlay.innerHTML = `<section class="erp-detail-card receipt-card" role="dialog" aria-modal="true"><header><div><span>應付帳款付款</span><h2>${esc(row.vendorName)}</h2><p>${esc(projectLabel(row,state))}｜${esc(row.category)}；可分次付款且每筆銀行交易只入帳一次。</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><form id="payablePaymentForm"><div class="erp-detail-body"><div class="billing-detail-summary payable-preview"><span>應付金額<b>${money(row.amount)}</b></span><span>已付金額<b>${money(row.paid)}</b></span><span>未付金額<b>${money(row.outstanding)}</b></span><span>本次付款<b id="paymentPreviewAmount">${money(row.outstanding)}</b></span><span>手續費<b id="paymentPreviewFee">$0</b></span><span>實際扣款<b id="paymentPreviewDebit">${money(row.outstanding)}</b></span><span>付款後未付<b id="paymentPreviewOpen">$0</b></span></div><div class="receipt-form-grid"><label><span>付款日期</span><input name="date" type="date" data-posting-date max="${today()}" value="${today()}" required></label><label><span>本次付款金額</span><input name="amount" type="number" min="1" max="${row.outstanding}" value="${row.outstanding}" required></label><label><span>付款銀行帳戶</span><select name="bankId" required><option value="">請選擇帳戶</option>${state.banks.map((bank) => `<option value="${esc(bank.id)}">${esc(bank.name || bank.bank || bank.account || '銀行帳戶')}</option>`).join('')}</select></label><label><span>付款方式</span><select name="paymentMethod"><option>銀行轉帳</option><option>現金</option><option>支票</option><option>其他</option></select></label><label><span>手續費</span><input name="fee" type="number" min="0" step="1" value="0"></label><label><span>手續費負擔方式</span><select name="feePayer"><option value="company">公司／轉帳人負擔</option><option value="recipient">收款人負擔</option></select></label><label class="payable-note-field"><span>備註</span><input name="note" placeholder="付款說明"></label></div><p class="payable-fee-hint" id="paymentFeeHint">公司負擔：應付沖帳依本次付款，銀行另加手續費扣款。</p></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary">確認付款</button></footer></form></section>`;
    document.body.appendChild(overlay);
    $$('[data-close-detail]', overlay).forEach((button) => { button.onclick = closeModal; });
    const form = $('#payablePaymentForm', overlay);
    const expectedSubcontractSource=store.subcontractPaymentSnapshot?.(payable);
    const checkSubcontract=bindSubcontractReview(form,{kind:'payment',payableId:id,expectedSubcontractSource});
    const refresh = () => {
      const amount = Math.max(0, Number($('[name="amount"]', form).value) || 0);
      const fee = Math.max(0, Number($('[name="fee"]', form).value) || 0);
      const company = $('[name="feePayer"]', form).value === 'company';
      const debit = company ? amount + fee : amount;
      $('#paymentPreviewAmount', overlay).textContent = money(amount);
      $('#paymentPreviewFee', overlay).textContent = money(fee);
      $('#paymentPreviewDebit', overlay).textContent = money(debit);
      $('#paymentPreviewOpen', overlay).textContent = money(Math.max(0, row.outstanding - amount));
      $('#paymentFeeHint', overlay).textContent = company ? '公司負擔：應付沖帳依本次付款，銀行另加手續費扣款。' : '收款人負擔：沿用正式版規則，銀行只扣本次應付沖帳金額。';
    };
    ['amount','fee','feePayer'].forEach((name) => { $(`[name="${name}"]`, form).oninput = refresh; });
    form.onsubmit = async (event) => {
      event.preventDefault();
      const button = $('button[type="submit"]', form);
      if(button.disabled || !checkSubcontract())return;
      button.disabled = true;
      try {
        if (!expectedPayableSnapshot) throw new Error('付款核對功能尚未載入，本次未扣款。請先保留輸入再重新整理。');
        const retry = store.getState().payments.some(payment => payment.idempotencyKey === token);
        if (!retry && store.payablePostingSnapshot(id) !== expectedPayableSnapshot)
          throw new Error('應付原單或付款紀錄已變更，本次未扣款。已保留輸入，請核對付款歷程，取消後重新開啟。');
        const fd = new FormData(form);
        await store.addPayablePayment({expectedPayableSnapshot,expectedSubcontractSource,payableId:id,date:fd.get('date'),amount:fd.get('amount'),bankId:fd.get('bankId'),paymentMethod:fd.get('paymentMethod'),fee:fd.get('fee'),feePayer:fd.get('feePayer'),note:fd.get('note'),idempotencyKey:token});
      } catch (error) {
        window.KushePhase1.toast(error.message || String(error));
        button.disabled = false;
        return;
      }
      try {
        closeModal();
        render();
        setTimeout(() => toggleDetail(id), 0);
        const result=store.getLastStoreTransactionResult?.();
        if(result?.status==='COMMITTED_WITH_NOTIFICATION_WARNING')committedPresentationWarning();
        else window.KushePhase1.toast('付款已儲存，應付餘額、銀行與 Dashboard 已同步');
      } catch (error) {
        committedPresentationWarning(error);
      }
    };
  }
  function openEditPayment(id) {
    const state=store.getState(),payment=state.payments.find((row)=>row.id===id);
    if(!payment||payment.legacy)return;
    const payable=state.payables.find((row)=>row.id===payment.payableId);
    if(!payable)return;
    const row=payableView(payable,state);
    if(row.materialIssue)return window.KushePhase1.toast(row.materialIssue);
    let expectedPayableSnapshot;
    try { expectedPayableSnapshot=store.payablePostingSnapshot?.(payable.id); }
    catch (error) { return window.KushePhase1.toast(error.message || String(error)); }
    const otherPaid=state.payments.filter((item)=>item!==payment&&item.payableId===payable.id).reduce((sum,item)=>sum+store.num(item.amount),0),maximum=Math.max(0,row.amount-otherPaid),selectedBank=payment.bankAccountId||payment.bankId||'';
    closeModal();
    const overlay=document.createElement('div');overlay.className='erp-detail-overlay';
    overlay.innerHTML=`<section class="erp-detail-card receipt-card" role="dialog" aria-modal="true"><header><div><span>應付帳款付款</span><h2>編輯付款</h2><p>${esc(row.vendorName)}｜${esc(projectLabel(row,state))}</p></div><button type="button" data-close-detail aria-label="關閉">×</button></header><form id="editPayablePaymentForm"><div class="erp-detail-body"><div class="billing-detail-summary payable-preview"><span>應付金額<b>${money(row.amount)}</b></span><span>其他付款<b>${money(otherPaid)}</b></span><span>本次付款<b id="editPaymentPreviewAmount">${money(payment.amount)}</b></span><span>實際扣款<b id="editPaymentPreviewDebit">${money(payment.actualDebit??payment.amount)}</b></span><span>修改後未付<b id="editPaymentPreviewOpen">${money(Math.max(0,row.amount-otherPaid-store.num(payment.amount)))}</b></span></div><div class="receipt-form-grid"><label><span>付款日期</span><input name="date" type="date" data-posting-date max="${today()}" value="${esc(payment.date||today())}" required></label><label><span>本次付款金額</span><input name="amount" type="number" min="1" max="${maximum}" value="${store.num(payment.amount)}" required></label><label><span>付款銀行帳戶</span><select name="bankId" required><option value="">請選擇帳戶</option>${state.banks.map((bank)=>`<option value="${esc(bank.id)}" ${bank.id===selectedBank?'selected':''}>${esc(bank.name||bank.bank||bank.account||'銀行帳戶')}</option>`).join('')}</select></label><label><span>付款方式</span><select name="paymentMethod">${['銀行轉帳','現金','支票','其他'].map((value)=>`<option ${payment.paymentMethod===value?'selected':''}>${value}</option>`).join('')}</select></label><label><span>手續費</span><input name="fee" type="number" min="0" step="1" value="${store.num(payment.fee)}"></label><label><span>手續費負擔方式</span><select name="feePayer"><option value="company" ${payment.feePayer!=='recipient'?'selected':''}>公司／轉帳人負擔</option><option value="recipient" ${payment.feePayer==='recipient'?'selected':''}>收款人負擔</option></select></label><label class="payable-note-field"><span>備註</span><input name="note" value="${esc(payment.note||'')}"></label></div><p>修改金額或付款銀行時，原銀行交易會以相同付款 ID 更新，不會重複扣款。</p></div><footer><button type="button" class="commission-secondary" data-close-detail>取消</button><button type="submit" class="commission-primary">儲存修改</button></footer></form></section>`;
    document.body.appendChild(overlay);$$('[data-close-detail]',overlay).forEach((button)=>{button.onclick=closeModal});
    const form=$('#editPayablePaymentForm',overlay),refresh=()=>{const amount=Math.max(0,Number($('[name="amount"]',form).value)||0),fee=Math.max(0,Number($('[name="fee"]',form).value)||0),company=$('[name="feePayer"]',form).value==='company',debit=company?amount+fee:amount;$('#editPaymentPreviewAmount',overlay).textContent=money(amount);$('#editPaymentPreviewDebit',overlay).textContent=money(debit);$('#editPaymentPreviewOpen',overlay).textContent=money(Math.max(0,row.amount-otherPaid-amount))};
    ['amount','fee','feePayer'].forEach((name)=>{$(`[name="${name}"]`,form).oninput=refresh});
    const expectedSubcontractSource=store.subcontractPaymentSnapshot?.(payable);
    const checkSubcontract=bindSubcontractReview(form,{kind:'editPayment',payableId:payable.id,paymentId:id,expectedSubcontractSource});
    form.onsubmit = async (event) => {
      event.preventDefault();
      const button = $('button[type="submit"]',form);
      if (button.disabled || !checkSubcontract()) return;
      button.disabled = true;
      try {
        if (!expectedPayableSnapshot || typeof store.payablePostingSnapshot !== 'function')
          throw new Error('付款核對功能尚未載入，本次未修改。請先保留輸入再重新整理。');
        if (store.payablePostingSnapshot(payable.id) !== expectedPayableSnapshot)
          throw new Error('應付原單或付款紀錄已變更，本次未修改。已保留輸入，請核對付款歷程，取消後重新開啟。');
        const fd = new FormData(form);
        await store.updatePayablePayment(id,{
          expectedPayableSnapshot,expectedSubcontractSource,
          date:fd.get('date'),amount:fd.get('amount'),bankId:fd.get('bankId'),paymentMethod:fd.get('paymentMethod'),
          fee:fd.get('fee'),feePayer:fd.get('feePayer'),note:fd.get('note')
        });
      } catch (error) {
        window.KushePhase1.toast(error.message || String(error));
        button.disabled = false;
        return;
      }
      try {
        closeModal();
        render();
        setTimeout(() => toggleDetail(payable.id), 0);
        const result = store.getLastStoreTransactionResult?.();
        if (result?.status==='COMMITTED_WITH_NOTIFICATION_WARNING') committedPresentationWarning();
        else window.KushePhase1.toast('付款與銀行交易已同步更新');
      } catch (error) {
        committedPresentationWarning(error);
      }
    };
  }
  async function activate() {
    active = true;
    if (!ready) { await store.load(); ready = true; }
    render();
    setTimeout(scheduleStickyScrollbar, 180);
  }
  function deactivate() {
    active = false;
    window.KusheSearchInput?.cancelWithin($('#payablesApp'));
    if (document.body.dataset.route !== 'payables') hideStickyScrollbar();
  }
  window.addEventListener('kushe:data-updated', () => { if (active) render(); });
  window.KushePayables = {activate,deactivate,render,historicalTaxPaymentTruth,paymentAttribution};

  function kpiMonthlyPaymentRows(state, month, attribution = paymentAttribution(state)) {
    return attribution.rows.filter(row => monthOf(row.date) === month);
  }

  window.KusheKpi.register('ap',{anchor:'.payable-kpis',active:()=>active,read(action,options={}){
    const data=store.getState(),month=options.month||monthOf(today());
    if (action === 'paid') {
      const attribution = paymentAttribution(data);
      const pending = attribution.review.filter(row => reviewInMonth(row, month)).length;
      const scope = '依付款日期計算本金，歷史付款依核對後的銀行日期。'
        + (pending ? '另有 ' + pending + ' 筆付款待核對，未列入。請查看應付帳款的待核對清單。' : '');
      const rows = kpiMonthlyPaymentRows(data,month,attribution).map(r => {
        const p = data.payables.find(x => String(x.id || '').trim() === r.payableId) || {};
        return {id:r.id,cells:[r.date,p.payableNo || p.sourceNo,p.vendorName,r.kind,money(r.amount)]};
      });
      return {title:month+' 已付本金明細',scope,columns:['付款日期','應付單','廠商','來源','付款本金'],rows};
    }
    const tests={total:()=>true,open:r=>r.materialIssue||r.outstanding>0,overdue:r=>r.overdue||r.materialIssue&&r.dueDate&&r.dueDate<today(),month:r=>monthOf(r.date)===month};if(!tests[action])return null;
    return {title:({total:'全部應付來源',open:'未付帳款',overdue:'逾期應付',month:month+' 新增應付'})[action],scope:'與字卡同一範圍，排除薪資應付；僅供查帳，不執行付款。',columns:['日期','應付單','廠商','案場','應付金額','已付','未付'],rows:allRows().filter(tests[action]).map(r=>({id:r.id,cells:[r.date,r.payableNo||r.sourceNo,r.vendorName,r.projectName,money(r.amount),r.materialIssue?'待核對':money(r.paid),r.materialIssue?'待核對':money(r.outstanding)]}))};
  }});

}());

