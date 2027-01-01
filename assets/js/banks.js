(function () {
  'use strict';

  const store = window.KuSheERPStore;
  const $ = (selector, root = document) => root.querySelector(selector);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
  const money = (value) => `$${new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 }).format(Math.round(store.num(value)))}`;
  const businessMonthFormatter = new Intl.DateTimeFormat('en-CA', { timeZone:'Asia/Taipei', year:'numeric', month:'2-digit' });
  const businessMonth = (date = new Date()) => {
    const parts = Object.fromEntries(businessMonthFormatter.formatToParts(date).map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}`;
  };

  let active = false;
  let ready = false;
  let bound = false;
  let selectedMonth = businessMonth();
  let activeBankView = 'ledger';
  let reconciliationSearchTimer = null;
  let reconciliationSearchComposing = false;
  let reconciliationNormalOpen = false;
  const reconciliationFilters = { month: '', status: 'all', direction: 'all', source: 'all', keyword: '' };
  const RECONCILIATION_STATUSES = {
    normal: { label: '正常', group: 'normal' },
    'missing-bank': { label: '缺少銀行交易', group: 'abnormal' },
    'missing-source': { label: '來源資料不存在', group: 'abnormal' },
    conflict: { label: '銀行資料不一致', group: 'abnormal' },
    mismatch: { label: '金額不一致', group: 'abnormal' },
    duplicate: { label: '疑似重複入帳', group: 'abnormal' },
    'history-normal': { label: '歷史資料－金額正常', group: 'normal' },
    'history-pending': { label: '歷史紀錄', group: 'attention' },
    'employee-cash-pending': { label: '員工保管中', group: 'attention' }
  };

  function calendarMonth(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  }

  function normalizeMonth(value) {
    const current = businessMonth();
    const month = /^\d{4}-\d{2}$/.test(String(value || '')) ? String(value) : current;
    return month > current ? current : month;
  }

  function shiftMonth(month, delta) {
    const [year, value] = normalizeMonth(month).split('-').map(Number);
    return calendarMonth(new Date(year, value - 1 + delta, 1));
  }

  function monthLabel(month) {
    const [year, value] = normalizeMonth(month).split('-').map(Number);
    return `${year} 年 ${value} 月`;
  }

  function bankName(row) {
    return row?.name || row?.bank || row?.account || '銀行帳戶';
  }

  function transactionBankId(row) {
    return String(row?.bankAccountId || row?.bankId || '');
  }

  function transactionDirection(row) {
    const direction = cleanId(row?.direction).toLowerCase();
    if (['in','income'].includes(direction)) return 'in';
    if (['out','expense'].includes(direction)) return 'out';
    const explicit = cleanId(row?.type).toLowerCase();
    if (['in','income','收入'].includes(explicit)) return 'in';
    if (['out','expense','支出'].includes(explicit)) return 'out';
    const text = `${row?.type || ''} ${row?.category || ''}`;
    if (/收入|收款|入帳|收回|income/i.test(text)) return 'in';
    if (/支出|付款|薪資|expense/i.test(text)) return 'out';
    return '';
  }

  function compareTransactions(a, b) {
    return String(a?.date || '').localeCompare(String(b?.date || ''))
      || String(a?.createdAt || '').localeCompare(String(b?.createdAt || ''))
      || String(a?.id || '').localeCompare(String(b?.id || ''));
  }

  function sourceLabel(row) {
    if (!row?.direction) return '歷史銀行交易';
    const source = `${row.category || ''} ${row.sourceType || ''}`;
    if (/保留款/.test(source)) return '保留款收款';
    if (/應收|receivable|receipt/.test(source)) return '客戶收款';
    if (/應付|payable/.test(source)) return '廠商付款';
    if (/薪資|salary|payroll/.test(source)) return '薪資付款';
    return row.category || row.type || '銀行交易';
  }

  function counterpartyLabel(row, state) {
    const party = customerCounterparty(row, row.customerName || row.vendorName || row.employeeName || '', state);
    const project = row.projectName || '';
    if (party && project && party !== project) return `<strong>${esc(party)}</strong><small>${esc(project)}</small>`;
    if (party || project) return `<strong>${esc(party || project)}</strong>`;
    return '<span class="bank-muted">—</span>';
  }

  function cashIdentity(row,state) {
    const label=store.employeeCashIdentity?.(row,state);
    if (label) return label;
    const employee=collection(state,'employees').find(e=>cleanId(e.id)===cleanId(row.collectorEmployeeId));
    return {employee:employee?.name||row.collectorEmployeeName||'未指定員工',receipt:''};
  }

  function descriptionLabel(row, state=store.getState()) {
    const original=row.description || row.note || row.sourceNo || '—';
    // Present older handovers with the same identifiers, only if both sides agree.
    if (row.category!=='員工代收繳回' || !store.employeeCashIdentity || !row.id ||
        !row.receiptId || row.receiptId!==row.sourceId || row.sourceType!=='receivable_receipt') return original;
    const matches=collection(state,'receipts').filter(r=>r.id===row.receiptId);
    if (matches.length!==1 || collection(state,'bankTransactions').filter(t=>t.id===row.id).length!==1) return original;
    const r=matches[0];
    if (r.collectionType!=='employee_cash' || r.handoverStatus!=='completed' ||
        r.bankTransactionId!==row.id || r.handoverTransactionId!==row.id ||
        r.receivableId!==row.receivableId || r.handedOverAt!==row.date ||
        !r.handoverBankId || [row.bankId,row.bankAccountId,r.bankId,r.bankAccountId].some(id=>id && id!==r.handoverBankId) ||
        r.handoverBankId!==transactionBankId(row) || transactionDirection(row)!=='in' || r.amount!==row.amount ||
        store.employeeCashRecordIssue?.(r,state)) return original;
    const label=cashIdentity(r,state);
    // A namesake may have joined since the posting. Refresh only the two
    // system-generated formats and keep custom descriptions intact.
    const generated=r.collectorEmployeeName+' 代收工程款繳回';
    if (original===generated || original===generated+' · '+label.receipt)
      return label.employee+' 代收工程款繳回 · '+label.receipt;
    if (String(original).includes(label.receipt)) return original;
    return original+' · '+label.employee+' · '+label.receipt;
  }

  function collection(state, key) {
    return Array.isArray(state?.[key]) ? state[key] : [];
  }

  function cleanId(value) {
    return String(value || '').trim();
  }

  function customerCounterparty(transaction, fallback = '', state = store.getState(), sourceRow = null, kind = '') {
    if (typeof store.customerDisplayName !== 'function') return fallback;
    const row = transaction || {}, sourceType = cleanId(row.sourceType);
    if (['payable', 'salary', 'commission'].includes(kind) || ['payable', 'payable-payment', 'payable_payment', 'payroll', 'salary_payment'].includes(sourceType)
      || transactionDirection(row) === 'out' || [row.vendor, row.vendorId, row.employee, row.employeeId, row.payableId, row.payrollId].some(cleanId)) return fallback;

    // Display names follow only unique, consistent receipt identities; accounting links stay untouched.
    let invalid = false;
    const one = (key, values) => {
      const ids = [...new Set(values.map(cleanId).filter(Boolean))];
      if (ids.length > 1) { invalid = true; return null; }
      if (!ids.length) return null;
      const matches = collection(state, key).filter(item => cleanId(item.id) === ids[0]);
      if (matches.length !== 1) { invalid = true; return null; }
      return matches[0];
    };
    const receiptIds = [row.receiptId, ['receipt', 'receivable_receipt'].includes(sourceType) ? row.sourceId : '', kind === 'receipt' ? sourceRow?.id : ''];
    const retentionIds = [row.retentionReceiptId, sourceType === 'retention_receipt' ? row.sourceId : '', kind === 'retention' ? sourceRow?.id : ''];
    if (receiptIds.some(cleanId) && retentionIds.some(cleanId)) return fallback;
    const receipt = one('receipts', receiptIds) || one('retentionReceipts', retentionIds);
    if (receipt && row.id && receipt.bankTransactionId && cleanId(receipt.bankTransactionId) !== cleanId(row.id)) invalid = true;
    const records = [row, sourceRow, receipt].filter(Boolean);
    let receivable = one('receivables', [...records.map(item => item.receivableId), sourceType === 'receivable' ? row.sourceId : '']);
    if (receivable) records.push(receivable);
    const billing = one('billings', records.map(item => item.billingId));
    if (billing) {
      records.push(billing);
      if (billing.receivableId) {
        const linked = one('receivables', [receivable?.id, billing.receivableId]);
        if (linked && !receivable) { receivable = linked; records.push(linked); }
      }
      if (receivable?.billingId && cleanId(receivable.billingId) !== cleanId(billing.id)) invalid = true;
    }
    const customerIds = [...new Set(records.flatMap(item => [item.customer, item.customerId]).map(cleanId).filter(Boolean))];
    if (invalid || customerIds.length > 1) return fallback;
    if (customerIds.length === 1) return store.customerDisplayName(customerIds[0], fallback, state);
    return receivable ? store.customerDisplayName(receivable, fallback, state) : fallback;
  }

  function transactionAmount(row) {
    return store.num(row?.amount ?? row?.actualCredit ?? row?.actualDebit);
  }

  function sourceBankAmount(row, kind) {
    if (row?.actualDebit !== undefined && ['payable', 'salary', 'commission'].includes(kind)) return store.num(row.actualDebit);
    if (row?.netAmount !== undefined && ['receipt', 'retention'].includes(kind)) return store.num(row.netAmount);
    const amount = store.num(row?.amount);
    const fee = Math.max(0, store.num(row?.fee));
    if (['receipt', 'retention'].includes(kind)) return row?.feePayer === 'company' ? Math.max(0, amount - fee) : amount;
    return row?.feePayer === 'company' ? amount + fee : amount;
  }

  function sourceDirection(kind) {
    return ['receipt', 'retention'].includes(kind) ? 'in' : 'out';
  }

  function reconciliationSourceLabel(kind, legacy = false) {
    if (legacy) return '歷史付款';
    if (kind === 'receipt') return '客戶收款';
    if (kind === 'retention') return '保留款收款';
    if (kind === 'payable') return '廠商付款';
    if (kind === 'salary') return '薪資付款';
    if (kind === 'commission') return '案場抽成';
    return '歷史銀行交易';
  }

  function transactionReferencesSource(transaction, row, kind) {
    const id = cleanId(row?.id);
    if (!id) return false;
    const sourceType = cleanId(transaction?.sourceType);
    const aliases = {
      receipt: new Set(['receipt', 'receivable_receipt']),
      retention: new Set(['retention_receipt']),
      payable: new Set(['payable-payment', 'payable_payment']),
      commission: new Set(['project_commission_settlement']),
      salary: new Set(['salary_payment'])
    }[kind] || new Set();
    return (cleanId(transaction?.sourceId) === id && aliases.has(sourceType))
      || (kind === 'receipt' && cleanId(transaction?.receiptId) === id)
      || (kind === 'retention' && cleanId(transaction?.retentionReceiptId) === id)
      || (kind === 'commission' && cleanId(transaction?.commissionSettlementId) === id)
      || (kind === 'salary' && cleanId(transaction?.salaryPaymentId) === id);
  }

  function sourceTransactions(state, row, kind) {
    const transactionId = cleanId(row?.bankTransactionId);
    // Filtering once counts each physical row, including repeated transaction IDs.
    return collection(state, 'bankTransactions').filter((transaction) => {
      return (transactionId && cleanId(transaction.id) === transactionId)
        || transactionReferencesSource(transaction, row, kind);
    });
  }

  function sourceContext(state, row, kind, transaction) {
    let source = null;
    let party = transaction?.customerName || transaction?.vendorName || transaction?.employeeName || '';
    let project = transaction?.projectName || '';
    let sourceNo = transaction?.sourceNo || '';

    if (['receipt', 'retention'].includes(kind)) {
      source = collection(state, 'receivables').find((item) => cleanId(item.id) === cleanId(row.receivableId));
      const customer = collection(state, 'customers').find((item) => cleanId(item.id) === cleanId(source?.customer));
      party = typeof store.customerDisplayName === 'function'
        ? customerCounterparty(transaction, party || source?.customerName || '', state, row, kind)
        : party || source?.customerName || customer?.name || '';
      project ||= source?.projectName || '';
      sourceNo ||= source?.sourceNo || '';
    } else if (kind === 'payable') {
      source = collection(state, 'payables').find((item) => cleanId(item.id) === cleanId(row.payableId));
      const vendor = collection(state, 'vendors').find((item) => cleanId(item.id) === cleanId(source?.vendor));
      party ||= source?.vendorName || vendor?.name || '';
      project ||= source?.projectName || '';
      sourceNo ||= source?.payableNo || source?.sourceNo || '';
    } else if (kind === 'commission') {
      party ||= row.employeeName || '';
      project ||= row.projectName || '';
    } else if (kind === 'salary') {
      source = collection(state, 'payroll').find((item) => cleanId(item.id) === cleanId(row.payrollId));
      const employee = collection(state, 'employees').find((item) => cleanId(item.id) === cleanId(source?.employee));
      party ||= source?.employeeName || employee?.name || '';
      sourceNo ||= source?.month || '';
    }

    return { party: party || '—', project, sourceNo, source };
  }

  function isHistoricalTransaction(row, source) {
    return source?.legacy === true || !row?.direction || ['receipt', 'receivable', 'payable', 'payroll'].includes(cleanId(row?.sourceType));
  }

  function reconciliationDifferenceNote(difference) {
    if (difference === null || difference === undefined) return '';
    const amount = Math.abs(Math.round(store.num(difference)));
    return amount ? `相差 ${money(amount)}。` : '';
  }

  function reconciliationDescription(status, row, kind, transactionCount, difference = null) {
    const fee = Math.max(0, store.num(row?.fee));
    const feeText = fee ? `手續費 ${money(fee)} 也已一併核對。` : '';
    if (status === 'normal') return `這筆${sourceDirection(kind) === 'in' ? '收款' : '付款'}已和銀行對上，金額正確。${feeText}`;
    if (status === 'history-normal') {
      if (kind === 'salary') return `這筆是舊薪資付款，薪資和銀行金額對得上。${feeText}`;
      if (['receipt', 'retention'].includes(kind)) return `這筆是舊客戶收款，收款和銀行金額對得上。${feeText}`;
      if (kind === 'payable') return `這筆是舊廠商付款，付款和銀行金額對得上。${feeText}`;
      return `這筆是舊資料，但金額和銀行紀錄對得上。${feeText}`;
    }
    if (status === 'missing-bank') return `帳務裡有這筆${sourceDirection(kind) === 'in' ? '收款' : '付款'}，但銀行紀錄裡找不到，請確認。`;
    if (status === 'missing-source') return '銀行有這筆交易，但原本的帳務資料已找不到，請人工確認。';
    if (status === 'mismatch') return `帳務金額和銀行金額不同，請確認。${reconciliationDifferenceNote(difference)}`;
    if (status === 'duplicate') return `同一筆帳務可能重複連到銀行，請確認。共找到 ${transactionCount} 筆銀行紀錄。`;
    return '歷史付款紀錄，舊系統留下的紀錄，只供查帳，不影響銀行餘額。';
  }

  function finishReconciliationItem(item) {
    const statusMeta = RECONCILIATION_STATUSES[item.status] || RECONCILIATION_STATUSES['history-pending'];
    const searchText = [item.date, statusMeta.label, item.sourceLabel, item.party, item.project, item.sourceNo, item.description].join(' ').toLocaleLowerCase('zh-Hant');
    return { ...item, statusLabel: statusMeta.label, statusGroup: statusMeta.group, searchText };
  }

  function verifiedDeductionOnly(row) {
    if (row.collectionType === 'employee_cash' || row.bankId || row.bankAccountId || row.bankTransactionId
      || ![row.cashAmount, row.amount, row.netAmount, row.fee].every(value => value === 0)
      || !Array.isArray(row.deductions) || !row.deductions.length
      || !row.deductions.every(d => Number.isSafeInteger(d?.amount) && d.amount > 0)) return false;
    const total = row.deductions.reduce((sum, d) => sum + d.amount, 0);
    return Number.isSafeInteger(total) && total === row.deductionAmount && total === row.settlementAmount;
  }

  function futurePosting(transaction) {
    const date = cleanId(transaction?.date).slice(0,10);
    return date && date > store.businessDate?.();
  }

  function bankConflict(state, row, kind, transaction) {
    if (kind === 'payable') {
      const issue = store.materialPaymentIssue?.(row.payableId) || store.subcontractDebitIssue?.(state, row, transaction)
        || store.manualDebitIssue?.(state, row, transaction);
      if (issue) return issue;
    }
    if ((kind === 'commission' || kind === 'salary') && store.payrollTransferIssue) {
      const issue = store.payrollTransferIssue(row, transaction, kind);
      if (issue) return issue;
    }
    const direction = transactionDirection(transaction);
    const type = cleanId(transaction.type).toLowerCase();
    const typed = ['收入','in','income'].includes(type) ? 'in' : ['支出','out','expense'].includes(type) ? 'out' : '';
    if (direction !== sourceDirection(kind) || (typed && typed !== direction))
      return '銀行交易收支方向與原單不符，請核對。';
    const sourceKey = {receipt:'receiptId',retention:'retentionReceiptId',payable:'paymentId',
      salary:'salaryPaymentId',commission:'commissionSettlementId'}[kind];
    if (!row.legacy && [transaction.sourceId,transaction[sourceKey]].some(v => cleanId(v) && cleanId(v) !== cleanId(row.id)))
      return '銀行流水的來源編號與原單不符，請核對。';
    const date = row.handedOverAt || row.date;
    if (date && transaction.date && date !== transaction.date) return '銀行入帳日期與原單不符，請核對。';
    if (futurePosting(transaction))
      return '銀行流水日期晚於今天，請核對實際收付日期。';
    // A zero-fee employee handover always writes 'company' to the bank entry.
    const freeHandover = kind === 'receipt' && row.collectionType === 'employee_cash' &&
      row.handoverStatus === 'completed' && row.fee === 0 && transaction.fee === 0;
    if (row.fee != null && transaction.fee != null && store.num(row.fee) !== store.num(transaction.fee)
      || !freeHandover && row.feePayer && transaction.feePayer && row.feePayer !== transaction.feePayer)
      return '銀行手續費或負擔方式與原單不符，請核對。';
    const ids = [row.bankId,row.bankAccountId,row.handoverBankId,transaction.bankId,transaction.bankAccountId].map(cleanId).filter(Boolean);
    if (new Set(ids).size !== 1 || !transactionBankId(transaction) || collection(state,'banks').filter(b => cleanId(b.id) === ids[0]).length !== 1)
      return '銀行帳戶與原單不符或無法唯一辨識，請核對。';
    if (cleanId(row.bankTransactionId) && cleanId(row.bankTransactionId) !== cleanId(transaction.id))
      return '原單指定的交易與銀行流水編號不符，請核對。';
    return '';
  }

  // The dashboard needs the actual debit, not just the principal credited to AP.
  // The caller already resolved a unique source and transaction on this snapshot.
  function payableDebitIssue(state, payment, transaction) {
    const conflict = bankConflict(state, payment, 'payable', transaction);
    if (conflict) return conflict;
    if (payment.legacy) {
      const type = cleanId(transaction.sourceType), id = cleanId(payment.payableId);
      if ((type && !['payable','payable-payment','payable_payment','payment'].includes(type)) ||
          (cleanId(transaction.payableId) && cleanId(transaction.payableId) !== id) ||
          (cleanId(transaction.sourceId) && ![id, cleanId(payment.id)].includes(cleanId(transaction.sourceId))))
        return '歷史銀行流水與原應付單不符';
      const debit = transactionAmount(transaction);
      return !cleanId(transaction.date) || debit <= 0 ||
        [payment.actualDebit, transaction.actualDebit].some(n => n != null && Number(n) !== debit)
        ? '歷史銀行流水日期或實扣金額待確認' : '';
    }
    if (!cleanId(payment.date) || !cleanId(transaction.date))
      return '付款或銀行流水缺少日期';
    const amount = Number(payment.amount), fee = Number(payment.fee ?? 0);
    const payer = payment.feePayer || transaction.feePayer;
    const debit = amount + (payer === 'company' ? fee : 0);
    if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(fee) || fee < 0 ||
        (fee && !['company','recipient'].includes(payer)) || (payer === 'recipient' && fee > amount) ||
        !Number.isSafeInteger(debit) || sourceBankAmount(payment, 'payable') !== debit ||
        transactionAmount(transaction) !== debit ||
        (transaction.actualDebit != null && Number(transaction.actualDebit) !== debit))
      return '付款本金、手續費與銀行實扣金額不符';
    return '';
  }

  // The payment method alone also occurs on historical manual receipts.
  function unlinkedChequeCredit(tx) {
    return !cleanId(tx.sourceType) && transactionDirection(tx)==='in' &&
      (tx.chequeId || (tx.chequeNumber && tx.chequeDueDate) ||
       (cleanId(tx.paymentMethod)==='支票' && tx.receivableId && tx.billingId &&
        (tx.chequeDueDate || ['應收收款','保留款收回'].includes(tx.category))));
  }
  function chequeEvidence(row) {
    return row.chequeId || row.chequeNumber || row.chequeDueDate || row.chequeReceivedDate ||
      (cleanId(row.paymentMethod) === '支票' && /^(retention-)?cheque-clear-./.test(row.idempotencyKey));
  }

  // Stored confirmation dates only identify other periods to review. They
  // never replace a posting date or assign cash to a different month.
  function confirmationDate(fingerprint) {
    if (typeof fingerprint !== 'string') return '';
    try {
      const date = JSON.parse(fingerprint)?.date;
      return typeof date === 'string' && isValidHistoryDate(date) ? date : '';
    } catch (_) { return ''; }
  }

  // Compare the stored cash principal (not the settlement including deductions)
  // with one bank credit. Old rows may omit aliases; current writers emit them.
  function receiptCreditIssue(state, row, kind, tx, ar, tickets) {
    const retained = kind === 'retention', handover = row.collectionType === 'employee_cash';
    const modern = Boolean(row.requestFingerprint);
    const principal = Number(row.cashAmount ?? row.amount), fee = Number(row.fee ?? 0);
    const net = principal - (row.feePayer === 'company' ? fee : 0);
    const conflict = bankConflict(state, row, kind, tx);
    if (conflict) return conflict;
    const different = (...ids) => new Set(ids.map(cleanId).filter(Boolean)).size > 1;
    const wrong = (amount, expected) => amount != null && (String(amount).trim() === '' || Number(amount) !== expected);
    if (!cleanId(row.id) || !cleanId(tx.id) || !transactionReferencesSource(tx, row, kind) ||
        (retained ? tx.receiptId : tx.retentionReceiptId) ||
        (tx.sourceType && !(retained ? ['retention_receipt'] : ['receipt','receivable_receipt']).includes(tx.sourceType)) ||
        (modern && (tx.sourceId !== row.id || tx.id !== row.bankTransactionId ||
          tx.sourceType !== (retained ? 'retention_receipt' : 'receivable_receipt') ||
          (retained && (row.retentionReceiptId !== row.id || tx.retentionReceiptId !== row.id)))))
      return '收款類別或銀行流水的來源編號不符';
    if ((!ar && (modern || row.receivableId)) ||
        (modern && (!transactionBankId(row) || !cleanId(row.receivableId) ||
          (ar.billingId && (ar.billingId !== tx.billingId || ar.billingId !== row.billingId)) ||
          (ar.customer && ar.customer !== tx.customer) || (ar.project && ar.project !== tx.project))) ||
        different(row.receivableId, tx.receivableId) || different(ar?.billingId, row.billingId, tx.billingId) ||
        different(ar?.customer, ar?.customerId, row.customerId, row.customer, tx.customer, tx.customerId) ||
        different(ar?.project, ar?.projectId, row.projectId, row.project, tx.project, tx.projectId) ||
        different(ar?.sourceNo, tx.sourceNo) || (modern && tx.receivableId !== row.receivableId))
      return '銀行流水與原應收、客戶或案場不符';
    if (!cleanId(row.date) || !cleanId(tx.date) || (modern && (tx.direction !== 'in' || tx.type !== '收入')) ||
        (handover && (row.handoverStatus !== 'completed' || !row.handedOverAt ||
          row.handoverTransactionId !== tx.id || row.handoverBankId !== transactionBankId(tx))))
      return '收款、繳回日期或入帳資料不完整';
    if (!Number.isSafeInteger(principal) || principal <= 0 || !Number.isSafeInteger(fee) || fee < 0 || net < 0 ||
        (fee && !['company','counterparty'].includes(row.feePayer)) || wrong(row.amount, principal) ||
        wrong(row.netAmount, net) || wrong(tx.receiptAmount, principal) || wrong(tx.fee, fee) ||
        [tx.amount, tx.actualCredit, tx.netAmount].some(amount => wrong(amount, net)) ||
        (modern && (row.amount !== principal || row.fee !== fee || !['company','counterparty'].includes(row.feePayer) ||
          row.netAmount !== net || tx.amount !== net || tx.actualCredit !== net ||
          tx.netAmount !== net || tx.receiptAmount !== principal || tx.fee !== fee || !tx.feePayer)))
      return '收款本金、手續費或銀行實際入帳金額不符';
    if (chequeEvidence(row) || chequeEvidence(tx) || tickets.length) {
      const q = tickets[0];
      if (tickets.length !== 1 || q.status !== 'cleared' || q.id !== row.chequeId || q.id !== tx.chequeId ||
          q.receiptId !== row.id || q.bankTransactionId !== tx.id || q.clearedDate !== tx.date ||
          !q.bankId || q.fee !== fee || q.feePayer !== row.feePayer || q.amount !== principal || q.number !== row.chequeNumber || q.number !== tx.chequeNumber ||
          q.dueDate !== tx.chequeDueDate || q.dueDate !== row.chequeDueDate ||
          (retained ? q.purpose !== 'retention' || q.retentionReceiptId !== row.id : q.purpose !== undefined) ||
          q.bankId !== transactionBankId(tx))
        return '支票兌現紀錄與收款或銀行入帳不符';
    }
    return '';
  }

  // An AR can retain a collection total after both a retention receipt and its
  // bank credit disappeared. A surviving entry or cleared cheque has its own
  // review path. Never infer the missing month from a different installment.
  function retentionSummaryIssues(state) {
    const byId = new Map(), byBill = new Map(), byNo = new Map(), issues = [];
    const index = (map,key,ar) => {
      const id = cleanId(key);
      if (id) map.set(id,map.has(id) ? null : ar);
    };
    for (const ar of collection(state,'receivables')) {
      index(byId,ar.id,ar);
      index(byBill,ar.billingId,ar);
      index(byNo,ar.sourceNo,ar);
    }
    const owner = row => cleanId(row.receivableId) ? byId.get(cleanId(row.receivableId)) :
      cleanId(row.billingId) ? byBill.get(cleanId(row.billingId)) : byNo.get(cleanId(row.sourceNo));
    const dollars = value => {
      const n = typeof value==='string' && /^\d+(?:\.0+)?$/.test(value.trim()) ? Number(value) : value;
      return Number.isSafeInteger(n) && n>=0 ? n : NaN;
    };
    const evidence = new Map();
    function add(ar,principal,refs) {
      if (!ar) return;
      if (!evidence.has(ar)) evidence.set(ar,{amount:0,keys:new Set()});
      const seen = evidence.get(ar);
      const keys = Object.entries(refs).filter(([,v])=>cleanId(v)).map(([k,v])=>k+':'+cleanId(v));
      const known = keys.some(k=>seen.keys.has(k));
      for (const key of keys) seen.keys.add(key);
      // Unknown principal cannot establish that another installment is missing.
      if (!known) seen.amount += dollars(principal);
    }
    for (const r of collection(state,'retentionReceipts')) {
      add(owner(r),r.amount,{receipt:r.id || r.retentionReceiptId,bank:r.bankTransactionId,cheque:r.chequeId});
    }
    for (const ar of byId.values()) {
      for (const q of collection(ar,'receivableCheques')) {
        if (q?.purpose==='retention' && q.status==='cleared')
          add(ar,q.amount,{receipt:q.receiptId || q.retentionReceiptId,bank:q.bankTransactionId,cheque:q.id});
      }
    }
    for (const tx of collection(state,'bankTransactions')) {
      if (receiptTransactionKind(tx)!=='retention') continue;
      add(owner(tx),tx.receiptAmount,{receipt:tx.retentionReceiptId || tx.sourceId,bank:tx.id,cheque:tx.chequeId});
    }
    for (const [id,ar] of byId) {
      // Older carry-forwards have no explicit split. The unexplained amount
      // could be historical, so require an independently recorded legacy share.
      if (!ar || ar.legacyRetentionReceived==null) continue;
      const covered = dollars(ar.legacyRetentionReceived) + (evidence.get(ar)?.amount ?? 0);
      if (dollars(ar.retentionReceived)>covered)
        issues.push({id,sourceNo:cleanId(ar.sourceNo),reason:'保留款收回月份待核對。已收摘要高於可核對的收回明細及銀行入帳，請核對原單。'});
    }
    return issues;
  }

  // One notice per physical posting. Keep source-less historical entries visible
  // and never borrow a missing date from another transaction or an AR summary.
  function bankPostingIssues(state) {
    const issues=[], accounts=new Map();
    const hasAccounts=Array.isArray(state?.banks);
    for(const account of collection(state,'banks')){
      const id=cleanId(account.id);
      if(id&&['string','number'].includes(typeof account.id)&&String(account.id)===id)
        accounts.set(id,(accounts.get(id)||0)+1);
    }
    for(const [index,tx] of collection(state,'bankTransactions').entries()){
      const reasons=[], date=cleanId(tx.date);
      const invalidDate=date!==tx.date||!isValidHistoryDate(date);
      if(invalidDate)reasons.push(date?'銀行流水日期無效':'銀行流水缺少日期');

      // Match the same account key used for monthly balances. Older entries
      // may supply just one alias. A partial reader may omit the account list.
      const aliases=[tx.bankAccountId,tx.bankId].filter(v=>v!=null&&v!=='');
      const ids=new Set(aliases.map(cleanId));
      const id=transactionBankId(tx);
      if(aliases.some(v=>!['string','number'].includes(typeof v)||String(v)!==cleanId(v))||ids.size>1)
        reasons.push('銀行帳戶編號不一致或無效');
      else if(hasAccounts){
        if(!id)reasons.push('銀行流水缺少銀行帳戶');
        else if(!accounts.has(id))reasons.push('找不到流水所屬的銀行帳戶');
        else if(accounts.get(id)>1)reasons.push('銀行帳戶編號重複，無法確認歸屬');
      }
      if(reasons.length){
        const month=/^\d{4}-(?:0[1-9]|1[0-2])(?!\d)/.test(date)?date.slice(0,7):'';
        issues.push({index,invalidDate,id:cleanId(tx.id),sourceNo:cleanId(tx.sourceNo),reason:reasons.join('、'),month});
      }
    }
    return issues;
  }

  // Unknown periods stay visible on every month. A prior excluded posting can
  // affect a later opening balance, but not a later month's cash flow.
  function periodNotice(review, month='', ledger=false) {
    const retention = review?.retentionIssues || [];
    const postings = (review?.postingIssues || []).filter(p =>
      !month || !p.month || p.month===month || (ledger && p.month<month));
    const cheques = (review?.chequeIssues || []).filter(p =>
      !month || !p.months.length || p.months.includes(month));
    const all = [...retention,...postings,...cheques];
    if (!all.length) return '';
    const line = p => esc([p.month || p.months?.join('、') || '月份未定', p.sourceNo || p.id || p.ref, p.reason].filter(Boolean).join(' · '));
    const note = postings.length && ledger ? '異常流水未計入銀行月結，原始餘額保留。' :
      postings.some(p=>p.month===month) ? '該月淨現金流待核對。' : '';
    return `<div role="status" data-period-review style="min-width:0;margin:10px 0;padding:12px 16px;border-radius:10px;background:#fff6e5;color:#78420f;overflow-wrap:anywhere">
      <strong>跨月帳務待核對 · ${all.length} 筆</strong>
      <div>${line(all[0])}</div>
      ${all.length>1 ? `<details><summary>查看其餘 ${all.length-1} 筆</summary>
        <ul>${all.slice(1).map(p=>`<li>${line(p)}</li>`).join('')}</ul></details>` : ''}
      <small>${note}${cheques.length ? '支票入帳待核對，保留原始紀錄及金額。' : ''}${all.some(p=>!p.month && !p.months?.length) ? '月份未定的款項不另行分配，請核對原單與銀行流水。' : ''}</small>
    </div>`;
  }

  // One read-only projection shared by cash flow, the bank and both receipt histories.
  // Index physical row positions so even two identical imported rows remain visible.
  function receiptReview(state) {
    const txs = collection(state,'bankTransactions'), byRow = new Map(), issues = [];
    const sources = [], byLink = new Map(), ars = new Map(), counts = new Map();
    const linked = new Set(), claims = new Map(), byId = new Map(), postedCheques = [], chequeIssues = [];
    function index(key, value) {
      if (!byLink.has(key)) byLink.set(key, []);
      byLink.get(key).push(value);
    }
    for (const ar of collection(state,'receivables')) {
      const id = cleanId(ar.id);
      ars.set(id, ars.has(id) ? null : ar);
      for (const q of collection(ar,'receivableCheques')) {
        // A broken status must not hide an existing clearance. Unposted
        // pending/cancelled tickets remain outside the bank ledger.
        if (q && (q.status === 'cleared' || q.receiptId || q.retentionReceiptId || q.bankTransactionId || q.clearedDate))
          postedCheques.push({ar,q});
      }
    }
    for (const [kind, field] of [['receipt','receipts'],['retention','retentionReceipts']]) {
      for (const row of collection(state,field)) {
        const id = cleanId(row.id);
        const entry = {kind,row,id,ar:ars.get(cleanId(row.receivableId)),matches:[],tickets:[]};
        sources.push(entry);
        byRow.set(row,entry);
        counts.set(id,(counts.get(id)||0)+1);
        if (id) index(kind+':'+id,entry);
        if (row.chequeId) index('cheque:'+cleanId(row.chequeId),entry);
        for (const ref of new Set([row.bankTransactionId,row.handoverTransactionId].map(cleanId).filter(Boolean)))
          index('bank:'+ref,entry);
      }
    }
    // A settlement includes customer deductions. Compare it with settlements,
    // never with the cash principal or the net bank transfer.
    const settlements = new Map(), lastDates = new Map();
    for (const {kind,row,ar} of sources) {
      if (!ar || kind !== 'receipt') continue;
      const value = store.receiptSettlementAmount?.(row) ??
        store.num(row.settlementAmount ?? (store.num(row.cashAmount ?? row.amount) + store.num(row.deductionAmount)));
      settlements.set(ar,(settlements.get(ar)||0) + value);
      const date = cleanId(row.date);
      if (date > (lastDates.get(ar)||'')) lastDates.set(ar,date);
    }
    const absent = [];
    // Validate the same snapshot once for all posted tickets. Older partial
    // readers without the shared Store check still use the link checks below.
    const today = store.businessDate?.();
    const checked = new Map();
    if (postedCheques.length && store.receivableChequeIssue && store.receivableChequeRows) {
      for (const ticket of store.receivableChequeRows('',today,state))
        checked.set(ticket.id,ticket.issue || '');
    }
    for (const {ar,q} of postedCheques) {
      const key = q.purpose === 'retention' ? 'retention:' : 'receipt:';
      const refs = [key+cleanId(q.receiptId),'retention:'+cleanId(q.retentionReceiptId),
        'cheque:'+cleanId(q.id),'bank:'+cleanId(q.bankTransactionId)];
      const found = new Set(refs.flatMap(ref=>byLink.get(ref)||[]));
      const sameAr = [...found].filter(entry=>entry.ar===ar);
      for (const entry of sameAr) {
        entry.tickets.push(q);
        entry.chequeIssue = checked.get(q.id) ?? store.receivableChequeIssue?.(ar.id,q.id,state);
      }
      if (!sameAr.length) absent.push({ar,q});
    }
    txs.forEach((tx,i) => {
      const type = cleanId(tx.sourceType), id = cleanId(tx.id);
      const refs = ['bank:'+id,'receipt:'+cleanId(tx.receiptId),'retention:'+cleanId(tx.retentionReceiptId)];
      if (['receipt','receivable_receipt'].includes(type)) refs.push('receipt:'+cleanId(tx.sourceId));
      if (type === 'retention_receipt') refs.push('retention:'+cleanId(tx.sourceId));
      const found = new Set(refs.flatMap(key=>byLink.get(key)||[]));
      if (found.size) linked.add(i);
      byId.set(id,(byId.get(id)||0)+1);
      claims.set(tx,found.size);
      for (const entry of found) entry.matches.push(tx);
    });
    function flag(entry, status, reason) {
      const {row,kind,ar,matches,tickets} = entry;
      const dates = [row.handedOverAt || row.date, ...matches.map(t=>t.date), ...tickets.map(q=>q.clearedDate)]
        .map(cleanId).filter(Boolean);
      const cheque = tickets.length || chequeEvidence(row) || matches.some(chequeEvidence) ||
        (status==='missing-source' && unlinkedChequeCredit(row));
      if (cheque) {
        const confirmations = [row.requestFingerprint,...tickets.map(q=>q.clearFingerprint)];
        dates.push(...confirmations.map(confirmationDate).filter(Boolean));
      }
      const ref = cleanId(ar?.sourceNo || row.sourceNo || matches[0]?.sourceNo || row.id || ar?.id);
      const issue = {status, reason, receipt:true, ref:reconciliationSourceLabel(kind)+' '+ref,
        date:dates[0] || '', months:[...new Set(dates.map(d=>d.slice(0,7)))]};
      entry.issue = issue;
      issues.push(issue);
      if (cheque) {
        // No usable month means a general warning, never an inferred deposit.
        issue.months = issue.months.filter(m=>/^\d{4}-(0[1-9]|1[0-2])$/.test(m));
        chequeIssues.push(issue);
      }
    }
    // Only annotate existing records. Never adjust a balance or invent a collection day.
    const postingIssues = bankPostingIssues(state);
    const postingByRow = new Map(postingIssues.map(p=>[txs[p.index],p]));
    for (const entry of sources) {
      const {row,kind,id,matches,ar,tickets} = entry, tx = matches[0];
      const employeeCash = kind === 'receipt' && row.collectionType === 'employee_cash';
      const collected = employeeCash && store.employeeCashCollectionDate?.(row);
      const custodyIssue = kind === 'receipt' && store.employeeCashRecordIssue?.(row,state,matches);
      const pending = employeeCash && row.handoverStatus === 'pending';
      const deduction = kind === 'receipt' && verifiedDeductionOnly(row);
      // A valid receipt can still prove principal when its bank link is bad.
      entry.invalidPrincipalDate = !isValidHistoryDate(row.date) && !isValidHistoryDate(tx?.date);
      if (counts.get(id)>1 || matches.length>1 || (tx && (byId.get(cleanId(tx.id))>1 || claims.get(tx)>1))) {
        flag(entry,'duplicate','同一筆收款或銀行流水重複，請核對原單');
      } else if (employeeCash && (collected === '' || collected > today)) {
        flag(entry,'conflict','代收日期缺漏、不一致或晚於今天，請核對原收款。');
      } else if (employeeCash && row.handedOverAt && row.handedOverAt < collected) {
        flag(entry,'conflict','繳回日期早於代收日期，請核對原收款及銀行入帳日。');
      } else if (custodyIssue) {
        flag(entry,'conflict',custodyIssue);
      } else if (pending && cleanId(row.handoverBankId)) {
        flag(entry,'conflict','待繳回的代收款已有繳回帳戶，請核對原收款及銀行入帳。');
      } else if (entry.invalidPrincipalDate) {
        flag(entry,'conflict','收款日期缺漏或無效，請核對原收款及銀行入帳日。');
      } else if (deduction && row.date > today) {
        flag(entry,'conflict','扣款沖銷日期晚於今天，請核對收款明細。');
      } else if (pending || deduction) {
        if (tx || row.bankTransactionId || row.handoverTransactionId || row.handedOverAt || Number(row.netAmount||0)!==0)
          flag(entry,'conflict','待繳回或全額扣款不應有銀行入帳');
      } else if (!tx) {
        flag(entry,row.legacy ? 'history-pending' : 'missing-bank','找不到對應的銀行入帳流水');
      } else {
        const reason = receiptCreditIssue(state,row,kind,tx,ar,tickets) || entry.chequeIssue || postingByRow.get(tx)?.reason;
        const mismatch = transactionAmount(tx) !== sourceBankAmount(row,kind);
        if (reason || mismatch) flag(entry,mismatch ? 'mismatch' : 'conflict',reason || '收款與銀行金額不符');
      }
    }
    // Older entries point directly at an AR. Do not merge genuine instalments:
    // only flag repeated bank IDs or multiple entries for the entire legacy sum.
    const historical = new Map(), repeated = new Map();
    const legacyLinks = new Map(), missingDates = new Map(), byNumber = new Map();
    for (const ar of ars.values()) {
      const no = cleanId(ar?.sourceNo);
      if (no) byNumber.set(no,byNumber.has(no) ? null : ar);
    }
    function noteMissing(ar,date) {
      if (!ar) return;
      if (!missingDates.has(ar)) missingDates.set(ar,new Set());
      missingDates.get(ar).add(cleanId(date));
    }
    const repeatedEntry=(tx,ar)=>repeated.set(tx,{row:tx,ar,kind:'receipt',matches:[],tickets:[]});
    txs.forEach((tx,i)=>{
      if (linked.has(i)) return;
      // A surviving orphan credit or a cleared cheque already has its own alert.
      // Keep old direct transfers, including split deposits, on the legacy path.
      const type = receiptTransactionKind(tx);
      const direct = tx.sourceType==='receivable' && cleanId(tx.sourceId);
      const id = cleanId(tx.receivableId) || direct;
      const owner = id ? ars.get(id) : byNumber.get(cleanId(tx.sourceNo));
      if (type==='receipt') noteMissing(owner,tx.date);
      const semantics = [tx.sourceType,tx.category,tx.description,tx.note].join(' ');
      if (!type && owner && (!direct || direct===cleanId(owner.id)) && cleanId(tx.id) &&
          transactionDirection(tx)==='in' && !/保留款|manual|payable|salary|payroll|應付|薪資|廠商付款/i.test(semantics) &&
          /receivable|receipt|應收|收款|入帳/i.test(semantics)) {
        const net = transactionAmount(tx);
        const principal = store.num(tx.receiptAmount) || net + (tx.feePayer==='company' ? store.num(tx.fee) : 0);
        if (!legacyLinks.has(owner)) legacyLinks.set(owner,{net:0,principal:0,full:false});
        const links = legacyLinks.get(owner);
        links.net += net;
        links.principal += principal;
        // Keep the existing duplicate check responsible for repeated full credits.
        if ([net,principal].includes(store.num(owner.legacyReceived))) links.full = true;
      }
      if (tx.sourceType==='receivable') {
        const ar=ars.get(cleanId(tx.sourceId));
        if (ar && Number(ar.legacyReceived)>0 && Number(ar.legacyReceived)===transactionAmount(tx)) {
          if (!historical.has(ar)) historical.set(ar,[]);
          historical.get(ar).push(tx);
        }
        if (cleanId(tx.id) && byId.get(cleanId(tx.id))>1) repeatedEntry(tx,ar);
        return;
      }
      if (!receiptTransactionKind(tx)) return;
      flag({row:tx,kind:receiptTransactionKind(tx),matches:[],tickets:[]},
        'missing-source','銀行入帳找不到對應的收款紀錄');
    });
    for (const [ar,rows] of historical) if (rows.length>1) for (const tx of rows) repeatedEntry(tx,ar);
    for (const entry of repeated.values()) flag(entry,'duplicate','歷史收款的銀行流水可能重複，請核對原單');
    // A cleared cheque is independent evidence even when both links disappeared.
    const missingCheques = [];
    for (const {ar,q} of absent) {
      if (q.purpose!=='retention') noteMissing(ar,q.clearedDate);
      if (txs.some(tx=>receiptTransactionKind(tx) && tx.date===q.clearedDate &&
          ((q.id && tx.chequeId===q.id) || (q.bankTransactionId && tx.id===q.bankTransactionId)))) continue;
      const entry = {ar,kind:q.purpose==='retention'?'retention':'receipt',row:q,matches:[],tickets:[q]};
      flag(entry,'missing-source','已兌現支票找不到對應的收款紀錄');
      missingCheques.push(entry);
    }
    // Mirror STORED_RECEIVED_MISMATCH for positive gaps. A legacy balance
    // without a corresponding credit is not evidence of a bank deposit.
    const gaps = new Map();
    for (const [id,ar] of ars) {
      if (!id || !ar) continue;
      const stored = store.num(ar.received), recorded = settlements.get(ar)||0;
      // Match the Store's legacy import rule on unnormalised, read-only snapshots.
      const legacy = ar.legacyReceived===undefined ? Math.max(0,stored-recorded) : store.num(ar.legacyReceived);
      const expected = legacy + recorded;
      const last = cleanId(ar.receiptDate);
      // A bare carry-forward has no claim to a particular bank or month.
      // Only a dated / bank-linked summary can imply a missing deposit here.
      const linkedLegacy = legacyLinks.get(ar);
      const missingLegacy = legacy > 0 && (last || cleanId(ar.bankId)) &&
        !linkedLegacy?.full && linkedLegacy?.net !== legacy && linkedLegacy?.principal !== legacy;
      if (stored <= expected && !missingLegacy) continue;
      // receiptDate is the latest settlement, not the date of every instalment.
      // If that date is already accounted for, leave the missing period unknown.
      const date = isValidHistoryDate(last) && last > (lastDates.get(ar)||'') ? last : '';
      const known = missingDates.get(ar);
      if (known && (!date || known.has(date))) continue;
      const reason = (date ? '' : '收款月份待核對。') +
        '應收已有沖銷，缺少相符的收款明細與銀行流水，請核對原單及入帳紀錄';
      const entry = {ar,kind:'receipt',row:{date},matches:[],tickets:[]};
      flag(entry,'missing-source',reason);
      gaps.set(id,entry.issue);
    }
    return {byRow,issues,missingCheques,repeated,gaps,retentionIssues:retentionSummaryIssues(state),postingIssues,chequeIssues};
  }
  function receiptTransactionKind(tx) {
    if (tx.sourceType==='retention_receipt' || tx.retentionReceiptId) return 'retention';
    if (['receipt','receivable_receipt'].includes(tx.sourceType) || tx.receiptId) return 'receipt';
    // A cheque credit may have lost both its source type and receipt ID.
    // Leave old direct transfers and outgoing payments on their own paths.
    if (unlinkedChequeCredit(tx))
      return tx.category==='保留款收回' ? 'retention' : 'receipt';
    return '';
  }

  function sourceReconciliationItem(state, row, kind, review) {
    const legacy = row?.legacy === true;
    const matches = review?.matches || sourceTransactions(state, row, kind);
    const employeeCash = kind==='receipt' && row.collectionType==='employee_cash';
    const pending = employeeCash && row.handoverStatus === 'pending';
    const identity = employeeCash ? cashIdentity(row,state) : null;
    const collector = identity && [identity.employee,identity.receipt].filter(Boolean).join(' · ');
    if (pending && !matches.length && !review?.issue) {
      const context=sourceContext(state,row,kind,null);
      return finishReconciliationItem({id:`source:${kind}:${cleanId(row.id)}`,date:row.date||'',status:'employee-cash-pending',direction:'in',sourceKind:kind,sourceLabel:'員工現金代收',party:context.party,project:context.project,sourceNo:context.sourceNo,accountingAmount:store.receiptCashAmount?store.receiptCashAmount(row):store.num(row.cashAmount??row.amount),bankAmount:null,difference:null,description:`${collector} 代收現金，目前仍待繳回公司；這筆尚未產生銀行交易，屬正常待辦狀態。`,transactionIds:[],sourceId:cleanId(row.id),rawSourceType:'employee_cash_pending'});
    }
    const employeeCashCompleted=employeeCash&&row.handoverStatus==='completed';
    const deduction = kind === 'receipt' && verifiedDeductionOnly(row);
    const expected = sourceBankAmount(row, kind);
    const bankTotal = matches.reduce((sum, transaction) => sum + transactionAmount(transaction), 0);
    const linkMismatch = matches.length === 1 && !transactionReferencesSource(matches[0], row, kind);
    let status = 'normal';
    const conflict = review || matches.length !== 1 ? '' : (pending || deduction)
      ? '這筆帳務不應有銀行流水，請先核對。' : bankConflict(state, row, kind, matches[0]);
    if (review?.issue) status = review.issue.status;
    else if (!matches.length) status = deduction ? 'normal' : legacy ? 'history-pending' : 'missing-bank';
    else if (matches.length > 1) status = 'duplicate';
    else if (conflict) status = 'conflict';
    else if (linkMismatch) status = 'history-pending';
    else if (Math.round(bankTotal) !== Math.round(expected)) status = 'mismatch';
    else if (legacy || isHistoricalTransaction(matches[0], row)) status = 'history-normal';
    const transaction = matches[0] || null;
    const context = sourceContext(state, row, kind, transaction);
    return finishReconciliationItem({
      id: `source:${kind}:${cleanId(row.id)}`,
      date: transaction?.date || row.handedOverAt || row.date || '',
      reviewMonths: review?.issue?.months,
      status,
      direction: sourceDirection(kind),
      sourceKind: legacy ? 'history' : kind,
      sourceLabel: deduction ? '客戶扣款' : employeeCashCompleted ? '員工代收繳回' : reconciliationSourceLabel(kind, legacy),
      party: context.party,
      project: context.project,
      sourceNo: context.sourceNo,
      accountingAmount: expected,
      bankAmount: matches.length ? bankTotal : null,
      difference: matches.length ? bankTotal - expected : null,
      description: review?.issue ? (employeeCash ? '代收紀錄所列 '+collector+' · ' : '') + review.issue.reason : status === 'duplicate' ? reconciliationDescription(status, row, kind, matches.length)
        : conflict ? conflict : deduction ? '全額以客戶扣款沖銷，無銀行入帳。' : linkMismatch ? '銀行有這筆交易，但目前無法確認它對應哪筆帳務，請人工確認。' : employeeCashCompleted&&status==='normal' ? `${collector} 代收款已於 ${row.handedOverAt||transaction?.date||'—'} 繳回公司並完成入帳。` : reconciliationDescription(status, row, kind, matches.length, matches.length ? bankTotal - expected : null),
      transactionIds: matches.map((transactionRow) => cleanId(transactionRow.id)),
      sourceId: cleanId(row.id),
      rawSourceType: transaction?.sourceType || (legacy ? 'legacy-payment-summary' : kind)
    });
  }

  function verifiedLegacyPayrollReconciliation(state, transaction) {
    const transactionId = cleanId(transaction?.id);
    const sourceId = cleanId(transaction?.sourceId);
    const payrollId = cleanId(transaction?.payrollId);
    const payrollRows = collection(state, 'payroll');
    const payrollGroupIdentity = (row) => {
      const month = cleanId(row?.month);
      let employee = cleanId(row?.employee || row?.employeeId);
      if (!employee && cleanId(row?.employeeName)) {
        const matches = collection(state, 'employees').filter((item) => cleanId(item.name) === cleanId(row.employeeName));
        if (matches.length === 1) employee = cleanId(matches[0].id);
      }
      return employee && month ? `${employee}::${month}` : '';
    };
    const directSources = payrollRows.filter((row) => {
      const id = cleanId(row.id);
      return id && (id === payrollId || id === sourceId);
    });
    const transactionSources = payrollRows.filter((row) => cleanId(row.paymentTransactionId) === transactionId);
    const source = directSources.length === 1 && payrollGroupIdentity(directSources[0]) ? directSources[0] : null;
    const fallbackGroups = new Set(transactionSources.map(payrollGroupIdentity).filter(Boolean));
    const payroll = source || (fallbackGroups.size === 1 ? transactionSources[0] : null);
    if (!payroll) return null;

    const truth = store.payrollPaymentTruth(payroll);
    if (truth?.integrity !== 'verified-legacy') return { payroll, truth, status: 'history-pending' };
    const verifiedTransactions = truth?.verifiedLegacyTransactions || [];
    const verifiedMatches = verifiedTransactions.filter((row) => cleanId(row.id) === transactionId);
    if (verifiedMatches.length !== 1) return { payroll, truth, status: 'history-pending' };

    const historyMatches = (truth.history || []).filter((row) => cleanId(row.bankTransactionId) === transactionId);
    if (historyMatches.length !== 1) return { payroll, truth, status: 'history-pending' };
    const history = historyMatches[0];
    const accountingAmount = store.num(history.actualDebit ?? history.amount);
    const bankAmount = transactionAmount(transaction);
    return {
      payroll,
      truth,
      status: Math.round(accountingAmount) === Math.round(bankAmount) ? 'history-normal' : 'mismatch',
      accountingAmount,
      bankAmount
    };
  }

  function verifiedLegacyPayableTaxReconciliation(state, transaction) {
    const analyze = window.KushePayables?.historicalTaxPaymentTruth;
    if (typeof analyze !== 'function') return null;
    const transactionId = cleanId(transaction?.id);
    const matches = collection(state, 'payables').map((payable) => {
      const truth = analyze(payable, state);
      return truth?.verified && cleanId(truth.bankTransaction?.id) === transactionId ? { payable, truth } : null;
    }).filter(Boolean);
    if (matches.length !== 1) return null;
    const match = matches[0];
    const bankAmount = transactionAmount(transaction);
    return {
      ...match,
      status: Math.round(match.truth.grossAmount) === Math.round(bankAmount) ? 'history-normal' : 'mismatch',
      accountingAmount: match.truth.grossAmount,
      bankAmount
    };
  }

  function unmatchedTransactionItem(state, row) {
    const sourceType = cleanId(row.sourceType);
    const bankAmount = transactionAmount(row);
    let status = 'history-pending';
    let kind = 'history';
    let source = null;
    let description = '這筆是舊銀行紀錄，目前還無法確認原本對應哪筆帳務。';
    let accountingAmount = null;
    let difference = null;

    if (sourceType === 'receivable') {
      kind = 'receipt';
      source = collection(state, 'receivables').find((item) => cleanId(item.id) === cleanId(row.sourceId));
      if (!source) {
        status = 'missing-source';
        description = reconciliationDescription(status, row, kind, 1);
      } else if (Math.round(store.num(source.legacyReceived)) === Math.round(bankAmount)) {
        status = 'history-normal';
        description = '這筆是舊客戶收款，收款和銀行金額對得上。';
      }
    } else if (receiptTransactionKind(row)) {
      kind = receiptTransactionKind(row);
      status = 'missing-source';
      description = reconciliationDescription(status, row, kind, 1);
    } else if (['payable', 'payable-payment', 'payable_payment'].includes(sourceType)) {
      kind = 'payable';
      const historicalTaxPayment = verifiedLegacyPayableTaxReconciliation(state, row);
      source = historicalTaxPayment?.payable || collection(state, 'payables').find((item) => cleanId(item.id) === cleanId(row.sourceId));
      if (historicalTaxPayment) {
        status = historicalTaxPayment.status;
        accountingAmount = historicalTaxPayment.accountingAmount;
        difference = historicalTaxPayment.bankAmount - historicalTaxPayment.accountingAmount;
        description = status === 'history-normal'
          ? '這筆是舊廠商付款，材料、發票和銀行金額都對得上。'
          : `帳務金額和銀行金額不同，請確認。${reconciliationDifferenceNote(difference)}`;
      } else {
        status = 'missing-source';
        description = reconciliationDescription(status, row, kind, 1);
      }
    } else if (sourceType === 'project_commission_settlement') {
      kind = 'commission';
      status = 'missing-source';
      description = reconciliationDescription(status, row, kind, 1);
    } else if (['payroll', 'salary_payment'].includes(sourceType)) {
      kind = 'salary';
      const legacyPayroll = verifiedLegacyPayrollReconciliation(state, row);
      source = legacyPayroll?.payroll || collection(state, 'payroll').find((item) => cleanId(item.id) === cleanId(row.payrollId || row.sourceId));
      if (!source) {
        status = 'missing-source';
        description = reconciliationDescription(status, row, kind, 1);
      } else if (!legacyPayroll || legacyPayroll.status === 'history-pending') {
        status = 'history-pending';
        description = '這筆是舊薪資付款，目前還無法確認是否和銀行對上，請人工確認。';
      } else {
        status = legacyPayroll.status;
        accountingAmount = legacyPayroll.accountingAmount;
        difference = legacyPayroll.bankAmount - legacyPayroll.accountingAmount;
        description = status === 'history-normal'
          ? '這筆是舊薪資付款，薪資和銀行金額對得上。'
          : `帳務金額和銀行金額不同，請確認。${reconciliationDifferenceNote(difference)}`;
      }
    }

    if (status === 'history-normal' && futurePosting(row)) {
      status = 'conflict';
      description = '歷史流水日期晚於今天，請核對實際收付日期。';
    }
    const contextRow = source
      ? kind === 'receipt' ? { receivableId: source.id }
        : kind === 'payable' ? { payableId: source.id }
          : kind === 'salary' ? { payrollId: source.id }
            : row
      : row;
    const context = sourceContext(state, contextRow, kind, row);
    return finishReconciliationItem({
      id: `bank:${cleanId(row.id)}`,
      date: row.date || '',
      status,
      direction: transactionDirection(row),
      sourceKind: kind,
      sourceLabel: reconciliationSourceLabel(kind),
      party: context.party,
      project: context.project,
      sourceNo: row.sourceNo || context.sourceNo,
      accountingAmount: accountingAmount ?? (status === 'history-normal' ? bankAmount : null),
      bankAmount,
      difference: difference ?? (status === 'history-normal' ? 0 : null),
      description,
      transactionIds: [cleanId(row.id)],
      sourceId: cleanId(row.sourceId),
      rawSourceType: sourceType
    });
  }

  function bankReconciliationView(state, review=receiptReview(state)) {
    const sourceRows = [
      ...collection(state, 'receipts').map((row) => ({ row, kind: 'receipt' })),
      ...collection(state, 'retentionReceipts').map((row) => ({ row, kind: 'retention' })),
      ...collection(state, 'payments').map((row) => ({ row, kind: 'payable' })),
      ...collection(state, 'commissionSettlements').map((row) => ({ row, kind: 'commission' })),
      ...collection(state, 'salaryPayments').map((row) => ({ row, kind: 'salary' }))
    ];
    const items = sourceRows.map(({ row, kind }) => sourceReconciliationItem(state, row, kind, review.byRow.get(row)));
    for (const {ar,row,kind,issue} of review.missingCheques) {
      const context = sourceContext(state,{receivableId:ar.id},kind,null);
      items.push(finishReconciliationItem({
        id:'cheque:'+cleanId(row.id), date:row.clearedDate || '', reviewMonths:issue.months, status:issue.status, direction:'in',
        sourceKind:kind, sourceLabel:reconciliationSourceLabel(kind), party:context.party,
        project:context.project, sourceNo:context.sourceNo, accountingAmount:null, bankAmount:null,
        difference:null, description:issue.reason, transactionIds:[], sourceId:'', rawSourceType:'cleared_cheque'
      }));
    }
    for (const [id,issue] of review.gaps) {
      const context = sourceContext(state,{receivableId:id},'receipt',null);
      items.push(finishReconciliationItem({
        id:'settlement:'+id,date:issue.date,status:issue.status,direction:'in',
        sourceKind:'receipt',sourceLabel:'應收沖銷',party:context.party,project:context.project,
        sourceNo:context.sourceNo || id,accountingAmount:null,bankAmount:null,difference:null,
        description:issue.reason,transactionIds:[],sourceId:id,rawSourceType:'receivable_summary'
      }));
    }
    for (const {id,sourceNo,reason} of review.retentionIssues) {
      const context = sourceContext(state,{receivableId:id},'retention',null);
      items.push(finishReconciliationItem({
        id:'retention-summary:'+id,date:'',status:'missing-source',direction:'in',
        sourceKind:'retention',sourceLabel:'保留款收回',party:context.party,project:context.project,
        sourceNo:sourceNo || id,accountingAmount:null,bankAmount:null,difference:null,
        description:reason,transactionIds:[],sourceId:id,rawSourceType:'retention_summary'
      }));
    }
    const usedTransactionIds = new Set(items.flatMap((item) => item.transactionIds).filter(Boolean));
    collection(state, 'bankTransactions').forEach((transaction) => {
      if (usedTransactionIds.has(cleanId(transaction.id))) return;
      const item = unmatchedTransactionItem(state, transaction);
      const duplicate = review.repeated.get(transaction)?.issue;
      items.push(duplicate ? finishReconciliationItem({...item,status:duplicate.status,description:duplicate.reason}) : item);
    });
    const unresolved = new Map(review.postingIssues.filter(p=>p.id).map(p=>[p.id,p.reason]));
    items.forEach((item,i)=>{
      if (!unresolved.size || item.statusGroup==='abnormal') return;
      const reason = item.transactionIds.map(id=>unresolved.get(cleanId(id))).find(Boolean);
      if (reason) items[i] = finishReconciliationItem({...item,status:'conflict',description:reason});
    });
    items.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.id).localeCompare(String(a.id)));
    const counts = Object.fromEntries(Object.keys(RECONCILIATION_STATUSES).map((status) => [status, items.filter((item) => item.status === status).length]));
    return {
      items,
      counts,
      normalCount: counts.normal + counts['history-normal'],
      attentionCount: counts['history-pending'],
      abnormalCount: counts.conflict + counts['missing-bank'] + counts['missing-source'] + counts.mismatch + counts.duplicate,
      sourceChecks: {
        receiptCount: collection(state, 'receipts').length,
        retentionReceiptCount: collection(state, 'retentionReceipts').length,
        payablePaymentCount: collection(state, 'payments').filter((row) => row.legacy !== true).length,
        salaryPaymentCount: collection(state, 'salaryPayments').length,
        legacySummaryCount: collection(state, 'payments').filter((row) => row.legacy === true).length
      }
    };
  }

  function bankMonthView(state, month, accounts=state.banks, problems=bankPostingIssues(state)) {
    const excluded = new Set(problems.map(p=>p.index));
    const monthRows = [];
    let monthOpening = 0;
    let monthIncome = 0;
    let monthExpense = 0;
    let unknownCount = 0;
    const runningBalances = new Map();

    accounts.forEach((bank) => {
      const bankId = String(bank.id || '');
      const bankRows = state.bankTransactions
        .filter((row,index) => !excluded.has(index) && transactionBankId(row) === bankId)
        .sort(compareTransactions);
      let opening = store.num(bank.openingBalance);

      bankRows.forEach((row) => {
        if (String(row.date || '').slice(0, 7) >= month) return;
        const direction = transactionDirection(row);
        if (direction === 'in') opening += transactionAmount(row);
        if (direction === 'out') opening -= transactionAmount(row);
      });

      monthOpening += opening;
      let running = opening;
      bankRows.filter((row) => String(row.date || '').slice(0, 7) === month).forEach((row) => {
        const direction = transactionDirection(row);
        const amount = transactionAmount(row);
        if (direction === 'in') {
          monthIncome += amount;
          running += amount;
        } else if (direction === 'out') {
          monthExpense += amount;
          running -= amount;
        } else {
          unknownCount += 1;
        }
        runningBalances.set(row, direction ? running : null);
        monthRows.push({ row, bank, direction });
      });
    });

    return {
      month,
      monthOpening,
      monthIncome,
      monthExpense,
      monthClosing: monthOpening + monthIncome - monthExpense,
      unknownCount,
      runningBalances,
      rows: monthRows.sort((a, b) => compareTransactions(b.row, a.row))
    };
  }

  function renderSummary(view) {
    const closingLabel = view.month === businessMonth() ? '本月期末／目前餘額' : '該月底餘額';
    const cards = [
      ['月初餘額', view.monthOpening, `${monthLabel(view.month)}開始時`, '', 'opening'],
      ['本月收入', view.monthIncome, `${view.rows.filter((item) => item.direction === 'in').length} 筆收入`, 'is-income', 'income'],
      ['本月支出', view.monthExpense, `${view.rows.filter((item) => item.direction === 'out').length} 筆支出`, 'is-expense', 'expense'],
      [closingLabel, view.monthClosing, `${monthLabel(view.month)}結束時`, 'is-closing', 'closing']
    ];
    return `<section class="bank-month-summary" aria-label="${esc(monthLabel(view.month))}銀行摘要">${cards.map(([label, amount, note, className = '', key]) => `<article class="${className}"${window.KusheKpi.attrs('banks.'+key,label)}><span>${esc(label)}</span><strong>${money(amount)}</strong><small>${esc(note)}</small></article>`).join('')}</section>`;
  }

  function renderRows(view, state=store.getState()) {
    if (!view.rows.length) return '<tr><td colspan="9" class="billing-empty">此月份尚無銀行交易。</td></tr>';
    return view.rows.map(({ row, bank, direction }) => {
      const running = view.runningBalances.get(row);
      const directionText = direction === 'in' ? '收入' : direction === 'out' ? '支出' : '無法辨識';
      const directionClass = direction === 'in' ? 'is-income' : direction === 'out' ? 'is-expense' : 'is-unknown';
      return `<tr>
        <td class="bank-date">${esc(row.date || '—')}</td>
        <td><span class="bank-direction ${directionClass}">${esc(directionText)}</span></td>
        <td><span class="bank-source">${esc(sourceLabel(row))}</span></td>
        <td class="bank-counterparty">${counterpartyLabel(row,state)}</td>
        <td class="bank-description">${esc(descriptionLabel(row,state))}</td>
        <td class="num bank-income-amount">${direction === 'in' ? money(transactionAmount(row)) : '—'}</td>
        <td class="num bank-expense-amount">${direction === 'out' ? money(transactionAmount(row)) : '—'}</td>
        <td class="num bank-running-balance">${running === null || running === undefined ? '—' : money(running)}</td>
        <td>${esc(bankName(bank))}</td>
      </tr>`;
    }).join('');
  }

  function renderBankTabs() {
    return `<nav class="bank-view-tabs" aria-label="銀行功能">
      <button type="button" data-bank-view="ledger" class="${activeBankView === 'ledger' ? 'is-active' : ''}" aria-pressed="${activeBankView === 'ledger'}">月份查帳</button>
      <button type="button" data-bank-view="reconciliation" class="${activeBankView === 'reconciliation' ? 'is-active' : ''}" aria-pressed="${activeBankView === 'reconciliation'}">銀行對帳</button>
    </nav>`;
  }

  function renderLedgerMobileCards(view, state=store.getState()) {
    if (!view.rows.length) return '<p class="bank-ledger-mobile-empty">此月份尚無銀行交易。</p>';
    return view.rows.map(({ row, bank, direction }) => {
      const running = view.runningBalances.get(row);
      const directionText = direction === 'in' ? '收入' : direction === 'out' ? '支出' : '無法辨識';
      const directionClass = direction === 'in' ? 'is-income' : direction === 'out' ? 'is-expense' : 'is-unknown';
      return `<article class="bank-ledger-mobile-card" data-bank-transaction-id="${esc(row.id)}">
        <header class="bank-ledger-mobile-head"><div><span>日期</span><strong>${esc(row.date || '—')}</strong></div><span class="bank-direction ${directionClass}">${esc(directionText)}</span></header>
        <div class="bank-ledger-mobile-primary"><div><span>來源</span><strong>${esc(sourceLabel(row))}</strong></div><div class="bank-counterparty"><span>對象／案場</span>${counterpartyLabel(row,state)}</div></div>
        <div class="bank-ledger-mobile-description"><span>說明</span><p>${esc(descriptionLabel(row,state))}</p></div>
        <div class="bank-ledger-mobile-amounts">
          <div><span>收入</span><strong class="bank-income-amount">${direction === 'in' ? money(transactionAmount(row)) : '—'}</strong></div>
          <div><span>支出</span><strong class="bank-expense-amount">${direction === 'out' ? money(transactionAmount(row)) : '—'}</strong></div>
          <div class="is-balance"><span>交易後餘額</span><strong class="bank-running-balance">${running === null || running === undefined ? '—' : money(running)}</strong></div>
        </div>
        <footer><span>帳戶</span><strong>${esc(bankName(bank))}</strong></footer>
      </article>`;
    }).join('');
  }

  function renderLedger(state, review=receiptReview(state)) {
    const view = bankMonthView(state, selectedMonth, state.banks, review.postingIssues);
    const pending = review.issues.filter(item=>item.months.includes(selectedMonth));
    return `<section class="commission-panel bank-month-panel">
      <div class="bank-month-toolbar" aria-label="銀行查帳月份">
        <button type="button" class="bank-month-button bank-month-prev" data-bank-month-action="previous" aria-label="上一月">← <span>上一月</span></button>
        <label class="bank-month-picker"><span>查詢月份</span><input type="month" data-bank-month-input value="${esc(selectedMonth)}" max="${esc(businessMonth())}"></label>
        <button type="button" class="bank-month-button bank-month-next" data-bank-month-action="next" aria-label="下一月" ${selectedMonth >= businessMonth() ? 'disabled' : ''}><span>下一月</span> →</button>
        <button type="button" class="bank-month-today" data-bank-month-action="today" ${selectedMonth === businessMonth() ? 'disabled' : ''}>回到本月</button>
      </div>
      <p class="bank-month-caption">目前查看：<strong>${esc(monthLabel(selectedMonth))}</strong></p>
      ${pending.length ? `<div class="bank-month-warning" role="status" data-receipt-review>收款入帳待核對（${pending.length} 筆） · ${esc(pending[0].ref)} · ${esc(pending[0].reason)}。請至銀行對帳核對原始流水。</div>` : ''}
      ${view.unknownCount ? `<div class="bank-month-warning" role="status">此月份存在無法辨識的歷史交易，摘要可能不完整。</div>` : ''}
    </section>
    ${renderSummary(view)}
    <section class="commission-panel billing-list-panel bank-ledger-panel">
      <header class="project-section-title"><div><h2>${esc(monthLabel(selectedMonth))}交易明細</h2><p>共 ${view.rows.length} 筆；交易後餘額依日期、建立時間及系統編號穩定計算。</p></div></header>
      <div class="commission-table-wrap bank-ledger-scroll bank-ledger-desktop"><table class="commission-table bank-ledger-table">
        <thead><tr><th>日期</th><th>收／支</th><th>來源</th><th>對象／案場</th><th>說明</th><th class="num">收入</th><th class="num">支出</th><th class="num">交易後餘額</th><th>帳戶</th></tr></thead>
        <tbody>${renderRows(view,state)}</tbody>
      </table></div>
      <div class="bank-ledger-mobile-list" aria-label="銀行交易清單">${renderLedgerMobileCards(view,state)}</div>
    </section>`;
  }

  function option(value, label, current) {
    return `<option value="${esc(value)}" ${String(value) === String(current) ? 'selected' : ''}>${esc(label)}</option>`;
  }

  function reconciliationVisibleItems(view) {
    const keyword = reconciliationFilters.keyword.trim().toLocaleLowerCase('zh-Hant');
    return view.items.filter((item) => {
      if (reconciliationFilters.month && String(item.date || '').slice(0, 7) !== reconciliationFilters.month &&
          !item.reviewMonths?.includes(reconciliationFilters.month)) return false;
      if (reconciliationFilters.status === 'attention' && item.statusGroup === 'normal') return false;
      if (!['all', 'attention'].includes(reconciliationFilters.status) && item.status !== reconciliationFilters.status) return false;
      if (reconciliationFilters.direction !== 'all' && item.direction !== reconciliationFilters.direction) return false;
      if (reconciliationFilters.source !== 'all' && item.sourceKind !== reconciliationFilters.source) return false;
      return !keyword || item.searchText.includes(keyword);
    });
  }

  function historyGroupingValue(value) {
    const text = cleanId(value);
    return text && text !== '—' ? text : '';
  }

  function isLegacyHistoryPayment(item) {
    return item.status === 'history-pending'
      && item.sourceKind === 'history'
      && item.rawSourceType === 'legacy-payment-summary';
  }

  function isValidHistoryDate(value) {
    const text = cleanId(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
    const [year, month, day] = text.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
  }

  function isGroupableHistoryPayment(item) {
    return isLegacyHistoryPayment(item)
      && isValidHistoryDate(item.date)
      && ['in', 'out'].includes(item.direction)
      && item.accountingAmount !== null
      && item.accountingAmount !== undefined
      && Number.isFinite(Number(item.accountingAmount))
      && store.num(item.accountingAmount) > 0
      && item.bankAmount === null
      && Array.isArray(item.transactionIds)
      && item.transactionIds.length === 0;
  }

  function historyGroupKey(item) {
    return [item.date, item.direction, store.num(item.accountingAmount), item.rawSourceType].join('::');
  }

  function uniqueHistoryValue(items, key) {
    const values = [...new Set(items.map((item) => historyGroupingValue(item[key])).filter(Boolean))];
    return { value: values.length === 1 ? values[0] : '', conflict: values.length > 1 };
  }

  function reconciliationDisplayModel(items) {
    const buckets = new Map();
    items.filter(isGroupableHistoryPayment).forEach((item) => {
      const key = historyGroupKey(item);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(item);
    });

    const groupableBuckets = new Map();
    buckets.forEach((bucket, key) => {
      const party = uniqueHistoryValue(bucket, 'party');
      const project = uniqueHistoryValue(bucket, 'project');
      const sourceNo = uniqueHistoryValue(bucket, 'sourceNo');
      if (bucket.length > 1 && !party.conflict && !project.conflict && !sourceNo.conflict) {
        groupableBuckets.set(key, { items: bucket, party: party.value, project: project.value, sourceNo: sourceNo.value });
      }
    });

    const rows = [];
    const emitted = new Set();
    let historyGroupCount = 0;
    items.forEach((item) => {
      if (!isGroupableHistoryPayment(item)) {
        rows.push({ type: 'item', item });
        if (isLegacyHistoryPayment(item)) historyGroupCount += 1;
        return;
      }
      const key = historyGroupKey(item);
      const bucket = groupableBuckets.get(key);
      if (!bucket) {
        rows.push({ type: 'item', item });
        historyGroupCount += 1;
        return;
      }
      if (emitted.has(key)) return;
      emitted.add(key);
      const groupId = `history-group-${emitted.size}`;
      rows.push({
        type: 'history-group',
        id: groupId,
        items: bucket.items,
        item: {
          ...bucket.items[0],
          id: groupId,
          party: bucket.party,
          project: bucket.project,
          sourceNo: bucket.sourceNo
        }
      });
      historyGroupCount += 1;
    });

    return {
      rows,
      historyRecordCount: items.filter(isLegacyHistoryPayment).length,
      historyGroupCount
    };
  }

  function renderReconciliationSummary(view) {
    const cards = [
      ['需要處理', view.abnormalCount, view.abnormalCount ? '請查看下方需要確認的項目' : '目前沒有需要處理的銀行對帳問題', 'is-abnormal', 'issues'],
      ['歷史紀錄', view.attentionCount, '舊系統留下的紀錄，僅供查帳', 'is-attention', 'history'],
      ['已核對正常', view.normalCount, '銀行金額已核對', 'is-normal', 'normal-group']
    ];
    const breakdown = Object.entries(RECONCILIATION_STATUSES).map(([status, meta]) => `<div${window.KusheKpi.attrs('reconciliation.'+status,meta.label)}><span>${esc(meta.label)}</span><strong>${view.counts[status] || 0}</strong></div>`).join('');
    return `<section class="bank-reconciliation-summary" aria-label="銀行對帳摘要" data-normal-count="${view.normalCount}" data-attention-count="${view.attentionCount}" data-abnormal-count="${view.abnormalCount}">
      ${cards.map(([label, count, note, className, key]) => `<article class="${className}"${window.KusheKpi.attrs('reconciliation.'+key,label)}><span>${label}</span><strong>${count}</strong><small>${note}</small></article>`).join('')}
    </section>
    <details class="bank-reconciliation-breakdown-details">
      <summary>查看詳細統計 <span aria-hidden="true">▾</span></summary>
      <section class="bank-reconciliation-breakdown" aria-label="對帳狀態細分">${breakdown}</section>
    </details>`;
  }

  function renderReconciliationFilters(view) {
    const months = [...new Set(view.items.map((item) => String(item.date || '').slice(0, 7)).filter((month) => /^\d{4}-\d{2}$/.test(month)))].sort().reverse();
    const statusOptions = [
      option('all', '全部狀態', reconciliationFilters.status),
      option('attention', '需要注意', reconciliationFilters.status),
      ...Object.entries(RECONCILIATION_STATUSES).map(([value, meta]) => option(value, meta.label, reconciliationFilters.status))
    ].join('');
    return `<section class="commission-panel bank-reconciliation-filter-panel">
      <div class="bank-reconciliation-quick" aria-label="快速篩選">
        <button type="button" data-bank-reconciliation-quick="all" class="${reconciliationFilters.status === 'all' ? 'is-active' : ''}">查看全部</button>
        <button type="button" data-bank-reconciliation-quick="attention" class="${reconciliationFilters.status === 'attention' ? 'is-active' : ''}">只看需要注意</button>
      </div>
      <div class="bank-reconciliation-filters">
        <label><span>月份</span><select data-bank-reconciliation-filter="month">${option('', '全部月份', reconciliationFilters.month)}${months.map((month) => option(month, monthLabel(month), reconciliationFilters.month)).join('')}</select></label>
        <label><span>對帳狀態</span><select data-bank-reconciliation-filter="status">${statusOptions}</select></label>
        <label><span>收／支</span><select data-bank-reconciliation-filter="direction">${option('all', '全部收支', reconciliationFilters.direction)}${option('in', '收入', reconciliationFilters.direction)}${option('out', '支出', reconciliationFilters.direction)}</select></label>
        <label><span>來源</span><select data-bank-reconciliation-filter="source">${option('all', '全部來源', reconciliationFilters.source)}${option('receipt', '客戶收款', reconciliationFilters.source)}${option('retention', '保留款收款', reconciliationFilters.source)}${option('payable', '廠商付款', reconciliationFilters.source)}${option('salary', '薪資付款', reconciliationFilters.source)}${option('commission', '案場抽成', reconciliationFilters.source)}${option('history', '歷史資料', reconciliationFilters.source)}</select></label>
        <label class="bank-reconciliation-search"><span>關鍵字</span><input type="search" data-bank-reconciliation-filter="keyword" value="${esc(reconciliationFilters.keyword)}" placeholder="客戶、廠商、員工、案場、單號、說明"></label>
      </div>
    </section>`;
  }

  function reconciliationTechnicalInfo(item) {
    const transactionIds = item.transactionIds.filter(Boolean).join('、') || '—';
    return `<details class="bank-reconciliation-technical"><summary>技術資訊</summary><dl>
      <div><dt>帳務資料 ID</dt><dd>${esc(item.sourceId || '—')}</dd></div>
      <div><dt>銀行交易 ID</dt><dd>${esc(transactionIds)}</dd></div>
      <div><dt>原始來源格式</dt><dd>${esc(item.rawSourceType || '—')}</dd></div>
    </dl></details>`;
  }

  function reconciliationDifference(value) {
    if (value === null || value === undefined) return '—';
    const amount = Math.round(store.num(value));
    if (!amount) return '$0';
    return amount > 0 ? `+${money(amount)}` : `-${money(Math.abs(amount))}`;
  }

  function reconciliationStatusMarkup(item) {
    const historyRecord = item.status === 'history-pending';
    return `<div class="bank-reconciliation-status-stack">
      <span class="bank-reconciliation-status is-${esc(item.statusGroup)}${historyRecord ? ' is-history-record' : ''}">${esc(item.statusLabel)}</span>
      ${historyRecord ? '<small class="bank-reconciliation-status-note">僅供核對</small>' : ''}
    </div>`;
  }

  function reconciliationDescriptionMarkup(item) {
    const historySummary = item.status === 'history-pending' && item.rawSourceType === 'legacy-payment-summary';
    const content = historySummary
      ? '<div class="bank-reconciliation-history-copy"><strong>歷史付款紀錄</strong><small>舊系統留下的紀錄，只供查帳，不影響銀行餘額。</small></div>'
      : `<p>${esc(item.description)}</p>`;
    return `${content}${reconciliationTechnicalInfo(item)}`;
  }

  function reconciliationDirection(item) {
    return {
      text: item.direction === 'in' ? '收入' : item.direction === 'out' ? '支出' : '未辨識',
      className: item.direction === 'in' ? 'is-income' : item.direction === 'out' ? 'is-expense' : 'is-unknown'
    };
  }

  function reconciliationResultText(item) {
    if (item.status === 'employee-cash-pending') return '待繳回公司';
    if (item.status === 'conflict') return '! 銀行資料不一致，請確認';
    if (item.status === 'normal' && item.sourceLabel === '客戶扣款') return '✓ 純扣款，無銀行入帳';
    if (item.status === 'normal') return '✓ 金額已對上';
    if (item.status === 'history-normal') {
      if (item.sourceKind === 'salary') return '✓ 薪資與銀行金額已對上';
      if (item.sourceKind === 'payable' && /材料、發票/.test(item.description || '')) return '✓ 材料、發票與銀行金額已對上';
      if (item.sourceKind === 'receipt' || item.sourceKind === 'retention') return '✓ 收款與銀行金額已對上';
      return '✓ 付款與銀行金額已對上';
    }
    if (item.status === 'history-pending') return '○ 僅供查帳';
    if (item.status === 'missing-bank') return '! 銀行紀錄找不到，請確認';
    if (item.rawSourceType === 'receivable_summary') return '! 收款與入帳待核對';
    if (item.status === 'missing-source') return '! 原帳務資料找不到，請確認';
    if (item.status === 'mismatch') return '! 金額不同，請確認';
    if (item.status === 'duplicate') return '! 可能重複入帳，請確認';
    return '! 請人工確認';
  }

  function reconciliationPurposeMarkup(item) {
    const direction = reconciliationDirection(item);
    return `<div class="bank-reconciliation-purpose"><strong>${esc(item.sourceLabel)}</strong><small><span class="bank-direction ${direction.className}">${esc(direction.text)}</span></small></div>`;
  }

  function reconciliationResultMarkup(item) {
    return `<div class="bank-reconciliation-result is-${esc(item.statusGroup)}"><strong>${esc(reconciliationResultText(item))}</strong>
      <details><summary>查看詳情</summary><div>${reconciliationDescriptionMarkup(item)}</div></details>
    </div>`;
  }

  function renderReconciliationItemRow(item) {
    return `<tr data-reconciliation-status="${esc(item.status)}" data-reconciliation-source="${esc(item.sourceKind)}">
      <td class="bank-date">${esc(item.date || '—')}</td>
      <td class="bank-counterparty"><strong>${esc(item.party || '—')}</strong>${item.project ? `<small>${esc(item.project)}</small>` : ''}${item.sourceNo ? `<small>${esc(item.sourceNo)}</small>` : ''}</td>
      <td>${reconciliationPurposeMarkup(item)}</td>
      <td class="num">${item.accountingAmount === null ? '—' : money(item.accountingAmount)}</td>
      <td class="num">${item.bankAmount === null ? '—' : money(item.bankAmount)}</td>
      <td>${reconciliationResultMarkup(item)}</td>
    </tr>`;
  }

  function renderHistoryGroupDetail(group) {
    const rows = group.items.map((item) => `<tr>
      <td>${esc(item.date || '—')}</td>
      <td>${esc(item.party || '—')}${item.project ? `<small>${esc(item.project)}</small>` : ''}</td>
      <td>${esc(item.sourceNo || '—')}</td>
      <td class="num">${item.accountingAmount === null ? '—' : money(item.accountingAmount)}</td>
      <td>${reconciliationTechnicalInfo(item)}</td>
    </tr>`).join('');
    return `<tr class="bank-reconciliation-group-detail" id="${esc(group.id)}-detail" data-bank-history-group-detail="${esc(group.id)}" hidden>
      <td colspan="6"><section class="bank-history-group-panel">
        <header><strong>原始 ${group.items.length} 筆歷史付款紀錄</strong><span>以下保留每筆原始內容，方便逐筆查帳。</span></header>
        <div class="bank-history-group-scroll"><table>
          <thead><tr><th>原日期</th><th>原對象／案場</th><th>原來源單號</th><th class="num">原帳務金額</th><th>技術資訊</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
      </section></td>
    </tr>`;
  }

  function renderHistoryGroupRows(group) {
    const item = group.item;
    const count = group.items.length;
    return `<tr class="bank-reconciliation-group-row" data-reconciliation-status="${esc(item.status)}" data-reconciliation-source="${esc(item.sourceKind)}" data-bank-history-group-count="${count}">
      <td class="bank-date">${esc(item.date || '—')}</td>
      <td class="bank-counterparty"><strong>${esc(item.party || '—')}</strong>${item.project ? `<small>${esc(item.project)}</small>` : ''}${item.sourceNo ? `<small>${esc(item.sourceNo)}</small>` : ''}</td>
      <td>${reconciliationPurposeMarkup(item)}</td>
      <td class="num">${money(item.accountingAmount)}</td>
      <td class="num">—</td>
      <td><div class="bank-history-group-summary">
        <div><strong>○ 僅供查帳</strong><small>共 ${count} 筆歷史付款紀錄</small></div>
        <button type="button" data-bank-history-group-toggle="${esc(group.id)}" data-bank-history-group-count="${count}" aria-expanded="false" aria-controls="${esc(group.id)}-detail"><span data-bank-history-group-label>查看 ${count} 筆</span><span aria-hidden="true">▾</span></button>
      </div></td>
    </tr>${renderHistoryGroupDetail(group)}`;
  }

  function renderReconciliationRows(display) {
    if (!display.rows.length) return '<tr><td colspan="6" class="billing-empty">沒有符合目前篩選條件的對帳資料。</td></tr>';
    return display.rows.map((row) => row.type === 'history-group' ? renderHistoryGroupRows(row) : renderReconciliationItemRow(row.item)).join('');
  }

  function renderReconciliationMobileFields(item) {
    return `<header class="bank-reconciliation-mobile-head"><div><span>日期</span><strong>${esc(item.date || '—')}</strong></div>${reconciliationStatusMarkup(item)}</header>
      <section class="bank-reconciliation-mobile-party"><span>對象</span><strong>${esc(item.party || '—')}</strong>${item.project ? `<small>案場：${esc(item.project)}</small>` : ''}${item.sourceNo ? `<small>單號：${esc(item.sourceNo)}</small>` : ''}</section>
      <section class="bank-reconciliation-mobile-purpose">${reconciliationPurposeMarkup(item)}</section>
      <section class="bank-reconciliation-mobile-amounts">
        <div><span>帳務金額</span><strong>${item.accountingAmount === null ? '—' : money(item.accountingAmount)}</strong></div>
        <div><span>銀行金額</span><strong>${item.bankAmount === null ? '—' : money(item.bankAmount)}</strong></div>
        <div><span>差額</span><strong>${reconciliationDifference(item.difference)}</strong></div>
      </section>`;
  }

  function renderHistoryGroupMobileCard(group) {
    const item = group.item;
    const count = group.items.length;
    const target = `${group.id}-mobile`;
    return `<article class="bank-reconciliation-mobile-card is-${esc(item.statusGroup)}" data-reconciliation-status="${esc(item.status)}" data-reconciliation-source="${esc(item.sourceKind)}" data-bank-history-group-count="${count}">
      ${renderReconciliationMobileFields(item)}
      <div class="bank-reconciliation-mobile-group-summary"><strong>${esc(reconciliationResultText(item))}</strong><p>共 ${count} 筆歷史付款紀錄；僅供查帳，不影響銀行餘額。</p>
        <button type="button" data-bank-history-group-toggle="${esc(target)}" data-bank-history-group-count="${count}" aria-expanded="false" aria-controls="${esc(target)}-detail"><span data-bank-history-group-label>查看 ${count} 筆</span></button>
      </div>
      <div class="bank-reconciliation-mobile-group-detail" id="${esc(target)}-detail" data-bank-history-group-detail="${esc(target)}" hidden>
        ${group.items.map((original) => `<section class="bank-reconciliation-mobile-original">
          <dl><div><dt>原日期</dt><dd>${esc(original.date || '—')}</dd></div><div><dt>原對象</dt><dd>${esc(original.party || '—')}</dd></div>${original.project ? `<div><dt>原案場</dt><dd>${esc(original.project)}</dd></div>` : ''}<div><dt>原來源單號</dt><dd>${esc(original.sourceNo || '—')}</dd></div><div><dt>原帳務金額</dt><dd>${original.accountingAmount === null ? '—' : money(original.accountingAmount)}</dd></div></dl>
          ${reconciliationTechnicalInfo(original)}
        </section>`).join('')}
      </div>
    </article>`;
  }

  function renderReconciliationMobileCards(display) {
    if (!display.rows.length) return '<p class="bank-reconciliation-mobile-empty">沒有符合目前篩選條件的對帳資料。</p>';
    return display.rows.map((row) => {
      if (row.type === 'history-group') return renderHistoryGroupMobileCard(row);
      const item = row.item;
      return `<article class="bank-reconciliation-mobile-card is-${esc(item.statusGroup)}" data-reconciliation-status="${esc(item.status)}" data-reconciliation-source="${esc(item.sourceKind)}">
        ${renderReconciliationMobileFields(item)}
        <section class="bank-reconciliation-mobile-result">${reconciliationResultMarkup(item)}</section>
      </article>`;
    }).join('');
  }

  function renderReconciliationTable(items, options = {}) {
    const display = reconciliationDisplayModel(items);
    return `<section class="commission-panel billing-list-panel bank-reconciliation-panel ${esc(options.className || '')}" data-history-record-count="${display.historyRecordCount}" data-history-group-count="${display.historyGroupCount}" data-display-row-count="${display.rows.length}">
      <header class="project-section-title"><div><h2>${esc(options.title || '對帳資料')}</h2>${options.note ? `<p>${esc(options.note)}</p>` : ''}</div>${options.countLabel ? `<strong class="bank-reconciliation-section-count">${esc(options.countLabel)}</strong>` : ''}</header>
      <div class="commission-table-wrap bank-reconciliation-scroll bank-reconciliation-desktop"><table class="commission-table bank-reconciliation-table bank-reconciliation-overview-table">
        <thead><tr><th>日期</th><th>對象</th><th>用途</th><th class="num">帳務金額</th><th class="num">銀行金額</th><th>核對結果</th></tr></thead>
        <tbody>${renderReconciliationRows(display)}</tbody>
      </table></div>
      <div class="bank-reconciliation-mobile-list" aria-label="銀行對帳清單">${renderReconciliationMobileCards(display)}</div>
    </section>`;
  }

  function renderReconciliation(state, actualBalance, review) {
    const view = bankReconciliationView(state, review);
    const visibleItems = reconciliationVisibleItems(view);
    const issueItems = visibleItems.filter(item => item.statusGroup === 'abnormal');
    const pending = visibleItems.filter(item => item.status === 'employee-cash-pending');
    const pendingSection = pending.length ? renderReconciliationTable(pending, {
      title: '員工代收待繳回', note: '繳回公司後才列入銀行流水。', countLabel: `共 ${pending.length} 筆`, className: 'is-history'
    }) : '';
    const historyItems = visibleItems.filter((item) => item.status === 'history-pending');
    const normalItems = visibleItems.filter((item) => item.status === 'normal' || item.status === 'history-normal');
    const historyDisplay = reconciliationDisplayModel(historyItems);
    const checks = view.sourceChecks;
    const issueSection = issueItems.length
      ? renderReconciliationTable(issueItems, { title: '需要處理', note: '只列出需要人工確認的銀行對帳問題。', countLabel: `共 ${issueItems.length} 筆`, className: 'is-issues' })
      : view.abnormalCount === 0
        ? `<section class="commission-panel bank-reconciliation-empty-success" data-bank-reconciliation-issues-empty="true"><strong>✓ 目前沒有需要處理的銀行對帳問題。</strong><span>收付款與銀行紀錄目前沒有發現異常</span></section>`
        : `<section class="commission-panel bank-reconciliation-empty-success is-filtered" data-bank-reconciliation-issues-filtered="true"><strong>目前篩選條件下沒有需要處理的項目。</strong><span>完整資料仍有 ${view.abnormalCount} 筆需要人工確認</span></section>`;
    const historySection = renderReconciliationTable(historyItems, {
      title: '歷史紀錄',
      note: '舊系統留下的紀錄，僅供查帳，不影響銀行餘額。',
      countLabel: historyDisplay.historyRecordCount ? `${historyDisplay.historyRecordCount} 筆紀錄，共 ${historyDisplay.historyGroupCount} 組` : '0 筆',
      className: 'is-history'
    });
    const normalSection = `<details class="bank-reconciliation-normal-section" data-bank-reconciliation-normal-section ${reconciliationNormalOpen ? 'open' : ''}>
      <summary><span><strong>已核對正常</strong><small>銀行金額已核對，平常可保持收合。</small></span><span class="bank-reconciliation-normal-action" role="button" tabindex="0" data-bank-reconciliation-normal-toggle aria-expanded="${reconciliationNormalOpen}">共 ${normalItems.length} 筆　${reconciliationNormalOpen ? '收合' : '查看'}</span></summary>
      ${renderReconciliationTable(normalItems, { title: '已核對正常明細', note: '包含一般正常資料與已驗證的歷史資料。', countLabel: `共 ${normalItems.length} 筆`, className: 'is-normal' })}
    </details>`;
    return `<section class="bank-reconciliation-heading">
      <div><h2>銀行對帳中心</h2><p>逐筆比對收付款與銀行紀錄；本頁只供查看，不會修改任何資料。</p></div>
      <span class="bank-reconciliation-current-balance">目前銀行餘額 <strong>${money(actualBalance)}</strong></span>
    </section>
    ${renderReconciliationSummary(view)}
    ${renderReconciliationFilters(view)}
    <div class="bank-reconciliation-sections" data-receipt-check-count="${checks.receiptCount}" data-payable-check-count="${checks.payablePaymentCount}" data-salary-check-count="${checks.salaryPaymentCount}" data-legacy-summary-count="${checks.legacySummaryCount}" data-visible-raw-count="${visibleItems.length}" data-history-record-count="${historyDisplay.historyRecordCount}" data-history-group-count="${historyDisplay.historyGroupCount}">
      ${issueSection}
      ${pendingSection}
      ${historySection}
      ${normalSection}
    </div>`;
  }

  function render() {
    if (!active) return;
    const state = store.getState();
    selectedMonth = normalizeMonth(selectedMonth);
    const actualBalance = state.banks.reduce((sum, row) => sum + store.num(row.balance), 0);
    const accountName = state.banks.length === 1 ? bankName(state.banks[0]) : `${state.banks.length} 個銀行帳戶`;
    const app = $('#banksApp');
    if (!app) return;

    const review = receiptReview(state);
    app.innerHTML = `<section class="commissions-heading bank-ledger-heading">
      <div><h1>銀行查帳</h1><p>依月份查看銀行收支與逐筆餘額</p></div>
    </section>
    ${activeBankView === 'ledger' ? `<section class="bank-current-balance-card" aria-label="目前銀行餘額">
      <div class="bank-current-balance-amount"><span>目前銀行餘額</span><strong>${money(actualBalance)}</strong></div>
      <div class="bank-current-balance-context"><strong>${esc(accountName)}</strong><span>依目前全部銀行收支計算</span></div>
    </section>` : ''}
    ${renderBankTabs()}
    ${periodNotice(review, activeBankView==='ledger' ? selectedMonth : '', true)}
    ${activeBankView === 'reconciliation' ? renderReconciliation(state, actualBalance, review) : renderLedger(state, review)}`;
    window.KusheIcons?.render(app);
  }

  function bind() {
    if (bound) return;
    const app = $('#banksApp');
    if (!app) return;
    bound = true;
    app.addEventListener('click', (event) => {
      const normalSummary = event.target.closest('[data-bank-reconciliation-normal-section] > summary');
      if (normalSummary) {
        event.preventDefault();
        if (!event.target.closest('[data-bank-reconciliation-normal-toggle]')) return;
        reconciliationNormalOpen = !reconciliationNormalOpen;
        render();
        return;
      }
      const historyGroupButton = event.target.closest('[data-bank-history-group-toggle]');
      if (historyGroupButton) {
        const groupId = historyGroupButton.dataset.bankHistoryGroupToggle;
        const detail = app.querySelector(`[data-bank-history-group-detail="${groupId}"]`);
        if (!detail) return;
        const opening = detail.hidden;
        detail.hidden = !opening;
        historyGroupButton.setAttribute('aria-expanded', String(opening));
        historyGroupButton.classList.toggle('is-expanded', opening);
        const count = historyGroupButton.dataset.bankHistoryGroupCount;
        const label = historyGroupButton.querySelector('[data-bank-history-group-label]');
        if (label) label.textContent = `${opening ? '收合' : '查看'} ${count} 筆`;
        return;
      }
      const viewButton = event.target.closest('[data-bank-view]');
      if (viewButton) {
        const nextView = viewButton.dataset.bankView === 'reconciliation' ? 'reconciliation' : 'ledger';
        if (nextView !== activeBankView) reconciliationNormalOpen = false;
        activeBankView = nextView;
        render();
        return;
      }
      const quickButton = event.target.closest('[data-bank-reconciliation-quick]');
      if (quickButton) {
        const attentionOnly = quickButton.dataset.bankReconciliationQuick === 'attention';
        reconciliationFilters.status = attentionOnly ? 'attention' : 'all';
        if (!attentionOnly) {
          reconciliationFilters.month = '';
          reconciliationFilters.direction = 'all';
          reconciliationFilters.source = 'all';
          reconciliationFilters.keyword = '';
        }
        render();
        return;
      }
      const button = event.target.closest('[data-bank-month-action]');
      if (!button || button.disabled) return;
      const action = button.dataset.bankMonthAction;
      if (action === 'previous') selectedMonth = shiftMonth(selectedMonth, -1);
      if (action === 'next') selectedMonth = normalizeMonth(shiftMonth(selectedMonth, 1));
      if (action === 'today') selectedMonth = businessMonth();
      render();
    });
    app.addEventListener('change', (event) => {
      if (event.target.matches('[data-bank-month-input]')) {
        selectedMonth = normalizeMonth(event.target.value);
        render();
        return;
      }
      const filter = event.target.closest('[data-bank-reconciliation-filter]');
      if (!filter) return;
      reconciliationFilters[filter.dataset.bankReconciliationFilter] = filter.value;
      render();
    });
    app.addEventListener('keydown', (event) => {
      const normalToggle = event.target.closest('[data-bank-reconciliation-normal-toggle]');
      if (!normalToggle || !['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      reconciliationNormalOpen = !reconciliationNormalOpen;
      render();
      app.querySelector('[data-bank-reconciliation-normal-toggle]')?.focus();
    });
    const scheduleReconciliationKeywordSearch = (filter) => {
      const value = filter.value;
      if (value === reconciliationFilters.keyword) return;
      const cursor = filter.selectionStart ?? value.length;
      reconciliationFilters.keyword = value;
      clearTimeout(reconciliationSearchTimer);
      reconciliationSearchTimer = setTimeout(() => {
        reconciliationSearchTimer = null;
        render();
        const replacement = app.querySelector('[data-bank-reconciliation-filter="keyword"]');
        replacement?.focus();
        if (replacement) {
          const position = Math.min(cursor, replacement.value.length);
          replacement.setSelectionRange(position, position);
        }
      }, 120);
    };
    app.addEventListener('compositionstart', (event) => {
      const filter = event.target.closest('[data-bank-reconciliation-filter="keyword"]');
      if (!filter) return;
      reconciliationSearchComposing = true;
      clearTimeout(reconciliationSearchTimer);
      reconciliationSearchTimer = null;
    });
    app.addEventListener('compositionend', (event) => {
      const filter = event.target.closest('[data-bank-reconciliation-filter="keyword"]');
      if (!filter) return;
      reconciliationSearchComposing = false;
      scheduleReconciliationKeywordSearch(filter);
    });
    app.addEventListener('input', (event) => {
      const filter = event.target.closest('[data-bank-reconciliation-filter="keyword"]');
      if (!filter || reconciliationSearchComposing || event.isComposing) return;
      scheduleReconciliationKeywordSearch(filter);
    });
  }

  async function activate() {
    active = true;
    if (!ready) {
      await store.load();
      ready = true;
    }
    bind();
    render();
  }

  function deactivate() {
    active = false;
  }

  window.addEventListener('kushe:data-updated', render);
  window.KusheBanks = { activate, deactivate, render, payableDebitIssue, receiptReview, periodNotice };

  // P21: read-only KPI destinations; original calculations and save paths are unchanged.

  window.KusheKpi.register('banks',{anchor:'.bank-month-summary',active:()=>active,read(action){
    const data=store.getState(),month=selectedMonth,problems=bankPostingIssues(data),view=bankMonthView(data,month,data.banks,problems);
    if(['opening','closing'].includes(action))return {title:month+' 各銀行餘額明細',scope:'沿用月初＋本月收入－本月支出；不是修改銀行餘額。',columns:['銀行','月初餘額','本月收入','本月支出','期末餘額'],rows:data.banks.map(bank=>{const v=bankMonthView(data,month,[bank],problems);return {id:bank.id,cells:[bankName(bank),money(v.monthOpening),money(v.monthIncome),money(v.monthExpense),money(v.monthClosing)]}})};
    if(!['income','expense'].includes(action))return null;
    return {title:month+' '+(action==='income'?'銀行收入':'銀行支出')+'流水',scope:'與銀行摘要同一月份及正式銀行帳戶；只查看，不新增入帳。',columns:['日期','銀行','來源','對象','案場','說明','金額'],rows:view.rows.filter(r=>r.direction===(action==='income'?'in':'out')).map(({row,bank})=>({id:row.id,cells:[row.date,bankName(bank),sourceLabel(row),customerCounterparty(row,row.customerName||row.vendorName||row.employeeName||'',data),row.projectName,descriptionLabel(row,data),money(transactionAmount(row))]}))};
  }});
  window.KusheKpi.register('reconciliation',{anchor:'.bank-reconciliation-summary,.bank-reconciliation-breakdown',active:()=>active,read(action){
    const v=bankReconciliationView(store.getState()),tests={issues:r=>r.statusGroup==='abnormal',history:r=>r.status==='history-pending','normal-group':r=>r.status==='normal'||r.status==='history-normal'};
    const test=tests[action]||(Object.hasOwn(RECONCILIATION_STATUSES,action)?r=>r.status===action:null);if(!test)return null;
    return {title:'銀行對帳來源明細',scope:'與對帳字卡相同的完整資料範圍；只是查詢，不修復、不刪除或新增銀行交易。',columns:['日期','來源','單號','對象','案場','狀態','帳務金額','銀行金額','差額'],rows:v.items.filter(test).map(r=>({id:r.id,cells:[r.date,r.sourceLabel,r.sourceNo,r.party,r.project,r.statusLabel,r.accountingAmount==null?'—':money(r.accountingAmount),r.bankAmount==null?'—':money(r.bankAmount),r.difference==null?'—':money(r.difference)]}))};
  }});

}());
