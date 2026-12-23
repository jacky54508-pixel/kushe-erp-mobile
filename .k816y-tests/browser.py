"""Offline receipt evidence checks using the production dashboard, reports and bank views."""
import json
import os
import runpy
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'
receipt_ui = runpy.run_path(str(ROOT / '.k816u-tests/browser.py'))
base = receipt_ui['base']
SETUP = base['SETUP'].replace("'receiptCashAmount',", """
    'receiptCashAmount','receiptSettlementAmount','receiptDeductionAmount','receiptDeductions',
    'subcontractDebitIssue','subcontractLedgerIssue','dailyAttendanceReviews',""")


def cases(seed):
    ar, = seed['receivables']
    payment, = seed['receipts']
    tx, = seed['bankTransactions']
    assert not seed['retentionReceipts']
    assert payment['receivableId'] == ar['id'] and payment['bankTransactionId'] == tx['id']
    assert payment['amount'] == 500 and tx['amount'] == 485 and ar['received'] == 600
    assert ar['receiptDate'].startswith('2026-11') and ar.get('legacyReceived') == 0
    yield seed, False
    yield dict(seed, receipts=[], bankTransactions=[]), True


def dashboard(page, missing):
    for month in ('2026-11', '2026-12', '2026-11'):
        affected = missing and month == '2026-11'
        receipt_ui['cash'](page, month, None if affected else (485 if month == '2026-11' else 0))
        card = page.locator('#kpiGrid .kpi-card').filter(has_text='已收本金')
        assert card.is_visible() and month in card.inner_text()
        expected = '待核對' if affected else ('500' if month == '2026-11' else '0')
        value = base['clean'](card.locator('.kpi-value').inner_text())
        assert value == expected, (month, expected, value)


def reports(page, missing):
    page.evaluate("async () => {showRoute('reports'); await KusheReports.activate()}")
    for month in ('2026-11', '2026-12', '2026-11'):
        page.locator('#reportsMonth').evaluate("""(el, m) => {
            el.value = m;
            el.dispatchEvent(new Event('change', {bubbles: true}));
        }""", month)
        value = page.locator('#reportsApp [data-kpi="reports.received"] strong')
        expected = '0' if month == '2026-12' else ('待核對' if missing else '500')
        assert value.is_visible() and base['clean'](value.inner_text()) == expected, (month, value.inner_text())
    page.evaluate('KusheReports.deactivate()')


def bank(page, missing):
    page.evaluate("async () => {showRoute('banks'); await KusheBanks.activate()}")
    for month in ('2026-11', '2026-12', '2026-11'):
        page.locator('[data-bank-month-input]').evaluate("""(el, m) => {
            el.value = m;
            el.dispatchEvent(new Event('change', {bubbles: true}));
        }""", month)
        warning = page.locator('[data-receipt-review]')
        assert warning.is_visible() == (missing and month == '2026-11'), month
    page.locator('[data-bank-view="reconciliation"]').click()
    if not missing:
        page.locator('[data-bank-reconciliation-normal-toggle]').click()
    expected = 'missing-source' if missing else 'normal'
    rows = page.locator('[data-reconciliation-source="receipt"]:visible')
    assert rows.count() == 1 and rows.get_attribute('data-reconciliation-status') == expected, rows.all_inner_texts()
    page.evaluate('KusheBanks.deactivate()')


def check(browser, html, mobile, data, missing):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors = []
    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile,
                             has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda request: errors.append(request.url))
        page = ctx.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_default_timeout(6000)
        page.clock.set_fixed_time('2026-12-23T06:00:00Z')
        page.set_content(html)
        page.evaluate(base['shared']['ISOLATE'])
        for name in ('kpi-navigation', 'erp-store'):
            page.add_script_tag(path=JS / f'{name}.js')
        initial = page.evaluate(SETUP, data)
        for name in ('dashboard', 'display-sort', 'payables', 'banks', 'reports'):
            page.add_script_tag(path=JS / f'{name}.js')
        for view in (dashboard, reports, bank):
            view(page, missing)
            assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == initial
            assert not errors and not page.evaluate('attempts.length'), (errors, page.evaluate('attempts'))
        print('PASS', width, 'missing both' if missing else 'normal', 'cash, principal, reports, reconciliation, no writes')


if __name__ == '__main__':
    snapshot = json.loads(subprocess.check_output(['node', '.k816y-tests/receipts.cjs', '--browser-seed'], cwd=ROOT))
    markup = base['shared']['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for touch in (False, True):
                for case in cases(snapshot):
                    check(chromium, markup, touch, *case)
        finally:
            chromium.close()
