"""Employee cash handover and cancellation on synthetic, in-memory accounts."""
from copy import deepcopy
import json
import os
from pathlib import Path
import runpy
import subprocess

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
offline = runpy.run_path(str(ROOT / '.k817n-tests/browser.py'))
shared = offline['shared']

# Two employees share a name. One has two instalments on the same invoice.
SEED = """const {newSeed,boot,bank} = require('./.k46-tests/store_fixture.cjs');
(async()=>{
  const data = newSeed(), bill='SYN-K30-BILL-C', ar=bill+'-AR';
  for(const [field,id] of Object.entries({billings:bill,receivables:ar,projects:'SYN-K30-PROJECT-C',banks:bank}))
    data[field]=data[field].filter(r=>r.id===id);
  for(const field of ['receipts','retentionReceipts','bankTransactions','salaryPayments','payroll','dailyLogs',
    'attendance','invoices','commissions','materialUsages','payables','payments','commissionSettlements'])
    data[field]=[];
  data.meta={};
  data.employees=['Q01','Q02'].map(id=>({id,name:'合成甲'}));
  const h=await boot(data);
  for(const [i,collectorEmployeeId] of ['Q01','Q01','Q02'].entries())
    await h.call('addReceipt',{receivableId:ar,date:'2026-11-30',collectionType:'employee_cash',
      collectorEmployeeId,amount:400,idempotencyKey:'SYN-R-'+i,note:'SYN-part-'+i});
  if(h.prohibited.length || h.commits.length!==3) throw Error('fixture');
  console.log(JSON.stringify(h.state()));
})().catch(e=>{console.error(e);process.exitCode=1})"""

BILLING = (ROOT / 'assets/js/billing.js').read_text(encoding='utf-8')
MARKER = 'window.KusheBilling={'
assert BILLING.count(MARKER) == 1
# Mount this panel in isolation, retaining the actual button and form handlers.
BILLING = BILLING.replace(MARKER, MARKER + 'renderEmployeeCashPanel,')
MOUNT = """() => {
  document.body.dataset.route='receivables';
  for(const view of document.querySelectorAll('.app-view')){
    view.hidden=view.id!=='receivablesView';
    view.classList.toggle('is-active',!view.hidden);
  }
  document.querySelector('#receivablesApp').replaceChildren();
  KusheBilling.renderEmployeeCashPanel();
  const s=KuSheERPStore.getState();
  return Object.fromEntries(s.receipts.map(r=>[r.id, KuSheERPStore.employeeCashIdentity(r,s)]));
}"""


def check(browser, html, seed, width):
    mobile = width == 390
    ledger = dict(data=deepcopy(seed), sync_version=1, updated_at='1')
    errors, confirms = [], []

    def write(version, data):
        if version != ledger['sync_version']:
            return dict(status='CONFLICT')
        ledger.update(data=data, sync_version=version+1, updated_at=str(version+1))
        return dict(status='OK', version=version+1)

    def confirm(dialog):
        confirms.append(dialog.message)
        dialog.accept()

    with browser.new_context(viewport={'width': width, 'height': 844 if mobile else 1000},
                             is_mobile=mobile, has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda req: errors.append(req.url))
        ctx.expose_function('readExample', lambda: ledger)
        ctx.expose_function('writeExample', write)
        page = ctx.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', confirm)
        page.set_default_timeout(7000)
        page.clock.set_fixed_time('2026-12-25T04:00:00Z')
        page.set_content(html)
        page.evaluate(shared['ISOLATE'])
        page.add_script_tag(path=ROOT / 'assets/js/erp-store.js')
        page.evaluate(offline['SETUP'], ledger)
        page.add_script_tag(content=BILLING)
        labels = page.evaluate(MOUNT)
        selector = '.employee-cash-mobile-card' if mobile else '.employee-cash-row'
        rows = page.locator(selector)
        assert rows.count() == 3
        assert len({v['receipt'] for v in labels.values()}) == 3
        options = page.locator('#employeeCashEmployee option').all_text_contents()
        for r in seed['receipts']:
            identity = labels[r['id']]
            assert r['collectorEmployeeId'] in identity['employee']
            assert any(r['collectorEmployeeId'] in value for value in options)
            assert '代收單號' in identity['receipt']
            row = rows.filter(has=page.locator('[data-employee-cash-handover="'+r['id']+'"]'))
            text = row.text_content()
            assert identity['employee'] in text and identity['receipt'] in text, text

        target = next(r for r in seed['receipts'] if r['note'] == 'SYN-part-1')
        key, bank = target['id'], seed['banks'][0]['id']
        label = labels[key]
        form = page.locator('#employeeCashHandoverForm')

        def action(kind):
            page.evaluate('messages.length=0')
            rows.locator('[data-employee-cash-'+kind+'="'+key+'"]').evaluate('b=>b.click()')

        def open_form():
            action('handover')
            assert form.is_visible(), page.evaluate('messages')
            text = page.locator('.erp-detail-overlay [role="dialog"]').text_content()
            assert label['employee'] in text and label['receipt'] in text, text
            form.locator('[name=date]').fill('2026-12-02')
            form.locator('[name=bankId]').select_option(bank)
            assert form.evaluate('f=>f.checkValidity()')

        def submit():
            page.evaluate('messages.length=0')
            form.locator('button[type=submit]').evaluate('b=>b.form.requestSubmit(b)')
            page.wait_for_function('messages.length>0')
            return page.evaluate('messages')

        open_form()
        feedback = submit()
        assert not form.count() and ledger['sync_version'] == 2, feedback
        posted = ledger['data']
        tx, = posted['bankTransactions']
        assert (tx['sourceId'],tx['receiptId'],tx['date'],tx['amount'],tx['bankId']) == (
            key,key,'2026-12-02',400,bank)
        assert posted['banks'][0]['balance'] == 20400 and posted['receivables'][0]['received'] == 1200
        assert [r['id'] for r in posted['receipts'] if r['handoverStatus']=='completed'] == [key]
        assert page.evaluate(MOUNT) == labels
        action('cancel')
        page.wait_for_function('messages.length>0')
        assert len(confirms) == 1 and label['employee'] in confirms[0] and label['receipt'] in confirms[0]
        assert ledger['sync_version'] == 3, page.evaluate('messages')
        pending = ledger['data']
        assert not pending['bankTransactions'] and pending['banks'][0]['balance'] == 20000
        assert pending['receivables'][0]['received'] == 1200
        assert all(r['handoverStatus']=='pending' for r in pending['receipts'])

        # Restore an orphaned credit in a copy while an otherwise valid form is open.
        assert page.evaluate(MOUNT) == labels
        open_form()
        damaged = deepcopy(pending)
        damaged['banks'] = deepcopy(posted['banks'])
        orphan = deepcopy(tx)
        del orphan['sourceId'], orphan['receiptId']
        damaged['bankTransactions'] = [orphan]
        ledger.update(data=damaged, sync_version=4, updated_at='4')
        page.evaluate('async row=>{prepared.length=0;await refreshExample(row)}', ledger)
        before = page.evaluate('snapshot()')
        feedback = submit()
        assert any('核對' in msg for msg in feedback), feedback
        assert form.is_visible() and form.locator('[name=bankId]').input_value() == bank
        form.locator('[data-close-detail]').first.evaluate('b=>b.click()')
        page.evaluate(MOUNT)
        action('handover')
        assert not form.count() and any('核對' in m for m in page.evaluate('messages'))
        assert ledger['sync_version'] == 4 and page.evaluate('snapshot()') == before
        assert not page.evaluate('prepared.length') and not page.evaluate('attempts.length') and not errors, errors

        # A pending collection which already names a deposit account needs
        # review. Neither the deposit nor the reversal button should be offered.
        residue = deepcopy(pending)
        next(r for r in residue['receipts'] if r['id'] == key)['handoverBankId'] = bank
        ledger.update(data=residue, sync_version=5, updated_at='5')
        page.evaluate('async row=>{prepared.length=0;await refreshExample(row)}', ledger)
        before = page.evaluate('snapshot()')
        page.evaluate(MOUNT)
        problem = rows.filter(has_text=label['receipt'])
        assert problem.count() == 1 and '待核對' in problem.text_content()
        assert problem.locator('[data-employee-cash-review]').count() == 1
        assert problem.locator('[data-employee-cash-handover],[data-employee-cash-cancel]').count() == 0
        assert rows.locator('[data-employee-cash-handover]').count() == 2
        assert ledger['sync_version'] == 5 and page.evaluate('snapshot()') == before
        assert not page.evaluate('prepared.length') and not page.evaluate('attempts.length') and not errors, errors
        print('PASS', width, 'inconsistent pending account marked for review without posting controls')
        print('PASS', width, 'same-name collectors, instalments, deposit, reversal, orphan stopped at submit and open')


if __name__ == '__main__':
    data = json.loads(subprocess.check_output(['node', '-e', SEED], cwd=ROOT))
    markup = shared['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for size in (1440, 390):
                check(chromium, markup, data, size)
        finally:
            chromium.close()
