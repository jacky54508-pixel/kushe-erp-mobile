"""Offline work and salary date notices on the desktop and mobile layouts."""
import os
from pathlib import Path
import runpy

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
labor = runpy.run_path(str(ROOT / '.k817y2-tests/browser.py'))
base, shared = labor['base'], labor['shared']
DEC, JAN, UNKNOWN = '2026-12-32', '2027-01-00', '2027/01/02'
WORK = '#commissionsApp details[data-date-review="workforce"]'
PAY = '#payrollApp details[data-date-review="payroll"]'

# The shared synthetic store has no writers. Stub only the read models needed
# for manual commissions and payroll presentation. No login, sync or app boot.
SETUP = """() => {
  window.KusheAuthGate.canView = module => ['commissions','payroll'].includes(module);
  window.KuSheERPStore = Object.freeze({...KuSheERPStore,
    commissionBillingLink: () => ({kind:'manual'}),
    grossFromUntaxed: n => Math.round(n * 1.05),
    payrollHistoryLock: () => ({locked:false}),
    salaryPaymentPlan: () => ({allowed:false, currentPayable:0, locked:[]})});
}"""


def fixture(damaged):
    data = labor['example']('clean')
    data['employees'].append(dict(id='F', name='合成乙員'))
    data['projects'].append(dict(id='B', name='合成乙案', customer='C2'))
    if damaged:
        data['attendance'][0]['date'] = DEC
        data['commissions'][0]['date'] = JAN
        data['commissions'].append(dict(id='PENDING', date=UNKNOWN, employee='F', project='B',
                                        status='未列入薪資', untaxedAmount=1000, rate=45, commission=450))
    return data


def review(page, selector, *dates):
    panel = page.locator(selector)
    assert panel.count() == int(bool(dates)), (selector, dates)
    if not dates:
        return
    assert panel.is_visible()
    summary = panel.locator(':scope > summary')
    assert summary.inner_text().strip()
    if not panel.evaluate('el => el.open'):
        summary.click()
    assert panel.evaluate("""el => {
      const r=el.getBoundingClientRect();
      return el.open && r.left>=-1 && r.right<=innerWidth+1 && el.scrollWidth<=el.clientWidth+2;
    }"""), selector
    text = panel.inner_text()
    assert {d for d in (DEC, JAN, UNKNOWN) if d in text} == set(dates), text
    summary.click()


def check(browser, width):
    mobile = width == 390
    errors = []
    with browser.new_context(viewport={'width': width, 'height': 844 if mobile else 1000},
                             is_mobile=mobile, has_touch=mobile, offline=True, service_workers='block',
                             locale='zh-TW', timezone_id='Asia/Taipei', reduced_motion='reduce') as context:
        context.route('**/*', lambda route: route.abort())
        context.on('request', lambda req: errors.append(req.url))
        page = context.new_page()
        page.set_default_timeout(5000)
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.clock.set_fixed_time('2027-01-02T04:00:00Z')
        page.set_content(shared['shell']())
        for setup in (base['isolate'], shared['STORE'], base['SETUP'], labor['STORE'], SETUP):
            page.evaluate(setup)
        clean, damaged = fixture(False), fixture(True)
        page.evaluate('data => loadExample(data)', clean)
        for name in ('dashboard', 'commissions', 'payroll'):
            page.add_script_tag(path=ROOT / 'assets/js' / (name+'.js'))
        page.evaluate("async()=>{showView('commissions');await KusheCommissions.activate()}")
        review(page, WORK)
        page.evaluate('data => loadExample(data)', damaged)
        for tab in ('daily', 'attendance', 'commissions', 'summary'):
            page.locator(f'[data-workforce-tab="{tab}"]').click()
            review(page, WORK, JAN, UNKNOWN)
        page.locator('#commissionEmployeeFilter').select_option('E')
        review(page, WORK, JAN)
        page.locator('#commissionMonthFilter').fill('2026-12')
        review(page, WORK, DEC)
        page.locator('#commissionProjectFilter').select_option('B')
        review(page, WORK)
        page.locator('#commissionEmployeeFilter').select_option('')
        review(page, WORK, UNKNOWN)
        page.locator('#commissionClearFilters').click()
        review(page, WORK, JAN, UNKNOWN)
        page.locator('#commissionQueryFilter').fill('合成技師')
        page.locator('[data-workforce-tab="commissions"]').click()
        review(page, WORK, JAN)
        assert page.evaluate('window.fixture') == damaged
        page.evaluate("async()=>{KusheCommissions.deactivate();showView('payroll');await KushePayroll.activate()}")
        review(page, PAY, DEC, JAN)
        assert page.evaluate('window.fixture') == damaged
        page.evaluate('data => loadExample(data)', clean)
        review(page, PAY)
        assert page.evaluate('window.fixture') == clean
        assert not errors and not page.evaluate('attempts.length'), errors
        print('PASS', width, 'four tabs, filters, payroll status, clean refresh and unchanged data')


if __name__ == '__main__':
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for size in (1440, 390):
                check(chromium, size)
        finally:
            chromium.close()
