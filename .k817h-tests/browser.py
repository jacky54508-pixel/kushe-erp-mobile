"""Real invoice and report controls, intercepted saves, offline synthetic data only."""
import os
import runpy
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SALES = runpy.run_path(str(ROOT / '.k816t-tests/browser.py'))


def check(browser, width):
    mobile = width < 600
    errors, dialogs = [], []
    with browser.new_context(viewport={'width': width, 'height': 844 if mobile else 1000},
                             is_mobile=mobile, has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda r: r.abort())
        ctx.on('request', lambda r: errors.append(r.url))
        page = ctx.new_page()
        page.set_default_timeout(6000)
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.on('dialog', lambda d: (dialogs.append(d.type), d.dismiss()))
        initial = SALES['load'](page, SALES['base']['shell']())
        box = '.mobile-invoices' if mobile else '.invoice-desktop-table-wrap'
        page.locator(box+' [data-edit-invoice][data-source="B"]').click()
        form = page.locator('#outputInvoiceForm')
        button = form.locator(SALES['SUBMIT'])
        alert = form.locator('[data-output-invoice-review]')
        SALES['fill'](form, note='模擬備註', invoiceDate='2026-12-05', invoiceNumber='ZZ00000303')
        assert button.is_enabled() and alert.is_hidden()
        for number in ['\u200d', 'ZZ\u200d00000301']:
            before = len(dialogs)
            form.evaluate('(f,n)=>{f.elements.invoiceNumber.value=n;f.requestSubmit()}', number)
            assert SALES['check_alert'](form, alert)
            if len(number) == 1:
                assert button.is_disabled()
            else:
                assert button.is_disabled() or dialogs[before:] == ['confirm']
            assert form.locator('[name=note]').input_value() == '模擬備註'
            assert page.evaluate('!calls.length && !attempts.length')
        form.locator('[data-close-detail]').first.click()
        assert page.evaluate('JSON.stringify(reader.getState())') == initial

        # Add an existing duplicate of A. B stays editable. Both copies of A
        # must still be included, with a reason on each desktop or mobile row.
        snapshot = page.evaluate("""async () => {
          const data=structuredClone(reader.getState());
          const a=data.invoices.find(i=>i.id==='OUT-A');
          data.invoices.push({...a,id:'COPY-A',invoiceId:'COPY-A'});
          await reader.loadEphemeralSnapshot(data,{userId:'SYN'});
          window.KusheKpi.attrs=key=>' data-kpi="'+key+'"';
          window.KusheDashboard={readSnapshot:()=>({})};
          window.KusheProjectFinance={profitStrip:()=>''};
          window.KuSheERPStore=Object.freeze({...KuSheERPStore,monthlyPayrollGroups:()=>[],invoiceAllowanceRows:()=>[]});
          KusheInvoices.render();
          return JSON.stringify(reader.getState());
        }""")
        page.add_script_tag(path=ROOT / 'assets/js/reports.js')
        assert page.locator(box+' [data-edit-invoice][data-source="A"]').count() == 0
        assert page.locator(box+' [data-edit-invoice][data-source="B"]').is_visible()
        details = page.locator(box+' [data-invoice-issue]')
        assert details.count() == 2
        details.first.locator('summary').click()
        assert '重複' in details.first.inner_text()
        for route in ['invoices', 'reports']:
            if route == 'reports':
                page.evaluate("""async () => {
                  showRoute('reports');
                  await KusheReports.activate();
                  const el=document.querySelector('#reportsMonth');
                  el.value='2026-12';
                  el.dispatchEvent(new Event('change',{bubbles:true}));
                }""")
            view = page.locator('#'+route+'App')
            warning = view.locator('[data-input-review-summary]')
            assert warning.is_visible()
            text = warning.inner_text().replace(',', '')
            assert all(t in text for t in ['2 筆銷項發票待核對', '180', '3780']), text
            assert warning.evaluate("""e=>{
                const r=e.getBoundingClientRect();
                return r.left>=-1 && r.right<=innerWidth+1 && e.scrollWidth<=e.clientWidth+2;
            }""")
            for k, amount in [('tax', '270'), ('gross', '5670')]:
                cell = view.locator(f'[data-kpi="{route}.output-{k}"] strong').first
                assert amount in cell.inner_text().replace(',', '')
        assert page.evaluate('JSON.stringify(reader.getState())') == snapshot
        assert page.evaluate('!calls.length && !attempts.length')
        assert not errors, errors
        print('PASS', width, 'sales edits, split review, duplicates, original amounts, no writes or requests')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for width in (1440, 390):
                check(browser, width)
        finally:
            browser.close()
