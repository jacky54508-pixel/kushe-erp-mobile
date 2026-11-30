/* K34.2: presentation-only detail layout, using the existing bound accounting controls. */
(function () {
  'use strict';
  const previous = window.KusheReceivableList;
  if (!previous || typeof previous.mount !== 'function') return;

  function element(tag, className, value) {
    const item = document.createElement(tag);
    if (className) item.className = className;
    if (value !== undefined) item.textContent = String(value);
    return item;
  }

  function section(label, className, open = false) {
    const wrapper = element('details', 'ar-k342-section ' + className);
    wrapper.open = open;
    wrapper.append(element('summary', 'ar-k342-section-title', label));
    return wrapper;
  }

  function detailHero(model, ui) {
    const hero = element('section', 'ar-k342-hero');
    hero.setAttribute('aria-label', '本筆應收帳款重點');
    const top = element('div', 'ar-k342-hero-top');
    const title = element('div', 'ar-k342-hero-identity');
    title.append(element('h3', '', model.projectName), element('span', '', model.sourceNo || '未填請款單號'));
    const tags = element('div', 'ar-k342-hero-tags');
    tags.append(element('span', 'ar-k342-state', model.statusText));
    tags.append(element('span', 'ar-k342-invoice', ui.invoiceLabel(model.row.invoiceStatus)));
    top.append(title, tags);
    const numbers = element('dl', 'ar-k342-metrics');
    const metrics = [
      ['調整後請款金額', model.row.billingGross],
      ['本期未沖銷', model.outstanding],
      ['本期已沖銷', model.row.received],
      ['保留款待收', model.retentionOutstanding]
    ];
    for (const [label, amount] of metrics) {
      const item = element('div', label === '本期未沖銷' ? 'ar-k342-metric is-outstanding' : 'ar-k342-metric');
      item.append(element('dt', '', label), element('dd', '', ui.money(amount)));
      numbers.append(item);
    }
    hero.append(top, numbers);
    return hero;
  }

  // Only reorganize existing source markup; do not calculate or persist balances.
  function foldBillingFacts(facts, model) {
    if (!facts || facts.dataset.k342Folded) return;
    const children = Array.from(facts.children);
    const allowanceAt = children.findIndex(child => child.tagName === 'H3' && child.textContent.trim() === '折讓資訊');
    if (allowanceAt < 0) return;
    const info = section('請款與發票 · ' + (model.sourceNo || '原請款'), 'ar-k342-invoice-facts');
    const lines = children.find(child => child.matches('.ar-lines'));
    for (const child of children.slice(0, allowanceAt)) {
      if (child === lines || child.tagName === 'H3') continue;
      info.append(child);
    }
    const financial = model.row.financial;
    const history = Array.isArray(financial?.history) ? financial.history : [];
    const label = financial?.valid === false ? '折讓與帳款核對'
      : history.length ? '折讓紀錄 · ' + history.length + ' 筆'
      : financial?.hasAllowance ? '折讓資訊' : '折讓資訊 · 無紀錄';
    const allowance = section(label, 'ar-k342-allowance-facts', financial?.valid === false);
    for (const child of children.slice(allowanceAt + 1)) allowance.append(child);
    facts.replaceChildren(info, ...(lines ? [lines] : []), allowance);
    facts.dataset.k342Folded = 'true';
  }

  function foldLedger(panel) {
    if (!panel || panel.dataset.k342Folded) return;
    const labels = new Set(['帳務摘要', '本期收款紀錄', '保留款收回紀錄']);
    let current = null;
    for (const child of Array.from(panel.children)) {
      if (child.tagName === 'H3') {
        const label = child.textContent.trim();
        if (!labels.has(label)) { current = null; continue; }
        current = section(label, 'ar-k342-ledger ' + (label === '帳務摘要' ? 'is-summary' : 'is-history'), label === '帳務摘要');
        child.before(current);
        child.remove();
      } else if (current) {
        current.append(child);
      }
    }
    panel.dataset.k342Folded = 'true';
  }

  function foldMobileHistory(body) {
    const holder = body.querySelector('.ar-mobile .mobile-receivable-detail');
    if (!holder) return;
    for (const stack of Array.from(holder.querySelectorAll(':scope > .mobile-detail-stack'))) {
      const label = stack.querySelector('h4')?.textContent.trim() || '帳務紀錄';
      const accordion = section(label, 'ar-k342-mobile-history');
      stack.before(accordion);
      accordion.append(stack);
    }
  }

  function decorate(record, models, ui) {
    if (!record.open) return;
    const body = record.querySelector(':scope > .ar-record-body');
    if (!body) return;
    const key = record.dataset.arRecord || '';
    if (key.startsWith('group:')) {
      const totals = body.querySelector(':scope > .bg-finance-details');
      if (totals && !totals.classList.contains('ar-k342-group-facts')) {
        totals.open = false;
        totals.classList.add('ar-k342-group-facts');
        const toggle = totals.querySelector(':scope > summary');
        if (toggle) toggle.textContent = '合併請款金額與文件資訊';
      }
      return;
    }
    const model = models.get(key.slice(3));
    if (!model) return;
    if (!body.querySelector(':scope > .ar-k342-hero')) {
      body.prepend(detailHero(model, ui));
    }
    foldBillingFacts(body.querySelector(':scope > .ar-facts'), model);
    foldLedger(body.querySelector('.ar-desktop .receivable-detail-panel'));
    foldMobileHistory(body);
  }

  window.KusheReceivableList = Object.freeze({
    mount(root, models, ui) {
      const result = previous.mount(root, models, ui);
      if (!root) return result;
      for (const record of root.querySelectorAll('.ar-record')) {
        // The K34 toggle listener runs first and creates its lazy, bound details.
        record.addEventListener('toggle', event => {
          if (event.target === record && record.open) decorate(record, models, ui);
        });
        record.addEventListener('click', event => {
          if (event.target.closest('[data-mobile-expand], [data-expand-button]')) {
            queueMicrotask(() => decorate(record, models, ui));
          }
        });
        if (record.open) queueMicrotask(() => decorate(record, models, ui));
      }
      return result;
    }
  });
}());
