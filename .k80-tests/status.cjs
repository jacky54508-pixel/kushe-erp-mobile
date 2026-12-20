'use strict';
// The actual modules, synthetic in-memory store and a GET-only response stub.
// No service credentials, production bootstrap, persistence or real network.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto').webcrypto;
const source = path => readFileSync(path, 'utf8');
const page = source('index.html');
const sync = source('assets/js/cloud-sync.js');
const display = source('assets/js/sync-status-k80.js');
const settings = source('assets/js/settings.js');
const fixed = Date.parse('2026-12-20T16:01:02Z');

for (const asset of ['js/cloud-sync.js','js/sync-status-k80.js','js/settings.js','css/sync-status-k80.css']) {
  assert.equal(page.split('assets/' + asset + '?v=k80-sync-20261220-1"').length, 2);
}
assert(page.indexOf('js/sync-status-k80.js') < page.indexOf('js/cloud-sync.js'));
assert.doesNotMatch(display, /\b(innerHTML|fetch|XMLHttpRequest|sendBeacon|indexedDB|localStorage|sessionStorage|setItem|removeItem|KusheAuthGate|KuSheERPStore|Date\.now)\b/);
assert.match(settings, /link\.click\(\)[\s\S]+已送出 JSON 備份下載，請在瀏覽器下載清單確認檔案/);
assert(!settings.includes('安全 JSON 備份已建立'));

function fixture(temporary) {
  const ids = Array.from((page + settings).matchAll(/id="((?:cloudSync|settingsSync)\w+)"/g), m => m[1]);
  assert.equal(ids.length, new Set(ids).size);
  const dom = Object.fromEntries(ids.map(id => [id, {dataset:{}, textContent:'', addEventListener(){}}]));
  dom.appShell = {hidden:false, inert:false};
  const listeners = new Map();
  const fire = type => (listeners.get(type) || []).forEach(fn => fn({type, detail:{syncOrigin:'REMOTE_APPLY'}}));
  const time = '2026-11-03T04:05:06Z';
  const storage = new Map([['kushe_erp_device_trust_v1', JSON.stringify({
    schema:'kushe-device-trust-v1', version:1, mode:temporary?'temporary':'trusted', userId:'A', updatedAt:time
  })]]);
  const reads = [], writes = [];
  const env = vm.createContext({
    Date:class extends Date { static now() { return fixed; } },
    crypto, AbortController, TextEncoder, URL, navigator:{onLine:true},
    document:{visibilityState:'hidden', getElementById:id=>dom[id]||null, querySelectorAll:()=>[],
      addEventListener(){}, removeEventListener(){}},
    addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type)||[]),fn]); },
    removeEventListener(){}, setTimeout:()=>1, clearTimeout(){},
    KUSHE_PHASE1_CONFIG:{supabaseUrl:'https://fixture.invalid',supabasePublishableKey:'test-only'},
    localStorage:{
      getItem:key=>storage.get(key)??null,
      setItem(key,value) { writes.push(key); storage.set(key,value); },
      removeItem(key) { writes.push(key); storage.delete(key); }
    },
    temporary, time, reads
  });
  env.window = env;
  vm.runInContext(`
    var user='A', loggedIn=true, response='ok', beforeRead=null;
    var data={settings:{},meta:{updatedAt:time},customers:[{id:'SYN'}]};
    var KusheAuthGate={requireAuth:async()=>loggedIn,session:()=>loggedIn?{access_token:'fake'}:null,
      user:()=>({id:user,email:user+'@example.invalid'})};
    var KuSheERPStore={
      isEphemeralMode:()=>temporary,loadEphemeralSnapshot:async()=>{},
      readCommittedSnapshot:async()=>({data,baseline:7}),
      remoteApplyReadiness:async()=>({safe:true,data,baseline:7})
    };
    var fetch=async (url,options)=>{
      reads.push([url,options.method,options.body]);
      if (beforeRead) beforeRead();
      if (response==='error') throw new TypeError('offline');
      return {ok:true,status:200,json:async()=>response==='empty'?[]:[
        {data,updated_at:time,sync_version:1,last_writer_mode:'trusted',last_base_sync_version:null}
      ]};
    };
  `,env);
  vm.runInContext(display,env);
  vm.runInContext(sync,env);
  return {env, fire, reads, writes, dom, value:id=>String(dom['cloudSync'+id].textContent)};
}

async function check(temporary) {
  const {env,fire,reads,writes,dom,value} = fixture(temporary);
  const api=env.KusheCloudSync, ui=env.KusheSyncStatusK80;
  const off = () => {
    assert.doesNotMatch(value('State'),/SYNCED/);
    assert.equal(value('CheckedAt'),'—');
    assert.notEqual(dom.cloudSyncSummary.dataset.status,'matched');
  };
  const matched = () => {
    assert.match(value('State'),/已同步 SYNCED/);
    assert.equal(value('CheckedAt'),'2026/12/21 00:01:02');
    assert.equal(dom.cloudSyncSummary.dataset.status,'matched');
  };
  assert.equal((await api.inspect()).code,'SYNCED');
  off(); // STOPPED must never be silently promoted by the presentation.
  if (temporary) {
    // bootstrap also launches one asynchronous STARTUP comparison. Wait for
    // that GET before measuring the explicit inspection in isolation.
    let resolve;
    const promise=new Promise(done=>{resolve=done;});
    env.beforeRead=()=>{ if (reads.length===4) resolve(); };
    await api.bootstrapTemporarySession();
    let timer;
    const limit=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('startup GET missing')),2000);});
    try { await Promise.race([promise,limit]); } finally {clearTimeout(timer);}
    env.beforeRead=null;
  } else await api.startAutoBackup();
  const autoCode = temporary?'DEVICE_TRUST_REQUIRED':'ARMED';
  assert.equal(api.autoStatus().code,autoCode);
  off();
  const originalWrites = writes.slice(), callCount=reads.length;
  const raw=await api.inspect();
  matched();
  assert.equal(raw.code,'SYNCED');
  assert(!('checkedAt' in raw));
  assert.equal(raw.localUpdatedAt,env.time);
  assert.equal(value('LocalScore'),'1');
  assert.equal(value('RemoteScore'),'1');
  assert.equal(value('Email'),'A@example.invalid');
  assert.equal(value('AutoState'),dom.settingsSyncAutoState.textContent);
  assert.match(value('BackupState'),temporary?/不提供 JSON/:/手動下載 JSON/);
  assert.equal(reads.length,callCount+1);
  assert.equal(dom.cloudSyncUpload.disabled,true);
  assert.equal(dom.cloudSyncRestore.disabled,true);
  fire('kushe:data-updated'); off();
  assert.equal(value('LocalScore'),'—');
  assert.equal(value('RemoteScore'),'—');
  await api.inspect(); matched();
  env.navigator.onLine=false; fire('offline'); off();
  env.navigator.onLine=true; fire('online'); off();
  env.beforeRead=()=>fire('kushe:data-updated');
  await api.inspect(); off();
  env.beforeRead=null; await api.inspect(); matched();
  fire('kushe:device-trust-changed'); off();
  env.response='error'; await api.inspect(); off();
  assert.equal(value('RemoteTime'),'—');
  assert.equal(value('RemoteScore'),'—');
  assert.equal(value('LocalScore'),'—');
  env.response='empty'; await api.inspect(); off();
  assert.equal(api.status().code,'REMOTE_EMPTY');
  assert.equal(value('RemoteTime'),'尚無資料');
  assert.equal(value('RemoteScore'),'0');
  assert.equal(dom.cloudSyncUpload.disabled, temporary);
  env.response='ok'; env.data.customers=[];
  await api.inspect(); matched();
  assert.equal(value('LocalScore'),'0');
  assert.equal(value('RemoteScore'),'0');

  const props={mode:temporary?'temporary':'trusted',autoCode,code:'SYNCED',checkedAt:fixed,hasLocal:true,hasRemote:true};
  for (const patch of [{busy:true},{pending:true},{checkedAt:null},{checkedAt:NaN},{checkedAt:0},
    {mode:'unknown'},{hasLocal:false},{hasRemote:false},{offline:true},
    ...['CONFLICT','AUTH_REQUIRED','RACE_BLOCKED','CHECKING','WAITING','SYNCING','WAITING_NETWORK',
      'SECRET_BLOCKED','TRUSTED_PRIORITY_AVAILABLE','MANUAL_REQUIRED','SERVER_ERROR','STOPPED','PRINCIPAL_UNBOUND']
      .map(autoCode=>({autoCode}))]) {
    ui.paint({...props,...patch}); off();
  }
  for (const code of ['RESTORE_HANDOFF_BLOCKED','RESTORE_CRITICAL_FAILURE','RESTORE_CANCELLED',
    'RESTORE_VERIFY_FAILED','LOCAL_NEWER','REMOTE_NEWER','TRUSTED_PRIORITY_AVAILABLE','AUTH_CHANGED']) {
    ui.paint({...props,code,backupReady:true,message:'synthetic warning'});
    off(); assert.equal(value('Message'),'synthetic warning');
    if (code==='RESTORE_CANCELLED') assert.equal(value('State'),'已取消還原');
    if (code==='LOCAL_NEWER') assert.equal(value('State'),'等待確認還原');
  }
  assert.equal(ui.deviceMode(true,true),'unknown');
  assert.equal(ui.deviceMode(false,false),'unknown');
  assert.equal(ui.deviceMode(true,undefined),'unknown');
  await api.inspect(); matched();
  ui.paint({...props,code:'TEMPORARY_CLOUD_ONLY'});
  off(); assert.equal(value('Email'),'—');
  assert.equal(value('LocalScore'),'—');
  await api.inspect(); matched();
  env.KusheSyncStatusK80=undefined;
  await api.inspect(); off();
  env.KusheSyncStatusK80=ui;
  await api.inspect(); matched();
  assert.equal(api.autoStatus().code,autoCode);
  env.user='B';
  env.response='error'; await api.inspect(); off();
  assert.equal(value('Email'),'—');
  env.loggedIn=false; api.stopAutoBackup(); off();
  assert.equal(value('Email'),'—');
  assert.deepEqual(writes,originalWrites);
  assert(reads.every(([url,method,body])=>url.startsWith('https://fixture.invalid/rest/v1/erp_states?') && method==='GET' && body===undefined));
  console.log('PASS K80',props.mode,'actual inspector, invalidation, recovery messages, session isolation, GET-only synthetic fixtures');
}
check(true).then(()=>check(false)).catch(error=>{console.error(error);process.exitCode=1;});
