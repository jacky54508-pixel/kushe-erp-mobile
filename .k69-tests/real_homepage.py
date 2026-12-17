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
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
OUT=Path('/tmp/k69g-advanced-homepage')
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
    if case=='mixed':
        today=datetime.now(ZoneInfo('Asia/Taipei')).date()
        prior=(today.replace(day=1)-timedelta(days=1)).replace(day=1)
        issued=prior.isoformat()
        data['customers']=[
            {'id':'SYN-C-A','name':'虛構建商甲','paymentCalendar':{
                'enabled':True,'cutoffs':'10','payments':'30','monthOffset':0,
                'weekend':'none','reminderDays':3}},
            {'id':'SYN-C-B','name':'虛構建商乙'}]
        data['projects']=[
            {'id':'SYN-P-A','name':'虛構案場甲','customer':'SYN-C-A','status':'進行中'},
            {'id':'SYN-P-B','name':'虛構案場乙','customer':'SYN-C-B','status':'進行中'}]
        def add(no,project,amount,due=None):
            b,r='SYN-B-'+no,'SYN-AR-'+no
            c='SYN-C-A' if project=='SYN-P-A' else 'SYN-C-B'
            bill={'id':b,'number':no,'receivableId':r,'customer':c,'project':project,
                  'date':issued,'retentionAmount':0}
            if due:bill['dueDate']=due
            data['billings'].append(bill)
            data['receivables'].append({'id':r,'billingId':b,'sourceNo':no,
                'customer':c,'project':project,'date':issued,'amount':amount,
                'received':0,'retention':0,'retentionReceived':0})
        add('SYN-CONFIRMED-1','SYN-P-A',30000,(today-timedelta(days=5)).isoformat())
        add('SYN-CONFIRMED-2','SYN-P-B',8100,(today-timedelta(days=3)).isoformat())
        add('SYN-ESTIMATED','SYN-P-A',550200)
        add('SYN-MISSING','SYN-P-B',20000)
        add('SYN-SOON','SYN-P-A',4000,(today+timedelta(days=3)).isoformat())
        data['receivables'].append({
            'id':'SYN-AR-ORPHAN','billingId':'SYN-B-ABSENT','customer':'SYN-C-A',
            'project':'SYN-P-A','amount':2000,'received':0,'outstanding':2000})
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
    for key in ('assets/js/collection-workbench-k69.js?v=k69g-tools-20261217-1',
                'assets/css/collection-workbench-k69.css?v=k69g-tools-20261217-1',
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
            for case in ('empty','orphan','mixed'):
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
                            s.href?.includes('collection-workbench-k69.css?v=k69g-tools-20261217-1'));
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
                        # Every selection places the exact original read-only view
                        # immediately below its own button; no other category stays open.
                        def inline_state(key):
                            return page.evaluate("""key => {
                              const host=document.querySelector('#dashboard');
                              const row=host.querySelector('[data-k69-task="'+key+'"]');
                              const slot=host.querySelector('#k69-inline-'+key);
                              const origin=host.querySelector(':scope > .k62-panel');
                              const original=origin.querySelector('[data-k62-view="'+key+'"]');
                              const shown=[...host.querySelectorAll('.k69-inline-details:not([hidden])')];
                              const next=slot.nextElementSibling;
                              const a=row.getBoundingClientRect(),b=slot.getBoundingClientRect();
                              return {
                                adjacent:row.nextElementSibling===slot,
                                position:Math.abs(a.bottom-b.top)<=2&&b.height>0,
                                nextBelow:!next||next.getBoundingClientRect().top>=b.bottom-2,
                                sourceHidden:getComputedStyle(origin).display==='none',
                                sourceSelected:origin.dataset.k62Selected===key&&!original.hidden,
                                sameText:slot.textContent===original.textContent,
                                sameCounts:slot.querySelectorAll('details.k62-item').length===
                                  original.querySelectorAll('details.k62-item').length,
                                items:slot.querySelectorAll('details.k62-item').length,
                                onlyActive:shown.length===1&&shown[0]===slot,
                                aria:row.getAttribute('aria-expanded')==='true'&&
                                  row.getAttribute('aria-controls')===slot.id,
                                noOverflow:slot.scrollWidth<=slot.clientWidth+2&&
                                  b.left>=-2&&b.right<=innerWidth+2
                              };
                            }""",key)
                        selected_keys=('confirmedPast','estimatedPast','missing','review','soon')
                        states={}
                        for key in selected_keys:
                            button=page.locator(f'#dashboard [data-k69-task="{key}"]')
                            button.click()
                            after=inline_state(key);states[key]=after
                            check(all(v for k,v in after.items() if k!='items'),
                                  'K69F inline placement/source/state failed '+key,after)
                            if case=='mixed':
                                check(after['items']>=1,'Mixed fixture missing actual original '+key,after)
                            if key=='confirmedPast':
                                page.locator('#dashboard #k69-collection-workbench').screenshot(
                                    path=str(OUT/(case+'-'+str(width)+'-confirmed-inline.png')))
                        record['inline']=states
                        # Last selection collapses on a second click, and the hidden
                        # original source is never presented again at the page bottom.
                        page.locator('#dashboard [data-k69-task="soon"]').click()
                        check(page.locator('#dashboard .k69-inline-details:not([hidden])').count()==0 and
                              inspect(page)['detailsHidden'] and inspect(page)['reviewHidden'],
                              'K69F same-row reclick did not collapse')
                        if case=='mixed':
                            row=page.locator('#dashboard [data-k69-task="confirmedPast"]')
                            row.click()
                            item=page.locator('#dashboard #k69-inline-confirmedPast details.k62-item').first
                            item.locator('summary').click()
                            page.wait_for_function("""() => document.querySelector(
                                '#dashboard > .k62-panel [data-k62-view="confirmedPast"] details.k62-item').open""")
                            page.evaluate("() => window.KusheDashboard.refresh()")
                            check(all(v for k,v in inline_state('confirmedPast').items() if k!='items'),
                                  'K69F refresh lost selected inline category')
                            check(item.get_attribute('open') is not None,
                                  'K69F refresh lost original item disclosure')
                            row.click()
                            check(page.locator('#dashboard .k69-inline-details:not([hidden])').count()==0,
                                  'K69F reclick after refresh did not collapse')
                        # Only in-memory synthetic records; no source writes.
                        check(page.evaluate("() => JSON.parse(JSON.stringify(window.KuSheERPStore.getState()))")==fake,
                              'K69F source snapshot changed after inline actions')
                        # K69G: optional tools are beside their entry, never all at once.
                        # Each original source panel and handler remains intact and top-level.
                        def advanced_state():
                            return page.evaluate("""() => {
                              const h=document.querySelector('#dashboard');
                              const work=h.querySelector('#k69-collection-workbench');
                              const menu=work.querySelector('#k69-advanced-tools');
                              const toggle=work.querySelector('.k69-source-toggle');
                              const refs={summary:'.k592-panel',coverage:'.k59-coverage-panel',
                                  priority:'.k63-panel',k58:'.k58-panel',k50:'.k50-calendar-panel',k57:'.k57-panel'};
                              const nodes=Object.entries(refs).map(([key,sel])=>[key,h.querySelector(':scope > '+sel)]);
                              const visible=nodes.filter(([k,n])=>getComputedStyle(n).display!=='none')
                              const chosen=h.dataset.k69ActiveTool||'';
                              const panel=nodes.find(([k,n])=>k===chosen)?.[1];
                              const r=panel?.getBoundingClientRect(),w=work.getBoundingClientRect();
                              const mt=menu.getBoundingClientRect(),bt=toggle.getBoundingClientRect();
                              const numericCards=panel&&['summary','priority'].includes(chosen)?
                                [...panel.querySelectorAll('.k592-card strong,.k63-tile strong')].filter(n=>getComputedStyle(n).display!=='none').length:0;
                              const selected=[...menu.querySelectorAll('[data-k69-tool][aria-expanded="true"]')].map(n=>n.dataset.k69Tool);
                              return {
                                menuOpen:!menu.hidden,
                                adjacentMenu:toggle.nextElementSibling===menu&&Math.abs(mt.top-bt.bottom)<=2,
                                buttonCount:menu.querySelectorAll('[data-k69-tool]').length,
                                originalNodes:nodes.every(([k,n])=>n&&n.parentElement===h),
                                selected,visible:visible.map(([k,n])=>k),chosen,
                                legacyReviewHidden:getComputedStyle(h.querySelector(':scope > .k62-panel')).display==='none',
                                legacyMenuHidden:getComputedStyle(h.querySelector(':scope > .k593-panel')).display==='none',
                                numericCards,
                                adjacentPanel:!panel||Math.abs(r.top-w.bottom)<=28,
                                noOverflow:(!panel||panel.scrollWidth<=panel.clientWidth+2&&r.left>=-2&&r.right<=innerWidth+2)
                                  &&menu.scrollWidth<=menu.clientWidth+2,
                                coverageControl:h.querySelector(':scope > .k592-panel').dataset.k592Original==='true',
                                k593Open:[...h.querySelectorAll(':scope > .k593-panel [data-k593-target][aria-expanded="true"]')].map(x=>x.dataset.k593Target)
                              };
                            }""")
                        toggle=page.locator('#dashboard .k69-source-toggle')
                        toggle.click()
                        opened=advanced_state()
                        check(opened['menuOpen'] and opened['adjacentMenu'] and opened['buttonCount']==6 and
                              opened['originalNodes'] and opened['visible']==[] and opened['legacyReviewHidden'] and
                              opened['legacyMenuHidden'] and opened['noOverflow'],
                              'K69G opening menu must not reveal duplicated cards or old panels',opened)
                        page.locator('#dashboard .k69-tools-footer').screenshot(
                            path=str(OUT/(case+'-'+str(width)+'-advanced-menu.png')))
                        advanced_cases={}
                        for key in ('summary','coverage','priority','k58','k50','k57'):
                            button=page.locator(f'#dashboard [data-k69-tool="{key}"]')
                            button.click()
                            s=advanced_state();advanced_cases[key]=s
                            check(s['menuOpen'] and s['selected']==[key] and s['visible']==[key] and
                                  s['legacyReviewHidden'] and s['legacyMenuHidden'] and s['numericCards']==0 and
                                  s['originalNodes'] and s['adjacentPanel'] and s['noOverflow'] and
                                  s['coverageControl']==(key=='coverage') and
                                  s['k593Open']==([key] if key in ('k58','k50','k57') else []),
                                  'K69G selected tool must show alone beside menu '+key,s)
                            if key=='summary':
                                source=page.locator('#dashboard > .k592-panel')
                                check(source.locator('[data-k592-select="month"]').get_attribute('aria-pressed')=='true',
                                      'Summary original month selection inaccessible')
                                source.locator('[data-k592-select="overdue"]').click()
                                check(source.locator('[data-k592-view="overdue"]').is_visible(),
                                      'Original K592 date grouping failed')
                                if case=='mixed':
                                    check(source.locator('[data-k592-view="overdue"] details.k592-group').count()>=1,
                                          'Original grouped overdue source not present')
                            if key=='priority':
                                source=page.locator('#dashboard > .k63-panel')
                                source.locator('[data-k63-category="estimatedPast"]').click()
                                check(source.locator('[data-k63-view="estimatedPast"]').is_visible(),
                                      'Original K63 supplementary action details failed')
                            # Save all-source panel proof with genuine synthetic data.
                            if case=='mixed':
                                selectors={'summary':'.k592-panel','coverage':'.k59-coverage-panel',
                                  'priority':'.k63-panel','k58':'.k58-panel','k50':'.k50-calendar-panel','k57':'.k57-panel'}
                                page.locator('#dashboard > '+selectors[key]).screenshot(
                                    path=str(OUT/(case+'-'+str(width)+'-tool-'+key+'.png')))
                        record['advanced']=advanced_cases
                        # Same selection collapses without hiding the optional menu.
                        page.locator('#dashboard [data-k69-tool="k57"]').click()
                        check(advanced_state()['visible']==[] and advanced_state()['menuOpen'],
                              'K69G same tool reclick failed')
                        page.locator('#dashboard [data-k69-tool="k58"]').click()
                        page.evaluate("() => window.KusheDashboard.refresh()")
                        check(advanced_state()['visible']==['k58'] and advanced_state()['selected']==['k58'],
                              'K69G refresh lost optional tool selection',advanced_state())
                        toggle.click()
                        closed=advanced_state()
                        check(not closed['menuOpen'] and closed['visible']==[] and
                              not closed['coverageControl'] and not closed['k593Open'],
                              'K69G closing advanced menu did not close source panels',closed)
                        check(page.evaluate("() => JSON.parse(JSON.stringify(window.KuSheERPStore.getState()))")==fake,
                              'K69G optional tools changed original synthetic snapshot')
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
                              const b=bar.getBoundingClientRect(),t=title.getBoundingClientRect();
                              const titleReadable=t.top>=b.bottom+6&&t.bottom<=innerHeight-6;
                              frame.scrollTop+=toggle.getBoundingClientRect().top-b.bottom-14;
                              await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
                              const c=toggle.getBoundingClientRect(),barNow=bar.getBoundingClientRect();
                              return {
                                barBottom:barNow.bottom,titleTop:t.top,titleBottom:t.bottom,
                                buttonTop:c.top,buttonBottom:c.bottom,
                                scrollTop:frame.scrollTop,
                                titleReadable,
                                buttonReadable:c.top>=barNow.bottom+6&&c.bottom<=innerHeight-6,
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
    print('PASS K69: real ERP HTML, desktop+mobile, 12 cases, inline tasks, six optional tools, single-source panels, refresh and source equality',flush=True)

if __name__=='__main__':
    main()
