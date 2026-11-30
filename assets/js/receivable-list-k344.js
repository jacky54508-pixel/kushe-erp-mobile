/* K34.4: display-only refinements to existing K34.3A cards. No ledger/store writes. */
(function () {
  'use strict';
  const previous = window.KusheReceivableList;
  const projectGroups = window.KusheReceivableProjectGroups;
  if (typeof previous?.mount !== 'function' || typeof projectGroups?.setGroupingEnabled !== 'function') return;

  let mode = 'project';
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
      const sections = keys.map(month => {
        const section = make('section', 'ar-k344-month-block');
        section.dataset.arMonth = month || 'unknown';
        section.append(monthHeading(month, buckets.get(month).length));
        const records = make('div', 'ar-k344-month-records');
        // Move the ORIGINAL bound card elements. Do not clone or rebind controls.
        for (const record of buckets.get(month)) records.append(record);
        section.append(records);
        return section;
      });
      holder.replaceChildren(...sections);
      count++;
    }
    return count;
  }

  function modeControl() {
    const group = make('div', 'ar-k344-mode-control');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', '應收帳款檢視方式');
    for (const option of [
      {id:'project',label:'依案場'},
      {id:'single',label:'依請款單'}
    ]) {
      const button = make('button', 'ar-k344-mode-button', option.label);
      button.type = 'button';
      button.dataset.arViewMode = option.id;
      button.setAttribute('aria-pressed', String(mode === option.id));
      button.addEventListener('click', () => {
        if (mode === option.id) return;
        mode = option.id;
        // Existing renderer will remount the same documents. It does not post or save receipts.
        window.KusheReceivables?.render?.();
      });
      group.append(button);
    }
    return group;
  }

  function enhance(root, models) {
    if (!root || !(models instanceof Map)) return false;
    const list = root.querySelector('.ar-list');
    if (!list || list.querySelector('.ar-k344-mode-control')) return false;
    list.dataset.arViewMode = mode;
    const header = list.querySelector(':scope > .ar-list-heading');
    if (header) header.append(modeControl());
    if (mode === 'project') monthBlocks(root, models);
    return true;
  }

  window.KusheReceivableListK344 = Object.freeze({
    enhance,
    getMode() { return mode; },
    setMode(next) {
      if (next !== 'project' && next !== 'single') return false;
      mode = next;
      return true;
    }
  });

  window.KusheReceivableList = Object.freeze({
    mount(root, models, ui) {
      projectGroups.setGroupingEnabled(mode === 'project');
      const result = previous.mount(root, models, ui);
      enhance(root, models);
      return result;
    }
  });
}());
