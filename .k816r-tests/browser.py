"""Offline desktop/mobile checks of the actual payroll KPIs, reconciliation and print page."""
import base64
import copy
import json
import os
import re
import runpy
import subprocess
from pathlib import Path
from urllib.parse import quote

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'
shared = runpy.run_path(str(ROOT / '.k816m-tests/browser.py'))
SETUP = """async seed => {
  const reader = window.KuSheERPStore, store = {load:async()=>{}};
  await reader.loadEphemeralSnapshot(seed, {userId:'SYN'});
  for (const name of ['num','getState','isEphemeralMode','monthlyPayrollGroups','payrollPaymentTruth',
       'payrollTransferIssue','salaryPaymentPlan','allowanceAccountingRows','commissionSourceReviews',
       'invoiceRows','invoiceAllowanceRows','customerDisplayName','dailyWorkAmount','projectCustomerDeductions',
       'projectCustomerDeductionCost','materialLineAmount','subcontractPaymentIssue','receiptCashAmount',
       'billingFinancialState','receivableFinancialState','unbilledWork']) store[name]=reader[name];
  window.KuSheERPStore = Object.freeze(store);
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
  window.dashboard = month => {
    showRoute('dashboard');
    KusheDashboard.render(KusheDashboard.readSnapshot(month));
  };
  return JSON.stringify(store.getState());
}"""


def cases(seeds):
    yield 'multi', seeds['multi'], 'normal', -915
    orphan = copy.deepcopy(seeds['multi'])
    orphan['commissionSettlements'] = []
    yield 'orphan', orphan, 'missing-source', None
    yield 'recipient', seeds['recipient'], 'normal', -600
    mismatch = copy.deepcopy(seeds['company'])
    mismatch['bankTransactions'][0]['employeeNetAmount'] = 585
    yield 'net', mismatch, 'conflict', None
    income = dict(id='SYN-IN', bankId='SYN-K46-BANK', date='2026-12-07', type='收入', direction='in', amount=100)
    regular = copy.deepcopy(seeds['regular'])
    regular['bankTransactions'].append(income)
    yield 'mixed', regular, 'normal', -515
    yield 'missing', dict(regular, bankTransactions=[]), 'missing-bank', None
    yield 'missing-with-income', dict(regular, bankTransactions=[income]), 'missing-bank', None


def clean(value):
    return re.sub(r'NT|[\s,$]', '', value)


def payroll(page, month, total, paid):
    expected = [str(total), str(paid), str(total-paid)] if paid is not None else [str(total), '待核對', '待核對']
    page.evaluate('m => dashboard(m)', month)
    summary = page.locator('#payrollSummary strong')
    assert [clean(v) for v in summary.all_text_contents()] == expected
    page.evaluate("""async month => {
      showRoute('reports');
      await KusheReports.activate();
      const picker = document.querySelector('#reportsMonth');
      picker.value = month;
      picker.dispatchEvent(new Event('change', {bubbles:true}));
    }""", month)
    for key, value in [('payroll', expected[0]), ('unpaid', expected[2])]:
        card = page.locator(f'[data-kpi="reports.{key}"]')
        assert clean(card.locator('strong').inner_text()) == value
        if key == 'unpaid':
            assert '已付' + expected[1] in clean(card.locator('small').inner_text())
        card.click()
        drawer = page.locator(f'dialog[data-kpi-detail="reports.{key}"]')
        cells = drawer.locator('.kpi-cell-primary:visible').all_text_contents()
        assert [clean(v) for v in cells] == [month, '合成員工', *expected], (key, cells)
        drawer.locator('[data-kpi-return]').click()


def reconciliation(page, status, cash):
    page.evaluate("dashboard('2026-12')")
    value = page.locator('#kpiGrid .kpi-card').filter(has_text='淨現金流').locator('.kpi-value')
    assert clean(value.inner_text()) == ('待核對' if cash is None else str(cash))
    assert page.locator('#cashFlowReview [data-cash-review]').is_visible() == (cash is None)
    page.evaluate("async () => {showRoute('banks'); await KusheBanks.activate()}")
    page.locator('[data-bank-view="reconciliation"]').click()
    if status == 'normal':
        page.locator('[data-bank-reconciliation-normal-toggle]').click()
    else:
        assert not page.locator('[data-reconciliation-status="normal"]').count()
    assert page.locator(f'[data-reconciliation-status="{status}"]:visible').count() == 1


def encoded(data):
    return base64.b64encode(data).decode('ascii')


def statement(page):
    view = page.evaluate("""() => {
      const s=KuSheERPStore.getState();
      return KusheCommissionSettlementPrint.buildView(s.commissionSettlements[0],s);
    }""")
    markup = encoded((ROOT / 'commission-settlement-print.html').read_bytes())
    for bad in (False, True):
        if bad:
            view['allocations'][0]['amount'] = 590
        payload = quote(encoded(json.dumps(view, ensure_ascii=False).encode()), safe='')
        # Reload the script, even when only the encoded fragment changes.
        page.goto('about:blank')
        page.goto(f'data:text/html;base64,{markup}#{payload}')
        assert page.locator('#exportPdf').is_disabled() == bad
        assert page.locator('#printDoc').is_disabled() == bad
        if bad:
            assert '待核對' in page.locator('#paper .print-review').inner_text()
            assert not page.locator('#paper .summary').count()
        else:
            assert clean(page.locator('#paper .summary strong').inner_text()) == '600'
            transfer = clean(page.locator('#paper .transfer').inner_text())
            assert all(v in transfer for v in ('員工負擔', '手續費', '15', '員工實收585', '銀行實扣600')), transfer
            pdf = page.pdf(prefer_css_page_size=True, print_background=True)
            assert pdf.startswith(b'%PDF') and len(pdf) > 1000


def check(browser, html, case, seed, status, cash, mobile):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors = []
    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile,
                             has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda r: None if r.url.startswith('data:') else errors.append(r.url))
        page = ctx.new_page()
        page.set_default_timeout(6000)
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_content(html)
        page.evaluate(shared['ISOLATE'])
        for name in ('kpi-navigation', 'erp-store'):
            page.add_script_tag(path=JS / f'{name}.js')
        initial = page.evaluate(SETUP, seed)
        for name in ('dashboard', 'display-sort', 'commission-settlement-print', 'payables', 'banks', 'reports'):
            page.add_script_tag(path=JS / f'{name}.js')
        if case in ('multi', 'orphan'):
            payroll(page, '2026-10', 1600, 600 if case == 'multi' else None)
            payroll(page, '2026-11', 1300, 300 if case == 'multi' else None)
        else:
            payroll(page, '2026-11', 2900, 600 if status == 'normal' else None)
        reconciliation(page, status, cash)
        assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == initial
        assert not page.evaluate('attempts'), page.evaluate('attempts')
        if case == 'recipient':
            statement(page)
        assert not errors, errors
        print('PASS', width, case, 'offline, no writes')


if __name__ == '__main__':
    cases_data = json.loads(subprocess.check_output(['node', '.k816p-tests/verify.cjs', '--seeds'], cwd=ROOT))
    shell = shared['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for touch in (False, True):
                for scenario in cases(cases_data):
                    check(chromium, shell, *scenario, touch)
        finally:
            chromium.close()
