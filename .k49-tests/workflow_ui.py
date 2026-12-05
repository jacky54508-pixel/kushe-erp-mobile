#!/usr/bin/env python3
"""K49.1 browser-only workflow audit on the exact production K47 application.
Synthetic fixtures and localhost resources exclusively. No ERP source modified.
"""
import argparse
import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.p41-k35-tests'))
import interface_acceptance as app
from interface_acceptance import finance

MODULES=[
    ('commissions','#commissionsView'),
    ('billings','#billingsView'),
    ('receivables','#receivablesView'),
    ('payroll','#payrollView'),
]

def check_device(browser,server,report,device,styles,scripts,body):
    width,height=app.VIEWPORTS[device]
    with browser.new_context(viewport={'width':width,'height':height},locale='zh-TW',
         timezone_id='Asia/Taipei',is_mobile=device=='mobile',
         has_touch=device=='mobile',service_workers='block') as context:
        page=app.seed_and_install(context,server,report,device,styles,scripts,body)
        baseline=finance.raw(page)
        for module,view in MODULES:
            label=device+' '+module
            try:
                app.navigate(page,device,module)
                page.locator(view).wait_for(state='visible')
                info=app.geometry(page,view)
                report.check(label+' layout fits viewport',info['documentWidth']<=width+1
                    and info['view']['left']>=-1 and info['view']['right']<=width+1 and not info['overflow'],info)
                if module=='billings':
                    boxes=page.locator('#billingsApp .billing-desktop-list .commission-table-wrap')
                    if device=='desktop' and boxes.count():
                        info=boxes.first.evaluate("""node=>{
                            const table=node.querySelector('.billing-list-table');
                            const r=node.getBoundingClientRect();
                            return {windowWidth:innerWidth,left:r.left,right:r.right,
                                scrollWidth:node.scrollWidth,clientWidth:node.clientWidth,
                                tableRight:table?.getBoundingClientRect().right||0};
                        }""")
                        report.check(label+' K43 list does not need horizontal swipe',
                            info['scrollWidth']<=info['clientWidth']+1
                            and info['right']<=info['windowWidth']+1,info)
                if module=='receivables':
                    group=page.locator('#receivablesApp .ar-k343-project-group').filter(
                        has=page.locator('[data-ar-record="ar:SYN-K30-BILL-A-AR"]')).first
                    if group.count():
                        if not group.evaluate('e=>e.open'):
                            group.locator(':scope > summary').click()
                        record=page.locator('[data-ar-record="ar:SYN-K30-BILL-A-AR"]')
                        if not record.evaluate('e=>e.open'):
                            record.locator(':scope > summary').click()
                        report.check(label+' original invoice remains expandable',
                            record.evaluate('e=>e.open') is True)
                if module=='payroll':
                    exp=page.locator(view+' [data-salary-expand]:visible').first
                    if exp.count():
                        exp.click()
                        report.check(label+' salary history expands',exp.get_attribute('aria-expanded')=='true')
                        exp.click()
                        report.check(label+' salary history closes',exp.get_attribute('aria-expanded')=='false')
                if module=='commissions':
                    report.check(label+' daily entry is accessible',
                        page.locator(view+' button:visible, '+view+' input:visible').count()>0)
                app.assert_storage(page,baseline,report,label+' read-only inspection')
                page.screenshot(path=report.qa/(device+'-'+module+'.png'),full_page=False)
                report.data['cases'].append({'device':device,'module':module,'complete':True})
            except Exception as error:
                report.check(label+' workflow completes',False,str(error))
                page.screenshot(path=report.qa/(device+'-'+module+'-error.png'),full_page=False)
        app.assert_storage(page,baseline,report,device+' complete read-only audit')

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--output',required=True,type=Path)
    args=parser.parse_args()
    report=app.Report(args.output.resolve())
    report.data['schema']='k49-1-workflow-audit-v1'
    try:
        styles,scripts,body=app.paths_and_dom()
        with app.make_server(styles,scripts) as server,sync_playwright() as pw:
            browser=pw.chromium.launch(headless=True)
            try:
                for device in ['desktop','mobile']:
                    check_device(browser,server,report,device,styles,scripts,body)
            finally:
                browser.close()
        report.check('no requests to external services',not report.data['externalRequests'],report.data['externalRequests'])
        report.check('no uncaught browser exceptions',not report.data['pageErrors'],report.data['pageErrors'])
        report.check('all 8 module/device cases complete',len(report.data['cases'])==8,report.data['cases'])
    except Exception as exc:
        report.check('harness completes',False,str(exc))
    finally:
        report.data['status']='PASS' if not report.data['failures'] else 'FAIL'
        report.flush()
        print(report.data['status'],report.data['passCount'],'PASS',report.data['failCount'],'FAIL',flush=True)
    return 0 if report.data['status']=='PASS' else 1

if __name__=='__main__':
    raise SystemExit(main())
