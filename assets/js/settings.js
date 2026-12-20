(function () {
  'use strict';

  const store = window.KuSheERPStore;
  const $ = (selector, root = document) => root.querySelector(selector);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const credentialKeys = new Set([
    'username','password','loginusername','loginpassword','cloudurl','cloudpublishablekey',
    'supabaseurl','supabasepublishablekey','servicerolekey','secretkey','jwtsecret'
  ]);
  const topLevelAuthKeys = new Set(['accesstoken','refreshtoken','session','authsession']);
  const normalizedKey = (value) => String(value || '').replace(/[^a-z0-9]/gi,'').toLowerCase();
  let active = false;
  let ready = false;
  let busy = false;

  function state() {
    return store.getState?.() || {};
  }

  function roleLabel(value) {
    return ({owner:'負責人／最高權限',admin:'管理員',accounting:'會計',employee:'員工'})[String(value || '')] || '—';
  }

  function businessStamp(value) {
    const raw = String(value || '').trim();
    if (!raw || !Number.isFinite(Date.parse(raw))) return '—';
    return new Intl.DateTimeFormat('zh-TW', {
      timeZone:'Asia/Taipei', year:'numeric', month:'2-digit', day:'2-digit',
      hour:'2-digit', minute:'2-digit', hour12:false
    }).format(new Date(raw));
  }

  function safeBackupSnapshot(value) {
    const copy = JSON.parse(JSON.stringify(value || {}));
    if (copy.settings && typeof copy.settings === 'object' && !Array.isArray(copy.settings)) {
      Object.keys(copy.settings).forEach((key) => {
        if (credentialKeys.has(normalizedKey(key))) delete copy.settings[key];
      });
    }
    Object.keys(copy).forEach((key) => {
      if (topLevelAuthKeys.has(normalizedKey(key))) delete copy[key];
    });
    delete copy.localCommitToken;
    delete copy.recoveryMarker;
    delete copy.transactionJournal;
    return copy;
  }

  function backupFileName() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone:'Asia/Taipei', year:'numeric', month:'2-digit', day:'2-digit',
      hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:false
    }).formatToParts(new Date()).map((part) => [part.type,part.value]));
    return `KusheERP_safe_backup_${parts.year}${parts.month}${parts.day}_${parts.hour}${parts.minute}${parts.second}.json`;
  }

  function input(name) {
    return $("[data-settings-field='" + name + "']");
  }

  function setBusy(value) {
    busy = Boolean(value);
    const host = $('#settingsApp');
    if (!host) return;
    host.querySelectorAll('button,input').forEach((node) => { node.disabled = busy; });
    const save = $('#settingsSave',host);
    if (save) save.textContent = busy ? '儲存中…' : '儲存公司設定';
    const backup=$('#settingsBackup',host),device=window.KusheCloudSync?.deviceSecurityStatus?.();
    if(backup&&!device?.trusted)backup.disabled=true;
  }

  function render() {
    if (!active) return;
    const host = $('#settingsApp');
    if (!host) return;
    const data = state(), s = data.settings || {}, user = window.KusheAuthGate?.user?.() || {};
    const companyContext = window.KusheAuthGate?.companyContext?.() || null;
    const auto = window.KusheCloudSync?.autoStatus?.() || {};
    const device = window.KusheCloudSync?.deviceSecurityStatus?.() || {mode:'temporary',trusted:false,explicit:false};
    const units = Array.isArray(s.quotationUnitPresets) ? s.quotationUnitPresets.filter(Boolean) : [];
    const notes = Array.isArray(s.quotationPublicNotePresets) ? s.quotationPublicNotePresets : [];
    const defaultTax = store.num(s.defaultTax) || 5;
    host.innerHTML = `
      <section class="commissions-heading settings-heading">
        <div><h1>系統設定</h1><p>管理公司基本資料、帳戶安全與備份入口。登入密碼與雲端憑證不寫入 ERP 業務設定。</p></div>
        <span class="settings-readonly-badge">最後更新 ${esc(businessStamp(data.meta?.updatedAt))}</span>
      </section>
      <section class="settings-layout">
        <article class="commission-panel settings-card settings-company">
          <header class="settings-card-head">
            <div><span class="settings-icon" aria-hidden="true"><i data-icon="building-2"></i></span><div><h2>公司資料</h2><p>套用於 ERP 公司基本資訊與後續文件資料來源。</p></div></div>
            <span class="settings-status-pill">正式設定</span>
          </header>
          <div class="settings-form-grid" role="group" aria-label="公司資料設定">
            <label><span>公司名稱</span><input data-settings-field="company" lang="zh-Hant" autocomplete="organization" value="${esc(s.company || '')}"></label>
            <label><span>統一編號</span><input data-settings-field="taxId" inputmode="numeric" autocomplete="off" value="${esc(s.taxId || '')}"></label>
            <label><span>負責人</span><input data-settings-field="owner" lang="zh-Hant" autocomplete="name" value="${esc(s.owner || '')}"></label>
            <label><span>電話</span><input data-settings-field="phone" inputmode="tel" autocomplete="tel" value="${esc(s.phone || '')}"></label>
            <label class="settings-wide"><span>地址</span><input data-settings-field="address" lang="zh-Hant" autocomplete="street-address" value="${esc(s.address || '')}"></label>
            <label><span>預設稅率（%）</span><input data-settings-field="defaultTax" type="number" min="0.01" max="100" step="0.01" inputmode="decimal" value="${esc(defaultTax)}"></label>
          </div>
          <p class="settings-tax-note">變更預設稅率不會回寫既有請款或發票；儲存前會再次確認。</p>
          <footer class="settings-actions"><button class="commission-primary" id="settingsSave" type="button">儲存公司設定</button></footer>
        </article>

        <div class="settings-side">
          <article class="commission-panel settings-card">
            <header class="settings-card-head"><div><span class="settings-icon" aria-hidden="true"><i data-icon="user-round"></i></span><div><h2>帳戶安全</h2><p>登入由 Supabase Auth 管理，不保存 ERP 登入密碼。</p></div></div></header>
            <dl class="settings-kv">
              <div><dt>目前登入 Email</dt><dd>${esc(user.email || '—')}</dd></div>
              <div><dt>所屬公司</dt><dd>${esc(companyContext?.companyName || '—')}</dd></div>
              <div><dt>公司角色</dt><dd>${esc(roleLabel(companyContext?.role))}</dd></div>
              <div><dt>員工綁定</dt><dd>${esc(companyContext?.employeeId || '尚未綁定員工')}</dd></div>
              <div><dt>公司身分驗證</dt><dd>${companyContext?.shadowVerified?'Shadow PASS':'—'}</dd></div>
              <div><dt>登入方式</dt><dd>Supabase Auth</dd></div>
            </dl>
            <footer class="settings-actions"><button class="commission-secondary" id="settingsPassword" type="button">變更密碼</button></footer>
          </article>

          <article class="commission-panel settings-card settings-device-security">
            <header class="settings-card-head"><div><span class="settings-icon" aria-hidden="true"><i data-icon="shield-check"></i></span><div><h2>此裝置資料模式</h2><p>新裝置預設使用臨時模式；設為公司信任裝置後，才啟用本機快取與自動同步。</p></div></div><span class="settings-device-pill ${device.trusted?'is-trusted':'is-temporary'}">${device.trusted?'公司信任裝置':'臨時／未信任裝置'}</span></header>
            <dl class="settings-kv">
              <div><dt>本機快取與自動同步</dt><dd>${device.trusted?'允許（仍受版本與衝突保護）':'不啟用（使用雲端即時模式）'}</dd></div>
              <div><dt>裝置信任</dt><dd>${device.explicit?'已明確設定':'尚未設定，安全預設為臨時裝置'}</dd></div>
            </dl>
            <p class="settings-device-warning">${device.trusted?'此裝置可保留 ERP 本機快取。若是公司手機／辦公室電腦可維持此模式。':'臨時裝置的 ERP 業務資料僅保留在目前工作階段的記憶體，不寫入本機帳務快取；儲存須連線並通過雲端版本檢查。先前信任模式留下的本機資料會保留，使用完畢後請登出。'}</p>
            <footer class="settings-actions"><button class="${device.trusted?'commission-secondary':'commission-primary'}" id="settingsDeviceTrust" type="button">${device.trusted?'取消公司信任':'設為公司信任裝置'}</button></footer>
          </article>

          <article class="commission-panel settings-card">
            <header class="settings-card-head"><div><span class="settings-icon" aria-hidden="true"><i data-icon="arrow-down-to-line"></i></span><div><h2>同步與備份</h2><p>系統會核對雲端版本，遇到衝突時停止自動覆蓋。</p></div></div></header>
            <dl class="settings-kv settings-sync-status">
              <div><dt>自動同步</dt><dd id="settingsSyncAutoState">${esc(auto.message || '正在確認…')}</dd></div>
              <div><dt>完整安全備份</dt><dd id="settingsSyncBackupState">${device.trusted?'手動下載 JSON':'臨時裝置不提供 JSON 下載'}</dd></div>
              <div><dt>ERP 資料更新</dt><dd>${esc(businessStamp(data.meta?.updatedAt))}</dd></div>
            </dl>
            <div class="settings-button-grid">
              <button class="commission-primary" id="settingsCloud" type="button">開啟雲端同步</button>
              <button class="commission-secondary" id="settingsBackup" type="button" ${device.trusted?'':'disabled title="臨時裝置禁止下載完整 ERP 業務快照"'}>下載安全 JSON 備份</button>
            </div>
            <p class="settings-caption">${device.trusted?'同步不會自動下載備份。JSON 包含已提交的 ERP 資料與非敏感設定，不含登入或雲端憑證。':'臨時裝置儲存時須連線並通過雲端版本檢查。如需完整備份，請在公司信任裝置下載。'}</p>
          </article>

          <article class="commission-panel settings-card">
            <header class="settings-card-head"><div><span class="settings-icon" aria-hidden="true"><i data-icon="file-text"></i></span><div><h2>報價預設值</h2><p>共用單位與常用對外備註由報價單模組維護。</p></div></div></header>
            <div class="settings-stats"><article data-kpi="settings.units" role="button" tabindex="0" aria-label="查看單位範本對應明細" aria-expanded="false"><span>單位範本</span><strong>${units.length}</strong><small>筆</small></article><article data-kpi="settings.notes" role="button" tabindex="0" aria-label="查看常用對外備註對應明細" aria-expanded="false"><span>常用對外備註</span><strong>${notes.length}</strong><small>筆</small></article></div>
            <div class="settings-tags">${units.map((unit)=>`<span>${esc(unit)}</span>`).join('') || '<span>尚無單位範本</span>'}</div>
            <footer class="settings-actions"><button class="commission-secondary" id="settingsQuotation" type="button">前往報價單管理</button></footer>
          </article>
        </div>
      </section>`;

    $('#settingsSave',host)?.addEventListener('click', save);
    $('#settingsPassword',host)?.addEventListener('click', () => document.getElementById('changePasswordButton')?.click());
    $('#settingsDeviceTrust',host)?.addEventListener('click', () => changeDeviceTrust(device.trusted?'temporary':'trusted'));
    $('#settingsCloud',host)?.addEventListener('click', () => window.KusheCloudSync?.open?.());
    $('#settingsBackup',host)?.addEventListener('click', downloadBackup);
    $('#settingsQuotation',host)?.addEventListener('click', () => window.KushePhase1?.navigate?.('quotations'));
    window.KusheIcons?.render(host);
    setBusy(false);
    try {
      const ui = window.KusheSyncStatusK80;
      ui?.paintSettings({
        mode: ui.deviceMode(device.trusted, store.isEphemeralMode?.()),
        autoCode: auto.code, autoMessage: auto.message, pending: auto.pending,
        offline: window.navigator?.onLine === false
      });
    } catch (_) { /* Keep the original controls and fallback labels available. */ }
  }

  async function changeDeviceTrust(mode) {
    if(busy)return;
    const trusted=mode==='trusted';
    const message=trusted
      ? '確定將這台裝置設為「公司信任裝置」嗎？\n\n只有公司持有、受你控制的手機或電腦才應啟用。啟用後允許安全自動同步與後續自動載入雲端資料。'
      : '確定取消這台裝置的公司信任嗎？\n\n系統會先核對本機與雲端資料一致，再切換為雲端即時模式；後續儲存不寫入本機帳務快取。既有本機資料會保留。\n\n若有未儲存內容、同步尚未完成或無法連線，會保留目前模式與資料，請處理後再試。';
    if(!window.confirm(message))return;
    setBusy(true);
    try {
      if(!window.KusheCloudSync?.setDeviceMode)throw new Error('裝置模式服務尚未就緒，請重新載入後再試。');
      await window.KusheCloudSync.setDeviceMode(trusted?'trusted':'temporary');
      window.KushePhase1?.toast?.(trusted?'已設為公司信任裝置':'已取消公司信任；後續儲存使用雲端即時模式，既有本機資料保留');
      render();
    } catch (error) {
      const messages={DEVICE_MODE_SETTINGS_REVIEW_REQUIRED:'本機含有需要另行安全核對的舊設定，裝置模式與資料均保留；請先完成安全設定核對，再切換模式。',DEVICE_MODE_EDITOR_DIRTY:'尚有未儲存內容或開啟中的表單，請先完成或取消編輯，再切換裝置模式。',DEVICE_MODE_BUSY:'資料正在儲存、同步或檢查中，裝置模式尚未切換；請完成後再試。',DEVICE_MODE_UNSYNCED:'本機與雲端尚未確認一致，裝置模式與資料均保留；請先完成雲端同步。',DEVICE_MODE_CHANGED:'登入、資料或編輯狀態已變更，裝置模式尚未切換；請重新核對。',RACE_BLOCKED:'雲端資料剛剛已更新，裝置模式尚未切換；請先重新核對同步。',AUTH_REQUIRED:'登入狀態已失效，裝置模式尚未切換；請重新登入。',AUTH_CHANGED:'登入帳號已變更，裝置模式尚未切換；請重新登入。',SERVER_ERROR:'無法完成雲端驗證，裝置模式與資料均保留；請確認網路後再試。',ERROR:'無法完成雲端驗證，裝置模式與資料均保留；請確認網路後再試。'};
      window.KushePhase1?.toast?.(messages[error?.code]||(error?.name==='TypeError'?'無法完成雲端連線，裝置模式與資料均保留；請確認網路後再試。':error?.message)||'裝置信任設定失敗，原模式與資料均保留');
    }finally{setBusy(false)}
  }

  async function save() {
    if (busy) return;
    const current = state().settings || {}, previousTax = store.num(current.defaultTax) || 5;
    const values = {
      company: input('company')?.value || '',
      taxId: input('taxId')?.value || '',
      owner: input('owner')?.value || '',
      phone: input('phone')?.value || '',
      address: input('address')?.value || '',
      defaultTax: input('defaultTax')?.value || ''
    };
    const nextTax = Number(values.defaultTax);
    if (!Number.isFinite(nextTax) || nextTax <= 0 || nextTax > 100) {
      window.KushePhase1?.toast?.('預設稅率必須大於 0 且不超過 100%。');
      input('defaultTax')?.focus();
      return;
    }
    if (Math.round(nextTax * 100) / 100 !== Math.round(previousTax * 100) / 100) {
      const confirmed = window.confirm(`確定將預設稅率由 ${previousTax}% 改為 ${Math.round(nextTax * 100) / 100}% 嗎？\n\n既有請款／發票不會被回寫；新的預設計算會使用新稅率。`);
      if (!confirmed) return;
    }
    setBusy(true);
    try {
      const result = await store.saveSystemSettings(values);
      window.KushePhase1?.toast?.(result?.changed ? '系統設定已儲存' : '設定沒有變更');
      render();
    } catch (error) {
      window.KushePhase1?.toast?.(error?.message || '系統設定儲存失敗');
      setBusy(false);
    }
  }

  async function downloadBackup() {
    if (busy) return;
    setBusy(true);
    try {
      const committed = await store.readCommittedSnapshot();
      const data = safeBackupSnapshot(committed.data);
      const blob = new Blob([JSON.stringify(data,null,2)], {type:'application/json;charset=utf-8'});
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = backupFileName(); link.hidden = true;
      document.body.appendChild(link); link.click(); link.remove();
      queueMicrotask(() => URL.revokeObjectURL(url));
      window.KushePhase1?.toast?.('已送出 JSON 備份下載，請在瀏覽器下載清單確認檔案。');
    } catch (error) {
      window.KushePhase1?.toast?.(error?.message || '備份建立失敗');
    } finally {
      setBusy(false);
    }
  }

  async function activate() {
    active = true;
    if (!ready) { await store.load(); ready = true; }
    render();
  }
  function deactivate() { active = false; }

  window.addEventListener('kushe:data-updated', () => { if (active) render(); });
  window.addEventListener('kushe:device-trust-changed', () => { if (active) render(); });
  window.addEventListener('storage', () => { if (active) render(); });
  window.KusheSettings = Object.freeze({ activate, deactivate, render });

  // P21: read-only KPI destinations; original calculations and save paths are unchanged.

  window.KusheKpi.register('settings',{anchor:'.settings-stats',active:()=>active,read(action){
    const s=window.KuSheERPStore.getState().settings||{};
    if(action==='units')return {title:'報價單位範本',scope:'查看目前範本，不修改共用設定。',columns:['單位'],rows:(Array.isArray(s.quotationUnitPresets)?s.quotationUnitPresets.filter(Boolean):[]).map((r,i)=>({id:String(i),cells:[typeof r==='object'?r.name||r.unit||r.value||'未命名':r]}))};
    if(action==='notes')return {title:'常用對外備註',scope:'只顯示現有範本，不修改請款或報價單。',columns:['備註'],rows:(Array.isArray(s.quotationPublicNotePresets)?s.quotationPublicNotePresets:[]).map((r,i)=>({id:String(i),cells:[typeof r==='object'?r.text||r.note||r.content||r.name||'未命名':r]}))};return null;
  }});

}());
