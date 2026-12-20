(function () {
  'use strict';

  // Presentation only. No account IDs, business snapshots or sync controls.
  const dash = '—';
  const timestamp = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  });
  function taipei(ms) {
    if (!Number.isFinite(ms) || ms <= 0 || !Number.isFinite(new Date(ms).valueOf())) return dash;
    const part = Object.fromEntries(timestamp.formatToParts(ms).map(item => [item.type, item.value]));
    return part.year + '/' + part.month + '/' + part.day + ' ' + part.hour + ':' + part.minute + ':' + part.second;
  }

  function deviceMode(trusted, ephemeral) {
    if (trusted === true && ephemeral === false) return 'trusted';
    if (trusted === false && ephemeral === true) return 'temporary';
    return 'unknown';
  }

  const labels = {
    trusted: ['公司信任裝置', '可保留本機快取。自動同步前會檢查雲端版本。', '請至系統設定手動下載 JSON'],
    temporary: ['臨時裝置 · 雲端即時模式', '本機不新增帳務快取，既有快取會保留。儲存須連線並通過雲端版本檢查。', '臨時裝置不提供 JSON 下載'],
    unknown: ['裝置模式待確認', '請確認登入帳號與裝置設定。', 'JSON 下載權限待確認']
  };
  const attention = {
    WAITING_NETWORK: '等待網路', CONFLICT: '同步衝突', RACE_BLOCKED: '雲端版本已變更',
    TRUSTED_PRIORITY_AVAILABLE: '等待信任裝置確認', AUTH_REQUIRED: '請重新登入',
    PRINCIPAL_UNBOUND: '帳號待核對', SECRET_BLOCKED: '安全檢查未通過',
    SERVER_ERROR: '雲端回應異常', MANUAL_REQUIRED: '需要手動核對'
  };
  const results = {
    AUTH_CHANGED: '登入帳號已變更', AUTH_REQUIRED: '請重新登入', REMOTE_EMPTY: '雲端尚無資料',
    REMOTE_NEWER: '雲端資料較新', LOCAL_NEWER: '本機資料較新', LOCAL_EMPTY_REMOTE_EXISTS: '本機尚無資料',
    TEMPORARY_CLOUD_ONLY: '雲端即時模式', UPLOAD_COMPLETE: '上傳完成', RESTORE_COMPLETE: '還原完成',
    CANCELLED: '已取消上傳', RESTORE_CANCELLED: '已取消還原', UNKNOWN_CONFLICT: '版本待核對',
    ...attention
  };

  function method(s) {
    if (attention[s.autoCode]) return s.autoMessage || attention[s.autoCode];
    if (s.offline) return '已離線，等待網路';
    if (s.autoCode === 'SYNCING') return '同步中';
    if (s.pending || s.autoCode === 'WAITING') return '等待同步';
    if (s.autoCode === 'CHECKING') return '正在確認安全同步基準';
    if (s.mode === 'temporary' && s.autoCode === 'DEVICE_TRUST_REQUIRED') return '不啟用，使用雲端即時模式';
    if (s.mode === 'trusted' && ['ARMED', 'AUTO_SYNCED'].includes(s.autoCode)) return '已啟用';
    return s.autoCode === 'STOPPED' ? '未啟用' : '待確認';
  }

  function comparison(s) {
    if (s.busy || s.code === 'CHECKING') return ['核對中', '正在核對資料，請稍候。'];
    if (s.code && s.code !== 'SYNCED') {
      // Preserve the original restore, handoff, conflict and error instructions.
      const continuation = s.backupReady && ['LOCAL_NEWER', 'REMOTE_NEWER', 'TRUSTED_PRIORITY_AVAILABLE'].includes(s.code);
      return [continuation ? '等待確認還原' : results[s.code] || '核對未通過', s.message || '請重新檢查雲端同步。'];
    }
    if (attention[s.autoCode]) return [attention[s.autoCode], method(s)];
    if (s.offline) return ['已離線', '請在連線恢復後重新檢查。'];
    if (s.pending || ['WAITING', 'SYNCING', 'CHECKING'].includes(s.autoCode)) {
      return [method(s), '請在同步完成後重新檢查。'];
    }
    const normal = s.mode === 'temporary' && s.autoCode === 'DEVICE_TRUST_REQUIRED'
      || s.mode === 'trusted' && ['ARMED', 'AUTO_SYNCED'].includes(s.autoCode);
    const checked = taipei(s.checkedAt);
    if (normal && s.code === 'SYNCED' && s.hasLocal && s.hasRemote && checked !== dash) {
      return ['已同步 SYNCED', '核對時，此裝置與雲端的資料一致。同步不會自動下載 JSON 備份。', checked];
    }
    return ['待核對', '請確認裝置模式和自動同步狀態，再按「重新檢查」。'];
  }

  function text(id, value) {
    const node = document.getElementById(id);
    if (node && node.textContent !== value) node.textContent = value;
  }

  function paintSettings(s) {
    text('settingsSyncAutoState', method(s));
    text('settingsSyncBackupState', s.mode === 'trusted' ? '手動下載 JSON' : labels[s.mode][2]);
  }

  function paint(s) {
    const [mode, note, backup] = labels[s.mode];
    const [state, message, time = dash] = comparison(s);
    text('cloudSyncMode', mode);
    text('cloudSyncModeNote', note);
    text('cloudSyncAutoState', method(s));
    text('cloudSyncBackupState', backup);
    text('cloudSyncState', state);
    text('cloudSyncCheckedAt', time);
    text('cloudSyncMessage', message);
    text('cloudSyncLocalLabel', s.mode === 'temporary' ? '記憶體' : '此裝置');
    const summary = document.getElementById('cloudSyncSummary');
    if (summary) summary.dataset.status = time !== dash ? 'matched' : s.busy || s.code === 'CHECKING' ? 'checking' : 'review';
    const clear = s.busy || !s.code || ['CHECKING', 'TEMPORARY_CLOUD_ONLY'].includes(s.code)
      || s.code === 'SYNCED' && time === dash;
    if (clear || !s.hasLocal) {
      text('cloudSyncLocalScore', dash);
      text('cloudSyncLocalTime', dash);
    } else {
      text('cloudSyncLocalTime', taipei(s.localUpdatedAt).slice(0, 16));
    }
    if (clear || !s.hasRemote) {
      const empty = !clear && s.code === 'REMOTE_EMPTY' && s.hasLocal;
      text('cloudSyncRemoteScore', empty ? '0' : dash);
      text('cloudSyncRemoteTime', empty ? '尚無資料' : dash);
    } else {
      text('cloudSyncRemoteTime', taipei(s.remoteUpdatedAt).slice(0, 16));
    }
    if (clear || !s.hasLocal && !s.hasRemote) {
      text('cloudSyncEmail', dash);
      text('cloudSyncFingerprint', '本機 —／雲端 —');
    }
    paintSettings(s);
  }

  window.KusheSyncStatusK80 = Object.freeze({deviceMode, paint, paintSettings});
}());
