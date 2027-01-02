"""Open and cancel real receipt dialogs in disposable, loopback-only K34 fixtures."""
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k34-tests'))
from acceptance import ARS, HTML, PREFIX, finance, source_paths


def check_overview(page, mobile):
    app = page.locator('#receivablesApp')
    overview = app.locator('details.ar-overview')
    summary = overview.locator(':scope > summary')
    kpis = overview.locator('.receivable-kpis [data-kpi]')
    assert summary.is_visible() and not overview.evaluate('e=>e.open')
    assert kpis.count() == 5 and not app.locator('[data-kpi]:visible').count()
    assert not app.locator('#chequeToolbar button:visible, #retentionClaimToolbar button:visible').count()
    # This fixture has no merged documents. A dormant toolbar must not occupy a row.
    assert not app.locator('.bg-list-toolbar:visible').count()
    assert app.locator('.ar-glance').is_visible() and app.locator('.ar-list').is_visible()
    summary.tap() if mobile else summary.click()
    assert overview.evaluate('e=>e.open') and overview.locator('[data-kpi]:visible').count() == 5
    assert sorted(kpis.evaluate_all('items=>items.map(e=>e.dataset.kpi)')) == [
        'ar.cash', 'ar.open', 'ar.overdue', 'ar.retention', 'ar.total']
    for selector in ('#chequeToolbar button', '#retentionClaimToolbar button'):
        button = overview.locator(selector)
        assert button.count() == 1 and button.is_visible() and button.is_enabled()
        button.click(trial=True)
    assert not app.locator('.bg-list-toolbar:visible').count()
    summary.tap() if mobile else summary.click()
    assert not overview.evaluate('e=>e.open') and not overview.locator('[data-kpi]:visible').count()
    assert not app.locator('#chequeToolbar button:visible, #retentionClaimToolbar button:visible').count()
    filters = app.locator('.mobile-filter-more' if mobile else '.ar-filter-more')
    toggle = filters.locator(':scope > summary')
    fields = filters.locator('input,select')
    assert fields.count() >= 7
    for expanded in [False, True, False]:
        if filters.evaluate('e=>e.open') != expanded:
            toggle.tap() if mobile else toggle.click()
        assert filters.evaluate('e=>e.open') == expanded
        assert fields.evaluate_all('''(items, expanded) => items.every(e => {
          const b = e.getBoundingClientRect();
          return expanded ? b.width > 0 && b.height > 0 && b.left >= -1 && b.right <= innerWidth + 1
                          : b.width === 0 && b.height === 0;
        })''', expanded), (mobile, expanded)
    print('PASS original overview and closed/open/closed filters', 'mobile' if mobile else 'desktop')
    totals = {}
    for field, kpi in [('due', 'open'), ('held', 'retention')]:
        original = app.locator(f'[data-kpi="ar.{kpi}"] strong').text_content().strip()
        value = app.locator(f'.ar-glance-{field} strong')
        assert original and value.is_visible() and value.text_content().strip() == original
        totals[field] = original

    tabs = app.locator('.mobile-filter-views' if mobile else '.receivable-view-switch')
    current = tabs.locator('button').first
    assert tabs.locator('.ar-count').count() == 4 and app.locator('.ar-stats').is_visible()
    assert tabs.evaluate('e=>e.scrollWidth <= e.clientWidth+1')
    assert app.evaluate('e=>e.scrollWidth <= e.clientWidth+1')
    output = os.getenv('K817Z_SCREENSHOTS')
    if output:
        page.evaluate('window.scrollTo(0,0)')
        page.mouse.move(0,0)
        if mobile:
            page.wait_for_timeout(400)  # Let the tap highlight fade before recording the layout.
        page.screenshot(path=Path(output) / ('form-mobile.png' if mobile else 'form-desktop.png'), animations='disabled')
    held = tabs.locator('[data-ar-held]')
    assert current.get_attribute('aria-pressed') == 'true'
    held.tap() if mobile else held.click()
    listing = app.locator('.ar-list.ar-held-view')
    listing.wait_for()
    assert not overview.evaluate('e=>e.open') and not app.locator('[data-kpi]:visible').count()
    assert held.get_attribute('aria-pressed') == 'true'
    assert listing.locator(f'[data-ar-record="ar:{ARS[1]}"]').is_visible()
    assert not listing.locator('.ar-quick-receive:visible, .ar-choose-bill:visible').count()
    current.tap() if mobile else current.click()
    listing.wait_for(state='detached')
    assert current.get_attribute('aria-pressed') == 'true'

    # Wait for the actual debounced render, including the total for all projects.
    search = app.locator('.mobile-filter-bar input[type="search"]' if mobile else '#receivableQuery')
    a = app.locator(f'[data-ar-record="ar:{ARS[0]}"]')
    b = app.locator(f'[data-ar-record="ar:{ARS[1]}"]')
    a.wait_for()
    search.fill(PREFIX + 'NO-B')
    a.wait_for(state='hidden')
    assert b.is_visible() and app.locator('.ar-record:visible').count() == 1
    b.locator('.ar-k342-hero').wait_for()
    assert b.evaluate('e=>e.open') and not page.locator('#receiptEditorForm').count()
    assert '$80,000' in app.locator('.ar-list-heading').inner_text()
    for field, amount in totals.items():
        assert app.locator(f'.ar-glance-{field} strong').text_content().strip() == amount
    search.fill('SYN-NO-MATCH')
    app.locator('.ar-empty button').wait_for()
    assert not app.locator('.ar-record').count()
    search.fill('')
    a.wait_for()
    assert b.is_visible()


def check_device(browser, server, report, styles, scripts, mobile):
    viewport = dict(width=390, height=844) if mobile else dict(width=1440, height=1000)
    with browser.new_context(viewport=viewport, is_mobile=mobile, has_touch=mobile,
                             service_workers='block', timezone_id='Asia/Taipei') as ctx:
        finance.restrict(ctx, server, report, str(viewport))
        page = finance.open_page(ctx, server)
        # Seed an empty profile without the normalization save used by finance.boot.
        assert page.evaluate('x=>__k28Seed(x)', finance.fixture()) is True
        page.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
        assert finance.call(page, 'load')['ok']
        for path in styles:
            page.add_style_tag(url=server.origin + '/' + path)
        page.add_style_tag(content="""
          .page-frame{margin-left:0!important}
          .page-frame>#billingsView{display:none!important}
          .page-frame>#receivablesView{display:block!important;padding:12px;min-width:0;max-width:100%}
        """)
        for path in scripts:
            page.add_script_tag(url=server.origin + '/' + path)
        page.evaluate('()=>KusheReceivables.activate()')
        before = finance.raw(page)
        page.evaluate("""() => {
          window.submitAttempts = 0;
          document.addEventListener('submit', event => {
            event.preventDefault();
            event.stopImmediatePropagation();
            window.submitAttempts++;
          }, true);
        }""")
        check_overview(page, mobile)
        assert page.evaluate('submitAttempts') == 0 and finance.raw(page) == before
        # A has 40,000 already cleared. B has a separate retention recovery only.
        for index, amount in enumerate((60000, 80000)):
            record = page.locator('[data-ar-record="ar:' + ARS[index] + '"]')
            assert not record.evaluate('e=>e.open')
            shortcut = record.locator('button.ar-quick-receive')
            assert shortcut.count() == 1 and shortcut.is_enabled() and shortcut.is_visible()
            if mobile:
                shortcut.tap()
            else:
                shortcut.click()
            form = page.locator('#receiptEditorForm')
            form.wait_for()
            card = page.locator('.receipt-card')
            assert card.locator('header h2').inner_text() == PREFIX + 'NO-' + 'AB'[index]
            cash = form.locator('input[name="cashAmount"]')
            assert cash.input_value() == cash.get_attribute('max') == str(amount)
            assert not record.evaluate('e=>e.open')
            card.locator('[data-close-detail]').first.click()
            form.wait_for(state='detached')
            assert page.evaluate('submitAttempts') == 0 and finance.raw(page) == before
        assert not report.data['pageErrors'] and not report.data['externalRequests'], report.data
        print('PASS', viewport, 'correct original receipt forms, balances, cancel, unchanged storage')


def main():
    styles, scripts = source_paths()
    server = finance.Server((ROOT / 'assets/js/erp-store.js').read_bytes(), ROOT, extra=styles + scripts)
    html = HTML.replace('<body>', '<body id="appShell">')
    server.resources['/fixture.html'] = (html.encode(), 'text/html; charset=utf-8')
    with TemporaryDirectory() as output, server, sync_playwright() as pw:
        report = finance.Report(Path(output))
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for mobile in (False, True):
                check_device(browser, server, report, styles, scripts, mobile)
        finally:
            browser.close()


if __name__ == '__main__':
    main()
