(function () {
  'use strict';

  // K31 is a read-only document projection. The Store remains the sole owner
  // of allowance arithmetic and source validation. No ledger or source record
  // is copied to the customer document, and no save method is called here.
  const SCHEMA = 'kushe-billing-adjustment-print-v1';
  const KEYS = Object.freeze(['untaxed', 'tax', 'grossTotal', 'retention', 'receivable']);
  const SETTLEMENT_KEYS = Object.freeze(['received', 'outstanding', 'retentionReceived', 'retentionOutstanding', 'pendingChequeReserved', 'available']);
  const text = value => String(value ?? '').trim();
  const zero = () => Object.fromEntries(KEYS.map(key => [key, 0]));
  const fail = message => { throw new Error(message || '折讓後請款金額尚未通過核對，請返回原請款重新開啟。'); };

  function integer(value) {
    if (!Number.isSafeInteger(value) || value < 0) fail('請款／折讓金額必須是已核定的非負整數。');
    return value;
  }

  function amounts(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail();
    const result = Object.fromEntries(KEYS.map(key => [key, integer(value[key])]));
    if (!Number.isSafeInteger(result.untaxed + result.tax) || result.untaxed + result.tax !== result.grossTotal ||
        result.grossTotal - result.retention !== result.receivable) fail('未稅、稅額、總額、保留款與應收金額不一致，已停止匯出。');
    return result;
  }

  function sameAmounts(left, right) {
    return KEYS.every(key => left[key] === right[key]);
  }

  function date(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('折讓核定日期無法核對。');
    const stamp = Date.parse(value + 'T00:00:00.000Z');
    if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== value) fail('折讓核定日期無法核對。');
    return value;
  }

  function edition(options) {
    const value = options?.edition ?? 'current';
    if (!['current', 'original'].includes(value)) fail('請款版本不明，請由原請款重新開啟。');
    return value;
  }

  function validate(value, expectedOriginal) {
    if (!value || value.schema !== SCHEMA || !['current', 'original'].includes(value.edition)) fail('請款調整摘要格式不完整，已停止匯出。');
    const original = amounts(value.original), adjustment = amounts(value.adjustment), effective = amounts(value.effective);
    if (!KEYS.every(key => original[key] - adjustment[key] === effective[key])) fail('原請款減去累計折讓，與調整後金額不同，已停止匯出。');
    if (expectedOriginal !== undefined && !sameAmounts(original, amounts(expectedOriginal))) fail('調整摘要與原請款明細所屬金額不同，已停止匯出。');
    if (!Number.isSafeInteger(value.eventCount) || value.eventCount <= 0 || typeof value.hasActiveAllowance !== 'boolean') fail('折讓歷程摘要無法核對。');
    if (!value.hasActiveAllowance && KEYS.some(key => adjustment[key] !== 0)) fail('已撤銷折讓仍有減額，已停止匯出。');
    let settlement = null;
    if (value.settlement !== null) {
      if (!value.settlement || typeof value.settlement !== 'object' || Array.isArray(value.settlement)) fail('目前收款資料不完整，已停止匯出。');
      settlement = Object.fromEntries(SETTLEMENT_KEYS.map(key => [key, integer(value.settlement[key])]));
      if (settlement.received + settlement.outstanding !== effective.receivable ||
          settlement.retentionReceived + settlement.retentionOutstanding !== effective.retention ||
          settlement.available + settlement.pendingChequeReserved !== settlement.outstanding) fail('已沖銷、待收與待兌現支票金額不一致，已停止匯出。');
    }
    // Whitelist the public fields; caller-supplied/private metadata never passes
    // through this boundary to a print URL or PDF.
    return {schema: SCHEMA, edition: value.edition, original, adjustment, effective, settlement,
      adjustmentDate: date(value.adjustmentDate), eventCount: value.eventCount,
      hasActiveAllowance: value.hasActiveAllowance};
  }

  function amountsFromView(view) {
    return {untaxed: view?.salesAmount, tax: view?.taxAmount, grossTotal: view?.totalAmount,
      retention: view?.retentionAmount, receivable: view?.receivableAmount};
  }

  function displayAmounts(view) {
    if (!view?.billingAdjustment) return amountsFromView(view);
    const projection = validate(view.billingAdjustment, amountsFromView(view));
    return {...(projection.edition === 'current' ? projection.effective : projection.original)};
  }

  function storeAndState() {
    const store = window.KuSheERPStore;
    if (typeof store?.getState !== 'function') fail('請款資料尚未載入，請重新開啟。');
    const state = store.getState();
    if (!state || typeof state !== 'object') fail('請款資料尚未載入，請重新開啟。');
    return {store, state};
  }

  function ledgerRows(store, state) {
    const raw = state.meta?.billingAllowances;
    if (raw === undefined || Array.isArray(raw) && raw.length === 0) return [];
    if (!Array.isArray(raw) || typeof store.allowanceAccountingRows !== 'function') fail('折讓核對元件未完整載入，請重新整理。');
    const rows = store.allowanceAccountingRows(state);
    if (!Array.isArray(rows) || !rows.length) fail('折讓紀錄來源不完整，已停止匯出。');
    return rows;
  }

  function financial(store, state, id) {
    if (typeof store.billingFinancialState !== 'function') fail('折讓核對元件未完整載入，請重新整理。');
    const result = store.billingFinancialState(id, state);
    if (result?.valid !== true) fail((result?.issues || []).map(issue => typeof issue === 'string' ? issue : issue?.message || '').filter(Boolean).join('；') || '原請款或收款來源待核對，已停止匯出。');
    if (String(result.billingId) !== id) fail('折讓摘要與原請款來源不一致。');
    return result;
  }

  function fromFinancial(result, options) {
    if (!result.hasAllowanceHistory || !Array.isArray(result.history) || !result.history.length) fail('折讓歷程無法對應原請款，已停止匯出。');
    const dates = result.history.map(event => date(event.date)).sort();
    return validate({schema: SCHEMA, edition: edition(options), original: result.original,
      adjustment: result.adjustment, effective: result.effective, settlement: result.settlement,
      adjustmentDate: dates.at(-1), eventCount: result.history.length,
      hasActiveAllowance: result.hasAllowance === true});
  }

  function forBilling(billingId, options = {}) {
    edition(options);
    const {store, state} = storeAndState(), id = text(billingId), rows = ledgerRows(store, state);
    if (!rows.some(row => String(row.billingId) === id)) return null;
    return fromFinancial(financial(store, state, id), options);
  }

  function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
    return JSON.stringify(value);
  }

  function sourceIdentity(source) {
    // Invoice issue metadata and settlement are verified by the Store's current
    // read model; legitimate changes there do not alter the saved work scope.
    const keys = ['billingId', 'receivableId', 'number', 'date', 'customerId', 'customerName',
      'projectId', 'projectName', 'taxMode', 'anchors', 'originalLines'];
    if (!source || keys.some(key => source[key] === undefined)) fail('合併請款來源快照不完整，已停止匯出。');
    return Object.fromEntries(keys.map(key => [key, source[key]]));
  }

  function sameSourceIdentity(current, saved) {
    const liveIdentity = sourceIdentity(current), savedIdentity = sourceIdentity(saved);
    // A display-name update is allowed only for the same nonempty stable ID.
    // Compare every other identity field and leave both saved sources untouched.
    if (typeof liveIdentity.customerId === 'string' && liveIdentity.customerId.trim() &&
        liveIdentity.customerId === savedIdentity.customerId &&
        typeof liveIdentity.customerName === 'string' && typeof savedIdentity.customerName === 'string') {
      liveIdentity.customerName = savedIdentity.customerName;
    }
    return canonical(liveIdentity) === canonical(savedIdentity);
  }

  function add(target, input, keys) {
    keys.forEach(key => {
      target[key] += integer(input[key]);
      if (!Number.isSafeInteger(target[key])) fail('合併金額超過安全範圍，已停止匯出。');
    });
  }

  function forGroup(documentId, options = {}) {
    const selectedEdition = edition(options), {store, state} = storeAndState(), id = text(documentId);
    if (typeof store.externalBillingDocumentIndex !== 'function') fail('合併請款核對元件尚未載入。');
    const documents = store.externalBillingDocumentIndex().documents || [], matches = documents.filter(group => String(group.document?.id) === id);
    if (matches.length !== 1) fail('找不到唯一的合併請款，請重新開啟。');
    const group = matches[0], doc = group.document, ledger = ledgerRows(store, state);
    if (!Array.isArray(doc.sourceIds)) fail('合併請款來源不完整，已停止匯出。');
    const related = ledger.filter(row => doc.sourceIds.includes(String(row.billingId)));
    if (!related.length) return null;
    if (doc.status !== 'active' || group.canGroup !== true || group.issues?.length ||
        !Array.isArray(group.sources) || !Array.isArray(doc.sourceSnapshots) ||
        group.sources.length !== doc.sourceIds.length || doc.sourceSnapshots.length !== doc.sourceIds.length ||
        new Set(doc.sourceIds).size !== doc.sourceIds.length) fail('合併請款範圍或來源待核對，請先查看原保存版本。');
    const original = zero(), adjustment = zero(), effective = zero(), settlement = Object.fromEntries(SETTLEMENT_KEYS.map(key => [key, 0]));
    let hasActiveAllowance = false;
    for (const billingId of doc.sourceIds) {
      const current = group.sources.filter(source => source.document?.billingId === billingId), saved = doc.sourceSnapshots.filter(source => source.billingId === billingId);
      if (current.length !== 1 || saved.length !== 1 ||
          !sameSourceIdentity(current[0].document, saved[0])) fail('原請款身分、施工明細或原金額已變動，不能沿用此合併文件出具目前請款單。');
      const result = financial(store, state, String(billingId));
      if (!sameAmounts(amounts(saved[0].anchors), amounts(result.original))) fail('合併文件與原請款金額不一致，已停止匯出。');
      add(original, result.original, KEYS); add(adjustment, result.adjustment, KEYS); add(effective, result.effective, KEYS);
      add(settlement, result.settlement, SETTLEMENT_KEYS);
      hasActiveAllowance = hasActiveAllowance || result.hasAllowance === true;
    }
    if (!sameAmounts(original, amounts(doc.totals))) fail('合併文件原金額加總不同，已停止匯出。');
    return validate({schema: SCHEMA, edition: selectedEdition, original, adjustment, effective, settlement,
      adjustmentDate: related.map(row => date(row.date)).sort().at(-1),
      eventCount: new Set(related.map(row => row.eventId)).size, hasActiveAllowance});
  }

  function combine(views) {
    if (!Array.isArray(views) || views.length < 2) fail('合併請款至少需要兩張原單。');
    if (!views.some(view => view?.billingAdjustment)) return null;
    const projections = views.map(view => view.billingAdjustment ? validate(view.billingAdjustment, amountsFromView(view)) : null);
    const editions = [...new Set(projections.filter(Boolean).map(projection => projection.edition))];
    if (editions.length !== 1) fail('合併請款不能混用目前版與原留存版。');
    const original = zero(), adjustment = zero(), effective = zero();
    views.forEach((view, index) => {
      const projection = projections[index], source = amounts(amountsFromView(view));
      add(original, source, KEYS); add(adjustment, projection?.adjustment || zero(), KEYS);
      add(effective, projection?.effective || source, KEYS);
    });
    return validate({schema: SCHEMA, edition: editions[0], original, adjustment, effective,
      // Each original keeps its own validated settlement. This ad-hoc bundle
      // summarizes bill amounts without inventing a combined receivable account.
      settlement: null, adjustmentDate: projections.filter(Boolean).map(projection => projection.adjustmentDate).sort().at(-1),
      eventCount: projections.reduce((sum, projection) => sum + (projection?.eventCount || 0), 0),
      hasActiveAllowance: projections.some(projection => projection?.hasActiveAllowance)});
  }

  window.KusheBillingAdjustmentPrint = Object.freeze({schema: SCHEMA, forBilling, forGroup,
    validate, amountsFromView, displayAmounts, combine});
}());
