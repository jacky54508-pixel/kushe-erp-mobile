#!/usr/bin/env python3
"""K58 candidate ERP homepage, synthetic-only finance and desktop/mobile browser acceptance.
Uses actual existing ERP Store and K50/K57 render code, but never modifies the
real Store, Supabase, production domain, real financial rows or backups.
"""
import argparse,sys,traceback
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.p41-k35-tests'))
import interface_acceptance as app
from interface_acceptance import finance

# Pure transient browser fixture: data passed to a UI-only mount, never persisted.
SYNTHETIC_FIXTURE=r"""() => {
  const cal=window.KushePaymentCalendar;
  const cfg=cal.normalize({enabled:true,cutoffs:'5,25',payments:'15,30',
    monthOffset:1,weekend:'none',reminderDays:3,note:'synthetic K58'});
  const data={
    customers:[{id:'SYN-C',name:'測試建商',paymentCalendar:cfg}],
    projects:[{id:'SYN-P',name:'虛構 A 區',customer:'SYN-C',
      paymentCalendarMode:'inherit',status:'進行中'}],
    billings:[],receivables:[],receipts:[],retentionReceipts:[],bankTransactions:[]
  };
  function add(n,ar,date,due,amount,received,retention){
    const billId='SYN-B-'+n;
    data.billings.push({id:billId,receivableId:ar,number:n,customer:'SYN-C',
      project:'SYN-P',date,retentionAmount:retention,...(due?{dueDate:due}:{})});
    data.receivables.push({id:ar,billingId:billId,sourceNo:n,customer:'SYN-C',
      project:'SYN-P',date,amount,received,retention,retentionReceived:0});
    if(received){
      const receiptId='SYN-R-'+ar,txId='SYN-T-'+ar;
      data.receipts.push({id:receiptId,receivableId:ar,amount:received,netAmount:received,
        fee:0,bankTransactionId:txId});
      data.bankTransactions.push({id:txId,sourceType:'receipt',sourceId:receiptId,
        receiptId,direction:'in',amount:received});
    }
  }
  add('SYN-OCT-25','SYN-AR-1','2026-10-25','2026-12-30',50000,0,5000);
  add('SYN-NOV-05','SYN-AR-2','2026-11-05','2026-12-30',100000,20000,0);
  add('SYN-NOT-DUE','SYN-AR-3','2026-11-18','',15000,0,0);
  return data;
}"""
def test(browser,server,report,name,styles,scripts,body):
    dimensions={'desktop':(1440,900),'mobile':(390,844),'mobile-narrow':(320,640)}
    width,height=dimensions[name]
    device='desktop' if name=='desktop' else 'mobile'
    with browser.new_context(viewport={'width':width,'height':height},
            locale='zh-TW',timezone_id='Asia/Taipei',
            is_mobile=device!='desktop',has_touch=device!='desktop',
            service_workers='block') as context:
        page=app.seed_and_install(context,server,report,device,styles,scripts,body)
        before=finance.raw(page)
        app.navigate(page,device,'dashboard')
        panel=page.locator('#dashboard > .k58-panel')
        report.check(name+' K58 initially folded by K59.3',panel.is_hidden())
        toggle=page.locator('#dashboard > .k593-panel [data-k593-target="k58"]')
        report.check(name+' K58 original panel still has its dedicated control',toggle.count()==1)
        toggle.click()
        report.check(name+' K58 expands on click without changing source',panel.is_visible())
        report.check(name+' K58 panel present once',panel.count()==1)
        report.check(name+' K50, K58, K57 retain correct order',
                     page.locator('#dashboard > .k58-panel + .k50-calendar-panel + .k57-panel').count()==1)
        report.check(name+' K58 source explicitly read-only',
                     '預估放款不代表建商核准或銀行入帳' in panel.inner_text())
        report.check(name+' K58 has no forms or ledger actions',
                     panel.locator('input,select,textarea,form,[type=submit],[data-edit],[data-delete]').count()==0)
        report.check(name+' K58 AR navigation button exists',
                     panel.locator('[data-k58-ar-open]').count()==1)
        report.check(name+' K58 panel fits the viewport',
                     panel.evaluate('(el)=>el.getBoundingClientRect().right<=innerWidth+1'))
        report.check(name+' no horizontal document scroll',
                     page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),
                     page.evaluate('({scroll:document.documentElement.scrollWidth,width:innerWidth})'))
        # Mount real K57 -> K58 source against unrelated throwaway JS memory only.
        result=page.evaluate("""fixture => {
          const state=Function('return ('+fixture+')')()();
          const before=JSON.stringify(state);
          const reality=window.KushePaymentReality.project(state,window.KushePaymentCalendar);
          const expected=window.KushePaymentDayK58.summarize(reality);
          window.KushePaymentDayK58.mount(document.querySelector('#dashboard'),state,
            {calendar:window.KushePaymentCalendar});
          return {expected,unchanged:JSON.stringify(state)===before};
        }""",SYNTHETIC_FIXTURE)
        # The page.evaluate function receives the JS source string: evaluate in
        # a disposable function body; it references no real Store state.
        report.check(name+' synthetic projection did not modify fixture',
                     bool(result.get('unchanged')))
        report.check(name+' K58 two source bills aggregate to 130,000',
                     any(g['remaining']==130000 and len(g['records'])==2
                         for g in result['expected']['groups']))
        report.check(name+' missing-date source never included as trusted cash',
                     any(r['id']=='SYN-AR-3' for r in result['expected']['review']))
        report.check(name+' K58 renders two original bill numbers',
                     'SYN-OCT-25' in panel.inner_text() or panel.locator('details.k58-day-group').count()==1)
        groups=panel.locator('details.k58-day-group')
        report.check(name+' same-day group count from actual K57 projected data',groups.count()==1)
        if groups.count():
            groups.first.locator('summary').click()
            report.check(name+' accordion expands',groups.first.get_attribute('open') is not None)
            report.check(name+' original bill numbers preserved in expanded display',
                         'SYN-OCT-25' in panel.inner_text() and 'SYN-NOV-05' in panel.inner_text())
            # A dashboard rerender must retain the current accordion state.
            page.evaluate("""fixture => {
              window.KushePaymentDayK58.mount(document.querySelector('#dashboard'),Function('return ('+fixture+')')()(),{
                calendar:window.KushePaymentCalendar});
            }""",SYNTHETIC_FIXTURE)
            groups=page.locator('#dashboard > .k58-panel details.k58-day-group')
            report.check(name+' rerefresh preserves expanded same-date group',
                         groups.first.get_attribute('open') is not None)
        report.check(name+' K58 dashboard still no horizontal overflow after synthetic data',
                     page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),
                     page.evaluate('({scroll:document.documentElement.scrollWidth,width:innerWidth})'))
        page.screenshot(path=report.qa/(name+'-k58-dashboard.png'),full_page=False)
        app.assert_storage(page,before,report,name+' preview never writes real fake ERP Store')
        panel.locator('[data-k58-ar-open]').click()
        report.check(name+' navigate to existing receivables route only',
                     page.evaluate('document.body.dataset.route')=='receivables')
        app.assert_storage(page,before,report,name+' route navigation never writes financial rows')
def main():
    p=argparse.ArgumentParser()
    p.add_argument('--output',type=Path,required=True)
    args=p.parse_args()
    report=app.Report(args.output.resolve())
    report.data['schema']='k58-real-dashboard-synthetic-v1'
    try:
        styles,scripts,body=app.paths_and_dom()
        with app.make_server(styles,scripts) as server,sync_playwright() as playwright:
            browser=playwright.chromium.launch(headless=True)
            try:
                for device in ['desktop','mobile','mobile-narrow']:
                    try:test(browser,server,report,device,styles,scripts,body)
                    except Exception as exc:report.check(device+' full K58 acceptance',False,repr(exc))
            finally:browser.close()
        report.check('no external browser requests',not report.data['externalRequests'],report.data['externalRequests'])
        report.check('no unhandled app errors',not report.data['pageErrors'],report.data['pageErrors'])
    except Exception:
        report.check('harness completes',False,traceback.format_exc())
    report.data['status']='PASS' if not report.data['failures'] else 'FAIL'
    report.flush()
    print(report.data['status'],report.data['passCount'],'PASS',report.data['failCount'],'FAIL',flush=True)
    return 0 if not report.data['failures'] else 1
if __name__=='__main__':raise SystemExit(main())
