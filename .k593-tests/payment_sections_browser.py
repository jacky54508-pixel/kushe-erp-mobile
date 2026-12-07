#!/usr/bin/env python3
"""K59.3 real Chromium desktop, mobile and 320px: hide/reopen all old panels. Synthetic Store only."""
import argparse,sys,traceback
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.p41-k35-tests'))
import interface_acceptance as app
from interface_acceptance import finance
def case(browser,server,report,name,styles,scripts,body):
    dim={'desktop':(1440,900),'mobile':(390,844),'narrow':(320,640)}
    width,height=dim[name]
    device='desktop' if name=='desktop' else 'mobile'
    with browser.new_context(viewport={'width':width,'height':height},locale='zh-TW',
        timezone_id='Asia/Taipei',is_mobile=device!='desktop',
        has_touch=device!='desktop',service_workers='block') as context:
        page=app.seed_and_install(context,server,report,device,styles,scripts,body)
        before=finance.raw(page)
        app.navigate(page,device,'dashboard')
        controller=page.locator('#dashboard > .k593-panel')
        card=page.locator('#dashboard > .k592-panel')
        report.check(name+' K59.3 controls visible once',controller.count()==1 and controller.is_visible())
        report.check(name+' original K59.2 all four cards visible',card.count()==1 and
          card.locator('[data-k592-select]').count()==4 and card.is_visible())
        report.check(name+' three distinct original toggle buttons',controller.locator('button[data-k593-target]').count()==3)
        report.check(name+' K59.1 + K58 + K50 + K57 originals preserve adjacency',
          page.locator('#dashboard > .k59-coverage-panel + .k58-panel + .k50-calendar-panel + .k57-panel').count()==1)
        for key,selector in [
          ('k58','#dashboard > .k58-panel'),
          ('k50','#dashboard > .k50-calendar-panel'),
          ('k57','#dashboard > .k57-panel')
        ]:
            target=page.locator(selector)
            button=controller.locator('[data-k593-target="'+key+'"]')
            report.check(name+' '+key+' original exists but hidden by default',
              target.count()==1 and target.is_hidden() and button.get_attribute('aria-expanded')=='false')
            button.click()
            report.check(name+' '+key+' source opens on demand',
              target.is_visible() and button.get_attribute('aria-expanded')=='true')
            button.click()
            report.check(name+' '+key+' source collapses again',
              target.is_hidden() and button.get_attribute('aria-expanded')=='false')
        # Test two independent originals open at once without disturbing K59.2.
        controller.locator('[data-k593-target="k58"]').click()
        controller.locator('[data-k593-target="k57"]').click()
        report.check(name+' K58 and K57 open while K50 stays folded',
          page.locator('#dashboard > .k58-panel').is_visible() and
          page.locator('#dashboard > .k57-panel').is_visible() and
          page.locator('#dashboard > .k50-calendar-panel').is_hidden())
        report.check(name+' original K57 check controls remain intact',
          page.locator('#dashboard > .k57-panel [data-k57-ar-open]').count()==1)
        report.check(name+' original K58 check controls remain intact',
          page.locator('#dashboard > .k58-panel [data-k58-ar-open]').count()==1)
        snapshot=finance.public(page)
        page.evaluate("""data=>{
          window.KushePaymentCalendar.mount('#dashboard',data);
        }""",snapshot)
        controller=page.locator('#dashboard > .k593-panel')
        report.check(name+' full dashboard rerender leaves one control panel',
          controller.count()==1)
        report.check(name+' rerender restores both opened source panels',
          page.locator('#dashboard > .k58-panel').is_visible() and
          page.locator('#dashboard > .k57-panel').is_visible())
        report.check(name+' rerender retains folded K50 independently',
          page.locator('#dashboard > .k50-calendar-panel').is_hidden())
        report.check(name+' K59.2 four-card UI remains accessible after rerender',
          card.is_visible() and card.locator('[data-k592-select]').count()==4)
        controller.locator('[data-k593-target="k58"]').click()
        controller.locator('[data-k593-target="k57"]').click()
        report.check(name+' final compact layout hides original three',
          all(page.locator('#dashboard > .'+x).is_hidden() for x in
              ['k58-panel','k50-calendar-panel','k57-panel']))
        report.check(name+' no document horizontal scrolling after toggle and rerender',
          page.evaluate('document.documentElement.scrollWidth<=innerWidth+1'),
          page.evaluate('({scroll:document.documentElement.scrollWidth,width:innerWidth})'))
        card.scroll_into_view_if_needed()
        page.screenshot(path=report.qa/(name+'-k593-compact.png'),full_page=False)
        app.assert_storage(page,before,report,name+' toggling sections never writes Store')
        app.navigate(page,device,'receivables')
        report.check(name+' original receivables route still works',
          page.evaluate('document.body.dataset.route')=='receivables')
        app.assert_storage(page,before,report,name+' receivables navigation does not post accounts')
def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    report=app.Report(args.output.resolve())
    report.data['schema']='K59.3-compact-home-original-panels-v1'
    try:
        styles,scripts,body=app.paths_and_dom()
        with app.make_server(styles,scripts) as server,sync_playwright() as playwright:
            browser=playwright.chromium.launch(headless=True)
            try:
                for device in ['desktop','mobile','narrow']:
                    try:case(browser,server,report,device,styles,scripts,body)
                    except Exception as exc:report.check(device+' K59.3 full browser acceptance',False,repr(exc))
            finally:browser.close()
        report.check('no external requests',not report.data['externalRequests'],report.data['externalRequests'])
        report.check('no browser console errors',not report.data['pageErrors'],report.data['pageErrors'])
    except Exception:
        report.check('K59.3 browser harness completes',False,traceback.format_exc())
    report.data['status']='PASS' if not report.data['failures'] else 'FAIL'
    report.flush()
    print(report.data['status'],report.data['passCount'],'PASS',report.data['failCount'],'FAIL',flush=True)
    return 0 if not report.data['failures'] else 1
if __name__=='__main__':raise SystemExit(main())
