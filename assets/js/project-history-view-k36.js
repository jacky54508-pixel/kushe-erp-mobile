(function () {
  'use strict';

  // K36 is a projection only: this module receives a snapshot and owns DOM state.
  // It never reads the Store, writes business records, or opens an editing flow.
  const TYPES = [
    ['construction', '施工'], ['billing', '請款'],
    ['merged_document', '合併對外文件'], ['allowance', '折讓'],
    ['receipt', '收款'], ['retention_receipt', '保留款收回'],
    ['cheque', '票據'], ['retention_condition', '保留款請領條件']
  ];
  const PAGE_SIZE = 50;
  const amountFormat = new Intl.NumberFormat('zh-TW', {
    style: 'currency', currency: 'TWD', minimumFractionDigits: 0, maximumFractionDigits: 4
  });
  const text = (value) => value === null || value === undefined ? '' : String(value);
  const normalize = (value) => text(value).normalize('NFKC').toLocaleLowerCase('zh-Hant').trim();
  const fields = (value) => Array.isArray(value) ? value.filter((row) => row && (text(row.label) || text(row.value))) : [];
  let renderSequence = 0;

  function node(tag, className, content) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (content !== undefined) element.textContent = text(content);
    return element;
  }

  function fieldList(rows, className) {
    const list = node('dl', className);
    rows.forEach((row) => {
      const field = node('div', 'k36-history-field');
      field.append(node('dt', '', row.label), node('dd', '', row.value));
      list.append(field);
    });
    return list;
  }

  function periodKey(event) {
    return typeof event.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(event.date)
      ? event.date.slice(0, 7) : 'undated';
  }

  function periodLabel(key) {
    return key === 'undated' ? '日期未記錄' : key.slice(0, 4) + ' 年 ' + Number(key.slice(5, 7)) + ' 月';
  }

  function searchText(event) {
    return normalize([
      event.title, event.typeLabel, event.date, event.dateLabel, event.status && event.status.label,
      event.amountLabel, Number.isFinite(event.amount) ? event.amount : '',
      event.source && event.source.id, ...(Array.isArray(event.sourceIds) ? event.sourceIds : []),
      ...fields(event.lineage).flatMap((row) => [row.label, row.value]),
      ...fields(event.details).flatMap((row) => [row.label, row.value])
    ].join(' '));
  }

  function entryCard(event, index, prefix, expanded) {
    const card = node('article', 'k36-history-entry');
    card.dataset.k36Entry = text(event.id);
    card.dataset.k36Type = text(event.type);
    card.setAttribute('aria-labelledby', prefix + '-entry-' + index);

    const heading = node('header', 'k36-history-entry-head');
    const content = node('div', 'k36-history-entry-heading');
    const meta = node('div', 'k36-history-entry-meta');
    meta.append(node('span', 'k36-history-type', event.typeLabel || '紀錄'));
    const visibleDate = (event.dateLabel || '原紀錄日期') + ' · ' + (event.date || '日期未記錄');
    const date = node(event.date ? 'time' : 'span', 'k36-history-date', visibleDate);
    if (event.date) date.setAttribute('datetime', event.date);
    meta.append(date);
    const title = node('h4', 'k36-history-entry-title', event.title || event.typeLabel || '來源紀錄');
    title.id = prefix + '-entry-' + index;
    content.append(meta, title);
    if (event.status && event.status.label) {
      const tone = ['neutral', 'success', 'warning', 'danger'].includes(event.status.tone) ? event.status.tone : 'neutral';
      const status = node('span', 'k36-history-status is-' + tone, event.status.label);
      status.dataset.k36Status = text(event.status.code);
      content.append(status);
    }
    heading.append(content);
    if (Number.isFinite(event.amount) && !['unknown', 'per_source', 'not_applicable'].includes(event.amountDisplay)) {
      const amount = node('div', 'k36-history-amount');
      amount.append(node('span', '', event.amountLabel || '紀錄金額'), node('strong', '', amountFormat.format(event.amount)));
      heading.append(amount);
    } else if (['per_source', 'not_applicable'].includes(event.amountDisplay)) {
      if (event.amountLabel) heading.append(node('p', 'k36-history-amount-note', event.amountLabel));
    } else {
      const amount = node('div', 'k36-history-amount is-unknown');
      amount.append(node('span', '', event.amountLabel || '紀錄金額'), node('strong', '', '金額未記錄或待核對'));
      heading.append(amount);
    }
    card.append(heading);

    const lineage = fields(event.lineage), detailRows = fields(event.details);
    const source = node('div', 'k36-history-source');
    source.dataset.k36Source = '';
    if (event.source) {
      source.dataset.k36SourceCollection = text(event.source.collection);
      source.dataset.k36SourceId = text(event.source.id);
    }
    if (lineage.length) {
      lineage.slice(0, 2).forEach((row) => {
        const item = node('span', 'k36-history-source-item');
        item.append(node('span', '', row.label), node('b', '', row.value));
        source.append(item);
      });
    } else {
      source.append(node('span', '', '來源：' + (event.typeLabel || '案場紀錄')));
    }
    card.append(source);

    if (lineage.length || detailRows.length) {
      const disclosure = node('details', 'k36-history-details');
      disclosure.dataset.k36Details = text(event.id);
      disclosure.open = expanded.has(text(event.id));
      const summary = node('summary', '', '查看來源與明細');
      summary.append(node('span', 'k36-history-detail-count', (lineage.length + detailRows.length) + ' 項'));
      disclosure.append(summary);
      const detailBody = node('div', 'k36-history-detail-body');
      if (lineage.length) {
        detailBody.append(node('h5', '', '來源紀錄'), fieldList(lineage, 'k36-history-fields k36-history-lineage'));
      }
      if (detailRows.length) {
        detailBody.append(node('h5', '', '紀錄明細'), fieldList(detailRows, 'k36-history-fields'));
      }
      disclosure.append(detailBody);
      disclosure.addEventListener('toggle', () => {
        if (disclosure.open) expanded.add(text(event.id)); else expanded.delete(text(event.id));
      });
      card.append(disclosure);
    }
    return card;
  }

  function sourceNotices(model) {
    const notices = Array.isArray(model.notices) ? model.notices.filter((notice) => notice && notice.message) : [];
    if (!notices.length) return null;
    const section = node('details', 'k36-history-notices');
    section.dataset.k36Notices = '';
    if (model.status === 'partial' || model.status === 'unavailable') section.classList.add('is-review');
    const title = model.status === 'partial' ? '部分來源待核對' : '來源說明';
    section.append(node('summary', '', title + ' · ' + notices.length + ' 項'));
    const list = node('ul', '');
    notices.forEach((notice) => list.append(node('li', '', notice.message)));
    section.append(list);
    if (model.status === 'unavailable') section.open = true;
    return section;
  }

  function renderUnavailable(container) {
    const panel = node('section', 'k36-history k36-history-unavailable');
    panel.dataset.k36History = '';
    panel.dataset.k36Error = '';
    panel.setAttribute('role', 'status');
    panel.append(node('h2', '', '案場歷程暫時無法載入'), node('p', '', '請重新開啟此案場。'));
    container.replaceChildren(panel);
  }

  function render(container, options) {
    if (!container || typeof container.replaceChildren !== 'function') return;
    let model;
    try {
      if (!window.KusheProjectHistoryModel || typeof window.KusheProjectHistoryModel.build !== 'function') throw new Error('MODEL_UNAVAILABLE');
      model = window.KusheProjectHistoryModel.build({ snapshot: options && options.snapshot, projectId: text(options && options.project && options.project.id) });
      if (!model || !Array.isArray(model.events)) throw new Error('MODEL_INVALID');
    } catch (_) {
      renderUnavailable(container);
      return;
    }

    const prefix = 'k36-history-' + (++renderSequence);
    // The model orders instants with their saved timezone offsets; keep that order.
    const events = model.events.map((event, index) => ({ event, index, search: searchText(event) }));
    const categories = TYPES.map(([type, label]) => ({ type, label, count: events.filter((row) => row.event.type === type).length }));
    const known = new Set(categories.map((category) => category.type));
    events.forEach(({ event }) => {
      if (!known.has(event.type)) {
        known.add(event.type);
        categories.push({ type: event.type, label: event.typeLabel || '其他紀錄', count: events.filter((row) => row.event.type === event.type).length });
      }
    });
    let selectedType = 'all', query = '', composing = false, limit = PAGE_SIZE;
    const expanded = new Set();
    const root = node('section', 'k36-history');
    root.dataset.k36History = '';
    root.dataset.k36State = text(model.status);
    const header = node('header', 'k36-history-head');
    const heading = node('div', '');
    const headingLine = node('div', 'k36-history-title-row');
    headingLine.append(node('h2', '', '案場歷程'), node('span', 'k36-history-readonly', '唯讀查閱'));
    heading.append(headingLine, node('p', '', '集中查看施工、請款、折讓、收款與保留款紀錄。'));
    header.append(heading, node('span', 'k36-history-order', '最新紀錄在前'));
    root.append(header);
    const notices = sourceNotices(model);
    if (notices) root.append(notices);

    const toolbar = node('section', 'k36-history-toolbar');
    toolbar.setAttribute('aria-label', '篩選案場歷程');
    const filters = node('div', 'k36-history-filters');
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', '紀錄類別');
    const filterButtons = [];
    [{ type: 'all', label: '全部', count: events.length }, ...categories].forEach((category) => {
      const button = node('button', 'k36-history-filter');
      button.type = 'button';
      button.dataset.k36Filter = category.type;
      button.setAttribute('aria-pressed', String(category.type === selectedType));
      button.setAttribute('aria-label', category.label + '，' + category.count + ' 筆紀錄');
      button.append(node('span', '', category.label), node('span', 'k36-history-filter-count', category.count));
      button.addEventListener('click', () => { selectedType = category.type; limit = PAGE_SIZE; updateList(); });
      filters.append(button);
      filterButtons.push(button);
    });
    const searchRow = node('div', 'k36-history-search-row');
    const searchLabel = node('label', 'k36-history-search-label');
    searchLabel.htmlFor = prefix + '-search';
    searchLabel.append(node('span', '', '搜尋紀錄'));
    const search = node('input', 'k36-history-search');
    search.id = prefix + '-search';
    search.type = 'search';
    search.autocomplete = 'off';
    search.placeholder = '搜尋單號、戶別、內容或備註';
    search.dataset.k36Search = '';
    searchLabel.append(search);
    const clear = node('button', 'k36-history-clear', '清除篩選');
    clear.type = 'button';
    clear.dataset.k36Clear = '';
    clear.addEventListener('click', () => { selectedType = 'all'; query = ''; search.value = ''; limit = PAGE_SIZE; updateList(); search.focus(); });
    searchRow.append(searchLabel, clear);
    toolbar.append(filters, searchRow);
    root.append(toolbar);

    const result = node('p', 'k36-history-result');
    result.dataset.k36ResultCount = '';
    result.setAttribute('role', 'status');
    result.setAttribute('aria-live', 'polite');
    const list = node('div', 'k36-history-timeline');
    list.dataset.k36Timeline = '';
    const more = node('div', 'k36-history-more');
    const moreCount = node('span', '');
    const moreButton = node('button', 'k36-history-more-button', '顯示更多紀錄');
    moreButton.type = 'button';
    moreButton.dataset.k36More = '';
    moreButton.addEventListener('click', () => { limit += PAGE_SIZE; updateList(); });
    more.append(moreCount, moreButton);
    root.append(result, list, more);
    container.replaceChildren(root);

    function updateList() {
      const needle = normalize(query);
      const matching = events.filter((row) => (selectedType === 'all' || row.event.type === selectedType) && (!needle || row.search.includes(needle)));
      filterButtons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.k36Filter === selectedType)));
      clear.disabled = selectedType === 'all' && !query;
      result.textContent = selectedType === 'all' && !needle
        ? '全部 ' + events.length + ' 筆紀錄'
        : '找到 ' + matching.length + ' 筆紀錄 · 全部 ' + events.length + ' 筆';
      list.replaceChildren();
      if (!matching.length) {
        const empty = node('div', 'k36-history-empty');
        empty.dataset.k36Empty = '';
        empty.append(node('h3', '', events.length ? '沒有符合條件的紀錄' : '目前尚無可列示的歷程'));
        empty.append(node('p', '', events.length ? '可改用其他關鍵字或清除篩選。' : '已能確認屬於本案場的紀錄會顯示於此。'));
        list.append(empty);
      } else {
        const periods = [];
        matching.slice(0, limit).forEach(({ event, index }) => {
          const key = periodKey(event);
          // Consecutive groups preserve model order even across timezone boundaries.
          if (!periods.length || periods[periods.length - 1].key !== key) periods.push({ key, rows: [] });
          periods[periods.length - 1].rows.push({ event, index });
        });
        periods.forEach(({ rows, key }) => {
          const period = node('section', 'k36-history-period');
          period.dataset.k36Period = key;
          const periodHead = node('h3', 'k36-history-period-title', periodLabel(key));
          const entries = node('ol', 'k36-history-entries');
          rows.forEach(({ event, index }) => {
            const item = node('li', 'k36-history-item');
            item.append(entryCard(event, index, prefix, expanded));
            entries.append(item);
          });
          period.append(periodHead, entries);
          list.append(period);
        });
      }
      more.hidden = matching.length <= PAGE_SIZE;
      moreCount.textContent = '已顯示 ' + Math.min(limit, matching.length) + ' / ' + matching.length + ' 筆';
      moreButton.disabled = limit >= matching.length;
      moreButton.textContent = limit >= matching.length ? '已顯示全部紀錄' : '顯示更多紀錄';
    }

    search.addEventListener('compositionstart', () => { composing = true; });
    search.addEventListener('compositionend', () => { composing = false; query = search.value; limit = PAGE_SIZE; updateList(); });
    search.addEventListener('input', (event) => {
      if (composing || event.isComposing) return;
      query = search.value; limit = PAGE_SIZE; updateList();
    });
    updateList();
  }

  window.KusheProjectHistoryView = Object.freeze({ render });
}());
