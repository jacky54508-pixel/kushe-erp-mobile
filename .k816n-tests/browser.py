"""Offline payroll and commission previews using the actual Store and one synthetic settlement."""
import json
import os
import runpy
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'
shared = runpy.run_path(str(ROOT / '.k816m-tests/browser.py'))

SETUP = """async data => {
  const reader = window.KuSheERPStore;
  await reader.loadEphemeralSnapshot(data, {userId:'SYN'});
  const store = {load:async()=>{}};
  for (const name of ['num','getState','masterOptions','monthlyPayrollGroups','employeePerformanceSummary',
       'commissionReleasePool','salaryPaymentPlan','customerDisplayName','projectCommissionSettlementPreview',
       'commissionSourceReviews','dailyWorkAmount','grossFromUntaxed','payrollHistoryLock',
       'dailyLogPayrollDeleteLock','commissionBillingLink','manualCommissionBillingAmounts']) {
    store[name] = reader[name];
  }
  for (const name of ['addSalaryPayment','addProjectCommissionSettlement']) {
    store[name] = () => {attempts.push(name); throw new Error(name)};
  }
  window.KuSheERPStore = Object.freeze(store);
  window.KusheKpi = {register(){}};
  window.KushePhase1 = {toast:message=>attempts.push(message)};
  document.querySelector('#loginView').hidden = true;
  document.querySelector('#appShell').hidden = false;
  window.showRoute = route => {
    document.body.dataset.route = route;
    document.querySelectorAll('.app-view').forEach(view => {
      view.hidden = view.dataset.view !== route;
      view.classList.toggle('is-active', !view.hidden);
    });
  };
  return JSON.stringify(store.getState());
}"""


def amount(locator):
    assert locator.is_visible()
    return int(''.join(char for char in locator.inner_text() if char.isdigit()))


def payroll(page, mobile):
    page.evaluate("async () => { showRoute('payroll'); await KushePayroll.activate(); }")
    assert page.evaluate("""() => {
      const [group] = KuSheERPStore.monthlyPayrollGroups();
      return [group.total,group.paid,group.outstanding];
    }""") == [2900, 600, 2300]
    row = page.locator('.payroll-mobile-card' if mobile else '.payroll-desktop-table tbody tr')
    assert row.count() == 1 and '2026-11' in row.inner_text()
    values = row.locator('.payroll-mobile-fields dd' if mobile else 'td.num')
    assert [amount(values.nth(i).locator('b') if not mobile and i == 4 else values.nth(i))
            for i in (1, 2, 4)] == [2000, 300, 2300]
    row.locator('[data-salary-pay]').click()
    form = page.locator('#salaryPaymentForm')

    def totals(total, debit):
        assert form.locator('[name=amount]').input_value() == str(total)
        assert amount(form.locator('#salaryPaymentSelectedTotal')) == total
        assert amount(form.locator('#salaryPaymentAmountPreview')) == total
        assert amount(form.locator('#salaryActualDebit')) == debit
        assert form.locator('button[type=submit]').is_enabled()
        assert not form.locator('[data-cp-feedback]').is_visible()

    totals(2000, 2000)
    form.locator('[data-cp-expand]').click()
    pick = form.locator('[name=commissionSelection]')
    assert pick.count() == 1 and pick.is_visible() and pick.is_enabled() and not pick.is_checked()
    assert form.locator('.cp-source-house b').inner_text() == 'B'
    assert amount(form.locator('.cp-source-row > strong')) == 300
    assert pick.input_value() == page.evaluate("""() => KuSheERPStore.commissionReleasePool()
        .find(r=>r.house==='B' && r.unlocked && !r.settled).allocationKey""")
    pick.check()
    totals(2300, 2300)
    form.locator('[name=fee]').fill('15')
    totals(2300, 2315)
    form.locator('[name=feePayer]').select_option('recipient')
    totals(2300, 2300)
    form.locator('[data-cp-clear]').click()
    totals(2000, 2000)
    form.locator('[data-cp-all]').click()
    assert pick.is_checked()
    totals(2300, 2300)
    assert form.locator('.erp-detail-body').evaluate('el => el.scrollWidth <= el.clientWidth + 2')
    form.locator('[data-close-detail]').click()


def project(page):
    page.evaluate("""async () => {
      KushePayroll.deactivate();
      showRoute('commissions');
      await KusheCommissions.activate();
    }""")
    page.locator('[data-workforce-tab=commissions]').click()
    page.locator('#projectCommissionSettlementOpen').click()
    form = page.locator('#projectSettlementForm')
    form.locator('[name=employeeId]').select_option('E')
    form.locator('[name=projectId]').select_option('P')
    form.locator('[data-settlement-select-all]').click()
    a, b = (form.locator(f'[data-settlement-house="{key}"]') for key in ('A', 'B'))
    assert a.is_visible() and a.is_disabled() and not a.is_checked()
    assert b.is_visible() and b.is_enabled() and b.is_checked()
    assert form.locator('.project-settlement-body').evaluate('''body => {
      const rect = s => body.querySelector(s).getBoundingClientRect();
      return rect('.project-settlement-houses').bottom <= rect('.project-settlement-payment').top
        && body.scrollWidth <= body.clientWidth + 2;
    }''')
    b.click()
    assert not b.is_checked() and not a.is_checked()
    assert amount(form.locator('.project-settlement-summary strong')) == 0
    assert form.locator('button[type=submit]').is_disabled()
    form.locator('[data-settlement-select-all]').click()
    assert b.is_checked() and not a.is_checked()
    assert amount(form.locator('.project-settlement-summary strong')) == 300
    assert not form.locator('.project-settlement-blockers').count()
    assert form.locator('button[type=submit]').is_enabled()
    form.locator('footer [data-settlement-close]').click()


def check(browser, html, seed, mobile):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors = []
    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile,
                             has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda request: errors.append(request.url))
        page = ctx.new_page()
        page.set_default_timeout(5000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_content(html)
        page.evaluate(shared['ISOLATE'])
        page.add_script_tag(path=JS / 'erp-store.js')
        initial = page.evaluate(SETUP, seed)
        for name in ('commissions', 'payroll-commission-picker', 'payroll'):
            page.add_script_tag(path=JS / f'{name}.js')
        payroll(page, mobile)
        project(page)
        assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == initial
        assert not page.evaluate('attempts') and not errors, (page.evaluate('attempts'), errors)
        print('PASS', width, 'A already paid, B selectable, wages 2000 + B 300, fee preview, no writes')


if __name__ == '__main__':
    data = json.loads(subprocess.check_output(['node', '.k816n-tests/payroll.cjs', '--browser-seed'], cwd=ROOT))
    markup = shared['shell']()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for touch in (False, True):
                check(browser, markup, data, touch)
        finally:
            browser.close()
