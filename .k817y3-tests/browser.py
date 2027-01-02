"""Offline cross-year date notices on desktop and mobile, with frozen synthetic rows."""
import os
from pathlib import Path
import runpy

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
labor = runpy.run_path(str(ROOT / '.k817y2-tests/browser.py'))
base, shared, fields = labor['base'], labor['shared'], labor['fields']
DEC, JAN = '2026-12', '2027-01'
TAG = '<em data-fake>甲</em>'
UNKNOWN = '2027/01/01' + TAG


def fixture(case):
    data = labor['example']('clean')
    data['materialUsages'] = [
        dict(id='U1', project='A', date=JAN+'-02', amount=400, materialName='合成材料甲'),
        dict(id='U2', project='A', date=JAN+'-01', amount=350, materialName='合成材料乙')]
    data['invoices'] = [
        dict(id='I', invoiceType='input', invoiceDate=JAN+'-01', invoiceNumber='ZZ00000001',
             status='issued', netAmount=1000, taxAmount=50, grossAmount=1050),
        dict(id='O', invoiceType='output', invoiceDate=DEC+'-31', invoiceNumber='ZZ00000002',
             status='issued', netAmount=20000, taxAmount=1000, grossAmount=21000)]
    if case == 'prefix':
        data['attendance'][0]['date'] = DEC+'-32'
        data['commissions'][0]['date'] = JAN+'-00'
        data['materialUsages'][1]['date'] = JAN+'-32'
        data['invoices'][0].update(invoiceDate=JAN+'-32', invoiceNumber='ZZ00000001'+TAG)
        data['invoices'][1]['invoiceDate'] = DEC+'-32'
    elif case == 'unknown':
        data['attendance'][0]['date'] = UNKNOWN
        data['materialUsages'][1]['date'] = UNKNOWN
        data['invoices'][0]['invoiceDate'] = UNKNOWN
    else:
        assert case == 'clean'
    for invoice in data['invoices']:
        invoice['date'] = invoice['invoiceDate']
    return data


def notice(host, kind, case, month):
    panel = host.locator(f'details[data-date-review="{kind}"]')
    expected = case == 'unknown' or (case == 'prefix' and (kind != 'material' or month == JAN))
    assert panel.count() == int(expected), (host, kind, case, month)
    if not expected:
        return
    summary = panel.locator(':scope > summary')
    assert summary.is_visible() and '待核對' in summary.inner_text()
    assert not panel.evaluate('el=>el.open')
    summary.click()
    assert panel.evaluate('el=>el.open')
    text = panel.inner_text()
    if case == 'unknown':
        assert UNKNOWN in text and '無法確認月份' in text, text
    else:
        day = DEC+'-32' if month == DEC else JAN+('-00' if kind == 'payroll' else '-32')
        assert day in text and '原篩選月份 '+month in text, text
        assert (JAN if month == DEC else DEC) not in text, text
        if kind == 'invoice' and month == JAN:
            assert 'ZZ00000001'+TAG in text, text
    assert panel.evaluate("""el=>{
      const r=el.getBoundingClientRect();
      return r.width>0 && r.left>=-1 && r.right<=innerWidth+1 &&
        [el,el.querySelector('ol')].every(n=>n.scrollWidth<=n.clientWidth+2);
    }"""), (kind, month, text)
    summary.click()
    assert not panel.evaluate('el=>el.open')


def verify(page, case):
    page.evaluate("()=>{showView('dashboard');KusheDashboard.refresh()}")
    for month in (DEC, JAN):
        page.locator('#dashboardMonth').select_option(month)
        notice(page.locator('#dashboardPayrollReview'), 'payroll', case, month)

    jan_cost = '400' if case == 'unknown' else '750'
    for route, picker in [('reports', '#reportsMonth'), ('projects', None),
                          ('materials', '#materialUsageMonth'), ('invoices', '#invoiceMonth')]:
        module = 'Kushe'+route.capitalize()
        page.evaluate("async ([route,name])=>{showView(route);await window[name].activate()}", [route, module])
        host = page.locator('#'+route+'App')
        for month in ((DEC, JAN) if picker else (JAN,)):
            if picker:
                page.locator(picker).fill(month)
            if route == 'reports':
                notice(host, 'payroll', case, month)
            if route in ('reports', 'invoices'):
                notice(host, 'invoice', case, month)
                assert fields(host, [f'[data-kpi="{route}.{key}-tax"] strong' for key in ('output', 'input')]) == (
                    '1000' if month == DEC else '0', '50' if month == JAN and case != 'unknown' else '0')
            if route != 'invoices':
                notice(host, 'material', case, month)
            if route == 'projects':
                assert fields(host, ['[data-project-home-kpi-action="materials"] strong']) == (jan_cost,)
            if route == 'materials':
                assert fields(host, ['[data-kpi="materials.amount"] strong']) == (jan_cost if month == JAN else '0',)
        page.evaluate("name=>window[name].deactivate()", module)


def check(browser, markup, width):
    mobile = width == 390
    errors = []
    with browser.new_context(viewport={'width': width, 'height': 844 if mobile else 1000},
                             is_mobile=mobile, has_touch=mobile, offline=True, service_workers='block',
                             locale='zh-TW', timezone_id='Asia/Taipei', reduced_motion='reduce') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda request: errors.append(request.url))
        page = ctx.new_page()
        page.set_default_timeout(7500)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.clock.set_fixed_time('2027-01-02T04:00:00Z')
        page.set_content(markup)
        for setup in (base['isolate'], shared['STORE'], base['SETUP'], labor['STORE']):
            page.evaluate(setup)
        page.evaluate("""() => {
          window.KusheAuthGate.canView = () => true;
          window.KuSheERPStore = Object.freeze({...KuSheERPStore, invoiceRows:()=>fixture.invoices});
        }""")
        page.evaluate('data=>loadExample(data)', fixture('clean'))
        for name in ('kpi-navigation', 'banks', 'dashboard', 'materials', 'projects', 'invoices', 'reports'):
            page.add_script_tag(path=ROOT / 'assets/js' / (name+'.js'))
        page.add_script_tag(content=base['app'])
        page.evaluate("()=>{showView('dashboard');KusheDashboard.init()}")
        for case in ('clean', 'prefix', 'unknown', 'clean'):
            data = fixture(case)
            page.evaluate('data=>loadExample(data)', data)
            verify(page, case)
            assert not page.locator('[data-fake]').count()
            assert page.evaluate('window.fixture') == data
            assert not page.evaluate('attempts.length') and not errors, (case, errors)
            print('PASS', width, case, 'dashboard, reports, projects, materials, invoices, no writes')


if __name__ == '__main__':
    shell = shared['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for size in (1440, 390):
                check(chromium, shell, size)
        finally:
            chromium.close()
