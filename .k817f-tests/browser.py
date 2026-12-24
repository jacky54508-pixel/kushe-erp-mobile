"""Read-only real invoice and report pages with intercepted writers and no network."""
import os
import runpy
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = runpy.run_path(str(ROOT / '.k816m-tests/browser.py'))
ALERT = '[data-input-review-summary]'


def check(browser, mobile):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors = []
    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile,
                             has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda req: errors.append(req.url))
        page = ctx.new_page()
        page.set_default_timeout(5000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', lambda dialog: (errors.append(dialog.message), dialog.dismiss()))
        page.set_content(BASE['shell']())
        page.evaluate(BASE['ISOLATE'])
        page.add_script_tag(path=ROOT / 'assets/js/erp-store.js')
        page.evaluate('() => { window.reader = KuSheERPStore; }')
        page.evaluate(BASE['shared']['FIXTURE'])
        page.evaluate(BASE['FIXTURE'])
        page.evaluate("""() => {
          window.KusheKpi.attrs=key=>' data-kpi="'+key+'"';
          window.KusheDashboard={readSnapshot:()=>({})};
          window.KusheProjectFinance={profitStrip:()=>''};
          window.KuSheERPStore=Object.freeze({...KuSheERPStore,monthlyPayrollGroups:()=>[],
            invoiceAllowanceRows:()=>[]});
        }""")
        for name in ['invoices', 'reports']:
            page.add_script_tag(path=ROOT / f'assets/js/{name}.js')
        before = page.evaluate('snapshot(true)')
        for route, module, picker in [('invoices', 'KusheInvoices', 'invoiceMonth'),
                                      ('reports', 'KusheReports', 'reportsMonth')]:
            page.evaluate("""async ([route, module, picker]) => {
              showRoute(route);
              await window[module].activate();
              const m=document.getElementById(picker);
              m.value='2026-12';
              m.dispatchEvent(new Event('change',{bubbles:true}));
            }""", [route, module, picker])
            view = page.locator('#' + route + 'App')
            summary = view.locator(ALERT)
            assert summary.is_visible(), route
            msg = summary.inner_text().replace(',', '')
            assert all(t in msg for t in ['2 筆進項發票待核對', '150', '3150']), msg
            assert summary.evaluate("""el => {
              const b=el.getBoundingClientRect();
              return b.width>0 && b.left>=-1 && b.right<=innerWidth+1 && el.scrollWidth<=el.clientWidth+2;
            }"""), (route, width)
            assert '150' in view.locator(f'[data-kpi="{route}.input-tax"] strong').first.inner_text()
            if route == 'invoices':
                issues = view.locator('[data-invoice-issue]:visible')
                assert issues.count() == 2, issues.count()
                issues.first.locator('summary').click()
                assert '重複' in issues.first.inner_text()
                assert not page.locator('[data-injected]').count()
            assert page.evaluate('JSON.stringify(reader.getState())') == before

        expected = page.evaluate('snapshot(false)')
        page.evaluate("""() => {
          showRoute('invoices');
          KusheInvoices.render();
          KusheReports.render();
        }""")
        assert page.locator(ALERT).count() == 0
        page.locator('#newInputInvoice').click()
        form = page.locator('#inputInvoiceForm')
        submit = form.locator(BASE['SUBMIT'])
        warning = form.locator(BASE['ALERT'])
        BASE['fill'](form, status='issued', invoiceDate='2026-12-03', invoiceNumber='ZZ00000209',
                     amount='420', note='保留發票草稿')
        assert submit.is_enabled()
        for field, value in [('amount', '0'), ('invoiceNumber', 'ZZ\u200d00000201')]:
            BASE['fill'](form, amount='420', invoiceNumber='ZZ00000209')
            assert submit.is_enabled()
            # Last-moment changes without a prior input event still cannot save.
            form.evaluate('''(f,p) => {f.elements.namedItem(p[0]).value=p[1]; f.requestSubmit()}''', [field, value])
            assert warning.is_visible() and submit.is_disabled()
            assert form.locator('[name=note]').input_value() == '保留發票草稿'
            assert page.evaluate('calls.length===0 && attempts.length===0')
        assert page.evaluate('JSON.stringify(reader.getState())') == expected
        assert not errors, errors
        print('PASS', width, 'invoice and report totals, warning layout, row details, late edits, no writes')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for phone in (False, True):
                check(browser, phone)
        finally:
            browser.close()
