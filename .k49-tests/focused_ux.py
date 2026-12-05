#!/usr/bin/env python3
"""K49.2 focused UX checks on real K47 UI, synthetic isolated app only.
Checks navigation/filter persistence, input-method behavior, compact mobile viewport,
focus-safe dialogs, and presentation without any accounting commits.
"""
import argparse,json,sys
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.p41-k35-tests'))
import interface_acceptance as app
from interface_acceptance import finance

def inspect(browser,server,report,device,styles,scripts,body):
    width,height=app.VIEWPORTS[device]
    with browser.new_context(viewport={'width':width,'height':height},
       locale='zh-TW',timezone_id='Asia/Taipei',is_mobile=device=='mobile',
       has_touch=device=='mobile',service_workers='block') as context:
        page=app.seed_and_install(context,server,report,device,styles,scripts,body)
        snapshot=finance.raw(page)
        app.navigate(page,device,'billings')
        page.locator('#billingsView').wait_for(state='visible')
        month=page.locator('#billingMonthFilter')
        report.check(device+' billings month filter exists',month.count()==1)
        if month.count():
            month.fill('2026-10')
            month.dispatch_event('change')
            page.wait_for_timeout(300)
            current=page.locator('#billingMonthFilter').input_value()
            report.check(device+' month filter preserves selected month',current=='2026-10',current)
        customer=page.locator('#billingCustomerFilter')
        report.check(device+' customer filter is present',customer.count()==1)
        # Review the original billing drawer without entering payment or saving data.
        details=page.locator('[data-billing-detail]:visible')
        if details.count():
            details.first.click()
            dialog=page.locator('.erp-detail-overlay:visible').first
            dialog.wait_for(state='visible')
            report.check(device+' billing detail dialog visible',dialog.count()==1)
            close=dialog.locator('[data-close-detail]:visible').first
            if close.count():
                close.click()
                dialog.wait_for(state='hidden')
            else:
                report.check(device+' detail modal has a close control',False)
            if month.count() and page.locator('#billingMonthFilter').count():
                report.check(device+' billing filter retained after opening/closing detail',
                    page.locator('#billingMonthFilter').input_value()=='2026-10')
        if device=='mobile':
            # Small effective visual viewport models the space consumed by a soft keyboard.
            page.set_viewport_size({'width':390,'height':510})
            page.wait_for_timeout(100)
            app.navigate(page,device,'commissions')
            view=page.locator('#commissionsView')
            report.check(device+' compact viewport keeps daily module rendered',view.is_visible())
            openers=page.locator('#addCommission:visible')
            if openers.count():
                openers.first.click()
                form=page.locator('#dailyWorkForm:visible')
                if form.count():
                    report.check(device+' daily form accessible with compact screen',form.is_visible())
                    controls=form.locator('input:visible, textarea:visible, select:visible, button:visible')
                    report.check(device+' daily form has interactive controls',controls.count()>0)
                    submit=form.locator('button[type=submit]:visible').first
                    if submit.count():
                        submit.scroll_into_view_if_needed(timeout=4000)
                        b=submit.bounding_box()
                        report.check(device+' daily submit remains reachable in short viewport',
                          bool(b and b['y']>=-2 and b['y']+b['height']<=510+2),b)
                    closer=page.locator('.erp-detail-overlay [data-close-detail]:visible, #dailyWorkForm [data-close-detail]:visible, .commission-drawer [data-close-detail]:visible').first
                    if closer.count():
                        closer.click()
                else:
                    # The daily module may open a different existing editor.
                    report.check(device+' daily editor opened in compact viewport',
                        page.locator('[role=dialog]:visible, .erp-detail-overlay:visible, .commission-drawer:visible').count()>0)
            page.screenshot(path=report.qa/'mobile-compact-daily.png',full_page=False)
        app.assert_storage(page,snapshot,report,device+' K49.2 all interactions remain read-only')

def main():
    a=argparse.ArgumentParser();a.add_argument('--output',type=Path,required=True);v=a.parse_args()
    report=app.Report(v.output.resolve())
    report.data['schema']='k49-2-complete-ux-v1'
    try:
        styles,scripts,body=app.paths_and_dom()
        with app.make_server(styles,scripts) as server,sync_playwright() as pw:
            browser=pw.chromium.launch(headless=True)
            try:
                for d in ['desktop','mobile']:
                    try: inspect(browser,server,report,d,styles,scripts,body)
                    except Exception as error: report.check(d+' focused workflow completes',False,str(error))
            finally: browser.close()
        report.check('no remote request',not report.data['externalRequests'],report.data['externalRequests'])
        report.check('no page exception',not report.data['pageErrors'],report.data['pageErrors'])
    except Exception as error: report.check('harness completion',False,str(error))
    report.data['status']='PASS' if not report.data['failures'] else 'FAIL'
    report.flush()
    print(report.data['status'],report.data['passCount'],'PASS',report.data['failCount'],'FAIL')
    return int(bool(report.data['failures']))
if __name__=='__main__':raise SystemExit(main())
