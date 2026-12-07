#!/usr/bin/env python3
"""K59.1 true Chromium mobile/desktop isolated fake Store and K57 projection."""
import argparse,sys,traceback
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.p41-k35-tests'))
import interface_acceptance as app
from interface_acceptance import finance
FIXTURE=r"""() => {
 const cal=window.KushePaymentCalendar;
 const rule=cal.normalize({enabled:true,cutoffs:'5,25',payments:'15,30',
   monthOffset:1,weekend:'none',reminderDays:3,note:'synthetic'});
 const data={customers:[{id:'SYN-C',name:'虛構建商',paymentCalendar:rule}],
   projects:[{id:'SYN-P',name:'虛構案場',customer:'SYN-C',paymentCalendarMode:'inherit',
     status:'進行中'}],
   billings:[],receivables:[],receipts:[],retentionReceipts:[],bankTransactions:[]};
 function add(no,ar,date,due,amount,received,verified=true){
   const billId='SYN-B-'+no;
   data.billings.push({id:billId,number:no,receivableId:ar,project:'SYN-P',customer:'SYN-C',
     date,retentionAmount:0,...(due?{dueDate:due}:{})});
   data.receivables.push({id:ar,billingId:billId,sourceNo:no,project:'SYN-P',customer:'SYN-C',
     date,amount,received,retention:0,retentionReceived:0});
   if(received){
     const rid='SYN-R-'+ar,tid='SYN-T-'+ar;
     data.receipts.push({id:rid,receivableId:ar,amount:received,fee:0,netAmount:received,
       ...(verified?{bankTransactionId:tid}:{})});
     if(verified)data.bankTransactions.push({id:tid,sourceType:'receipt',sourceId:rid,
       receiptId:rid,direction:'in',amount:received});
   }
 }
 add('SYN-EXPLICIT','SYN-A1','2026-11-05','2026-12-16',5000,0);
 add('SYN-ESTIMATE','SYN-A2','2026-11-25','',7000,0);
 add('SYN-NO-DATE','SYN-A3','2026-11-18','',6000,0);
 add('SYN-REVIEW','SYN-A4','2026-11-05','2026-12-16',5000,1000,false);
 add('SYN-SETTLED','SYN-A5','2026-11-05','2026-12-16',1000,1000,true);
 return data;
}"""
def case(browser,server,report,name,styles,scripts,body):
    dims={'desktop':(1440,900),'mobile':(390,844),'mobile-narrow':(320,640)}
    width,height=dims[name]
    device='desktop' if name=='desktop' else 'mobile'
    with browser.new_context(viewport={'width':width,'height':height},
         locale='zh-TW',timezone_id='Asia/Taipei',is_mobile=device!='desktop',
         has_touch=device!='desktop',service_workers='block') as ctx:
        page=app.seed_and_install(ctx,server,report,device,styles,scripts,body)
        original=finance.raw(page)
        app.navigate(page,device,'dashboard')
        panel=page.locator('#dashboard > .k59-coverage-panel')
        compact=page.locator('#dashboard > .k592-panel')
        tool=page.locator('#dashboard > .k593-panel')
        report.check(name+' K59.3 original-section toggles present',tool.count()==1 and
          tool.locator('[data-k593-target]').count()==3)
        report.check(name+' K58 K50 and K57 are folded by default',
          all(page.locator('#dashboard > .'+cls).is_hidden() for cls in
            ['k58-panel','k50-calendar-panel','k57-panel']))
        report.check(name+' K59.2 compact panel exists once',compact.count()==1)
        report.check(name+' K59.1 original panel initially collapsed',panel.is_hidden())
        report.check(name+' K59.2 contains exactly four KPI cards',
          compact.locator('[data-k592-select]').count()==4)
        compact.locator('[data-k592-original]').click()
        report.check(name+' K59.1 can be reopened unchanged',panel.is_visible())
        report.check(name+' K59.1 panel exists once',panel.count()==1)
        report.check(name+' K59 K58 K50 K57 layout retains existing adjacency',
          page.locator('#dashboard > .k59-coverage-panel + .k58-panel + .k50-calendar-panel + .k57-panel').count()==1)
        report.check(name+' existing K58 and K57 panels survive',
          page.locator('#dashboard > .k58-panel').count()==1 and
          page.locator('#dashboard > .k57-panel').count()==1)
        report.check(name+' no editable fields inside K59 panel',
          panel.locator('form,input,textarea,select,[type=submit],[data-write],[data-edit]').count()==0)
        report.check(name+' explicit source-only warning',
          '不為舊單補日期' in panel.inner_text())
        report.check(name+' body fits viewport',
          page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),
          page.evaluate('({scroll:document.documentElement.scrollWidth,width:innerWidth})'))
        result=page.evaluate("""src => {
          const create=Function('return ('+src+')')();
          const data=create(),before=JSON.stringify(data);
          const k57=window.KushePaymentReality.project(data,window.KushePaymentCalendar);
          const stats=window.KushePaymentDateCoverageK59.summarize(k57);
          window.KushePaymentDateCoverageK59.mount(document.querySelector('#dashboard'),data,
            {calendar:window.KushePaymentCalendar});
          window.KushePaymentCompactK592.mount(document.querySelector('#dashboard'),data,
            {calendar:window.KushePaymentCalendar,today:'2026-12-07'});
          return {stats,unchanged:JSON.stringify(data)===before};
        }""",FIXTURE)
        stats=result['stats']
        report.check(name+' source stays unchanged after projecting',result['unchanged'])
        report.check(name+' confirmed and estimated are separate one each',
          stats['confirmed']==1 and stats['estimated']==1)
        report.check(name+' one missing and one review, one settled',
          stats['missing']==1 and stats['review']==1 and stats['settled']==1)
        report.check(name+' three eligible, two with dates, coverage 67%',
          stats['eligibleUnpaid']==3 and stats['withDate']==2 and stats['coveragePercent']==67)
        report.check(name+' K59 panel groups by original IDs',
          panel.locator('details.k59-coverage-group').count()==1)
        report.check(name+' verified K59.2 monetary forecast is 12000',
          'NT$12,000' in compact.inner_text())
        # Save the default CLOSED executive layout with synthetic data.
        if panel.is_visible():
            compact.locator('[data-k592-original]').click()
        report.check(name+' default compact view hides long legacy list',panel.is_hidden())
        compact.scroll_into_view_if_needed()
        # Frame the entire executive card area BELOW the fixed app header on mobile.
        page.evaluate("""() => {
          const panel=document.querySelector('#dashboard > .k592-panel');
          if(panel){
            const top=panel.getBoundingClientRect().top+window.scrollY;
            window.scrollTo(0,Math.max(0,top-(innerWidth<=600?175:140)));
          }
        }""")
        page.screenshot(path=report.qa/(name+'-k592-compact.png'),full_page=False)
        compact.locator('[data-k592-original]').click()
        report.check(name+' prior K59.1 detail returns after screenshot',panel.is_visible())
        compact.locator('[data-k592-select="missing"]').click()
        missing_view=compact.locator('[data-k592-view="missing"]')
        report.check(name+' missing date tile reveals the missing group',
          missing_view.is_visible() and missing_view.locator('details.k592-group').count()==1)
        missing_view.locator('details.k592-group summary').first.click()
        report.check(name+' missing date tile expands the original missing bill',
          'SYN-NO-DATE' in missing_view.inner_text())
        compact.locator('[data-k592-select="month"]').click()
        report.check(name+' month tile shows dated bill groups only',
          compact.locator('[data-k592-view="month"]').is_visible() and
          compact.locator('[data-k592-view="missing"]').is_hidden())
        compact.locator('[data-k592-select="overdue"]').click()
        report.check(name+' overdue tile shows only confirmed originals',
          compact.locator('[data-k592-view="overdue"]').is_visible() and
          'NT$0' in compact.locator('[data-k592-select="overdue"]').inner_text())
        # K59.4: same active tile opens on first press, closes on second press.
        compact.locator('[data-k592-select="overdue"]').click()
        report.check(name+' second click on selected KPI folds long detail',
          compact.locator('[data-k592-details]').is_hidden() and
          compact.get_attribute('data-k592-selection')=='' and
          compact.locator('[data-k592-select="overdue"]').get_attribute('aria-pressed')=='false')
        report.check(name+' other K59.3 payment sections stay independently folded',
          all(page.locator('#dashboard > .'+cls).is_hidden() for cls in
            ['k58-panel','k50-calendar-panel','k57-panel']))
        page.evaluate("""src => {
          const f=Function('return ('+src+')')();
          window.KushePaymentCompactK592.mount(document.querySelector('#dashboard'),f(),
            {calendar:window.KushePaymentCalendar,today:'2026-12-07'});
        }""",FIXTURE)
        report.check(name+' rerender preserves KPI closed state',
          compact.locator('[data-k592-details]').is_hidden() and
          compact.get_attribute('data-k592-selection')=='')
        compact.locator('[data-k592-select="overdue"]').click()
        report.check(name+' third click reopens same KPI and original data',
          compact.locator('[data-k592-details]').is_visible() and
          compact.locator('[data-k592-view="overdue"]').is_visible() and
          compact.get_attribute('data-k592-selection')=='overdue')
        compact.locator('[data-k592-select="missing"]').click()
        compact.locator('[data-k592-select="missing"]').click()
        report.check(name+' missing-date long list folds on reclick',
          compact.locator('[data-k592-details]').is_hidden() and
          compact.get_attribute('data-k592-selection')=='')
        compact.locator('[data-k592-select="overdue"]').click()
        report.check(name+' reselected overdue restores source panel after missing collapse',
          compact.locator('[data-k592-view="overdue"]').is_visible())
        # K59.1 may already be visible: preserve that state rather than toggle it closed.
        if panel.is_hidden():
            compact.locator('[data-k592-original]').click()
        report.check(name+' K59.2 original detail reopen works',panel.is_visible())
        group=panel.locator('details.k59-coverage-group').first
        group.locator('summary').click()
        report.check(name+' group expands',group.get_attribute('open') is not None)
        report.check(name+' each fictitious unsettled original still visible',
          all(x in panel.inner_text() for x in
              ['SYN-EXPLICIT','SYN-ESTIMATE','SYN-NO-DATE','SYN-REVIEW']))
        report.check(name+' K58/K50/K57 unchanged after opening coverage',
          page.locator('#dashboard > .k58-panel + .k50-calendar-panel + .k57-panel').count()==1)
        page.evaluate("""src => {
          const create=Function('return ('+src+')')();
          const data=create();
          window.KushePaymentDateCoverageK59.mount(document.querySelector('#dashboard'),
            data,{calendar:window.KushePaymentCalendar});
          window.KushePaymentCompactK592.mount(document.querySelector('#dashboard'),
            data,{calendar:window.KushePaymentCalendar,today:'2026-12-07'});
        }""",FIXTURE)
        report.check(name+' re-render preserves open original group',
          panel.locator('details.k59-coverage-group').first.get_attribute('open') is not None)
        report.check(name+' K59.2 preserves selected KPI on rerender',
          compact.get_attribute('data-k592-selection')=='overdue')
        report.check(name+' K59.2 preserves original visibility on rerender',
          panel.is_visible())
        report.check(name+' no overflow after actual synthetic data',
          page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),
          page.evaluate('({scroll:document.documentElement.scrollWidth,width:innerWidth})'))
        page.screenshot(path=report.qa/(name+'-k59-coverage.png'),full_page=False)
        app.assert_storage(page,original,report,name+' read-only projection does not write Store')
        panel.locator('[data-k59-ar-open]').click()
        report.check(name+' navigation to actual receivables module',
          page.evaluate('document.body.dataset.route')=='receivables')
        app.assert_storage(page,original,report,name+' navigation never posts accounting changes')

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    report=app.Report(args.output.resolve())
    report.data['schema']='K59.1-coverage-synthetic-v1'
    try:
        styles,scripts,body=app.paths_and_dom()
        with app.make_server(styles,scripts) as server,sync_playwright() as pw:
            browser=pw.chromium.launch(headless=True)
            try:
                for device in ['desktop','mobile','mobile-narrow']:
                    try:case(browser,server,report,device,styles,scripts,body)
                    except Exception as e:report.check(device+' K59.1 full browser',False,repr(e))
            finally:browser.close()
        report.check('no external requests',not report.data['externalRequests'],report.data['externalRequests'])
        report.check('no browser JS errors',not report.data['pageErrors'],report.data['pageErrors'])
    except Exception:
        report.check('K59 browser harness completes',False,traceback.format_exc())
    report.data['status']='PASS' if not report.data['failures'] else 'FAIL'
    report.flush()
    print(report.data['status'],report.data['passCount'],'PASS',report.data['failCount'],'FAIL',flush=True)
    return 0 if not report.data['failures'] else 1
if __name__=='__main__':raise SystemExit(main())
