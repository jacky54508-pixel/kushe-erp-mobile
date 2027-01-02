"""Exercise real dashboard, chart, report drawer and project list with frozen synthetic data."""
import os
from pathlib import Path
import runpy

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'
shared = runpy.run_path(str(ROOT / '.k816c-tests/browser.py'))
isolate = runpy.run_path(str(ROOT / '.k816m-tests/browser.py'))['ISOLATE']
fields = shared['fields']
# Only start the month picker. Do not start the login or sync lifecycle.
boot = "if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',()=>{void boot()},{once:true});else void boot();"
app = (JS / 'app.js').read_text(encoding='utf-8')
assert app.count(boot) == 1
app = app.replace(boot, 'setupPeriod();')


def fixture(damaged):
    data = shared['fixture']('project-id')
    data['projects'] = [dict(id='A', name='合成案場甲', customer='C1', startDate='2026-04-01', status='進行中')]
    data['materialUsages'] = []
    data['projectCosts'] = [dict(id='COST', date='2026-04-01', project='A', amount=900, category='運費')]
    rows = [('APR', '2026-04-01', 1700), ('NOV', '2026-11-30', 3200),
            ('DEC', '2026-12-31', 10000), ('JAN', '2027-01-01', 8000)]
    if damaged:
        rows.extend(('BAD'+str(i), day, 500) for i, day in enumerate(
            ['2026-12-32', '2026-13-01', '2026/12/31', '2026-02-29', '2026-12', '']))
    data['billings'] = [
        dict(id=key, number='SYN-'+key+('<em data-fake>甲</em>' if key == 'BAD0' else ''),
             customer='C1', project='A', date=day, amount=amount, total=amount, tax=0, invoiceStatus='no_invoice')
        for key, day, amount in rows
    ]
    return data


SETUP = """() => {
  window.KuSheERPStore = Object.freeze({...KuSheERPStore,
    masterOptions: name => fixture[name], allowanceAccountingRows: () => []});
  window.KushePaymentCalendar = {mount(){}};
  document.querySelector('#loginView').hidden = true;
  document.querySelector('#appShell').hidden = false;
  window.showView = route => {
    document.body.dataset.route = route;
    for (const view of document.querySelectorAll('.app-view')) {
      view.hidden = view.dataset.view !== route;
      view.classList.toggle('is-active', !view.hidden);
    }
  };
  window.loadExample = data => {
    function freeze(value) {
      if (value && typeof value==='object') {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
      }
    }
    freeze(data);
    window.fixture = data;
    window.dispatchEvent(new CustomEvent('kushe:data-updated'));
  };
}"""


def verify_view(page, route, damaged):
    host = page.locator('.app-view[data-view="'+route+'"]')
    assert fields(host, ['[data-profit-total] strong']) == ('25000' if damaged else '22000',)
    review = host.locator('[data-revenue-review]')
    if not damaged:
        assert not review.count(), route
        return
    assert review.is_visible() and not review.evaluate('el=>el.open'), route
    summary = review.locator(':scope > summary')
    text = summary.inner_text()
    assert '6' in text and '待核對' in text, (route, text)
    summary.click()
    assert review.evaluate('el=>el.open')
    details = review.inner_text()
    assert 'SYN-BAD0' in details and 'SYN-BAD4' in details, details
    extra = review.locator('details')
    assert extra.count() == 1 and not extra.evaluate('el=>el.open')
    expand = extra.locator(':scope > summary')
    expand.click()
    assert extra.evaluate('el=>el.open') and 'SYN-BAD5' in extra.inner_text()
    if route == 'dashboard':
        page.evaluate('KusheDashboard.refresh()')
        assert review.evaluate('el=>el.open') and extra.evaluate('el=>el.open')
    assert not page.locator('[data-fake]').count()
    assert review.evaluate("""el=>{
      const r=el.getBoundingClientRect();
      return r.width>0 && r.left>=-1 && r.right<=innerWidth+1 && el.scrollWidth<=el.clientWidth+2;
    }"""), route
    expand.click()
    summary.click()


def verify_chart(page):
    # Sample each range's last plotted point via the shipped mousemove handler.
    for count, key, amount in [(12, '2026-12', '10,000'), (4, '2026 Q4', '13,200'), (3, '2026', '14,900')]:
        page.locator('#trendRange [data-range="'+str(count)+'"]').click()
        tip = page.locator('#trendChart').evaluate("""el=>{
          const r=el.getBoundingClientRect();
          if (!r.width || !r.height) return '';
          el.dispatchEvent(new MouseEvent('mousemove',{clientX:r.right-1}));
          const text=document.querySelector('#chartTooltip').textContent;
          el.dispatchEvent(new MouseEvent('mouseleave'));
          return text;
        }""")
        assert tip.split() == key.split() + ['$'+amount], tip
        assert fields(page.locator('#dashboard'), ['#trendCurrent']) == ('10000',)


def verify(page, damaged):
    page.evaluate("showView('dashboard')")
    page.evaluate('KusheDashboard.refresh()')
    picker = page.locator('#dashboardMonth')
    picker.select_option('2027-01')
    assert fields(page.locator('#dashboard'), ['#kpiGrid [data-module="billings"] strong']) == ('8000',)
    picker.select_option('2026-12')
    assert fields(page.locator('#dashboard'), ['#kpiGrid [data-module="billings"] strong']) == ('10000',)
    verify_chart(page)
    verify_view(page, 'dashboard', damaged)

    page.evaluate("async()=>{showView('reports');await KusheReports.activate()}")
    for month, amount, source in [('2027-01', '8000', 'JAN'), ('2026-12', '10000', 'DEC')]:
        page.locator('#reportsMonth').fill(month)
        card = page.locator('[data-kpi="reports.revenue"]')
        assert fields(card, ['strong']) == (amount,)
        card.click()
        drawer = page.locator('dialog[data-kpi-detail="reports.revenue"]')
        assert drawer.is_visible() and drawer.get_attribute('data-row-count') == '1'
        assert set(drawer.locator('[data-kpi-source]').evaluate_all('rows=>rows.map(r=>r.dataset.kpiSource)')) == {source}
        drawer.locator('[data-kpi-return]').click()
    verify_view(page, 'reports', damaged)
    page.evaluate("async()=>{KusheReports.deactivate();showView('projects');await KusheProjects.activate()}")
    verify_view(page, 'projects', damaged)
    page.evaluate("KusheProjects.openProject('A')")
    assert fields(page.locator('#projectTabContent'), ['.project-profit-card > strong']) == ('25000' if damaged else '22000',)
    assert page.locator('#projectsApp [data-revenue-review]').count() == int(damaged)
    page.evaluate("document.querySelector('#backProjects').click()")
    page.evaluate('KusheProjects.deactivate()')


def check(browser, markup, width):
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
        page.clock.set_fixed_time('2027-01-01T04:00:00Z')
        page.set_content(markup)
        page.evaluate(isolate)
        page.evaluate(shared['STORE'])
        page.evaluate(SETUP)
        page.evaluate('data=>loadExample(data)', fixture(True))
        for name in ('kpi-navigation', 'dashboard', 'reports', 'projects'):
            page.add_script_tag(path=JS / (name+'.js'))
        page.add_script_tag(content=app)
        page.evaluate("()=>{showView('dashboard');KusheDashboard.init()}")
        for damaged in (True, False):
            data = fixture(damaged)
            if not damaged:
                page.evaluate('data=>loadExample(data)', data)
            verify(page, damaged)
            assert page.evaluate('window.fixture') == data
            assert not page.evaluate('attempts.length') and not errors, errors
        print('PASS', width, 'dashboard, month/quarter/year, drawer, project profit, warnings, no writes')


if __name__ == '__main__':
    markup = shared['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for size in (1440, 390):
                check(chromium, markup, size)
        finally:
            chromium.close()
