"""Offline desktop and mobile bank reconciliation of two synthetic receipt months."""
import json
import os
import runpy
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'
base = runpy.run_path(str(ROOT / '.k816r-tests/browser.py'))

# Use real in-memory writers to create valid links. Only copies receive broken links.
SEED = """
const {boot, newSeed, bank} = require('./.k46-tests/store_fixture.cjs');
(async () => {
  const data = newSeed(), bill = 'SYN-K30-BILL-C', ar = bill+'-AR';
  for (const [key,id] of Object.entries({billings:bill, receivables:ar, projects:'SYN-K30-PROJECT-C', banks:bank}))
    data[key] = data[key].filter(r=>r.id===id);
  for (const key of ['invoices','receipts','retentionReceipts','bankTransactions','salaryPayments','payroll',
                     'commissions','dailyLogs','attendance','materialUsages','payables','payments','commissionSettlements'])
    data[key] = [];
  data.meta = {};
  const h = await boot(data);
  const common = {receivableId:ar, bankId:bank, paymentMethod:'銀行轉帳', feePayer:'company'};
  await h.call('addReceipt', {...common, date:'2026-11-30', amount:500, fee:15});
  await h.call('addRetentionReceipt', {...common, date:'2026-12-05', amount:100, fee:0});
  if(h.prohibited.length || h.commits.length!==2)throw Error('unexpected fixture activity');
  console.log(JSON.stringify(h.state()));
})().catch(e => {console.error(e);process.exitCode=1});
"""


def cases(data):
    rows = data['bankTransactions']
    receipt = next(r for r in rows if r['sourceType'] == 'receivable_receipt')
    retention = next(r for r in rows if r['sourceType'] == 'retention_receipt')
    assert len(rows) == 2 and receipt['amount'] == 485 and retention['amount'] == 100
    yield data, 'normal', 'receipt', 485, 100
    yield dict(data, bankTransactions=[retention]), 'missing-bank', 'receipt', None, 100
    yield dict(data, bankTransactions=[*rows, dict(receipt, id='SYN-DUP')]), 'duplicate', 'receipt', None, 100
    yield dict(data, bankTransactions=[receipt]), 'missing-bank', 'retention', 485, None


def cash(page, month, expected):
    page.evaluate('m => dashboard(m)', month)
    card = page.locator('#kpiGrid .kpi-card').filter(has_text='淨現金流')
    assert card.is_visible() and month in card.inner_text()
    value = base['clean'](card.locator('.kpi-value').inner_text())
    warning = page.locator('#cashFlowReview [data-cash-review]')
    if expected is not None:
        assert value == str(expected) and not warning.count(), (month, value)
        return
    assert value == '待核對' and '%' not in card.inner_text(), (month, card.inner_text())
    assert warning.is_visible() and month in warning.inner_text()
    for module in ('receivables', 'banks'):
        button = warning.locator(f'button[data-module="{module}"]')
        assert button.is_visible() and button.is_enabled()
    assert not warning.locator('[data-module="payables"]').count()
    assert warning.evaluate("""el => {
      const r=el.getBoundingClientRect();
      return r.left>=-1 && r.right<=innerWidth+1 && el.scrollWidth<=el.clientWidth+1;
    }""")


def check(browser, html, mobile, seed, status, kind, nov, dec):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors = []
    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile,
                             has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda request: errors.append(request.url))
        page = ctx.new_page()
        page.set_default_timeout(6000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.clock.set_fixed_time('2026-12-23T06:00:00Z')
        page.set_content(html)
        page.evaluate(base['shared']['ISOLATE'])
        for name in ('kpi-navigation', 'erp-store'):
            page.add_script_tag(path=JS / f'{name}.js')
        initial = page.evaluate(base['SETUP'], seed)
        for name in ('dashboard', 'display-sort', 'payables', 'banks'):
            page.add_script_tag(path=JS / f'{name}.js')
        cash(page, '2026-11', nov)
        cash(page, '2026-12', dec)
        cash(page, '2026-11', nov)
        page.evaluate("async () => {showRoute('banks'); await KusheBanks.activate()}")
        for month, expected in [('2026-11', nov), ('2026-12', dec)]:
            page.locator('[data-bank-month-input]').evaluate("""(el, month) => {
              el.value = month;
              el.dispatchEvent(new Event('change', {bubbles: true}));
            }""", month)
            notice = page.locator('[data-receipt-review]')
            assert notice.is_visible() == (expected is None), (month, expected)
        page.locator('[data-bank-view="reconciliation"]').click()
        if status == 'normal':
            page.locator('[data-bank-reconciliation-normal-toggle]').click()
        for source in ('receipt', 'retention') if status == 'normal' else (kind,):
            row = f'[data-reconciliation-status="{status}"][data-reconciliation-source="{source}"]:visible'
            assert page.locator(row).count() == 1, (width, status, source)
        assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == initial
        assert not errors and not page.evaluate('attempts.length'), (errors, page.evaluate('attempts'))
        print('PASS', width, status, kind, 'month switch, bank status, no writes')


if __name__ == '__main__':
    snapshot = json.loads(subprocess.check_output(['node', '-e', SEED], cwd=ROOT))
    markup = base['shared']['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for touch in (False, True):
                for scenario in cases(snapshot):
                    check(chromium, markup, touch, *scenario)
        finally:
            chromium.close()
