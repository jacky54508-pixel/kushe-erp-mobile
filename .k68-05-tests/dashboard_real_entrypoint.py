#!/usr/bin/env python3
"""K68-05 read-only homepage+project workbench integration: fake source data only."""
from html.parser import HTMLParser
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, traceback

ROOT=Path(__file__).resolve().parents[1]
ARTIFACT=Path('/tmp/k68-05-dashboard')
ARTIFACT.mkdir(parents=True,exist_ok=True)
SCRIPTS=[
    'payment-calendar-k50.js','payment-reality-k57.js','payment-day-k58.js',
    'payment-coverage-k59.js','payment-compact-k592.js','payment-sections-k593.js',
    'payment-review-k62.js','payment-priority-k63.js','payment-workbench-k68.js'
]
STYLES=[
    'app.css','payment-compact-k592.css','payment-sections-k593.css',
    'payment-review-k62.css','payment-priority-k63.css',
    'payment-workbench-k68.css'
]
class IndexAssets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.scripts=[]
        self.styles=[]
    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        if tag=='script' and 'src' in a:self.scripts.append(a['src'])
        if tag=='link' and a.get('rel')=='stylesheet':
            self.styles.append(a.get('href',''))

def check(value,label,detail=None):
    if not value:raise AssertionError(label+(' '+str(detail)[:600] if detail else ''))

def inspect(page):
    return page.evaluate("""() => {
      function read(hostId){
        const h=document.getElementById(hostId);
        const grid=h.querySelector(':scope > .k62-panel .k62-grid');
        const advanced=h.querySelector(':scope > .k63-panel');
        const toggle=h.querySelector('.k68-advanced-toggle');
        return {
          mounted:h.classList.contains('k68-workbench'),
          k592:h.querySelectorAll(':scope > .k592-panel').length,
          k62:h.querySelectorAll(':scope > .k62-panel').length,
          k63:h.querySelectorAll(':scope > .k63-panel').length,
          oldTiles:h.querySelectorAll('.k62-tile').length,
          newRows:h.querySelectorAll('.k68-task-row').length,
          gridHidden:grid && getComputedStyle(grid).display==='none',
          advancedHidden:advanced && getComputedStyle(advanced).display==='none',
          toggleId:toggle && toggle.getAttribute('aria-controls'),
          sourceTotals:Array.from(h.querySelectorAll('.k62-tile strong')).map(el=>el.textContent)
        };
      }
      return {
        dashboard:read('dashboard'),projects:read('projectsApp'),
        advancedIds:Array.from(document.querySelectorAll('[id^="k68-advanced-source-"]')).map(x=>x.id)
      };
    }""")

def main():
    assets=IndexAssets()
    assets.feed((ROOT/'index.html').read_text(encoding='utf-8'))
    script_names=[]
    for name in SCRIPTS:
        urls=[u for u in assets.scripts if u.split('?',1)[0]=='assets/js/'+name]
        check(len(urls)==1,'Actual index missing or duplicates '+name)
        script_names.append(assets.scripts.index(urls[0]))
        if name=='payment-workbench-k68.js':
            check(urls[0].endswith('v=k68-05-dashboard-20261216'),
                  'Dashboard K68 JS cache version not incremented')
    check(script_names==sorted(script_names),'Changed actual production script dependency order')
    css_urls=[u for u in assets.styles
              if u.split('?',1)[0]=='assets/css/payment-workbench-k68.css']
    check(len(css_urls)==1 and css_urls[0].endswith('v=k68-05-dashboard-20261216'),
          'Dashboard CSS cache version not incremented')
    dashboard_source=(ROOT/'assets/js/dashboard.js').read_text(encoding='utf-8')
    projects_source=(ROOT/'assets/js/projects.js').read_text(encoding='utf-8')
    js=(ROOT/'assets/js/payment-workbench-k68.js').read_text(encoding='utf-8')
    css=(ROOT/'assets/css/payment-workbench-k68.css').read_text(encoding='utf-8')
    check("window.KushePaymentCalendar?.mount('#dashboard',vm.data)" in dashboard_source,
          'Actual dashboard module no longer calls K50 on #dashboard')
    check("KushePaymentCalendar.mount('#projectsApp',data)" in projects_source,
          'Project module no longer mounts into #projectsApp')
    check("host.id!=='projectsApp'&&host.id!=='dashboard'" in js,
          'Worklist host guard must include both supported ERP routes')
    check(css.count(':is(#projectsApp,#dashboard).k68-workbench')==44,
          'All 44 workbench layout scopes must cover dashboard and projects')
    check('#projectsApp.k68-workbench' not in css,
          'Legacy project-only style selector remains')
    check("const advancedId='k68-advanced-source-'+host.id" in js,
          'Original advanced ID collisions must be prevented across host routes')

    data_cases=[
      ('empty',{'customers':[],'projects':[],'billings':[],'receivables':[],
                'receipts':[],'retentionReceipts':[],'bankTransactions':[],
                'meta':{'billingAllowances':[]}}),
      ('review',{'customers':[],'projects':[],'billings':[],
                 'receivables':[{'id':'FAKE-AR-01','billingId':'FAKE-BILL-01',
                                 'customer':'FAKE-CUSTOMER','project':'FAKE-PROJECT',
                                 'amount':2000,'received':0,'outstanding':2000}],
                 'receipts':[],'retentionReceipts':[],'bankTransactions':[],
                 'meta':{'billingAllowances':[]}})
    ]
    reports=[]
    with sync_playwright() as pw:
      browser=pw.chromium.launch(headless=True)
      try:
        for case,fake in data_cases:
          for width in (1440,780,390,320):
            page=browser.new_page(viewport={'width':width,'height':900},
                                  locale='zh-TW',timezone_id='Asia/Taipei',
                                  service_workers='block')
            errors=[]
            page.on('pageerror',lambda err: errors.append(str(err)))
            record={'case':case,'width':width}
            try:
              page.set_content('<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8">'+
                 '<meta name="viewport" content="width=device-width,initial-scale=1"></head>'+
                 '<body style="margin:0"><main class="dashboard app-view is-active" id="dashboard"></main>'+
                 '<main class="app-view" id="projectsApp"></main></body></html>')
              for css_name in STYLES:
                page.add_style_tag(path=str(ROOT/'assets/css'/css_name))
              for js_name in SCRIPTS:
                page.add_script_tag(path=str(ROOT/'assets/js'/js_name))
              before=json.dumps(fake,sort_keys=True)
              page.evaluate("""(data) => {
                window.KushePaymentCalendar.mount('#dashboard',data);
                window.KushePaymentCalendar.mount('#projectsApp',data);
              }""",fake)
              status=inspect(page)
              record['first']=status
              for host in ('dashboard','projects'):
                a=status[host]
                check(a['mounted'] and a['newRows']==5 and a['oldTiles']==5,
                      host+' did not mount five K68 rows',a)
                check(a['k592']==1 and a['k62']==1 and a['k63']==1,
                      host+' original panels not preserved',a)
                check(a['gridHidden'] and a['advancedHidden'],
                      host+' old large tiles/advanced panel still visible',a)
              check(len(set(status['advancedIds']))==2 and len(status['advancedIds'])==2,
                    'Dashboard/project duplicate aria-controls IDs',status['advancedIds'])
              page.locator('#dashboard [data-k68-task="confirmedPast"]').click()
              check(page.locator('#dashboard [data-k62-select="confirmedPast"]').get_attribute('aria-pressed')=='true',
                    'Dashboard worklist failed to forward original K62 source click')
              page.locator('#dashboard .k68-advanced-toggle').click()
              check(page.locator('#dashboard > .k63-panel').is_visible(),
                    'Dashboard K63 original failed to expand')
              page.locator('#dashboard .k68-advanced-toggle').click()
              check(not page.locator('#dashboard > .k63-panel').is_visible(),
                    'Dashboard K63 original failed to collapse')
              # Re-render both real K50 mounts, as performed during application updates.
              page.evaluate("""(data) => {
                window.KushePaymentCalendar.mount('#dashboard',data);
                window.KushePaymentCalendar.mount('#projectsApp',data);
              }""",fake)
              rerender=inspect(page);record['rerender']=rerender
              check(all(rerender[host]['mounted'] and rerender[host]['newRows']==5
                        and rerender[host]['gridHidden'] for host in ('dashboard','projects')),
                    'Remount created stale or missing K68 rows',rerender)
              check(len(set(rerender['advancedIds']))==2 and len(rerender['advancedIds'])==2,
                    'Remount generated duplicate advanced IDs',rerender['advancedIds'])
              check(not errors,'Browser JavaScript page exceptions',errors)
              check(json.dumps(fake,sort_keys=True)==before,'Synthetic source data mutated')
              page.locator('#dashboard').screenshot(path=str(ARTIFACT/(case+'-'+str(width)+'-dashboard.png')))
              record['status']='PASS'
              print('PASS K68-05 real dashboard and projects K50 pipeline',case,width,flush=True)
            except Exception:
              record['status']='FAIL'
              record['exception']=traceback.format_exc()
              page.screenshot(path=str(ARTIFACT/(case+'-'+str(width)+'-FAIL.png')))
              raise
            finally:
              reports.append(record)
              page.close()
      finally:
        browser.close()
    (ARTIFACT/'RESULT.json').write_text(
       json.dumps({'status':'PASS','fakeRecordsOnly':True,'productionConnection':False,
                   'originalFinanceAndStoreUntouched':True,'cases':reports},
                  ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('PASS K68-05 dashboard and projects: 8 synthetic source/viewport combinations',flush=True)

if __name__=='__main__':
    main()
