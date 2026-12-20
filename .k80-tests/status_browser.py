#!/usr/bin/env python3
"""K80 offline checks using the ERP settings UI, cloud dialog and sync inspector."""
import json
import re
from datetime import datetime, timezone
from pathlib import Path

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]
OUT = Path('/tmp/k80-sync-status')
URL = 'https://k80-ui.invalid/fixture'
FIXED = datetime(2026, 12, 20, 16, 1, 2, tzinfo=timezone.utc)
TAIPEI = '2026/12/21 00:01:02'


def check(ok, message):
    if not ok:
        raise AssertionError(message)


def document():
    # Extract only these two real views. Never load index.html, its bootstrap,
    # login scripts, credentials or any ERP configuration in the browser.
    html = (ROOT / 'index.html').read_text(encoding='utf-8')
    settings = re.search(r'<main\b[^>]*id="settingsView"[^>]*>.*?</main>', html, re.S)
    modal = re.search(r'<div\b[^>]*id="cloudSyncModal"[^>]*>.*?</section>\s*</div>', html, re.S)
    check(settings and modal and 'id="settingsApp"' in settings[0], 'Missing actual views')
    views = settings[0] + modal[0]
    check(not re.search(r'<(?:script|link|iframe)\b', views, re.I), 'Unexpected resource in fixture')
    return ('<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">'
            '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; '
            'script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; connect-src \'none\'">'
            '</head><body data-route="settings"><div id="appShell" class="app-shell">'
            '<div class="page-frame">' + settings[0] + '</div></div>' + modal[0] + '</body></html>')


FIXTURE = r"""mode => {
  const user={id:'SYN-K80',email:'sync-review@example.invalid'};
  const stamp='2026-12-01T00:00:00.000Z';
  const data={settings:{company:'虛構測試公司',defaultTax:5},meta:{updatedAt:stamp},
              customers:[{id:'SYN-C-1',name:'虛構建商'}]};
  const original=JSON.stringify(data);
  document.getElementById('settingsView').hidden=false;
  localStorage.setItem('kushe_erp_device_trust_v1',JSON.stringify({
    schema:'kushe-device-trust-v1',version:1,mode,userId:user.id,updatedAt:stamp
  }));
  const trust=localStorage.getItem('kushe_erp_device_trust_v1');
  window.KusheKpi={register(){}};
  window.KusheAuthGate={
    requireAuth:async()=>true,session:()=>({user,access_token:'SYN-NOT-A-TOKEN'}),user:()=>user,
    companyContext:()=>({companyId:'SYN-CO',companyName:data.settings.company,
      role:'owner',userId:user.id,status:'active',shadowVerified:true})
  };
  window.KuSheERPStore=Object.freeze({
    num:Number,getState:()=>data,load:async()=>data,isEphemeralMode:()=>mode==='temporary',
    readCommittedSnapshot:async()=>({data,baseline:'SYN-BASE'}),
    remoteApplyReadiness:async()=>({safe:true,data,baseline:'SYN-BASE'}),
    loadEphemeralSnapshot:async snapshot=>{
      if(mode!=='temporary'||JSON.stringify(snapshot)!==original)throw Error('Unexpected snapshot');
      return data;
    }
  });
  window.KUSHE_PHASE1_CONFIG={supabaseUrl:'https://k80-api.invalid',supabasePublishableKey:'SYN-NOT-A-KEY'};
  const probe=window.k80Probe={reads:0,denied:0,hold:false,online:true,
    intact:()=>JSON.stringify(data)===original&&localStorage.getItem('kushe_erp_device_trust_v1')===trust&&
      Object.keys(localStorage).every(k=>k==='kushe_erp_device_trust_v1'||
        (mode==='trusted'&&k==='kushe_erp_cloud_auto_v1'))};
  // Change only the UI signal. The context is offline and all real requests are blocked.
  Object.defineProperty(navigator,'onLine',{get:()=>probe.online});
  // No forwarding fallback. Only an in-memory lookup is permitted.
  window.fetch=async(url,options)=>{
    const target=new URL(url);
    if(target.origin!=='https://k80-api.invalid'||target.pathname!=='/rest/v1/erp_states'||
       target.searchParams.get('user_id')!=='eq.'+user.id||options.method!=='GET'||options.body!=null){
      probe.denied++;
      throw Error('Unexpected request in K80 fixture');
    }
    probe.reads++;
    if(probe.hold){
      await new Promise(resolve=>{probe.release=resolve});
      throw new TypeError('Synthetic offline response');
    }
    return new Response(JSON.stringify([{data,updated_at:stamp,sync_version:2,
      last_writer_mode:'trusted',last_base_sync_version:1}]),{status:200});
  };
}"""


def layout(page, selector):
    clipped = page.locator(selector).evaluate_all("""async nodes=>{
      await document.fonts.ready;
      return nodes.filter(el=>{
        const box=el.getBoundingClientRect();
        return box.width<=0||box.height<=0||box.left < -2||box.right>innerWidth+2||
               el.scrollWidth>el.clientWidth+2;
      }).map(el=>[el.id||el.className,el.clientWidth,el.scrollWidth]);
    }""")
    check(not clipped, 'K80 invisible or horizontally clipped elements '+str(clipped))


def exercise(page, mode, width):
    page.evaluate(FIXTURE, mode)
    for css in ('app.css', 'settings-scoped.css', 'sync-status-k80.css'):
        page.add_style_tag(path=str(ROOT / 'assets/css' / css))
    for script in ('sync-status-k80.js', 'cloud-sync.js', 'settings.js'):
        page.add_script_tag(path=str(ROOT / 'assets/js' / script))
    page.evaluate('() => window.KusheSettings.activate()')
    trusted = mode == 'trusted'
    name = f'{mode}-{width}'
    text = lambda key: page.locator('#'+key).inner_text().strip()
    check(page.locator('#settingsBackup').is_disabled() == (not trusted), 'Backup permission changed')
    check('JSON' in text('settingsSyncBackupState') and text('settingsSyncAutoState'),
          'Missing settings sync or JSON reminder')
    layout(page, '#settingsApp, .settings-card:has(#settingsCloud), #settingsSyncAutoState, '
                 '#settingsSyncBackupState, #settingsCloud, #settingsBackup')
    # Real settings handler -> cloud-sync.open() -> inspectCore() -> synthetic GET.
    page.locator('#settingsCloud').click()
    page.wait_for_function("""()=>window.KusheCloudSync.status()?.code==='SYNCED'&&
      !document.querySelector('#cloudSyncRefresh').disabled""")
    check(page.locator('#cloudSyncModal').is_visible() and 'SYNCED' not in text('cloudSyncState'),
          'STOPPED automatic mode must not claim successful automatic sync')
    check(text('cloudSyncRefresh')=='重新檢查' and text('cloudSyncClose')=='關閉' and
          page.locator('#cloudSyncRestore').is_disabled() and page.locator('#cloudSyncUpload').is_disabled(),
          'Unexpected sync action permissions')
    page.evaluate('() => {k80Probe.hold=true}')
    page.locator('#cloudSyncRefresh').click()
    page.wait_for_function("()=>typeof k80Probe.release==='function'")
    check(page.locator('#cloudSyncRefresh').is_disabled() and 'SYNCED' not in text('cloudSyncState'),
          'Previous status survived an in-progress check')
    page.evaluate('() => {k80Probe.hold=false;k80Probe.release()}')
    page.wait_for_function("()=>!document.querySelector('#cloudSyncRefresh').disabled")
    check(page.evaluate("()=>KusheCloudSync.status().code!=='SYNCED'") and
          'SYNCED' not in text('cloudSyncState') and text('cloudSyncMessage'),
          'Failed check retained a successful state')
    page.locator('#cloudSyncClose').click()
    # Exercise the same application paths as startup. Only the disposable
    # trusted profile can record the synthetic comparison baseline.
    if trusted:
        page.evaluate('()=>KusheCloudSync.startAutoBackup()')
    else:
        page.evaluate('()=>KusheCloudSync.bootstrapTemporarySession()')
    auto = page.evaluate('()=>KusheCloudSync.autoStatus().code')
    check(auto==('ARMED' if trusted else 'DEVICE_TRUST_REQUIRED'), 'Unexpected auto mode '+auto)
    check(('已啟用' if trusted else '雲端即時模式') in text('settingsSyncAutoState') and
          ('手動下載' if trusted else '不提供') in text('settingsSyncBackupState'),
          'Settings did not reflect the actual device mode')
    page.locator('.settings-card:has(#settingsCloud)').screenshot(path=str(OUT / f'{name}-settings.png'))
    page.locator('#settingsCloud').click()
    page.wait_for_function("()=>KusheCloudSync.status()?.code==='SYNCED'&&!document.querySelector('#cloudSyncRefresh').disabled")
    check('SYNCED' in text('cloudSyncState') and text('cloudSyncCheckedAt')==TAIPEI,
          'Verified status or Taipei day boundary incorrect')
    check(text('cloudSyncLocalScore')==text('cloudSyncRemoteScore')=='1' and
          text('cloudSyncLocalLabel')==('此裝置' if trusted else '記憶體') and
          text('cloudSyncEmail')=='sync-review@example.invalid','Matched source details lost')
    # Browser time zone is UTC. Both update times must agree with the
    # Taiwan timestamp in settings and differ from the manual check time.
    check(text('cloudSyncLocalTime')==text('cloudSyncRemoteTime')=='2026/12/01 08:00' and
          '2026/12/01 08:00' in text('settingsApp'), 'Inconsistent update time zone')
    check(('公司信任裝置' if trusted else '臨時裝置') in text('cloudSyncMode') and
          'JSON' in text('cloudSyncBackupState') and
          text('cloudSyncAutoState')==text('settingsSyncAutoState') and
          (trusted or '雲端即時模式' in text('cloudSyncMode')), 'Mode or JSON label incorrect')
    layout(page, '#cloudSyncModal, .cloud-sync-modal, .cloud-sync-body, .sync-methods, .sync-details table, '
                 '#cloudSyncMode, #cloudSyncState, #cloudSyncCheckedAt, #cloudSyncAutoState, '
                 '#cloudSyncMessage, #cloudSyncBackupState, .cloud-sync-modal footer button:visible')
    page.screenshot(path=str(OUT / f'{name}-sync.png'))
    page.locator('#cloudSyncFingerprint').scroll_into_view_if_needed()
    check(page.locator('#cloudSyncFingerprint').evaluate('''el=>{
      const box=el.getBoundingClientRect(), body=el.closest('.cloud-sync-body').getBoundingClientRect();
      return box.top>=body.top-1&&box.bottom<=body.bottom+1;
    }'''), 'End of details not reachable')
    page.evaluate("()=>{k80Probe.online=false;window.dispatchEvent(new Event('offline'))}")
    check(text('cloudSyncCheckedAt')=='—' and '已離線' in text('cloudSyncState'),
          'Offline signal retained matched status')
    page.evaluate("()=>{k80Probe.online=true;window.dispatchEvent(new Event('online'))}")
    check(text('cloudSyncCheckedAt')=='—' and 'SYNCED' not in text('cloudSyncState'),
          'Unknown check time must not appear as verified')
    page.locator('#cloudSyncRefresh').click()
    page.wait_for_function("()=>document.querySelector('#cloudSyncState').textContent.includes('SYNCED')")
    check(text('cloudSyncCheckedAt')==TAIPEI,'Refresh did not restore the verified timestamp')
    if trusted:
        page.keyboard.press('Escape')
    else:
        page.locator('#cloudSyncClose').click()
    check(page.locator('#cloudSyncModal').is_hidden(), 'Cloud dialog did not close')
    check(page.evaluate('()=>k80Probe.intact()&&k80Probe.reads>=6&&!k80Probe.denied'),
          'Fixture data, storage or request scope changed')


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    html = document()
    results = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        try:
            for width, height in ((1440, 960), (780, 950), (390, 844), (320, 700)):
                for mode in ('temporary', 'trusted'):
                    context = browser.new_context(viewport={'width':width, 'height':height},
                        service_workers='block', locale='zh-TW', timezone_id='UTC', offline=True)
                    requests, errors = [], []
                    def route_fixture(route):
                        requests.append(route.request.url)
                        if requests==[URL] and route.request.resource_type=='document':
                            return route.fulfill(status=200, content_type='text/html; charset=utf-8', body=html)
                        route.abort()
                    context.route('**/*', route_fixture)
                    page = context.new_page()
                    page.set_default_timeout(6000)
                    page.on('pageerror', lambda exc: errors.append(str(exc)))
                    try:
                        page.clock.set_fixed_time(FIXED)
                        page.goto(URL, wait_until='load')
                        exercise(page, mode, width)
                        check(requests==[URL] and not errors, 'Unexpected browser activity '+str((requests,errors)))
                        results.append(dict(width=width, mode=mode, status='PASS'))
                        print('PASS K80 offline sync and settings', width, mode, flush=True)
                    except Exception:
                        page.screenshot(path=str(OUT / f'{mode}-{width}-failure.png'))
                        raise
                    finally:
                        context.close()
        finally:
            browser.close()
    (OUT / 'RESULT.json').write_text(json.dumps({'status':'PASS','cases':results,
        'syntheticOnly':True,'externalNetwork':False},indent=2)+'\n', encoding='utf-8')


if __name__=='__main__':
    main()
