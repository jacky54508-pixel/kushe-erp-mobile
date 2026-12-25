"""Offline desktop and mobile checks of undated bank and retention notices."""
import copy
import json
import os
import runpy
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
receipt = runpy.run_path(str(ROOT / '.k816y-tests/browser.py'))
shared = receipt['base']['shared']
MESSAGES = ('保留款收回月份待核對', '銀行流水缺少日期')


def examples():
    snapshot = json.loads(subprocess.check_output(
        ['node', '.k816y-tests/receipts.cjs', '--browser-seed'], cwd=ROOT))
    yield snapshot, False
    damaged = copy.deepcopy(snapshot)
    ar, = damaged['receivables']
    bill, = damaged['billings']
    bank, = damaged['banks']
    assert ar['billingId'] == bill['id'] and ar['retentionAmount'] == 2000
    assert ar['legacyRetentionReceived'] == 0 and not damaged['retentionReceipts']
    for row in (ar, bill):
        row.update(retentionReceived=700, remainingRetention=1300, retentionStatus='partial')
    # A separate bank credit has no posting day. Its amount must not be
    # attributed to the missing installment or used to date the AR.
    damaged['bankTransactions'].append(dict(
        id='SYN-UNDATED', bankId=bank['id'], direction='in', type='收入',
        sourceType='manual', amount=510, category='合成入帳'))
    bank['income'] += 510
    bank['balance'] += 510
    yield damaged, True


def check(browser, markup, data, damaged, width):
    mobile = width == 390
    errors = []
    with browser.new_context(viewport={'width': width, 'height': 844 if mobile else 1000},
                             is_mobile=mobile, has_touch=mobile, service_workers='block',
                             locale='zh-TW', timezone_id='Asia/Taipei', offline=True,
                             reduced_motion='reduce') as context:
        context.route('**/*', lambda route: route.abort())
        context.on('request', lambda request: errors.append(request.url))
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_default_timeout(6000)
        page.clock.set_fixed_time('2026-12-23T06:00:00Z')
        page.set_content(markup)
        page.evaluate(shared['ISOLATE'])
        for name in ('kpi-navigation', 'erp-store'):
            page.add_script_tag(path=receipt['JS'] / f'{name}.js')
        original = page.evaluate(receipt['SETUP'], data)
        for name in ('dashboard', 'display-sort', 'payables', 'banks', 'reports'):
            page.add_script_tag(path=receipt['JS'] / f'{name}.js')

        def verify(container):
            notices = page.locator(container + ' [data-period-review]:visible')
            if damaged:
                assert notices.count() == 1
                if notices.locator('details:not([open])').count():
                    notices.locator('details:not([open]) summary').click()
            text = ' '.join(notices.all_inner_texts())
            if damaged:
                assert all(message in text for message in MESSAGES), (width, container, text)
            else:
                assert not notices.count(), (width, container, text)
            assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == original
            assert not errors and not page.evaluate('attempts.length'), (errors, page.evaluate('attempts'))

        for month in ('2026-11', '2026-12'):
            page.evaluate('month => dashboard(month)', month)
            verify('#cashFlowReview')
        for route, module, picker in (('reports', 'KusheReports', '#reportsMonth'),
                                      ('banks', 'KusheBanks', '[data-bank-month-input]')):
            page.evaluate('async ([route, module]) => {showRoute(route); await window[module].activate()}',
                          [route, module])
            for month in ('2026-11', '2026-12'):
                page.locator(picker).evaluate("""(el, month) => {
                  el.value = month;
                  el.dispatchEvent(new Event('change', {bubbles: true}));
                }""", month)
                verify(f'#{route}App')
            if route == 'banks':
                page.locator('[data-bank-view="reconciliation"]').click()
                verify('#banksApp')
                rows = page.locator('#banksApp [data-reconciliation-status]:visible').filter(has_text='保留款收回')
                assert rows.count() == int(damaged), (width, rows.all_inner_texts())
                if damaged:
                    assert data['receivables'][0]['sourceNo'] in rows.inner_text()
            page.evaluate('module => window[module].deactivate()', module)
        assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == original
        assert not errors and not page.evaluate('attempts.length'), (errors, page.evaluate('attempts'))
        print('PASS', width, 'undated' if damaged else 'normal', 'dashboard, reports, bank, reconciliation')


if __name__ == '__main__':
    html = shared['shell']()
    samples = list(examples())
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for size in (1440, 390):
                for case in samples:
                    check(browser, html, *case, size)
        finally:
            browser.close()
