(function () {
  'use strict';

  let overviewOpen = false;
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

  // Outstanding is the existing native view for both kinds of balances.
  // Keep the native filter handlers (including IME search) and split its
  // presentation only. A merged document stays a single filter unit.
  let heldOnly = false;
  // Compute the four project counts before applying the query. No names are
  // used as project IDs. An ambiguous external document remains its own unit.
  function select(all, filters, selectRows, groups = [], gaps) {
    if (filters.view === 'employee_cash') {
      heldOnly = false;
      return;
    }
    const key = row => {
      const id = field => String(row[field] || row[field+'Id'] || row.billing?.[field] ||
        row.billing?.[field+'Id'] || '').trim();
      const customer = id('customer'), project = id('project');
      return customer && project ? JSON.stringify([customer, project]) : 'ar:' + row.id;
    };
    const byId = new Map(all.map(row => [String(row.id), row]));
    const merged = new Map();
    for (const group of groups) {
      const members = group.ids.map(id => byId.get(String(id))).filter(Boolean);
      const matches = new Set(members.filter(r => String(r.projectName).trim() === String(group.projectName).trim()
        && String(r.customerName).trim() === String(group.customerName).trim()).map(key));
      const target = matches.size === 1 ? [...matches][0] : 'group:' + group.id;
      for (const m of members) merged.set(m, target);
    }
    const project = row => merged.get(row) || key(row);
    const projects = new Map();
    let documents = 0;
    for (const row of all) {
      const id = project(row);
      if (!projects.has(id)) projects.set(id, {due: false, held: false, review: false});
      const p = projects.get(id);
      if (row.outstanding > 0) { p.due = true; documents++; }
      if (row.retentionOutstanding > 0) p.held = true;
      if (row.financial?.valid === false || gaps?.has(String(row.id).trim()) ||
          ![row.outstanding, row.retentionOutstanding].every(n => Number.isFinite(n) && n >= 0)) p.review = true;
    }
    const settled = p => !p.review && !p.due && !p.held;
    const values = [...projects.values()];
    const counts = [values.filter(p => p.due).length, values.filter(p => p.held).length,
      values.filter(settled).length, values.length];
    const query = filters.query.trim().toLowerCase();
    const eligible = row => filters.view !== 'settled' || settled(projects.get(project(row)));
    let rows = selectRows(filters).filter(eligible);
    const matches = query ? rows.filter(r => String(r.sourceNo || '').toLowerCase().includes(query) &&
      (filters.view !== 'outstanding' || (heldOnly ? r.retentionOutstanding : r.outstanding) > 0)) : [];
    // A document number selects its project. Keep month, customer, invoice,
    // receipt-date and other filters. Never break a merged document apart.
    if (matches.length) {
      const keys = new Set(matches.map(project)), hits = new Set(rows);
      rows = selectRows({...filters, query:''}).filter(r => hits.has(r) || keys.has(project(r)));
    }
    const exact = matches.filter(r => String(r.sourceNo || '').toLowerCase() === query && !merged.has(r));
    const heldIds = new Set(rows.filter(r => projects.get(project(r)).held).map(r => String(r.id)));
    return {rows, overview:{counts, documents, heldIds, exactId:exact.length === 1 ? String(exact[0].id) : ''}};
  }
  window.KusheReceivableOverview = Object.freeze({select});

  function balanceViews(root, ui) {
    const choices = root.querySelector('.receivable-view-switch');
    const current = choices?.querySelector('[data-receivable-view="outstanding"]');
    if (!current) return '';
    const view = choices.querySelector('[aria-pressed="true"]')?.dataset.receivableView;
    if (view !== 'outstanding') heldOnly = false;

    const show = (held) => {
      if (heldOnly === held && view === 'outstanding') return;
      ui.clearQuery?.();
      heldOnly = held;
      if (view === 'outstanding') window.KusheReceivables.render();
      else current.click();
    };
    for (const bar of [choices, root.querySelector('.mobile-filter-views')]) {
      if (!bar) continue;
      const [due, settled, all] = bar.querySelectorAll('button');
      if (!due || !settled) continue;
      due.textContent = '待收';
      settled.textContent = '已結清';
      const held = node('button', '', '保留款');
      held.type = 'button';
      held.dataset.arHeld = '';
      held.addEventListener('click', () => show(true));
      due.after(held);
      for (const [i, tab] of [due, held, settled, all].entries()) {
        if (!tab) continue;
        if (ui.overview) tab.append(node('span', 'ar-count', ui.overview.counts[i]));
        if (tab !== held) tab.addEventListener('click', () => {
          if (tab.getAttribute('aria-pressed') !== 'true') ui.clearQuery?.();
        }, true);
      }
      if (view === 'outstanding') {
        due.addEventListener('click', () => show(false));
        due.classList.toggle('is-active', !heldOnly);
        due.setAttribute('aria-pressed', String(!heldOnly));
      }
      held.classList.toggle('is-active', heldOnly);
      held.setAttribute('aria-pressed', String(heldOnly));
    }

    // These two amounts come from the same global KPI render even when the
    // visible models are restricted by month, search or a billing group.
    const kpis = root.querySelector('.receivable-kpis');
    const open = kpis?.querySelector('[data-kpi="ar.open"] strong');
    const retained = kpis?.querySelector('[data-kpi="ar.retention"] strong');
    if (open && retained) {
      const header = node('section', 'ar-glance');
      const due = node('div', 'ar-glance-due');
      due.append(node('span', '', '本期未收'), node('strong', '', open.textContent));
      if (ui.overview) due.append(node('span', 'ar-stats',
        ui.overview.counts[0] + ' 個案場 · ' + ui.overview.documents + ' 張待收'));
      due.title = '全部案場，未套用下方篩選';
      const held = node('button', 'ar-glance-held');
      held.type = 'button';
      held.append(node('span', '', '保留款另計'), node('strong', '', retained.textContent));
      held.addEventListener('click', () => show(true));
      header.append(due, held);
      kpis.before(header);
    }
    return heldOnly ? 'held' : view;
  }

  function compactControls(root) {
    const kpis = root.querySelector('.receivable-kpis');
    if (kpis) {
      const overview = node('details', 'ar-overview');
      overview.open = overviewOpen;
      const summary = node('summary', '', '帳款管理');
      overview.append(summary);
      const glance = root.querySelector('.ar-glance');
      if (glance) {
        const header = node('div', 'ar-header');
        glance.before(header);
        header.append(glance, overview);
      } else {
        kpis.before(overview);
      }
      // Move the existing controls with their handlers. Grouping warnings
      // stay outside this disclosure, beside the list they refer to.
      const documents = root.querySelector(':scope > .bg-list-toolbar');
      const actions = node('div', 'ar-tool-actions');
      if (documents) {
        const mode = documents.querySelector('[data-bg-mode]');
        if (mode) summary.append(mode.getAttribute('aria-pressed') === 'true' ? ' · 原始清單' : ' · 合併文件');
        actions.append(documents);
      }
      for (const card of kpis.querySelectorAll('article')) {
        const description = card.querySelector('small')?.textContent;
        if (description) card.title = description;
      }
      overview.append(kpis, actions);
      const tools = node('div', 'ar-management');
      for (const bar of root.querySelectorAll('#retentionClaimToolbar, #chequeToolbar')) {
        const button = bar.querySelector('button');
        if (button) {
          const caption = bar.querySelector('span')?.textContent || '';
          button.title = button.textContent + ' · ' + caption;
          button.setAttribute('aria-label', button.title);
          if (bar.id === 'retentionClaimToolbar') button.textContent = '保留款請領';
          const pending = caption.match(/待兌現 ([1-9]\d*) 張/);
          if (pending) button.append(' (' + pending[1] + ')');
        }
        tools.append(bar);
      }
      if (tools.childElementCount) actions.append(tools);
      // Surface the existing alerts without recomputing financial status.
      const reminders = tools.textContent.match(/(?:可請領|到期提醒|待核對) [1-9]\d* [筆張]/g);
      if (reminders) summary.append(node('span', 'ar-reminders', reminders.join(' · ')));
      overview.addEventListener('toggle', () => { if (overview.isConnected) overviewOpen = overview.open; });
    }
    const grid = root.querySelector('.receivable-filter-grid');
    if (!grid) return;
    const more = node('details', 'ar-filter-more');
    more.open = advancedOpen;
    const fields = node('div', 'ar-filter-fields');
    for (const label of Array.from(grid.children)) {
      if (!label.querySelector('#receivableQuery')) fields.append(label);
    }
    const active = [...fields.querySelectorAll('input, select')].filter(input => input.value).length;
    const caption = active ? '篩選 (' + active + ')' : '篩選';
    more.append(node('summary', '', caption), fields);
    const mobileMore = root.querySelector('.mobile-filter-more');
    const common = root.querySelector('.mobile-filter-common');
    if (mobileMore && common) {
      const trigger = mobileMore.querySelector('summary');
      trigger.textContent = caption;
      trigger.after(common);
    }
    const note = root.querySelector('.receivable-filter-note');
    if (note) {
      if (mobileMore) mobileMore.append(note.cloneNode(true));
      more.append(note);
    }
    grid.append(more);
    more.addEventListener('toggle', () => { if (more.isConnected) advancedOpen = more.open; });
  }

  function balances(entry, models) {
    const {card, model, group} = entry;
    if (!group) return [model];
    // One rendering only. Never add the desktop and mobile copies together.
    const ids = Array.from(card.querySelectorAll('[data-mobile-receivable]'), source => source.dataset.mobileReceivable);
    if (new Set(ids).size !== ids.length || ids.some(id => !id)) return [];
    return ids.map(id => models.get(id));
  }

  function projected(entry, models) {
    const rows = balances(entry, models);
    const valid = rows.length > 0 && rows.every(m => m && !m.gap && m.row.financial?.valid !== false &&
      !m.statusText?.includes('待核對') &&
      [m.outstanding, m.retentionOutstanding, m.received, m.retention].every(n => Number.isFinite(n) && n >= 0));
    const review = !valid || (entry.group && entry.card.querySelector('.bg-state')?.textContent.includes('待核對'));
    const due = review ? null : rows.reduce((sum, m) => sum + m.outstanding, 0);
    const held = review ? null : rows.reduce((sum, m) => sum + m.retentionOutstanding, 0);
    return {due, held};
  }

  function mount(root, models, ui) {
    const view = balanceViews(root, ui);
    compactControls(root);
    const panel = root.querySelector('.billing-list-panel');
    const wrap = panel?.querySelector(':scope > .commission-table-wrap');
    const table = wrap?.querySelector(':scope > .receivable-table');
    const mobile = panel?.querySelector(':scope > .mobile-receivables');
    if (!table?.tBodies[0] || !mobile) return;

    // Pair the two already-filtered renderings in display order. A grouped
    // document owns its originals, so it appears exactly once in this list.
    const sourceCards = [...mobile.children].filter(card => !card.matches('p.mobile-detail-item'));
    const cards = new Map(sourceCards.map(card => [
      card.dataset.bgGroup ? 'group:' + card.dataset.bgGroup : 'ar:' + card.dataset.mobileReceivable, card
    ]));
    const entries = [];
    for (const row of table.tBodies[0].rows) {
      if (row.matches('[data-bg-details], [data-receipt-detail]')) continue;
      if (!cards.size && row.querySelector(':scope > td.billing-empty')) continue;
      const group = row.dataset.bgGroup, id = group || row.dataset.expandReceivable;
      const key = (group ? 'group:' : 'ar:') + id;
      const card = cards.get(key), model = models.get(id);
      if (!card || (group ? !card.hasAttribute('data-billing-amount') : !model)) return;
      entries.push({row, card, model, group, key});
    }
    if (entries.length !== cards.size || cards.size !== sourceCards.length) return;

    const list = node('div', 'ar-list');
    const held = view === 'held';
    list.classList.toggle('ar-held-view', held);
    list.dataset.arView = view || 'all';
    list.classList.toggle('ar-searching', Boolean(root.querySelector('#receivableQuery')?.value.trim()));
    const shown = entries.map(entry => ({...entry, ...projected(entry, models)}))
      .filter(item => held ? item.held !== 0 : view !== 'outstanding' || item.due !== 0);
    const column = held ? '保留款待收' : labels[2];
    const heading = node('div', 'ar-list-heading');
    const title = {held: '保留款待收', settled: '已結清案場', outstanding: '待收案場'};
    heading.append(node('h2', '', title[view] || '全部帳款'), node('span', '', shown.length + ' 筆'));
    list.append(heading);
    const columns = node('div', 'ar-columns');
    columns.setAttribute('aria-hidden', 'true');
    labels.forEach((label, i) => columns.append(node('span', '', i === 2 ? column : label)));
    list.append(columns);

    if (!shown.length) {
      const empty = node('p', 'ar-empty');
      empty.append(node('span', '', '此篩選條件下沒有應收帳款。'));
      const active = root.querySelector('.ar-filter-fields :is(input,select)') &&
        [...root.querySelectorAll('.ar-filter-fields input,.ar-filter-fields select')].some(field => field.value);
      const reset = node('button', '', active ? '清除搜尋並查看篩選結果' : '查看全部案場');
      reset.type = 'button';
      reset.onclick = () => {
        ui.clearQuery?.();
        const all = root.querySelector('[data-receivable-view="all"]');
        if (view !== 'all' && all) all.click();
        else window.KusheReceivables?.render();
      };
      empty.append(reset);
      list.append(empty);
    }
    for (const {row, card, model, group, key, due, held: retention} of shown) {
      const record = node('details', 'ar-record');
      record.dataset.arRecord = key;
      if (ui.overview?.heldIds.has(String(model?.id)) || retention > 0) record.dataset.arHasHeld = 'true';
      if (!group && ui.overview?.exactId === String(model.id)) record.dataset.arExact = 'true';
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
      const value = held ? retention : due;
      if (value === null) {
        values[2] = values[3] = '待核對';
        record.dataset.arReview = 'true';
      } else {
        record.dataset.arBalance = String(value);
        if (held) values[2] = ui.money(value);
      }
      const state = values[3];
      const tone = state.includes('待核對') ? 'review' : state.includes('部分') ? 'partial'
        : state.includes('清') || state.includes('已沖銷') ? 'settled' : 'open';
      record.append(summary(values, reference, tone), body);
      record.querySelector('.ar-open-amount .ar-field-label').textContent = column;
      desktop.append(desktopTable);
      phone.append(card);
      body.append(desktop, phone);
      function showDetail() {
        if (!group) {
          if (!body.querySelector(':scope > .ar-facts')) body.prepend(billingFacts(model, ui));
          ui.toggleReceivableDetail(model.id, true);
        }
      }
      record.addEventListener('toggle', event => {
        if (event.target !== record || !record.isConnected) return;
        if (record.open) showDetail();
      });
      list.append(record);
    }
    panel.insertBefore(list, wrap);
    wrap.remove();
    mobile.remove();
  }

  window.KusheReceivableList = Object.freeze({mount});
}());
