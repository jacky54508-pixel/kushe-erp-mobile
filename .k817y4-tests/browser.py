"""Exercise the real navigation, month filters and drawers with offline, frozen rows."""
import os
from pathlib import Path
import runpy

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
dates = runpy.run_path(str(ROOT / '.k817y3-tests/browser.py'))
base, shared, labor, fields = (dates[key] for key in ('base', 'shared', 'labor', 'fields'))
DEC, JAN = '2026-12', '2027-01'
BEFORE, AFTER = '2026-12-31T15:59:59Z', '2026-12-31T16:00:01Z'


def verify_reports(page):
    page.evaluate("KushePhase1.navigate('reports',{instant:true})")
    report = page.locator('#reportsApp')
    picker = report.locator('#reportsMonth')

    def check(month, pinned=False):
        assert picker.is_visible() and picker.input_value() == month
        label = report.locator('.reports-month span')
        assert ('已固定' if pinned else '跟隨本月') in label.inner_text()
        assert fields(report, [f'[data-kpi="reports.{key}"] strong'
                               for key in ('revenue', 'payroll', 'output-tax', 'input-tax')]) == (
            ('20000', '2000', '1000', '0') if month == DEC else ('0', '300', '0', '50'))

    check(DEC)
    report.locator('[data-kpi="reports.revenue"]').click()
    drawer = page.locator('dialog[data-kpi-detail="reports.revenue"]')
    assert drawer.is_visible()
    page.evaluate("window.dispatchEvent(new Event('focus'))")
    assert drawer.is_visible()
    page.clock.set_fixed_time(AFTER)
    page.evaluate("window.dispatchEvent(new Event('focus'))")
    assert not drawer.count()
    check(JAN)
    picker.fill(DEC)
    page.evaluate("window.dispatchEvent(new Event('kushe:data-updated'))")
    page.evaluate("KushePhase1.navigate('projects',{instant:true})")
    page.evaluate("KushePhase1.navigate('reports',{instant:true})")
    check(DEC, True)
    picker.fill(JAN)
    check(JAN)


def verify_materials(page, mobile):
    card = page.locator('[data-project-home-kpi-action="materials"]')
    ledger = page.locator('.material-usage-ledger')
    picker = ledger.locator('#materialUsageMonth')

    def check(month, amount, ids):
        assert page.locator('body').get_attribute('data-route') == 'materials'
        assert picker.input_value() == month
        assert fields(ledger, ['[data-kpi="materials.amount"] strong']) == (amount,)
        page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))")
        position = ledger.evaluate("""el=>{
          const h=el.querySelector('.material-usage-head h2'), rect=h.getBoundingClientRect();
          const hit=document.elementFromPoint(rect.left+4,rect.top+4);
          return {focused:document.activeElement===h, visible:rect.top>=-1 && rect.bottom<=innerHeight &&
                  rect.left>=-1 && rect.right<=innerWidth+1, uncovered:hit===h,
                  rect:rect.toJSON(), viewport:[innerWidth,innerHeight], hit:hit?.tagName,
                  frame:h.closest('.page-frame').scrollTop, header:document.querySelector('.topbar').getBoundingClientRect().bottom};
        }""")
        print('Position', month, position, flush=True)
        assert position['focused'] and position['visible'] and position['uncovered'], (month, amount, position)
        ledger.locator('[data-kpi="materials.amount"]').click()
        drawer = page.locator('dialog[data-kpi-detail="materials.amount"]')
        assert drawer.is_visible()
        assert set(drawer.locator('[data-kpi-source]').evaluate_all(
            'rows=>rows.map(row=>row.dataset.kpiSource)')) == ids
        drawer.locator('[data-kpi-return]').click()

    page.clock.set_fixed_time(BEFORE)
    page.evaluate("KushePhase1.navigate('projects',{instant:true})")
    assert fields(card, ['strong']) == ('350',) and DEC in card.inner_text()
    page.clock.set_fixed_time(AFTER)
    page.evaluate("KusheAuthGate.canView=route=>route!=='materials'")
    card.click()
    assert page.locator('body').get_attribute('data-route') == 'projects'
    assert not ledger.count()
    page.evaluate("KusheAuthGate.canView=()=>true")
    card.tap() if mobile else card.click()
    check(DEC, '350', {'U0'})
    ledger.locator('#materialUsageProject').select_option('A')
    page.evaluate("KushePhase1.navigate('projects',{instant:true})")
    page.evaluate("KushePhase1.navigate('materials',{instant:true})")
    assert picker.input_value() == DEC and ledger.locator('#materialUsageProject').input_value() == 'A'
    page.evaluate("KushePhase1.navigate('projects',{instant:true})")
    assert fields(card, ['strong']) == ('750',) and JAN in card.inner_text()
    card.press('Enter')
    check(JAN, '750', {'U1', 'U2'})
    assert not ledger.locator('#materialUsageProject').input_value()
    ledger.locator('#materialUsageClear').click()
    assert picker.input_value() == ''
    assert fields(ledger, ['[data-kpi="materials.amount"] strong']) == ('1100',)


def check(browser, markup, width):
    mobile = width == 390
    errors = []
    with browser.new_context(viewport={'width': width, 'height': 844 if mobile else 1000},
                             is_mobile=mobile, has_touch=mobile, offline=True, service_workers='block',
                             locale='zh-TW', timezone_id='America/Los_Angeles', reduced_motion='reduce') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda req: errors.append(req.url))
        page = ctx.new_page()
        page.set_default_timeout(7500)
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.clock.set_fixed_time(BEFORE)
        page.set_content(markup)
        for setup in (base['isolate'], shared['STORE'], base['SETUP'], labor['STORE']):
            page.evaluate(setup)
        page.evaluate("""() => {
          window.KUSHE_PHASE1_CONFIG={moduleLabels:{reports:'報表',projects:'案場',materials:'材料'}};
          KusheAuthGate.canView=()=>true;
          KusheAuthGate.companyContext=()=>({userId:'SYN',status:'active',shadowVerified:true});
          window.KuSheERPStore=Object.freeze({...KuSheERPStore,invoiceRows:()=>fixture.invoices});
        }""")
        data = dates['fixture']('clean')
        data['materialUsages'].append(dict(id='U0', project='A', date=DEC+'-31', amount=350, materialName='合成材料丙'))
        page.evaluate('data=>loadExample(data)', data)
        for name in ('kpi-navigation', 'search-input', 'banks', 'dashboard', 'materials', 'projects', 'invoices', 'reports'):
            page.add_script_tag(path=ROOT / 'assets/js' / (name+'.js'))
        page.add_script_tag(content=base['app'])
        page.evaluate('KusheDashboard.init()')
        verify_reports(page)
        verify_materials(page, mobile)
        assert page.evaluate('window.fixture') == data
        assert not page.evaluate('attempts.length') and not errors, errors
        print('PASS', width, 'Taipei rollover, manual pin, drawer, allowed/denied routes, filters, no writes')


if __name__ == '__main__':
    shell = shared['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for size in (1440, 390):
                check(chromium, shell, size)
        finally:
            chromium.close()
