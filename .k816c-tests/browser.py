"""K81.6C offline project finance display tests with synthetic records only."""
import re
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def shell():
    html = (ROOT / 'index.html').read_text(encoding='utf-8')
    html = re.sub(r'<script\b.*?</script>|<img\b[^>]*>', '', html, flags=re.I | re.S)

    def inline(match):
        path = (ROOT / match[1]).resolve()
        assert path.is_relative_to(ROOT / 'assets/css')
        return '<style>' + path.read_text(encoding='utf-8') + '</style>'

    html = re.sub(r'<link rel="stylesheet" href="(assets/css/[^"?]+)[^"]*">', inline, html)
    assert '<script' not in html and '<link ' not in html
    return html


def fixture(case):
    date, name = '2026-11-02', '合成同名工程'
    data = {key: [] for key in (
        'banks receivables payables receipts payroll salaryPayments vendors attendance dailyLogs '
        'employees materials bankTransactions invoices commissions retentionReceipts payments'
    ).split()}
    data['meta'] = {}
    data['customers'] = [{'id': 'C1', 'name': '測試甲客戶'}, {'id': 'C2', 'name': '測試乙客戶'}]
    data['projects'] = []
    data['billings'] = []
    for key, customer, amount in [('B', 'C2', 8000), ('A', 'C1', 10000)]:
        data['projects'].append(dict(id=key, name=name, customer=customer, status='進行中', startDate=date))
        bill = dict(id='BL' + key, number='SYN-' + key, project=key, customer=customer, date=date)
        if case == 'total-only' and key == 'A':
            bill.update(total=10500)
        else:
            bill.update(amount=amount, tax=0, total=amount, grossTotal=amount, invoiceStatus='no_invoice')
        data['billings'].append(bill)
    cost = dict(id='PC', date=date, amount=2200, projectName=name)
    if case != 'name-only':
        cost['projectId'] = 'A'
    data['projectCosts'] = [cost]
    data['materialUsages'] = [dict(id='UM', project='A', date=date, quantity=3, unitPrice=100)]
    return data


STORE = """() => {
  window.KuSheERPStore = {
    getState: () => window.fixture, load: async () => {}, num: n => Number(n) || 0,
    monthlyPayrollGroups: () => [], commissionSourceReviews: () => [], invoiceRows: () => [],
    unbilledWork: () => [], dailyWorkAmount: () => 0, projectCustomerDeductions: () => [],
    projectCustomerDeductionCost: () => 0, materialLineAmount: (qty,price) => Math.round(qty * price)
  };
  window.KusheKpi = {register(){}, attrs: () => ''};
}"""


def scripts():
    # Expose the actual private renderers only in this isolated test page.
    for name in ('dashboard', 'projects', 'reports'):
        source = (ROOT / 'assets/js' / (name + '.js')).read_text(encoding='utf-8')
        yield source.replace('window.KusheDashboard = {', 'window.KusheDashboard = {renderProjects,').replace(
            'window.KusheProjects={', 'window.KusheProjects={buildProjectPresentation,projectDesktopRows,projectMobileCards,')


RENDER = """async data => {
  window.fixture = data;
  const d = window.KusheDashboard, p = window.KusheProjects, r = window.KusheReports;
  const snapshot = d.readSnapshot('2026-11');
  d.renderProjects(snapshot);
  const rows = data.projects.map(project => p.buildProjectPresentation(project));
  document.querySelector('#projectsApp').innerHTML =
    '<section class="commission-panel project-list-panel"><div class="commission-table-wrap project-list-scroll project-desktop-list">' +
    '<table class="commission-table project-master-table"><tbody>' + p.projectDesktopRows(rows) +
    '</tbody></table></div>' + p.projectMobileCards(rows) + '</section>';
  await r.activate();
  document.querySelector('#reportsMonth').onchange({target:{value:'2026-11'}});
  return snapshot.projects.map(row => row.id);
}"""


def fields(row, selectors):
    assert row.count() == 1, row
    values = []
    for selector in selectors:
        value = row.locator(selector).text_content()
        assert not re.search(r'NaN|undefined|Infinity', value), value
        values.append(re.sub(r'[\s,$]|NT', '', value))
    return tuple(values)


def verify(page, mobile, case):
    data = fixture(case)
    ids = page.evaluate(RENDER, data)
    assert sorted(ids) == ['A', 'B'], (case, ids)
    for key, customer in [('A', '測試甲客戶'), ('B', '測試乙客戶')]:
        billed, cost, profit, material = ('10000', '2500', '7500', '300') if key == 'A' else ('8000', '0', '8000', '0')
        if case == 'name-only':
            cost = profit = '待核對'
        elif case == 'total-only' and key == 'A':
            billed = profit = '待核對'
        expected = (billed, cost, profit)
        page.evaluate("showView('dashboard')")
        dash = page.locator('#projectRows tr').filter(has_text=customer)
        actual = fields(dash, ['td:nth-child(2)', 'td:nth-child(9)', 'td:nth-child(10)', 'td:nth-child(5)'])
        assert actual == (*expected, material), (case, key, 'dashboard', actual)

        page.evaluate("showView('projects')")
        project = page.locator('.project-mobile-card' if mobile else '.project-master-table tbody tr').filter(has_text=customer)
        columns = (['dt:text-is("未稅請款") + dd', 'dt:text-is("總成本") + dd', '.project-mobile-profit strong']
                   if mobile else ['td:nth-child(5)', 'td:nth-child(8)', 'td:nth-child(9) b'])
        actual = fields(project, columns)
        assert project.is_visible() and actual == expected, (case, key, 'projects', actual)

        page.evaluate("showView('reports')")
        report = page.locator('.reports-project-card' if mobile else '.reports-project-desktop tbody tr').filter(has_text=customer)
        columns = (['dt:text-is("未稅請款") + dd', 'dt:text-is("總成本") + dd', 'header > strong', 'dt:text-is("材料") + dd']
                   if mobile else ['td:nth-child(2)', 'td:nth-child(7)', 'td:nth-child(8)', 'td:nth-child(3)'])
        actual = fields(report, columns)
        assert report.is_visible() and actual == (*expected, material), (case, key, 'reports', actual)
        if profit == '待核對':
            assert fields(dash, ['td:nth-child(11)']) == ('待核對',)
            assert fields(project, ['.project-mobile-profit small' if mobile else 'td:nth-child(9) small']) == ('待核對',)
            assert fields(report, ['footer b' if mobile else 'td:nth-child(9)']) == ('待核對',)
    assert page.evaluate('window.fixture') == data, (case, 'fixture changed')


def check(browser, html, mobile):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors, requests = [], []
    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile, has_touch=mobile,
                             offline=True, service_workers='block', reduced_motion='reduce',
                             locale='zh-TW', timezone_id='Asia/Taipei') as context:
        context.route('**/*', lambda route: route.abort())
        context.on('request', lambda request: requests.append(request.url))
        page = context.new_page()
        page.set_default_timeout(5000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_content(html)
        page.evaluate("""() => {
          document.querySelector('#loginView').hidden = true;
          document.querySelector('#appShell').hidden = false;
          window.showView = name => {
            document.body.dataset.route = name;
            document.querySelectorAll('.app-view').forEach(view => {
              view.hidden = view.dataset.view !== name;
              view.classList.toggle('is-active', !view.hidden);
            });
          };
        }""")
        page.evaluate(STORE)
        for script in scripts():
            page.add_script_tag(content=script)
        for case in ('project-id', 'name-only', 'total-only'):
            verify(page, mobile, case)
            assert not errors and not requests, (width, case, errors, requests)
            print('PASS', width, case, 'dashboard, project list and reports, offline and read-only')


if __name__ == '__main__':
    markup = shell()
    with sync_playwright() as playwright:
        chromium = playwright.chromium.launch()
        try:
            for touch in (False, True):
                check(chromium, markup, touch)
        finally:
            chromium.close()
