"""Exercise cheque registration and confirmation against an isolated memory ledger."""
from copy import deepcopy
import json
import os
from pathlib import Path
import runpy
import subprocess

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'
offline = runpy.run_path(str(ROOT / '.k817n-tests/browser.py'))
shared = offline['shared']
billing = (JS / 'billing.js').read_text(encoding='utf-8')
marker = 'window.KusheBilling={'
assert billing.count(marker) == 1
billing = billing.replace(marker, marker + 'openReceipt,openRetentionReceipt,')
MOUNT = """() => {
  document.body.dataset.route='receivables';
  for (const view of document.querySelectorAll('.app-view')){
    view.hidden=view.id!=='receivablesView';
    view.classList.toggle('is-active',!view.hidden);
  }
}"""
# Change only the drawer and the issuer while the first user has the detail open.
CHANGE = """async ([ar,id,issuer,drawer]) => {
  const s=KuSheERPStore,q=s.getState().receivables[0].receivableCheques.find(t=>t.id===id);
  await s.saveReceivableCheque(ar,{...q,drawer,issuerBank:issuer,
    expectedSnapshot:s.receivableChequeSnapshot(ar)},id);
  window.dispatchEvent(new CustomEvent('kushe:data-updated'));
}"""


def check(browser, html, seed, width, retention):
    mobile = width == 390
    ledger = dict(data=deepcopy(seed), sync_version=1, updated_at='1')
    errors = []
    ar, bank = seed['receivables'][0]['id'], seed['banks'][0]['id']
    kind = '保留款' if retention else '本期應收'

    def write(version, data):
        if version != ledger['sync_version']:
            return dict(status='CONFLICT')
        ledger.update(data=data, sync_version=version + 1, updated_at=str(version + 1))
        return dict(status='OK', version=version + 1)

    with browser.new_context(viewport={'width': width, 'height': 844 if mobile else 1000},
                             is_mobile=mobile, has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda req: errors.append(req.url))
        ctx.expose_function('readExample', lambda: ledger)
        ctx.expose_function('writeExample', write)
        page = ctx.new_page()
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.set_default_timeout(7500)
        page.clock.set_fixed_time('2026-12-25T04:00:00Z')
        page.set_content(html)
        page.evaluate(shared['ISOLATE'])
        page.add_script_tag(path=JS / 'erp-store.js')
        page.evaluate(offline['SETUP'], ledger)
        page.add_script_tag(path=JS / 'receivable-cheques.js')
        page.add_script_tag(content=billing)
        page.evaluate(MOUNT)

        def submit(form):
            assert form.evaluate('f=>f.checkValidity()'), form.inner_text()
            page.evaluate('messages.length=0')
            form.evaluate('f=>f.requestSubmit(Array.from(f.elements).find(b=>b.type==="submit"))')
            page.wait_for_function('messages.length>0')
            return page.evaluate('messages')

        def entry(number):
            method = 'openRetentionReceipt' if retention else 'openReceipt'
            page.evaluate('([name,id])=>KusheBilling[name](id)', [method, ar])
            form = page.locator('#retentionReceiptForm' if retention else '#receiptEditorForm')
            assert form.is_visible(), page.evaluate('messages')
            form.locator('[name=paymentMethod]').select_option(label='支票')
            for name, value in [('date', '2026-11-28'), ('amount' if retention else 'cashAmount', '400'),
                                ('chequeDueDate', '2026-12-01'), ('chequeIssuerBank', '合成甲行'),
                                ('chequeDrawer', '合成甲公司'), ('chequeNumber', number)]:
                form.locator('[name=' + name + ']').fill(value)
            return form

        first = entry('AB00123')
        result = submit(first)
        assert not first.count() and ledger['sync_version'] == 2, result
        before = deepcopy(ledger)
        second = entry('AB-00123')
        assert second.locator('[data-cheque-hint]').is_visible()
        second.locator('[name=chequeNumber]').fill('AB００１２３')
        result = submit(second)
        assert ledger == before and second.is_visible() and any('票號' in m or '核對' in m for m in result), result
        assert second.locator('[name=chequeNumber]').input_value() == 'AB００１２３'
        second.locator('[data-close-detail]').first.evaluate('b=>b.click()')

        ticket, = ledger['data']['receivables'][0]['receivableCheques']
        key = ticket['id']

        def show():
            page.evaluate('([ar,id])=>KusheCheques.openDetail(ar,id)', [ar, key])

        show()
        assert '合成甲行' in page.locator('[data-cheque-summary]').inner_text()
        issuer, drawer = '合成乙行' + 'Z' * 48, '測試<乙公司>' + 'W' * 50
        page.evaluate(CHANGE, [ar, key, issuer, drawer])
        for action in ['Clear', 'Cancel', 'Edit']:
            assert page.locator('#cheque' + action).is_disabled()
        assert '已變動' in page.locator('.cheque-feedback').text_content()
        assert not ledger['data']['bankTransactions'] and ledger['sync_version'] == 3
        for action in ['Cancel', 'Clear']:
            show()
            page.locator('#cheque' + action).click()
            panel = page.locator('[data-cheque-summary]')
            content = panel.text_content()
            for value in [kind, issuer, drawer, '2026-11-28', '2026-12-01', 'AB00123', '$400']:
                assert value in content, (value, content)
            assert panel.evaluate('el=>el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth+1')
            if action == 'Cancel':
                page.locator('#chequeBack').click()
        clear = page.locator('#chequeClearForm')
        clear.locator('[name=date]').fill('2026-12-03')
        clear.locator('[name=bankId]').select_option(bank)
        clear.locator('[name=fee]').fill('15')
        assert not clear.evaluate('f=>f.checkValidity()')
        clear.locator('[name=confirmed]').check()
        assert page.locator('#chequeBankCredit').text_content() == '$385'
        result = submit(clear)
        assert ledger['sync_version'] == 4 and page.locator('.cheque-success').count() == 1, result
        posted = ledger['data']
        tx, = posted['bankTransactions']
        assert (tx['amount'], tx['chequeId'], posted['banks'][0]['balance']) == (385, key, 20385)
        row = posted['receivables'][0]
        assert [row['received'], row['retentionReceived']] == ([0, 400] if retention else [400, 0])

        damaged = deepcopy(posted)
        damaged['bankTransactions'] = []
        ledger.update(data=damaged, sync_version=5, updated_at='5')
        page.evaluate('async row=>{prepared.length=0;await refreshExample(row)}', ledger)
        before = page.evaluate('snapshot()')
        show()
        assert page.locator('[data-cheque-review]').is_visible()
        assert not page.locator('.cheque-success,#chequeEdit,#chequeCancel,#chequeClear').count()
        assert before == page.evaluate('snapshot()') and ledger['sync_version'] == 5
        assert not page.evaluate('prepared.length') and not page.evaluate('attempts.length') and not errors, errors
        print('PASS', width, kind, 'width, hint, stale detail, both confirmations, clearance and missing bank link')


if __name__ == '__main__':
    source = "console.log(JSON.stringify(require('./.k817t-tests/fixture.cjs').seed()))"
    data = json.loads(subprocess.check_output(['node', '-e', source], cwd=ROOT))
    markup = shared['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for size in (1440, 390):
                for retained in (False, True):
                    check(chromium, markup, data, size, retained)
        finally:
            chromium.close()
