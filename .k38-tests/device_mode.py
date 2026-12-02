#!/usr/bin/env python3
"""K38 device-mode acceptance: actual UI, CloudSync and Store, synthetic only.

The only transport replacement is fetch for one reserved .invalid origin. It
models the existing read/CAS protocol; no production method is replaced. All
browser profiles and IndexedDB writes are owned disposable loopback fixtures.
"""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import traceback

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k28-tests'))
from playwright.sync_api import sync_playwright
import k28_browser_store as base

SOURCES = ('assets/js/erp-store.js', 'assets/js/cloud-sync.js', 'assets/js/settings.js')
TRUST = 'kushe_erp_device_trust_v1'
LOCK = 'KuSheERP25_Core34_DB:business-persist'

MOUNT = r'''({data,trusted}) => {
  const copy=x=>JSON.parse(JSON.stringify(x));
  const portable=copy(data);
  delete portable.meta.receiptCommitVersion;delete portable.meta.localCommitToken;
  delete portable.localCommitToken;delete portable.recoveryMarker;delete portable.transactionJournal;
  localStorage.setItem('kushe_erp_device_trust_v1',JSON.stringify({schema:'kushe-device-trust-v1',version:1,mode:trusted?'trusted':'temporary',userId:'SYN-K28-OWNER',updatedAt:'2026-12-02T00:00:00.000Z'}));
  document.body.insertAdjacentHTML('beforeend','<main id="appShell"><div id="settingsApp"></div></main>');
  window.KUSHE_PHASE1_CONFIG={supabaseUrl:'https://synthetic-k38.invalid',supabasePublishableKey:'SYN-NOT-A-KEY'};
  window.__k38Toasts=[];window.__k38Events=[];
  window.KushePhase1={toast:message=>__k38Toasts.push(String(message)),navigate(){}};
  window.KusheKpi={register(){}};window.KusheIcons={render(){}};
  window.addEventListener('kushe:data-updated',event=>__k38Events.push({...event.detail}));
  window.__k38Remote={data:portable,sync_version:7,updated_at:'2026-12-02T00:00:00.000Z',last_writer_mode:'trusted',last_base_sync_version:6};
  window.__k38Requests=[];window.__k38Behavior='normal';window.__k38ReadCount=0;
  window.fetch=async(url,options={})=>{
    if(!String(url).startsWith('https://synthetic-k38.invalid/rest/v1/'))throw Error('SYN_K38_UNEXPECTED_FETCH');
    const method=options.method||'GET',path=new URL(url).pathname,body=options.body?JSON.parse(options.body):null;
    __k38Requests.push({method,path,body});
    if(__k38Behavior==='offline')throw new TypeError('SYN_K38_NETWORK_UNAVAILABLE');
    const respond=value=>new Response(JSON.stringify(value),{status:200,headers:{'Content-Type':'application/json'}});
    if(method==='GET'&&path==='/rest/v1/erp_states'){
      __k38ReadCount++;
      if(__k38Behavior==='hold-read'&&__k38ReadCount===1){window.__k38ReadHeld=true;await new Promise(resolve=>{window.__k38ReleaseRead=resolve})}
      if(__k38Behavior==='race'&&__k38ReadCount===2){__k38Remote.sync_version++;__k38Remote.updated_at='2026-12-02T00:01:00.000Z'}
      return respond([copy(__k38Remote)]);
    }
    if(method==='POST'&&path==='/rest/v1/rpc/erp_state_cas_write_v2'){
      if(body.expected_sync_version!==__k38Remote.sync_version||__k38Behavior==='conflict')return respond([{status:'CONFLICT',...copy(__k38Remote)}]);
      __k38Remote={data:copy(body.new_data),sync_version:__k38Remote.sync_version+1,updated_at:'2026-12-02T00:02:00.000Z',last_writer_mode:body.writer_mode,last_base_sync_version:body.expected_sync_version};
      return respond([{status:'APPLIED',sync_version:__k38Remote.sync_version,updated_at:__k38Remote.updated_at,last_writer_mode:__k38Remote.last_writer_mode,last_base_sync_version:__k38Remote.last_base_sync_version}]);
    }
    throw Error('SYN_K38_UNEXPECTED_CLOUD_PROTOCOL');
  };
}'''


class Report(base.Report):
    def __init__(self, output):
        super().__init__(output)
        self.data.update(schema='k38-device-mode-acceptance-v1',
                         productionDataTouched=False, realAuthenticationTested=False,
                         transport='Synthetic read/CAS responses for reserved .invalid origin; actual Store and CloudSync methods')


def mount(page, server, data, trusted=True, activate=True):
    page.evaluate(MOUNT, {'data': data, 'trusted': trusted})
    for source in SOURCES[1:]:
        page.add_script_tag(url=server.origin + '/' + source)
    if activate:
        page.evaluate('()=>KusheSettings.activate()')
    page.on('dialog', lambda dialog: dialog.accept())


def prepare(browser, server, report, name, legacy_setting=False):
    context = browser.new_context(service_workers='block')
    if legacy_setting:
        base.restrict(context,server,report,name);page=base.open_page(context,server)
        data=base.fixture('partial');data['settings']['username']='SYN-K38-DUMMY-LEGACY-FIELD'
        report.check(name+': seed owned synthetic profile only',page.evaluate('x=>__k28Seed(x)',data))
        page.add_script_tag(url=server.origin+'/'+SOURCES[0])
        report.check(name+': actual Store loads legacy-shaped synthetic settings',base.call(page,'load')['ok'])
        report.check(name+': synthetic committed baseline ready',base.call(page,'saveCustomer',{'name':base.CUSTOMER,'note':'SYN-K38 fixture'},base.CUSTOMER)['ok'])
        before=base.raw(page)
    else:
        page, before = base.boot(context, server, report, name)
    mount(page, server, base.public(page))
    report.check(name + ': actual modules start trusted and durable',
                 page.evaluate('()=>KusheCloudSync.deviceSecurityStatus().trusted && !KuSheERPStore.isEphemeralMode()'))
    report.check(name + ': mounting UI changes no business layers', base.raw(page) == before)
    return context, page, before


def click_mode(page):
    page.evaluate('()=>{window.__k38Toasts=[]}')
    page.locator('#settingsDeviceTrust').click()


def wait_mode(page):
    page.wait_for_function('()=>__k38Toasts.length>0 && !document.querySelector("#settingsDeviceTrust").disabled')


def assert_temporary(page, report, name, before):
    report.check(name + ': displayed mode and actual Store both temporary',
                 page.evaluate('()=>!KusheCloudSync.deviceSecurityStatus().trusted && KuSheERPStore.isEphemeralMode()'))
    report.check(name + ': original durable snapshot, journal, mirrors and tokens unchanged', base.raw(page) == before)
    report.check(name + ': no business update or CAS was emitted by switching mode',
                 page.evaluate('()=>__k38Events.length===0 && __k38Requests.every(x=>x.method==="GET")'))
    report.check(name + ': UI states cloud save, no new local cache and retained old cache',
                 page.evaluate('()=>{const t=document.querySelector("#settingsApp").innerText;return t.includes("不寫入本機帳務快取")&&t.includes("儲存須連線")&&t.includes("本機資料會保留")}'))
    memory = base.public(page)
    report.check(name + ': all business collections and settings preserved through mode change',
                 all(memory.get(k) == value for k, value in before['idb']['main'].items() if k != 'meta'))
    report.check(name + ': protected shell is usable again', page.evaluate('()=>!document.querySelector("#appShell").inert'))


def normal_and_cloud_failure(browser, server, report):
    name = 'revoke-real-settings-then-new-cloud-only-save'
    context, page, before = prepare(browser, server, report, name)
    try:
        click_mode(page);wait_mode(page)
        assert_temporary(page, report, name, before)
        value = 'SYN-K38-NEW-AFTER-REVOCATION'
        page.locator('[data-settings-field="phone"]').fill(value)
        page.locator('#settingsSave').click()
        page.wait_for_function('v=>KuSheERPStore.getState().settings.phone===v && !document.querySelector("#settingsSave").disabled', arg=value)
        report.check(name + ': real settings saved new value in memory and synthetic cloud',
                     page.evaluate('v=>KuSheERPStore.getState().settings.phone===v && __k38Remote.data.settings.phone===v', value))
        report.check(name + ': post-revocation save keeps every original durable layer unchanged', base.raw(page) == before)
        report.check(name + ': only one temporary CAS and one verified temporary event',
                     page.evaluate('()=>{const p=__k38Requests.filter(x=>x.method==="POST");return p.length===1&&p[0].body.writer_mode==="temporary"&&__k38Events.length===1&&__k38Events[0].syncOrigin==="TEMPORARY_CLOUD_COMMIT"&&KuSheERPStore.getLastStoreTransactionResult().ephemeral===true}'))
        saved_memory = base.public(page)
        page.evaluate('()=>{__k38Behavior="offline";__k38Toasts=[]}')
        page.locator('[data-settings-field="phone"]').fill('SYN-K38-UNSAVED-NETWORK-FAILURE')
        page.locator('#settingsSave').click()
        page.wait_for_function('()=>__k38Toasts.length>0 && !document.querySelector("#settingsSave").disabled')
        report.check(name + ': failed cloud save never falls back to durable storage', base.raw(page) == before and base.public(page) == saved_memory)
        report.check(name + ': failed save retains entered form for retry',
                     page.locator('[data-settings-field="phone"]').input_value() == 'SYN-K38-UNSAVED-NETWORK-FAILURE')
        report.save(name + '.json', {'before': before, 'after': base.raw(page), 'memory': base.public(page),
                    'requests': page.evaluate('()=>__k38Requests'), 'events': page.evaluate('()=>__k38Events')})
        report.case(name)
    finally:
        context.close()


def blocked_transition(browser, server, report, kind):
    name = 'revoke-blocked-' + kind
    context, page, before = prepare(browser, server, report, name,legacy_setting=kind=='legacy-setting')
    try:
        trust_before = page.evaluate('()=>localStorage.getItem("kushe_erp_device_trust_v1")')
        memory_before = base.public(page)
        if kind == 'dirty-editor':
            page.locator('[data-settings-field="phone"]').fill('SYN-K38-UNSAVED-DRAFT')
        elif kind == 'unsynced':
            page.evaluate('()=>{__k38Remote.data.settings.phone="SYN-K38-DIFFERENT-REMOTE"}')
        elif kind in ('offline', 'race'):
            page.evaluate('kind=>{__k38Behavior=kind}', kind)
        click_mode(page);wait_mode(page)
        report.check(name + ': blocked change preserves exact trust record', page.evaluate('()=>localStorage.getItem("kushe_erp_device_trust_v1")') == trust_before)
        report.check(name + ': original memory and durable business layers unchanged', base.raw(page) == before and base.public(page) == memory_before)
        report.check(name + ': remains trusted durable and UI reenabled', page.evaluate('()=>KusheCloudSync.deviceSecurityStatus().trusted&&!KuSheERPStore.isEphemeralMode()&&!document.querySelector("#appShell").inert'))
        report.check(name + ': validation never writes cloud data', page.evaluate('()=>__k38Requests.every(x=>x.method==="GET")'))
        report.check(name + ': no business update event', page.evaluate('()=>__k38Events.length===0'))
        if kind == 'dirty-editor':
            report.check(name + ': unsaved form preserved with explanatory message',
                         page.locator('[data-settings-field="phone"]').input_value() == 'SYN-K38-UNSAVED-DRAFT'
                         and page.evaluate('()=>__k38Toasts.some(x=>x.includes("未儲存"))'))
        if kind == 'legacy-setting':
            report.check(name + ': legacy-shaped field remains untouched and review is explicit',
                         page.evaluate('()=>__k38Toasts.some(x=>x.includes("安全設定核對"))'))
            report.check(name + ': legacy setting is never sent to cloud',page.evaluate('()=>__k38Requests.length===0'))
        report.save(name + '.json', {'toasts': page.evaluate('()=>__k38Toasts'), 'requests': page.evaluate('()=>__k38Requests')})
        report.case(name)
    finally:
        context.close()


def pending_writer(browser, server, report, queued=False):
    name = 'revoke-refuses-' + ('queued-writers' if queued else 'in-flight-writer')
    context, page, before = prepare(browser, server, report, name)
    try:
        trust_before = page.evaluate('()=>localStorage.getItem("kushe_erp_device_trust_v1")')
        if queued:
            page.evaluate('lock=>{window.__k38Blocker=navigator.locks.request(lock,async()=>{window.__k38LockHeld=true;await new Promise(resolve=>{window.__k38ReleaseLock=resolve})})}', LOCK)
            page.wait_for_function('()=>window.__k38LockHeld')
            page.evaluate('''()=>{window.__k38PendingWrites=Promise.all([
              __k28Call({name:'saveSystemSettings',args:[{...KuSheERPStore.getState().settings,phone:'SYN-K38-QUEUED-ONE'}]}),
              __k28Call({name:'saveSystemSettings',args:[{...KuSheERPStore.getState().settings,phone:'SYN-K38-QUEUED-TWO'}]})]);}''')
        else:
            page.evaluate('''()=>{
              const original=navigator.storage.estimate.bind(navigator.storage);
              navigator.storage.estimate=()=>{window.__k38EstimateHeld=true;return new Promise(resolve=>{window.__k38ReleaseEstimate=()=>{navigator.storage.estimate=original;original().then(resolve)}})};
              window.__k38PendingWrites=Promise.all([__k28Call({name:'saveSystemSettings',args:[{...KuSheERPStore.getState().settings,phone:'SYN-K38-IN-FLIGHT'}]})]).then(results=>{window.__k38EarlyResults=results;return results});
            }''')
            page.wait_for_function('()=>window.__k38EstimateHeld || window.__k38EarlyResults')
            report.check(name + ': valid writer reaches the intended precommit capacity hold', page.evaluate('()=>Boolean(window.__k38EstimateHeld)'), page.evaluate('()=>window.__k38EarlyResults||null'))
        click_mode(page);wait_mode(page)
        report.check(name + ': cancellation refuses pending commits and retains trust', page.evaluate('()=>localStorage.getItem("kushe_erp_device_trust_v1")') == trust_before)
        report.check(name + ': no business layers changed while original write is held', base.raw(page) == before)
        report.check(name + ': busy message accurately reports no mode switch', page.evaluate('()=>__k38Toasts.some(x=>x.includes("尚未切換"))&&KusheCloudSync.deviceSecurityStatus().trusted&&!KuSheERPStore.isEphemeralMode()'))
        if queued:
            page.evaluate('()=>__k38ReleaseLock()')
        else:
            page.evaluate('()=>__k38ReleaseEstimate()')
        result = page.evaluate('()=>__k38PendingWrites')
        report.check(name + ': already requested synthetic writes complete without loss', all(x['ok'] for x in result), result)
        expected = 'SYN-K38-QUEUED-TWO' if queued else 'SYN-K38-IN-FLIGHT'
        report.check(name + ': only the original pending operation sets the resulting value', base.public(page)['settings']['phone'] == expected and base.raw(page)['idb']['main']['settings']['phone'] == expected)
        report.case(name)
    finally:
        context.close()


def transition_fence(browser, server, report, auth_change=False):
    name = 'transition-' + ('rejects-principal-change' if auth_change else 'blocks-racing-writer')
    context, page, before = prepare(browser, server, report, name)
    try:
        trust_before = page.evaluate('()=>localStorage.getItem("kushe_erp_device_trust_v1")')
        page.evaluate('()=>{__k38Behavior="hold-read"}')
        click_mode(page)
        page.wait_for_function('()=>window.__k38ReadHeld')
        result = base.call(page, 'saveSystemSettings', {**base.public(page)['settings'], 'phone': 'SYN-K38-MUST-NOT-COMMIT'})
        report.check(name + ': fence rejects writer while cloud verification awaits', not result['ok'] and result['error']['code'] == 'DEVICE_MODE_BUSY', result)
        report.check(name + ': pending transition does not alter mode or business layers', base.raw(page) == before and page.evaluate('()=>localStorage.getItem("kushe_erp_device_trust_v1")') == trust_before)
        if auth_change:
            page.evaluate('()=>{__k28Auth.principal="SYN-K38-OTHER-USER"}')
        page.evaluate('()=>{__k38Behavior="normal";__k38ReleaseRead()}')
        wait_mode(page)
        if auth_change:
            report.check(name + ': late verification cannot change another session mode', page.evaluate('()=>localStorage.getItem("kushe_erp_device_trust_v1")') == trust_before and base.raw(page) == before)
        else:
            assert_temporary(page, report, name, before)
        report.case(name)
    finally:
        context.close()


def fresh_controls(browser, server, report, temporary=False):
    name = 'fresh-' + ('temporary-cloud-only-control' if temporary else 'trusted-durable-control')
    context, page, before = prepare(browser, server, report, name)
    try:
        if temporary:
            data = base.public(page)
            page.close();page = base.open_page(context, server)
            page.add_script_tag(url=server.origin + '/' + SOURCES[0])
            mount(page, server, data, trusted=False, activate=False)
            report.check(name + ': fresh temporary page has not loaded existing local business cache', base.public(page) is None)
            page.evaluate('()=>KusheCloudSync.bootstrapTemporarySession()')
            page.evaluate('()=>KusheSettings.activate()')
            report.check(name + ': normal temporary bootstrap keeps durable cache identical', base.raw(page) == before and page.evaluate('()=>KuSheERPStore.isEphemeralMode()'))
        value = 'SYN-K38-CONTROL-' + ('TEMPORARY' if temporary else 'TRUSTED')
        page.locator('[data-settings-field="phone"]').fill(value)
        page.locator('#settingsSave').click()
        page.wait_for_function('v=>KuSheERPStore.getState().settings.phone===v&&!document.querySelector("#settingsSave").disabled', arg=value)
        after = base.raw(page)
        if temporary:
            report.check(name + ': normal temporary save remains cloud-only', after == before and page.evaluate('v=>__k38Remote.data.settings.phone===v', value))
        else:
            report.check(name + ': trusted save still commits durable primary and emergency mirror', after['idb']['main']['settings']['phone'] == value and json.loads(after['local'][base.EMERGENCY])['settings']['phone'] == value)
            report.check(name + ': trusted commit retains original journal guarantee', after['idb'][base.JOURNAL]['phase'] == 'COMMIT_VERIFIED' and after['idb'][base.JOURNAL]['operationType'] == 'saveSystemSettings')
        report.check(name + ': all unrelated financial collections remain identical', all(base.public(page).get(k) == v for k,v in before['idb']['main'].items() if k not in ('settings','meta','audit')))
        report.case(name)
    finally:
        context.close()


def stale_trust_control(browser, server, report, missing=False):
    name = 'page-without-device-trust-cannot-write-durably' if missing else 'stale-page-cannot-write-after-other-tab-revokes-trust'
    context, page, before = prepare(browser, server, report, name)
    try:
        memory_before = base.public(page)
        if missing:
            page.evaluate('()=>localStorage.removeItem("kushe_erp_device_trust_v1")')
        else:
            page.evaluate('()=>{const k="kushe_erp_device_trust_v1",v=JSON.parse(localStorage.getItem(k));v.mode="temporary";localStorage.setItem(k,JSON.stringify(v))}')
        result = base.call(page, 'saveSystemSettings', {**base.public(page)['settings'], 'phone':'SYN-K38-STALE-TAB'})
        report.check(name + ': stale non-ephemeral session refuses durable fallback', not result['ok'] and result['error']['code'] == 'EPHEMERAL_SESSION_NOT_READY', result)
        report.check(name + ': rejected write changes no memory or durable business layer', base.raw(page) == before and base.public(page) == memory_before)
        report.case(name)
    finally:
        context.close()


def failed_temporary_promotion(browser, server, report):
    name = 'failed-temporary-promotion-keeps-cloud-save-baseline'
    context, page, before = prepare(browser, server, report, name)
    try:
        click_mode(page);wait_mode(page)
        assert_temporary(page, report, name, before)
        page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
        trust_before = page.evaluate('()=>localStorage.getItem("kushe_erp_device_trust_v1")')
        page.evaluate('()=>{window.__k38PromotionAuthChecks=0;KusheAuthGate.requireAuth=async()=>{__k38PromotionAuthChecks++;return false}}')
        click_mode(page);wait_mode(page)
        report.check(name + ': failed promotion reaches actual post-stop authentication check', page.evaluate('()=>__k38PromotionAuthChecks>0'))
        report.check(name + ': failed promotion retains exact temporary mode and all durable data',
                     page.evaluate('()=>localStorage.getItem("kushe_erp_device_trust_v1")') == trust_before
                     and base.raw(page) == before and page.evaluate('()=>KuSheERPStore.isEphemeralMode()'))
        page.evaluate('()=>{KusheAuthGate.requireAuth=async()=>true;__k38Toasts=[]}')
        value = 'SYN-K38-CLOUD-SAVE-AFTER-FAILED-PROMOTION'
        page.locator('[data-settings-field="phone"]').fill(value)
        page.locator('#settingsSave').click()
        page.wait_for_function('v=>KuSheERPStore.getState().settings.phone===v&&!document.querySelector("#settingsSave").disabled', arg=value)
        report.check(name + ': prior temporary baseline still supports verified cloud-only save',
                     page.evaluate('v=>__k38Remote.data.settings.phone===v&&KuSheERPStore.getLastStoreTransactionResult().ephemeral===true', value)
                     and base.raw(page) == before)
        report.case(name)
    finally:
        context.close()


def late_mode_guard(browser, server, report, kind):
    name = 'late-mode-guard-' + kind + '-has-no-persistence'
    context, page, before = prepare(browser, server, report, name)
    try:
        memory_before = base.public(page)
        page.evaluate('''()=>{
          window.__k38DurableMutations=[];
          for(const method of ['put','delete']){
            const original=IDBObjectStore.prototype[method];
            IDBObjectStore.prototype[method]=function(...args){__k38DurableMutations.push({layer:'idb',method,key:method==='put'?args[1]:args[0]});return original.apply(this,args)};
          }
          for(const method of ['setItem','removeItem']){
            const original=Storage.prototype[method];
            Storage.prototype[method]=function(...args){if(String(args[0])!=='kushe_erp_device_trust_v1')__k38DurableMutations.push({layer:'storage',method,key:String(args[0])});return original.apply(this,args)};
          }
        }''')
        if kind == 'queued-trust-revoked':
            page.evaluate('lock=>{window.__k38Blocker=navigator.locks.request(lock,async()=>{window.__k38LockHeld=true;await new Promise(resolve=>{window.__k38ReleaseLock=resolve})})}', LOCK)
            page.wait_for_function('()=>window.__k38LockHeld')
            page.evaluate('''()=>{window.__k38PendingWrites=Promise.all([
              __k28Call({name:'saveSystemSettings',args:[{...KuSheERPStore.getState().settings,phone:'SYN-K38-LATE-QUEUED-ONE'}]}),
              __k28Call({name:'saveSystemSettings',args:[{...KuSheERPStore.getState().settings,phone:'SYN-K38-LATE-QUEUED-TWO'}]})]);}''')
        else:
            page.evaluate('''()=>{
              const original=navigator.storage.estimate.bind(navigator.storage);
              navigator.storage.estimate=()=>{window.__k38EstimateHeld=true;return new Promise(resolve=>{window.__k38ReleaseEstimate=()=>{navigator.storage.estimate=original;original().then(resolve)}})};
              window.__k38PendingWrites=Promise.all([__k28Call({name:'saveSystemSettings',args:[{...KuSheERPStore.getState().settings,phone:'SYN-K38-LATE-MUST-NOT-COMMIT'}]})]).then(results=>{window.__k38EarlyResults=results;return results});
            }''')
            page.wait_for_function('()=>window.__k38EstimateHeld || window.__k38EarlyResults')
            report.check(name + ': valid writer reaches the intended precommit capacity hold', page.evaluate('()=>Boolean(window.__k38EstimateHeld)'), page.evaluate('()=>window.__k38EarlyResults||null'))
        if kind == 'principal-changed':
            page.evaluate('()=>{__k28Auth.principal="SYN-K38-OTHER-PRINCIPAL"}')
            expected_code = 'DEVICE_MODE_CHANGED'
        else:
            page.evaluate('()=>{const k="kushe_erp_device_trust_v1",v=JSON.parse(localStorage.getItem(k));v.mode="temporary";localStorage.setItem(k,JSON.stringify(v))}')
            expected_code = 'EPHEMERAL_SESSION_NOT_READY'
        page.evaluate('()=>{if(window.__k38ReleaseEstimate)__k38ReleaseEstimate();else __k38ReleaseLock()}')
        results = page.evaluate('()=>__k38PendingWrites')
        report.check(name + ': late mode guard refuses each original write',
                     all(not x['ok'] and x['error']['code'] == expected_code and x['error']['transactionStatus'] == 'REJECTED' for x in results), results)
        report.check(name + ': memory and every durable layer remain byte-equivalent', base.raw(page) == before and base.public(page) == memory_before)
        mutations = page.evaluate('()=>__k38DurableMutations')
        report.check(name + ': no primary, journal, mirror, token or recovery write occurs', not mutations, mutations)
        report.check(name + ': no business event or cloud write occurs', page.evaluate('()=>__k38Events.length===0&&__k38Requests.every(x=>x.method==="GET")'))
        report.save(name + '.json', {'results':results,'durableMutationCalls':mutations})
        report.case(name)
    finally:
        context.close()


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output',type=Path,required=True);args=parser.parse_args()
    report=Report(args.output)
    report.data['sourceSha256']={name:hashlib.sha256((ROOT/name).read_bytes()).hexdigest() for name in SOURCES}
    try:
        with base.Server((ROOT/SOURCES[0]).read_bytes(),ROOT,extra=list(SOURCES[1:])) as server, sync_playwright() as runtime:
            browser=runtime.chromium.launch(headless=True)
            try:
                normal_and_cloud_failure(browser,server,report)
                for kind in ('dirty-editor','unsynced','offline','race','legacy-setting'):
                    blocked_transition(browser,server,report,kind)
                pending_writer(browser,server,report)
                pending_writer(browser,server,report,queued=True)
                transition_fence(browser,server,report)
                transition_fence(browser,server,report,auth_change=True)
                fresh_controls(browser,server,report)
                fresh_controls(browser,server,report,temporary=True)
                stale_trust_control(browser,server,report)
                stale_trust_control(browser,server,report,missing=True)
                failed_temporary_promotion(browser,server,report)
                for kind in ('trust-revoked','principal-changed','queued-trust-revoked'):
                    late_mode_guard(browser,server,report,kind)
            finally:
                browser.close()
        report.check('all actual network requests stay on owned loopback',not report.data['externalRequests'])
        report.check('no uncaught browser errors',not report.data['pageErrors'])
        report.data['status']='PASS'
    except Exception:
        report.data['status']='FAIL';report.data['failures'].append(traceback.format_exc())
    finally:
        report.flush()
    print(json.dumps({k:report.data[k] for k in ('status','passCount','failCount')},ensure_ascii=False))
    return 0 if report.data['status']=='PASS' else 1


if __name__=='__main__':
    raise SystemExit(main())
