"""K34 acceptance on loopback with disposable profiles and synthetic records."""
import argparse
from pathlib import Path
import re
import sys

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k30-tests'))
import k30_browser_store as finance
import k30_policy_browser_store as payroll
from k30_browser_ui import SCRIPTS as BASE_SCRIPTS
from k30_fixture import ARS, HTML, GROUP_SETUP, PREFIX, allowance_input
from k343_grouping import check_project_group
from k344_view import check_view_modes
from k3442_hierarchy import check_hierarchy
from k3444_finance_ui import check_enterprise_finance


def source_paths():
    index = (ROOT / 'index.html').read_text(encoding='utf-8')
    styles = re.findall(r'href="(assets/css/[^"?]+)', index)
    required = set(BASE_SCRIPTS) | {'assets/js/receivable-list.js', 'assets/js/receivable-detail-k342.js',
                                    'assets/js/receivable-project-groups-k343.js',
                                    'assets/js/receivable-list-k344.js', 'assets/js/receivable-finance-ui-k3444.js',
                                    'assets/js/receivable-cheques.js',
                                    'assets/js/retention-claims.js'}
    scripts = [p for p in re.findall(r'src="(assets/js/[^"?]+)', index) if p in required]
    assert set(scripts) == required, 'missing required receivables script from index'
    assert 'assets/css/receivable-list.css' in styles
    assert 'assets/css/receivable-project-groups-k343.css' in styles
    assert 'assets/css/receivable-list-k344.css' in styles
    assert 'assets/css/receivable-hierarchy-k3442.css' in styles
    assert 'assets/css/receivable-finance-ui-k3444.css' in styles
    return styles, scripts


def ui_case(browser, server, report, device, styles, scripts):
    width, height = (1440, 1000) if device == 'desktop' else (360, 800)
    mobile = device == 'mobile'
    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile,
                             has_touch=mobile, service_workers='block') as ctx:
        page, _ = finance.boot(ctx, server, report, device)
        group = page.evaluate(GROUP_SETUP)
        finance.post(page, report, device + '-allowance', allowance_input(group_id=group['document']['id']))
        snapshot = finance.raw(page)
        for path in styles:
            page.add_style_tag(url=server.origin + '/' + path)
        # The fixture supplies the route shell. All list and dialog styles come from index.
        page.add_style_tag(content='.page-frame{margin-left:0!important}.page-frame>#billingsView{display:none!important}.page-frame>#receivablesView{display:block!important;padding:12px;min-width:0;max-width:100%}')
        for path in scripts:
            page.add_script_tag(url=server.origin + '/' + path)
        page.evaluate("""() => {
          const original = KusheReceivableList;
          window.KusheReceivableList = {mount(root, ...args) {
            const buttons = [...root.querySelectorAll('button')].map(b => [b, b.onclick, b.disabled]);
            original.mount(root, ...args);
            window.__preservedButtons = buttons.every(([b, action, disabled]) =>
              b.isConnected && b.onclick === action && b.disabled === disabled);
          }};
        }""")
        page.evaluate('()=>KusheReceivables.activate()')
        def check(label, result):
            report.check(device + ' ' + label, result)
        def fits(element):
            return element.evaluate('(e)=>{const r=e.getBoundingClientRect();return r.left>=-1 && r.right<=innerWidth+1 && e.scrollWidth<=e.clientWidth+1}')
        app = page.locator('#receivablesApp')
        overview = app.locator('details.ar-overview')
        toggle = overview.locator(':scope > summary')
        tools = app.locator('#chequeToolbar button:visible, #retentionClaimToolbar button:visible, '
                            '[data-bg-library]:visible, [data-bg-mode]:visible')
        check('overview starts collapsed, with balances and summary accessible',
              toggle.is_visible() and not overview.evaluate('e=>e.open')
              and app.locator('.ar-glance-due strong').is_visible()
              and app.locator('.ar-glance-held').is_visible()
              and not app.locator('[data-kpi]:visible').count() and not tools.count())
        toggle.tap() if mobile else toggle.press('Enter')
        check('original KPIs and management buttons available', overview.locator('[data-kpi]:visible').count() == 5
              and overview.locator('#chequeToolbar button:visible, #retentionClaimToolbar button:visible').count() == 2)
        toolbar = overview.locator('.bg-list-toolbar')
        library = toolbar.locator('[data-bg-library]')
        mode = toolbar.locator('[data-bg-mode]')
        check('one original merge toolbar is accessible inside management',
              overview.evaluate('e=>e.open') and app.locator('.bg-list-toolbar').count() == 1
              and tools.count() == 4 and library.is_visible() and library.is_enabled()
              and mode.is_visible() and mode.is_enabled() and mode.get_attribute('aria-pressed') == 'false')
        # Exercise actionability without entering a document editor or posting anything.
        library.click(trial=True)
        toggle.tap() if mobile else toggle.press('Space')
        check('closing management hides all tools and keeps the list available',
              not overview.evaluate('e=>e.open') and not tools.count()
              and not app.locator('[data-kpi]:visible').count() and app.locator('.ar-list').is_visible())
        if not mobile:
            more = page.locator('.ar-filter-more')
            more.locator('summary').click()
            check('original advanced filters available', more.locator('#receivableCustomer:visible, #receivableProject:visible, #receivableInvoice:visible, #receivableReceiptMonth:visible, #receivableOverdue:visible').count() == 5)
            more.locator('summary').click()
        group_box = page.locator('[data-ar-record="group:' + group['document']['id'] + '"]')
        group_summary = group_box.locator(':scope > summary')
        check('one grouped record with effective totals', group_box.count() == 1 and
              group_summary.locator('.ar-money strong').all_text_contents() == ['$170,100', '$122,000'])
        check('all bound controls survive regrouping', page.evaluate('()=>__preservedButtons'))
        check('group summary fits viewport', fits(group_summary))
        group_summary.scroll_into_view_if_needed()
        page.screenshot(path=report.qa / (device + '-list.png'))
        group_summary.click()
        check('group finance visible after first click', group_box.locator(':scope > .ar-record-body > .bg-finance-details').is_visible())
        group_box.locator('[data-bg-expand]:visible').click()
        source = group_box.locator(('[data-mobile-receivable="' if mobile else '[data-expand-receivable="') + ARS[0] + '"]:visible')
        check('group expands into linked original with invoice', source.count() == 1 and source.locator('.bg-source-invoice').is_visible())
        source.locator('.ar-source-facts > summary').click()
        source.locator('.ar-facts').wait_for()
        check('grouped discount belongs to this source', '-$10,500' in source.inner_text() and PREFIX + 'AGREEMENT-POST' in source.inner_text())
        toggle.tap() if mobile else toggle.click()
        mode.tap() if mobile else mode.click()
        check('original list mode survives redraw with one active management toolbar',
              overview.evaluate('e=>e.open') and mode.is_visible() and mode.get_attribute('aria-pressed') == 'true'
              and app.locator('[data-bg-mode]').count() == 1 and app.locator('[data-bg-library]').count() == 1
              and not group_box.count())
        toggle.tap() if mobile else toggle.click()
        check('switching to original bills preserves the storage snapshot', finance.raw(page) == snapshot)

        record = page.locator('[data-ar-record="ar:' + ARS[0] + '"]')
        control = record.locator(':scope > summary')
        check('four primary fields on a closed record', not record.evaluate('e=>e.open') and
              control.locator('.ar-money strong').all_text_contents() == ['$94,500', '$50,000'] and
              PREFIX + 'PROJECT-A' in control.inner_text() and '部分沖銷' in control.inner_text())
        check('collapsed row has no overflow', fits(control))
        control.focus()
        control.press('Enter')
        facts = record.locator(':scope > .ar-record-body > .ar-facts')
        facts.wait_for()
        hero = record.locator(':scope > .ar-record-body > .ar-k342-hero')
        check('K34.2 finance hero uses four existing presentation balances',
              hero.locator('.ar-k342-metric').count() == 4
              and all(value in hero.inner_text() for value in ('$94,500', '$50,000', '$40,000', '$4,500')))
        invoice = facts.locator('.ar-k342-invoice-facts')
        allowance = facts.locator('.ar-k342-allowance-facts')
        check('K34.2 secondary source and allowance sections start collapsed',
              invoice.count() == 1 and allowance.count() == 1
              and not invoice.evaluate('e=>e.open') and not allowance.evaluate('e=>e.open'))
        invoice.locator('summary').click()
        allowance.locator('summary').click()
        check('single record shows actual allowance, retention and source', all(value in facts.inner_text()
              for value in ('$4,500', '$10,500', PREFIX + 'NO-A', '已入帳折讓')))
        ledger = record.locator('.ar-desktop .receivable-detail-panel')
        check('K34.2 existing receipt panel is folded into compact audit sections',
              ledger.locator('.ar-k342-ledger').count() >= 2
              and ledger.locator('.ar-k342-ledger.is-summary').evaluate('e=>e.open')
              and not ledger.locator('.ar-k342-ledger.is-history').first.evaluate('e=>e.open'))
        check('K34.2 receipt editing actions remain in the original audit section',
              ledger.locator('[data-edit-receipt]').count() >= 1)
        if mobile:
            mobile_history = record.locator('.ar-mobile .ar-k342-mobile-history')
            check('K34.2 mobile history is folded instead of overflowing the card',
                  mobile_history.count() >= 1 and not mobile_history.first.evaluate('e=>e.open'))
            mobile_history.first.locator('summary').click()
            check('K34.2 mobile receipt edit controls remain accessible',
                  mobile_history.first.locator('.mobile-action-row button').count() >= 1)
        else:
            desktop_history = ledger.locator('.ar-k342-ledger.is-history').first
            desktop_history.locator('summary').click()
            check('K34.2 desktop receipt edit controls remain accessible',
                  desktop_history.locator('[data-edit-receipt]:visible').count() >= 1)
        check('expanded detail fits viewport', fits(record))
        facts.locator('.ar-lines > summary').click()
        check('original bill items available', PREFIX + 'ORIGINAL-WORK-A' in facts.inner_text())
        check('existing receipt history opens with record', '本期收款紀錄' in record.inner_text() and '$40,000' in record.inner_text())
        control.scroll_into_view_if_needed()
        page.screenshot(path=report.qa / (device + '-expanded.png'))
        collect = record.locator('.receivable-action-collect:visible').first
        check('K34.2 active collect button is compact, not a full-width block',
              collect.evaluate('e=>e.getBoundingClientRect().width < 220'))
        collect.click()
        page.locator('#receiptEditorForm').wait_for()
        check('collection targets effective original balance', '$50,000' in page.locator('.receipt-card').inner_text())
        page.locator('.receipt-card [data-close-detail]').first.click()
        record.locator('.receivable-action-retention:visible').click()
        page.locator('#retentionReceiptForm').wait_for()
        check('retention targets original', '$4,500' in page.locator('.receipt-card').inner_text())
        page.locator('.receipt-card [data-close-detail]').first.click()
        record.locator('[data-retention-plan]:visible').click()
        page.locator('#retentionClaimForm').wait_for()
        page.locator('[data-retention-close]:visible').first.click()
        record.locator('.receivable-detail-link:visible').click()
        check('billing detail points to original number', PREFIX + 'NO-A' in page.locator('.erp-detail-card').inner_text())
        page.locator('.erp-detail-card [data-close-detail]').first.click()
        control.press('Space')
        check('keyboard collapse', not record.evaluate('e=>e.open'))
        search = page.locator('#receivablesApp input[type="search"]:visible')
        search.fill(PREFIX + 'NO-SYNTHETIC-MATCH')
        page.get_by_text('此篩選條件下沒有應收帳款。', exact=True).locator('visible=true').first.wait_for()
        search.fill('')
        control.wait_for()
        check_project_group(page, report, device, report.qa)
        check_view_modes(page, report, device, report.qa)
        check_hierarchy(page, report, device, report.qa)
        check_enterprise_finance(page, report, device, report.qa)
        check('all reads and actions preserve business storage', finance.raw(page) == snapshot)
        check('isolated page has no errors or external requests', not report.data['pageErrors'] and not report.data['externalRequests'])
        report.case(device)


def run(args):
    report = finance.Report(args.output.resolve())
    report.data.update(schema='k34-4-4-enterprise-receivables', mode='candidate')
    styles, scripts = source_paths()
    store = (ROOT / 'assets/js/erp-store.js').read_bytes()
    server = finance.Server(store, ROOT, extra=styles + scripts)
    server.resources['/fixture.html'] = (HTML.encode(), 'text/html; charset=utf-8')
    try:
        with server, sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True, executable_path=args.browser)
            try:
                for device in ('desktop', 'mobile'):
                    ui_case(browser, server, report, device, styles, scripts)
                for case in (finance.run_receipts, finance.run_retention, finance.run_cheques,
                             finance.run_invoice_lifecycle, finance.run_reversal):
                    case(browser, server, report)
                server.resources['/fixture.html'] = (payroll.HTML.encode(), 'text/html; charset=utf-8')
                payroll.run_unbilled_due_and_later_billing(browser, server, report)
                payroll.run_paid_month_second_finalization(browser, server, report)
                report.check('no external requests or browser errors', not report.data['pageErrors'] and not report.data['externalRequests'])
            finally:
                browser.close()
        report.data['status'] = 'PASS'
    except Exception as error:
        report.data['status'] = 'FAIL'
        report.data['failures'].append(str(error))
        raise
    finally:
        report.flush()
        print(report.data['status'], report.data['passCount'], 'checks', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--browser')
    run(parser.parse_args())
