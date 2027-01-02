"""Open and cancel real receipt dialogs in disposable, loopback-only K34 fixtures."""
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k34-tests'))
from acceptance import ARS, HTML, PREFIX, finance, source_paths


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
