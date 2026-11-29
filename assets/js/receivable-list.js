(function () {
  'use strict';

  const expanded = new Set();
  let overviewOpen;
  let advancedOpen = false;
  const labels = ['案場', '請款金額', '本期未收', '收款狀態'];
  const node = (tag, className, text) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };

  function fields(entries) {
    const list = node('dl', 'ar-fields');
    for (const [label, value] of entries) {
      const pair = node('div');
      pair.append(node('dt', '', label), node('dd', '', value || '—'));
      list.append(pair);
    }
    return list;
  }

  function billingFacts(model, ui) {
    const {row, detail} = model;
    const section = node('section', 'ar-facts');
    section.append(node('h3', '', '請款明細'), fields([
      ['請款單號', model.sourceNo], ['客戶', model.customerName], ['請款日期', model.billingDate],
      ['到期日', model.dueDate], ['發票狀態', ui.invoiceLabel(row.invoiceStatus)],
      ['發票號碼', row.billing?.invoiceNo || row.invoiceNo], ['本期應收', ui.money(row.amount)],
      ['本期已沖銷', ui.money(row.received)], ['保留款', ui.money(row.retention)],
      ['已收保留款', ui.money(row.retentionReceived)], ['保留款待收', ui.money(row.retentionOutstanding)]
    ]));

    const lines = node('details', 'ar-lines');
    lines.append(node('summary', '', '原請款細項'));
    for (const group of detail.groups) {
      for (const line of group.rows) {
        if (!line.values) {
          lines.append(node('p', '', '原請款列資料不完整'));
          continue;
        }
        const [house, date, item, unit, qty, price, subtotal] = line.values;
        lines.append(fields([['戶別', house], ['日期', date], ['品項', item], ['數量', qty],
          ['單位', unit], ['單價', price], ['小計', subtotal]]));
      }
    }
    if (!detail.groups.length) lines.append(node('p', '', detail.resolved ? '無請款細項' : '無法確認唯一原請款單'));
    section.append(lines);

    const financial = row.financial;
    section.append(node('h3', '', '折讓資訊'));
    const projection = window.KusheBillingAllowance?.summary(financial);
    if (projection) section.insertAdjacentHTML('beforeend', projection);
    else section.append(node('p', '', financial?.valid === false ? '帳款來源待核對' : '無折讓紀錄'));
    for (const event of financial?.history || []) {
      const type = event.eventType === 'reverse' ? '折讓撤銷' : event.status === 'reversed' ? '折讓（已撤銷）' : '已入帳折讓';
      section.append(fields([['日期', event.date], ['類別', type], ['本單金額異動', ui.money(event.signedAmounts.grossTotal)],
        ['原因', event.reason], ['核定依據', event.reference]]));
    }
    return section;
  }

  function summary(values, reference, tone) {
    const control = node('summary', 'ar-record-summary');
    values.forEach((value, index) => {
      const field = node('span', ['ar-identity', 'ar-money', 'ar-money ar-open-amount', 'ar-status'][index]);
      field.append(node('small', 'ar-field-label', labels[index]), node('strong', '', value));
      if (!index && reference) field.append(node('span', 'ar-reference', reference));
      if (index === 3) field.dataset.tone = tone;
      control.append(field);
    });
    const arrow = node('span', 'ar-chevron');
    arrow.setAttribute('aria-hidden', 'true');
    control.append(arrow);
    return control;
  }

  function sourceDetails(card, models, ui) {
    for (const source of card.querySelectorAll('.bg-source-row, .bg-source-record')) {
      const model = models.get(source.dataset.expandReceivable || source.dataset.mobileReceivable);
      const identity = source.querySelector('.bg-source-identity');
      if (!model || !identity) continue;
      const more = node('details', 'ar-source-facts');
      more.append(node('summary', '', '請款與折讓明細'));
      more.addEventListener('toggle', () => {
        if (more.open && more.childElementCount === 1) more.append(billingFacts(model, ui));
      });
      identity.append(more);
    }
  }

  function compactControls(root) {
    const kpis = root.querySelector('.receivable-kpis');
    if (kpis) {
      const overview = node('details', 'ar-overview');
      overview.open = overviewOpen ?? window.matchMedia('(min-width: 621px)').matches;
      overview.append(node('summary', '', '帳款總覽與管理'));
      kpis.before(overview);
      overview.append(kpis);
      const tools = node('div', 'ar-management');
      for (const bar of root.querySelectorAll('#retentionClaimToolbar, #chequeToolbar')) tools.append(bar);
      if (tools.childElementCount) overview.append(tools);
      overview.addEventListener('toggle', () => { if (overview.isConnected) overviewOpen = overview.open; });
    }
    const grid = root.querySelector('.receivable-filter-grid');
    if (!grid) return;
    const more = node('details', 'ar-filter-more');
    more.open = advancedOpen;
    more.append(node('summary', '', '更多篩選'));
    const fields = node('div', 'ar-filter-fields');
    for (const label of Array.from(grid.children)) {
      if (!label.querySelector('#receivableMonth, #receivableStatus, #receivableQuery')) fields.append(label);
    }
    more.append(fields);
    grid.append(more);
    more.addEventListener('toggle', () => { if (more.isConnected) advancedOpen = more.open; });
  }

  function mount(root, models, ui) {
    compactControls(root);
    const panel = root.querySelector('.billing-list-panel');
    const wrap = panel?.querySelector(':scope > .commission-table-wrap');
    const table = wrap?.querySelector(':scope > .receivable-table');
    const mobile = panel?.querySelector(':scope > .mobile-receivables');
    if (!table?.tBodies[0] || !mobile) return;

    // Pair the two already-filtered renderings in display order. A grouped
    // document owns its originals, so it appears exactly once in this list.
    const cards = new Map(Array.from(mobile.children, card => [
      card.dataset.bgGroup ? 'group:' + card.dataset.bgGroup : 'ar:' + card.dataset.mobileReceivable, card
    ]));
    const entries = [];
    for (const row of table.tBodies[0].rows) {
      if (row.matches('[data-bg-details], [data-receipt-detail]')) continue;
      const group = row.dataset.bgGroup, id = group || row.dataset.expandReceivable;
      const key = (group ? 'group:' : 'ar:') + id;
      const card = cards.get(key), model = models.get(id);
      if (!card || (group ? !card.hasAttribute('data-billing-amount') : !model)) return;
      entries.push({row, card, model, group, key});
    }
    if (!entries.length || entries.length !== cards.size) return;

    const list = node('div', 'ar-list');
    const heading = node('div', 'ar-list-heading');
    heading.append(node('h2', '', '應收明細'), node('span', '', entries.length + ' 筆'));
    list.append(heading);
    const columns = node('div', 'ar-columns');
    columns.setAttribute('aria-hidden', 'true');
    for (const label of labels) columns.append(node('span', '', label));
    list.append(columns);

    for (const {row, card, model, group, key} of entries) {
      const record = node('details', 'ar-record');
      record.dataset.arRecord = key;
      const body = node('div', 'ar-record-body');
      const desktop = node('div', 'ar-desktop');
      const desktopTable = node('table', 'commission-table receivable-table');
      const tbody = desktopTable.createTBody();
      const phone = node('div', 'mobile-receivables ar-mobile');
      const next = row.nextElementSibling;
      let values, reference;
      if (group) {
        values = [card.querySelector('h3').textContent, card.dataset.billingAmount,
          card.querySelector('.bg-amount strong').textContent, card.querySelector('.bg-state').textContent];
        reference = '合併請款 · ' + card.querySelector('.bg-caption').textContent;
        desktopTable.insertBefore(table.tHead.cloneNode(true), tbody);
        tbody.append(row);
        if (next?.dataset.bgDetails === group) tbody.append(next);
        const totals = card.querySelector('.bg-finance-details');
        if (totals) { totals.open = true; body.append(totals); }
        sourceDetails(tbody, models, ui);
        sourceDetails(card, models, ui);
      } else {
        values = [model.projectName, ui.money(model.row.billingGross), ui.money(model.outstanding), model.statusText];
        reference = model.sourceNo;
        // Keep the bound controls and the row used by the original history
        // handler. Render shared metadata once for both viewport sizes.
        const actions = row.querySelector('.receivable-actions-cell');
        const hints = row.querySelectorAll('.employee-cash-inline-summary, .receivable-due.is-overdue, .retention-status-badge');
        const notes = node('div', 'ar-detail-notes');
        for (const hint of hints) notes.append(hint);
        actions.prepend(notes);
        actions.colSpan = 7;
        row.replaceChildren(actions);
        tbody.append(row);
        if (next?.matches('[data-receipt-detail]')) tbody.append(next);
        desktop.classList.add('ar-single');
        phone.classList.add('ar-single');
      }
      const state = values[3];
      const tone = state.includes('待核對') ? 'review' : state.includes('部分') ? 'partial'
        : state.includes('清') || state.includes('已沖銷') ? 'settled' : 'open';
      record.append(summary(values, reference, tone), body);
      desktop.append(desktopTable);
      phone.append(card);
      body.append(desktop, phone);
      record.open = expanded.has(key);
      function showDetail() {
        if (!group) {
          if (!body.querySelector(':scope > .ar-facts')) body.prepend(billingFacts(model, ui));
          ui.toggleReceivableDetail(model.id, true);
        }
      }
      record.addEventListener('toggle', event => {
        if (event.target !== record || !record.isConnected) return;
        if (record.open) { expanded.add(key); showDetail(); }
        else { expanded.delete(key); }
      });
      list.append(record);
    }
    panel.insertBefore(list, wrap);
    wrap.remove();
    mobile.remove();
  }

  window.KusheReceivableList = Object.freeze({mount});
}());
