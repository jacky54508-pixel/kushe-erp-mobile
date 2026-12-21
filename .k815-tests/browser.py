"""Desktop and mobile material/AP views, using K46 synthetic records without a server."""
from copy import deepcopy
import json
import os
from pathlib import Path
import re
import subprocess
import sys

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def fixture():
    # Use the real Store in the network-disabled K46 VM. Give the browser only a snapshot.
    script = """
    const {boot, newSeed, bank, vendor} = require('./.k46-tests/store_fixture.cjs');
    (async () => {
      const h = await boot(newSeed());
      const stock = {material:'material-' + vendor, unitPrice:100, quantity:10,
        settlementMode:'monthly-tax', date:'2026-11-01', idempotencyKey:'nov'};
      const {payableId} = await h.call('addInventoryReceipt', stock);
      const preview = h.call('materialMonthlySettlementPreview', payableId);
      await h.call('closeMaterialMonthlySettlement', payableId, preview.snapshot);
      await h.call('addInventoryReceipt', {...stock, date:'2026-12-01', quantity:3, idempotencyKey:'dec'});
      for (const [date, amount] of [['2026-11-30',400], ['2026-12-10',650]]) {
        await h.call('addPayablePayment', {payableId, date, amount, bankId:bank, fee:15,
          feePayer:'company', idempotencyKey:date});
      }
      await h.call('savePayable', {date:'2026-12-02', item:'合成紅磚', amount:900,
        vendorId:vendor, category:'材料採購'});
      if (h.prohibited.length) throw Error('Unexpected external access');
      console.log(JSON.stringify(h.state()));
    })().catch(error => {console.error(error); process.exitCode = 1;});
    """
    return json.loads(subprocess.check_output(['node', '-e', script], cwd=ROOT,
        env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1', 'PYTHON': sys.executable}))


def shell():
    # Keep the same HTML/CSS order as index.html, without boot, auth or cloud scripts.
    html = (ROOT / 'index.html').read_text(encoding='utf-8')
    html = re.sub(r'<script\b.*?</script>|<img\b[^>]*>', '', html, flags=re.I | re.S)

    def inline(match):
        path = (ROOT / match[1]).resolve()
        assert path.is_relative_to(ROOT / 'assets/css')
        return '<style>' + path.read_text(encoding='utf-8') + '</style>'

    html = re.sub(r'<link rel="stylesheet" href="(assets/css/[^"?]+)[^"]*">', inline, html)
    assert '<script' not in html and '<link ' not in html
    return html


def check_shared_debit(page, state, width):
    # A second vendor claims the same debit. Only the bank's reverse link can identify its owner.
    for linked in (True, False):
        for duplicate_first in (True, False):
            sample = deepcopy(state)
            payment = next(p for p in sample['payments'] if p['date'] == '2026-11-30' and p['amount'] == 400)
            debit = next(t for t in sample['bankTransactions'] if t['id'] == payment['bankTransactionId'])
            assert debit['sourceId'] == payment['id'] and debit['payableId'] == payment['payableId']
            owner = next(p for p in sample['payables'] if p['id'] == payment['payableId'])
            manual = next(p for p in sample['payables'] if p.get('item') == '合成紅磚')
            sample['vendors'].append({'id': 'SYN-OTHER', 'name': '合成第二廠商'})
            manual.update(vendor='SYN-OTHER', vendorName='合成第二廠商', paid=400, status='部分付款')
            duplicate = dict(payment, id='SYN-DUP', payableId=manual['id'], idempotencyKey='SYN-DUP')
            sample['payments'].insert(0 if duplicate_first else len(sample['payments']), duplicate)
            if not linked:
                for key in ('sourceId', 'paymentId', 'payableId'):
                    debit.pop(key, None)

            page.evaluate('sample => Object.assign(KuSheERPStore.getState(), sample)', sample)
            page.locator('#payablePaymentMonth').evaluate(
                "(el) => { el.value = '2026-11'; el.dispatchEvent(new Event('change')); }")
            case = (width, linked, duplicate_first)
            toggle = page.locator('[data-vendor-toggle]:visible')
            assert toggle.count() == (1 if linked else 0), case
            if linked:
                assert toggle.get_attribute('data-vendor-toggle') == 'vendor:' + owner['vendor'], case
                assert '2026-11 付款本金 $400' in toggle.locator('.payable-vendor-totals span').all_text_contents(), case
            review = page.locator('details[data-payment-review]')
            summary = review.locator('summary')
            assert summary.is_visible() and '付款待核對' in summary.inner_text(), case
            if not review.evaluate('el => el.open'):
                summary.click()
            assert review.locator('li:visible').count() == (1 if linked else 2), case
            assert review.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), case
            assert page.evaluate('() => KuSheERPStore.getState()') == sample, case


def check(browser, html, state, mobile):
    errors, requests = [], []
    width, height = (390, 844) if mobile else (1440, 1000)
    with browser.new_context(viewport={'width': width, 'height': height}, has_touch=mobile,
                             is_mobile=mobile, locale='zh-TW', timezone_id='Asia/Taipei',
                             offline=True, service_workers='block', reduced_motion='reduce') as context:
        context.route('**/*', lambda route: route.abort())
        context.on('request', lambda request: requests.append(request.url))
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_content(html)
        page.evaluate("""state => {
          document.querySelector('#loginView').hidden = true;
          document.querySelector('#appShell').hidden = false;
          window.showView = name => {
            document.body.dataset.route = name;
            document.querySelectorAll('.app-view').forEach(view => {
              view.hidden = view.dataset.view !== name;
              view.classList.toggle('is-active', !view.hidden);
            });
          };
          window.KuSheERPStore = {getState:() => state, load:async () => {}, num:x => Number(x) || 0,
            masterOptions:key => state[key], inventoryReceiptPayablePreview:() => ({allowed:false}),
            materialInventorySummary:id => state.materials.find(row => row.id === id)};
        }""", state)
        for script in ('kpi-navigation.js', 'materials.js', 'payables.js'):
            page.add_script_tag(path=str(ROOT / 'assets/js' / script))

        page.evaluate("() => { showView('materials'); KusheMaterials.activate(); }")
        selector = '.material-inventory-mobile article' if mobile else '.material-inventory-desktop tbody tr'
        rows = page.locator(selector + ':visible')
        assert rows.count() == 2, (width, errors)
        for date, status, amount in [('2026-11-01', '已月結', '$1,000'), ('2026-12-01', '待月結', '$300')]:
            row = rows.filter(has_text=date)
            assert date[:7] + ' ' + status in row.locator('.material-receipt-linked').inner_text()
            if mobile:
                assert row.locator('dl div').filter(has_text='未稅小計').locator('dd').inner_text() == amount
            else:
                assert row.locator('td').nth(4).inner_text().split() == [amount, '未稅']
            assert '$1,050' not in row.inner_text()

        page.evaluate("""async () => {
          KusheMaterials.deactivate(); showView('payables'); await KushePayables.activate();
        }""")
        toggle = page.locator('[data-vendor-toggle]:visible')
        toggle.click()
        manual = page.locator('.payable-account-card').filter(has_text='合成紅磚')
        assert manual.locator('.payable-account-item strong').inner_text() == '合成紅磚'
        manual.locator('[data-mobile-payable-expand]').click()
        assert manual.locator('.payable-account-expense strong').inner_text() == '合成紅磚'
        assert manual.locator('[data-pay]').is_visible()
        assert page.locator('[data-review-monthly]').is_visible()
        for month, amount in [('2026-11', '$400'), ('2026-12', '$650'), ('', None)]:
            page.locator('#payablePaymentMonth').evaluate(
                "(el, value) => { el.value = value; el.dispatchEvent(new Event('change')); }", month)
            totals = toggle.locator('.payable-vendor-totals')
            assert totals.is_visible()
            labels = totals.locator('span').all_text_contents()
            if month:
                assert labels == ['應付 $1,050', '累計已付 $1,050', month + ' 付款本金 ' + amount], labels
            else:
                assert '已付 $1,050' in labels and len(labels) == 2, labels
            assert totals.evaluate('el => el.scrollWidth <= el.clientWidth + 1'), (width, labels)
        assert page.evaluate('() => KuSheERPStore.getState()') == state
        assert page.locator('details[data-payment-review]').count() == 0
        check_shared_debit(page, state, width)
        assert not requests and not errors, (width, requests, errors)
        print('PASS', width, 'material subtotals, monthly status, manual item, installments and debit ownership')


if __name__ == '__main__':
    data, markup = fixture(), shell()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            for touch in (False, True):
                check(browser, markup, data, touch)
        finally:
            browser.close()
