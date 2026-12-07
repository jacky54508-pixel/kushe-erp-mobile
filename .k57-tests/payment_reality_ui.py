#!/usr/bin/env python3
"""K57 desktop/mobile isolated actual dashboard, original synthetic Store only."""
import argparse,sys,traceback
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.p41-k35-tests'))
import interface_acceptance as app
from interface_acceptance import finance

def check(browser,server,report,name,styles,scripts,body):
 w,h={'desktop':(1440,900),'mobile':(390,844),'mobile-narrow':(320,640)}[name]
 device='desktop' if name=='desktop' else 'mobile'
 with browser.new_context(viewport={'width':w,'height':h},locale='zh-TW',timezone_id='Asia/Taipei',
      is_mobile=device=='mobile',has_touch=device=='mobile',service_workers='block') as context:
  page=app.seed_and_install(context,server,report,device,styles,scripts,body)
  original=finance.raw(page)
  app.navigate(page,device,'dashboard')
  panel=page.locator('#dashboard > .k57-panel')
  report.check(name+' K57 initially folded by K59.3',panel.is_hidden())
  toggle=page.locator('#dashboard > .k593-panel [data-k593-target="k57"]')
  report.check(name+' K57 original panel still has dedicated control',toggle.count()==1)
  toggle.click()
  report.check(name+' K57 opens with its original source data',panel.is_visible())
  report.check(name+' K57 panel exists once',panel.count()==1)
  report.check(name+' forecast remains and K57 is adjacent',page.locator('#dashboard > .k50-calendar-panel + .k57-panel').count()==1)
  report.check(name+' K57 clearly labels expected vs bank-verified', '預計放款不等於實際入帳' in panel.inner_text())
  report.check(name+' K57 projection has no form inputs or destructive controls',
    panel.locator('input,textarea,select,[type=submit],[data-delete],[data-edit]').count()==0)
  report.check(name+' K57 links to real receivables module',
    panel.locator('[data-k57-ar-open]').count()==1)
  report.check(name+' mobile and desktop panel does not overflow horizontally',
    panel.evaluate('el=>({left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right,width:innerWidth})')['right']<=w+1)
  report.check(name+' panel layout page does not create horizontal document scroll',
    page.evaluate('()=>document.documentElement.scrollWidth<=innerWidth+1'),
    page.evaluate('()=>({scroll:document.documentElement.scrollWidth,inner:innerWidth})'))
  groups=panel.locator('.k57-project-group')
  report.check(name+' original synthetic AR records are represented',
    panel.locator('[data-k57-ar]').count()==len(finance.public(page).get('receivables',[])))
  report.check(name+' group count is no greater than original AR record count',groups.count()<=panel.locator('[data-k57-ar]').count())
  if groups.count():
   groups.first.locator('summary').click()
   report.check(name+' project group expands on click',groups.first.get_attribute('open') is not None)
   page.screenshot(path=report.qa/(name+'-k57-payment-reality.png'),full_page=False)
  app.assert_storage(page,original,report,name+' K57 view-only no accounting commits')
  panel.locator('[data-k57-ar-open]').click()
  report.check(name+' navigate to existing AR module without posting',
    page.evaluate("()=>document.body.dataset.route")== 'receivables')
  app.assert_storage(page,original,report,name+' K57 navigation cannot mutate accounting')

def main():
 parser=argparse.ArgumentParser();parser.add_argument('--output',type=Path,required=True);args=parser.parse_args()
 report=app.Report(args.output.resolve())
 report.data['schema']='K57-real-UI-readonly-synthetic-v1'
 try:
  styles,scripts,body=app.paths_and_dom()
  with app.make_server(styles,scripts) as server,sync_playwright() as pw:
   browser=pw.chromium.launch(headless=True)
   try:
    for device in ['desktop','mobile','mobile-narrow']:
     try:check(browser,server,report,device,styles,scripts,body)
     except Exception as exc:report.check(device+' K57 actual dashboard',False,repr(exc))
   finally:browser.close()
  report.check('no external browser requests',not report.data['externalRequests'],report.data['externalRequests'])
  report.check('no unhandled app errors',not report.data['pageErrors'],report.data['pageErrors'])
 except Exception as exc:
  report.check('browser test harness completes',False,traceback.format_exc())
 report.data['status']='PASS' if not report.data['failures'] else 'FAIL'
 report.flush()
 print(report.data['status'],report.data['passCount'],'PASS',report.data['failCount'],'FAIL',flush=True)
 return 0 if not report.data['failures'] else 1
if __name__=='__main__':raise SystemExit(main())
