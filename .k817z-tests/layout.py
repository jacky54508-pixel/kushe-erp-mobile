"""Check the initial AR viewport in the real shell with loopback-only synthetic data."""
from copy import deepcopy
import os
from pathlib import Path
import runpy
import sys
from tempfile import TemporaryDirectory
import traceback

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k34-tests'))
from acceptance import GROUP_SETUP, HTML, PREFIX, finance, source_paths

SIZES = [(1280, 640), (1536, 724), (390, 844), (320, 700)]


def balances(data):
    due = sum(r['amount'] - r.get('received', 0) for r in data['receivables'])
    held = sum(r['retention'] - r.get('retentionReceived', 0) for r in data['receivables'])
    return due, held


def fixture():
    # Extend the K30 no-invoice template before seeding an empty browser profile.
    # A and B retain their original receipt histories and form the merged document.
    data = finance.fixture()
    assert data['meta']['k30Synthetic'] is True
    assert balances(data) == (158000, 10000)
    template = next(b for b in data['billings'] if b['id'] == finance.IDS[2])
    source = next(r for r in data['receivables'] if r['id'] == finance.ARS[2])
    projects = [('晴川一邸 A 區', 960000), ('日光之森', 356000), ('晴川一邸 B 區', 289000),
                ('青田寓所', 221000), ('光影藝廊', 198000), ('合成商辦二期', 167000),
                ('海棠公館', 135000), ('星河大樓', 119000), ('靜水別院', 85000), ('映月森邸', 64000),
                ('晴川一邸 A 區', 244000)]
    project_ids = {}
    for i, (name, gross) in enumerate(projects, 1):
        key = PREFIX + 'LAYOUT-' + str(i)
        bill, ar = deepcopy(template), deepcopy(source)
        number = f'B20261013-{i:03d}'
        if name not in project_ids:
            project_ids[name] = key
            data['projects'].append(dict(id=key, name=name, customer=bill['customer'],
                                         customerName=bill['customerName'], status='進行中'))
        for item in (bill, ar):
            if i == 1:
                item.update(retention=96000, retentionAmount=96000, remainingRetention=96000)
            item.update(project=project_ids[name], projectName=name, preTaxAmount=gross, grossTotal=gross,
                        taxIncludedAmount=gross)
        due = gross - bill['retentionAmount']
        bill.update(id=key+'-BILL', number=number, receivableId=key+'-AR', amount=gross, total=due)
        bill['lines'][0].update(id=key+'-LINE', price=gross, subtotal=gross, amount=gross)
        ar.update(id=bill['receivableId'], billingId=bill['id'], sourceNo=number, untaxedAmount=gross, amount=due)
        data['billings'].append(bill)
        data['receivables'].append(ar)
    assert balances(data) == (2880000, 126000)
    return data


def shell_and_scripts():
    styles, scripts = source_paths()
    html = runpy.run_path(str(ROOT / '.k816c-tests/browser.py'))['shell']()
    # shell() inlines index styles in order and removes all images and boot scripts.
    assert html.count('<style>') == len(styles) >= 61
    assert HTML.count('<script>') == 1 and '<script' not in html
    local = HTML.split('<script>', 1)[1].split('</script>', 1)[0]
    html = html.replace('</head>', '<link rel="icon" href="data:,"></head>')
    html = html.replace('</body>', '<script>' + local + '</script></body>')
    return html, ['assets/js/lucide.min.js', 'assets/js/kpi-navigation.js', *scripts]


ACTIVATE = """async () => {
  document.querySelector('#loginView').hidden = true;
  document.querySelector('#appShell').hidden = false;
  document.body.dataset.route = 'receivables';
  for (const view of document.querySelectorAll('.app-view')) {
    view.hidden = view.dataset.view !== 'receivables';
    view.classList.toggle('is-active', !view.hidden);
  }
  for (const item of document.querySelectorAll('.nav-item'))
    item.classList.toggle('active', item.dataset.module === 'receivables');
  document.querySelector('#welcomeTitle').textContent = '應收帳款';
  document.querySelector('.welcome p').textContent = '隔離驗收 · 虛構資料';
  document.querySelector('#todayLabel').textContent = '首頁月份 2027-01';
  document.querySelector('#dashboardMonth').innerHTML = '<option>2027 年 1 月</option>';
  KusheIcons.render(document);
  window.submitAttempts = 0;
  document.addEventListener('submit', e => {
    e.preventDefault();
    e.stopImmediatePropagation();
    window.submitAttempts++;
  }, true);
  await KusheReceivables.activate();
  await document.fonts.ready;
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
}"""


MEASURE = """app => {
  const frame = app.closest('.page-frame'), list = app.querySelector('.ar-list');
  const rows = [...list.querySelectorAll(':scope > details > summary')];
  const range = document.createRange();
  range.selectNodeContents(rows[0].querySelector('.ar-k343-project-amount.is-open strong'));
  const top = frame.querySelector('.topbar').getBoundingClientRect().bottom;
  const bottom = Math.min(innerHeight, frame.getBoundingClientRect().bottom);
  const visible = node => {
    const b = node.getBoundingClientRect();
    return b.height > 0 && b.width > 0 && b.top >= top - 1 && b.bottom <= bottom + 1 &&
      b.left >= -1 && b.right <= innerWidth + 1 &&
      node.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2));
  };
  return {
    viewport:[innerWidth,innerHeight], top, bottom, scroll:[scrollY,frame.scrollTop],
    rows:rows.length, fullyVisible:rows.filter(visible).length,
    amountLines:range.getClientRects().length,
    first:rows[0]?.getBoundingClientRect().toJSON(), firstVisible:rows.length && visible(rows[0]),
    firstAction:[...rows[0].querySelectorAll('.ar-collect-slot button')].some(visible),
    overflow:[app,list,rows[0]].map(el => el.scrollWidth - el.clientWidth)
  };
}"""


def check_alerts(page, app):
    # Inject pre-rendered alert labels only at the presentation boundary.
    # No cheque, claim or damaged document is written to the synthetic Store.
    page.evaluate("""() => {
      const renderer = window.KusheReceivableList;
      window.KusheReceivableList = {mount(root, ...args) {
        root.querySelector('#chequeToolbar span').textContent = '待核對 2 張 · 到期提醒 3 張';
        root.querySelector('#retentionClaimToolbar span').textContent = '可請領 1 筆';
        const warning = document.createElement('p');
        warning.className = 'bg-warning';
        warning.textContent = '合成測試 · 未能安全分組的原單仍分別顯示。';
        root.querySelector('.bg-list-toolbar').after(warning);
        renderer.mount(root, ...args);
      }};
      try { KusheReceivables.render(); } finally { window.KusheReceivableList = renderer; }
    }""")
    reminder = app.locator('.ar-overview:not([open]) > summary .ar-reminders')
    assert reminder.is_visible() and app.locator(':scope > .bg-warning').is_visible()
    assert all(label in reminder.inner_text() for label in ('可請領 1 筆', '待核對 2 張', '到期提醒 3 張'))
    assert app.evaluate('e=>e.scrollWidth<=e.clientWidth+1')


def check(browser, server, scripts, output, report, width, height):
    name = f'layout-{width}x{height}'
    mobile = width <= 620
    with browser.new_context(viewport=dict(width=width, height=height), is_mobile=mobile, has_touch=mobile,
                             service_workers='block', locale='zh-TW', timezone_id='Asia/Taipei',
                             reduced_motion='reduce') as ctx:
        finance.restrict(ctx, server, report, name)
        page = finance.open_page(ctx, server)
        page.set_default_timeout(8000)

        def capture(suffix=''):
            if output:
                page.screenshot(path=output / (name + suffix + '.png'), animations='disabled')

        try:
            data = fixture()
            due, held = balances(data)
            assert page.evaluate('x=>__k28Seed(x)', data) is True
            page.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
            assert finance.call(page, 'load')['ok']
            # Follow K30 boot's normalization and merge on the disposable synthetic profile.
            normalized = finance.call(page, 'saveCustomer', {'name': PREFIX + '合成客戶',
                                      'note': PREFIX + 'NORMALIZED-SYNTHETIC-BASELINE'}, finance.CUSTOMER)
            assert normalized['ok'], normalized
            group = page.evaluate(GROUP_SETUP)
            before, public = finance.raw(page), finance.public(page)
            assert public == before['idb']['main']
            for path in scripts:
                page.add_script_tag(url=server.origin + '/' + path)
            page.evaluate(ACTIVATE)
            app = page.locator('#receivablesApp')
            overview = app.locator('details.ar-overview')
            toggle = overview.locator(':scope > summary')
            capture()
            metrics = app.evaluate(MEASURE)
            print(name, metrics, flush=True)
            assert metrics['viewport'] == [width, height] and metrics['scroll'] == [0, 0], metrics
            assert metrics['rows'] >= 10 and metrics['fullyVisible'] >= (1 if mobile else 3), metrics
            assert metrics['firstVisible'] and metrics['firstAction'] and max(metrics['overflow']) <= 1, metrics
            assert metrics['amountLines'] == 1, metrics
            assert not overview.locator('button').evaluate_all('els => els.some(e => e.getClientRects().length)')
            if mobile:
                assert app.locator('.mobile-filter-views > button').evaluate_all(
                    'els => els.length === 5 && new Set(els.map(e=>e.getBoundingClientRect().top)).size === 1')
            assert app.locator('.ar-glance-due strong').inner_text() == f'${due:,}'
            assert app.locator('.ar-glance-held strong').inner_text() == f'${held:,}'
            assert app.locator('[data-ar-record="group:' + group['document']['id'] + '"]').count() == 1
            assert toggle.is_visible() and not overview.evaluate('e => e.open')
            assert not app.locator('[data-kpi]:visible, .bg-list-toolbar:visible').count()
            toggle.tap() if mobile else toggle.click()
            assert overview.locator('[data-kpi]:visible').count() == 5
            assert overview.locator('.ar-k3442-info-trigger').is_visible()
            for selector in ('.bg-list-toolbar [data-bg-mode]', '.bg-list-toolbar [data-bg-library]',
                             '#chequeToolbar button', '#retentionClaimToolbar button'):
                control = overview.locator(selector)
                assert control.is_visible() and control.is_enabled(), selector
            capture('-open')
            card = overview.locator('[data-kpi="ar.open"]')
            card.tap() if mobile else card.click()
            drawer = page.locator('dialog.kpi-drawer[open]')
            drawer.wait_for()
            assert drawer.locator('.kpi-drawer-metric strong').inner_text() == f'${due:,}'
            page.keyboard.press('Escape')
            drawer.wait_for(state='detached')
            assert card.evaluate('e=>document.activeElement===e')
            toggle.tap() if mobile else toggle.click()
            assert not overview.evaluate('e => e.open')
            page.evaluate('() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))')
            check_alerts(page, app)
            assert not page.evaluate('submitAttempts') and finance.raw(page) == before and finance.public(page) == public
            print('PASS', name, 'first screen, management, KPI and unchanged synthetic snapshot', flush=True)
        except Exception:
            capture('-failure')
            raise


def main():
    html, scripts = shell_and_scripts()
    server = finance.Server((ROOT / 'assets/js/erp-store.js').read_bytes(), ROOT, extra=scripts)
    server.resources['/fixture.html'] = (html.encode(), 'text/html; charset=utf-8')
    output = os.getenv('K817Z_SCREENSHOTS')
    if output:
        output = Path(output)
        output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as tmp, server, sync_playwright() as pw:
        report = finance.Report(Path(tmp))
        failures = []
        with pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH')) as browser:
            for width, height in SIZES:
                try:
                    check(browser, server, scripts, output, report, width, height)
                except Exception:
                    traceback.print_exc()
                    failures.append((width, height))
        assert not report.data['externalRequests'] and not report.data['pageErrors'], report.data
        assert not failures, failures


if __name__ == '__main__':
    main()
