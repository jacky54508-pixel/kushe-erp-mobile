"""Real ERP views, frozen synthetic customer deductions, no login or network."""
from copy import deepcopy
import os
from pathlib import Path
import runpy

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
base = runpy.run_path(str(ROOT / '.k817x-tests/browser.py'))
shared = base['shared']
fields = shared['fields']


def example(case):
    data = shared['fixture']('project-id')
    data['projects'] = [dict(id='A', name='合成案場', customer='C1', startDate='2026-12-01', status='進行中')]
    data['materialUsages'] = []
    data['projectCosts'] = []
    common = dict(customer='C1', project='A', date='2026-12-31', invoiceStatus='no_invoice', tax=0)
    data['billings'] = [dict(**common, id='B1', number='SYN-B1', amount=20000, total=20000,
                             grossTotal=20000, receivableId='AR1')]
    data['receivables'] = [dict(**common, id='AR1', sourceNo='SYN-B1', billingId='B1', amount=20000,
                                received=500, receiptDate='2027-01-01', legacyReceived=0)]
    receipt = dict(id='SYN-R1', receivableId='AR1', billingId='B1', date='2027-01-01',
                   amount=0, cashAmount=0, netAmount=0, fee=0, feePayer='company',
                   deductionAmount=500, settlementAmount=500,
                   deductions=[dict(id='D1', category='清潔費', amount=500)])
    data['receipts'] = [receipt]
    if case == 'wrong-link':
        receipt['billingId'] = 'OTHER'
    elif case == 'duplicate':
        data['receipts'].append(deepcopy(receipt))
    elif case == 'different-total':
        receipt['deductions'][0]['amount'] = 900
    else:
        assert case == 'clean'
    return data


# Reproduce the original Store projection. Unlinked deductions disappear, duplicate
# rows are returned twice and line amounts take precedence over the recorded sum.
STORE = """() => {
  window.KuSheERPStore = Object.freeze({...window.KuSheERPStore,
    businessDate: () => '2027-01-02',
    receiptDeductions: row => row.deductions,
    receiptDeductionAmount: row => row.deductions.reduce((n,line)=>n+line.amount,0),
    receiptCashAmount: row => row.cashAmount,
    receiptSettlementAmount: row => row.settlementAmount,
    projectCustomerDeductions(project, data=window.fixture) {
      return data.receipts.flatMap(row => {
        const ar = data.receivables.find(a=>a.id===row.receivableId);
        const bill = data.billings.find(b=>b.id===ar?.billingId);
        if (!bill || project!==bill.project || row.billingId!==bill.id) return [];
        return row.deductions.map(line => ({...line, date:row.date, receiptId:row.id,
          receivableId:ar.id, billingId:bill.id, billingNo:bill.number}));
      });
    }
  });
}"""


def verify_notice(host, disputed):
    notice = host.locator('[data-deduction-review]')
    if not disputed:
        assert not notice.count()
        return
    assert notice.count() == 1 and notice.is_visible()
    assert notice.evaluate("""el=>{
        const summary=el.querySelector(':scope > summary');
        if (!summary || !summary.textContent.includes('扣款') || !summary.textContent.includes('待核對')) return false;
        const initial=el.open;
        if (!initial) summary.click();
        const r=el.getBoundingClientRect();
        const ok=el.open && el.innerText.trim().length>summary.innerText.trim().length &&
          r.width>0 && r.left>=-1 && r.right<=innerWidth+1 && el.scrollWidth<=el.clientWidth+2;
        if (!initial) summary.click();
        return ok && el.open===initial;
    }""")


def verify_summary(host, disputed, profit):
    assert fields(host, ['[data-profit-total] > div:first-child > strong']) == (profit,)
    verify_notice(host, disputed)


def verify(page, mobile, disputed):
    cost, profit, rate = ('待核對',)*3 if disputed else ('500', '19500', '97.5%')
    page.evaluate("()=>{showView('dashboard');KusheDashboard.refresh()}")
    home = page.locator('#dashboard')
    months = [('2026-12', '20000'), ('2027-01', '0')]
    for month, revenue in months:
        page.locator('#dashboardMonth').select_option(month)
        assert fields(home, ['#kpiGrid [data-module="billings"] strong']) == (revenue,)
        verify_summary(home, disputed, profit)
        assert fields(home.locator('#projectRows tr'), [
            'td:nth-child(2)', 'td:nth-child(8)', 'td:nth-child(9)', 'td:nth-child(10)', 'td:nth-child(11)'
        ]) == ('20000', cost, cost, profit, rate)

    page.evaluate("async()=>{showView('reports');await KusheReports.activate()}")
    report = page.locator('#reportsApp')
    for month, revenue in months:
        page.locator('#reportsMonth').fill(month)
        assert fields(report, ['[data-kpi="reports.revenue"] strong']) == (revenue,)
        verify_summary(report, disputed, profit)
        row = report.locator('.reports-project-card' if mobile else '.reports-project-desktop tbody tr')
        cols = (['dt:text-is("客戶扣款") + dd', 'dt:text-is("總成本") + dd', 'header > strong', 'footer b']
                if mobile else ['td:nth-child(6)', 'td:nth-child(7)', 'td:nth-child(8)', 'td:nth-child(9)'])
        assert row.is_visible() and fields(row, cols) == (cost, cost, profit, rate)

    page.evaluate("async()=>{KusheReports.deactivate();showView('projects');await KusheProjects.activate()}")
    projects = page.locator('#projectsApp')
    verify_notice(projects, disputed)
    assert fields(projects, ['[data-profit-total] strong']) == (profit,)
    row = projects.locator('.project-mobile-card' if mobile else '.project-master-table tbody tr')
    cols = (['dt:text-is("總成本") + dd', '.project-mobile-profit strong', '.project-mobile-profit small']
            if mobile else ['td:nth-child(8)', 'td:nth-child(9) b', 'td:nth-child(9) small'])
    assert row.is_visible() and fields(row, cols) == (cost, profit, rate)
    page.evaluate("KusheProjects.openProject('A')")
    detail = page.locator('#projectTabContent')
    verify_notice(projects, disputed)
    assert fields(detail, ['dt:text-is("客戶扣款") + dd', 'dt:text-is("總成本") + dd',
                           '.project-profit-card > strong']) == (cost, cost, profit)
    page.evaluate("""document.querySelector('#projectsApp [data-project-tab="costs"]').click()""")
    assert fields(detail, ['.customer-deduction-records header > strong']) == (cost,)
    page.evaluate("document.querySelector('#backProjects').click()")
    page.evaluate('KusheProjects.deactivate()')


def check(browser, shell, width):
    mobile = width == 390
    errors = []
    with browser.new_context(viewport={'width': width, 'height': 844 if mobile else 1000},
                             is_mobile=mobile, has_touch=mobile, offline=True, service_workers='block',
                             locale='zh-TW', timezone_id='Asia/Taipei', reduced_motion='reduce') as context:
        context.route('**/*', lambda route: route.abort())
        context.on('request', lambda req: errors.append(req.url))
        page = context.new_page()
        page.set_default_timeout(7500)
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.clock.set_fixed_time('2027-01-02T04:00:00Z')
        page.set_content(shell)
        for setup in (base['isolate'], shared['STORE'], base['SETUP'], STORE):
            page.evaluate(setup)
        page.evaluate('data=>loadExample(data)', example('clean'))
        for name in ('kpi-navigation', 'banks', 'dashboard', 'reports', 'projects'):
            page.add_script_tag(path=ROOT / 'assets/js' / (name+'.js'))
        page.add_script_tag(content=base['app'])
        page.evaluate("()=>{showView('dashboard');KusheDashboard.init()}")
        for case in ('clean', 'wrong-link', 'duplicate', 'different-total', 'clean'):
            data = example(case)
            page.evaluate('data=>loadExample(data)', data)
            verify(page, mobile, case != 'clean')
            assert page.evaluate('window.fixture') == data
            assert not page.evaluate('attempts.length') and not errors, (case, errors)
            print('PASS', width, case, 'home, reports, project list, overview, costs, no writes')


if __name__ == '__main__':
    html = shared['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for size in (1440, 390):
                check(chromium, html, size)
        finally:
            chromium.close()
