"""Offline dashboard with two immutable snapshots of a synthetic split payment."""
import runpy
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def fixture():
    data = {name: [] for name in (
        'projects customers employees billings receivables receipts retentionReceipts attendance '
        'commissions commissionSettlements dailyLogs payroll salaryPayments materials materialUsages '
        'projectCosts invoices payments bankTransactions'
    ).split()}
    data['banks'] = [dict(id='B', name='合成銀行', openingBalance=20000, balance=18485)]
    data['vendors'] = [dict(id='V', name='合成廠商')]
    data['payables'] = [dict(id='AP', payableNo='SYN-AP-1500 <em>甲</em> & "乙"', sourceType='manual-payable',
                             sourceId='AP', vendor='V', vendorName='合成廠商', date='2026-11-01',
                             amount=1500, paid=1500, payDate='2026-12-02', status='已付清')]
    for month, amount, payer in [('11', 600, 'company'), ('12', 900, 'recipient')]:
        debit = amount + (15 if payer == 'company' else 0)
        common = dict(date=f'2026-{month}-02', payableId='AP', bankId='B', bankAccountId='B',
                      fee=15, feePayer=payer, actualDebit=debit, paymentMethod='銀行轉帳')
        data['payments'].append(dict(**common, id='P'+month, amount=amount, bankTransactionId='T'+month))
        data['bankTransactions'].append(dict(**common, id='T'+month, amount=debit, payableAmount=amount,
            sourceType='payable_payment', sourceId='P'+month, direction='out', type='支出', category='應付帳款付款'))
    return data


def check(browser, html, width):
    mobile = width == 390
    errors, requests = [], []
    with browser.new_context(viewport={'width': width, 'height': 844 if mobile else 1000},
                             is_mobile=mobile, has_touch=mobile, offline=True, service_workers='block',
                             locale='zh-TW', timezone_id='Asia/Taipei', reduced_motion='reduce') as context:
        context.route('**/*', lambda route: route.abort())
        context.on('request', lambda request: requests.append(request.url))
        page = context.new_page()
        page.on('pageerror', lambda exc: errors.append(str(exc)))
        page.set_default_timeout(5000)
        page.set_content(html)
        full = fixture()
        missing = {**full, 'bankTransactions': full['bankTransactions'][:1]}
        page.evaluate("""snapshots => {
          window.accesses = [];
          for (const key of ['indexedDB','localStorage','sessionStorage'])
            Object.defineProperty(window, key, {get(){accesses.push(key); throw new Error(key)}});
          function freeze(x) {
            if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); }
          }
          freeze(snapshots);
          window.KuSheERPStore = Object.freeze({getState:()=>snapshots[window.version], num:n=>Number(n)||0});
          window.KusheKpi = {register(){}, attrs:()=>''};
          document.querySelector('#loginView').hidden = true;
          document.querySelector('#appShell').hidden = false;
          document.body.dataset.route = 'dashboard';
          const month = document.querySelector('#dashboardMonth');
          for (const m of ['2026-11','2026-12']) month.add(new Option(m,m));
          month.onchange = () => KusheDashboard.refresh();
        }""", [full, missing])
        for name in ('dashboard.js', 'payables.js', 'banks.js'):
            page.add_script_tag(path=ROOT / 'assets/js' / name)
        card = page.locator('#kpiGrid .tone-teal')
        warning = page.locator('#cashFlowReview [data-cash-review]')
        for version, month, expected in [(0, '11', '-615'), (0, '12', '-900'), (1, '12', '待核對'),
                                          (1, '11', '-615'), (1, '12', '待核對'), (0, '12', '-900')]:
            page.locator('#dashboardMonth').evaluate("""(el, [v,m]) => {
              window.version = v;
              if (el.value === '2026-' + m) return KusheDashboard.refresh();
              el.value = '2026-' + m;
              el.dispatchEvent(new Event('change'));
            }""", [version, month])
            assert card.is_visible() and f'2026-{month}' in card.locator('.kpi-label').inner_text()
            value = card.locator('.kpi-value').inner_text().strip().replace('$', '')
            assert value == expected, (width, version, month, value)
            if expected == '待核對':
                assert warning.is_visible() and warning.get_attribute('role') == 'status'
                notice = warning.inner_text()
                assert f'2026-{month}' in notice and '待核對' in notice and '%' not in card.inner_text(), notice
                assert full['payables'][0]['payableNo'] in warning.text_content() and not warning.locator('em').count()
                for route in ('payables', 'banks'):
                    target = warning.locator(f'button[type="button"][data-module="{route}"]')
                    assert target.is_visible() and target.is_enabled()
                assert warning.evaluate("""el => {
                  const r = el.getBoundingClientRect();
                  return r.left >= -1 && r.right <= innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1;
                }""")
            else:
                assert not warning.count(), (width, month, version)
            assert page.evaluate("() => KuSheERPStore.getState()") == (missing if version else full)
        assert not errors and not requests and not page.evaluate('accesses.length'), (errors, requests)
        print('PASS', width, 'cash flow, missing debit, month switch, restored statement, no writes')


if __name__ == '__main__':
    html = runpy.run_path(str(ROOT / '.k816c-tests/browser.py'))['shell']()
    with sync_playwright() as playwright, playwright.chromium.launch() as browser:
        for viewport in (1440, 390):
            check(browser, html, viewport)
