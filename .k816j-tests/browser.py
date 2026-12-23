"""Compare cumulative profit through the three real renderers using offline test records."""
import runpy
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
shared = runpy.run_path(str(ROOT / '.k816c-tests/browser.py'))
fields = shared['fields']


def fixture(case):
    data = shared['fixture']('project-id')
    data['projects'][1]['startDate'] = '2023-04-20'
    data['projectCosts'] = [dict(id='CB', date='2026-10-31', category='運費', project='B', amount=2000)]
    data['materialUsages'] = []
    if case == 'zero':
        bill = next(b for b in data['billings'] if b['project'] == 'A')
        bill.update(amount=0, total=0, grossTotal=0)
        data['billings'] = [bill]
        data['materialUsages'] = [dict(id='MAT', project='A', date='2026-11-01', amount=100.5)]
        return data

    data['vendors'] = [dict(id='V', name='合成廠商')]
    base = dict(project='A', vendor='V', amount=1500, date='2026-11-03', category='外包')
    ap = dict(**base, id='AP', payableNo='SYN-AP-1500', item='粉刷', paid=1500, status='已付清')
    if case == 'manual':
        ap.update(sourceType='manual-payable', sourceId='AP', category='外包／協力廠商')
    else:
        ap.update(sourceType='project-cost', sourceId='CA')
        data['projectCosts'].append(dict(**base, id='CA', description='粉刷', createPayable=True, payableId='AP'))
    data['payables'] = [ap]
    data['banks'] = [dict(id='BK', name='測試銀行', openingBalance=20000, balance=18500)]
    transfer = dict(date='2026-12-02', payableId='AP', bankId='BK', bankAccountId='BK',
                    amount=1500, actualDebit=1500, fee=0, feePayer='company')
    data['payments'] = [dict(**transfer, id='PAY', bankTransactionId='TX', paymentMethod='銀行轉帳')]
    data['bankTransactions'] = [dict(**transfer, id='TX', sourceId='PAY', sourceType='payable_payment',
                                     payableAmount=1500, type='支出', direction='out', category='應付帳款付款')]
    return data


def load(page, html):
    page.set_content(html)
    page.evaluate("""() => {
      window.accesses = [];
      for (const key of ['indexedDB','localStorage','sessionStorage'])
        Object.defineProperty(window, key, {get() {accesses.push(key); throw new Error(key)}});
      document.querySelector('#loginView').hidden = true;
      document.querySelector('#appShell').hidden = false;
      window.showView = route => {
        document.body.dataset.route = route;
        document.querySelectorAll('.app-view').forEach(view => {
          view.hidden = view.dataset.view !== route;
          view.classList.toggle('is-active', !view.hidden);
        });
      };
      window.KushePaymentCalendar = {mount(){}};
    }""")
    page.add_script_tag(path=ROOT / 'assets/js/erp-store.js')
    page.evaluate("() => { window.checkCost = KuSheERPStore.subcontractPaymentIssue; }")
    assert page.evaluate("typeof checkCost === 'function'")
    page.evaluate(shared['STORE'])
    page.evaluate("""() => {
      window.KuSheERPStore = Object.freeze({...KuSheERPStore, subcontractPaymentIssue:checkCost,
        masterOptions:key=>fixture[key]});
    }""")
    for script in shared['scripts']():
        page.add_script_tag(content=script)


def verify(page, mobile, case):
    data = fixture(case)
    page.evaluate("""data => {
      function freeze(x) {
        if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); }
      }
      freeze(data);
      window.fixture = data;
    }""", data)
    manual = case == 'manual'
    total = {'manual': '$16,000', 'synced': '$14,500', 'zero': '-$2,101'}[case]
    expected = {
        '測試甲客戶': {'manual': ('10000', '0', '10000', '100.0%'),
                      'synced': ('10000', '1500', '8500', '85.0%'),
                      'zero': ('0', '101', '-101', '未稅請款為零')}[case],
        '測試乙客戶': ('0', '2000', '-2000', '尚未請款') if case == 'zero' else ('8000', '2000', '6000', '75.0%')
    }

    def check_rows(route, selector, columns):
        host = page.locator(f'.app-view[data-view="{route}"]')
        banner = host.locator('[data-profit-total]:visible')
        text = banner.inner_text()
        assert total in text and ('暫估' in text) == manual, (case, route, text)
        for name, values in expected.items():
            row = host.locator(selector).filter(has_text=name)
            actual = fields(row, columns)
            assert row.is_visible() and actual == values, (case, route, name, actual)
            flag = row.locator('[data-profit-review]')
            if manual and name == '測試甲客戶':
                assert flag.is_visible() and '外包待核對' in flag.inner_text()
            else:
                assert not flag.count(), (case, route, name)
            if values[2] == '-101':
                assert row.locator(columns[2]).inner_text().strip() == '-$101'

    for month in ('2026-11', '2026-12'):
        revenue = '18000' if month == '2026-11' and case != 'zero' else '0'
        now = page.evaluate("""month => {
          showView('dashboard');
          const snapshot = KusheDashboard.readSnapshot(month);
          KusheDashboard.renderProjects(snapshot);
          return snapshot.verifiedRevenue;
        }""", month)
        assert now == int(revenue)
        check_rows('dashboard', '#projectRows tr', [f'td:nth-child({n})' for n in (2, 9, 10, 11)])
        page.evaluate("""async month => {
          showView('reports');
          await KusheReports.activate();
          document.querySelector('#reportsMonth').onchange({target:{value:month}});
        }""", month)
        assert fields(page.locator('#reportsApp'), ['[data-kpi="reports.revenue"] strong']) == (revenue,)
        check_rows('reports', '.reports-project-card' if mobile else '.reports-project-desktop tbody tr',
                   ['dt:text-is("未稅請款") + dd', 'dt:text-is("總成本") + dd', 'header > strong', 'footer b']
                   if mobile else [f'td:nth-child({n})' for n in (2, 7, 8, 9)])

    page.evaluate("async () => { showView('projects'); await KusheProjects.activate(); }")
    assert page.locator('#projectYearFilter').input_value() == ''
    check_rows('projects', '.project-mobile-card' if mobile else '.project-master-table tbody tr',
               ['dt:text-is("未稅請款") + dd', 'dt:text-is("總成本") + dd', '.project-mobile-profit strong',
                '.project-mobile-profit small'] if mobile else
               ['td:nth-child(5)', 'td:nth-child(8)', 'td:nth-child(9) b', 'td:nth-child(9) small'])
    review = page.locator('[data-profit-list]')
    if manual:
        review.locator('summary').click()
        button = review.locator('button')
        assert button.count() == 1 and '測試甲客戶' in button.inner_text()
        button.click()
    else:
        assert not review.count()
        page.evaluate("KusheProjects.openProject('A')")
    assert fields(page.locator('.project-profit-card'), [':scope > strong']) == (expected['測試甲客戶'][2],)
    if manual:
        checks = page.locator('#projectTabContent [data-profit-checks]')
        assert checks.is_visible() and all(item in checks.text_content() for item in ('SYN-AP-1500', '$1,500', '外包'))
    page.evaluate("document.querySelector('#backProjects').click()")
    assert page.evaluate('window.fixture') == data and not page.evaluate('accesses.length')


if __name__ == '__main__':
    html = shared['shell']()
    with sync_playwright() as playwright, playwright.chromium.launch() as browser:
        for width, height in [(1440, 1000), (390, 844)]:
            mobile = width == 390
            errors, requests = [], []
            with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile,
                                     has_touch=mobile, offline=True, service_workers='block',
                                     locale='zh-TW', timezone_id='Asia/Taipei', reduced_motion='reduce') as context:
                context.route('**/*', lambda route: route.abort())
                context.on('request', lambda request: requests.append(request.url))
                page = context.new_page()
                page.set_default_timeout(5000)
                page.on('pageerror', lambda error: errors.append(str(error)))
                load(page, html)
                for case in ('manual', 'synced', 'zero'):
                    verify(page, mobile, case)
                    assert not errors and not requests, (errors, requests)
                    print('PASS', width, case, 'cumulative profit, flags, project detail, month switch, unchanged data')
