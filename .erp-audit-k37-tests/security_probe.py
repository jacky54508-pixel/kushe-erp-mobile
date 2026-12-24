#!/usr/bin/env python3
"""Characterize trust revocation using actual settings, CloudSync and Store.

All writes target an owned, fresh loopback browser profile with K28 synthetic
data. No application source, production origin, credential or DB is modified.
PASS means the observed finding was reproduced, not that the behavior is safe.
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


class Report(base.Report):
    def __init__(self, output):
        super().__init__(output)
        self.data.update(schema='erp-audit-k37-device-mode-browser-probe-v1',
                         findings=[], productionDataTouched=False,
                         realAuthenticationTested=False,
                         interpretation='PASS verifies reproducibility of a defect using synthetic data')


def probe(browser, server, report):
    name = 'trusted-to-temporary-new-write-stays-durable'
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    try:
        page, normalized = base.boot(context, server, report, name)
        # K28 seeds a minimal trust record sufficient for Store. Add the real
        # CloudSync record's timestamp, before loading exact CloudSync source.
        page.evaluate('''() => {
          const key='kushe_erp_device_trust_v1', value=JSON.parse(localStorage.getItem(key));
          value.updatedAt='2026-12-02T00:00:00.000Z';localStorage.setItem(key,JSON.stringify(value));
          document.body.insertAdjacentHTML('beforeend','<main id="appShell"><div id="settingsApp"></div></main>');
          window.KUSHE_PHASE1_CONFIG={supabaseUrl:'https://synthetic-audit.invalid',supabasePublishableKey:'SYN-NOT-A-KEY'};
          window.__auditToasts=[];window.__auditEvents=[];
          window.KushePhase1={toast:message=>__auditToasts.push(String(message)),navigate(){}};
          window.KusheKpi={register(){}};window.KusheIcons={render(){}};
          window.addEventListener('kushe:data-updated',event=>__auditEvents.push({...event.detail}));
        }''')
        for source in SOURCES[1:]:
            page.add_script_tag(url=server.origin + '/' + source)
        page.evaluate('()=>KusheSettings.activate()')
        initial = page.evaluate('()=>({mode:KusheCloudSync.deviceSecurityStatus(),ephemeral:KuSheERPStore.isEphemeralMode()})')
        report.check(name + ': actual modules begin in trusted durable mode',
                     initial['mode']['trusted'] and not initial['ephemeral'])
        report.check(name + ': mounting settings changes no business storage', base.raw(page) == normalized)
        before = base.raw(page)
        dialogs = []

        def confirm(dialog):
            dialogs.append(dialog.message)
            dialog.accept()

        page.on('dialog', confirm)
        page.locator('#settingsDeviceTrust').click()
        mode = page.evaluate('()=>({device:KusheCloudSync.deviceSecurityStatus(),ephemeral:KuSheERPStore.isEphemeralMode(),auto:KusheCloudSync.autoStatus(),text:document.querySelector("#settingsApp").innerText})')
        report.check(name + ': real settings click confirms cancellation once',
                     len(dialogs) == 1 and '取消這台裝置' in dialogs[0])
        report.check(name + ': device status changes to temporary and auto sync stops',
                     mode['device']['mode'] == 'temporary' and not mode['device']['trusted']
                     and mode['auto']['code'] == 'DEVICE_TRUST_REQUIRED', mode)
        report.check(name + ': revocation itself preserves business layers', base.raw(page) == before)
        report.check(name + ': page promises no local business cache for current mode',
                     '業務資料僅保留在目前工作階段的記憶體' in mode['text']
                     and '不寫入本機帳務快取' in mode['text'])
        report.check(name + ': actual Store remains non-ephemeral after revocation', not mode['ephemeral'])
        new_phone = 'SYN-AUDIT-AFTER-TRUST-REVOCATION'
        page.locator('[data-settings-field="phone"]').fill(new_phone)
        page.locator('#settingsSave').click()
        page.wait_for_function('value=>KuSheERPStore.getState()?.settings?.phone===value && !document.querySelector("#settingsSave").disabled', arg=new_phone)
        after = base.raw(page)
        current = base.public(page)
        report.check(name + ': real settings save reports successful completion',
                     '系統設定已儲存' in page.evaluate('()=>__auditToasts'))
        report.check(name + ': new post-revocation data is in IndexedDB and emergency mirror',
                     after['idb']['main']['settings']['phone'] == new_phone
                     and json.loads(after['local'][base.EMERGENCY])['settings']['phone'] == new_phone
                     and current == after['idb']['main'])
        revision = after['idb']['main']['meta']['businessSnapshotRevision']
        report.check(name + ': one real durable commit and exact writer journal confirm the path',
                     revision['sequence'] == before['idb']['main']['meta']['businessSnapshotRevision']['sequence'] + 1
                     and after['idb'][base.JOURNAL]['phase'] == 'COMMIT_VERIFIED'
                     and after['idb'][base.JOURNAL]['operationType'] == 'saveSystemSettings'
                     and json.loads(after['local'][base.STORE_TOKEN])['revisionId'] == revision['id'])
        events = page.evaluate('()=>__auditEvents')
        report.check(name + ': one ordinary local update event matches the saved revision',
                     len(events) == 1 and events[0].get('revisionId') == revision['id']
                     and events[0].get('syncOrigin') != 'TEMPORARY_CLOUD_COMMIT', events)
        report.check(name + ': all unrelated synthetic financial collections remain identical',
                     all(before['idb']['main'].get(k) == value
                         for k, value in after['idb']['main'].items() if k not in ('settings', 'meta', 'audit')))
        report.save(name + '.json', {'before': before, 'after': after, 'initialMode': initial,
            'modeAfterRevocation': mode, 'dialogs': dialogs, 'events': events,
            'toasts': page.evaluate('()=>__auditToasts')})
        report.data['findings'].append({
            'code': 'TRUST_REVOCATION_RETAINS_DURABLE_WRITER', 'classification': 'confirmed',
            'normalUiReachable': True, 'syntheticOnly': True,
            'details': 'The real settings cancellation button switches displayed mode to temporary, but the next real settings save commits new data to IndexedDB and localStorage. Existing-cache retention is separately disclosed; this finding concerns newly saved data.'})
        report.case(name)
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    report = Report(args.output)
    report.data['sourceSha256'] = {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest() for name in SOURCES}
    try:
        with base.Server((ROOT / SOURCES[0]).read_bytes(), ROOT, extra=list(SOURCES[1:])) as server, sync_playwright() as runtime:
            browser = runtime.chromium.launch(headless=True)
            try:
                probe(browser, server, report)
            finally:
                browser.close()
        report.check('all requests remain on isolated loopback', not report.data['externalRequests'])
        report.check('no uncaught page errors', not report.data['pageErrors'])
        report.data['status'] = 'PASS'
    except Exception:
        report.data['status'] = 'FAIL'
        report.data['failures'].append(traceback.format_exc())
    finally:
        report.data['findingCount'] = len(report.data['findings'])
        report.flush()
    print(json.dumps({key: report.data[key] for key in ('status', 'passCount', 'failCount', 'findingCount')}, ensure_ascii=False))
    return 0 if report.data['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
