"""Check a previously paid house, one new house and duplicate daily sources offline."""
import copy
import json
import os
import runpy
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'
base = runpy.run_path(str(ROOT / '.k816n-tests/browser.py'))
shared = base['shared']

# Reuse the no-write settlement harness. Only expose additional readers needed by the reports.
SETUP = base['SETUP'].replace("'commissionSourceReviews',", """
       'commissionSourceReviews','dailyAttendanceReviews','payrollTransferIssue','payrollPaymentTruth',
       'allowanceAccountingRows','invoiceAllowanceRows','invoiceRows','billingFinancialState',
       'receivableFinancialState','projectCustomerDeductions','materialLineAmount','subcontractPaymentIssue',
       'receiptCashAmount','unbilledWork',""")


def cases(seed):
    yield 'normal', seed
    for field in ('commissions', 'attendance'):
        draft = copy.deepcopy(seed)
        source = next(r for r in draft[field] if r['date'] == '2026-11-02')
        assert source['sourceType'] == 'daily-log' and source['sourceId'] and source['employee'] == 'E'
        draft[field].append(dict(source, id='SYN-DUPLICATE'))
        yield field, draft


def report(page, mobile, case):
    page.evaluate("""async () => {
      showRoute('reports');
      await KusheReports.activate();
      const month = document.querySelector('#reportsMonth');
      month.value = '2026-11';
      month.dispatchEvent(new Event('change', {bubbles:true}));
    }""")
    if mobile:
        card = page.locator('#reportsApp .reports-project-card')
        fields = [card.locator('dd').nth(2), card.locator('dd').nth(5), card.locator('header > strong')]
    else:
        cells = page.locator('#reportsApp .reports-project-table tbody tr td')
        fields = [cells.nth(i) for i in (3, 6, 7)]
    for locator, amount in zip(fields, (2900, 2900, 6100)):
        assert locator.is_visible()
        if case == 'normal':
            assert base['amount'](locator) == amount, locator.inner_text()
        else:
            assert locator.inner_text().strip() == '待核對', (case, locator.inner_text())
    page.evaluate("KusheReports.deactivate()")


def settlement(page, case):
    page.evaluate("async () => {showRoute('commissions'); await KusheCommissions.activate()}")
    page.locator('[data-workforce-tab=commissions]').click()
    page.locator('#projectCommissionSettlementOpen').click()
    form = page.locator('#projectSettlementForm')
    form.locator('[name=employeeId]').select_option('E')
    form.locator('[name=projectId]').select_option('P')
    select_all = form.locator('[data-settlement-select-all]')
    submit = form.locator('button[type=submit]')
    amount = form.locator('.project-settlement-summary strong')
    # A was already paid before creating the synthetic copies.
    a = form.locator('[data-settlement-house="A"]')
    assert a.is_visible() and a.is_disabled() and not a.is_checked()
    b = form.locator('[data-settlement-house="B"]')
    if case == 'normal':
        assert b.is_visible() and b.is_enabled() and b.is_checked()
        assert base['amount'](amount) == 300 and submit.is_enabled()
        b.click()
        assert submit.is_disabled() and base['amount'](amount) == 0
        select_all.click()
        assert b.is_checked() and submit.is_enabled() and base['amount'](amount) == 300
    else:
        notice = form.locator('[data-settlement-conflicts]')
        assert notice.is_visible() and 'B' in notice.inner_text()
        assert not form.locator('[data-settlement-house]:enabled').count()
        assert not form.locator('[data-settlement-house]:checked').count()
        assert select_all.is_disabled() and submit.is_disabled() and base['amount'](amount) == 0
        form.dispatch_event('submit')
        assert submit.is_disabled() and not page.evaluate('attempts.length')


def check(browser, markup, mobile, case, data):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors = []
    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile,
                             has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda req: errors.append(req.url))
        page = ctx.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_default_timeout(6000)
        page.set_content(markup)
        page.evaluate(shared['ISOLATE'])
        page.add_script_tag(path=JS / 'erp-store.js')
        before = page.evaluate(SETUP, data)
        page.evaluate("() => {KusheKpi.attrs=()=>''}")
        for name in ('dashboard', 'reports', 'commissions'):
            page.add_script_tag(path=JS / f'{name}.js')
        report(page, mobile, case)
        if case != 'attendance':
            settlement(page, case)
        assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == before
        assert not errors and not page.evaluate('attempts.length'), (errors, page.evaluate('attempts'))
        print('PASS', width, case, 'project costs, profit, no network or writes')


if __name__ == '__main__':
    seed = json.loads(subprocess.check_output(['node', '.k816n-tests/payroll.cjs', '--browser-seed'], cwd=ROOT))
    markup = shared['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for mobile in (False, True):
                for scenario in cases(seed):
                    check(chromium, markup, mobile, *scenario)
        finally:
            chromium.close()
