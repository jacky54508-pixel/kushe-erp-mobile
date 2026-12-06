(function () {
  'use strict';

  // Presentation only. Keep the original form nodes, values, submit handlers,
  // writers and successful-save close paths. Nothing is persisted here.
  const names = Object.freeze({
    projectMasterForm: '案場', customerMasterForm: '客戶',
    quotationForm: '報價單', newPayableForm: '應付',
    materialMasterForm: '材料', materialVendorForm: '材料廠商',
    employeeForm: '員工', dailyWorkForm: '每日施工',
    dailyQuickProjectForm: '新增案場', inputInvoiceForm: '進項發票',
    newReceiptForm: '收款', receiptEditorForm: '收款與客戶扣款'
  });
  const formSelector = Object.keys(names).map(id => '#' + id).join(',');
  const closeSelector = '[data-close-detail],[data-close-employee],.quotation-close,' +
    '.commission-drawer-close,[data-cancel],[data-daily-quick-project-cancel]';
  const focusSelector = 'button,a[href],input:not([type="hidden"]),select,textarea,' +
    'summary,[tabindex],[contenteditable="true"]';
  const records = new Map(), inertNodes = new Map();
  let sequence = 0, active = null, scheduled = false, focusing = false;
  let lastAction = null, bypassClose = null;

  function visible(node) {
    if (!(node instanceof HTMLElement) || !node.isConnected || node.closest('[hidden]')) return false;
    const css = getComputedStyle(node);
    return css.display !== 'none' && css.visibility !== 'hidden' && node.getClientRects().length > 0;
  }
  function usable(node) {
    return visible(node) && !node.disabled && !node.closest('[inert]');
  }
  function fieldSnapshot(form) {
    // Disabled / read-only totals and preview controls are not editable drafts.
    // Include unnamed line inputs, multiple selections and row count/order.
    return JSON.stringify(Array.from(form.querySelectorAll('input,select,textarea')).filter(node =>
      !node.disabled && !node.readOnly && !['button', 'submit', 'reset', 'hidden'].includes(node.type)
    ).map(node => [node.name || '', node.id || '', node.type || node.tagName,
      node.type === 'checkbox' || node.type === 'radio' ? [node.value, node.checked] :
      node.tagName === 'SELECT' && node.multiple ? Array.from(node.selectedOptions, item => item.value) : node.value]));
  }
  function dirty(record) {
    // Daily's durable-save marker is written by its original submit controller.
    // A saved-but-not-refreshed view must not be called an unsaved draft.
    if (record.form.id === 'dailyWorkForm' && record.form.dataset.committed === 'true') return false;
    return fieldSnapshot(record.form) !== record.baseline;
  }
  function layerFor(form) {
    if (form.id === 'dailyQuickProjectForm') return form.closest('#dailyQuickProjectLayer');
    return form.closest('.erp-detail-overlay,#quotationLayer,#commissionDrawerLayer');
  }
  function triggerDescription(node) {
    if (!(node instanceof HTMLElement)) return null;
    return {node, id: node.id,
      data: Array.from(node.attributes).filter(item => item.name.startsWith('data-')).map(item => [item.name, item.value]),
      text: node.textContent.trim(), host: node.closest('[id$="App"]')?.id || ''};
  }
  function resolveTrigger(description) {
    if (!description) return null;
    if (usable(description.node)) return description.node;
    const originalMenu = description.node.closest('details[data-k40-row-menu]')?.querySelector(':scope > summary');
    if (usable(originalMenu)) return originalMenu;
    if (description.id) {
      const node = document.getElementById(description.id);
      if (usable(node)) return node;
    }
    const host = description.host ? document.getElementById(description.host) : document;
    if (host && description.data.length) {
      const matches = Array.from(host.querySelectorAll('button,a,[role="button"],summary')).filter(node =>
        description.data.every(([name, value]) => node.getAttribute(name) === value)
        && node.textContent.trim() === description.text);
      for (const match of matches) {
        if (usable(match)) return match;
        const summary = match.closest('details[data-k40-row-menu]')?.querySelector(':scope > summary');
        if (usable(summary)) return summary;
      }
    }
    const heading = host?.querySelector?.('h1');
    if (description.host && visible(heading)) { heading.tabIndex = -1; return heading; }
    return null;
  }
  function focus(node) {
    if (!usable(node)) return;
    focusing = true;
    try { node.focus({preventScroll: true}); } finally { focusing = false; }
  }
  function tabStops(record) {
    const nodes = Array.from(record.dialog.querySelectorAll(focusSelector)).filter(node =>
      usable(node) && node.tabIndex >= 0);
    return nodes.filter(node => {
      if (node.type !== 'radio' || !node.name) return true;
      const group = nodes.filter(other => other.type === 'radio' && other.name === node.name && other.form === node.form);
      return node === (group.find(other => other.checked) || group[0]);
    });
  }
  function initialFocus(record) {
    // Do not open the software keyboard merely by opening a mobile form.
    const first = matchMedia('(max-width: 820px)').matches ? record.heading :
      tabStops(record).find(node => node.matches('input,select,textarea'));
    focus(first || record.heading || record.dialog);
  }
  function restoreInert() {
    for (const [node, previous] of inertNodes) node.inert = previous;
    inertNodes.clear();
  }
  function keepBackgroundInert(layer) {
    const next = new Set();
    function include(node) {
      // CloudSync and authentication own appShell.inert. Never write it or
      // infer that their lock has ended; only fence its presentation regions.
      if (node.id === 'appShell') { for (const child of node.children) include(child); return; }
      // Do not take ownership of a specialist controller's existing lock.
      if (node.inert && !inertNodes.has(node)) return;
      if (!node.matches('script,style,link,template')) next.add(node);
    }
    for (let branch = layer; branch && branch !== document.body; branch = branch.parentElement) {
      const parent = branch.parentElement;
      if (!parent) break;
      for (const sibling of parent.children) {
        if (sibling !== branch && sibling instanceof HTMLElement) include(sibling);
      }
    }
    for (const [node, previous] of inertNodes) {
      if (!next.has(node)) { node.inert = previous; inertNodes.delete(node); }
    }
    for (const node of next) {
      if (!inertNodes.has(node)) inertNodes.set(node, node.inert);
      node.inert = true;
    }
  }
  function foreignDialogAbove(record) {
    // Existing specialist dialogs keep their own keyboard/close contracts.
    // Pause while a child or subsequently appended foreign dialog is open.
    return Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"],dialog[open]')).reverse().find(dialog => {
      if (!visible(dialog) || dialog === record.dialog || dialog.contains(record.dialog)) return false;
      if (Array.from(records.values()).some(item => item.dialog === dialog)) return false;
      return record.layer.contains(dialog) || Boolean(record.layer.compareDocumentPosition(dialog) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
  }
  function register(form) {
    // This ID is also reused by a dedicated, already keyboard-managed editor.
    // Keep that editor's complete existing lifecycle instead of partially
    // attaching the generic guard to its unrelated close controls.
    if (form.id === 'dailyWorkForm' && form.closest('.unbilled-drawer')) return null;
    const layer = layerFor(form), dialog = form.closest('[role="dialog"]');
    if (!layer || !dialog) return null;
    let heading = dialog.querySelector('header h2,header h3,h2,h3');
    const labelled = (dialog.getAttribute('aria-labelledby') || '').trim().split(/\s+/).filter(Boolean);
    if (!dialog.getAttribute('aria-label') && !labelled.some(id => document.getElementById(id)?.textContent.trim())) {
      if (heading) {
        if (!heading.id) heading.id = 'k44-form-dialog-title-' + (++sequence);
        dialog.setAttribute('aria-labelledby', heading.id);
      } else dialog.setAttribute('aria-label', names[form.id]);
    }
    if (heading) heading.tabIndex = -1;
    else { dialog.tabIndex = -1; heading = dialog; }
    const focused = document.activeElement;
    const opener = lastAction && !layer.contains(lastAction) ? lastAction :
      focused instanceof HTMLElement && !layer.contains(focused) ? focused : null;
    return {form, layer, dialog, heading, order: ++sequence,
      trigger: triggerDescription(opener), baseline: fieldSnapshot(form),
      lastSavedBatch: form.dataset.lastSavedBatch || '', submitted: false};
  }
  function reconcile() {
    scheduled = false;
    const previous = active;
    for (const [form] of records) if (!visible(form)) records.delete(form);
    for (const form of document.querySelectorAll(formSelector)) {
      if (!visible(form)) continue;
      if (!records.has(form)) {
        const record = register(form);
        if (record) records.set(form, record);
      }
      const record = records.get(form), batch = form.dataset.lastSavedBatch || '';
      if (record && form.id === 'dailyWorkForm' && batch && batch !== record.lastSavedBatch) {
        record.lastSavedBatch = batch; record.baseline = fieldSnapshot(form); record.submitted = false;
      }
    }
    const top = Array.from(records.values()).sort((a, b) => b.order - a.order)[0] || null;
    const foreign = top && foreignDialogAbove(top);
    active = top && !foreign ? top : null;
    if (active) keepBackgroundInert(active.layer);
    else if (top && foreign && top.layer.contains(foreign)) keepBackgroundInert(top.layer);
    else restoreInert();
    if (active !== previous && active) {
      if (previous && !records.has(previous.form)) {
        const target = resolveTrigger(previous.trigger);
        if (target && active.layer.contains(target)) focus(target); else initialFocus(active);
      } else if (!active.dialog.contains(document.activeElement) || !usable(document.activeElement)) initialFocus(active);
    } else if (previous && !records.has(previous.form) && !top) {
      requestAnimationFrame(() => {
        const dialogs = Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"],dialog[open]')).filter(visible);
        const target = resolveTrigger(previous.trigger);
        if (!active && !Array.from(records.keys()).some(visible) &&
            (!dialogs.length || dialogs.some(dialog => dialog.contains(target)))) focus(target);
      });
    }
  }
  function schedule() {
    if (scheduled) return;
    scheduled = true; queueMicrotask(reconcile);
  }
  function cancelEvent(event) { event.preventDefault(); event.stopImmediatePropagation(); }
  function busy(record) {
    if (record.form.id === 'dailyWorkForm' && record.form._dailySubmitContext?.review?.busy) return true;
    return record.submitted && Array.from(record.form.querySelectorAll('button[type="submit"],input[type="submit"]')).some(node => node.disabled);
  }
  function allowClose(record) {
    if (busy(record)) return false;
    // The original Daily review owns the stale/recovery draft confirmation.
    if (record.form.id === 'dailyWorkForm' && record.form.dataset.draftReviewRequired === 'true') return true;
    return !dirty(record) || window.confirm('「' + names[record.form.id] + '」有尚未儲存的內容。確定要放棄並關閉嗎？\n按「取消」可繼續編輯。');
  }
  function closeControl(record) {
    return Array.from(record.dialog.querySelectorAll(closeSelector)).find(node => usable(node));
  }
  function retainFocus(record) {
    if (active !== record || !usable(record.dialog) || record.dialog.contains(document.activeElement)) return;
    // A pointer on a non-focusable backdrop blurs the input before click/confirm.
    // Retain this dialog's last live field; never steal focus from a child dialog.
    if (foreignDialogAbove(record)) return;
    if (usable(record.lastFocused) && record.dialog.contains(record.lastFocused)) focus(record.lastFocused);
    else initialFocus(record);
  }
  function requestClose(record, event) {
    cancelEvent(event);
    if (!allowClose(record)) { retainFocus(record); return; }
    const button = closeControl(record);
    if (!button) return;
    bypassClose = button;
    try { button.click(); } finally { bypassClose = null; }
  }
  document.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const action = target.closest('button,a,[role="button"],summary');
    if (action && action !== bypassClose) lastAction = action;
    if (!active || !active.layer.contains(target)) return;
    const close = target.closest(closeSelector);
    if (close && active.dialog.contains(close)) {
      if (close === bypassClose) return;
      if (!allowClose(active)) cancelEvent(event);
      return;
    }
    const backdrop = target === active.layer || target.matches('.commission-drawer-backdrop,[data-daily-quick-project-cancel]');
    if (backdrop) requestClose(active, event);
  }, true);
  document.addEventListener('submit', event => {
    const record = records.get(event.target);
    if (record) record.submitted = true;
  }, true);
  // The quotation editor closes its own unit list on outside scroll/resize.
  // Capture that exact transition before its listener runs. The next Escape
  // from the same focused field can then finish the unit interaction safely.
  function noteUnitViewportChange(event) {
    if (active?.form.id !== 'quotationForm') return;
    const input = document.activeElement;
    if (!input?.matches('input.quote-unit') || input.form !== active.form) return;
    const menu = active.form.querySelector('#quotationUnitMenu');
    if (menu && !menu.hidden && !(event.target instanceof Node && menu.contains(event.target))) {
      active.unitViewportEscape = input;
    }
  }
  window.addEventListener('scroll', noteUnitViewportChange, {capture: true, passive: true});
  window.addEventListener('resize', noteUnitViewportChange, {capture: true, passive: true});
  for (const type of ['pointerdown', 'focusout', 'input']) {
    document.addEventListener(type, () => { if (active?.unitViewportEscape) active.unitViewportEscape = null; }, true);
  }
  document.addEventListener('keydown', event => {
    // The quick-project child's original Escape handler runs at the layer.
    if (active?.form.id === 'dailyQuickProjectForm' && event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) requestClose(active, event);
    // The original quote/daily forms can leave focus on their header close button
    // after Tab navigation. Intercept only that exact button's Escape before a
    // nested layer can stop propagation; retain every existing unsaved/busy gate.
    if (active && (active.form.id === 'quotationForm' || active.form.id === 'dailyWorkForm')
        && event.key === 'Escape' && !event.isComposing && event.keyCode !== 229
        && event.target instanceof Element
        && event.target.matches('.commission-drawer-close,.quotation-close')
        && active.dialog.contains(event.target)) requestClose(active, event);
  }, true);
  document.addEventListener('keydown', event => {
    if (!active || event.isComposing || event.keyCode === 229) return;
    const unit = active.unitViewportEscape;
    if (unit) {
      active.unitViewportEscape = null;
      if (event.key === 'Escape' && event.target === unit && document.activeElement === unit) {
        event.preventDefault(); return;
      }
    }
    if (event.defaultPrevented) return;
    if (event.key === 'Escape') { requestClose(active, event); return; }
    if (event.key !== 'Tab') return;
    const stops = tabStops(active), first = stops[0], last = stops[stops.length - 1];
    if (!first) { event.preventDefault(); focus(active.heading); return; }
    const current = document.activeElement;
    if (event.shiftKey && (current === first || !stops.includes(current))) {
      event.preventDefault(); focus(last);
    } else if (!event.shiftKey && (current === last || !active.dialog.contains(current))) {
      event.preventDefault(); focus(first);
    }
  });
  document.addEventListener('focusin', event => {
    if (!active) return;
    if (active.dialog.contains(event.target)) active.lastFocused = event.target;
    else if (!focusing) retainFocus(active);
  });
  window.addEventListener('beforeunload', event => {
    if (Array.from(records.values()).some(record => visible(record.form) && dirty(record))) {
      event.preventDefault(); event.returnValue = '';
    }
  });
  new MutationObserver(schedule).observe(document.body, {
    subtree: true, childList: true, attributes: true,
    attributeFilter: ['hidden', 'class', 'style', 'data-last-saved-batch']
  });
  schedule();
}());
