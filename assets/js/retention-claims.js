(function () {
  'use strict';
  const store = window.KuSheERPStore;
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = value => Number.isFinite(value) ? '$' + value.toLocaleString('zh-TW', {maximumFractionDigits:0}) : '待核對';
  const dateFormatter = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Taipei', year:'numeric', month:'2-digit', day:'2-digit'});
  const today = () => {
    const parts = Object.fromEntries(dateFormatter.formatToParts(new Date()).map(part => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const labels = Object.freeze({
    outstanding:'全部待收', all:'全部', claimable:'可請領', upcoming:'7 日內到期',
    pending_cheque:'支票待兌現', unplanned:'日期待確認', conditions_pending:'請領條件待確認', scheduled:'尚未到期',
    settled:'已收回', invalid:'資料待核對'
  });
  const priority = {invalid:0, claimable:1, conditions_pending:2, upcoming:3, unplanned:4, scheduled:5, pending_cheque:6, settled:7};
  let current = null;
  let lastDay = today();

  function rows(receivableId = '', asOf = today(), data) {
    if (typeof store?.retentionClaimRows !== 'function') throw new Error('保留款請領功能尚未完整載入，請重新整理。');
    return data === undefined ? store.retentionClaimRows(receivableId, asOf) : store.retentionClaimRows(receivableId, asOf, data);
  }
  function sumOpen(list, excludePending = false) {
    let total = 0;
    for (const row of list) {
      if (!Number.isSafeInteger(row.outstanding) || row.outstanding < 0) return NaN;
      total += excludePending ? row.availableToClaim ?? row.outstanding : row.outstanding;
      if (!Number.isSafeInteger(total)) return NaN;
    }
    return total;
  }
  function badge(row) {
    return `<span class="retention-claim-status is-${esc(row.reminderState)}">${esc(labels[row.reminderState] || labels.invalid)}</span>`;
  }
  function close(restore = true) {
    if (current?.busy) return false;
    const focus = current?.returnFocus;
    if (current?.timer) clearTimeout(current.timer);
    current?.node.remove();
    current = null;
    if (restore && focus?.isConnected) focus.focus({preventScroll:true});
    return true;
  }
  function shell(title, subtitle, body, footer) {
    const returnFocus = current?.returnFocus || document.activeElement;
    if (!close(false)) return null;
    const node = document.createElement('div');
    node.className = 'erp-detail-overlay retention-claims-overlay';
    node.innerHTML = `<section class="erp-detail-card retention-claims-card" role="dialog" aria-modal="true" aria-labelledby="retentionClaimsTitle"><header><div><small>保留款追蹤</small><h2 id="retentionClaimsTitle">${esc(title)}</h2><p>${esc(subtitle)}</p></div><button type="button" class="retention-claims-close" data-retention-close aria-label="關閉">×</button></header><div class="retention-claims-body">${body}</div><footer><p class="retention-claims-feedback" role="status" aria-live="polite" hidden></p>${footer}</footer></section>`;
    document.body.appendChild(node);
    const ctx = current = {node, returnFocus, busy:false, stale:false, timer:0};
    $$('[data-retention-close]', node).forEach(button => { button.onclick = () => close(); });
    node.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); close(); }
      if (event.key === 'Tab') {
        const focusable = $$('button,input,select,textarea,a[href],[tabindex]', node).filter(item => !item.disabled && item.tabIndex >= 0 && item.getClientRects().length && !item.closest('[inert]'));
        const first = focusable[0], last = focusable.at(-1);
        if (!first) { event.preventDefault(); return; }
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    });
    requestAnimationFrame(() => {
      if (current === ctx && !node.contains(document.activeElement)) $('[data-retention-close]', node)?.focus({preventScroll:true});
    });
    return ctx;
  }
  function feedback(ctx, message, tone = 'error') {
    if (!ctx?.node.isConnected) return;
    const target = $('.retention-claims-feedback', ctx.node);
    target.textContent = message;
    target.hidden = !message;
    target.dataset.tone = tone;
    target.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  }
  function reportError(error) { window.KushePhase1?.toast(error?.message || String(error)); }
  function normalizeOptions(options) {
    return {filter:Object.hasOwn(labels, options.filter) ? options.filter : 'outstanding', receivableId:String(options.receivableId || ''), query:String(options.query || '')};
  }
  function matches(row, options) {
    const state = options.filter;
    const query = options.query.trim().toLocaleLowerCase('zh-Hant');
    return (state === 'all' || state === 'outstanding' && row.reminderState !== 'settled' || row.reminderState === state)
      && (!query || `${row.sourceNo} ${row.customerName} ${row.projectName} ${row.conditionNote}`.toLocaleLowerCase('zh-Hant').includes(query));
  }
  function rowMarkup(row) {
    const id = esc(row.receivableId);
    const legacy = !row.hasPlan && row.legacyStatus === 'claimable' ? '<small>原紀錄：可請領；請另確認日期與條件。</small>' : '';
    const issue = row.reminderState === 'invalid' ? `<p class="retention-claim-issue">${esc((row.issues || []).map(item => typeof item === 'string' ? item : item.message || item.code).join('；') || '請先核對原請款與保留款紀錄。')}</p>` : '';
    return `<article class="retention-claim-row" data-retention-row="${id}"><div class="retention-claim-party"><strong>${esc(row.projectName || '案場未填')}</strong><small>${esc(row.customerName || '客戶未填')} · ${esc(row.sourceNo || '單號未填')}</small>${legacy}</div><div class="retention-claim-date"><b>${esc(row.claimDate || '可請領日未設定')}</b>${badge(row)}<small>${row.conditionsConfirmed ? '請領條件已確認' : '請領條件尚未確認'}</small></div><div class="retention-claim-money"><small>尚待收回</small><strong>${money(row.outstanding)}</strong><small>已收回 ${money(row.retentionReceived)}</small>${row.pendingRetentionReserved ? `<small>待收含支票 ${money(row.pendingRetentionReserved)} · 可再收 ${money(row.availableToClaim)}</small>` : ''}</div><div class="retention-claim-actions"><button type="button" class="commission-secondary" data-retention-plan="${id}">${row.reminderState === 'invalid' || row.reminderState === 'settled' || !row.canSave ? '查看安排' : row.hasPlan ? '編輯安排' : '設定請領日'}</button>${Number.isFinite(row.outstanding) && row.outstanding > 0 && row.reminderState !== 'invalid' ? `<button type="button" class="commission-secondary" data-retention-collect="${id}">${row.reminderState === 'pending_cheque' ? '查看支票' : '收保留款'}</button>` : ''}</div>${row.conditionNote ? `<p class="retention-claim-note">${esc(row.conditionNote)}</p>` : ''}${issue}</article>`;
  }
  function openManager(options = {}) {
    if (current?.busy) return;
    let all;
    const selected = normalizeOptions(options);
    try { all = rows(selected.receivableId); } catch (error) { reportError(error); return; }
    const filtered = all.filter(row => matches(row, selected)).sort((a, b) => (priority[a.reminderState] ?? 0) - (priority[b.reminderState] ?? 0) || String(a.claimDate || '9999').localeCompare(String(b.claimDate || '9999')) || String(a.sourceNo).localeCompare(String(b.sourceNo)));
    const open = all.filter(row => row.reminderState !== 'settled');
    const ready = all.filter(row => row.reminderState === 'claimable');
    const body = `<div class="retention-claim-summary"><div><span>保留款待收</span><strong>${money(sumOpen(open))}</strong><small>${open.length} 筆</small></div><div><span>目前可請領</span><strong>${money(sumOpen(ready, true))}</strong><small>${ready.length} 筆 · 日期已到且條件已確認</small></div></div><p class="retention-claim-help">請依合約、驗收或保固約定填寫日期並確認請領條件。待收含尚未兌現的支票，可請領金額已扣除這些票款。提醒顯示於 ERP 內，關閉網站時不會推播。</p><div class="retention-claim-filters"><label><span>請領狀態</span><select id="retentionClaimFilter">${Object.entries(labels).map(([value, label]) => `<option value="${value}"${selected.filter === value ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select></label><label><span>搜尋客戶／案場／單號／條件</span><input type="search" id="retentionClaimSearch" value="${esc(selected.query)}" placeholder="輸入關鍵字"></label></div><p class="retention-claim-count" aria-live="polite">符合 ${filtered.length} 筆 · 待收 ${money(sumOpen(filtered))}</p><div class="retention-claim-list">${filtered.map(rowMarkup).join('') || '<p class="retention-claim-empty">目前沒有符合條件的保留款。</p>'}</div>`;
    const ctx = shell('保留款請領安排', '依台灣日期 ' + today() + ' 顯示；涵蓋全部期間。', body, '<button type="button" class="commission-secondary" data-retention-close>關閉</button>');
    if (!ctx) return;
    ctx.manager = selected;
    $$('[data-retention-plan]', ctx.node).forEach(button => { button.onclick = () => openPlan(button.dataset.retentionPlan, selected); });
    $$('[data-retention-collect]', ctx.node).forEach(button => { button.onclick = () => collect(button.dataset.retentionCollect); });
    $('#retentionClaimFilter', ctx.node).onchange = event => openManager({...selected, filter:event.target.value, query:$('#retentionClaimSearch', ctx.node).value});
    const search = $('#retentionClaimSearch', ctx.node);
    let composing = false;
    const update = () => {
      clearTimeout(ctx.timer);
      ctx.timer = setTimeout(() => {
        if (!ctx.node.isConnected || current !== ctx) return;
        const cursor = search.selectionStart;
        openManager({...selected, query:search.value, filter:$('#retentionClaimFilter', ctx.node).value});
        const next = $('#retentionClaimSearch', current?.node || document);
        next?.focus({preventScroll:true});
        try { next?.setSelectionRange(cursor, cursor); } catch (_) {}
      }, 180);
    };
    search.addEventListener('compositionstart', () => { composing = true; clearTimeout(ctx.timer); });
    search.addEventListener('compositionend', () => { composing = false; update(); });
    search.addEventListener('input', event => {
      if (event.isComposing) { composing = true; clearTimeout(ctx.timer); return; }
      if (!composing) update();
    });
    return ctx;
  }
  function collect(receivableId) {
    let row;
    try { row = rows(receivableId).find(item => item.receivableId === receivableId); } catch (error) { reportError(error); return; }
    if (!row || row.reminderState === 'invalid' || !Number.isFinite(row.outstanding) || row.outstanding <= 0) { reportError(new Error('此筆保留款已更新，請重新開啟清單核對。')); return; }
    if (row.reminderState === 'pending_cheque' && window.KusheCheques?.openManager) {
      if (close(false)) window.KusheCheques.openManager({receivableId, filter:'pending'});
      return;
    }
    if (typeof window.KusheReceivables?.openRetentionReceipt !== 'function') { reportError(new Error('收款功能尚未完整載入，請重新整理。')); return; }
    if (!close(false)) return;
    window.KusheReceivables.openRetentionReceipt(receivableId);
  }
  function openPlan(receivableId, managerOptions = {}) {
    if (current?.busy) return;
    let row, snapshot;
    try {
      row = rows(String(receivableId).startsWith('orphan-billing:') ? '' : receivableId).find(item => item.receivableId === String(receivableId));
      if (!row) throw new Error('找不到此筆保留款，請重新開啟清單。');
      snapshot = ['invalid','settled'].includes(row.reminderState) ? '' : row.snapshot || store.retentionClaimSnapshot(receivableId);
    } catch (error) { reportError(error); return; }
    const editable = row.canSave === true && !['invalid','settled'].includes(row.reminderState);
    const issue = row.reminderState === 'invalid' ? `<p class="retention-claim-issue" role="alert">${esc((row.issues || []).join('；') || '原帳款資料待核對，暫停編輯請領安排。')}</p>` : row.reminderState === 'settled' ? '<p class="retention-claim-help">此筆保留款已全數收回，以下安排供查閱。</p>' : !editable ? '<p class="retention-claim-help">目前帳號可查閱，請由公司擁有者設定請領安排。</p>' : '';
    const content = `<div class="retention-claim-plan-heading">${badge(row)}<span>尚待收回 <strong>${money(row.outstanding)}</strong></span></div>${issue}<form id="retentionClaimForm"><fieldset${editable ? '' : ' disabled'}><div class="retention-claim-fields"><label><span>可請領日期（未確認可留白）</span><input type="date" name="claimDate" min="0001-01-01" max="9999-12-31" value="${esc(row.claimDate || '')}"></label><label><span>請領條件／核對依據（選填）</span><textarea name="conditionNote" rows="4" maxlength="1000" placeholder="例如：已完成驗收、取得簽收單，或依合約保固到期後請領。">${esc(row.conditionNote || '')}</textarea></label></div><label class="retention-claim-confirm"><input type="checkbox" name="conditionsConfirmed"${row.conditionsConfirmed ? ' checked' : ''}><span>我已核對這筆保留款的請領條件，確認全部完成。</span></label></fieldset><p class="retention-claim-help">日期已到且勾選條件確認，才會列為「可請領」。更改日期或條件後，請重新確認。留白不會推算日期。</p></form>`;
    const ctx = shell('請領日期與條件', `${row.customerName || '—'} · ${row.projectName || '—'} · ${row.sourceNo || '—'}`, content, `<button type="button" class="commission-secondary" data-retention-back>返回清單</button>${editable ? '<button type="submit" form="retentionClaimForm" class="commission-primary" data-retention-save>儲存請領安排</button>' : ''}`);
    if (!ctx) return;
    ctx.receivableId = String(receivableId);
    ctx.snapshot = snapshot;
    const form = $('#retentionClaimForm', ctx.node);
    $('[data-retention-back]', ctx.node).onclick = () => openManager(managerOptions);
    if (!editable) return;
    const dateInput = form.elements.claimDate, noteInput = form.elements.conditionNote, confirmed = form.elements.conditionsConfirmed;
    const requireConfirmation = () => { confirmed.checked = false; };
    dateInput.addEventListener('input', requireConfirmation);
    noteInput.addEventListener('input', requireConfirmation);
    const requestKey = 'retention-plan-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    form.onsubmit = async event => {
      event.preventDefault();
      if (ctx.busy || ctx.stale || form.dataset.committed || !form.reportValidity()) return;
      const values = {claimDate:dateInput.value, conditionNote:noteInput.value, conditionsConfirmed:confirmed.checked, expectedSnapshot:ctx.snapshot, idempotencyKey:requestKey};
      const temporarySession = store.isEphemeralMode?.() === true;
      ctx.busy = true;
      ctx.node.setAttribute('aria-busy', 'true');
      $('.retention-claims-card', ctx.node).inert = true;
      feedback(ctx, '儲存中，請稍候。', 'status');
      try {
        await store.saveRetentionClaimPlan(ctx.receivableId, values);
      } catch (error) {
        ctx.busy = false;
        ctx.node.removeAttribute('aria-busy');
        $('.retention-claims-card', ctx.node).inert = false;
        const code = String(error.code || '');
        const knownBeforeWrite = code.startsWith('RETENTION_CLAIM_') || ['CONFLICT','RACE_BLOCKED','PRINCIPAL_UNBOUND','DEVICE_TRUST_REQUIRED','EPHEMERAL_SESSION_NOT_READY','EPHEMERAL_CLOUD_UNAVAILABLE'].includes(code);
        const uncertain = error.transactionStatus === 'RECOVERY_REQUIRED' || ['EPHEMERAL_SESSION_CHANGED','EPHEMERAL_CLOUD_VERIFY_FAILED','VERIFY_FAILED','CAS_RESPONSE_INVALID'].includes(code) || temporarySession && !knownBeforeWrite;
        if (uncertain) {
          ctx.stale = true;
          $$('input,textarea,button[type="submit"]', ctx.node).forEach(item => { item.disabled = true; });
          feedback(ctx, '儲存狀態待核對，請保留本視窗內容，勿重送或清除資料。');
        } else {
          feedback(ctx, '未儲存：' + (error.message || String(error)));
        }
        return;
      }
      form.dataset.committed = 'true';
      $$('button[type="submit"]', ctx.node).forEach(item => { item.disabled = true; });
      ctx.busy = false;
      ctx.node.removeAttribute('aria-busy');
      $('.retention-claims-card', ctx.node).inert = false;
      try {
        const manager = openManager(managerOptions);
        if (!manager) throw new Error('Saved plan could not be displayed');
        feedback(manager, '保留款請領安排已儲存。', 'status');
        const result = store.getLastStoreTransactionResult?.();
        if (result?.status === 'COMMITTED_WITH_NOTIFICATION_WARNING') window.KusheRecovery?.showResult?.(result);
        else window.KushePhase1?.toast('保留款請領安排已儲存');
      } catch (_) {
        const visible = current?.node.isConnected ? current : ctx;
        feedback(visible, '安排已儲存；畫面更新異常，請重新整理，勿重送。', 'status');
        $$('button[type="submit"]', visible.node).forEach(item => { item.disabled = true; });
      }
    };
  }
  function enhanceReceivables(app) {
    if (!app || $('#retentionClaimToolbar', app)) return;
    let all;
    try { all = rows(); } catch (error) { reportError(error); return; }
    const open = all.filter(row => row.reminderState !== 'settled');
    const ready = open.filter(row => row.reminderState === 'claimable');
    const bar = document.createElement('section');
    bar.id = 'retentionClaimToolbar';
    bar.className = 'retention-claim-toolbar';
    bar.innerHTML = `<div><strong>保留款請領安排</strong><span>待收 ${money(sumOpen(open))} · 可請領 ${ready.length} 筆</span></div><button type="button" class="commission-secondary">查看／設定請領日期</button>`;
    const heading = $('.commissions-heading', app);
    if (heading) heading.after(bar); else app.prepend(bar);
    $('button', bar).onclick = () => openManager();
    const byId = new Map(all.map(row => [row.receivableId, row]));
    $$('[data-expand-receivable],[data-mobile-receivable]', app).forEach(node => {
      const id = node.dataset.expandReceivable || node.dataset.mobileReceivable;
      const row = byId.get(id);
      if (!row) return;
      const target = $('.receivable-actions', node) || $('.mobile-receivable-actions', node);
      if (!target || $('[data-retention-plan]', target)) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'retention-claim-row-link';
      button.dataset.retentionPlan = id;
      button.textContent = '請領安排 · ' + (labels[row.reminderState] || labels.invalid);
      button.onclick = event => { event.stopPropagation(); openPlan(id); };
      target.appendChild(button);
    });
  }
  function attentionItems(data, asOf = today()) {
    let all;
    try { all = rows('', asOf, data); }
    catch (_) { return [{type:'保留款資料待核對', tone:'red', icon:'shield-check', count:1, amount:NaN, retentionFilter:'invalid'}]; }
    const types = [
      ['invalid','保留款資料待核對','red'], ['claimable','保留款可請領','orange'],
      ['conditions_pending','保留款請領條件待確認','orange'], ['upcoming','保留款 7 日內到期','blue'],
      ['unplanned','保留款日期待確認','blue'], ['scheduled','保留款尚未到期','blue']
    ];
    return types.flatMap(([state, type, tone]) => {
      const matching = all.filter(row => row.reminderState === state);
      return matching.length ? [{type, tone, icon:'shield-check', count:matching.length, amount:sumOpen(matching, state !== 'invalid'), retentionFilter:state}] : [];
    });
  }
  document.addEventListener('click', event => {
    const target = event.target.closest?.('[data-retention-filter]');
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    openManager({filter:target.dataset.retentionFilter});
  }, true);
  window.addEventListener('kushe:data-updated', () => {
    const ctx = current;
    if (!ctx || ctx.busy) return;
    if (ctx.manager) {
      // Keep an in-progress search stable; the next filter or keypress reads fresh state.
      if (document.activeElement === $('#retentionClaimSearch', ctx.node)) return;
      openManager(ctx.manager);
      return;
    }
    if (!ctx.snapshot || !ctx.receivableId) return;
    try { if (store.retentionClaimSnapshot(ctx.receivableId) === ctx.snapshot) return; } catch (_) {}
    ctx.stale = true;
    $$('button[type="submit"]', ctx.node).forEach(button => { button.disabled = true; });
    feedback(ctx, '這筆保留款或請領安排已更新。輸入已保留，請返回清單後重新核對。');
  });
  function refreshDate() {
    const day = today();
    if (day === lastDay) return;
    lastDay = day;
    window.KusheDashboard?.refresh?.();
    if (current?.manager && !current.busy) openManager(current.manager);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshDate(); });
  setInterval(refreshDate, 60000);
  window.KusheRetentionClaims = {openManager, openPlan, close, enhanceReceivables, attentionItems};
}());
