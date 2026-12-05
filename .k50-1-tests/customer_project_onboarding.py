#!/usr/bin/env python3
"""K50.1 full customer/project onboarding acceptance via the released ERP forms.

Uses the installed K35 isolated, loopback-only auth/network fixture. Creates only
synthetic customers and projects within fresh temporary browser profiles. Never
logs into production, touches backups, connects to Supabase, or changes main.
"""
import argparse
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.p41-k35-tests'))
import interface_acceptance as app
from interface_acceptance import finance

UNCHANGED=['billings','receivables','receipts','retentionReceipts',
           'payables','payments','salaryPayments','bankTransactions',
           'invoices','commissions','payroll','materials','materialUsages',
           'dailyLogs','inventoryReceipts']

def check(browser,server,report,device,styles,scripts,body):
    width,height=app.VIEWPORTS[device]
    with browser.new_context(viewport={'width':width,'height':height},
        locale='zh-TW', timezone_id='Asia/Taipei', is_mobile=device=='mobile',
        has_touch=device=='mobile', service_workers='block') as context:
        page=app.seed_and_install(context,server,report,device,styles,scripts,body)
        page.on('dialog',lambda d:d.accept())
        source=finance.public(page)
        assert isinstance(source,dict),'Synthetic store inaccessible'
        app.navigate(page,device,'projects')
        page.locator('#newCustomer:visible').click()
        form=page.locator('#customerMasterForm:visible')
        form.wait_for(state='visible')
        label='SYN-K50-1-建設公司'
        form.locator('[name=name]').fill(label)
        form.locator('[name=paymentCalendarMode]').select_option('override')
        form.locator('[name=paymentCalendarCutoffs]').fill('5,25')
        form.locator('[name=paymentCalendarPayments]').fill('15,30')
        form.locator('[name=paymentCalendarOffset]').select_option('1')
        form.locator('[name=paymentCalendarReminder]').fill('3')
        form.locator('button[type=submit]').click()
        page.locator('#customerMasterForm').wait_for(state='hidden')
        customer=next((r for r in finance.public(page)['customers'] if r.get('name')==label),None)
        report.check(device+' customer saved through actual form',customer is not None)
        if not customer:raise RuntimeError('Customer form did not save synthetic entity')
        config=customer.get('paymentCalendar') or {}
        report.check(device+' two billing and payment days saved',
            config.get('cutoffs')=='5,25' and config.get('payments')=='15,30',config)

        page.locator('#newProject:visible').click()
        project=page.locator('#projectMasterForm:visible')
        project.wait_for(state='visible')
        project_name='SYN-K50-1-工程案場'
        project.locator('[name=name]').fill(project_name)
        project.locator('[name=customer]').select_option(str(customer['id']))
        mode=project.locator('[name=paymentCalendarMode]').input_value()
        report.check(device+' new project inherits customer rule',mode=='inherit',mode)
        project.locator('button[type=submit]').click()
        page.locator('#projectMasterForm').wait_for(state='hidden')
        after=finance.public(page)
        created=next((r for r in after['projects'] if r.get('name')==project_name and r.get('customer')==customer['id']),None)
        report.check(device+' new project saved through actual form',created is not None)
        if not created:raise RuntimeError('Project form did not save synthetic entity')
        report.check(device+' project inherits without duplicating or overwriting customer rule',
            created.get('paymentCalendarMode')=='inherit'
            and not created.get('paymentCalendar'))

        # The ERP fixture fixes time to 2026-10-20. An October billing cycle
        # with next-month payout produces November dates in the home calendar.
        app.navigate(page,device,'dashboard')
        panel=page.locator('#dashboard .k50-calendar-panel')
        panel.wait_for(state='visible')
        panel_text=panel.inner_text()
        report.check(device+' live schedule shown for synthetic project',
            project_name in panel_text,panel_text[:550])
        report.check(device+' next month expected payment appears',
            ('2026-11-15' in panel_text or '2026-11-30' in panel_text),panel_text[:550])
        report.check(device+' schedule is clearly marked as projected not actual income',
            '預計' in panel_text and ('銀行' in panel_text or '實際' in panel_text))

        for key in UNCHANGED:
            report.check(device+' no change to existing '+key,source.get(key)==after.get(key))
        report.data['cases'].append({'device':device,'customerSaved':True,'projectSaved':True,
                                     'reminderVisible':True})
        page.screenshot(path=report.qa/(device+'-k50-reminder.png'),full_page=False)

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--output',type=Path,required=True)
    args=p.parse_args()
    report=app.Report(args.output.resolve())
    report.data['schema']='k50-1-full-onboarding-acceptance-v1'
    report.data['fixture']='fresh isolated synthetic browser profiles only'
    report.data['remoteAuthenticationTested']=False
    report.data['remoteSyncTested']=False
    try:
        styles,scripts,body=app.paths_and_dom()
        with app.make_server(styles,scripts) as server,sync_playwright() as pw:
            browser=pw.chromium.launch(headless=True)
            try:
                for device in ['desktop','mobile']:
                    try:check(browser,server,report,device,styles,scripts,body)
                    except Exception as exc:report.check(device+' complete synthetic onboarding',False,str(exc))
            finally:browser.close()
        report.check('no external network requests',not report.data['externalRequests'],
                     report.data['externalRequests'])
        report.check('no uncaught page exception',not report.data['pageErrors'],
                     report.data['pageErrors'])
        report.check('both device end-to-end flows complete',len(report.data['cases'])==2,
                     report.data['cases'])
    except Exception as exc:
        report.check('test harness completion',False,str(exc))
    report.data['status']='PASS' if not report.data['failures'] else 'FAIL'
    report.flush()
    print(report.data['status'],report.data['passCount'],'PASS',report.data['failCount'],'FAIL',flush=True)
    return 0 if not report.data['failures'] else 1
if __name__=='__main__':
    raise SystemExit(main())
