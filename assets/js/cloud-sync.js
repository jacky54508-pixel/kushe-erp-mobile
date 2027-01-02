(function () {
  'use strict';

  const config = window.KUSHE_PHASE1_CONFIG || {};
  const BUSINESS_COLLECTIONS = [
    'customers', 'projects', 'vendors', 'materials', 'employees', 'banks', 'quotations',
    'dailyLogs', 'attendance', 'commissions', 'billings', 'receivables', 'payables',
    'invoices', 'payments', 'salaryPayments', 'payroll', 'bankTransactions'
  ];
  const RESTORE_DB_NAME = 'KuSheERP25_Core34_DB';
  const RESTORE_DB_STORE = 'erp';
  const RESTORE_STATE_KEY = 'main';
  const RESTORE_EMERGENCY_KEY = 'KuSheERP25_EMERGENCY';
  const RESTORE_MAX_BYTES = 20 * 1024 * 1024;
  const AUTO_BASELINE_KEY = 'kushe_erp_cloud_auto_v1';
  const AUTO_APPLY_PENDING_KEY = 'kushe_erp_cloud_apply_pending_v1';
  const AUTO_APPLY_FENCE_SCHEMA = 'kushe-cloud-apply-fence-v2';
  const AUTO_APPLY_FENCE_VERSION = 2;
  const RESTORE_BACKUP_MARKER_KEY = 'kushe_erp_restore_backup_handoff_v1';
  const RESTORE_BACKUP_MARKER_TTL_MS = 30 * 60 * 1000;
  const DEVICE_TRUST_KEY = 'kushe_erp_device_trust_v1';
  const DEVICE_TRUST_SCHEMA = 'kushe-device-trust-v1';
  const AUTO_DEBOUNCE_MS = 8000;
  const AUTO_ONLINE_RETRY_MS = 3000;
  const BILLING_ALLOWANCE_CAPABILITY = 'billing-allowances-v2';
  const BILLING_ALLOWANCE_SCHEMA = 'kushe.billing.allowances.v1';
  const BILLING_ALLOWANCE_READY_MS = 60000;
  const SETTINGS_CREDENTIAL_KEYS = new Set([
    'username', 'password', 'loginusername', 'loginpassword', 'cloudurl',
    'cloudpublishablekey', 'supabaseurl', 'supabasepublishablekey',
    'servicerolekey', 'secretkey', 'jwtsecret'
  ]);
  const TOP_LEVEL_AUTH_KEYS = new Set(['accesstoken', 'refreshtoken', 'session', 'authsession']);
  const SECRET_KEYS = new Set(['password', 'secret', 'servicerole', 'accesstoken', 'refreshtoken', 'jwtsecret']);
  const STATUS_TEXT = {
    AUTH_REQUIRED: '登入狀態已失效，請重新登入。',
    AUTH_CHANGED: '登入帳號已變更，請重新檢查並確認雲端操作。',
    PRINCIPAL_UNBOUND: '本機資料尚未確認屬於目前帳號，請手動核對雲端同步。',
    DEVICE_TRUST_REQUIRED: '此裝置尚未設為公司信任裝置，已停止持久化自動同步。',
    TEMPORARY_CLOUD_ONLY: '臨時裝置使用雲端即時模式；ERP 業務資料不寫入此裝置的本機快取。',
    REMOTE_EMPTY: '雲端尚無資料，可手動上傳本機備份。',
    SYNCED: '本機與雲端一致。',
    LOCAL_NEWER: '本機資料時間較新。系統不會自動覆蓋；若確認雲端才是正確版本，可手動以雲端覆蓋本機。',
    REMOTE_NEWER: '雲端資料較新，可在確認後安全還原至本機。',
    LOCAL_EMPTY_REMOTE_EXISTS: '此瀏覽器沒有 ERP 資料，可從雲端安全還原。',
    UNKNOWN_CONFLICT: '資料版本無法安全判定，已停止同步。',
    SECRET_BLOCKED: '偵測到未清除的憑證欄位，已停止同步。',
    RACE_BLOCKED: '雲端資料剛剛已更新，為避免覆蓋已停止同步。',
    PAYMENT_REVERSAL_HISTORY: '付款沖回紀錄不完整或有衝突，已停止同步。請先核對兩端帳務。',
    RECEIPT_REVERSAL_HISTORY: '應收款沖回紀錄不完整或有衝突，已停止同步。請先核對兩端帳務。',
    RETENTION_REVERSAL_HISTORY: '保留款沖回紀錄不完整或有衝突，已停止同步。請先核對兩端帳務。',
    TRUSTED_PRIORITY_AVAILABLE: '雲端最後更新來自臨時裝置，且與此公司信任裝置從同一版本分叉。已停止自動同步，等待公司信任裝置確認處置。',
    VERIFY_FAILED: '雲端驗證失敗，請停止操作。',
    CAS_RESPONSE_INVALID: '雲端版本回應無法驗證，已停止同步。',
    ALLOWANCE_SERVER_REQUIRED: '雲端尚未啟用折讓版本保護，正式折讓入帳暫停。',
    ALLOWANCE_PREFLIGHT_REQUIRED: '請先重新核對雲端與本機資料，再確認折讓入帳。',
    ALLOWANCE_LEDGER_INVALID: '折讓紀錄格式待核對，已停止同步。',
    SERVER_ERROR: '雲端服務回應錯誤，已停止同步。',
    CANCELLED: '已取消上傳。',
    UPLOAD_COMPLETE: '雲端同步完成。',
    RESTORE_BLOCKED: '目前資料狀態不允許雲端還原。',
    RESTORE_CANCELLED: '已取消雲端還原。',
    RESTORE_BACKUP_READY: '本機備份下載已觸發。請完成瀏覽器下載；若 Safari 要求重新登入，登入後回到雲端同步即可繼續。系統不會自動還原。',
    RESTORE_RACE_BLOCKED: '雲端資料剛剛已更新，為避免還原錯誤已停止。',
    RESTORE_VERIFY_FAILED: '還原驗證失敗，已嘗試恢復原本本機資料。請停止操作。',
    RESTORE_CRITICAL_FAILURE: 'RESTORE CRITICAL FAILURE：原本本機資料也無法完整恢復，請立即停止操作。',
    RESTORE_COMPLETE: '雲端資料已安全還原，即將重新載入 ERP。',
    RESTORE_HANDOFF_BLOCKED: '資料已完成還原，但同步基準交接未完成。請勿重複還原；需重新核對雲端同步。',
    ERROR: '雲端檢查失敗，請稍後再試。'
  };
  const AUTO_STATUS_TEXT = {
    PRINCIPAL_UNBOUND: '帳號同步基準未綁定，需要手動核對',
    DEVICE_TRUST_REQUIRED: '臨時／未信任裝置：自動同步已停止',
    STOPPED: '未啟用',
    CHECKING: '正在確認安全同步基準',
    ARMED: '已啟用',
    WAITING: '等待同步',
    SYNCING: '同步中',
    AUTO_SYNCED: '已同步',
    WAITING_NETWORK: '等待網路',
    MANUAL_REQUIRED: '需要手動同步',
    CONFLICT: '偵測到衝突，已停止',
    RACE_BLOCKED: '雲端版本已變更，已停止',
    TRUSTED_PRIORITY_AVAILABLE: '臨時裝置與公司資料衝突，等待信任裝置確認',
    SECRET_BLOCKED: '安全檢查未通過，已停止',
    SERVER_ERROR: '雲端回應無法驗證，已停止',
    AUTH_REQUIRED: '未登入'
  };

  let currentStatus = null;
  let busy = false;
  let uiBound = false;
  let autoState = { code: 'STOPPED', message: AUTO_STATUS_TEXT.STOPPED, pending: false, armed: false };
  let autoStarted = false;
  let autoArmed = false;
  let autoRunning = false;
  let autoGeneration = 0;
  let autoTimer = null;
  let autoOnlineTimer = null;
  let autoController = null;
  let autoRetryMode = '';
  let autoPendingVerification = null;
  let temporarySessionBaseline = null;
  // Only sync bookkeeping is invalidated. ERP snapshots are never touched here.
  let principalId = null;
  let syncGeneration = 0;
  let operationTail = Promise.resolve();
  let activeOperation = null;
  const pendingOperations = new Map();
  let syncOrigin = 'USER_LOCAL_EDIT';
  const requestControllers = new Set();
  let billingAllowanceCapability = null;
  let billingAllowanceReady = null;
  let deviceModeChangePromise = null;

  function observedPrincipal() {
    const gate = window.KusheAuthGate;
    return gate?.session()?.access_token ? String(gate.user()?.id || '') : '';
  }

  function readDeviceTrustRecord(userId = observedPrincipal()) {
    try {
      const raw=window.localStorage.getItem(DEVICE_TRUST_KEY);
      if(!raw)return null;
      const value=JSON.parse(raw);
      if(!value||typeof value!=='object'||Array.isArray(value)
        ||value.schema!==DEVICE_TRUST_SCHEMA||value.version!==1
        ||!['trusted','temporary'].includes(value.mode)
        ||typeof value.userId!=='string'||!value.userId
        ||typeof value.updatedAt!=='string'||!Number.isFinite(Date.parse(value.updatedAt)))return null;
      if(userId&&value.userId!==userId)return null;
      return {schema:value.schema,version:1,mode:value.mode,userId:value.userId,updatedAt:value.updatedAt};
    } catch (_) { return null; }
  }

  function deviceSecurityStatus() {
    const record=readDeviceTrustRecord(observedPrincipal());
    return {
      mode:record?.mode==='trusted'?'trusted':'temporary',
      trusted:record?.mode==='trusted',
      explicit:Boolean(record),
      updatedAt:record?.updatedAt||''
    };
  }

  function deviceAllowsAutomaticSync() {
    return deviceSecurityStatus().trusted;
  }

  function setDeviceMode(mode) {
    if(deviceModeChangePromise)return deviceModeChangePromise;
    const next=mode==='trusted'?'trusted':'temporary';
    const work=async()=>{
      const userId=observedPrincipal(),store=window.KuSheERPStore,editor=editorReadiness();
      if(!userId)throw new CloudSyncError('AUTH_REQUIRED');
      if(!editor.safe)throw new CloudSyncError('DEVICE_MODE_EDITOR_DIRTY');
      if(busy||activeOperation||pendingOperations.size||autoRunning||cloudPollRunning||cloudRequest||requestControllers.size)throw new CloudSyncError('DEVICE_MODE_BUSY');
      if(!store?.transitionDeviceMode)throw new CloudSyncError('DEVICE_MODE_UNAVAILABLE');
      const shell=document.getElementById('appShell');
      if(!shell||!('inert' in shell))throw new CloudSyncError('DEVICE_MODE_UNAVAILABLE');
      const resumeAuto=autoStarted,priorInert=shell.inert,priorMemory=store.getState?.(),priorTemporaryBaseline=temporarySessionBaseline,resumeTemporaryEvents=cloudEventsEnabled;
      stopAutoBackup();
      const generation=syncGeneration;
      let prepared=null,local=null,remote=null,row=null,auth=null,completed=false,result=null;
      const guard=()=>{
        const current=editorReadiness(true);
        return observedPrincipal()===userId&&generation===syncGeneration&&current.safe&&current.generation===editor.generation;
      };
      editorLease=true;shell.inert=true;
      try{
        result=await store.transitionDeviceMode(next,{userId,guard,prepare:async snapshot=>{
          auth=await authContext();
          if(!guard())throw new CloudSyncError('DEVICE_MODE_CHANGED');
          if(next==='trusted')return null;
          local=await snapshotInfo(snapshot.data);
          // A legacy credential-only field must not be silently removed or
          // carried into a new cloud-only writer with a different payload.
          if(await fingerprint(snapshot.data)!==local.fingerprint)throw new CloudSyncError('DEVICE_MODE_SETTINGS_REVIEW_REQUIRED');
          const firstRow=await readRemote(auth),firstRemote=firstRow?await validateRemoteSnapshot(firstRow.data,firstRow.updated_at):null;
          if(!firstRow||!firstRemote||firstRemote.fingerprint!==local.fingerprint)throw new CloudSyncError('DEVICE_MODE_UNSYNCED');
          row=await readRemote(await revalidatePrincipal(auth));remote=row?await validateRemoteSnapshot(row.data,row.updated_at):null;
          if(!row||!remote||!sameSyncVersion(firstRow.sync_version,row.sync_version)||String(firstRow.updated_at||'')!==String(row.updated_at||'')||firstRemote.fingerprint!==remote.fingerprint||!guard())throw new CloudSyncError('RACE_BLOCKED');
          prepared={userId,syncVersion:serverSyncVersion(row.sync_version),updatedAt:String(row.updated_at||''),fingerprint:remote.fingerprint};
          return prepared;
        }});
        if(next==='temporary'){
          temporarySessionBaseline=prepared;
          currentStatus=classified('TEMPORARY_CLOUD_ONLY',auth,local,remote,row,false,false);
          setAutoState('DEVICE_TRUST_REQUIRED',{pending:false,armed:false,message:'臨時裝置：雲端即時模式（本機不落地）'});
        }
        completed=true;
      }finally{
        editorLease=false;shell.inert=priorInert;
        // Resume only after the Store has released its transition fence.
        if(!completed&&resumeAuto&&observedPrincipal()===userId&&deviceAllowsAutomaticSync())window.setTimeout(()=>{void startAutoBackup().catch(()=>{})},0);
        if(!completed&&priorTemporaryBaseline?.userId===userId&&observedPrincipal()===userId&&generation===syncGeneration&&store.isEphemeralMode?.()&&store.getState?.()===priorMemory){
          temporarySessionBaseline=priorTemporaryBaseline;
          setAutoState('DEVICE_TRUST_REQUIRED',{pending:false,armed:false,message:'臨時裝置：雲端即時模式（本機不落地）'});
          if(resumeTemporaryEvents)window.setTimeout(()=>{if(observedPrincipal()===userId&&generation===syncGeneration&&store.isEphemeralMode?.())startCloudEvents()},0);
        }
      }
      window.dispatchEvent(new CustomEvent('kushe:device-trust-changed',{detail:{mode:next,trusted:next==='trusted'}}));
      if(next==='temporary')startCloudEvents();
      else if(result.wasEphemeral)window.requestAnimationFrame(()=>window.location.reload());
      else window.setTimeout(()=>{void startAutoBackup().catch(()=>{})},0);
      return deviceSecurityStatus();
    };
    const pending=work();deviceModeChangePromise=pending;
    pending.then(()=>{if(deviceModeChangePromise===pending)deviceModeChangePromise=null},()=>{if(deviceModeChangePromise===pending)deviceModeChangePromise=null});
    return pending;
  }

  function observePrincipal() {
    const next = observedPrincipal();
    if (principalId !== null && next !== principalId) {
      stopAutoBackup();
      currentStatus = failure('AUTH_CHANGED');
      autoState = { code: 'PRINCIPAL_UNBOUND', message: AUTO_STATUS_TEXT.PRINCIPAL_UNBOUND, pending: false, armed: false, userId: next };
      renderAutoState();
    }
    principalId = next;
    return next;
  }

  function assertOperation(auth) {
    const id = observePrincipal();
    if ((auth && (auth.user.id !== id || auth.generation !== syncGeneration))
      || (activeOperation && (activeOperation.userId !== id || activeOperation.generation !== syncGeneration))) {
      throw new CloudSyncError('AUTH_CHANGED');
    }
  }

  // Deduplicate each entry point and serialize different entry points. A stale
  // operation keeps its slot until settlement, even if fetch ignores abort.
  function coordinate(kind, work) {
    if(deviceModeChangePromise)return Promise.reject(new CloudSyncError('DEVICE_MODE_BUSY'));
    const userId = observePrincipal(), generation = syncGeneration;
    const key = generation + ':' + userId + ':' + kind;
    if (pendingOperations.has(key)) {
      if (kind === 'auto') scheduleAutoBackup();
      return pendingOperations.get(key);
    }
    const promise = operationTail.then(async () => {
      if (observePrincipal() !== userId || generation !== syncGeneration) return autoStatus();
      activeOperation = { userId, generation, kind };
      try { return await work(); }
      finally { activeOperation = null; }
    });
    operationTail = promise.catch(() => {});
    pendingOperations.set(key, promise);
    promise.then(() => pendingOperations.delete(key), () => pendingOperations.delete(key));
    return promise;
  }

  // Reserved source marker only: this does not apply, restore or persist data.
  function setSyncOrigin(origin) {
    if (!['USER_LOCAL_EDIT', 'REMOTE_APPLY'].includes(origin)) return false;
    syncOrigin = origin;
    if (origin === 'REMOTE_APPLY') { clearAutoTimer(); clearOnlineTimer(); }
    return true;
  }

  function inspect() { return coordinate('inspect', inspectOperation); }
  function uploadLocal() { return coordinate('upload', uploadOperation); }
  function evaluateAutoStart(generation) { return coordinate('start', () => evaluateAutoStartOperation(generation)); }
  function verifyPendingAutoUpload(generation) { return coordinate('verify', () => verifyPendingAutoUploadOperation(generation)); }
  function autoBackupNow() { return coordinate('auto', autoBackupOperation); }


  const CLOUD_RESUME_DELAY_MS = 250;
  const CLOUD_RESUME_THROTTLE_MS = 2000;
  const CLOUD_POLL_MS = 30000;
  let cloudPollTimer = null, cloudPollRunning = false, cloudPollEpoch = 0;
  let cloudEventsEnabled = false, cloudHasStarted = false;
  let cloudRequest = null, cloudTimer = null, cloudLastFinished = 0;

  function cloudVisible() { return document.visibilityState === 'visible'; }

  function bootstrapTemporarySession() {
    return coordinate('temporary-bootstrap',bootstrapTemporarySessionOperation);
  }
  async function bootstrapTemporarySessionOperation() {
    if(deviceAllowsAutomaticSync())return {code:'TRUSTED_DEVICE'};
    const auth=await authContext(),store=window.KuSheERPStore;
    if(!store?.loadEphemeralSnapshot)throw new CloudSyncError('STORE_UNAVAILABLE');
    const firstRow=await readRemote(auth);
    const firstRemote=firstRow?await validateRemoteSnapshot(firstRow.data,firstRow.updated_at):null;
    if(!firstRow||!firstRemote)throw new CloudSyncError('REMOTE_EMPTY');
    const currentAuth=await revalidatePrincipal(auth),raceRow=await readRemote(currentAuth),raceRemote=raceRow?await validateRemoteSnapshot(raceRow.data,raceRow.updated_at):null;
    if(!raceRow||!raceRemote||!sameSyncVersion(firstRow.sync_version,raceRow.sync_version)
      ||String(firstRow.updated_at||'')!==String(raceRow.updated_at||'')
      ||firstRemote.fingerprint!==raceRemote.fingerprint)throw new CloudSyncError('RACE_BLOCKED');
    await store.loadEphemeralSnapshot(raceRemote.data,{userId:auth.user.id,syncVersion:serverSyncVersion(raceRow.sync_version),updatedAt:String(raceRow.updated_at||''),fingerprint:raceRemote.fingerprint});
    const memory=await store.readCommittedSnapshot();
    const memoryInfo=await snapshotInfo(memory.data);
    if(memoryInfo.fingerprint!==raceRemote.fingerprint)throw new CloudSyncError('VERIFY_FAILED');
    temporarySessionBaseline={userId:auth.user.id,syncVersion:serverSyncVersion(raceRow.sync_version),updatedAt:String(raceRow.updated_at||''),fingerprint:raceRemote.fingerprint};
    currentStatus=classified('TEMPORARY_CLOUD_ONLY',auth,memoryInfo,raceRemote,raceRow,false,false);
    setAutoState('DEVICE_TRUST_REQUIRED',{pending:false,armed:false,message:'臨時裝置：雲端即時模式（本機不落地）'});
    startCloudEvents();
    return {code:'TEMPORARY_CLOUD_ONLY',syncVersion:temporarySessionBaseline.syncVersion,remoteFingerprint:raceRemote.fingerprint,localFingerprint:memoryInfo.fingerprint};
  }

  async function commitTemporarySnapshot(value,context={}) {
    if(deviceAllowsAutomaticSync())throw new CloudSyncError('DEVICE_TRUST_REQUIRED');
    const auth=await authContext();
    if(!temporarySessionBaseline||temporarySessionBaseline.userId!==auth.user.id||context.userId!==auth.user.id)throw new CloudSyncError('PRINCIPAL_UNBOUND');
    const store=window.KuSheERPStore;
    if(!store?.isEphemeralMode?.())throw new CloudSyncError('STORE_BUSY');
    const local=await snapshotInfo(value);
    if(local.score<=0)throw new CloudSyncError('RESTORE_BLOCKED');
    const currentMemory=await store.readCommittedSnapshot();
    if(context.expectedMemoryBaseline&&currentMemory.baseline!==context.expectedMemoryBaseline)throw new CloudSyncError('RACE_BLOCKED');
    const firstRow=await readRemote(auth),firstRemote=firstRow?await validateRemoteSnapshot(firstRow.data,firstRow.updated_at):null;
    if(!firstRow||!firstRemote||!sameSyncVersion(firstRow.sync_version,temporarySessionBaseline.syncVersion)
      ||String(firstRow.updated_at||'')!==temporarySessionBaseline.updatedAt
      ||firstRemote.fingerprint!==temporarySessionBaseline.fingerprint)throw new CloudSyncError('CONFLICT');
    const raceRow=await readRemote(await revalidatePrincipal(auth)),raceRemote=raceRow?await validateRemoteSnapshot(raceRow.data,raceRow.updated_at):null;
    if(!raceRow||!raceRemote||!sameSyncVersion(raceRow.sync_version,firstRow.sync_version)
      ||String(raceRow.updated_at||'')!==String(firstRow.updated_at||'')
      ||raceRemote.fingerprint!==firstRemote.fingerprint)throw new CloudSyncError('RACE_BLOCKED');
    const applied=await casWrite(auth,serverSyncVersion(raceRow.sync_version),local.data,{previousData:raceRow.data});
    if(applied.status==='CONFLICT')throw new CloudSyncError('CONFLICT');
    const verifiedRow=await readRemote(await revalidatePrincipal(auth)),verified=verifiedRow?await validateRemoteSnapshot(verifiedRow.data,verifiedRow.updated_at):null;
    if(!verifiedRow||!verified||!matchesAppliedVersion(verifiedRow,applied)||verified.fingerprint!==local.fingerprint)throw new CloudSyncError('VERIFY_FAILED');
    temporarySessionBaseline={userId:auth.user.id,syncVersion:serverSyncVersion(verifiedRow.sync_version),updatedAt:String(verifiedRow.updated_at||''),fingerprint:verified.fingerprint};
    currentStatus=classified('TEMPORARY_CLOUD_ONLY',auth,verified,verified,verifiedRow,false,false);
    return {data:verified.data,syncVersion:temporarySessionBaseline.syncVersion,updatedAt:temporarySessionBaseline.updatedAt,fingerprint:temporarySessionBaseline.fingerprint};
  }

  async function refreshTemporaryFromCloud(reason) {
    if(deviceAllowsAutomaticSync())return {code:'TRUSTED_DEVICE'};
    if(!['STARTUP','AUTH_READY','VISIBILITY','FOCUS','ONLINE','POLL'].includes(reason))return {code:'CANCELLED'};
    if(!temporarySessionBaseline||!observedPrincipal())return {code:'PRINCIPAL_UNBOUND'};
    if(reason==='POLL'&&navigator.onLine===false)return {code:'NETWORK_ERROR'};
    const editor=editorReadiness();
    if(!editor.safe)return {code:'EDITOR_DIRTY'};
    const auth=await authContext(),store=window.KuSheERPStore;
    if(!store?.isEphemeralMode?.()||!store?.loadEphemeralSnapshot)throw new CloudSyncError('STORE_BUSY');
    const before=await store.readCommittedSnapshot();
    const beforeInfo=await snapshotInfo(before.data);
    if(beforeInfo.fingerprint!==temporarySessionBaseline.fingerprint)throw new CloudSyncError('RACE_BLOCKED');
    const firstRow=await readRemote(auth),firstRemote=firstRow?await validateRemoteSnapshot(firstRow.data,firstRow.updated_at):null;
    if(!firstRow||!firstRemote)throw new CloudSyncError('REMOTE_EMPTY');
    if(sameSyncVersion(firstRow.sync_version,temporarySessionBaseline.syncVersion)
      &&String(firstRow.updated_at||'')===temporarySessionBaseline.updatedAt
      &&firstRemote.fingerprint===temporarySessionBaseline.fingerprint)return {code:'SYNCED'};
    const currentAuth=await revalidatePrincipal(auth),raceRow=await readRemote(currentAuth),raceRemote=raceRow?await validateRemoteSnapshot(raceRow.data,raceRow.updated_at):null;
    if(!raceRow||!raceRemote||!sameSyncVersion(firstRow.sync_version,raceRow.sync_version)
      ||String(firstRow.updated_at||'')!==String(raceRow.updated_at||'')
      ||firstRemote.fingerprint!==raceRemote.fingerprint)throw new CloudSyncError('RACE_BLOCKED');
    const editorAfter=editorReadiness();
    if(!editorAfter.safe||editorAfter.generation!==editor.generation)return {code:'EDITOR_DIRTY'};
    const currentMemory=await store.readCommittedSnapshot();
    const currentInfo=await snapshotInfo(currentMemory.data);
    if(currentInfo.fingerprint!==temporarySessionBaseline.fingerprint
      ||currentMemory.baseline!==before.baseline)throw new CloudSyncError('RACE_BLOCKED');
    await store.loadEphemeralSnapshot(raceRemote.data,{userId:auth.user.id,syncVersion:serverSyncVersion(raceRow.sync_version),updatedAt:String(raceRow.updated_at||''),fingerprint:raceRemote.fingerprint});
    const applied=await store.readCommittedSnapshot(),appliedInfo=await snapshotInfo(applied.data);
    if(appliedInfo.fingerprint!==raceRemote.fingerprint)throw new CloudSyncError('VERIFY_FAILED');
    temporarySessionBaseline={userId:auth.user.id,syncVersion:serverSyncVersion(raceRow.sync_version),updatedAt:String(raceRow.updated_at||''),fingerprint:raceRemote.fingerprint};
    currentStatus=classified('TEMPORARY_CLOUD_ONLY',auth,appliedInfo,raceRemote,raceRow,false,false);
    try{window.dispatchEvent(new CustomEvent('kushe:data-updated',{detail:{action:'temporary-cloud-refresh',syncOrigin:'REMOTE_APPLY'}}))}catch(_){}
    return {code:'REMOTE_APPLIED',syncVersion:temporarySessionBaseline.syncVersion,remoteFingerprint:raceRemote.fingerprint,localFingerprint:appliedInfo.fingerprint};
  }

  async function trustedRemoteApplyReadiness(store) {
    let ready=await store?.remoteApplyReadiness?.();
    if(!ready?.safe&&ready?.code==='STORE_LAYERS_DIVERGED'&&typeof store?.repairEmergencyMirrorForRemoteApply==='function'){
      const editor=editorReadiness();
      if(editor.safe){
        const repaired=await store.repairEmergencyMirrorForRemoteApply();
        if(repaired?.safe)ready=await store.remoteApplyReadiness();
      }
    }
    return ready;
  }

  function reconcileFromCloud(reason) {
    if (!['STARTUP','AUTH_READY','VISIBILITY','FOCUS','ONLINE','POLL'].includes(reason)) return Promise.resolve({code:'CANCELLED'});
    if (!deviceAllowsAutomaticSync()) return refreshTemporaryFromCloud(reason).catch((error)=>({code:writeFailureCode(error)||'ERROR'}));
    if (!cloudEventsEnabled || !cloudVisible() || !observedPrincipal()) return Promise.resolve({code:'AUTH_REQUIRED',eligibleApply:false});
    if (reason === 'POLL' && navigator.onLine === false) return Promise.resolve({code:'NETWORK_ERROR',eligibleApply:false});
    if (cloudRequest) return cloudRequest.promise;
    if (Date.now() - cloudLastFinished < CLOUD_RESUME_THROTTLE_MS) return Promise.resolve({code:'THROTTLED'});
    const generation = syncGeneration;
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    const request = {promise,resolve};
    cloudRequest = request;
    cloudTimer = window.setTimeout(async () => {
      cloudTimer = null;
      const valid = () => cloudEventsEnabled && cloudVisible() && generation === syncGeneration && Boolean(observedPrincipal())
        && (reason !== 'POLL' || navigator.onLine !== false);
      try {
        if (!valid()) return resolve({code:'CANCELLED'});
        // Reuse the same operation kind and ownership guard as controlled apply.
        const result = await coordinate('remote-apply', async () => {
          if (!valid()) return {code:'CANCELLED'};
          const store=window.KuSheERPStore,ready=await trustedRemoteApplyReadiness(store);
          if (!ready?.safe || !valid()) return {code:ready?.code||'STORE_BUSY'};
          return safeApplyOperation(valid);
        });
        resolve(result);
      } catch (_) { resolve({code:'NETWORK_ERROR',eligibleApply:false}); }
      finally {
        if (cloudRequest === request) {
          cloudLastFinished = Date.now();
          cloudRequest = null;
        }
      }
    }, CLOUD_RESUME_DELAY_MS);
    return promise;
  }
  function clearCloudPoll() {
    cloudPollEpoch += 1;
    if (cloudPollTimer !== null) window.clearTimeout(cloudPollTimer);
    cloudPollTimer = null;
    cloudPollRunning = false;
  }
  function scheduleCloudPoll() {
    if (!cloudEventsEnabled || !cloudVisible() || cloudPollTimer !== null || cloudPollRunning) return;
    const generation = syncGeneration, epoch = cloudPollEpoch, userId = observedPrincipal();
    if (!userId) return;
    cloudPollTimer = window.setTimeout(async () => {
      cloudPollTimer = null;
      cloudPollRunning = true;
      try {
        if (epoch !== cloudPollEpoch || generation !== syncGeneration || !cloudEventsEnabled || !cloudVisible()) return;
        if (observePrincipal() !== userId || generation !== syncGeneration) return;
        if (navigator.onLine !== false) await reconcileFromCloud('POLL');
      } finally {
        if (epoch === cloudPollEpoch && generation === syncGeneration) {
          cloudPollRunning = false;
          scheduleCloudPoll();
        }
      }
    }, CLOUD_POLL_MS);
  }
  function retryUnboundAutoStart() {
    const userId = observePrincipal();
    if (autoStarted && autoState.code === 'PRINCIPAL_UNBOUND' && userId && autoState.userId === userId) {
      void startAutoBackup().catch(() => {});
    }
  }
  function retryRecoverableApplyFence() {
    const userId = observePrincipal(), fence = readApplyFence(userId);
    if (!autoStarted || !userId || !fence || fence.legacy || fence.invalid
      || !['MANUAL_REQUIRED','CONFLICT','PRINCIPAL_UNBOUND'].includes(autoState.code)) return;
    void evaluateAutoStart(autoGeneration).catch(() => {});
  }
  async function retryAuthRequiredAutoStart(generation, userId) {
    if (!autoStarted || autoState.code !== 'AUTH_REQUIRED' || !userId || autoState.userId !== userId
      || principalId !== userId || generation !== syncGeneration || syncOrigin === 'REMOTE_APPLY') return;
    const autoRun = autoGeneration;
    let verified = false;
    try { verified = await window.KusheAuthGate?.requireAuth?.(); } catch (_) {}
    if (!verified || !autoStarted || autoState.code !== 'AUTH_REQUIRED' || autoState.userId !== userId
      || generation !== syncGeneration || autoRun !== autoGeneration || syncOrigin === 'REMOTE_APPLY'
      || observePrincipal() !== userId || principalId !== userId) return;
    void evaluateAutoStart(autoRun).catch(() => {});
  }
  function reconcileThenRetryUnbound(reason) {
    const generation = syncGeneration, userId = observedPrincipal();
    const retry = () => {
      if (generation === syncGeneration && userId && observedPrincipal() === userId) {
        retryUnboundAutoStart();
        retryRecoverableApplyFence();
        void retryAuthRequiredAutoStart(generation, userId);
      }
    };
    void reconcileFromCloud(reason).then(retry, retry);
  }
  function cloudFocus() { reconcileThenRetryUnbound('FOCUS'); }
  function cloudVisibility() {
    clearCloudPoll();
    if (cloudVisible()) {
      reconcileThenRetryUnbound('VISIBILITY');
      scheduleCloudPoll();
    }
  }
  function cloudOnline() { reconcileThenRetryUnbound('ONLINE'); }
  function startCloudEvents() {
    cloudEventsEnabled = true;
    window.addEventListener('focus',cloudFocus);
    document.addEventListener('visibilitychange',cloudVisibility);
    window.addEventListener('online',cloudOnline);
    const reason = cloudHasStarted ? 'AUTH_READY' : 'STARTUP';
    cloudHasStarted = true;
    void reconcileFromCloud(reason);
    scheduleCloudPoll();
  }
  function stopCloudEvents() {
    cloudEventsEnabled = false;
    clearCloudPoll();
    window.removeEventListener('focus',cloudFocus);
    document.removeEventListener('visibilitychange',cloudVisibility);
    window.removeEventListener('online',cloudOnline);
    if (cloudTimer !== null) {
      window.clearTimeout(cloudTimer);
      cloudTimer = null;
      cloudRequest?.resolve({code:'CANCELLED'});
      cloudRequest = null;
    }
    cloudLastFinished = 0;
  }

  let editorTouched = false, editorComposition = false, editorGeneration = 0;
  let editorLease = false;
  let editorCommitFloor = '';
  let editorPendingCommit = null, editorCommitObserver = null;
  const USER_COMMIT_OPERATIONS = new Set([
    'saveSystemSettings','saveQuotationUnitPreset','saveQuotationPublicNotePreset','deleteQuotationPublicNotePreset',
    'saveCommission','deleteCommission','saveDailyBatch','saveDailyUnbilledItems','deleteDailyBatch','saveInvoice','createBilling','updateBilling','deleteBilling',
    'addReceipt','updateReceipt','deleteReceipt','completeEmployeeCashHandover','cancelEmployeeCashHandover','addRetentionReceipt','updateRetentionReceipt','deleteRetentionReceipt','deleteReceivableAccounting',
    'savePayable','deletePayable','addPayablePayment','updatePayablePayment','deletePayablePayment',
    'updatePayrollAdjustments','addSalaryPayment','updateSalaryPayment','deleteSalaryPayment','updateBillingInvoice','addProjectCommissionSettlement',
    'saveCustomer','deleteCustomer','saveProject','deleteProject','saveEmployee','deleteEmployee','saveMaterial','deleteMaterial','saveVendor',
    'saveMaterialUsage','assignMaterialUsageEmployee','deleteMaterialUsage','saveProjectCost','deleteProjectCost','saveQuotationPrice','saveQuotation','saveQuotationBundle','setQuotationStatus','deleteQuotation',
    'cancelQuotationConfirmation','createQuotationRevision','saveQuotationTemplate',
    // Explicit normal UI writers only. Recovery, imports and historical repair
    // tools must not release an editor merely because they committed data.
    'addInventoryReceipt','recordInventoryReceiptPayable','setMaterialOpeningStock','closeMaterialMonthlySettlement',
    'saveReceivableCheque','clearReceivableCheque','cancelReceivableCheque',
    'saveExternalBillingDocument','archiveExternalBillingDocument',
    'saveBillingNegotiation',
    'postBillingAllowance','reverseBillingAllowance',
    'createCommissionAgreement','finalizeCommissionAgreements','cancelCommissionAgreement'
  ]);
  function isBusinessEditorEvent(event) {
    const shell = document.getElementById('appShell');
    const target = event?.target;
    if (!shell || shell.hidden || !observedPrincipal() || !(target instanceof Node)) return false;
    // Receipt, payable, material, payroll and cheque editors are mounted on
    // document.body. They are business drafts too; auth/cloud dialogs are not.
    if (target.closest?.('#cloudSyncModal,.auth-view,.auth-modal-layer')) return false;
    const overlay=target.closest?.('.erp-detail-overlay,.cheque-overlay') || target.closest?.('.ca-overlay');
    return Boolean(shell.contains(target) || overlay?.isConnected && !overlay.hidden);
  }
  function noteEditorEvent(event) {
    if (!isBusinessEditorEvent(event)) return;
    if (editorLease) { event.preventDefault?.(); event.stopImmediatePropagation?.(); }
    discardEditorCommit();
    if (event.type === 'compositionend') editorComposition = false;
    if (event.type === 'compositionstart') editorComposition = true;
    editorTouched = true;
    editorCommitFloor = window.KuSheERPStore?.getLastStoreTransactionResult?.()?.operationId || '';
    editorGeneration += 1;
  }
  function noteEditorRoute() {
    discardEditorCommit();
    editorGeneration += 1;
  }
  ['beforeinput','input','change','compositionstart','compositionend','paste','drop','submit'].forEach(type => document.addEventListener(type,noteEditorEvent,true));
  // Capture business navigation before its handler can create a private draft.
  document.addEventListener('click', event => {
    if (editorLease) { event.preventDefault?.(); event.stopImmediatePropagation?.(); return; }
    const target = event.target?.closest?.('[data-module],[data-route],button,a');
    if (target) {
      // This existing control only dismisses a cheque detail. A form, search
      // input or editable content makes it an ordinary editor navigation.
      const close=target.closest?.('[data-cheque-close]'),overlay=close?.closest?.('.cheque-overlay');
      const readOnlyClose=overlay?.isConnected
        && typeof overlay.querySelector==='function'
        && !overlay.querySelector('form,input,textarea,select,[contenteditable]:not([contenteditable="false"])');
      if (!readOnlyClose) { discardEditorCommit(); editorGeneration += 1; }
    }
  },true);
  window.addEventListener('hashchange',noteEditorRoute);
  window.addEventListener('popstate',noteEditorRoute);
  function editorSurfaceSafe(allowLease = false) {
    if (editorComposition || (editorLease && !allowLease) || typeof document.querySelectorAll !== 'function') return false;
    if (document.activeElement?.matches?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])')) return false;
    const nodes = document.querySelectorAll('form:not([role="search"]),[role="dialog"],dialog,.erp-detail-overlay,.commission-drawer-layer,.commission-drawer,[contenteditable]:not([contenteditable="false"])');
    for (const node of nodes) {
      if (node.id==='cloudSyncModal'||node.closest?.('#cloudSyncModal')) continue;
      if (typeof node.getClientRects !== 'function') return false;
      if (!node.hidden && node.getClientRects().length) return false;
    }
    const shell = document.getElementById('appShell');
    return Boolean(shell && !shell.hidden && 'inert' in shell);
  }
  async function isTrustedUserDurableCommit(detail) {
    if (syncOrigin === 'REMOTE_APPLY' || detail?.syncOrigin === 'REMOTE_APPLY'
      || !detail?.operationId || !detail?.revisionId || typeof detail.action !== 'string'
      || /rollback|recovery|snapshotReplacement|controlledRecovery/i.test(detail.action)
      || detail.operationId === editorCommitFloor) return false;
    const store = window.KuSheERPStore, result = store?.getLastStoreTransactionResult?.();
    if (!result || !['COMMITTED','COMMITTED_WITH_NOTIFICATION_WARNING'].includes(result.status)
      || !USER_COMMIT_OPERATIONS.has(result.operationType) || result.noChange
      || result.operationId !== detail.operationId || result.revisionId !== detail.revisionId) return false;
    const ready = await store.remoteApplyReadiness?.();
    return Boolean(ready?.safe && ready.revision?.id === detail.revisionId
      && ready.revision?.operationId === detail.operationId
      && ready.data?.audit?.[0]?.action === detail.action
      && store.getLastStoreTransactionResult()?.operationId === detail.operationId);
  }
  async function isTemporaryUserCloudCommit(detail) {
    if (detail?.syncOrigin !== 'TEMPORARY_CLOUD_COMMIT'
      || !detail?.operationId || !detail?.revisionId) return false;
    const store=window.KuSheERPStore,result=store?.getLastStoreTransactionResult?.();
    if (!store?.isEphemeralMode?.() || !result
      || !['COMMITTED','COMMITTED_WITH_NOTIFICATION_WARNING'].includes(result.status)
      || !result.ephemeral || result.noChange
      || result.operationId!==detail.operationId || result.revisionId!==detail.revisionId) return false;
    const ready=await store.remoteApplyReadiness?.();
    return Boolean(ready?.safe && ready.ephemeral
      && ready.revision?.id===detail.revisionId
      && ready.revision?.operationId===detail.operationId
      && store.getLastStoreTransactionResult()?.operationId===detail.operationId);
  }
  function discardEditorCommit(expected = null) {
    if (expected && editorPendingCommit !== expected) return;
    editorPendingCommit = null;
    editorCommitObserver?.disconnect();
    editorCommitObserver = null;
  }
  function watchEditorCommit(pending) {
    if (editorPendingCommit !== pending || editorCommitObserver
      || typeof window.MutationObserver !== 'function') return;
    const root=document.documentElement||document.body;
    if (!root) return;
    editorCommitObserver=new window.MutationObserver(() => {
      if (editorPendingCommit === pending && pending.verified && editorSurfaceSafe()) queueEditorCommit(pending);
    });
    editorCommitObserver.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['hidden','class','style','inert','open','aria-hidden']});
  }
  function queueEditorCommit(pending) {
    if (editorPendingCommit !== pending || pending.scheduled || pending.verifying) return;
    pending.scheduled=true;
    // A closing animation or a read-only detail may outlive the first commit
    // callback. Recheck on its actual removal, never poll or waive any gate.
    window.setTimeout(async () => {
      pending.scheduled=false;
      if (editorPendingCommit !== pending) return;
      const {detail,generation,principal,lifecycle}=pending;
      if (syncOrigin === 'REMOTE_APPLY' || observedPrincipal() !== principal
        || lifecycle !== syncGeneration || generation !== editorGeneration) { discardEditorCommit(pending); return; }
      if (pending.verified && !editorSurfaceSafe()) return;
      pending.verifying=true;
      try {
        const temporaryCommit=detail.syncOrigin==='TEMPORARY_CLOUD_COMMIT';
        const verified=temporaryCommit ? await isTemporaryUserCloudCommit(detail) : await isTrustedUserDurableCommit(detail);
        if (editorPendingCommit !== pending) return;
        if (!verified || syncOrigin === 'REMOTE_APPLY'
          || observedPrincipal() !== principal || lifecycle !== syncGeneration || generation !== editorGeneration) {
          discardEditorCommit(pending); return;
        }
        pending.verified=true;
        if (!editorSurfaceSafe()) { watchEditorCommit(pending); return; }
        editorTouched=false;
        editorCommitFloor=detail.operationId;
        editorGeneration+=1;
        discardEditorCommit(pending);
      } catch (_) { discardEditorCommit(pending); /* Unverifiable notifications cannot release a draft. */ }
      finally { pending.verifying=false; }
    },0);
  }
  function handleEditorCommit(event) {
    if (syncOrigin === 'REMOTE_APPLY' || event?.detail?.syncOrigin === 'REMOTE_APPLY') return;
    discardEditorCommit();
    const detail={...event?.detail},generation=editorGeneration,principal=observedPrincipal();
    if (!principal) return;
    const pending={detail,generation,principal,lifecycle:syncGeneration,verified:false,scheduled:false,verifying:false};
    editorPendingCommit=pending;
    // Store records the completed transaction after synchronous notifications.
    queueEditorCommit(pending);
  }
  window.addEventListener('kushe:data-updated',handleEditorCommit);
  document.addEventListener('focusout',() => {
    if (editorPendingCommit?.verified) queueEditorCommit(editorPendingCommit);
  },true);
  function editorReadiness(allowLease = false) {
    const unsafe = {safe:false,code:'EDITOR_DIRTY',generation:editorGeneration};
    if (editorTouched || !editorSurfaceSafe(allowLease)) return unsafe;
    return {safe:true,code:'EDITOR_READY',generation:editorGeneration};
  }
  function decideRemote(input = {}) {
    const result = (code,eligibleApply=false,eligibleUpload=false) => ({code,eligibleApply,eligibleUpload});
    if (!input.userId) return result('AUTH_REQUIRED');
    const base = input.baseline;
    if (base && base.userId !== input.userId) return result('PRINCIPAL_MISMATCH');
    if (input.networkError) return result('NETWORK_ERROR');
    if (!input.remoteExists) return result('REMOTE_MISSING');
    if (!base || !input.metadataValid) return result('VERSION_UNKNOWN');
    let accepted,remote;
    try { accepted=BigInt(serverSyncVersion(base.syncVersion)); remote=BigInt(serverSyncVersion(input.remoteVersion)); }
    catch (_) { return result('VERSION_UNKNOWN'); }
    if (!input.storeSafe) return result('STORE_BUSY');
    if (!input.editorSafe) return result('EDITOR_DIRTY');
    if (![base.remoteFingerprint,base.localFingerprint,input.remoteFingerprint,input.localFingerprint].every(value=>typeof value==='string'&&/^[a-f0-9]{64}$/i.test(value))) return result('VERSION_UNKNOWN');
    const clean = input.localFingerprint === base.localFingerprint;
    if (remote < accepted || remote === accepted && input.remoteFingerprint !== base.remoteFingerprint) return result('CONFLICT');
    if (remote > accepted) return clean ? result('REMOTE_NEWER_SAFE',true) : result('CONFLICT');
    return clean ? result('SYNCED') : result('LOCAL_DIRTY',false,true);
  }
  function validFenceFingerprint(value) {
    return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value);
  }
  function normalizeFenceBaseline(value, userId = '') {
    try {
      if (!isPlainObject(value) || value.version !== 2 || typeof value.userId !== 'string' || !value.userId
        || userId && value.userId !== userId || typeof value.remoteUpdatedAt !== 'string'
        || !Number.isFinite(Date.parse(value.remoteUpdatedAt)) || !validFenceFingerprint(value.remoteFingerprint)
        || !validFenceFingerprint(value.localFingerprint)) return null;
      return {
        version: 2, syncVersion: serverSyncVersion(value.syncVersion), userId: value.userId,
        remoteUpdatedAt: value.remoteUpdatedAt, remoteFingerprint: value.remoteFingerprint,
        localFingerprint: value.localFingerprint
      };
    } catch (_) { return null; }
  }
  function readApplyFence(userId = '') {
    let raw = null;
    try {
      raw = window.localStorage.getItem(AUTO_APPLY_PENDING_KEY);
      if (raw === null) return null;
      if (raw === '1') return {raw,legacy:true,invalid:false};
      const value = JSON.parse(raw), target = value?.target;
      if (!isPlainObject(value) || value.schema !== AUTO_APPLY_FENCE_SCHEMA || value.version !== AUTO_APPLY_FENCE_VERSION
        || !['auto-remote-apply','manual-restore'].includes(value.operationType)
        || typeof value.userId !== 'string' || !value.userId || userId && value.userId !== userId
        || typeof value.startedAt !== 'string' || !Number.isFinite(Date.parse(value.startedAt))
        || !validFenceFingerprint(value.preLocalFingerprint) || !isPlainObject(target)
        || typeof target.remoteUpdatedAt !== 'string' || !Number.isFinite(Date.parse(target.remoteUpdatedAt))
        || !validFenceFingerprint(target.remoteFingerprint)) return {raw,legacy:false,invalid:true};
      const syncVersion = serverSyncVersion(target.syncVersion);
      const preApplyBaseline = value.preApplyBaseline == null ? null : normalizeFenceBaseline(value.preApplyBaseline,value.userId);
      if (value.preApplyBaseline != null && !preApplyBaseline) return {raw,legacy:false,invalid:true};
      return {...value,raw,legacy:false,invalid:false,preApplyBaseline,target:{...target,syncVersion}};
    } catch (_) { return {raw,legacy:false,invalid:true}; }
  }
  function beginApplyFence({operationType,auth,baseline=null,local,row,remote}) {
    const userId=String(auth?.user?.id||''),preApplyBaseline=baseline?normalizeFenceBaseline(baseline,userId):null;
    if (!['auto-remote-apply','manual-restore'].includes(operationType) || !userId
      || operationType==='auto-remote-apply'&&!preApplyBaseline || !validFenceFingerprint(local?.fingerprint)
      || !row || !validFenceFingerprint(remote?.fingerprint)
      || typeof row.updated_at!=='string' || !Number.isFinite(Date.parse(row.updated_at))) throw new CloudSyncError('VERIFY_FAILED');
    const fence={
      schema:AUTO_APPLY_FENCE_SCHEMA,version:AUTO_APPLY_FENCE_VERSION,operationType,userId,
      startedAt:new Date().toISOString(),preApplyBaseline,preLocalFingerprint:local.fingerprint,
      target:{syncVersion:serverSyncVersion(row.sync_version),remoteUpdatedAt:String(row.updated_at),remoteFingerprint:remote.fingerprint},
      lastFailure:null
    };
    const encoded=JSON.stringify(fence);
    window.localStorage.setItem(AUTO_APPLY_PENDING_KEY,encoded);
    if(window.localStorage.getItem(AUTO_APPLY_PENDING_KEY)!==encoded)throw new CloudSyncError('VERIFY_FAILED');
    window.localStorage.removeItem(AUTO_BASELINE_KEY);
    if(window.localStorage.getItem(AUTO_BASELINE_KEY)!==null)throw new CloudSyncError('VERIFY_FAILED');
    return {...fence,raw:encoded,legacy:false,invalid:false};
  }
  function recordApplyFenceFailure(code, stage = '') {
    try {
      const fence=readApplyFence();
      if(!fence||fence.legacy||fence.invalid)return false;
      const next={...fence};
      delete next.raw;delete next.legacy;delete next.invalid;
      next.lastFailure={code:String(code||'ERROR'),stage:String(stage||''),time:new Date().toISOString()};
      const encoded=JSON.stringify(next);
      window.localStorage.setItem(AUTO_APPLY_PENDING_KEY,encoded);
      return window.localStorage.getItem(AUTO_APPLY_PENDING_KEY)===encoded;
    } catch (_) { return false; }
  }
  function safeApplyRemote() { return coordinate('remote-apply',safeApplyOperation); }
  async function safeApplyOperation(lifecycleGuard = () => true) {
    let invalidated=false,shell=null,priorInert=false,applyStage='PREPARE';
    try {
      if(!deviceAllowsAutomaticSync())return {code:'DEVICE_TRUST_REQUIRED',eligibleApply:false};
      const auth=await authContext(),store=window.KuSheERPStore;
      if (!store?.remoteApplyReadiness || !store?.applyRemoteSnapshot) throw new CloudSyncError('STORE_BUSY');
      const baseline=readBaseline(auth.user.id),row=await readRemote(auth);
      const ready=await trustedRemoteApplyReadiness(store),editor=editorReadiness();
      assertOperation(auth);
      const local=ready.safe?await snapshotInfo(ready.data):null;
      const remote=row?await validateRemoteSnapshot(row.data,row.updated_at):null;
      const decision=decideRemote({userId:auth.user.id,baseline,remoteExists:Boolean(row),remoteVersion:row?.sync_version,
        metadataValid:typeof row?.updated_at==='string'&&Number.isFinite(Date.parse(row.updated_at)),
        remoteFingerprint:remote?.fingerprint,localFingerprint:local?.fingerprint,storeSafe:ready.safe,editorSafe:editor.safe});
      if (!decision.eligibleApply) return decision;
      // Baseline and editor may have changed during digest/validation awaits.
      if (JSON.stringify(readBaseline(auth.user.id))!==JSON.stringify(baseline)) throw new CloudSyncError('RACE_BLOCKED');
      const guard=()=>{
        assertOperation(auth);
        const current=editorReadiness(true);
        return Boolean(lifecycleGuard()&&activeOperation?.kind==='remote-apply'&&current.safe&&current.generation===editor.generation);
      };
      if (!guard()) throw new CloudSyncError('EDITOR_DIRTY');
      shell=document.getElementById('appShell');priorInert=shell.inert;shell.inert=true;editorLease=true;
      autoArmed=false;autoGeneration+=1;clearAutoTimer();clearOnlineTimer();autoRetryMode='';autoPendingVerification=null;
      beginApplyFence({operationType:'auto-remote-apply',auth,baseline,local,row,remote});
      invalidated=true;setSyncOrigin('REMOTE_APPLY');applyStage='STORE_APPLY';
      const result=await store.applyRemoteSnapshot(remote.data,{userId:auth.user.id,baseline:ready.baseline,guard});
      if (result.status!=='COMMITTED' || !guard()) throw new CloudSyncError('VERIFY_FAILED');
      applyStage='STORE_VERIFY';
      const after=await store.remoteApplyReadiness();
      if (!after.safe || !guard()) throw new CloudSyncError('VERIFY_FAILED');
      const committed=await snapshotInfo(after.data),expected=await snapshotInfo(result.verifiedSnapshot);
      if (committed.fingerprint!==expected.fingerprint || !guard()) throw new CloudSyncError('VERIFY_FAILED');
      // Store stamps provenance/audit; keep the accepted remote and actual local hashes separately.
      const unchanged=await store.remoteApplyReadiness(after.baseline);
      if (!unchanged.safe || !guard()) throw new CloudSyncError('VERIFY_FAILED');
      applyStage='BASELINE_HANDOFF';
      if (!await writeBaseline(auth,row,committed.fingerprint)) throw new CloudSyncError('VERIFY_FAILED');
      if (!guard()) throw new CloudSyncError('VERIFY_FAILED');
      autoArmed=true;
      if(!autoStarted){autoStarted=true;autoGeneration+=1;ensureAutoListeners();}
      setAutoState('ARMED',{pending:false,armed:true});
      currentStatus=classified('SYNCED',auth,committed,remote,row,false,false);
      return {code:'REMOTE_APPLIED',syncVersion:serverSyncVersion(row.sync_version),remoteFingerprint:remote.fingerprint,localFingerprint:committed.fingerprint,storeBaseline:after.baseline};
    } catch (error) {
      const code=writeFailureCode(error);
      if(invalidated){
        autoArmed=false;
        recordApplyFenceFailure(code,applyStage);
        setAutoState('MANUAL_REQUIRED',{pending:false,armed:false,message:`需要手動同步（上次自動套用：${code}）`});
      }
      return {code,eligibleApply:false,eligibleUpload:false};
    } finally {
      if(invalidated)setSyncOrigin('USER_LOCAL_EDIT');
      editorLease=false;if(shell)shell.inert=priorInert;
    }
  }

  class CloudSyncError extends Error {
    constructor(code = 'ERROR') {
      super(code);
      this.name = 'CloudSyncError';
      this.code = code;
    }
  }

  function normalizedKey(value) {
    return String(value || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  }

  function deepClone(value) {
    return JSON.parse(JSON.stringify(value ?? {}));
  }

  function hasValue(value) {
    if (value === null || value === undefined) return false;
    if (typeof value === 'string') return Boolean(value.trim());
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'object') return Object.keys(value).length > 0;
    return Boolean(value);
  }

  function sanitizeCloudSnapshot(value) {
    const snapshot = deepClone(value);
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return {};
    if (snapshot.settings && typeof snapshot.settings === 'object' && !Array.isArray(snapshot.settings)) {
      Object.keys(snapshot.settings).forEach((key) => {
        if (SETTINGS_CREDENTIAL_KEYS.has(normalizedKey(key))) delete snapshot.settings[key];
      });
    }
    Object.keys(snapshot).forEach((key) => {
      if (TOP_LEVEL_AUTH_KEYS.has(normalizedKey(key))) delete snapshot[key];
    });
    if(snapshot.meta){delete snapshot.meta.receiptCommitVersion;delete snapshot.meta.localCommitToken}
    delete snapshot.localCommitToken;delete snapshot.recoveryMarker;delete snapshot.transactionJournal;
    return snapshot;
  }

  function secretAudit(value, path = '$', findings = []) {
    if (!value || typeof value !== 'object') return findings;
    if (Array.isArray(value)) {
      value.forEach((item, index) => secretAudit(item, `${path}[${index}]`, findings));
      return findings;
    }
    Object.entries(value).forEach(([key, item]) => {
      const nextPath = `${path}.${key}`;
      if (SECRET_KEYS.has(normalizedKey(key)) && hasValue(item)) findings.push(nextPath);
      secretAudit(item, nextPath, findings);
    });
    return findings;
  }

  function canonicalize(value) {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (value && typeof value === 'object') {
      return Object.keys(value).sort().reduce((result, key) => {
        result[key] = canonicalize(value[key]);
        return result;
      }, {});
    }
    return value;
  }

  async function fingerprint(value) {
    const canonical = JSON.stringify(canonicalize(value));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  function businessScore(value) {
    return BUSINESS_COLLECTIONS.reduce((sum, key) => sum + (Array.isArray(value?.[key]) ? value[key].length : 0), 0);
  }

  function logicalTime(data, fallback = '') {
    const raw = String(data?.meta?.updatedAt || fallback || '').trim();
    const value = Date.parse(raw);
    return Number.isFinite(value) ? { raw, value } : null;
  }

  async function snapshotInfo(value, fallbackTime = '') {
    const data = sanitizeCloudSnapshot(value);
    if (secretAudit(data).length) throw new CloudSyncError('SECRET_BLOCKED');
    return {
      data,
      score: businessScore(data),
      fingerprint: await fingerprint(data),
      time: logicalTime(data, fallbackTime)
    };
  }

  function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  }

  async function validateRemoteSnapshot(value, fallbackTime = '') {
    if (!isPlainObject(value)) throw new CloudSyncError('RESTORE_BLOCKED');
    ['settings', 'meta'].forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(value, key) && !isPlainObject(value[key])) {
        throw new CloudSyncError('RESTORE_BLOCKED');
      }
    });
    BUSINESS_COLLECTIONS.forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(value, key) && !Array.isArray(value[key])) {
        throw new CloudSyncError('RESTORE_BLOCKED');
      }
    });
    const info = await snapshotInfo(value, fallbackTime);
    if (info.score <= 0) throw new CloudSyncError('RESTORE_BLOCKED');
    const bytes = new TextEncoder().encode(JSON.stringify(canonicalize(info.data))).byteLength;
    if (bytes > RESTORE_MAX_BYTES) throw new CloudSyncError('RESTORE_BLOCKED');
    return { ...info, bytes };
  }

  function cloudConfig() {
    const url = String(config.supabaseUrl || '').trim().replace(/\/+$/, '');
    const key = String(config.supabasePublishableKey || '').trim();
    if (!/^https:\/\//i.test(url) || !key || /(?:service[_-]?role|sb_secret_)/i.test(key)) throw new CloudSyncError('ERROR');
    return { url, key };
  }

  async function authContext() {
    const gate = window.KusheAuthGate;
    if (!gate || !await gate.requireAuth()) throw new CloudSyncError('AUTH_REQUIRED');
    const session = gate.session();
    const user = gate.user();
    if (!session?.access_token || !user?.id) throw new CloudSyncError('AUTH_REQUIRED');
    assertOperation();
    return { token: session.access_token, generation: syncGeneration, user: { id: String(user.id), email: String(user.email || '') } };
  }

  async function revalidatePrincipal(expectedAuth) {
    const current=await authContext();
    if(!expectedAuth?.user?.id||current.user.id!==expectedAuth.user.id)throw new CloudSyncError('AUTH_CHANGED');
    return current;
  }

  async function request(path, auth, options = {}) {
    assertOperation(auth);
    if (options.cas && syncOrigin === 'REMOTE_APPLY') throw new CloudSyncError('RACE_BLOCKED');
    const { url, key } = cloudConfig();
    const headers = {
      apikey: key,
      Authorization: `Bearer ${auth.token}`,
      ...(options.headers || {})
    };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (options.signal?.aborted) abort();
    else options.signal?.addEventListener('abort', abort, { once: true });
    requestControllers.add(controller);
    try {
      const response = await fetch(`${url}${path}`, {
        method: options.method || 'GET',
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal
      });
      assertOperation(auth);
      if (!response.ok) {
        const code = options.cas ? ([401, 403].includes(response.status) ? 'AUTH_REQUIRED' : 'SERVER_ERROR') : 'ERROR';
        const error = new CloudSyncError(code);
        error.httpStatus = response.status;
        throw error;
      }
      if (response.status === 204) return null;
      let result;
      try { result = await response.json(); } catch (_) { result = null; }
      assertOperation(auth);
      return result;
    } finally {
      options.signal?.removeEventListener('abort', abort);
      requestControllers.delete(controller);
    }
  }

  function remotePath(userId) {
    return `/rest/v1/erp_states?select=data%2Cupdated_at%2Csync_version%2Clast_writer_mode%2Clast_base_sync_version&user_id=eq.${encodeURIComponent(userId)}&limit=1`;
  }

  async function readRemote(auth, options = {}) {
    const rows = await request(remotePath(auth.user.id), auth, options);
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  }

  function serverSyncVersion(value) {
    if (typeof value === 'number') {
      if (!Number.isSafeInteger(value) || value < 1) throw new CloudSyncError('CAS_RESPONSE_INVALID');
      return value;
    }
    if (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value)) throw new CloudSyncError('CAS_RESPONSE_INVALID');
    const version = BigInt(value);
    if (version > 9223372036854775807n) throw new CloudSyncError('CAS_RESPONSE_INVALID');
    return version <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(version) : value;
  }

  function remoteWriteState(row) {
    return { remoteExists: Boolean(row), syncVersion: row ? serverSyncVersion(row.sync_version) : null };
  }

  function sameSyncVersion(left, right) {
    return left === null || right === null ? left === right : String(serverSyncVersion(left)) === String(serverSyncVersion(right));
  }

  function optionalSyncVersion(value) {
    return value === null || value === undefined ? null : serverSyncVersion(value);
  }

  function writerModeForCurrentDevice() {
    return deviceAllowsAutomaticSync() ? 'trusted' : 'temporary';
  }

  function hasBillingAllowanceLedger(data) {
    const schemas = {
      billingAllowances: BILLING_ALLOWANCE_SCHEMA,
      commissionAgreements: 'kushe.commission.agreement.v1',
      commissionFinalizations: 'kushe.commission.finalization.v1',
      commissionPaymentTerms: 'kushe.commission.payment-terms.v1'
    };
    let present = false;
    for (const [key, schema] of Object.entries(schemas)) {
      const ledger = data?.meta?.[key];
      if (ledger === undefined) continue;
      if (!Array.isArray(ledger) || ledger.some(row => !row || row.schema !== schema)) {
        throw new CloudSyncError(key === 'billingAllowances' ? 'ALLOWANCE_LEDGER_INVALID' : 'COMMISSION_POLICY_LEDGER_INVALID');
      }
      present = present || ledger.length > 0;
    }
    return present;
  }

  async function requireBillingAllowanceCapability(auth, force = false) {
    const now = Date.now();
    if (!force && billingAllowanceCapability?.userId === auth.user.id
      && billingAllowanceCapability.generation === syncGeneration
      && billingAllowanceCapability.token === auth.token
      && now - billingAllowanceCapability.checkedAt < BILLING_ALLOWANCE_READY_MS) return;
    billingAllowanceCapability = null;
    let result;
    try {
      result = await request('/rest/v1/rpc/erp_billing_allowance_capability', auth, { method: 'POST', body: {} });
    } catch (error) {
      if (['AUTH_REQUIRED', 'AUTH_CHANGED'].includes(error?.code)) throw error;
      if ([401, 403].includes(error?.httpStatus)) throw new CloudSyncError('AUTH_REQUIRED');
      throw new CloudSyncError('ALLOWANCE_SERVER_REQUIRED');
    }
    assertOperation(auth);
    if (!result || result.capability !== BILLING_ALLOWANCE_CAPABILITY
      || result.schema !== BILLING_ALLOWANCE_SCHEMA || result.guardVersion !== 2 || result.enabled !== true) {
      throw new CloudSyncError('ALLOWANCE_SERVER_REQUIRED');
    }
    billingAllowanceCapability = { userId: auth.user.id, generation: syncGeneration,
      token: auth.token, checkedAt: Date.now() };
  }

  function billingAllowanceWriteReadiness() {
    const prepared = billingAllowanceReady, gate = window.KusheAuthGate, store = window.KuSheERPStore;
    const ready = Boolean(prepared && billingAllowanceCapability && navigator.onLine !== false
      && deviceAllowsAutomaticSync() && !store?.isEphemeralMode?.()
      && prepared.userId === observedPrincipal() && prepared.generation === syncGeneration
      && prepared.token === gate?.session()?.access_token
      && Date.now() - prepared.checkedAt >= 0 && Date.now() - prepared.checkedAt < BILLING_ALLOWANCE_READY_MS
      && prepared.stateReference === store?.getState?.()
      && billingAllowanceCapability.userId === prepared.userId
      && billingAllowanceCapability.generation === prepared.generation);
    return { ready, reason: ready ? '' : STATUS_TEXT.ALLOWANCE_PREFLIGHT_REQUIRED,
      capability: BILLING_ALLOWANCE_CAPABILITY, syncVersion: ready ? prepared.syncVersion : null };
  }

  function prepareBillingAllowanceWrite() {
    return coordinate('billing-allowance-preflight', async () => {
      billingAllowanceReady = null;
      if (!deviceAllowsAutomaticSync() || window.KuSheERPStore?.isEphemeralMode?.()) throw new CloudSyncError('DEVICE_TRUST_REQUIRED');
      if (navigator.onLine === false) throw new CloudSyncError('ALLOWANCE_PREFLIGHT_REQUIRED');
      const auth = await authContext(), store = window.KuSheERPStore;
      const stateReference = store?.getState?.();
      if (!stateReference) throw new CloudSyncError('STORE_UNAVAILABLE');
      await requireBillingAllowanceCapability(auth, true);
      const firstRow = await readRemote(auth), local = await readLocal();
      const first = firstRow ? await validateRemoteSnapshot(firstRow.data, firstRow.updated_at) : null;
      if (!firstRow || !first || local.fingerprint !== first.fingerprint) throw new CloudSyncError('ALLOWANCE_PREFLIGHT_REQUIRED');
      const currentAuth = await revalidatePrincipal(auth), raceRow = await readRemote(currentAuth);
      const race = raceRow ? await validateRemoteSnapshot(raceRow.data, raceRow.updated_at) : null;
      const latestLocal = await readLocal();
      if (!raceRow || !race || !sameSyncVersion(firstRow.sync_version, raceRow.sync_version)
        || firstRow.updated_at !== raceRow.updated_at || first.fingerprint !== race.fingerprint
        || local.fingerprint !== latestLocal.fingerprint || stateReference !== store.getState()
        || local.storeBaseline !== latestLocal.storeBaseline) throw new CloudSyncError('RACE_BLOCKED');
      assertOperation(auth);
      billingAllowanceReady = { userId: auth.user.id, token: auth.token, generation: syncGeneration,
        stateReference, checkedAt: Date.now(), syncVersion: serverSyncVersion(raceRow.sync_version) };
      return billingAllowanceWriteReadiness();
    }).catch(error => {
      if (STATUS_TEXT[error?.code]) error.message = STATUS_TEXT[error.code];
      throw error;
    });
  }

  async function casWrite(auth, expectedSyncVersion, data, options = {}) {
    if(options.previousData?.meta?.billingNegotiations!==undefined||data?.meta?.billingNegotiations!==undefined){
      const check=window.KuSheERPStore?.assertBillingNegotiationHistory;
      if(!check)throw new CloudSyncError('NEGOTIATION_HISTORY');
      check(options.previousData,data);
    }
    if(['payableReversals','salaryReversals','commissionReversals'].some(key=>
      options.previousData?.meta?.[key]!==undefined||data?.meta?.[key]!==undefined)){
      const check=window.KuSheERPStore?.assertPaymentReversalHistory;
      if(!check)throw new CloudSyncError('PAYMENT_REVERSAL_HISTORY');
      check(options.previousData,data);
    }
    if(options.previousData?.meta?.receiptReversals!==undefined||data?.meta?.receiptReversals!==undefined){
      const check=window.KuSheERPStore?.assertReceiptReversalHistory;
      if(!check)throw new CloudSyncError('RECEIPT_REVERSAL_HISTORY');
      check(options.previousData,data);
    }
    if(options.previousData?.meta?.retentionReceiptReversals!==undefined||data?.meta?.retentionReceiptReversals!==undefined){
      const check=window.KuSheERPStore?.assertRetentionReversalHistory;
      if(!check)throw new CloudSyncError('RETENTION_REVERSAL_HISTORY');
      check(options.previousData,data);
    }
    const expected = expectedSyncVersion === null ? null : serverSyncVersion(expectedSyncVersion);
    const writerMode = writerModeForCurrentDevice();
    const allowanceAware = hasBillingAllowanceLedger(data);
    if (allowanceAware) await requireBillingAllowanceCapability(auth);
    const rows = await request(allowanceAware ? '/rest/v1/rpc/erp_state_cas_write_v3' : '/rest/v1/rpc/erp_state_cas_write_v2', auth, {
      method: 'POST', cas: true, signal: options.signal,
      body: { expected_sync_version: expected, new_data: data, writer_mode: writerMode,
        ...(allowanceAware ? { client_capability: BILLING_ALLOWANCE_CAPABILITY } : {}) }
    });
    if (!Array.isArray(rows) || rows.length !== 1) throw new CloudSyncError('CAS_RESPONSE_INVALID');
    const result = rows[0];
    if (result?.status === 'CONFLICT') {
      const currentVersion=optionalSyncVersion(result.sync_version);
      const currentBase=optionalSyncVersion(result.last_base_sync_version);
      const currentMode=['trusted','temporary','legacy'].includes(result.last_writer_mode)?result.last_writer_mode:null;
      const currentUpdatedAt=typeof result.updated_at==='string'&&Number.isFinite(Date.parse(result.updated_at))?result.updated_at:null;
      if(currentVersion!==null&&!currentUpdatedAt)throw new CloudSyncError('CAS_RESPONSE_INVALID');
      return {status:'CONFLICT',syncVersion:currentVersion,updatedAt:currentUpdatedAt,lastWriterMode:currentMode,lastBaseSyncVersion:currentBase};
    }
    if (result?.status !== 'APPLIED') throw new CloudSyncError('CAS_RESPONSE_INVALID');
    const syncVersion = serverSyncVersion(result.sync_version);
    const returnedMode=result.last_writer_mode;
    const returnedBase=optionalSyncVersion(result.last_base_sync_version);
    if (BigInt(syncVersion) !== (expected === null ? 1n : BigInt(expected) + 1n)
      || typeof result.updated_at !== 'string' || !Number.isFinite(Date.parse(result.updated_at))
      || returnedMode!==writerMode
      || (expected===null ? returnedBase!==null : !sameSyncVersion(returnedBase,expected))) {
      throw new CloudSyncError('CAS_RESPONSE_INVALID');
    }
    return { status: 'APPLIED', syncVersion, updatedAt: result.updated_at, lastWriterMode:returnedMode, lastBaseSyncVersion:returnedBase };
  }

  function matchesAppliedVersion(row, applied) {
    return Boolean(row) && sameSyncVersion(row.sync_version, applied.syncVersion)
      && String(row.updated_at || '') === applied.updatedAt;
  }

  function writeFailureCode(error) {
    if ([401, 403].includes(error?.httpStatus)) return 'AUTH_REQUIRED';
    if (error?.httpStatus) return 'SERVER_ERROR';
    return error?.code || 'ERROR';
  }

  function trustedPriorityEligible(remoteVersion,lastWriterMode,lastBaseSyncVersion,expectedBase) {
    if(!deviceAllowsAutomaticSync()||expectedBase===null||expectedBase===undefined
      ||lastWriterMode!=='temporary'||lastBaseSyncVersion===null||remoteVersion===null)return false;
    try {
      const base=serverSyncVersion(expectedBase),remote=serverSyncVersion(remoteVersion),writerBase=serverSyncVersion(lastBaseSyncVersion);
      return sameSyncVersion(base,writerBase)&&BigInt(remote)===BigInt(base)+1n;
    } catch (_) { return false; }
  }

  function trustedPriorityFromRow(row,expectedBase) {
    return Boolean(row)&&trustedPriorityEligible(row.sync_version,row.last_writer_mode,row.last_base_sync_version,expectedBase);
  }

  function trustedPriorityFromCas(result,expectedBase) {
    return Boolean(result)&&result.status==='CONFLICT'
      &&trustedPriorityEligible(result.syncVersion,result.lastWriterMode,result.lastBaseSyncVersion,expectedBase);
  }

  function pauseAutoForConflict(options={}) {
    clearAutoTimer();
    clearOnlineTimer();
    autoArmed = false;
    autoRetryMode = '';
    autoPendingVerification = null;
    const code=options.trustedPriority?'TRUSTED_PRIORITY_AVAILABLE':'CONFLICT';
    return setAutoState(code, { pending: false, armed: false });
  }

  // Ordinary reads never delete persisted bookkeeping, including during auth transitions.
  function parsePersistedBaseline() {
    try {
      const raw = window.localStorage.getItem(AUTO_BASELINE_KEY);
      if (!raw) return null;
      const value = JSON.parse(raw);
      const baseline = {
        version: value?.version,
        syncVersion: serverSyncVersion(value?.syncVersion),
        userId: value?.userId,
        remoteUpdatedAt: value?.remoteUpdatedAt,
        remoteFingerprint: value?.remoteFingerprint,
        localFingerprint: value?.localFingerprint
      };
      return baseline.version === 2 && typeof baseline.userId === 'string' && baseline.userId
        && baseline.syncVersion !== null
        && typeof baseline.remoteUpdatedAt === 'string' && Number.isFinite(Date.parse(baseline.remoteUpdatedAt))
        && typeof baseline.remoteFingerprint === 'string' && /^[a-f0-9]{64}$/i.test(baseline.remoteFingerprint)
        && typeof baseline.localFingerprint === 'string' && /^[a-f0-9]{64}$/i.test(baseline.localFingerprint)
        ? baseline : null;
    } catch (_) { return null; }
  }

  function readLegacyV1BaselineCandidate(userId) {
    try {
      if (!userId || window.localStorage.getItem(AUTO_APPLY_PENDING_KEY) !== null) return null;
      const raw = window.localStorage.getItem(AUTO_BASELINE_KEY);
      if (raw === null) return null;
      const value = JSON.parse(raw);
      if (!isPlainObject(value) || value.version !== 1 || value.userId !== userId
        || typeof value.remoteUpdatedAt !== 'string' || !Number.isFinite(Date.parse(value.remoteUpdatedAt))
        || typeof value.remoteFingerprint !== 'string' || !/^[a-f0-9]{64}$/i.test(value.remoteFingerprint)
        || typeof value.localFingerprint !== 'string' || !/^[a-f0-9]{64}$/i.test(value.localFingerprint)) return null;
      return {raw, userId:value.userId, remoteUpdatedAt:value.remoteUpdatedAt,
        remoteFingerprint:value.remoteFingerprint, localFingerprint:value.localFingerprint};
    } catch (_) { return null; }
  }

  function readBaseline(userId) {
    try {
      if (!userId || window.localStorage.getItem(AUTO_APPLY_PENDING_KEY)) return null;
      const baseline = parsePersistedBaseline();
      return baseline?.userId === userId ? baseline : null;
    } catch (_) { return null; }
  }

  async function writeBaseline(auth, row, localFingerprint, readinessGuard = null) {
    const remote = await remoteInfo(row);
    assertOperation(auth);
    const baseline = {
      version: 2,
      syncVersion: remoteWriteState(row).syncVersion,
      userId: String(auth?.user?.id || ''),
      remoteUpdatedAt: String(row?.updated_at || ''),
      remoteFingerprint: String(remote?.fingerprint || ''),
      localFingerprint: String(localFingerprint || '')
    };
    if (baseline.syncVersion === null || !baseline.userId || !baseline.remoteUpdatedAt
      || !/^[a-f0-9]{64}$/i.test(baseline.remoteFingerprint)
      || !/^[a-f0-9]{64}$/i.test(baseline.localFingerprint)) return false;
    try {
      if (readinessGuard && !await readinessGuard()) return false;
      assertOperation(auth);
      const encoded=JSON.stringify(baseline);
      window.localStorage.setItem(AUTO_BASELINE_KEY, encoded);
      if(window.localStorage.getItem(AUTO_BASELINE_KEY)!==encoded)return false;
      window.localStorage.removeItem(AUTO_APPLY_PENDING_KEY);
      return window.localStorage.getItem(AUTO_APPLY_PENDING_KEY)===null;
    } catch (_) {
      return false;
    }
  }

  async function readLocal() {
    const store=window.KuSheERPStore;
    if(!store?.readCommittedSnapshot)throw new CloudSyncError('STORE_UNAVAILABLE');
    const committed=await store.readCommittedSnapshot();
    const info = await snapshotInfo(committed.data);
    assertOperation();
    return {...info,storeBaseline:committed.baseline};
  }

  async function remoteInfo(row) {
    const info = row ? await snapshotInfo(row.data, row.updated_at) : null;
    assertOperation();
    return info;
  }

  function classified(code, auth, local, remote, row, canUpload = false, canRestore = false) {
    return { code, message: STATUS_TEXT[code], canUpload, canRestore, auth, local, remote, remoteExists: Boolean(row), syncVersion: row ? row.sync_version : null, remoteUpdatedAt: String(row?.updated_at || ''), remoteWriterMode:row?.last_writer_mode||null, remoteBaseSyncVersion:row?.last_base_sync_version??null };
  }

  function classify(auth, local, remote, row) {
    const baseline=readBaseline(auth.user.id);
    if(row&&baseline&&local.fingerprint===baseline.localFingerprint&&baselineMatchesRemote(baseline,row,remote))return classified('SYNCED',auth,local,remote,row,false,false);
    if (!row) return classified('REMOTE_EMPTY', auth, local, null, null, local.score > 0);
    if (local.fingerprint === remote.fingerprint) return classified('SYNCED', auth, local, remote, row, false);
    if (baseline && trustedPriorityFromRow(row,baseline.syncVersion)) return classified('TRUSTED_PRIORITY_AVAILABLE',auth,local,remote,row,false,false);
    if (local.score === 0 && remote.score > 0) return classified('LOCAL_EMPTY_REMOTE_EXISTS', auth, local, remote, row, false, true);
    if (!local.time || !remote.time) return classified('UNKNOWN_CONFLICT', auth, local, remote, row, false);
    if (remote.time.value >= local.time.value) return classified('REMOTE_NEWER', auth, local, remote, row, false, remote.score > 0);
    if (local.time.value > remote.time.value && local.score > 0) return classified('LOCAL_NEWER', auth, local, remote, row, true);
    return classified('UNKNOWN_CONFLICT', auth, local, remote, row, false);
  }

  async function inspectCore() {
    const auth = await authContext();
    const row = await readRemote(auth);
    const local = await readLocal();
    const remote = await remoteInfo(row);
    return withRestoreBackupMarker(classify(auth, local, remote, row));
  }

  function shortFingerprint(value) {
    return String(value || '').slice(0, 10) || '—';
  }

  function publicStatus(value = currentStatus) {
    if (!value) return null;
    return deepClone({
      code: value.code,
      message: value.message,
      canUpload: Boolean(value.canUpload),
      canRestore: Boolean(value.canRestore),
      backupReady: Boolean(value.backupReady),
      remoteExists: Boolean(value.remoteExists),
      syncVersion: value.syncVersion ?? null,
      userEmail: value.auth?.user?.email || '',
      localUpdatedAt: value.local?.time?.raw || '',
      remoteUpdatedAt: value.remote?.time?.raw || value.remoteUpdatedAt || '',
      localScore: Number(value.local?.score) || 0,
      remoteScore: Number(value.remote?.score) || 0,
      localFingerprint: shortFingerprint(value.local?.fingerprint),
      remoteFingerprint: shortFingerprint(value.remote?.fingerprint),
      remoteWriterMode: value.remoteWriterMode || '',
      remoteBaseSyncVersion: value.remoteBaseSyncVersion ?? null
    });
  }

  function manualRestoreEligible(status) {
    if(!deviceAllowsAutomaticSync())return false;
    return Boolean(status?.canRestore || status?.code === 'LOCAL_NEWER'
      && status.remoteExists && status.remoteScore > 0
      || status?.code === 'TRUSTED_PRIORITY_AVAILABLE'
      && status.remoteExists && status.remoteScore > 0);
  }

  function restoreIntentForStatus(status) {
    if (status?.code === 'LOCAL_NEWER' && status.remoteExists && status.remote?.score > 0)
      return 'MANUAL_LOCAL_NEWER';
    if (status?.code === 'TRUSTED_PRIORITY_AVAILABLE' && status.remoteExists && status.remote?.score > 0)
      return 'TRUSTED_PRIORITY_KEEP_REMOTE';
    if (status?.code === 'REMOTE_NEWER' && status.canRestore && status.local?.score > 0)
      return 'ORDINARY_REMOTE_RESTORE';
    return null;
  }

  function clearRestoreBackupMarker() {
    try { window.localStorage.removeItem(RESTORE_BACKUP_MARKER_KEY); } catch (_) {}
  }

  function readValidRestoreBackupMarker(status) {
    let marker;
    try {
      const raw = window.localStorage.getItem(RESTORE_BACKUP_MARKER_KEY);
      if (raw === null) return null;
      marker = JSON.parse(raw);
    } catch (_) { clearRestoreBackupMarker(); return null; }
    const now = Date.now(), generatedAt = Date.parse(marker?.generatedAt);
    const valid = isPlainObject(marker)
      && Object.keys(marker).sort().join(',') === 'backupFileName,generatedAt,localFingerprint,localScore,restoreIntent,userId,version'
      && marker.version === 1
      && typeof marker.userId === 'string' && marker.userId === status?.auth?.user?.id
      && typeof marker.localFingerprint === 'string' && /^[a-f0-9]{64}$/i.test(marker.localFingerprint)
      && marker.localFingerprint === status?.local?.fingerprint
      && Number.isSafeInteger(marker.localScore) && marker.localScore > 0 && marker.localScore === status?.local?.score
      && typeof marker.generatedAt === 'string' && Number.isFinite(generatedAt)
      && generatedAt <= now && now - generatedAt <= RESTORE_BACKUP_MARKER_TTL_MS
      && typeof marker.backupFileName === 'string'
      && /^KusheERP_pre_cloud_restore_[0-9]{8}_[0-9]{6}\.json$/.test(marker.backupFileName)
      && marker.restoreIntent === restoreIntentForStatus(status);
    if (!valid) { clearRestoreBackupMarker(); return null; }
    return marker;
  }

  function withRestoreBackupMarker(status) {
    if (readValidRestoreBackupMarker(status)) {
      status.backupReady = true;
      status.message = STATUS_TEXT.RESTORE_BACKUP_READY;
    }
    return status;
  }

  function writeRestoreBackupMarker(status, local, fileName) {
    const marker = {
      version: 1, userId: status.auth.user.id, localFingerprint: local.fingerprint,
      localScore: local.score, generatedAt: new Date().toISOString(),
      backupFileName: fileName, restoreIntent: restoreIntentForStatus(status)
    };
    if (!marker.restoreIntent || !/^[a-f0-9]{64}$/i.test(marker.localFingerprint)) return false;
    try {
      const encoded = JSON.stringify(marker);
      window.localStorage.setItem(RESTORE_BACKUP_MARKER_KEY, encoded);
      return window.localStorage.getItem(RESTORE_BACKUP_MARKER_KEY) === encoded;
    } catch (_) { clearRestoreBackupMarker(); return false; }
  }

  function formatTime(value) {
    const parsed = Date.parse(value || '');
    return Number.isFinite(parsed) ? new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeStyle: 'short' }).format(parsed) : '未知';
  }

  function setText(id, value) {
    const node = document.getElementById(id);
    if (node) node.textContent = String(value ?? '—');
  }

  function render(value) {
    const view = publicStatus(value) || {};
    setText('cloudSyncEmail', view.userEmail || '—');
    setText('cloudSyncLocalTime', view.localUpdatedAt ? formatTime(view.localUpdatedAt) : '未知');
    setText('cloudSyncRemoteTime', view.remoteUpdatedAt ? formatTime(view.remoteUpdatedAt) : '—');
    setText('cloudSyncLocalScore', view.localScore ?? 0);
    setText('cloudSyncRemoteScore', view.remoteScore ?? 0);
    if (view.code !== 'SYNCED') {
      setText('cloudSyncState', view.code || '—');
      setText('cloudSyncMessage', view.message || '');
    }
    setText('cloudSyncFingerprint', `本機 ${view.localFingerprint || '—'}／雲端 ${view.remoteFingerprint || '—'}`);
    const priority=view.code==='TRUSTED_PRIORITY_AVAILABLE';
    const upload = document.getElementById('cloudSyncUpload');
    if (upload) {
      upload.hidden=priority;
      upload.disabled = busy || !deviceAllowsAutomaticSync() || !view.canUpload;
    }
    const restore = document.getElementById('cloudSyncRestore');
    if (restore) {
      restore.hidden=priority;
      restore.disabled = busy || !manualRestoreEligible(view);
      restore.textContent = view.backupReady ? '繼續以雲端覆蓋本機'
        : view.code === 'LOCAL_NEWER' ? '以雲端覆蓋本機' : '從雲端還原至本機';
    }
    const keepRemote=document.getElementById('cloudSyncKeepRemote');
    if(keepRemote){keepRemote.hidden=!priority;keepRemote.disabled=busy||!priority||!deviceAllowsAutomaticSync()}
    const useTrusted=document.getElementById('cloudSyncUseTrusted');
    if(useTrusted){useTrusted.hidden=!priority;useTrusted.disabled=busy||!priority||!deviceAllowsAutomaticSync()}
    renderAutoState();
  }

  function setBusy(value) {
    busy = Boolean(value);
    ['cloudSyncRefresh', 'cloudSyncRestore', 'cloudSyncUpload', 'cloudSyncKeepRemote', 'cloudSyncUseTrusted', 'cloudSyncClose', 'cloudSyncHeaderClose', 'cloudSyncBackdrop'].forEach((id) => {
      const node = document.getElementById(id);
      if (node) node.disabled = busy;
    });
    const refresh = document.getElementById('cloudSyncRefresh');
    if (refresh) refresh.textContent = busy ? '檢查中…' : '重新檢查';
    render(currentStatus);
  }

  function failure(code) {
    return { code, message: STATUS_TEXT[code] || STATUS_TEXT.ERROR, canUpload: false, canRestore: false };
  }

  // A timestamp belongs only to this explicit check in this session. Never
  // infer it from a business timestamp, background sync or a later repaint.
  const inspectionTimes = new WeakMap();
  let displayRevision = 0;
  async function inspectOperation() {
    const revision = displayRevision;
    setBusy(true);
    try {
      currentStatus = await inspectCore();
      if (revision === displayRevision && currentStatus.code === 'SYNCED' && currentStatus.local && currentStatus.remote) {
        inspectionTimes.set(currentStatus, Date.now());
      }
    } catch (error) {
      if (!activeOperation || activeOperation.generation === syncGeneration) currentStatus = failure(error?.code || 'ERROR');
    } finally {
      setBusy(false);
    }
    return publicStatus();
  }

  async function remoteObservation(row) {
    const info = await remoteInfo(row);
    return { updatedAt: String(row?.updated_at || ''), fingerprint: String(info?.fingerprint || '') };
  }

  function sameObservation(left, right) {
    return left.updatedAt === right.updatedAt && left.fingerprint === right.fingerprint;
  }

  async function restorePreflight() {
    const auth = await authContext();
    const local = await readLocal();
    const row = await readRemote(auth);
    const remote = await remoteInfo(row);
    return { status: withRestoreBackupMarker(classify(auth, local, remote, row)), row };
  }

  function replacementContentEquivalent(targetRemote, committedLocal, action) {
    if (!isPlainObject(targetRemote?.meta) || !isPlainObject(committedLocal?.meta)
      || targetRemote.audit !== undefined && !Array.isArray(targetRemote.audit)
      || !Array.isArray(committedLocal.audit)) return false;
    const equal = (left, right) => JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right));
    const remote = deepClone(targetRemote), local = deepClone(committedLocal);
    const entry = local.audit[0], previous = remote.audit || [];
    const revision = remote.meta.businessSnapshotRevision;
    const sourceRevision = isPlainObject(revision)
      ? { sequence: Number(revision.sequence), id: revision.id, parentId: String(revision.parentId || ''),
        operationId: String(revision.operationId || ''), committedAt: String(revision.committedAt || '') }
      : { sequence: 0, id: '', parentId: '', operationId: '', committedAt: '' };
    if (!isPlainObject(entry) || Object.keys(entry).sort().join(',') !== 'action,id,sourceBusinessRevision,time'
      || entry.action !== action || typeof entry.id !== 'string' || !entry.id.trim()
      || typeof entry.time !== 'string' || !Number.isFinite(Date.parse(entry.time))
      || !isPlainObject(entry.sourceBusinessRevision) || !equal(entry.sourceBusinessRevision, sourceRevision)
      || local.audit.length !== Math.min(previous.length + 1, 300)
      || !equal(local.audit.slice(1), previous.slice(0, 299))) return false;
    delete remote.audit; delete local.audit;
    for (const snapshot of [remote, local]) {
      delete snapshot.meta.updatedAt;
      delete snapshot.meta.businessSnapshotRevision;
      delete snapshot.meta.receiptCommitVersion;
    }
    const remoteMeta = remote.meta, localMeta = local.meta;
    delete remote.meta; delete local.meta;
    return equal(remoteMeta, localMeta) && equal(remote, local);
  }
  function restoreContentEquivalent(targetRemote, committedLocal) {
    return replacementContentEquivalent(targetRemote,committedLocal,'使用者確認雲端快照還原');
  }
  function autoApplyContentEquivalent(targetRemote, committedLocal) {
    return replacementContentEquivalent(targetRemote,committedLocal,'受控遠端快照套用');
  }
  function targetMatchesApplyFence(fence, row, remote) {
    return Boolean(fence&&!fence.legacy&&!fence.invalid&&row&&remote)
      && sameSyncVersion(fence.target.syncVersion,row.sync_version)
      && fence.target.remoteUpdatedAt===String(row.updated_at||'')
      && fence.target.remoteFingerprint===String(remote.fingerprint||'');
  }
  async function restoreBaselineFromApplyFence(fence, auth, readinessGuard) {
    const baseline=normalizeFenceBaseline(fence?.preApplyBaseline,auth?.user?.id||'');
    if(!baseline||!fence?.raw)return false;
    try{
      if(readinessGuard&&!await readinessGuard())return false;
      assertOperation(auth);
      if(window.localStorage.getItem(AUTO_APPLY_PENDING_KEY)!==fence.raw)return false;
      const encoded=JSON.stringify(baseline);
      window.localStorage.setItem(AUTO_BASELINE_KEY,encoded);
      if(window.localStorage.getItem(AUTO_BASELINE_KEY)!==encoded
        ||window.localStorage.getItem(AUTO_APPLY_PENDING_KEY)!==fence.raw){
        if(window.localStorage.getItem(AUTO_BASELINE_KEY)===encoded)window.localStorage.removeItem(AUTO_BASELINE_KEY);
        return false;
      }
      window.localStorage.removeItem(AUTO_APPLY_PENDING_KEY);
      if(window.localStorage.getItem(AUTO_APPLY_PENDING_KEY)!==null){
        if(window.localStorage.getItem(AUTO_BASELINE_KEY)===encoded)window.localStorage.removeItem(AUTO_BASELINE_KEY);
        return false;
      }
      return window.localStorage.getItem(AUTO_BASELINE_KEY)===encoded;
    }catch(_){return false}
  }
  async function recoverPendingApplyFence(generation) {
    let raw=null;
    try{raw=window.localStorage.getItem(AUTO_APPLY_PENDING_KEY)}catch(_){return {state:'blocked',code:'PENDING_READ_FAILED'}}
    if(raw===null)return {state:'none'};
    const userId=observedPrincipal(),fence=readApplyFence(userId);
    if(!fence)return {state:'none'};
    if(fence.legacy)return {state:'blocked',code:'LEGACY_PENDING_UNVERIFIED',failureCode:'LEGACY_PENDING_UNVERIFIED'};
    if(fence.invalid)return {state:'blocked',code:'PENDING_EVIDENCE_INVALID',failureCode:'PENDING_EVIDENCE_INVALID'};
    if(!activeAutoRun(generation))return {state:'blocked',code:'CANCELLED'};
    const editor=editorReadiness();
    if(!editor.safe)return {state:'blocked',code:editor.code,failureCode:fence.lastFailure?.code||editor.code};
    const auth=await authContext(),store=window.KuSheERPStore;
    if(auth.user.id!==fence.userId||!store?.remoteApplyReadiness)return {state:'blocked',code:'AUTH_CHANGED'};
    const ready=await store.remoteApplyReadiness();
    if(!ready?.safe)return {state:'blocked',code:ready?.code||'STORE_BUSY',failureCode:fence.lastFailure?.code||ready?.code||'STORE_BUSY'};
    const local=await snapshotInfo(ready.data);
    const allowed=()=>activeAutoRun(generation)&&observedPrincipal()===auth.user.id
      &&editorReadiness().safe&&editorReadiness().generation===editor.generation
      &&window.localStorage.getItem(AUTO_APPLY_PENDING_KEY)===fence.raw;
    if(!allowed())return {state:'blocked',code:'EDITOR_DIRTY',failureCode:fence.lastFailure?.code||'EDITOR_DIRTY'};
    const previous=normalizeFenceBaseline(fence.preApplyBaseline,auth.user.id);
    if(previous&&local.fingerprint===fence.preLocalFingerprint&&local.fingerprint===previous.localFingerprint){
      const saved=await restoreBaselineFromApplyFence(fence,auth,async()=>{
        if(!allowed())return false;
        const verified=await store.remoteApplyReadiness(ready.baseline);
        if(!verified?.safe)return false;
        const current=await snapshotInfo(verified.data);
        return current.fingerprint===local.fingerprint&&allowed();
      });
      if(saved)return {state:'recovered',mode:'PRE_APPLY_BASELINE_RESTORED'};
      return {state:'blocked',code:'VERIFY_FAILED',failureCode:fence.lastFailure?.code||'VERIFY_FAILED'};
    }
    const row=await readRemote(auth),remote=row?await validateRemoteSnapshot(row.data,row.updated_at):null;
    if(!targetMatchesApplyFence(fence,row,remote))return {state:'blocked',code:'REMOTE_MOVED',failureCode:fence.lastFailure?.code||'REMOTE_MOVED'};
    const equivalent=fence.operationType==='auto-remote-apply'
      ? autoApplyContentEquivalent(row.data,ready.data)
      : restoreContentEquivalent(row.data,ready.data);
    if(!equivalent)return {state:'blocked',code:'LOCAL_DIVERGED',failureCode:fence.lastFailure?.code||'LOCAL_DIVERGED'};
    const saved=await writeBaseline(auth,row,local.fingerprint,async()=>{
      if(!allowed())return false;
      const verified=await store.remoteApplyReadiness(ready.baseline);
      if(!verified?.safe)return false;
      const current=await snapshotInfo(verified.data);
      const latestRow=await readRemote(await revalidatePrincipal(auth));
      const latest=latestRow?await validateRemoteSnapshot(latestRow.data,latestRow.updated_at):null;
      return current.fingerprint===local.fingerprint&&targetMatchesApplyFence(fence,latestRow,latest)
        &&(fence.operationType==='auto-remote-apply'
          ? autoApplyContentEquivalent(latestRow.data,verified.data)
          : restoreContentEquivalent(latestRow.data,verified.data))
        &&allowed();
    });
    return saved?{state:'recovered',mode:'POST_APPLY_HANDOFF_REBOUND'}
      :{state:'blocked',code:'VERIFY_FAILED',failureCode:fence.lastFailure?.code||'VERIFY_FAILED'};
  }

  function restoreConfirmModal(preflight, options = {}) {
    const manualOverride=Boolean(options.manualOverride),backupCompletion=Boolean(options.backupCompletion);
    return new Promise((resolve)=>{
      document.getElementById('cloudRestoreConfirmLayer')?.remove();
      const layer=document.createElement('div');
      layer.id='cloudRestoreConfirmLayer';
      layer.className='auth-modal-layer';
      layer.innerHTML='<button class="auth-modal-backdrop" type="button" data-cloud-restore-cancel aria-label="取消雲端還原"></button><section class="auth-modal cloud-sync-modal" role="dialog" aria-modal="true" aria-labelledby="cloudRestoreConfirmTitle"><header><div><small>安全雲端還原</small><h2 id="cloudRestoreConfirmTitle"></h2></div><button class="auth-modal-close" type="button" data-cloud-restore-cancel aria-label="取消雲端還原">×</button></header><div class="cloud-sync-body"><p class="cloud-sync-intro" id="cloudRestoreConfirmIntro"></p><div class="cloud-sync-status" id="cloudRestoreOverrideWarning" hidden><strong>⚠ 本機資料時間較新</strong><p>你正在手動選擇以雲端資料覆蓋本機；系統不會自動執行。</p></div><div class="cloud-sync-grid"><div class="cloud-sync-item"><span>登入帳號</span><b id="cloudRestoreEmail"></b></div><div class="cloud-sync-item"><span>本機資料筆數</span><b id="cloudRestoreLocalScore"></b></div><div class="cloud-sync-item"><span>雲端資料筆數</span><b id="cloudRestoreRemoteScore"></b></div><div class="cloud-sync-item"><span>本機更新</span><b id="cloudRestoreLocalTime"></b></div><div class="cloud-sync-item"><span>雲端更新</span><b id="cloudRestoreRemoteTime"></b></div><div class="cloud-sync-item"><span>雲端版本</span><b id="cloudRestoreRemoteFingerprint"></b></div></div><div class="cloud-sync-status"><strong>即將執行</strong><p id="cloudRestoreAction"></p></div></div><footer><button class="auth-modal-cancel" type="button" data-cloud-restore-cancel>取消</button><button class="auth-modal-submit" type="button" data-cloud-restore-confirm></button></footer></section>';
      const set=(id,value)=>{const node=layer.querySelector('#'+id);if(node)node.textContent=String(value??'—')};
      set('cloudRestoreConfirmTitle',backupCompletion?'確認雲端覆蓋':'確認從雲端還原');
      set('cloudRestoreConfirmIntro',backupCompletion?'本機安全備份已建立。再次確認後，才會以目前最新雲端資料覆蓋本機。':'確認後才會把雲端 ERP 資料寫入這台裝置；此步驟不會把目前本機資料上傳到雲端。');
      set('cloudRestoreEmail',preflight.auth?.user?.email||'—');
      set('cloudRestoreLocalScore',preflight.local?.score||0);
      set('cloudRestoreRemoteScore',preflight.remote?.score||0);
      set('cloudRestoreLocalTime',formatTime(preflight.local?.time?.raw));
      set('cloudRestoreRemoteTime',formatTime(preflight.remote?.time?.raw||preflight.remoteUpdatedAt));
      set('cloudRestoreRemoteFingerprint',shortFingerprint(preflight.remote?.fingerprint));
      set('cloudRestoreAction',backupCompletion?'以雲端資料覆蓋本機；完成後系統會驗證資料並重新載入。':'從雲端還原至本機；完成後系統會驗證資料並重新載入。');
      const warning=layer.querySelector('#cloudRestoreOverrideWarning');if(warning)warning.hidden=!manualOverride;
      const confirm=layer.querySelector('[data-cloud-restore-confirm]');if(confirm)confirm.textContent=backupCompletion?'確認覆蓋本機':'確認還原';
      let settled=false;
      const finish=(approved)=>{if(settled)return;settled=true;layer.remove();resolve(Boolean(approved))};
      layer.querySelectorAll('[data-cloud-restore-cancel]').forEach((node)=>node.addEventListener('click',()=>finish(false)));
      confirm?.addEventListener('click',()=>finish(true));
      document.body.appendChild(layer);
      confirm?.focus();
    });
  }

  function restoreConfirmation(preflight, manualOverride = false) {
    return restoreConfirmModal(preflight,{manualOverride});
  }

  function restoreBackupCompletionConfirmation(preflight, manualOverride) {
    return restoreConfirmModal(preflight,{manualOverride,backupCompletion:true});
  }

  function backupFileName() {
    const now = new Date();
    const stamp = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0'),
      '_',
      String(now.getHours()).padStart(2, '0'),
      String(now.getMinutes()).padStart(2, '0'),
      String(now.getSeconds()).padStart(2, '0')
    ].join('');
    return `KusheERP_pre_cloud_restore_${stamp}.json`;
  }

  function downloadLocalBackup(data, fileName = backupFileName()) {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.hidden = true;
    document.body.appendChild(link);
    link.click();
    link.remove();
    queueMicrotask(() => URL.revokeObjectURL(url));
    return link.download;
  }

  const MANUAL_RESTORE_TOKEN = Symbol('manual cloud restore');
  const TRUSTED_PRIORITY_KEEP_REMOTE_TOKEN = Symbol('trusted priority keep remote');
  function restoreRemote(options = {}) {
    const allowLocalNewer = options?.manualToken === MANUAL_RESTORE_TOKEN;
    const allowTrustedPriority = options?.trustedPriorityToken === TRUSTED_PRIORITY_KEEP_REMOTE_TOKEN;
    return coordinate('restore', () => restoreOperation(allowLocalNewer,allowTrustedPriority));
  }

  async function restoreOperation(allowLocalNewer = false, allowTrustedPriority = false) {
    if(!deviceAllowsAutomaticSync()){currentStatus=failure('DEVICE_TRUST_REQUIRED');render(currentStatus);return publicStatus()}
    let restoreCommitted = false, restoreSource = false, applyFenceStarted = false, applyStage = 'PREPARE';
    const expectedContinuation = Boolean(currentStatus?.backupReady);
    setBusy(true);

    try {
      const { status: preflight, row } = await restorePreflight();
      currentStatus = preflight;
      render(currentStatus);
      const ordinaryRestore = preflight.canRestore && ['REMOTE_NEWER', 'LOCAL_EMPTY_REMOTE_EXISTS'].includes(preflight.code);
      const manualOverride = allowLocalNewer && preflight.code === 'LOCAL_NEWER'
        && manualRestoreEligible(publicStatus(preflight));
      const trustedPriorityKeepRemote = allowTrustedPriority && preflight.code === 'TRUSTED_PRIORITY_AVAILABLE'
        && trustedPriorityFromRow(row,readBaseline(preflight.auth.user.id)?.syncVersion)
        && manualRestoreEligible(publicStatus(preflight));
      if (!ordinaryRestore && !manualOverride && !trustedPriorityKeepRemote) {
        currentStatus = failure('RESTORE_BLOCKED');
        return publicStatus();
      }
      if (expectedContinuation && preflight.local.score > 0 && !preflight.backupReady) {
        currentStatus = failure('RESTORE_RACE_BLOCKED');
        return publicStatus();
      }

      const target = await validateRemoteSnapshot(row?.data, row?.updated_at);
      if (target.fingerprint !== preflight.remote?.fingerprint) {
        currentStatus = failure('RESTORE_BLOCKED');
        return publicStatus();
      }

      if (preflight.local.score > 0 && !preflight.backupReady) {
        if (!await restoreConfirmation(preflight, manualOverride || trustedPriorityKeepRemote)) {
          currentStatus = { ...preflight, code: 'RESTORE_CANCELLED', message: STATUS_TEXT.RESTORE_CANCELLED, canUpload: false, canRestore: ordinaryRestore };
          return publicStatus();
        }
        await revalidatePrincipal(preflight.auth);
        const durableLocal = await readLocal();
        if (durableLocal.fingerprint !== preflight.local.fingerprint
          || durableLocal.score !== preflight.local.score
          || durableLocal.storeBaseline !== preflight.local.storeBaseline) {
          currentStatus = failure('RESTORE_RACE_BLOCKED');
          return publicStatus();
        }
        const fileName = backupFileName();
        if (!writeRestoreBackupMarker(preflight, durableLocal, fileName)) {
          currentStatus = failure('RESTORE_BLOCKED');
          return publicStatus();
        }
        try { downloadLocalBackup(durableLocal.data, fileName); }
        catch (error) { clearRestoreBackupMarker(); throw error; }
        currentStatus = { ...preflight, backupReady: true, message: STATUS_TEXT.RESTORE_BACKUP_READY };
        render(currentStatus);
        return publicStatus();
      }

      if (preflight.local.score > 0) {
        if (!readValidRestoreBackupMarker(preflight)) {
          currentStatus = failure('RESTORE_BLOCKED');
          return publicStatus();
        }
        if (!await restoreBackupCompletionConfirmation(preflight, manualOverride || trustedPriorityKeepRemote)) {
          currentStatus = { ...preflight, code: 'RESTORE_CANCELLED', message: STATUS_TEXT.RESTORE_CANCELLED, canUpload: false, canRestore: ordinaryRestore };
          return publicStatus();
        }
        const durableLocal = await readLocal();
        if (durableLocal.fingerprint !== preflight.local.fingerprint
          || durableLocal.score !== preflight.local.score
          || durableLocal.storeBaseline !== preflight.local.storeBaseline
          || !readValidRestoreBackupMarker({ ...preflight, local: durableLocal })) {
          clearRestoreBackupMarker();
          currentStatus = failure('RESTORE_RACE_BLOCKED');
          return publicStatus();
        }
      } else if (!await restoreConfirmation(preflight, manualOverride)) {
        currentStatus = { ...preflight, code: 'RESTORE_CANCELLED', message: STATUS_TEXT.RESTORE_CANCELLED, canUpload: false, canRestore: ordinaryRestore };
        return publicStatus();
      }

      const expectedVersion = serverSyncVersion(row?.sync_version);
      const expected = { updatedAt: String(row?.updated_at || ''), fingerprint: target.fingerprint };
      const raceRow = await readRemote(await revalidatePrincipal(preflight.auth));
      const actual = await remoteObservation(raceRow);
      if (!raceRow || !sameSyncVersion(expectedVersion, raceRow.sync_version) || !sameObservation(expected, actual)) {
        currentStatus = failure('RESTORE_RACE_BLOCKED');
        return publicStatus();
      }
      const raceTarget = await validateRemoteSnapshot(raceRow?.data, raceRow?.updated_at);
      if (raceTarget.fingerprint !== target.fingerprint) {
        currentStatus = failure('RESTORE_RACE_BLOCKED');
        return publicStatus();
      }

      const store = window.KuSheERPStore;
      if(!store?.replaceSnapshot)throw new CloudSyncError('RESTORE_BLOCKED');
      const currentAuth=await revalidatePrincipal(preflight.auth);
      // Suspend echo/polling and fence the old baseline before replacing local state.
      stopCloudEvents(); pauseAutoForConflict();
      beginApplyFence({operationType:'manual-restore',auth:currentAuth,baseline:parsePersistedBaseline(),local:preflight.local,row:raceRow,remote:raceTarget});
      applyFenceStarted=true;applyStage='STORE_APPLY';
      setSyncOrigin('REMOTE_APPLY'); restoreSource = true;
      const committed=await store.replaceSnapshot(raceTarget.data,{confirmed:true,baseline:preflight.local.storeBaseline});
      restoreCommitted = ['COMMITTED','COMMITTED_WITH_NOTIFICATION_WARNING'].includes(committed.status);
      if (!restoreCommitted) throw new CloudSyncError('RESTORE_BLOCKED');
      applyStage='STORE_VERIFY';
      const durable = await store.remoteApplyReadiness();
      if (!durable.safe) throw new CloudSyncError('VERIFY_FAILED');
      const local = await snapshotInfo(durable.data);
      if (!/^[a-f0-9]{64}$/i.test(raceTarget.fingerprint)
        || !/^[a-f0-9]{64}$/i.test(local.fingerprint)
        || !restoreContentEquivalent(raceTarget.data, durable.data)) throw new CloudSyncError('VERIFY_FAILED');
      const handoffAuth = await revalidatePrincipal(currentAuth);
      assertOperation(currentAuth);
      const latestRow = await readRemote(handoffAuth);
      const latest = await remoteObservation(latestRow);
      if (!latestRow || !sameSyncVersion(latestRow.sync_version, raceRow.sync_version)
        || !sameObservation(await remoteObservation(raceRow), latest)) throw new CloudSyncError('RESTORE_RACE_BLOCKED');
      applyStage='BASELINE_HANDOFF';
      const saved = await writeBaseline(currentAuth, raceRow, local.fingerprint, async () => {
        const verified = await store.remoteApplyReadiness(durable.baseline);
        assertOperation(currentAuth);
        return Boolean(verified.safe);
      });
      if (!saved) throw new CloudSyncError('VERIFY_FAILED');
      clearRestoreBackupMarker();
      autoArmed = true;
      if (!autoStarted) { autoStarted = true; autoGeneration += 1; ensureAutoListeners(); }
      setAutoState('ARMED', { pending: false, armed: true });
      setSyncOrigin('USER_LOCAL_EDIT'); restoreSource = false;
      startCloudEvents();

      currentStatus = classified('RESTORE_COMPLETE', currentAuth, local, raceTarget, raceRow, false, false);
      if(committed.status==='COMMITTED_WITH_NOTIFICATION_WARNING'){
        currentStatus.message='資料已儲存，但畫面更新／通知失敗，請勿重複送出。請自行重新載入。';
        render(currentStatus);return publicStatus();
      }
      render(currentStatus);
      window.requestAnimationFrame(() => window.location.reload());
      return publicStatus();
    } catch (error) {
      const failureCode=writeFailureCode(error);
      if(applyFenceStarted)recordApplyFenceFailure(failureCode,applyStage);
      if (restoreCommitted) {
        clearRestoreBackupMarker();
        autoArmed = false;
        setAutoState('MANUAL_REQUIRED', { pending: false, armed: false, message:`需要手動同步（上次雲端還原：${failureCode}）` });
        currentStatus = failure('RESTORE_HANDOFF_BLOCKED');
        return publicStatus();
      }
      const code=error?.transactionStatus==='RECOVERY_REQUIRED'?'RESTORE_CRITICAL_FAILURE':error?.transactionStatus==='ROLLED_BACK'?'RESTORE_VERIFY_FAILED':error?.code==='STALE_STORE_STATE'?'RESTORE_RACE_BLOCKED':error?.code==='SECRET_BLOCKED'?'RESTORE_BLOCKED':(error?.code||'RESTORE_BLOCKED');
      currentStatus=failure(code);
      return publicStatus();
    } finally {
      if (restoreSource) setSyncOrigin('USER_LOCAL_EDIT');
      setBusy(false);
    }
  }

  function trustedPriorityConfirmModal(preflight) {
    return new Promise((resolve)=>{
      document.getElementById('trustedPriorityConfirmLayer')?.remove();
      const layer=document.createElement('div');
      layer.id='trustedPriorityConfirmLayer';
      layer.className='auth-modal-layer';
      layer.innerHTML='<button class="auth-modal-backdrop" type="button" data-trusted-priority-cancel aria-label="取消"></button><section class="auth-modal cloud-sync-modal" role="dialog" aria-modal="true" aria-labelledby="trustedPriorityConfirmTitle"><header><div><small>公司信任裝置優先</small><h2 id="trustedPriorityConfirmTitle">確認以公司信任裝置為準</h2></div><button class="auth-modal-close" type="button" data-trusted-priority-cancel aria-label="取消">×</button></header><div class="cloud-sync-body"><p class="cloud-sync-intro">此操作會放棄雲端中剛由臨時裝置寫入的衝突版本，改以這台公司信任裝置目前資料為準。送出前系統會重新核對雲端版本與本機內容；任一邊再變動就會停止。</p><div class="cloud-sync-grid"><div class="cloud-sync-item"><span>本機資料筆數</span><b id="trustedPriorityLocalScore"></b></div><div class="cloud-sync-item"><span>雲端資料筆數</span><b id="trustedPriorityRemoteScore"></b></div><div class="cloud-sync-item"><span>共同基準版本</span><b id="trustedPriorityBaseVersion"></b></div><div class="cloud-sync-item"><span>目前雲端版本</span><b id="trustedPriorityRemoteVersion"></b></div></div><div class="cloud-sync-status"><strong>⚠ 需要明確確認</strong><p>只有在雲端仍是同一筆 Temporary 分叉版本時才會執行；不會跳過 CAS，也不會在背景自動覆蓋。</p></div></div><footer><button class="auth-modal-cancel" type="button" data-trusted-priority-cancel>取消</button><button class="auth-modal-submit" type="button" data-trusted-priority-confirm>確認以信任裝置為準</button></footer></section>';
      const set=(id,value)=>{const node=layer.querySelector('#'+id);if(node)node.textContent=String(value??'—')};
      set('trustedPriorityLocalScore',preflight.local?.score||0);
      set('trustedPriorityRemoteScore',preflight.remote?.score||0);
      set('trustedPriorityBaseVersion',preflight.baseline?.syncVersion??'—');
      set('trustedPriorityRemoteVersion',preflight.row?.sync_version??'—');
      let settled=false;
      const finish=(approved)=>{if(settled)return;settled=true;layer.remove();resolve(Boolean(approved))};
      layer.querySelectorAll('[data-trusted-priority-cancel]').forEach((node)=>node.addEventListener('click',()=>finish(false)));
      layer.querySelector('[data-trusted-priority-confirm]')?.addEventListener('click',()=>finish(true));
      document.body.appendChild(layer);
      layer.querySelector('[data-trusted-priority-confirm]')?.focus();
    });
  }

  async function trustedPriorityPreflight() {
    if(!deviceAllowsAutomaticSync())throw new CloudSyncError('DEVICE_TRUST_REQUIRED');
    const auth=await authContext(),baseline=readBaseline(auth.user.id);
    if(!baseline)throw new CloudSyncError('RACE_BLOCKED');
    const local=await readLocal(),row=await readRemote(auth),remote=row?await validateRemoteSnapshot(row.data,row.updated_at):null;
    if(!row||!remote||!trustedPriorityFromRow(row,baseline.syncVersion))throw new CloudSyncError('RACE_BLOCKED');
    const status=classify(auth,local,remote,row);
    if(status.code!=='TRUSTED_PRIORITY_AVAILABLE')throw new CloudSyncError('RACE_BLOCKED');
    return {auth,baseline,local,row,remote,status};
  }

  function keepTrustedPriorityRemote() {
    return restoreRemote({trustedPriorityToken:TRUSTED_PRIORITY_KEEP_REMOTE_TOKEN});
  }

  function useTrustedPriorityLocal() {
    return coordinate('trusted-priority',trustedPriorityUseLocalOperation);
  }

  async function trustedPriorityUseLocalOperation() {
    setBusy(true);
    try {
      const preflight=await trustedPriorityPreflight();
      currentStatus=preflight.status;render(currentStatus);
      if(!await trustedPriorityConfirmModal(preflight)){
        currentStatus={...preflight.status,code:'CANCELLED',message:STATUS_TEXT.CANCELLED,canUpload:false,canRestore:false};
        render(currentStatus);return publicStatus();
      }

      const currentAuth=await revalidatePrincipal(preflight.auth);
      const firstRow=await readRemote(currentAuth),firstRemote=firstRow?await validateRemoteSnapshot(firstRow.data,firstRow.updated_at):null;
      if(!firstRow||!firstRemote||!trustedPriorityFromRow(firstRow,preflight.baseline.syncVersion)
        ||!sameSyncVersion(firstRow.sync_version,preflight.row.sync_version)
        ||String(firstRow.updated_at||'')!==String(preflight.row.updated_at||'')
        ||firstRemote.fingerprint!==preflight.remote.fingerprint)throw new CloudSyncError('RACE_BLOCKED');

      const raceAuth=await revalidatePrincipal(currentAuth);
      const raceRow=await readRemote(raceAuth),raceRemote=raceRow?await validateRemoteSnapshot(raceRow.data,raceRow.updated_at):null;
      if(!raceRow||!raceRemote||!trustedPriorityFromRow(raceRow,preflight.baseline.syncVersion)
        ||!sameSyncVersion(raceRow.sync_version,firstRow.sync_version)
        ||String(raceRow.updated_at||'')!==String(firstRow.updated_at||'')
        ||raceRemote.fingerprint!==firstRemote.fingerprint)throw new CloudSyncError('RACE_BLOCKED');

      const currentLocal=await readLocal();
      if(currentLocal.storeBaseline!==preflight.local.storeBaseline
        ||currentLocal.fingerprint!==preflight.local.fingerprint)throw new CloudSyncError('RACE_BLOCKED');

      const applied=await casWrite(raceAuth,serverSyncVersion(raceRow.sync_version),preflight.local.data,{previousData:raceRow.data});
      if(applied.status==='CONFLICT')throw new CloudSyncError('RACE_BLOCKED');

      const verifiedRow=await readRemote(await revalidatePrincipal(raceAuth)),verified=verifiedRow?await validateRemoteSnapshot(verifiedRow.data,verifiedRow.updated_at):null;
      if(!verifiedRow||!verified||verified.fingerprint!==preflight.local.fingerprint
        ||!matchesAppliedVersion(verifiedRow,applied)
        ||verifiedRow.last_writer_mode!=='trusted'
        ||!sameSyncVersion(verifiedRow.last_base_sync_version,raceRow.sync_version))throw new CloudSyncError('VERIFY_FAILED');

      await armAutoBackup(raceAuth,verifiedRow,preflight.local.fingerprint,'AUTO_SYNCED');
      currentStatus=classified('SYNCED',raceAuth,preflight.local,verified,verifiedRow,false,false);
      render(currentStatus);
      return publicStatus();
    } catch(error) {
      const code=writeFailureCode(error);
      autoArmed=false;
      currentStatus=failure(code==='AUTH_REQUIRED'?'AUTH_REQUIRED':code==='VERIFY_FAILED'?'VERIFY_FAILED':'RACE_BLOCKED');
      render(currentStatus);
      return publicStatus();
    } finally { setBusy(false); }
  }

  async function uploadOperation() {
    if(!deviceAllowsAutomaticSync()){currentStatus=failure('DEVICE_TRUST_REQUIRED');render(currentStatus);return publicStatus()}
    setBusy(true);
    try {
      const preflight = await inspectCore();
      currentStatus = preflight;
      render(currentStatus);
      if (!preflight.canUpload || !['REMOTE_EMPTY', 'LOCAL_NEWER'].includes(preflight.code)) return publicStatus();
      const expectedSyncVersion = preflight.remoteExists ? serverSyncVersion(preflight.syncVersion) : null;

      const approved = window.confirm([
        '確定要以此裝置目前 ERP 資料更新雲端備份嗎？',
        `本機更新時間：${formatTime(preflight.local?.time?.raw)}`,
        `雲端更新時間：${preflight.remote?.time?.raw ? formatTime(preflight.remote.time.raw) : '尚無資料'}`,
        `本機資料筆數：${preflight.local.score}`,
        `雲端資料筆數：${preflight.remote?.score || 0}`
      ].join('\n'));
      if (!approved) {
        currentStatus = { ...preflight, code: 'CANCELLED', message: STATUS_TEXT.CANCELLED, canUpload: true };
        return publicStatus();
      }

      const expected = await remoteObservation(preflight.remote ? { data: preflight.remote.data, updated_at: preflight.remoteUpdatedAt } : null);
      const raceRow = await readRemote(await revalidatePrincipal(preflight.auth));
      const actual = await remoteObservation(raceRow);
      if (!sameObservation(expected, actual) || !sameSyncVersion(expectedSyncVersion, remoteWriteState(raceRow).syncVersion)) {
        currentStatus = failure('RACE_BLOCKED');
        return publicStatus();
      }

      const currentLocal=await readLocal();
      if(currentLocal.storeBaseline!==preflight.local.storeBaseline)throw new CloudSyncError('RACE_BLOCKED');
      const currentAuth=await revalidatePrincipal(preflight.auth);
      const applied = await casWrite(currentAuth, expectedSyncVersion, preflight.local.data, { previousData: raceRow?.data });
      if (applied.status === 'CONFLICT') {
        const priority=trustedPriorityFromCas(applied,expectedSyncVersion);
        pauseAutoForConflict({trustedPriority:priority});
        currentStatus = failure(priority?'TRUSTED_PRIORITY_AVAILABLE':'RACE_BLOCKED');
        return publicStatus();
      }

      const verifiedRow = await readRemote(currentAuth);
      const verified = await remoteInfo(verifiedRow);
      if (!verified || verified.fingerprint !== preflight.local.fingerprint || !matchesAppliedVersion(verifiedRow, applied)) {
        currentStatus = failure('VERIFY_FAILED');
        return publicStatus();
      }
      currentStatus = classified('UPLOAD_COMPLETE', currentAuth, preflight.local, verified, verifiedRow, false);
      await armAutoBackup(currentAuth, verifiedRow, preflight.local.fingerprint, 'ARMED');
      return publicStatus();
    } catch (error) {
      if (!activeOperation || activeOperation.generation === syncGeneration) currentStatus = failure(writeFailureCode(error));
      return publicStatus();
    } finally {
      setBusy(false);
    }
  }

  function autoStatus() {
    return deepClone(autoState);
  }

  function renderAutoState() {
    setText('cloudSyncAutoState', autoState.message || AUTO_STATUS_TEXT[autoState.code] || '—');
    const ui = window.KusheSyncStatusK80;
    const summary = document.getElementById('cloudSyncSummary');
    if (!summary && !ui) return;
    try {
      if (!ui) return unavailableDisplay();
      const status = currentStatus;
      const account = observedPrincipal();
      const sameAccount = account && (!status?.auth || status.auth.user.id === account);
      const mode = sameAccount
        ? ui.deviceMode(deviceSecurityStatus().trusted, window.KuSheERPStore?.isEphemeralMode?.())
        : 'unknown';
      const offline = window.navigator?.onLine === false;
      const normal = mode === 'trusted' && ['ARMED','AUTO_SYNCED'].includes(autoState.code)
        || mode === 'temporary' && autoState.code === 'DEVICE_TRUST_REQUIRED';
      if (busy || offline || autoState.pending || !normal) inspectionTimes.delete(status);
      const changed = status?.auth && !sameAccount;
      ui.paint({
        mode, busy, offline, pending: autoState.pending,
        autoCode: autoState.code, autoMessage: autoState.message,
        code: changed ? 'AUTH_CHANGED' : status?.code,
        message: changed ? STATUS_TEXT.AUTH_CHANGED : status?.message,
        backupReady: !changed && Boolean(status?.backupReady),
        hasLocal: !changed && Boolean(status?.local), hasRemote: !changed && Boolean(status?.remote),
        localUpdatedAt: !changed && status?.local?.time?.value,
        remoteUpdatedAt: !changed && (status?.remote?.time?.value ?? Date.parse(status?.remoteUpdatedAt || '')),
        checkedAt: inspectionTimes.get(status)
      });
    } catch (_) { unavailableDisplay(); }

    function unavailableDisplay() {
      // A missing display script must neither signal success nor block recovery.
      if (summary) summary.dataset.status = 'review';
      setText('cloudSyncCheckedAt', '—');
      setText('cloudSyncState', '待核對');
      setText('cloudSyncMessage', currentStatus && currentStatus.code !== 'SYNCED'
        ? currentStatus.message : '狀態顯示未就緒，請重新載入。');
      for (const id of ['Email', 'LocalTime', 'RemoteTime', 'LocalScore', 'RemoteScore', 'Fingerprint']) {
        setText('cloudSync' + id, '—');
      }
    }
  }

  function invalidateDisplayedInspection() {
    displayRevision += 1;
    inspectionTimes.delete(currentStatus);
    if (window.KusheSyncStatusK80 || document.getElementById('cloudSyncSummary')) renderAutoState();
  }
  window.addEventListener('kushe:data-updated', invalidateDisplayedInspection);
  window.addEventListener('kushe:device-trust-changed', invalidateDisplayedInspection);
  window.addEventListener('storage', event => {
    if (event.key === DEVICE_TRUST_KEY || event.key === null) invalidateDisplayedInspection();
  });
  window.addEventListener('offline', invalidateDisplayedInspection);
  window.addEventListener('online', invalidateDisplayedInspection);

  function setAutoState(code, options = {}) {
    if (activeOperation && activeOperation.generation !== syncGeneration) return autoStatus();
    autoState = {
      code,
      userId: principalId || '',
      message: options.message || AUTO_STATUS_TEXT[code] || AUTO_STATUS_TEXT.STOPPED,
      pending: Boolean(options.pending),
      armed: Boolean(options.armed ?? autoArmed)
    };
    renderAutoState();
    return autoStatus();
  }

  function isNetworkFailure(error) {
    return error?.name === 'TypeError' || error?.name === 'NetworkError';
  }

  function clearAutoTimer() {
    if (autoTimer !== null) window.clearTimeout(autoTimer);
    autoTimer = null;
  }

  function clearOnlineTimer() {
    if (autoOnlineTimer !== null) window.clearTimeout(autoOnlineTimer);
    autoOnlineTimer = null;
  }

  function ensureAutoListeners() {
    window.removeEventListener('kushe:data-updated', handleDataUpdated);
    window.removeEventListener('online', handleOnline);
    window.addEventListener('kushe:data-updated', handleDataUpdated);
    window.addEventListener('online', handleOnline);
  }

  function activeAutoRun(generation) {
    observePrincipal();
    return autoStarted && generation === autoGeneration;
  }

  function scheduleAutoBackup(delay = AUTO_DEBOUNCE_MS) {
    observePrincipal();
    if (!autoStarted || !autoArmed || syncOrigin === 'REMOTE_APPLY') return false;
    clearAutoTimer();
    setAutoState('WAITING', { pending: true, armed: true });
    const generation = autoGeneration;
    autoTimer = window.setTimeout(() => {
      autoTimer = null;
      if (activeAutoRun(generation)) void autoBackupNow();
    }, delay);
    return true;
  }

  function handleDataUpdated(event) {
    observePrincipal();
    if (syncOrigin === 'REMOTE_APPLY' || event?.detail?.syncOrigin === 'REMOTE_APPLY') {
      clearAutoTimer();
      clearOnlineTimer();
      return;
    }
    retryUnboundAutoStart();
    if (autoStarted && autoArmed) scheduleAutoBackup();
  }

  function handleOnline() {
    observePrincipal();
    if (syncOrigin === 'REMOTE_APPLY') return;
    if (!autoStarted || autoState.code !== 'WAITING_NETWORK' || !autoState.pending) return;
    clearOnlineTimer();
    const generation = autoGeneration;
    const retryMode = autoRetryMode;
    autoOnlineTimer = window.setTimeout(() => {
      autoOnlineTimer = null;
      if (!activeAutoRun(generation)) return;
      if (retryMode === 'verify') void verifyPendingAutoUpload(generation);
      else if (retryMode === 'upload') void autoBackupNow();
      else void evaluateAutoStart(generation);
    }, AUTO_ONLINE_RETRY_MS);
  }

  function baselineMatchesRemote(baseline, row, remote) {
    return Boolean(baseline && row && remote)
      && baseline.remoteUpdatedAt === String(row.updated_at || '')
      && sameSyncVersion(baseline.syncVersion, remoteWriteState(row).syncVersion)
      && baseline.remoteFingerprint === remote.fingerprint;
  }

  async function armAutoBackup(auth, row, localFingerprint, code = 'ARMED') {
    const saved = await writeBaseline(auth, row, localFingerprint);
    assertOperation(auth);
    if (!saved) {
      autoArmed = false;
      return setAutoState('MANUAL_REQUIRED', { pending: false, armed: false });
    }
    if (!autoStarted) {
      autoStarted = true;
      autoGeneration += 1;
      ensureAutoListeners();
    }
    autoArmed = true;
    autoRetryMode = '';
    autoPendingVerification = null;
    return setAutoState(code, { pending: Boolean(autoTimer), armed: true });
  }

  async function recoverSameStateBaseline(checked, generation) {
    const { auth, local, remote } = checked, store = window.KuSheERPStore;
    const editor = editorReadiness();
    const allowed = () => activeAutoRun(generation) && syncOrigin !== 'REMOTE_APPLY'
      && observedPrincipal() === auth.user.id && editorReadiness().safe
      && editorReadiness().generation === editor.generation
      && window.localStorage.getItem(AUTO_BASELINE_KEY) === null
      && window.localStorage.getItem(AUTO_APPLY_PENDING_KEY) === null;
    if (!editor.safe || !allowed() || !checked.remoteExists || !local?.score || !remote?.score
      || local.fingerprint !== remote.fingerprint || serverSyncVersion(checked.syncVersion) === null
      || !Number.isFinite(Date.parse(checked.remoteUpdatedAt))) return false;
    const ready = await store?.remoteApplyReadiness?.(local.storeBaseline);
    if (!ready?.safe || !allowed()) return false;
    const committed = await snapshotInfo(ready.data);
    if (committed.fingerprint !== local.fingerprint) return false;
    const row = await readRemote(auth);
    if (!row || !sameSyncVersion(row.sync_version, checked.syncVersion) || row.updated_at !== checked.remoteUpdatedAt) return false;
    const accepted = await validateRemoteSnapshot(row.data, row.updated_at);
    if (accepted.fingerprint !== committed.fingerprint || !allowed()) return false;
    const saved = await writeBaseline(auth, row, committed.fingerprint, async () => {
      const final = await store.remoteApplyReadiness(ready.baseline);
      return Boolean(final.safe && allowed());
    });
    if (!saved) return false;
    autoArmed = true;
    autoRetryMode = ''; autoPendingVerification = null;
    setAutoState('ARMED', { pending: false, armed: true });
    return true;
  }

  function legacyRestoreEquivalent(local, remote) {
    const audit = local?.audit?.[0], revision = audit?.sourceBusinessRevision;
    if (!isPlainObject(local?.meta) || !isPlainObject(remote?.meta)
      || !Array.isArray(local.audit) || !Array.isArray(remote.audit)
      || audit?.action !== '使用者確認雲端快照還原' || !isPlainObject(revision)
      || !Number.isSafeInteger(revision.sequence) || revision.sequence <= 0
      || !['id', 'operationId', 'committedAt'].every(key => typeof revision[key] === 'string' && revision[key])
      || typeof revision.parentId !== 'string' || !Number.isFinite(Date.parse(revision.committedAt))
      || JSON.stringify(canonicalize(revision)) !== JSON.stringify(canonicalize(remote.meta.businessSnapshotRevision))) return false;
    // Compare every field; only the proven restore commit's provenance is excluded.
    const left = deepClone(local), right = deepClone(remote);
    left.audit.shift();
    for (const value of [left, right]) {
      delete value.meta.updatedAt;
      delete value.meta.businessSnapshotRevision;
      delete value.meta.receiptCommitVersion;
    }
    return JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right));
  }

  async function recoverLegacyRestoreBaseline(checked, generation) {
    const { auth, local, remote } = checked, store = window.KuSheERPStore;
    const editor = editorReadiness();
    const allowed = () => activeAutoRun(generation) && syncOrigin !== 'REMOTE_APPLY'
      && observedPrincipal() === auth.user.id && editorReadiness().safe
      && editorReadiness().generation === editor.generation
      && window.localStorage.getItem(AUTO_BASELINE_KEY) === null
      && window.localStorage.getItem(AUTO_APPLY_PENDING_KEY) === null;
    if (!editor.safe || !allowed() || !checked.remoteExists || !local?.score || !remote?.score
      || serverSyncVersion(checked.syncVersion) === null
      || !Number.isFinite(Date.parse(checked.remoteUpdatedAt))) return false;
    const ready = await store?.remoteApplyReadiness?.(local.storeBaseline);
    if (!ready?.safe || !allowed() || !legacyRestoreEquivalent(ready.data, remote.data)) return false;
    const committed = await snapshotInfo(ready.data);
    if (committed.fingerprint !== local.fingerprint) return false;
    const row = await readRemote(await revalidatePrincipal(auth));
    if (!row || !sameSyncVersion(row.sync_version, checked.syncVersion) || row.updated_at !== checked.remoteUpdatedAt) return false;
    const accepted = await validateRemoteSnapshot(row.data, row.updated_at);
    if (accepted.fingerprint !== remote.fingerprint || !legacyRestoreEquivalent(ready.data, row.data) || !allowed()) return false;
    const saved = await writeBaseline(auth, row, committed.fingerprint, async () => {
      const final = await store.remoteApplyReadiness(ready.baseline);
      return Boolean(final.safe && allowed());
    });
    if (!saved) return false;
    autoArmed = true;
    autoRetryMode = ''; autoPendingVerification = null;
    currentStatus = classified('SYNCED', auth, committed, accepted, row, false, false);
    setAutoState('ARMED', { pending: false, armed: true });
    return true;
  }

  function legacyBusinessProjection(value) {
    const snapshot=sanitizeCloudSnapshot(value);
    if(snapshot.meta)delete snapshot.meta.businessSnapshotRevision;
    return snapshot;
  }

  async function recoverEquivalentLegacyCloudBaseline(checked, generation) {
    const {auth,local,remote}=checked,store=window.KuSheERPStore,editor=editorReadiness();
    const baselineRaw=window.localStorage.getItem(AUTO_BASELINE_KEY);
    const legacyV1=readLegacyV1BaselineCandidate(auth.user.id);
    if(baselineRaw!==null&&(!legacyV1||legacyV1.raw!==baselineRaw))return false;
    const allowed=()=>activeAutoRun(generation)&&syncOrigin!=='REMOTE_APPLY'
      &&observedPrincipal()===auth.user.id&&editorReadiness().safe
      &&editorReadiness().generation===editor.generation
      &&window.localStorage.getItem(AUTO_BASELINE_KEY)===baselineRaw
      &&window.localStorage.getItem(AUTO_APPLY_PENDING_KEY)===null;
    const legacyRemote=value=>isPlainObject(value?.meta)&&!Object.prototype.hasOwnProperty.call(value.meta,'businessSnapshotRevision');
    if(!editor.safe||!allowed()||!checked.remoteExists||!local?.score||local.score!==remote?.score
      ||!legacyRemote(remote.data)||typeof local.data?.meta?.updatedAt!=='string'
      ||local.data.meta.updatedAt!==remote.data.meta.updatedAt
      ||serverSyncVersion(checked.syncVersion)===null||!Number.isFinite(Date.parse(checked.remoteUpdatedAt)))return false;
    const proof=await store?.legacyBootstrapEvidence?.(local.storeBaseline);
    if(!proof?.safe||!allowed()||proof.legacyBusinessUpdatedAt!==local.data.meta.updatedAt
      ||JSON.stringify(canonicalize(local.data.meta.businessSnapshotRevision))!==JSON.stringify(canonicalize(proof.revision)))return false;
    const ready=await store.remoteApplyReadiness(proof.baseline);
    if(!ready.safe||!allowed())return false;
    const committed=await snapshotInfo(ready.data);
    const legacyLocalFingerprint=await fingerprint(legacyBusinessProjection(committed.data));
    if(committed.fingerprint!==local.fingerprint
      ||legacyLocalFingerprint!==await fingerprint(legacyBusinessProjection(remote.data)))return false;
    if(legacyV1&&(legacyV1.userId!==auth.user.id||legacyV1.remoteUpdatedAt!==checked.remoteUpdatedAt
      ||legacyV1.remoteFingerprint!==remote.fingerprint||legacyV1.localFingerprint!==legacyLocalFingerprint))return false;
    const row=await readRemote(await revalidatePrincipal(auth));
    if(!row||!sameSyncVersion(row.sync_version,checked.syncVersion)||row.updated_at!==checked.remoteUpdatedAt||!legacyRemote(row.data))return false;
    const accepted=await validateRemoteSnapshot(row.data,row.updated_at);
    if(accepted.fingerprint!==remote.fingerprint||!allowed())return false;
    const saved=await writeBaseline(auth,row,committed.fingerprint,async()=>{
      const latest=await readRemote(await revalidatePrincipal(auth));
      if(!latest||!sameSyncVersion(latest.sync_version,row.sync_version)||latest.updated_at!==row.updated_at)return false;
      const latestInfo=await validateRemoteSnapshot(latest.data,latest.updated_at);
      if(latestInfo.fingerprint!==accepted.fingerprint)return false;
      const finalProof=await store.legacyBootstrapEvidence(proof.baseline);
      if(!finalProof.safe||finalProof.operationId!==proof.operationId||!allowed())return false;
      const final=await store.remoteApplyReadiness(proof.baseline);
      if(!final.safe)return false;
      const finalInfo=await snapshotInfo(final.data);
      return finalInfo.fingerprint===committed.fingerprint&&allowed();
    });
    if(!saved)return false;
    autoArmed=true;autoRetryMode='';autoPendingVerification=null;
    currentStatus=classified('SYNCED',auth,committed,accepted,row,false,false);
    setAutoState('ARMED',{pending:false,armed:true});
    return true;
  }

  async function evaluateAutoStartOperation(generation) {
    try {
      const pendingRecovery=await recoverPendingApplyFence(generation);
      if (!activeAutoRun(generation)) return autoStatus();
      if(pendingRecovery?.state==='blocked'){
        autoArmed=false;
        return setAutoState('MANUAL_REQUIRED',{pending:false,armed:false,message:`需要手動同步（${pendingRecovery.failureCode||pendingRecovery.code}）`});
      }
      if(deviceAllowsAutomaticSync()){
        const store=window.KuSheERPStore;
        if(store?.remoteApplyReadiness){
          const readiness=await store.remoteApplyReadiness();
          if(!readiness?.safe&&readiness?.code==='STORE_LAYERS_DIVERGED'&&typeof store.repairEmergencyMirrorForRemoteApply==='function'){
            const editor=editorReadiness();
            if(editor.safe)await store.repairEmergencyMirrorForRemoteApply();
          }
        }
      }
      const checked = await inspectCore();
      if (!activeAutoRun(generation)) return autoStatus();
      if (!deviceAllowsAutomaticSync()) {
        autoArmed=false;
        return setAutoState('DEVICE_TRUST_REQUIRED',{pending:false,armed:false});
      }
      if (!readBaseline(checked.auth.user.id)) {
        if (await recoverSameStateBaseline(checked, generation)) return autoStatus();
        if (await recoverLegacyRestoreBaseline(checked, generation)) return autoStatus();
        if (await recoverEquivalentLegacyCloudBaseline(checked, generation)) return autoStatus();
        autoArmed = false;
        return setAutoState('PRINCIPAL_UNBOUND', { pending: false, armed: false });
      }
      if (checked.code === 'SYNCED') {
        await armAutoBackup(checked.auth, { data: checked.remote.data, updated_at: checked.remoteUpdatedAt, sync_version: checked.syncVersion }, checked.local.fingerprint, 'ARMED');
        return autoStatus();
      }
      if (checked.code === 'TRUSTED_PRIORITY_AVAILABLE') {
        autoArmed=false;
        return setAutoState('TRUSTED_PRIORITY_AVAILABLE',{pending:false,armed:false});
      }
      if (checked.code === 'REMOTE_NEWER') {
        const baseline=readBaseline(checked.auth.user.id),decision=decideRemote({
          userId:checked.auth.user.id,
          baseline,
          remoteExists:checked.remoteExists,
          remoteVersion:checked.syncVersion,
          metadataValid:Number.isFinite(Date.parse(checked.remoteUpdatedAt)),
          remoteFingerprint:checked.remote?.fingerprint,
          localFingerprint:checked.local?.fingerprint,
          storeSafe:true,
          editorSafe:editorReadiness().safe
        });
        if(decision.eligibleApply){
          autoArmed=false;
          setAutoState('CHECKING',{pending:true,armed:false,message:'雲端有新資料，正在安全同步到本機'});
          window.setTimeout(()=>{
            void reconcileFromCloud('AUTH_READY').then((result)=>{
              if(result?.code==='REMOTE_APPLIED'||result?.code==='SYNCED')return;
              if(result?.code==='EDITOR_DIRTY'||result?.code==='STORE_BUSY')return;
              if(autoStarted&&!autoArmed)setAutoState('CONFLICT',{pending:false,armed:false});
            });
          },0);
          return autoStatus();
        }
        autoArmed=false;
        return setAutoState('CONFLICT',{pending:false,armed:false});
      }
      if (checked.code === 'LOCAL_NEWER') {
        const baseline = readBaseline(checked.auth.user.id);
        const row = { data: checked.remote.data, updated_at: checked.remoteUpdatedAt, sync_version: checked.syncVersion, last_writer_mode:checked.remoteWriterMode, last_base_sync_version:checked.remoteBaseSyncVersion };
        if (baseline && trustedPriorityFromRow(row,baseline.syncVersion)) {
          autoArmed=false;
          return setAutoState('TRUSTED_PRIORITY_AVAILABLE',{pending:false,armed:false});
        }
        if (baselineMatchesRemote(baseline, row, checked.remote)
          && checked.local.fingerprint !== baseline.localFingerprint) {
          autoArmed = true;
          scheduleAutoBackup();
          return autoStatus();
        }
        autoArmed = false;
        return setAutoState('MANUAL_REQUIRED', { pending: false, armed: false });
      }
      autoArmed = false;
      if (checked.code === 'REMOTE_EMPTY') return setAutoState('MANUAL_REQUIRED', { pending: false, armed: false });
      return setAutoState('CONFLICT', { pending: false, armed: false });
    } catch (error) {
      if (!activeAutoRun(generation) || error?.name === 'AbortError') return autoStatus();
      autoArmed = false;
      if (writeFailureCode(error) === 'AUTH_REQUIRED') return setAutoState('AUTH_REQUIRED', { pending: false, armed: false });
      if (['SERVER_ERROR', 'CAS_RESPONSE_INVALID'].includes(writeFailureCode(error))) return setAutoState('SERVER_ERROR', { pending: false, armed: false });
      if (error?.code === 'SECRET_BLOCKED') return setAutoState('SECRET_BLOCKED', { pending: false, armed: false });
      if (isNetworkFailure(error)) {
        autoRetryMode = 'start';
        return setAutoState('WAITING_NETWORK', { pending: true, armed: false });
      }
      return setAutoState('CONFLICT', { pending: false, armed: false });
    }
  }

  async function verifyPendingAutoUploadOperation(generation) {
    const pending = autoPendingVerification;
    if (!pending || !activeAutoRun(generation)) return autoStatus();
    try {
      const auth = await authContext();
      if (!activeAutoRun(generation) || auth.user.id !== pending.userId) throw new CloudSyncError('AUTH_REQUIRED');
      const row = await readRemote(auth);
      const remote = await remoteInfo(row);
      if (!remote || remote.fingerprint !== pending.localFingerprint || !matchesAppliedVersion(row, pending)) {
        autoArmed = false;
        autoPendingVerification = null;
        return setAutoState('CONFLICT', { pending: false, armed: false });
      }
      await armAutoBackup(auth, row, pending.localFingerprint, 'AUTO_SYNCED');
      return autoStatus();
    } catch (error) {
      if (!activeAutoRun(generation)) return autoStatus();
      if (isNetworkFailure(error)) {
        autoRetryMode = 'verify';
        return setAutoState('WAITING_NETWORK', { pending: true, armed: true });
      }
      autoArmed = false;
      const code = writeFailureCode(error);
      return setAutoState(code === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : ['SERVER_ERROR', 'CAS_RESPONSE_INVALID'].includes(code) ? 'SERVER_ERROR' : 'CONFLICT', { pending: false, armed: false });
    }
  }

  async function autoBackupOperation() {
    if (!autoStarted || !autoArmed || syncOrigin === 'REMOTE_APPLY') return autoStatus();
    if (autoRunning || busy) {
      scheduleAutoBackup();
      return autoStatus();
    }
    clearAutoTimer();
    autoRunning = true;
    const generation = autoGeneration;
    autoController = new AbortController();
    setAutoState('SYNCING', { pending: true, armed: true });
    try {
      const auth = await authContext();
      if (!activeAutoRun(generation)) return autoStatus();
      const local = await readLocal();
      if (!activeAutoRun(generation)) return autoStatus();
      if (local.score <= 0) {
        autoArmed = false;
        return setAutoState('MANUAL_REQUIRED', { pending: false, armed: false });
      }
      const baseline = readBaseline(auth.user.id);
      if (!baseline) {
        autoArmed = false;
        return setAutoState('MANUAL_REQUIRED', { pending: false, armed: false });
      }

      const firstRow = await readRemote(auth, { signal: autoController.signal });
      const firstRemote = await remoteInfo(firstRow);
      if (!activeAutoRun(generation)) return autoStatus();
      if (!baselineMatchesRemote(baseline, firstRow, firstRemote)) {
        autoArmed = false;
        const priority=trustedPriorityFromRow(firstRow,baseline.syncVersion);
        return setAutoState(priority?'TRUSTED_PRIORITY_AVAILABLE':'CONFLICT', { pending: false, armed: false });
      }
      if (local.fingerprint === baseline.localFingerprint) {
        return setAutoState('ARMED', { pending: false, armed: true });
      }

      const firstObservation = { updatedAt: String(firstRow.updated_at || ''), fingerprint: firstRemote.fingerprint };
      const raceRow = await readRemote(auth, { signal: autoController.signal });
      const raceRemote = await remoteInfo(raceRow);
      const raceObservation = { updatedAt: String(raceRow?.updated_at || ''), fingerprint: String(raceRemote?.fingerprint || '') };
      if (!activeAutoRun(generation)) return autoStatus();
      if (!sameObservation(firstObservation, raceObservation) || !baselineMatchesRemote(baseline, raceRow, raceRemote)) {
        autoArmed = false;
        const priority=trustedPriorityFromRow(raceRow,baseline.syncVersion);
        return setAutoState(priority?'TRUSTED_PRIORITY_AVAILABLE':'RACE_BLOCKED', { pending: false, armed: false });
      }

      const currentLocal=await readLocal();
      if(currentLocal.storeBaseline!==local.storeBaseline)throw new CloudSyncError('RACE_BLOCKED');
      const expectedWriteVersion=remoteWriteState(raceRow).syncVersion;
      const applied = await casWrite(auth, expectedWriteVersion, local.data, { signal: autoController.signal, previousData: raceRow?.data });
      if (applied.status === 'CONFLICT') return pauseAutoForConflict({trustedPriority:trustedPriorityFromCas(applied,expectedWriteVersion)});
      autoPendingVerification = { userId: auth.user.id, localFingerprint: local.fingerprint, syncVersion: applied.syncVersion, updatedAt: applied.updatedAt };
      if (!activeAutoRun(generation)) return autoStatus();

      const verifiedRow = await readRemote(auth, { signal: autoController.signal });
      const verified = await remoteInfo(verifiedRow);
      if (!verified || verified.fingerprint !== local.fingerprint || !matchesAppliedVersion(verifiedRow, applied)) {
        autoArmed = false;
        autoPendingVerification = null;
        return setAutoState('CONFLICT', { pending: false, armed: false });
      }
      const queued = autoTimer !== null;
      await armAutoBackup(auth, verifiedRow, local.fingerprint, queued ? 'WAITING' : 'AUTO_SYNCED');
      if (queued) setAutoState('WAITING', { pending: true, armed: true });
      return autoStatus();
    } catch (error) {
      if (!activeAutoRun(generation) || error?.name === 'AbortError') return autoStatus();
      if (writeFailureCode(error) === 'AUTH_REQUIRED') {
        autoArmed = false;
        return setAutoState('AUTH_REQUIRED', { pending: false, armed: false });
      }
      if (['SERVER_ERROR', 'CAS_RESPONSE_INVALID'].includes(writeFailureCode(error))) {
        autoArmed = false;
        return setAutoState('SERVER_ERROR', { pending: false, armed: false });
      }
      if (error?.code === 'SECRET_BLOCKED') {
        autoArmed = false;
        return setAutoState('SECRET_BLOCKED', { pending: false, armed: false });
      }
      if (isNetworkFailure(error)) {
        autoRetryMode = autoPendingVerification ? 'verify' : 'upload';
        return setAutoState('WAITING_NETWORK', { pending: true, armed: true });
      }
      autoArmed = false;
      return setAutoState('CONFLICT', { pending: false, armed: false });
    } finally {
      autoRunning = false;
      autoController = null;
    }
  }

  async function startAutoBackup() {
    observePrincipal();
    startCloudEvents();
    if (autoStarted) {
      if (autoState.code === 'PRINCIPAL_UNBOUND' && principalId && autoState.userId === principalId) {
        return evaluateAutoStart(autoGeneration);
      }
      return coordinate('start', () => autoStatus());
    }
    clearAutoTimer();
    clearOnlineTimer();
    autoStarted = true;
    autoGeneration += 1;
    ensureAutoListeners();
    setAutoState('CHECKING', { pending: false, armed: false });
    return evaluateAutoStart(autoGeneration);
  }

  function stopAutoBackup() {
    stopCloudEvents();
    syncGeneration += 1;
    discardEditorCommit();
    // Stopping a session does not forget its verified, principal-bound baseline.
    principalId = null;
    requestControllers.forEach(controller => controller.abort());
    requestControllers.clear();
    currentStatus = null;
    syncOrigin = 'USER_LOCAL_EDIT';
    autoStarted = false;
    autoArmed = false;
    autoGeneration += 1;
    clearAutoTimer();
    clearOnlineTimer();
    autoController?.abort();
    autoController = null;
    autoRetryMode = '';
    autoPendingVerification = null;
    temporarySessionBaseline = null;
    billingAllowanceReady = null;
    billingAllowanceCapability = null;
    window.removeEventListener('kushe:data-updated', handleDataUpdated);
    window.removeEventListener('online', handleOnline);
    autoState = { code: 'STOPPED', message: AUTO_STATUS_TEXT.STOPPED, userId: principalId || '', pending: false, armed: false };
    renderAutoState();
    return autoStatus();
  }

  function ensureUi() {
    if (uiBound) return;
    uiBound = true;
    document.getElementById('cloudSyncRefresh')?.addEventListener('click', () => { void inspect(); });
    document.getElementById('cloudSyncRestore')?.addEventListener('click', () => {
      void (currentStatus?.code === 'LOCAL_NEWER'
        ? restoreRemote({ manualToken: MANUAL_RESTORE_TOKEN })
        : restoreRemote());
    });
    document.getElementById('cloudSyncUpload')?.addEventListener('click', () => { void uploadLocal(); });
    document.getElementById('cloudSyncKeepRemote')?.addEventListener('click', () => { void keepTrustedPriorityRemote(); });
    document.getElementById('cloudSyncUseTrusted')?.addEventListener('click', () => { void useTrustedPriorityLocal(); });
    document.getElementById('cloudSyncClose')?.addEventListener('click', close);
    document.getElementById('cloudSyncHeaderClose')?.addEventListener('click', close);
    document.getElementById('cloudSyncBackdrop')?.addEventListener('click', close);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !document.getElementById('cloudSyncModal')?.hidden) close();
    });
  }

  function open() {
    ensureUi();
    const modal = document.getElementById('cloudSyncModal');
    if (!modal) return false;
    modal.hidden = false;
    currentStatus = { code: 'CHECKING', message: '正在檢查本機與雲端資料…', canUpload: false, canRestore: false };
    render(currentStatus);
    void inspect();
    return true;
  }

  function close() {
    if (busy) return false;
    const modal = document.getElementById('cloudSyncModal');
    if (modal) modal.hidden = true;
    return true;
  }

  window.KusheCloudSync = Object.freeze({
    inspect, uploadLocal, restoreRemote, status: publicStatus, open, close,
    startAutoBackup, stopAutoBackup, autoStatus, setSyncOrigin, editorReadiness, decideRemote, safeApplyRemote, reconcileFromCloud,
    deviceSecurityStatus, setDeviceMode, bootstrapTemporarySession, commitTemporarySnapshot, refreshTemporaryFromCloud,
    keepTrustedPriorityRemote, useTrustedPriorityLocal,
    billingAllowanceWriteReadiness, prepareBillingAllowanceWrite
  });
}());
