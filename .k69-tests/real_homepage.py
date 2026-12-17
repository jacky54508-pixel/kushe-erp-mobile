#!/usr/bin/env python3
"""K69: load the real ERP index.html + scripts, not fabricated main containers.

The server is localhost-only, requests to all other hosts are blocked and
no real ERP credentials, IndexedDB contents or Supabase data are supplied.
Only synthetic in-memory records are passed to the existing read-only sources.
"""
from __future__ import annotations
import functools
import http.server
import json
import threading
import traceback
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
OUT=Path('/tmp/k69-real-homepage')
OUT.mkdir(parents=True,exist_ok=True)
KEYS=['banks','receivables','payables','billings','receipts','payroll','salaryPayments',
      'projects','customers','vendors','dailyLogs','employees','materials',
      'attendance','quotations','commissions','invoices','materialUsages',
      'bankTransactions','retentionReceipts','projectCosts']

def fixture(case):
    data={key:[] for key in KEYS}
    data['settings']={}
    data['meta']={'billingAllowances':[],'updatedAt':'2026-12-17T00:00:00.000Z'}
    if case=='orphan':
        data['receivables']=[{
            'id':'FAKE-AR-01','billingId':'FAKE-BILL-01','customer':'FAKE-CUSTOMER',
            'project':'FAKE-PROJECT','amount':2000,'received':0,'outstanding':2000
        }]
    return data

def check(cond,msg,details=None):
    if not cond:raise AssertionError(msg+(': '+str(details)[:700] if details is not None else ''))

def inspect(page):
    return page.evaluate("""() => {
      const h=document.getElementById('dashboard');
      const newPanel=h.querySelector(':scope > #k69-collection-workbench');
      const original=h.querySelector(':scope > .k62-panel');
      const legacy=h.querySelector(':scope > .k592-panel');
      const adv=h.querySelector(':scope > .k63-panel');
      const other=h.querySelector(':scope > .k593-panel');
      const details=original?.querySelector('[data-k62-details]');
      const size=newPanel?.getBoundingClientRect();
      return {
        originalCount:h.querySelectorAll(':scope > .k592-panel').length,
        reviewCount:h.querySelectorAll(':scope > .k62-panel').length,
        advancedCount:h.querySelectorAll(':scope > .k63-panel').length,
        legacyTaskCount:h.querySelectorAll('.k62-grid [data-k62-select]').length,
        workbenchCount:h.querySelectorAll(':scope > #k69-collection-workbench').length,
        mounted:h.classList.contains('k69-enterprise'),
        keyMetrics:h.querySelectorAll('#k69-collection-workbench [data-k69-kpi]').length,
        taskRows:h.querySelectorAll('#k69-collection-workbench [data-k69-task]').length,
        legacyHidden:legacy?getComputedStyle(legacy).display==='none':null,
        reviewHidden:original?getComputedStyle(original).display==='none':null,
        advancedHidden:adv?getComputedStyle(adv).display==='none':null,
        extraHidden:other?getComputedStyle(other).display==='none':null,
        detailsHidden:details?.hidden??true,
        panelBeforeFooter:!!newPanel&&!!h.querySelector(':scope > .page-footer')&&
          !!(newPanel.compareDocumentPosition(h.querySelector(':scope > .page-footer'))&Node.DOCUMENT_POSITION_FOLLOWING),
        metrics:Array.from(h.querySelectorAll('[data-k69-kpi]')).map(x=>({
          key:x.dataset.k69Kpi,value:x.querySelector('strong')?.textContent
        })),
        sources:Array.from(h.querySelectorAll('.k592-panel [data-k592-select]')).map(x=>({
          key:x.dataset.k592Select,value:x.querySelector('strong')?.textContent
        })),
        tasks:Array.from(h.querySelectorAll('[data-k69-task]')).map(x=>({
          key:x.dataset.k69Task,value:x.querySelector('strong')?.textContent
        })),
        originalTasks:Array.from(h.querySelectorAll('.k62-grid [data-k62-select]')).map(x=>({
          key:x.dataset.k62Select,value:x.querySelector('strong')?.textContent
        })),
        noHorizontalOverflow:!newPanel||newPanel.scrollWidth<=newPanel.clientWidth+2,
        boxWidth:size?.width??0
      };
    }""")

def main():
    html=(ROOT/'index.html').read_text(encoding='utf-8')
    dash=(ROOT/'assets/js/dashboard.js').read_text(encoding='utf-8')
    source=(ROOT/'assets/js/collection-workbench-k69.js').read_text(encoding='utf-8')
    style=(ROOT/'assets/css/collection-workbench-k69.css').read_text(encoding='utf-8')
    check("window.KushePaymentCalendar?.mount('#dashboard',vm.data);" in dash,'real dashboard K50 entrypoint missing')
    check("window.KusheCollectionsK69?.mount('#dashboard');" in dash,'real dashboard K69 hook missing')
    check(dash.index("window.KushePaymentCalendar?.mount('#dashboard',vm.data);") <
          dash.index("window.KusheCollectionsK69?.mount('#dashboard');"),'K69 must mount after K50')
    for key in ('assets/js/collection-workbench-k69.js?v=k69-homepage-20261217-1',
                'assets/css/collection-workbench-k69.css?v=k69e-workbench-20261217-1',
                'assets/js/dashboard.js?v=k69-homepage-20261217-1',
                'assets/js/payment-calendar-k50.js?v=k69-homepage-20261217-1'):
        check(html.count(key)==1,'missing/duplicate exact index asset '+key)
    check("host.id!=='dashboard'" in source,'K69 must never mutate project hosts')
    check('indexedDB' not in source and 'localStorage' not in source,'K69 must not read or mutate persistent storage')
    check('#dashboard.k69-enterprise > .k592-panel' in style,'legacy source hiding CSS missing')
    server=http.server.ThreadingHTTPServer(('127.0.0.1',0),
        functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(ROOT)))
    thread=threading.Thread(target=server.serve_forever,daemon=True)
    thread.start()
    url='http://127.0.0.1:'+str(server.server_port)+'/index.html?k69isolated=1#dashboard'
    results=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(headless=True)
        try:
            for case in ('empty','orphan'):
                for width in (1440,780,390,320):
                    context=browser.new_context(viewport={'width':width,'height':950},
                        locale='zh-TW',timezone_id='Asia/Taipei',service_workers='block')
                    page=context.new_page()
                    errors=[]
                    page.on('pageerror',lambda e: errors.append(str(e)))
                    # Network fail-closed: no GitHub Pages, Supabase, auth, or third party.
                    page.route('**/*',lambda route:route.continue_()
                        if urlparse(route.request.url).hostname in ('127.0.0.1','localhost')
                        else route.abort())
                    record={'case':case,'width':width}
                    try:
                        page.goto(url,wait_until='load',timeout=25000)
                        page.wait_for_function(
                            "() => !!window.KusheDashboard && !!window.KusheCollectionsK69 && !!window.KushePaymentCalendar",
                            timeout=10000)
                        fake=fixture(case)
                        result=page.evaluate("""async data => {
                           const original=window.KuSheERPStore;
                           if(!original||!Object.isFrozen(original)||
                              typeof original.loadEphemeralSnapshot!=='function'||
                              typeof original.getState!=='function')
                             throw Error('Original read-only ERP Store API missing');
                           // A fake principal only in the isolated localhost browser.
                           // Reuse the actual Store's in-memory snapshot initialization;
                           // do not replace methods, write to IndexedDB or call Supabase.
                           const gate=window.KusheAuthGate;
                           if(!gate||typeof gate!=='object')throw Error('Isolated auth gate not loaded');
                           const userId='K69-LOCAL-SYNTHETIC-ONLY';
                           window.KusheAuthGate=Object.freeze({
                             ...gate,
                             session:()=>({access_token:'LOCAL_K69_TEST_TOKEN_NOT_REAL'}),
                             user:()=>({id:userId})
                           });
                           const loaded=await original.loadEphemeralSnapshot(data,{userId,syncVersion:0});
                           if(window.KuSheERPStore!==original||original.getState()!==loaded||
                              !Object.isFrozen(loaded)||original.isEphemeralMode()!==true)
                             throw Error('Real Store synthetic in-memory initialization failed');
                           const app=document.getElementById('appShell');
                           const login=document.getElementById('loginView');
                           if(login)login.hidden=true;
                           if(app){app.hidden=false;app.style.setProperty('display','block','important');}
                           document.querySelector('#dashboard').hidden=false;
                           window.KusheDashboard.refresh(); // Real production dashboard render().
                           return {source:JSON.parse(JSON.stringify(original.getState())),
                                   vm:!!window.KusheDashboard.getState(),
                                   ephemeral:original.isEphemeralMode(),
                                   originalStoreUnchanged:window.KuSheERPStore===original};
                        }""",fake)
                        check(result['source']==fake,'Initialized Store snapshot does not match synthetic fixture')
                        check(result['ephemeral'] and result['originalStoreUnchanged'],
                              'Production Store methods must remain intact in isolated test')
                        check(result['vm'],'Real dashboard render() did not complete')
                        status=inspect(page);record['first']=status
                        # K69E visual contract on the REAL ERP HTML, not a mock.
                        # Check the executive main card, aligned list and responsive
                        # layout without changing any source, dates or amounts.
                        visual=page.evaluate("""() => {
                          const work=document.querySelector('#dashboard.k69-enterprise > #k69-collection-workbench');
                          const metrics=[...(work?.querySelectorAll('.k69-kpis [data-k69-kpi]')||[])];
                          const rows=[...(work?.querySelectorAll('.k69-list .k69-task-row')||[])];
                          const primary=work?.querySelector('.k69-go-ar');
                          const list=work?.querySelector('.k69-list');
                          const sheet=[...document.styleSheets].some(s=>
                            s.href?.includes('collection-workbench-k69.css?v=k69e-workbench-20261217-1'));
                          return {
                            stylesheetLoaded:sheet,
                            metricCount:metrics.length,rowCount:rows.length,
                            primaryWidth:metrics[0]?.getBoundingClientRect().width||0,
                            secondaryWidth:metrics[1]?.getBoundingClientRect().width||0,
                            leftAccent:parseFloat(getComputedStyle(metrics[0]).borderLeftWidth),
                            panelRadius:parseFloat(getComputedStyle(work).borderTopLeftRadius),
                            listWidth:list?.getBoundingClientRect().width||0,
                            panelWidth:work?.getBoundingClientRect().width||0,
                            actionColored:getComputedStyle(primary).backgroundColor!=='rgb(255, 255, 255)',
                            sourceStillPresent:!!document.querySelector('#dashboard > .k592-panel')&&
                              !!document.querySelector('#dashboard > .k62-panel')&&
                              !!document.querySelector('#dashboard > .k63-panel'),
                            rowHeaderShown:getComputedStyle(work.querySelector('.k69-columns')).display!=='none'
                          };
                        }""")
                        record['visual']=visual
                        check(visual['stylesheetLoaded'] and visual['metricCount']==3 and
                              visual['rowCount']==5 and visual['leftAccent']>=3 and
                              visual['panelRadius']>=10 and visual['actionColored'] and
                              visual['sourceStillPresent'],
                              'K69E consolidated visual contract absent',visual)
                        check(visual['panelWidth']>0 and visual['listWidth']<=visual['panelWidth']+2,
                              'K69E list exceeds original desktop/mobile panel',visual)
                        if width>=720:
                            check(visual['primaryWidth']>visual['secondaryWidth']*1.2 and
                                  visual['rowHeaderShown'],
                                  'K69E main KPI must be emphasized on desktop/tablet',visual)
                        else:
                            check(abs(visual['primaryWidth']-visual['secondaryWidth'])<=3 and
                                  not visual['rowHeaderShown'],
                                  'K69E mobile cards must be clear single-column rows',visual)
                        check(status['mounted'] and status['workbenchCount']==1,'K69 missing on REAL index.html',status)
                        check(status['keyMetrics']==3 and status['taskRows']==5,'K69 KPI and list counts incorrect',status)
                        check(status['originalCount']==1 and status['reviewCount']==1 and status['advancedCount']==1 and status['legacyTaskCount']==5,
                              'Original financial source panels not retained',status)
                        check(status['legacyHidden'] and status['reviewHidden'] and status['advancedHidden'] and status['extraHidden'],
                              'Legacy cards or sources still visible in homepage',status)
                        check(status['panelBeforeFooter'] and status['noHorizontalOverflow'],'New homepage panel positioning/overflow failure',status)
                        src=dict((r['key'],r['value']) for r in status['sources'])
                        for val in status['metrics']:
                            check(val['value']==src[val['key']],'K69 changed K59.2 KPI value',val)
                        taskSrc=dict((r['key'],r['value']) for r in status['originalTasks'])
                        for val in status['tasks']:
                            check(val['value']==taskSrc[val['key']],'K69 changed K62 source value',val)
                        page.locator('#dashboard [data-k69-task="confirmedPast"]').click()
                        after=inspect(page)
                        check(not after['reviewHidden'] and not after['detailsHidden'],
                              'K69 task failed to reveal original K62 details',after)
                        check(page.locator('#dashboard .k62-grid [data-k62-select="confirmedPast"]').
                              get_attribute('aria-pressed')=='true','K69 did not click original source')
                        page.locator('#dashboard [data-k69-task="confirmedPast"]').click()
                        check(inspect(page)['reviewHidden'],'K69 task did not collapse original details')
                        page.locator('#dashboard .k69-source-toggle').click()
                        openStatus=inspect(page)
                        check(not openStatus['legacyHidden'] and not openStatus['advancedHidden'] and not openStatus['extraHidden'],
                              'Expanded original sources/advanced tools unavailable',openStatus)
                        page.locator('#dashboard .k69-source-toggle').click()
                        check(inspect(page)['legacyHidden'],'Expanded original sources did not collapse')
                        # Repaint using the authentic dashboard data path, no duplicate panels.
                        page.evaluate("() => window.KusheDashboard.refresh()")
                        again=inspect(page);record['rerender']=again
                        check(again['workbenchCount']==1 and again['taskRows']==5 and again['keyMetrics']==3,
                              'K69 duplicate/missing render after refresh',again)
                        check(again['legacyHidden'] and again['reviewHidden'] and again['noHorizontalOverflow'],
                              'Old cards appeared again after dashboard refresh',again)
                        # Simulate stale K68 global: K69 must still work via explicit dashboard hook.
                        page.evaluate("""() => {
                            window.KushePaymentWorkbenchK68=undefined;
                            window.KusheDashboard.refresh();
                        }""")
                        stale=inspect(page)
                        check(stale['workbenchCount']==1 and stale['legacyHidden'],
                              'K69 relies on old K68 global or cache',stale)
                        check(not any('collection-workbench-k69' in e for e in errors),
                              'K69 runtime JavaScript exception',errors)
                        # Validate the actual viewport independently of element screenshots.
                        # A sticky ERP header may cover the top of a tall element
                        # when Playwright automatically scrolls for locator.screenshot().
                        # Scroll the real .page-frame to put the workbench title
                        # safely below the sticky header, then measure both controls.
                        if width<=390:
                            mobile=page.evaluate("""async () => {
                              const frame=document.querySelector('#appShell .page-frame');
                              const bar=document.querySelector('#appShell .topbar');
                              const panel=document.querySelector('#dashboard #k69-collection-workbench');
                              const title=panel?.querySelector('.k69-title');
                              const toggle=panel?.querySelector('.k69-source-toggle');
                              if(!frame||!bar||!panel||!title||!toggle)
                                return {missing:true};
                              const barBottom=bar.getBoundingClientRect().bottom;
                              const titleTop=title.getBoundingClientRect().top;
                              frame.scrollTop+=titleTop-barBottom-14;
                              await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
                              const b=bar.getBoundingClientRect(),t=title.getBoundingClientRect(),
                                    c=toggle.getBoundingClientRect();
                              return {
                                barBottom:b.bottom,titleTop:t.top,titleBottom:t.bottom,
                                buttonTop:c.top,buttonBottom:c.bottom,
                                scrollTop:frame.scrollTop,
                                titleReadable:t.top>=b.bottom+6&&t.bottom<=innerHeight-6,
                                buttonReadable:c.top>=b.bottom+6&&c.bottom<=innerHeight-6,
                                buttonNotClipped:c.left>=-2&&c.right<=innerWidth+2,
                                sourceStillHidden:getComputedStyle(
                                  document.querySelector('#dashboard > .k592-panel')).display==='none'
                              };
                            }""")
                            record['mobileViewport']=mobile
                            check(not mobile.get('missing') and mobile['titleReadable'] and
                                  mobile['buttonReadable'] and mobile['buttonNotClipped'] and
                                  mobile['sourceStillHidden'],
                                  'K69 mobile title/action is occluded by sticky ERP toolbar',mobile)
                            page.screenshot(path=str(OUT/(case+'-'+str(width)+'-viewport-visible.png')))
                        page.locator('#dashboard #k69-collection-workbench').screenshot(
                            path=str(OUT/(case+'-'+str(width)+'-workbench.png')))
                        record['status']='PASS'
                        print('PASS real index.html dashboard K69',case,width,flush=True)
                    except Exception:
                        record['status']='FAIL'
                        record['traceback']=traceback.format_exc()
                        page.screenshot(path=str(OUT/(case+'-'+str(width)+'-FAIL.png')))
                        raise
                    finally:
                        results.append(record)
                        context.close()
        finally:
            browser.close()
            server.shutdown()
    (OUT/'RESULT.json').write_text(json.dumps({
        'status':'PASS','browser':'Chromium','actualIndexHTML':True,
        'actualDashboardRender':True,'fakeRecordsOnly':True,'externalRequestsBlocked':True,
        'productionConnected':False,'cases':results
    },ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('PASS K69: real ERP HTML, desktop+mobile, 8 cases, source equality, all original functions',flush=True)

if __name__=='__main__':
    main()
