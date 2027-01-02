"""Check the live DOM against synthetic, in-memory snapshots in offline Chromium."""
import json
import os
from pathlib import Path
import runpy
import subprocess

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ui = runpy.run_path(str(ROOT / '.k817t-tests/browser.py'))
JS = ROOT / 'assets/js'
DEC, JAN, FEB = '2026-12', '2027-01', '2027-02'
SAMPLES = """
const {sample}=require('./.k817w-tests/receipts.cjs');
Promise.all(['pending','posted'].map(sample)).then(rows=>console.log(JSON.stringify(rows)))
  .catch(e=>{console.error(e);process.exitCode=1});
"""
# Mount the period toolbar without starting authentication, navigation or sync.
boot = "if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>{void boot()},{once:true});else void boot();"
app = (JS / 'app.js').read_text(encoding='utf-8')
assert app.count(boot) == 1
app = app.replace(boot, 'setupPeriod();')


def home(page, ledger, posted):
    before = page.evaluate('snapshot()')
    page.evaluate("document.body.dataset.route='dashboard'")
    page.add_script_tag(path=JS / 'dashboard.js')
    page.add_script_tag(content=app)
    page.evaluate('KusheDashboard.init()')
    picker = page.locator('#dashboardMonth')

    def check(period, amount):
        assert picker.input_value() == period
        assert page.locator('#todayLabel').text_content() == '首頁月份 ' + period
        assert page.locator('#principalSources h2').text_content() == period + ' 已收本金來源'
        assert page.evaluate('KusheDashboard.getState().collected') == amount

    check(DEC, 400)
    options = picker.locator('option')
    assert options.count() == 24 and options.first.get_attribute('value') == DEC
    page.evaluate("""KushePhase1.syncDashboardPeriod({attendance:[
      {date:'2027-02-29'},{date:'2027-13-01'},{date:'2029-01-01'}
    ]})""")
    assert options.count() == 24 and options.first.get_attribute('value') == DEC
    page.clock.set_fixed_time('2026-12-31T16:00:00Z')
    page.evaluate("window.dispatchEvent(new Event('focus'))")
    check(JAN, 0)
    assert before == page.evaluate('snapshot()')

    ledger.update(data=posted, sync_version=2, updated_at='2')
    page.evaluate('row=>refreshExample(row)', ledger)
    before = page.evaluate('snapshot()')
    page.evaluate("window.dispatchEvent(new Event('kushe:data-updated'))")
    check(JAN, 400)
    picker.select_option(DEC)
    check(DEC, 0)
    page.clock.set_fixed_time('2027-01-31T16:00:00Z')
    page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
    check(DEC, 0)
    assert options.first.get_attribute('value') == FEB
    picker.select_option(FEB)
    check(FEB, 0)
    assert before == page.evaluate('snapshot()')


def receipts(page):
    page.evaluate(ui['MOUNT'])
    for module in ('receivable-cheques', 'retention-claims', 'billing-groups', 'billing-allowance-ui',
                   'receivable-list', 'receivable-detail-k342', 'receivable-project-groups-k343',
                   'receivable-list-k344', 'receivable-finance-ui-k3444', 'billing'):
        page.add_script_tag(path=JS / (module + '.js'))
    page.evaluate('KusheReceivables.activate()')
    rows = page.locator('#receivablesApp [data-ar-record]')
    assert rows.count() == 1
    mobile = page.viewport_size['width'] == 390
    fields = page.locator('#receivablesApp ' + ('.mobile-filter-more' if mobile else '.ar-filter-more'))
    assert fields.is_visible()
    fields.evaluate("el=>el.addEventListener('toggle',()=>{window.filtersOpened=el.open},{once:true})")
    fields.locator('summary').click()
    page.wait_for_function('window.filtersOpened')

    def controls():
        assert fields.evaluate('el=>el.open')
        month = fields.locator('#receivableReceiptMonth, #mobileReceivableReceiptMonth')
        basis = fields.locator('#receivableReceiptBasis, #mobileReceivableReceiptBasis')
        assert basis.locator('option').all_text_contents() == ['入帳優先', '收款日（含代收）', '銀行入帳日']
        for field in (month, basis):
            assert field.is_visible()
            assert field.evaluate('el=>{const r=el.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1}')
        return month, basis

    for expected_month, expected_basis, count in [
            (DEC, '', 0), (DEC, 'collection', 1), (DEC, 'bank', 0),
            (JAN, 'bank', 1), (JAN, 'collection', 0), (JAN, '', 1)]:
        month, basis = controls()
        if month.input_value() != expected_month:
            month.fill(expected_month)
        else:
            basis.select_option(expected_basis)
        # Both responsive layouts must reflect the same selection after the redraw.
        for field, value in [('Month', expected_month), ('Basis', expected_basis)]:
            values = page.locator('#receivableReceipt' + field + ', #mobileReceivableReceipt' + field)
            assert values.evaluate_all('els=>els.map(el=>el.value)') == [value, value]
        assert rows.count() == count, (expected_month, expected_basis, rows.count())

    page.locator('[data-receivable-view="employee_cash"]:visible').first.click()
    card = page.locator('.employee-cash-mobile-card' if mobile else '.employee-cash-row')
    page.locator('#employeeCashMonth').fill(DEC)
    assert card.count() == 1
    page.locator('#employeeCashMonthBasis').select_option('handover')
    assert card.count() == 0
    page.locator('#employeeCashMonth').fill(JAN)
    assert card.count() == 1
    assert all(date in card.text_content() for date in ('2026-12-31', '2027-01-01'))


def check(browser, html, width, pending, posted):
    mobile = width == 390
    errors = []
    ledger = dict(data=pending, sync_version=1, updated_at='1')
    with browser.new_context(viewport={'width': width, 'height': 844 if mobile else 1000},
                             is_mobile=mobile, has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda req: errors.append(req.url))
        ctx.expose_function('readExample', lambda: ledger)
        ctx.expose_function('writeExample', lambda *args: errors.append('unexpected write'))
        page = ctx.new_page()
        page.set_default_timeout(7500)
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.clock.set_fixed_time('2026-12-31T15:59:59Z')
        page.set_content(html)
        page.evaluate(ui['shared']['ISOLATE'])
        page.add_script_tag(path=JS / 'erp-store.js')
        page.evaluate(ui['offline']['SETUP'], ledger)
        page.add_script_tag(path=JS / 'banks.js')
        home(page, ledger, posted)
        before = page.evaluate('snapshot()')
        receipts(page)
        assert before == page.evaluate('snapshot()')
        assert not page.evaluate('prepared.length || attempts.length')
        assert not errors, errors
        print('PASS', width, 'Taipei rollover, historical selection, six receipt filters, employee dates, no writes')


if __name__ == '__main__':
    samples = json.loads(subprocess.check_output(['node', '-e', SAMPLES], cwd=ROOT))
    markup = ui['shared']['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for size in (1440, 390):
                check(chromium, markup, size, *samples)
        finally:
            chromium.close()
