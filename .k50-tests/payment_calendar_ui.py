#!/usr/bin/env python3
"""K50 isolated UI smoke: full K47 original shell, customer/project forms, dashboard and safety."""
import argparse,sys
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.p41-k35-tests'))
import interface_acceptance as app
from interface_acceptance import finance

def check(browser,server,report,device,styles,scripts,body):
 w,h=app.VIEWPORTS[device]
 with browser.new_context(viewport={'width':w,'height':h},locale='zh-TW',timezone_id='Asia/Taipei',
  is_mobile=device=='mobile',has_touch=device=='mobile',service_workers='block') as context:
  page=app.seed_and_install(context,server,report,device,styles,scripts,body)
  # Existing ERP asks confirmation when cancelling a modified form; accept discard in this synthetic test.
  page.on('dialog',lambda dialog:dialog.accept())
  initial=finance.raw(page)
  app.navigate(page,device,'projects')
  page.locator('#newCustomer').click()
  form=page.locator('#customerMasterForm')
  form.wait_for(state='visible')
  mode=form.locator('[name=paymentCalendarMode]')
  report.check(device+' customer billing calendar selection exists',mode.count()==1)
  mode.select_option('override')
  cutoff=form.locator('[name=paymentCalendarCutoffs]')
  cutoff.fill('5,25')
  form.locator('[name=paymentCalendarPayments]').fill('15,30')
  report.check(device+' form accepts two billing cutoffs',cutoff.input_value()=='5,25')
  report.check(device+' billing schedule rule visible',form.locator('.k50-calendar-rule').is_visible())
  form.locator('[data-close-detail]').first.click() if form.locator('[data-close-detail]').count() else page.locator('.customer-master-form-modal [data-close-detail]').first.click()
  page.locator('#customerMasterForm').wait_for(state='hidden')
  page.locator('#newProject').click()
  project=page.locator('#projectMasterForm')
  project.wait_for(state='visible')
  report.check(device+' project inherits billing schedule',project.locator('[name=paymentCalendarMode]').input_value()=='inherit')
  project.locator('[name=paymentCalendarMode]').select_option('override')
  report.check(device+' override input appears',project.locator('[name=paymentCalendarCutoffs]').is_visible())
  project.locator('.project-master-modal [data-close-detail]').first.click() if project.locator('.project-master-modal [data-close-detail]').count() else page.locator('.project-master-modal [data-close-detail]').first.click()
  app.navigate(page,device,'dashboard')
  report.check(device+' dashboard has schedule reminder section',page.locator('#dashboard .k50-calendar-panel').count()==1)
  report.check(device+' no invented payment status', '預計日期' in page.locator('#dashboard .k50-calendar-panel').inner_text())
  app.assert_storage(page,initial,report,device+' K50 no save on form cancel')
def main():
 p=argparse.ArgumentParser();p.add_argument('--output',type=Path,required=True);args=p.parse_args()
 report=app.Report(args.output.resolve());report.data['schema']='k50-isolated-ui-v1'
 try:
  styles,scripts,body=app.paths_and_dom()
  with app.make_server(styles,scripts) as server,sync_playwright() as pw:
   browser=pw.chromium.launch(headless=True)
   try:
    for d in ['desktop','mobile']:
     try:check(browser,server,report,d,styles,scripts,body)
     except Exception as exc:report.check(d+' full UI smoke',False,str(exc))
   finally: browser.close()
  report.check('no network',not report.data['externalRequests'],report.data['externalRequests'])
  report.check('no browser exception',not report.data['pageErrors'],report.data['pageErrors'])
 except Exception as exc:report.check('harness completes',False,str(exc))
 report.data['status']='PASS' if not report.data['failures'] else 'FAIL';report.flush()
 print(report.data['status'],report.data['passCount'],'PASS',report.data['failCount'],'FAIL')
 return int(bool(report.data['failures']))
if __name__=='__main__':raise SystemExit(main())
