"""Offline K81.6A payroll rendering and payment preview. Never submit a payment."""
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


# The Store contract is tested separately. Use deterministic amounts for both layouts.
FIXTURE = """() => {
  const month = '2026-11', projectId = 'SYN-SITE', date = month + '-05';
  const reviews = ['C1', 'C2'].map(commissionId => ({commissionId,employeeId:'A',projectId,month,
    billingId:'B1',billingNumber:'SYN-001',amount:600}));
  const normal = {commissionId:'C3',employeeId:'B',projectId,month,billingId:'B2',billingNumber:'SYN-002',amount:300};
  const pool = [...reviews, normal].map(item => {
    const conflict = item.employeeId === 'A';
    return {...item,allocationKey:item.commissionId,date,house:'3E',projectName:'測試案場',
      billingIds:[item.billingId],billingNumbers:[item.billingNumber],settled:false,
      sourceConflict:conflict,unlocked:!conflict,releaseStatus:conflict?'同來源抽成重複，待核對':'可發'};
  });
  const groups = ['A','B'].map(key => {
    const baseSalary = key === 'A' ? 2000 : 1800;
    const rows = pool.filter(row => row.employeeId === key);
    const commission = rows.reduce((sum, row) => sum + row.amount, 0);
    return {key,month,employeeId:key,employeeName:key === 'A'?'測試甲':'測試乙',
      primaryPayrollId:'pay-'+key,recordIds:['pay-'+key],baseSalary,commission,total:baseSalary+commission,
      outstanding:baseSalary+commission,paid:0,history:[],commissionReviews:key === 'A'?reviews:[],
      sources:[{date,type:'日薪',amount:baseSalary},...rows.map(r=>({...r,id:r.commissionId,type:'抽成'}))]};
  });
  const state = {projects:[{id:projectId,name:'測試案場'}],customers:[],banks:[{id:'bank',name:'合成銀行'}],
    employees:groups.map(g=>({id:g.employeeId,name:g.employeeName})),dailyLogs:[],salaryPayments:[],bankTransactions:[],
    attendance:[],payroll:[],commissions:pool.map(r=>({id:r.commissionId,employee:r.employeeId,date,
      project:projectId,billingId:r.billingId,sourceType:'billing',commission:r.amount}))};
  window.KusheKpi = {register:(name,provider)=>{if(name==='workforce')window.workforce=provider}};
  window.KuSheERPStore = {
    load:async()=>{}, getState:()=>state, num:value=>Number(value)||0, masterOptions:key=>state[key],
    monthlyPayrollGroups:()=>groups, commissionSourceReviews:()=>reviews, commissionReleasePool:()=>pool,
    salaryPaymentPlan:(key, keys=[])=>{
      const group = groups.find(g=>g.key===key);
      const available = pool.filter(row=>row.employeeId===key && row.unlocked);
      const locked = pool.filter(row=>row.employeeId===key && !row.unlocked);
      const base = group.baseSalary, ready = key==='B'?300:0;
      return {allowed:true,blockers:[],groupKey:key,payrollId:group.primaryPayrollId,available,locked,settled:[],
        baseOutstanding:base,truthOutstanding:group.outstanding,availableCommission:ready,
        lockedCommission:key==='A'?1200:0,settledCommission:0,currentPayable:base+ready,
        selectedPayable:base+(keys.includes('C3')?ready:0)};
    }
  };
  window.readFixture = () => JSON.stringify({state,groups,reviews,pool});
  return readFixture();
}"""


def check(browser, html, mobile):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors, requests = [], []
    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile, has_touch=mobile,
                             offline=True, service_workers='block', reduced_motion='reduce',
                             locale='zh-TW', timezone_id='Asia/Taipei') as context:
        context.route('**/*', lambda route: route.abort())
        context.on('request', lambda request: requests.append(request.url))
        page = context.new_page()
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
          showView('payroll');
        }""")
        before = page.evaluate(FIXTURE)
        for script in ('payroll-commission-picker.js', 'payroll.js'):
            page.add_script_tag(path=str(ROOT / 'assets/js' / script))
        page.evaluate('() => KushePayroll.activate()')
        panel = page.locator('#payrollApp ' + ('.payroll-mobile-list' if mobile else '.payroll-desktop-table'))
        assert panel.is_visible(), (width, errors)
        for key, employee, amount in [('A', '測試甲', '$2,000'), ('B', '測試乙', '$2,100')]:
            row = panel.locator('.payroll-mobile-card' if mobile else 'tr').filter(has_text=employee)
            assert row.count() == 1, (width, key)
            current = (row.locator('.payroll-mobile-fields div').filter(has_text='目前可付款').locator('dd')
                       if mobile else row.locator('.payroll-current-payable > b'))
            assert current.inner_text().strip() == amount, (width, key, row.inner_text())
            assert ('待核對' in row.inner_text()) == (key == 'A'), (width, key, row.inner_text())
            assert row.locator('[data-salary-pdf-blocked]:disabled').count() == int(key == 'A')
            assert row.locator('[data-salary-pdf]').count() == int(key == 'B')

        expand = panel.locator('[data-salary-expand="A"]')
        expand.click()
        assert expand.get_attribute('aria-expanded') == 'true'
        detail = panel.locator('[data-commission-review]')
        assert detail.is_visible() and '待核對' in detail.inner_text(), (width, errors)
        for cid in ('C1', 'C2'):
            line = detail.locator(f'li[data-commission-id="{cid}"]')
            assert 'SYN-001' in line.text_content() and '$600' in line.text_content(), (width, cid)
        expand.click()

        form = page.locator('#salaryPaymentForm')
        panel.locator('[data-salary-pay="A"]').click()
        assert form.is_visible() and form.locator('[data-commission-review]').count() == 1
        assert form.locator('[name="commissionSelection"]').count() == 0
        assert form.locator('[name="amount"]').input_value() == '2000'
        assert form.locator('#salaryPaymentAmountPreview').text_content() == '$2,000'
        form.locator('[data-close-detail]').click()

        panel.locator('[data-salary-pay="B"]').click()
        assert form.locator('[data-commission-review]').count() == 0
        assert form.locator('[name="commissionSelection"]').count() == 1
        assert form.locator('[name="commissionSelection"]').get_attribute('value') == 'C3'
        assert form.locator('[name="amount"]').input_value() == '1800'
        form.locator('[data-cp-all]').click()
        assert form.locator('[name="amount"]').input_value() == '2100'
        assert form.locator('#salaryPaymentAmountPreview').text_content() == '$2,100'
        form.locator('[data-close-detail]').click()

        page.add_script_tag(path=str(ROOT / 'assets/js/commissions.js'))
        page.evaluate("""async () => {
          KushePayroll.deactivate();
          showView('commissions');
          await KusheCommissions.activate({route:'attendance'});
          const month = document.querySelector('#commissionMonthFilter');
          month.value='2026-11';
          month.dispatchEvent(new Event('change'));
        }""")
        commission = page.locator('[data-kpi="workforce.commission"] strong')
        unpaid = page.locator('[data-kpi="workforce.unpaid"] strong')
        assert commission.text_content() == unpaid.text_content() == '待核對'
        rows = page.evaluate("() => workforce.read('commission').rows")
        assert {r['id'] for r in rows if '待核對' in r['cells'][-1]} == {'C1', 'C2'}
        page.locator('#commissionEmployeeFilter').evaluate(
            "el => { el.value='B'; el.dispatchEvent(new Event('change')); }")
        assert '300' in commission.text_content() and '待核對' not in unpaid.text_content()
        assert page.evaluate('() => readFixture()') == before
        assert not errors and not requests, (width, errors, requests)
        print('PASS', width, 'payroll conflict disclosure, wage-only preview, normal selection, KPI filters, no writes')


if __name__ == '__main__':
    markup = shell()
    with sync_playwright() as playwright:
        chromium = playwright.chromium.launch()
        try:
            for touch in (False, True):
                check(chromium, markup, touch)
        finally:
            chromium.close()
