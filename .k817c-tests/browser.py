"""K81.7C. Offline salary controls and the last unpaid house, with synthetic records only."""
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
amount = base['amount']
SETUP = base['SETUP'].replace(
    "'addSalaryPayment',", "'addSalaryPayment','updateSalaryPayment','deleteSalaryPayment',"
)
CASES = ('normal', 'full', 'mixed', 'lost', 'wrong')


def preview_b(page, host):
    host.locator('[data-salary-pay]').click()
    form = page.locator('#salaryPaymentForm')
    submit = form.locator('button[type=submit]')
    assert submit.is_disabled()
    form.locator('[data-cp-expand]').click()
    pick = form.locator('[name=commissionSelection]')
    assert pick.count() == 1 and pick.is_visible() and pick.is_enabled() and not pick.is_checked()
    assert form.locator('.cp-source-house b').inner_text() == 'B'
    assert pick.input_value() == page.evaluate("""() => KuSheERPStore.commissionReleasePool()
        .find(r => r.house === 'B' && r.unlocked && !r.settled).allocationKey""")
    pick.check()
    assert submit.is_enabled() and amount(form.locator('#salaryPaymentSelectedTotal')) == 600
    assert form.locator('[name=amount]').input_value() == '600'
    form.locator('[name=fee]').fill('15')
    assert amount(form.locator('#salaryActualDebit')) == 615
    form.locator('[data-cp-clear]').click()
    assert submit.is_disabled() and not pick.is_checked()
    form.locator('[data-close-detail]').click()


def payroll(page, mobile, case, seed):
    page.evaluate("async () => { showRoute('payroll'); await KushePayroll.activate(); }")
    host = page.locator('.payroll-mobile-list' if mobile else '.payroll-desktop-table')
    assert host.is_visible() and '2026-11' in host.inner_text()
    value = (host.locator('.payroll-mobile-fields dd').nth(4) if mobile
             else host.locator('td.payroll-current-payable b'))
    button = host.locator('.payroll-action-pay')
    review = case in ('mixed', 'lost', 'wrong')
    assert value.is_visible() and button.is_visible()
    if review:
        assert value.inner_text().strip() == '待核對'
        assert host.locator('.commission-status.is-warning').filter(has_text='待核對').is_visible()
        assert button.is_disabled() and not host.locator('[data-salary-pay]').count()
        assert not host.locator('[data-salary-adjust]').count()
        assert host.locator('[data-salary-pdf-blocked]').is_disabled()
    elif case == 'normal':
        assert amount(value) == 600 and button.is_enabled()
        preview_b(page, host)
    else:
        assert amount(value) == 0 and button.is_disabled()

    toggle = host.locator('[data-salary-expand][aria-label*="2026-11"]')
    toggle.click()
    assert toggle.get_attribute('aria-expanded') == 'true'
    notice = host.locator('[data-payroll-evidence-review]')
    if review:
        assert notice.is_visible() and '付款待核對' in notice.inner_text()
        assert '原紀錄保留' in notice.inner_text()
        assert host.get_by_text('待核對（唯讀）', exact=True).count() == len(seed['salaryPayments'])
        assert not host.locator('[data-salary-edit], [data-salary-delete]').count()
        assert not page.locator('#salaryPaymentForm').count()
    else:
        assert not notice.count()
        assert host.locator('[data-salary-delete]:enabled').count() == len(seed['salaryPayments']) > 0
    toggle.click()
    assert toggle.get_attribute('aria-expanded') == 'false'


def check(browser, markup, mobile, case, seed):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors = []
    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile,
                             has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda req: errors.append(req.url))
        page = ctx.new_page()
        page.set_default_timeout(6000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_content(markup)
        page.evaluate(shared['ISOLATE'])
        page.add_script_tag(path=JS / 'erp-store.js')
        initial = page.evaluate(SETUP, seed)
        for name in ('commissions', 'payroll-commission-picker', 'payroll'):
            page.add_script_tag(path=JS / f'{name}.js')
        payroll(page, mobile, case, seed)
        assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == initial
        assert not errors and not page.evaluate('attempts.length'), (errors, page.evaluate('attempts'))
        print('PASS', width, case, 'payroll, no network or writes')


if __name__ == '__main__':
    data = json.loads(subprocess.check_output(['node', '.k817c-tests/verify.cjs', '--seeds'], cwd=ROOT))
    html = shared['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for touch in (False, True):
                for name in CASES:
                    check(chromium, html, touch, name, data[name])
        finally:
            chromium.close()
