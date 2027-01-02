/* K34.4: display-only refinements to existing K34.3A cards. No ledger/store writes. */
(function () {
  'use strict';
  const previous = window.KusheReceivableList;
  const projectGroups = window.KusheReceivableProjectGroups;
  if (typeof previous?.mount !== 'function' || typeof projectGroups?.setGroupingEnabled !== 'function') return;

  // K34.4.1: fixed same-project view; original invoice cards remain expandable.
  const make = (tag, cls, value) => {
    const element = document.createElement(tag);
    if (cls) element.className = cls;
    if (value !== undefined) element.textContent = String(value);
    return element;
  };
  const clean = value => String(value ?? '').trim();
  const isDate = value => {
    const valueText = clean(value).slice(0, 10).replace(/\//g, '-');
    if (!/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(valueText)) return '';
    const date = new Date(valueText + 'T00:00:00.000Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === valueText ? valueText : '';
  };

  function monthFor(record, models) {
    const key = clean(record.dataset.arRecord);
    let date = '';
    if (key.startsWith('ar:')) {
      const model = models.get(key.slice(3));
      // Billing date is a source field, never inferred from an invoice number or receipt date.
      date = isDate(model?.billingDate || model?.row?.billing?.date || model?.row?.date);
    } else if (key.startsWith('group:')) {
      // Existing public merged document has its own explicitly saved document date.
      // Do not substitute a source invoice date if the document date is absent.
      date = isDate(record.querySelector('.bg-document-date-value')?.textContent);
    }
    return date ? date.slice(0, 7) : '';
  }

  function monthHeading(month, count) {
    const row = make('div', 'ar-k344-month-heading');
    const label = month ? month.slice(0, 4) + ' 年 ' + Number(month.slice(5)) + ' 月' : '日期待核對';
    const title = make('span', 'ar-k344-month-title', label);
    title.setAttribute('role', 'heading');
    title.setAttribute('aria-level', '4');
    row.append(title, make('small', '', count + ' 張／筆'));
    return row;
  }

  function monthBlocks(root, models) {
    let count = 0;
    for (const wrapper of root.querySelectorAll('.ar-list > .ar-k343-project-group')) {
      const holder = wrapper.querySelector(':scope > .ar-k343-project-records');
      if (!holder || holder.querySelector(':scope > .ar-k344-month-block')) continue;
      const originals = [...holder.querySelectorAll(':scope > .ar-record')];
      if (originals.length < 2) continue;
      const buckets = new Map();
      for (const record of originals) {
        const month = monthFor(record, models);
        if (!buckets.has(month)) buckets.set(month, []);
        buckets.get(month).push(record);
      }
      const keys = [...buckets.keys()].sort((a, b) => {
        if (!a) return 1;
        if (!b) return -1;
        return b.localeCompare(a);
      });
      const compact = wrapper.parentElement.classList.contains('ar-compact');
      const project = clean(wrapper.querySelector(':scope > summary .ar-k343-project-identity strong')?.textContent);
      const sections = keys.map(month => {
        const section = make('section', 'ar-k344-month-block');
        section.dataset.arMonth = month || 'unknown';
        section.append(monthHeading(month, buckets.get(month).length));
        const records = make('div', 'ar-k344-month-records');
        // Move the ORIGINAL bound card elements. Do not clone or rebind controls.
        for (const record of buckets.get(month)) {
          if (compact) {
            const identity = record.querySelector(':scope > summary .ar-identity');
            const reference = clean(identity?.querySelector('.ar-reference')?.textContent);
            if (reference && project && project === clean(identity.querySelector('strong')?.textContent)) {
              identity.classList.add('ar-same-project');
            }
            identity?.prepend(make('span', 'ar-doc-month', month ? month.replace('-', '/') : '日期待核對'));
          }
          records.append(record);
        }
        section.append(records);
        return section;
      });
      holder.replaceChildren(...sections);
      count++;
    }
    return count;
  }

  function enhance(root, models) {
    if (!root || !(models instanceof Map)) return false;
    const list = root.querySelector('.ar-list');
    if (!list) return false;
    list.dataset.arViewMode = 'project';
    // Keep K34.4 month separators; never present a redundant display-mode switch.
    monthBlocks(root, models);
    return true;
  }

  window.KusheReceivableListK344 = Object.freeze({ enhance });

  // The original action owns the editor, its live validations and all posting.
  // Resolve it within this document only, both at render and at activation.
  function receiptControl(source, model) {
    if (!model || model.gap || model.statusText?.includes('待核對') ||
        model.row.financial?.valid === false || window.KusheAuthGate?.canWrite?.('receivables') === false) return;
    // A pending current cheque reserves collection capacity, never the
    // displayed debt. Unadjusted bills have no financial projection.
    const settlement = model.row.financial?.settlement;
    let reserved = settlement?.pendingChequeReserved;
    if (reserved == null && settlement?.available == null) {
      const tickets = model.row.receivableCheques ?? [];
      if (!Array.isArray(tickets)) return;
      reserved = 0;
      for (const ticket of tickets) {
        if (ticket?.status !== 'pending' || ticket.purpose === 'retention') continue;
        const amount = Number(ticket.reservedAmount);
        if (!Number.isFinite(amount) || amount <= 0) return;
        reserved += amount;
      }
    }
    const available = settlement?.available ?? model.outstanding - reserved;
    if (![available, model.outstanding].every(n => Number.isFinite(n) && n > 0) ||
        ![model.received, model.retention, model.retentionOutstanding].every(n => Number.isFinite(n) && n >= 0)) return;
    const mobile = source.hasAttribute('data-mobile-receivable');
    if ((mobile ? source.dataset.mobileReceivable : source.dataset.expandReceivable) !== model.id) return;
    const controls = source.querySelectorAll('.receivable-action-primary-row button.receivable-action-collect');
    const button = controls[0];
    if (controls.length !== 1 || !button.isConnected || button.matches(':disabled,[aria-disabled="true"],[hidden]') ||
        (!mobile && button.dataset.receive !== model.id)) return;
    return button;
  }

  function receiptSources(record, models) {
    const mobile = window.matchMedia('(max-width: 620px)').matches;
    const selector = mobile ? '.ar-mobile [data-mobile-receivable]' : '.ar-desktop [data-expand-receivable]';
    const sources = [...record.querySelectorAll(selector)];
    const entries = [];
    const ids = new Set();
    for (const source of sources) {
      const id = mobile ? source.dataset.mobileReceivable : source.dataset.expandReceivable;
      if (!id || ids.has(id)) return [];
      ids.add(id);
      if (record.dataset.arRecord.startsWith('ar:') &&
          (sources.length !== 1 || record.dataset.arRecord !== 'ar:' + id)) return [];
      const button = receiptControl(source, models.get(id));
      if (button) entries.push(button);
    }
    return entries;
  }

  function addAction(row, label, run, choose = false) {
    const summary = row.querySelector(':scope > summary');
    const slot = make('span', 'ar-collect-slot');
    const action = make('button', choose ? 'ar-choose-bill' : 'ar-quick-receive', '收款');
    action.type = 'button';
    action.setAttribute('aria-label', label);
    action.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      if (row.isConnected) run();
    });
    slot.append(action);
    if (choose && row.dataset.arProjectKey) {
      const collapse = make('button', 'ar-choose-hint ar-held-detail', '收合');
      collapse.type = 'button';
      collapse.onclick = event => { event.preventDefault(); event.stopPropagation(); row.open = false; };
      slot.append(collapse);
    }
    summary.insertBefore(slot, summary.lastElementChild);
  }

  function discountActions(list, models, resolve) {
    if (!resolve || !list || list.classList.contains('ar-held-view') ||
        list.dataset.arView === 'settled') return;
    function add(row, text, description, run) {
      const summary = row.querySelector(':scope > summary');
      let slot = summary.querySelector('.ar-collect-slot');
      if (!slot) {
        slot = make('span', 'ar-collect-slot');
        summary.insertBefore(slot, summary.lastElementChild);
      }
      const button = make('button', 'ar-discount', text);
      button.type = 'button';
      button.setAttribute('aria-label', text + ' · ' + description);
      button.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        if (row.isConnected && list.contains(button)) run();
      });
      slot.append(button);
    }
    for (const row of list.querySelectorAll('.ar-record')) {
      if (row.dataset.arReview || !(Number(row.dataset.arBalance) > 0)) continue;
      const key = row.dataset.arRecord;
      const groupId = key.startsWith('group:') ? key.slice(6) : '';
      const sources = groupId
        ? [...row.querySelectorAll('.ar-mobile [data-mobile-receivable]')].map(e => models.get(e.dataset.mobileReceivable))
        : [models.get(key.slice(3))];
      const action = resolve(sources, groupId);
      if (!action) continue;
      const caption = groupId ? row.querySelector('.ar-identity strong').textContent
        : sources[0].projectName + ' ' + sources[0].sourceNo;
      add(row, action.merged ? '整組折讓' : '議價折讓', caption, action.open);
      if (action.negotiation) {
        const badge = make('span','ar-neg-hint',action.negotiation);
        badge.dataset.negBadge = '';
        row.querySelector(':scope > summary .ar-identity').append(badge);
      }
    }
    for (const project of list.querySelectorAll(':scope > .ar-k343-project-group')) {
      if (project.classList.contains('ar-needs-review') || !project.querySelector('.ar-discount')) continue;
      const name = project.querySelector('.ar-k343-project-identity strong').textContent;
      if (project.querySelector('[data-neg-badge]')) {
        project.querySelector('.ar-k343-project-identity').append(make('span','ar-neg-hint','議價待核對 · 展開查看'));
      }
      // A project is never an allowance target. Offer the original documents
      // immediately below the row and let the operator choose one explicitly.
      add(project, '議價折讓', name + '，展開選擇請款單', () => {
        if (!project.open) project.querySelector(':scope > summary').click();
        const first = project.querySelector('.ar-record .ar-discount');
        first.focus({preventScroll:true});
        first.scrollIntoView({block:'nearest'});
      });
    }
  }

  let ascending = false, lastView = '';

  function orderProjects(list, models) {
    const rows = [...list.querySelectorAll(':scope > .ar-record, :scope > .ar-k343-project-group')];
    if (!rows.length) return;
    const held = list.classList.contains('ar-held-view');
    if (lastView !== list.dataset.arView) ascending = false;
    lastView = list.dataset.arView;
    const amounts = new Map();
    const heading = list.querySelector('.ar-list-heading');
    const total = list.querySelectorAll('.ar-record').length;
    const hasMerged = list.querySelector('.ar-record[data-ar-record^="group:"]');
    heading.querySelector('span').textContent = hasMerged
      ? total + ' 筆（含合併文件）'
      : rows.length + ' 個案場 · ' + total + (held ? ' 筆保留款' : ' 張請款單');
    for (const row of rows) {
      const single = row.classList.contains('ar-record');
      const records = single ? [row] : [...row.querySelectorAll('.ar-record')];
      const values = records.map(doc => Number(doc.dataset.arBalance));
      const valid = values.every(Number.isFinite) &&
        !row.querySelector(':scope > summary [data-tone="review"]');
      const balance = valid ? values.reduce((n, amount) => n + amount, 0) : null;
      amounts.set(row, balance);
      if (single && row.dataset.arRecord.startsWith('ar:')) {
        const model = models.get(row.dataset.arRecord.slice(3));
        const identity = row.querySelector(':scope > summary .ar-identity');
        const suffix = !valid ? '' : held ? ' · 1 張保留款' : balance > 0 ? ' · 1 張待收' : ' · 1 張原單';
        const caption = make('span', 'ar-customer', model.customerName + suffix);
        identity.querySelector('strong').after(caption);
      }
      if (!valid) row.classList.add('ar-needs-review');
    }
    if (list.classList.contains('ar-searching')) {
      const values = [...amounts.values()];
      const value = values.includes(null) ? '待核對' :
        '$' + values.reduce((sum, n) => sum + n, 0).toLocaleString('zh-TW');
      heading.querySelector('span').textContent = '符合 ' + rows.length +
        (hasMerged ? ' 筆 · ' : ' 個案場 · ') + (held ? '保留款合計 ' : '本期未收合計 ') + value;
    }
    const column = list.querySelector('.ar-columns > :nth-child(3)');
    if (list.dataset.arView === 'settled') return;
    const text = column.textContent;
    const sort = make('button', 'ar-sort');
    sort.type = 'button';
    column.replaceChildren(sort);
    column.parentElement.removeAttribute('aria-hidden');
    function applyOrder() {
      sort.textContent = text + (ascending ? ' ↑' : ' ↓');
      sort.setAttribute('aria-label', text + (ascending ? '由小到大，改為由大到小' : '由大到小，改為由小到大'));
      // Do not reorder the nested original bills or rebind any accounting actions.
      rows.sort((a, b) => {
        const x = amounts.get(a), y = amounts.get(b);
        if (x === null || y === null) return Number(y === null) - Number(x === null);
        return ascending ? x - y : y - x;
      });
      list.append(...rows);
    }
    sort.addEventListener('click', () => { ascending = !ascending; applyOrder(); });
    applyOrder();
  }

  function compactActions(root, models) {
    const list = root.querySelector('.ar-list.ar-compact');
    if (!list || list.classList.contains('ar-collect-list')) return;
    list.classList.add('ar-collect-list');
    list.querySelector('.ar-columns').append(make('span', 'ar-action-title', '操作'));
    orderProjects(list, models);
    // A separate retention-only bill may be absent from the current list.
    // Wait for the existing finance labels before supplying a missing hint.
    if (!list.classList.contains('ar-held-view')) queueMicrotask(() => {
      if (!list.isConnected) return;
      for (const row of list.querySelectorAll(':scope > details')) {
        const state = row.querySelector(':scope > summary :is(.ar-status,.ar-k343-project-status)');
        if (!state || row.classList.contains('ar-needs-review')) continue;
        let chip = state.querySelector('.ar-k3444-retention-chip');
        if (!chip && (row.dataset.arHasHeld || row.querySelector('[data-ar-has-held]'))) {
          chip = make('span', 'ar-k3444-retention-chip');
          state.append(chip);
        }
        if (chip && !chip.textContent.includes('待核對')) chip.textContent = '另有保留款';
      }
    });
    if (list.classList.contains('ar-held-view')) {
      for (const row of list.querySelectorAll('.ar-record, .ar-k343-project-group')) {
        const summary = row.querySelector(':scope > summary');
        const button = make('button', 'ar-held-detail', '明細');
        button.type = 'button';
        button.setAttribute('aria-label', '查看保留款明細 · ' +
          summary.querySelector('.ar-reference, .ar-k343-project-identity strong, .ar-identity strong').textContent);
        row.addEventListener('toggle', () => {
          button.textContent = row.open ? '收合' : '明細';
          button.setAttribute('aria-expanded', String(row.open));
        });
        button.addEventListener('click', event => {
          event.preventDefault();
          event.stopPropagation();
          summary.click();
        });
        const slot = make('span', 'ar-collect-slot');
        slot.append(button);
        summary.insertBefore(slot, summary.lastElementChild);
      }
      return;
    }
    for (const record of list.querySelectorAll('.ar-record')) {
      if (record.dataset.arReview) continue;
      const key = record.dataset.arRecord;
      if (!receiptSources(record, models).length) continue;
      if (key.startsWith('group:')) {
        // A merged document is only a presentation. Show its original controls
        // and let the operator choose the right bill, even with one match.
        const project = record.querySelector(':scope > summary .ar-identity strong').textContent;
        addAction(record, '收款 · ' + project + '，查看合併文件原單', () => {
          const controls = receiptSources(record, models);
          if (!controls.length) return;
          record.open = true;
          const pane = controls[0].closest('.ar-desktop, .ar-mobile');
          pane.querySelector('[data-bg-expand][aria-expanded="false"]')?.click();
          for (const control of controls) {
            const menu = control.closest('.bg-source-account-menu');
            if (menu) menu.open = true;
          }
          pane.scrollIntoView({block: 'nearest'});
        }, true);
        continue;
      }
      const model = models.get(key.slice(3));
      addAction(record, '收款 · ' + model.projectName + ' ' + model.sourceNo,
        () => {
          const button = receiptSources(record, models)[0];
          if (!button) return;
          for (const peer of list.querySelectorAll(':scope > details[open]')) {
            if (!peer.contains(record)) peer.open = false;
          }
          button.click();
        });
    }
    for (const group of list.querySelectorAll(':scope > .ar-k343-project-group')) {
      const title = group.querySelector('.ar-k343-project-identity');
      const gross = group.querySelector('.ar-k343-project-amount strong').textContent;
      title.querySelector('small').append(make('span', 'ar-project-gross', '請款合計 ' + gross));
      // A project has no ledger entry of its own. Reveal the original rows
      // without selecting, opening or posting any receipt on the user's behalf.
      if (group.classList.contains('ar-needs-review') || !group.querySelector('.ar-collect-slot')) continue;
      const records = [...group.querySelectorAll('.ar-record')];
      const payable = records.filter(r => Number(r.dataset.arBalance) > 0);
      const only = payable.length === 1 && payable[0].querySelector(':scope > summary .ar-quick-receive');
      if (only && records.every(r => r.dataset.arRecord.startsWith('ar:'))) {
        addAction(group, only.getAttribute('aria-label'), () => only.click());
        continue;
      }
      addAction(group, '收款 · ' + title.querySelector('strong').textContent + '，展開選擇原單', () => {
        const heading = group.querySelector(':scope > summary');
        if (!group.open) heading.click();
        heading.focus({preventScroll: true});
        heading.scrollIntoView({block: 'nearest'});
      }, true);
    }
  }

  window.KusheReceivableList = Object.freeze({
    mount(root, models, ui) {
      projectGroups.setGroupingEnabled(true);
      const result = previous.mount(root, models, ui);
      enhance(root, models);
      compactActions(root, models);
      discountActions(root.querySelector('.ar-list.ar-collect-list'), models, ui?.discount);
      return result;
    }
  });
}());
