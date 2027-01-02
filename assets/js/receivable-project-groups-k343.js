/* K34.3A: read-only grouping of visible receivable documents by actual customer + project IDs.
   Preserve existing K34/K34.2 records, events, invoices and source billing documents. */
(function () {
  'use strict';
  const previous = window.KusheReceivableList;
  if (!previous || typeof previous.mount !== 'function') return;

  let activeKey = '', lastMode = '', lastQuery = '';
  let listNumber = 0;
  const openDocuments = new Set();
  let groupingEnabled = true; // K34.4 view mode only; defaults to previous K34.3A behavior.
  const element = (tag, className, value) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = String(value);
    return node;
  };
  const clean = value => String(value ?? '').trim();
  const idOf = (model, field) => clean(model?.row?.[field] || model?.row?.[field + 'Id'] ||
    model?.row?.billing?.[field] || model?.row?.billing?.[field + 'Id']);

  function identityFor(record, models) {
    const reference = clean(record.dataset.arRecord);
    if (reference.startsWith('ar:')) {
      const model = models.get(reference.slice(3));
      const customerId = idOf(model, 'customer'), projectId = idOf(model, 'project');
      if (!model || !customerId || !projectId) return null;
      return {
        key: JSON.stringify([customerId, projectId]),
        customerName: clean(model.customerName),
        projectName: clean(model.projectName),
        document: false
      };
    }
    if (!reference.startsWith('group:')) return null;

    // A pre-existing external merge is ONE document in the visible list.
    // Associate it with its displayed TARGET project only if source IDs
    // unambiguously resolve that exact project and customer. Cross-region
    // originals are never independently added to this new summary.
    const projectName = clean(record.querySelector(':scope > summary .ar-identity strong')?.textContent);
    const customerName = clean(record.querySelector('.bg-caption')?.textContent);
    if (!projectName || !customerName) return null;
    const matches = new Map();
    for (const source of record.querySelectorAll('[data-expand-receivable], [data-mobile-receivable]')) {
      const model = models.get(source.dataset.expandReceivable || source.dataset.mobileReceivable);
      if (!model || clean(model.projectName) !== projectName ||
          clean(model.customerName) !== customerName) continue;
      const customerId = idOf(model, 'customer'), projectId = idOf(model, 'project');
      if (customerId && projectId) matches.set(JSON.stringify([customerId, projectId]), true);
    }
    if (matches.size !== 1) return null;
    return { key: [...matches.keys()][0], customerName, projectName, document: true };
  }

  function existingAmount(record, index) {
    const moneyFields = record.querySelectorAll(':scope > summary .ar-money strong');
    const value = clean(moneyFields[index]?.textContent).replace(/[\s\u00a0]/g, '');
    if (!/^-?\$?\d[\d,]*(?:\.\d{1,2})?$/.test(value)) return null;
    const amount = Number(value.replace(/[$,]/g, ''));
    return Number.isFinite(amount) ? amount : null;
  }

  function groupStatus(records, outstanding, valid) {
    const values = records.map(record =>
      clean(record.querySelector(':scope > summary .ar-status strong')?.textContent));
    if (!valid || values.some(v => v.includes('待核對'))) return ['待核對', 'review'];
    if (outstanding <= 0) return ['本期已沖銷', 'settled'];
    if (values.some(v => v.includes('部分'))) return ['部分收款', 'partial'];
    return ['尚有未收', 'open'];
  }

  function groupSummary(group, money) {
    const gross = group.records.map(r => existingAmount(r, 0));
    const due = group.records.map(r => existingAmount(r, 1));
    // An unresolved accounting source must never produce a deceptively valid group total.
    const needsReview = group.records.some(r => clean(r.querySelector(':scope > summary .ar-status strong')?.textContent).includes('待核對'));
    const valid = !needsReview && [...gross, ...due].every(Number.isFinite);
    const amount = valid ? gross.reduce((a, b) => a + b, 0) : null;
    const outstanding = valid ? due.reduce((a, b) => a + b, 0) : null;
    const [status, tone] = groupStatus(group.records, outstanding, valid);
    let label = group.records.every(r => !r.dataset.arRecord.startsWith('group:'))
      ? '張原請款' : '筆請款／合併文件';

    if (label === '張原請款' && group.view === 'outstanding' && valid) label = '張待收';
    if (label === '張原請款' && group.held && valid) label = '張保留款';
    const summary = element('summary', 'ar-k343-project-summary');
    const identity = element('span', 'ar-k343-project-identity');
    identity.append(element('strong', '', group.projectName || '未命名案場'),
      element('small', '', (group.customerName || '客戶未填') + ' · ' + group.records.length + ' ' + label));
    const value = (title, amount, open) => {
      const field = element('span', 'ar-k343-project-amount' + (open ? ' is-open' : ''));
      field.append(element('small', '', title),
        element('strong', '', amount === null ? '待核對' : money(amount)));
      return field;
    };
    const state = element('span', 'ar-k343-project-status');
    state.dataset.tone = tone;
    state.append(element('strong', '', status));
    const arrow = element('span', 'ar-k343-project-chevron');
    arrow.setAttribute('aria-hidden', 'true');
    summary.append(identity, value('請款合計', amount, false), value(group.held ? '保留款待收合計' : '本期未收合計', outstanding, true), state, arrow);
    return summary;
  }

  function enhance(root, models, ui) {
    if (!root || !(models instanceof Map) || typeof ui?.money !== 'function') return 0;
    const list = root.querySelector('.ar-list');
    if (!list || list.querySelector(':scope > .ar-k343-project-group')) return 0;
    const records = [...list.querySelectorAll(':scope > .ar-record')];
    if (records.length < 2) return 0;

    // Reject ambiguous duplicate visual document IDs instead of risking
    // a misleading aggregate. No source nodes or accounting data are cloned.
    const ids = records.map(r => clean(r.dataset.arRecord));
    if (ids.some(id => !id) || new Set(ids).size !== ids.length) return 0;

    const groups = new Map(), references = new Map();
    for (const record of records) {
      const identity = identityFor(record, models);
      if (!identity) continue;
      if (!groups.has(identity.key)) {
        groups.set(identity.key, { ...identity, records: [] });
      }
      groups.get(identity.key).records.push(record);
      references.set(record, identity.key);
    }
    const selected = new Set([...groups].filter(([, g]) => g.records.length > 1).map(([key]) => key));
    if (!selected.size) return 0;

    // Build a plan before moving any live buttons or events.
    const wrappers = new Map();
    for (const key of selected) {
      const group = groups.get(key);
      group.held = list.classList.contains('ar-held-view');
      group.view = list.dataset.arView;
      const wrapper = element('details', 'ar-k343-project-group ar-k3442-hierarchy');
      wrapper.dataset.arProjectKey = key;
      wrapper.open = group.records.some(r => r.open);
      // Read-only explanation: available on demand instead of a persistent full-width paragraph.
      const note = element('details', 'ar-k3442-info');
      const hint = element('summary', 'ar-k3442-info-trigger', 'ⓘ 帳款說明');
      hint.setAttribute('aria-label', '展開帳款彙總說明');
      note.append(hint, element('p', 'ar-k3442-info-body',
        '上方總額涵蓋全部案場，保留款另計。已結清以整個案場判斷。搜尋單號會列出同案場符合篩選的單據。每張原單與既有合併文件仍獨立保存，收款與核對請逐張原單辦理。'));
      wrapper.append(groupSummary(group, ui.money), note);
      const children = element('div', 'ar-k343-project-records');
      wrapper.append(children);
      wrappers.set(key, {wrapper, children});
    }

    const added = new Set();
    const result = document.createDocumentFragment();
    for (const child of [...list.children]) {
      if (!child.matches('.ar-record')) {
        result.append(child);
        continue;
      }
      const key = references.get(child);
      if (!selected.has(key)) {
        result.append(child);
      } else {
        const target = wrappers.get(key);
        if (!added.has(key)) { result.append(target.wrapper); added.add(key); }
        target.children.append(child);
      }
    }
    list.append(result); // existing heading, columns and record nodes retain order and listeners
    return selected.size;
  }

  const rowKey = row => row.dataset.arRecord || 'project:' + row.dataset.arProjectKey;

  function keepHeadingVisible(row) {
    requestAnimationFrame(() => {
      if (!row.isConnected || !row.open) return;
      const frame = row.closest('.page-frame');
      const heading = row.querySelector(':scope > summary');
      if (!frame || !heading) return;
      const top = Math.max(frame.getBoundingClientRect().top,
        frame.querySelector('.topbar')?.getBoundingClientRect().bottom || 0);
      const shift = heading.getBoundingClientRect().top - top;
      if (shift < 0) frame.scrollTop += shift - 8;
    });
  }

  function bindList(list) {
    if (!list) {
      activeKey = '';
      openDocuments.clear();
      return;
    }
    if (list.classList.contains('ar-compact')) return;
    list.classList.add('ar-compact');
    const rows = [...list.querySelectorAll(':scope > .ar-k343-project-group, :scope > .ar-record')];
    const heading = list.querySelector(':scope > .ar-list-heading');
    // The same disclosure applies to every grouped row, including after filtering.
    if (heading) {
      const notes = list.querySelectorAll(':scope > .ar-k343-project-group > .ar-k3442-info');
      const destination = list.closest('#receivablesApp')?.querySelector('.ar-overview') || heading;
      notes.forEach((note, index) => index ? note.remove() : destination.append(note));
    }

    // Only peers share a native disclosure name. Invoice, receipt and source
    // details inside the active project remain independently expandable.
    const name = 'ar-project-' + (++listNumber);
    const exact = list.querySelector('.ar-record[data-ar-exact]');
    const mode = list.dataset.arView;
    const query = list.closest('#receivablesApp')?.querySelector('#receivableQuery')?.value || '';
    if (lastMode !== mode || lastQuery !== query) {
      activeKey = '';
      openDocuments.clear();
    }
    lastMode = mode;
    lastQuery = query;
    if (exact) {
      const target = exact.closest('.ar-k343-project-group') || exact;
      activeKey = rowKey(target);
      if (target !== exact) openDocuments.add(exact.dataset.arRecord);
    }
    const restored = rows.find(row => rowKey(row) === activeKey);
    for (const row of rows) {
      row.setAttribute('name', name);
      row.open = row === restored;
    }
    const previousDocuments = new Set(openDocuments);
    openDocuments.clear();
    if (restored) {
      for (const doc of restored.querySelectorAll('.ar-record')) {
        if (previousDocuments.has(doc.dataset.arRecord)) {
          doc.open = true;
          openDocuments.add(doc.dataset.arRecord);
        }
      }
    } else activeKey = '';

    list.addEventListener('toggle', event => {
      const row = event.target;
      if (!list.isConnected || !row.matches('.ar-record, .ar-k343-project-group')) return;
      if (row.parentElement !== list) {
        const group = row.closest('.ar-k343-project-group');
        if (group?.open && rowKey(group) === activeKey) {
          if (row.open) openDocuments.add(row.dataset.arRecord);
          else openDocuments.delete(row.dataset.arRecord);
        }
        return;
      }
      const key = rowKey(row);
      if (!row.open) {
        for (const child of row.querySelectorAll('.ar-record[open]')) child.open = false;
        if (activeKey === key) {
          activeKey = '';
          openDocuments.clear();
        }
        return;
      }
      // Also support browsers without named details. Toggle events can be
      // coalesced, so use the current open state rather than event order.
      if (activeKey !== key) openDocuments.clear();
      activeKey = key;
      for (const peer of rows) {
        if (peer !== row && peer.open) peer.open = false;
      }
    }, true);
    list.addEventListener('click', event => {
      const row = event.target.closest('summary')?.parentElement;
      if (row?.parentElement === list && !row.open && activeKey) keepHeadingVisible(row);
    });
  }

  window.KusheReceivableProjectGroups = Object.freeze({
    enhance,
    setGroupingEnabled(value) { groupingEnabled = value !== false; },
    isGroupingEnabled() { return groupingEnabled; }
  });
  window.KusheReceivableList = Object.freeze({
    mount(root, models, ui) {
      const result = previous.mount(root, models, ui);
      if (groupingEnabled) enhance(root, models, ui);
      bindList(root.querySelector('.billing-list-panel > .ar-list'));
      return result;
    }
  });
}());
