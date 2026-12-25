"""Check real dialogs against a same-balance replacement in an offline browser."""
from contextlib import ExitStack
import json
import os
from pathlib import Path
import runpy
import subprocess

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
dates = runpy.run_path(str(ROOT / '.k817a-tests/browser.py'))
shared = dates['shared']

# Use the actual temporary-device version checks, with no network or session.
cloud = (ROOT / 'assets/js/cloud-sync.js').read_text(encoding='utf-8')
commit = cloud[cloud.index('  async function commitTemporarySnapshot('):
               cloud.index('  async function refreshTemporaryFromCloud(')]
SETUP = """async seed=>{
  const reader=window.KuSheERPStore;
  const authContext=async()=>({user:{id:'SYN'}});
  const revalidatePrincipal=authContext, deviceAllowsAutomaticSync=()=>false;
  const sameSyncVersion=(a,b)=>a===b, serverSyncVersion=Number;
  const matchesAppliedVersion=(row,applied)=>row.sync_version===applied.version;
  const snapshotInfo=data=>({data,score:1,fingerprint:JSON.stringify(data)});
  const validateRemoteSnapshot=snapshotInfo;
  const readRemote=()=>window.readExample();
  const casWrite=(_,version,data)=>window.writeExample(version,data);
  const classified=()=>({}), CloudSyncError=Error;
  let temporarySessionBaseline, currentStatus;
  """ + commit + """
  window.refreshExample=async row=>{
    await reader.loadEphemeralSnapshot(row.data,{userId:'SYN',syncVersion:row.sync_version});
    temporarySessionBaseline={userId:'SYN',syncVersion:row.sync_version,updatedAt:row.updated_at,
      fingerprint:snapshotInfo(row.data).fingerprint};
  };
  await refreshExample(seed);
  window.messages=[];
  window.prepared=[];
  window.KusheKpi={register(){}};
  window.KushePhase1={toast:m=>messages.push(String(m))};
  window.KusheCloudSync={commitTemporarySnapshot:async (draft,context)=>{
    prepared.push([draft.receipts.length,draft.payments.length]);
    return commitTemporarySnapshot(draft,context);
  }};
  window.snapshot=()=>JSON.stringify(reader.getState());
  document.querySelector('#loginView').hidden=true;
  document.querySelector('#appShell').hidden=false;
}"""

REPLACE = """async ()=>{
  const store=window.KuSheERPStore, before=store.getState();
  const receipt=before.receipts.find(r=>r.collectionType==='bank'), payment=before.payments[0];
  const common={amount:100,date:'2026-12-03',bankId:before.banks[0].id,feePayer:'company',paymentMethod:'銀行轉帳'};
  await store.deleteReceipt(receipt.id);
  await store.deletePayablePayment(payment.id);
  await store.addReceipt({...common,receivableId:receipt.receivableId,idempotencyKey:'SYN-AR-REPLACED'});
  await store.addPayablePayment({...common,payableId:payment.payableId,idempotencyKey:'SYN-AP-REPLACED'});
}"""


def check_replacement(old, new):
    for field, attr in [('receivables', 'received'), ('payables', 'paid'), ('banks', 'balance')]:
        assert old[field][0][attr] == new[field][0][attr]
    for field in ('payments', 'receipts'):
        paid = next(r for r in old[field] if r.get('collectionType') != 'employee_cash')
        other = next(r for r in new[field] if r.get('collectionType') != 'employee_cash')
        assert paid['id'] != other['id'] and paid['date'] != other['date']


def test(browser, markup, old, width, receipt):
    ledger = dict(data=old, sync_version=1, updated_at='1')

    def write(version, data):
        if version != ledger['sync_version']:
            return dict(status='CONFLICT')
        ledger.update(data=data, sync_version=version+1, updated_at=str(version+1))
        return dict(status='OK', version=version+1)

    errors = []
    mobile = width == 390
    with ExitStack() as stack:
        def context(size):
            ctx = stack.enter_context(browser.new_context(
                viewport={'width': size, 'height': 844 if size == 390 else 1024},
                is_mobile=size == 390, has_touch=size == 390, offline=True,
                service_workers='block', reduced_motion='reduce',
                locale='zh-TW', timezone_id='Asia/Taipei'))
            ctx.route('**/*', lambda route: route.abort())
            ctx.on('request', lambda req: errors.append(req.url))
            ctx.expose_function('readExample', lambda: ledger)
            ctx.expose_function('writeExample', write)
            return ctx

        def open_page(ctx):
            page = ctx.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.set_default_timeout(6500)
            page.clock.set_fixed_time('2026-12-25T04:00:00Z')
            page.set_content(markup)
            page.evaluate(shared['ISOLATE'])
            page.add_script_tag(path=ROOT / 'assets/js/erp-store.js')
            page.evaluate(SETUP, ledger)
            return page

        desktop = context(1440)
        peer = open_page(desktop)
        page = open_page(context(390) if mobile else desktop)
        dates['dialogs'](page)
        if receipt:
            key = old['receivables'][0]['id']
            opener, selector, field = 'KusheBilling.openReceipt', '#receiptEditorForm', 'cashAmount'
        else:
            key = old['payables'][0]['id']
            opener, selector, field = 'KushePayables.openPayment', '#payablePaymentForm', 'amount'
        page.evaluate("route=>document.body.dataset.route=route", 'receivables' if receipt else 'payables')

        def fill():
            page.evaluate('id=>'+opener+'(id)', key)
            form = page.locator(selector)
            assert form.is_visible(), page.evaluate('messages')
            form.locator('[name=bankId]').select_option(old['banks'][0]['id'])
            form.locator('[name=date]').fill('2026-12-03')
            form.locator('[name='+field+']').fill('100')
            form.locator('[name=note]').fill('SYN-K817N')
            assert form.evaluate('f=>f.checkValidity()'), form.inner_text()
            return form

        form = fill()
        peer.evaluate(REPLACE)
        replacement = ledger['data']
        assert ledger['sync_version'] == 5 and not peer.evaluate('attempts.length')
        check_replacement(old, replacement)

        def submit():
            form.locator('button[type=submit]').evaluate('b=>b.form.requestSubmit(b)')
            page.wait_for_function('messages.length>0')

        # Before refresh, the old device must lose the version race.
        initial = page.evaluate('snapshot()')
        submit()
        assert page.evaluate('prepared.length') == 1 and ledger['sync_version'] == 5, page.evaluate('messages')
        assert 'CONFLICT' in str(page.evaluate('messages')), page.evaluate('messages')
        assert page.evaluate('snapshot()') == initial
        page.evaluate('async next=>{messages.length=0;prepared.length=0;await refreshExample(next)}', ledger)
        # After refresh, the same open form must fail before the transport.
        before = page.evaluate('snapshot()')
        submit()
        assert ledger['sync_version'] == 5
        assert not page.evaluate('prepared.length')
        assert any('已變' in s and '核對' in s for s in page.evaluate('messages')), page.evaluate('messages')
        assert form.is_visible() and form.locator('[name=note]').input_value() == 'SYN-K817N'
        assert form.locator('[name='+field+']').input_value() == '100'
        assert page.evaluate('snapshot()') == before

        # A freshly opened equal instalment reaches the mock transport exactly once.
        form.locator('[data-close-detail]').first.evaluate('b=>b.click()')
        assert not form.count()
        form = fill()
        page.evaluate('messages.length=0')
        form.locator('button[type=submit]').evaluate('b=>b.form.requestSubmit(b)')
        page.wait_for_function('document.querySelector("'+selector+'")===null || messages.length>0')
        expected = [len(replacement['receipts'])+int(receipt), len(replacement['payments'])+int(not receipt)]
        assert page.evaluate('prepared') == [expected]
        assert ledger['sync_version'] == 6 and not form.count(), page.evaluate('messages')
        assert [len(ledger['data'][name]) for name in ('receipts', 'payments')] == expected
        assert not page.evaluate('attempts.length') and not errors, errors
        print('PASS', width, selector, 'stale submission stopped, input preserved and new instalment allowed')


if __name__ == '__main__':
    data = json.loads(subprocess.check_output(['node', '-e', dates['SEED']], cwd=ROOT))
    html = shared['shell']()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for size in (1440, 390):
                for incoming in (True, False):
                    test(browser, html, data, size, incoming)
        finally:
            browser.close()
