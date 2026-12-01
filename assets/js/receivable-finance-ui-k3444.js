/* K34.4.4 — read-only finance presentation. Original receipts, source entries,
   amount projection, invoice/retention workflows and event handlers stay unchanged. */
(function () {
  'use strict';
  const previous = window.KusheReceivableList;
  if (typeof previous?.mount !== 'function') return;

  function el(tag, className, text) {
    const value = document.createElement(tag);
    if (className) value.className = className;
    if (text !== undefined) value.textContent = String(text);
    return value;
  }
  const good = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  const keyOf = node => String(node?.dataset?.arRecord || '');
  const moneyOf = (ui, number) => good(number) ? ui.money(number) : '待核對';

  function factsFor(model, ui) {
    if (!model || typeof ui?.money !== 'function') return null;
    const due = model.outstanding;
    const retentionDue = model.retentionOutstanding;
    const retention = model.retention;
    const received = model.received ?? model.row?.received;
    const invalid = model.row?.financial?.valid === false ||
      ![due, retentionDue, retention, received].every(good);
    if (invalid) {
      return {
        valid: false,
        primary: '本期待核對',
        retentionStatus: '保留款待核對',
        retentionText: '保留款待核對',
        summary: '帳款來源或金額待核對，請先確認請款、折讓與收款紀錄。',
        overdue: false
      };
    }
    const current = due === 0 ? '本期已沖銷' : received > 0 ? '本期部分沖銷' : '本期未收';
    const retentionStatus = retentionDue > 0 ? '保留款待收'
      : retention > 0 ? '保留款已收回' : '無保留款';
    const retentionText = retentionDue > 0 ? '保留款待收 ' + moneyOf(ui, retentionDue) : retentionStatus;
    let summary;
    if (due > 0 && retentionDue > 0) {
      summary = '本期請款尚有 ' + moneyOf(ui, due) + ' 未收，另有保留款 ' + moneyOf(ui, retentionDue) + ' 待收。';
    } else if (due === 0 && retentionDue > 0) {
      summary = '本期請款已全數沖銷，另有保留款 ' + moneyOf(ui, retentionDue) + ' 待收。';
    } else if (due > 0) {
      summary = '本期請款尚有 ' + moneyOf(ui, due) + ' 未收；' +
        (retention > 0 ? '保留款已收回。' : '此筆無保留款。');
    } else {
      summary = retention > 0 ? '本期請款與保留款均已收回。' : '本期請款已沖銷，此筆無保留款。';
    }
    return {valid: true, primary: current, retentionStatus, retentionText, summary, overdue: due > 0};
  }

  function updateListStatus(record, model, ui) {
    const status = record.querySelector(':scope > .ar-record-summary .ar-status');
    const label = status?.querySelector(':scope > strong');
    if (!label || status.dataset.k3444) return;
    const data = factsFor(model, ui);
    if (!data) return;
    label.textContent = data.primary;
    status.dataset.k3444 = 'true';
    status.classList.add('ar-k3444-dual-status');
    // A retention balance is not part of the current-period cleared amount.
    if (data.retentionStatus === '保留款待收' || !data.valid) {
      const chip = el('span', 'ar-k3444-retention-chip', data.retentionStatus);
      chip.title = data.retentionText;
      chip.setAttribute('aria-label', data.retentionText);
      status.append(chip);
    }
    status.dataset.tone = !data.valid ? 'review' : !data.overdue ? 'settled' : model.received > 0 ? 'partial' : 'open';
  }

  function updateHero(record, model, ui) {
    if (!record.open) return;
    const hero = record.querySelector(':scope > .ar-record-body > .ar-k342-hero');
    if (!hero || hero.dataset.k3444) return;
    const data = factsFor(model, ui);
    if (!data) return;
    const top = hero.querySelector(':scope > .ar-k342-hero-top');
    const tags = top?.querySelector('.ar-k342-hero-tags');
    const state = tags?.querySelector('.ar-k342-state');
    if (!top || !tags || !state) return;
    hero.dataset.k3444 = 'true';
    hero.classList.add('ar-k3444-finance-hero');
    state.textContent = data.primary;
    state.classList.add('ar-k3444-period-tag');
    state.dataset.tone = !data.valid ? 'review' : model.outstanding > 0 ? 'open' : 'settled';
    const retention = el('span', 'ar-k3444-retention-tag', data.retentionText);
    retention.dataset.tone = !data.valid ? 'review' :
      model.retentionOutstanding > 0 ? 'pending' : 'done';
    tags.insertBefore(retention, tags.querySelector('.ar-k342-invoice') || null);
    const conclusion = el('p', 'ar-k3444-conclusion', data.summary);
    conclusion.setAttribute('role', 'status');
    top.after(conclusion);
    const grid = hero.querySelector('.ar-k342-metrics');
    if (!grid) return;
    const records = new Map([...grid.children].map(item => [item.querySelector('dt')?.textContent.trim(), item]));
    const order = [
      ['本期未沖銷', '本期未收', 'due'],
      ['保留款待收', '保留款待收', 'retention'],
      ['本期已沖銷', '本期已沖銷', 'received'],
      ['調整後請款金額', '調整後請款金額', 'gross']
    ];
    for (const [originalLabel, newLabel, type] of order) {
      const item = records.get(originalLabel);
      if (!item) continue;
      item.querySelector('dt').textContent = newLabel;
      item.classList.add('ar-k3444-value', 'ar-k3444-value-' + type);
      if (!data.valid) {
        const dd = item.querySelector('dd');
        if (dd) dd.textContent = '待核對';
      }
      grid.append(item); // Move original amount nodes; do not recalculate balances.
    }
  }

  function updateGroupStatus(group, models) {
    const container = group.querySelector(':scope > .ar-k343-project-summary .ar-k343-project-status');
    if (!container || container.dataset.k3444) return;
    const modelsUnderGroup = [...group.querySelectorAll('.ar-record[data-ar-record^="ar:"]')]
      .map(node => models.get(keyOf(node).slice(3))).filter(Boolean);
    if (!modelsUnderGroup.length) return;
    const anyReview = modelsUnderGroup.some(m => m.row?.financial?.valid === false ||
      !good(m.retentionOutstanding));
    const hasDueRetention = modelsUnderGroup.some(m => good(m.retentionOutstanding) && m.retentionOutstanding > 0);
    container.dataset.k3444 = 'true';
    if (anyReview || hasDueRetention) {
      const msg = anyReview ? '保留款待核對' : '含保留款待收';
      const indicator = el('span', 'ar-k3444-retention-chip', msg);
      indicator.title = '請展開各張原請款單，逐筆核對保留款。';
      container.append(indicator);
      container.classList.add('ar-k3444-dual-status');
    }
    // Do not sum multiple billing documents here: an external merge may own originals.
  }

  function enhance(root, models, ui) {
    if (!root || !(models instanceof Map) || typeof ui?.money !== 'function') return;
    for (const record of root.querySelectorAll('.ar-record[data-ar-record^="ar:"]')) {
      const model = models.get(keyOf(record).slice(3));
      if (!model) continue;
      updateListStatus(record, model, ui);
      record.addEventListener('toggle', event => {
        if (event.target === record && record.open) {
          queueMicrotask(() => updateHero(record, model, ui));
        }
      });
      if (record.open) queueMicrotask(() => updateHero(record, model, ui));
    }
    for (const group of root.querySelectorAll('.ar-k343-project-group')) {
      updateGroupStatus(group, models);
    }
  }

  window.KusheReceivableFinanceUiK3444 = Object.freeze({
    enhance, updateListStatus, updateHero, factsFor
  });
  window.KusheReceivableList = Object.freeze({
    mount(root, models, ui) {
      const result = previous.mount(root, models, ui);
      enhance(root, models, ui);
      return result;
    }
  });
}());
