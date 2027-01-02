"""Offline Chromium checks of cross-year labor, payroll and profit displays."""
import os
from pathlib import Path
import runpy

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
base = runpy.run_path(str(ROOT / '.k817x-tests/browser.py'))
shared = base['shared']
fields = shared['fields']
DEC, JAN = '2026-12', '2027-01'


def example(case):
    data = shared['fixture']('project-id')
    data.update(projectCosts=[], materialUsages=[], employees=[dict(id='E', name='合成技師')])
    data['projects'] = [dict(id='A', name='合成案場', customer='C1', startDate=DEC+'-01', status='進行中')]
    data['billings'] = [dict(id='B', number='SYN-B', date=DEC+'-31', customer='C1', project='A',
                             amount=20000, total=20000, grossTotal=20000, tax=0, invoiceStatus='no_invoice')]
    worker = dict(employee='E', project='A')
    data['attendance'] = [dict(**worker, id='W', date=DEC+'-31', days=1, dailyRate=2000, amount=2000)]
    data['commissions'] = [dict(**worker, id='C', date=JAN+'-01', status='已列入薪資',
                                untaxedAmount=1000, rate=30, commission=300)]
    data['payroll'] = [dict(id='P1', employee='E', month=DEC, total=2000),
                       dict(id='P2', employee='E', month=JAN, total=300)]
    if case == 'crossed':
        data['dailyLogs'] = [dict(**worker, id='L', date=DEC+'-31', workMode='daily', workQty=1, workRate=2000)]
        data['attendance'][0].update(date=JAN+'-01', sourceType='daily-log', sourceId='L')
    elif case == 'missing-amounts':
        del data['attendance'][0]['amount']
        del data['commissions'][0]['commission']
    elif case == 'missing-payroll':
        data['payroll'] = []
    elif case == 'missing-jan':
        data['payroll'].pop()
    else:
        assert case == 'clean'
    return data


# Model the existing Store's read projection for these fixtures. Source amounts
# override a saved total, but a summary with no matching sources keeps its total.
STORE = """() => {
  window.KuSheERPStore = Object.freeze({...KuSheERPStore,
    businessDate: () => '2027-01-02',
    dailyAttendanceReviews: () => [],
    dailyWorkAmount: log => log.workQty * log.workRate,
    monthlyPayrollGroups() {
      return fixture.payroll.map(record => {
        const {month, employee:employeeId}=record, key=employeeId+'__'+month;
        const inMonth=row=>row.employee===employeeId && row.date.startsWith(month);
        const sources=[
          ...fixture.attendance.filter(inMonth).map(r=>({...r,type:'點工',amount:r.amount??0})),
          ...fixture.commissions.filter(r=>inMonth(r)&&r.status==='已列入薪資')
            .map(r=>({...r,type:'抽成',amount:r.commission??0}))
        ];
        const total=sources.length?sources.reduce((n,s)=>n+s.amount,0):record.total;
        return {id:key,key,month,employeeId,employee:employeeId,employeeName:fixture.employees[0].name,
          records:[record],recordIds:[record.id],sources,total,paid:0,outstanding:total,
          attendanceReviews:[],commissionReviews:[],history:[]};
      });
    }
  });
}"""


def notice(host, kind, expected):
    panel = host.locator('[data-'+kind+'-review]')
    assert panel.count() == int(expected), (kind, expected, host)
    if expected:
        assert panel.is_visible() and '待核對' in panel.inner_text(), kind
        assert panel.evaluate("""el=>{
          const summary=el.querySelector(':scope > summary');
          const initial=el.open;
          if (summary && !initial) summary.click();
          const r=el.getBoundingClientRect();
          const ok=(!summary || (el.open && el.innerText.length>summary.innerText.length)) &&
            r.width>0 && r.left>=-1 && r.right<=innerWidth+1 && el.scrollWidth<=el.clientWidth+2;
          if (summary && !initial) summary.click();
          return ok;
        }"""), kind


def verify(page, mobile, case):
    disputed = case in ('crossed', 'missing-amounts')
    cost, profit, rate = ('待核對',)*3 if disputed else ('2300', '17700', '88.5%')
    for route in ('dashboard', 'reports'):
        if route == 'dashboard':
            page.evaluate("()=>{showView('dashboard');KusheDashboard.refresh()}")
            host = page.locator('#dashboard')
        else:
            page.evaluate("async()=>{showView('reports');await KusheReports.activate()}")
            host = page.locator('#reportsApp')
        for month, amount in [(DEC, '2000'), (JAN, '300')]:
            pending = disputed or case == 'missing-payroll' or (case == 'missing-jan' and month == JAN)
            expected = '待核對' if pending else amount
            if route == 'dashboard':
                page.locator('#dashboardMonth').select_option(month)
                assert fields(host, ['#payrollSummary > div:nth-of-type(1) strong',
                                     '#payrollSummary > div:nth-of-type(3) strong']) == (expected, expected)
                row = host.locator('#projectRows tr')
                cols = ['td:nth-child(6)', 'td:nth-child(9)', 'td:nth-child(10)', 'td:nth-child(11)']
            else:
                page.locator('#reportsMonth').fill(month)
                assert fields(host, ['[data-kpi="reports.payroll"] strong',
                                     '[data-kpi="reports.unpaid"] strong']) == (expected, expected)
                row = host.locator('.reports-project-card' if mobile else '.reports-project-desktop tbody tr')
                cols = (['dt:text-is("人工／抽成") + dd', 'dt:text-is("總成本") + dd', 'header > strong', 'footer b']
                        if mobile else ['td:nth-child(4)', 'td:nth-child(7)', 'td:nth-child(8)', 'td:nth-child(9)'])
                assert row.is_visible()
            assert fields(row, cols) == (cost, cost, profit, rate), (case, route, month)
            assert fields(host, ['[data-profit-total] > div:first-child > strong']) == (profit,)
            notice(host, 'labor', disputed)
            notice(host, 'payroll', pending)

    page.evaluate("async()=>{KusheReports.deactivate();showView('projects');await KusheProjects.activate()}")
    projects = page.locator('#projectsApp')
    notice(projects, 'labor', disputed)
    assert fields(projects, ['[data-profit-total] strong']) == (profit,)
    row = projects.locator('.project-mobile-card' if mobile else '.project-master-table tbody tr')
    cols = (['dt:text-is("總成本") + dd', '.project-mobile-profit strong', '.project-mobile-profit small']
            if mobile else ['td:nth-child(8)', 'td:nth-child(9) b', 'td:nth-child(9) small'])
    assert row.is_visible() and fields(row, cols) == (cost, profit, rate)
    page.evaluate("KusheProjects.openProject('A')")
    notice(projects, 'labor', disputed)
    assert fields(page.locator('#projectTabContent'), ['dt:text-is("人工／抽成") + dd',
                  'dt:text-is("總成本") + dd', '.project-profit-card > strong']) == (cost, cost, profit)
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
        for case in ('clean', 'crossed', 'missing-amounts', 'missing-payroll', 'missing-jan', 'clean'):
            data = example(case)
            page.evaluate('data=>loadExample(data)', data)
            verify(page, mobile, case)
            assert page.evaluate('window.fixture') == data
            assert not page.evaluate('attempts.length') and not errors, (case, errors)
            print('PASS', width, case, 'home, reports, project list, overview, no writes')


if __name__ == '__main__':
    markup = shared['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for size in (1440, 390):
                check(chromium, markup, size)
        finally:
            chromium.close()
