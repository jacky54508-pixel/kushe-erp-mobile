"""Two tabs and separate desktop / mobile contexts, no real persistence."""
from contextlib import ExitStack
import json
import os
from pathlib import Path
import runpy
import subprocess

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
offline = runpy.run_path(str(ROOT / '.k817n-tests/browser.py'))
dates, shared = offline['dates'], offline['shared']

# Keep the transaction ID and principal while changing the month and bank.
MOVE = """async ([method, id]) => {
  const store = window.KuSheERPStore;
  const input = {date:'2026-11-30', bankId:'SYN-P-ALT', amount:100, fee:10,
    feePayer:'company', paymentMethod:'銀行轉帳', note:'SYN-peer'};
  if (method==='updateReceipt') input.cashAmount=input.amount;
  await store[method](id,input);
}"""

CASES = [
    ('receipts', 'updateReceipt', 'KusheBilling.openEditReceipt', '#receiptEditorForm'),
    ('payments', 'updatePayablePayment', 'KushePayables.openEditPayment', '#editPayablePaymentForm'),
    ('retentionReceipts', 'updateRetentionReceipt', 'KusheBilling.openEditRetentionReceipt', '#editRetentionReceiptForm')
]


def check(browser, markup, seed, width, case):
    field, method, opener, selector = case
    row = next(r for r in seed[field] if r.get('collectionType') != 'employee_cash')
    key = row['id']
    ledger = dict(data=seed, sync_version=1, updated_at='1')
    errors = []

    def write(version, data):
        if version != ledger['sync_version']:
            return dict(status='CONFLICT')
        ledger.update(data=data, sync_version=version+1, updated_at=str(version+1))
        return dict(status='OK', version=version+1)

    def current():
        return next(r for r in ledger['data'][field] if r['id'] == key)

    with ExitStack() as stack:
        def context(size):
            ctx = stack.enter_context(browser.new_context(
                viewport={'width': size, 'height': 844 if size == 390 else 1024},
                is_mobile=size == 390, has_touch=size == 390, offline=True, service_workers='block',
                reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei'))
            ctx.route('**/*', lambda route: route.abort())
            ctx.on('request', lambda req: errors.append(req.url))
            ctx.expose_function('readExample', lambda: ledger)
            ctx.expose_function('writeExample', write)
            return ctx

        def open_page(ctx):
            page = ctx.new_page()
            page.on('pageerror', lambda err: errors.append(str(err)))
            page.set_default_timeout(7000)
            page.clock.set_fixed_time('2026-12-25T04:00:00Z')
            page.set_content(markup)
            page.evaluate(shared['ISOLATE'])
            page.add_script_tag(path=ROOT / 'assets/js/erp-store.js')
            page.evaluate(offline['SETUP'], ledger)
            return page

        desktop = context(1440)
        peer = open_page(desktop)
        page = open_page(context(width) if width == 390 else desktop)
        dates['dialogs'](page)
        page.evaluate('route=>document.body.dataset.route=route',
                      'payables' if field == 'payments' else 'receivables')

        def edit(note):
            page.evaluate('id=>'+opener+'(id)', key)
            form = page.locator(selector)
            assert form.is_visible(), page.evaluate('messages')
            form.locator('[name=note]').fill(note)
            assert form.evaluate('f=>f.checkValidity()'), form.inner_text()
            return form

        def submit(form):
            page.evaluate('messages.length=0')
            button = form.locator('button[type=submit]')
            assert button.is_enabled(), form.inner_text()
            button.evaluate('b=>b.form.requestSubmit(b)')
            page.wait_for_function('messages.length>0')
            return page.evaluate('messages')

        old = edit('SYN-old-note')
        peer.evaluate(MOVE, [method, key])
        assert ledger['sync_version'] == 2 and not peer.evaluate('attempts.length')
        assert current()['date'] == '2026-11-30' and current()['bankId'] == 'SYN-P-ALT'
        assert current()['amount'] == row['amount'] == 100
        assert current()['bankTransactionId'] == row['bankTransactionId']
        saved = ledger['data']

        # No refresh: the version check must stop the outdated device.
        before = page.evaluate('snapshot()')
        feedback = submit(old)
        assert 'CONFLICT' in str(feedback) and page.evaluate('prepared.length') == 1, feedback
        assert ledger['sync_version'] == 2 and page.evaluate('snapshot()') == before

        # Inject the newer state while the dialog stays open. The stale form
        # should now be stopped locally before any transport request.
        page.evaluate('async r=>{prepared.length=0;await refreshExample(r)}', ledger)
        before = page.evaluate('snapshot()')
        feedback = submit(old)
        assert any('已變' in msg and '核對' in msg for msg in feedback), feedback
        assert old.is_visible() and old.locator('[name=note]').input_value() == 'SYN-old-note'
        assert old.locator('[name=date]').input_value() == row['date']
        assert ledger['sync_version'] == 2 and not page.evaluate('prepared.length')
        assert page.evaluate('snapshot()') == before
        old.locator('[data-close-detail]').first.evaluate('b=>b.click()')
        assert not old.count()

        # Reopening and changing only the note must preserve the peer's posting.
        fresh = edit('SYN-fresh-note')
        assert fresh.locator('[name=date]').input_value() == '2026-11-30'
        feedback = submit(fresh)
        assert ledger['sync_version'] == 3 and not fresh.count(), feedback
        assert current()['note'] == 'SYN-fresh-note'
        assert page.evaluate('prepared.length') == 1
        for name in ('banks', 'bankTransactions'):
            keys = ('id', 'balance', 'income', 'expense') if name == 'banks' else (
                'id', 'bankId', 'sourceId', 'amount', 'date', 'fee', 'feePayer')
            def financials(data):
                return sorted(tuple(r.get(k) for k in keys) for r in data[name])
            assert financials(saved) == financials(ledger['data'])
        assert not page.evaluate('attempts.length') and not errors, errors
        print('PASS', width, field, 'version conflict, preserved input, fresh note, same bank postings')


if __name__ == '__main__':
    data = json.loads(subprocess.check_output(['node', '-e', dates['SEED']], cwd=ROOT))
    data['banks'].append(dict(id='SYN-P-ALT', name='合成乙行', openingBalance=5000, balance=5000, income=0, expense=0))
    html = shared['shell']()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for size in (1440, 390):
                for case in CASES:
                    check(browser, html, data, size, case)
        finally:
            browser.close()
