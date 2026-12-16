#!/usr/bin/env python3
"""K68-04 diagnostic only: run the real K50->K57/K58/K59/K592/K62/K63->K68 mounting chain.
No production browser login, no real data, no Supabase connection or writes.
"""
from html.parser import HTMLParser
from pathlib import Path
from playwright.sync_api import sync_playwright
import json, traceback
ROOT=Path(__file__).resolve().parents[1]
EVIDENCE=Path('/tmp/k68-04-entrypoint-diagnostics')
EVIDENCE.mkdir(parents=True,exist_ok=True)
JS=[
'payment-calendar-k50.js','payment-reality-k57.js','payment-day-k58.js',
'payment-coverage-k59.js','payment-compact-k592.js','payment-sections-k593.js',
'payment-review-k62.js','payment-priority-k63.js','payment-workbench-k68.js',
]
CSS=['payment-compact-k592.css','payment-sections-k593.css','payment-review-k62.css',
     'payment-priority-k63.css','payment-workbench-k68.css']
class Manifest(HTMLParser):
    def __init__(self):
        super().__init__();self.scripts=[];self.styles=[]
    def handle_starttag(self,tag,attrs):
        data=dict(attrs)
        if tag=='script' and 'src' in data:self.scripts.append(data['src'])
        if tag=='link' and data.get('rel')=='stylesheet':self.styles.append(data.get('href',''))
def check(value,message):
    if not value:raise AssertionError(message)
def diagnostic(page):
    return page.evaluate("""() => {
      const host=document.querySelector('#projectsApp');
      const keys=['k50-calendar-panel','k57-panel','k58-panel','k59-coverage-panel',
       'k592-panel','k593-panel','k62-panel','k63-panel','k68-task-list'];
      return {
        scripts: Object.fromEntries(['KushePaymentCalendar','KushePaymentReality',
          'KushePaymentDayK58','KushePaymentDateCoverageK59',
          'KushePaymentCompactK592','KushePaymentReviewK62',
          'KushePaymentPriorityK63','KushePaymentWorkbenchK68'].map(
            k=>[k,Boolean(window[k]?.mount)])),
        panels: Object.fromEntries(keys.map(k=>[k,host.querySelectorAll('.'+k).length])),
        k62Tiles:host.querySelectorAll('.k62-tile').length,
        k68Rows:host.querySelectorAll('.k68-task-row').length,
        k68Active:host.classList.contains('k68-workbench'),
        k62GridDisplay:host.querySelector('.k62-grid')?
          getComputedStyle(host.querySelector('.k62-grid')).display:null,
        mountCalls:window.__k68Audit||[],
        errors:window.__errors||[]
      };
    }""")
def main():
    p=Manifest();p.feed((ROOT/'index.html').read_text(encoding='utf-8'))
    source={}
    indexes=[]
    for filename in JS:
        matches=[u for u in p.scripts if u.split('?',1)[0]=='assets/js/'+filename]
        check(len(matches)==1,'index.html must reference exactly one '+filename)
        if filename=='payment-calendar-k50.js':
            check(matches[0].split('?',1)[1]=='v=k68-03-cache-20261216','K50 actual cache key differs')
        source[filename]=matches[0]
        indexes.append(p.scripts.index(matches[0]))
    check(indexes==sorted(indexes),'real index.html script load order changed')
    for name in CSS:
        check(any(s.split('?',1)[0]=='assets/css/'+name for s in p.styles),
            'original stylesheet not referenced: '+name)
    report={'manifest':source,'cases':[]}
    datasets=[
      ('empty',{'customers':[],'projects':[],'billings':[],'receivables':[],
                'receipts':[],'retentionReceipts':[],'bankTransactions':[],
                'meta':{'billingAllowances':[]}}),
      ('review',{'customers':[],'projects':[],'billings':[],
                 'receivables':[{'id':'FAKE-AR-1','billingId':'FAKE-BILL-1',
                                 'customer':'FAKE-1','project':'FAKE-2',
                                 'amount':2000,'received':0,'outstanding':2000}],
                 'receipts':[],'retentionReceipts':[],'bankTransactions':[],
                 'meta':{'billingAllowances':[]}})
    ]
    with sync_playwright() as pw:
      browser=pw.chromium.launch(headless=True)
      try:
        for label,data in datasets:
          for width in [1440,780,390,320]:
            page=browser.new_page(viewport={'width':width,'height':980},
              locale='zh-TW',timezone_id='Asia/Taipei',service_workers='block')
            page.on('pageerror',lambda error: print('JS PAGE ERROR '+str(error)[:400],flush=True))
            info={'case':label,'width':width}
            try:
              page.set_content('<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">'+
                '<meta name="viewport" content="width=device-width,initial-scale=1">'+
                '</head><body style="margin:0"><main id="projectsApp">'+
                '<section class="commission-panel commission-filters" aria-label="synthetic"></section>'+
                '</main></body></html>')
              for css in CSS:
                page.add_style_tag(path=str(ROOT/'assets/css'/css))
              for filename in JS:
                page.add_script_tag(path=str(ROOT/'assets/js'/filename))
              page.evaluate("""() => {
                window.__errors=[];
                window.addEventListener('error',(ev)=>window.__errors.push(String(ev.message)));
                const original=window.KushePaymentWorkbenchK68;
                window.__k68Audit=[];
                window.KushePaymentWorkbenchK68={
                  mount:function(host){
                    const result=original.mount(host);
                    window.__k68Audit.push({
                      success:result,
                      k592:host.querySelectorAll(':scope > .k592-panel').length,
                      k62:host.querySelectorAll(':scope > .k62-panel').length,
                      k63:host.querySelectorAll(':scope > .k63-panel').length,
                      k68Rows:host.querySelectorAll('.k68-task-row').length
                    });
                    return result;
                  }
                };
              }""")
              # Exactly the production module's entrypoint (not a direct K68.mount call).
              page.evaluate('(data)=>window.KushePaymentCalendar.mount("#projectsApp",data)',data)
              first=diagnostic(page);info['first']=first
              check(first['k68Active'] and first['k68Rows']==5 and
                    first['k62Tiles']==5 and first['k62GridDisplay']=='none',
                    'Real K50 pipeline did not activate K68: '+str(first)[:800])
              check(len(first['mountCalls'])==1 and
                    first['mountCalls'][0]['success'] is True,
                    'K50 did not call K68.mount successfully: '+str(first)[:800])
              page.evaluate('(data)=>window.KushePaymentCalendar.mount("#projectsApp",data)',data)
              second=diagnostic(page);info['second']=second
              check(second['k68Active'] and second['k68Rows']==5 and
                    len(second['mountCalls'])==2 and
                    second['mountCalls'][-1]['success'] is True,
                    'Repeated K50 rerender failed: '+str(second)[:800])
              check(not second['errors'],'JS runtime exception: '+str(second['errors']))
              page.locator('#projectsApp').screenshot(path=str(EVIDENCE/(label+'-'+str(width)+'.png')))
              print('PASS REAL K50 TO K68',label,width,'5 list rows',flush=True)
              info['status']='PASS'
            except Exception:
              info['status']='FAIL';info['exception']=traceback.format_exc()
              page.screenshot(path=str(EVIDENCE/(label+'-'+str(width)+'-FAIL.png')))
              report['cases'].append(info)
              raise
            finally:
              page.close()
            report['cases'].append(info)
      finally:
        browser.close()
    report['status']='PASS'
    (EVIDENCE/'RESULT.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('PASS K68-04 real production K50 entrypoint contract; all synthetic, NO real data',flush=True)
if __name__=='__main__':
  try:main()
  except Exception:
    print('FAIL K68-04 entrypoint diagnostic',traceback.format_exc(),flush=True)
    raise
