"""K81.7A. Real date controls, intercepted form submissions, synthetic in-memory Store."""
import json
import os
import runpy
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'
shared = runpy.run_path(str(ROOT / '.k816m-tests/browser.py'))
TODAY = '2026-12-24'
SEED = """
const {boot,newSeed,bank,vendor} = require('./.k46-tests/store_fixture.cjs');
(async () => {
  const data = newSeed(), bill = 'SYN-K30-BILL-C', receivableId = bill+'-AR';
  for (const [key,id] of Object.entries({billings:bill, receivables:receivableId, projects:'SYN-K30-PROJECT-C',
                                        banks:bank, vendors:vendor, materials:'material-'+vendor}))
    data[key]=data[key].filter(row => row.id===id);
  for (const key of ['invoices','receipts','retentionReceipts','bankTransactions','salaryPayments','payroll',
                     'commissions','dailyLogs','attendance','materialUsages','inventoryReceipts','payables',
                     'payments','commissionSettlements','projectCosts']) data[key]=[];
  data.meta={};
  const h=await boot(data);
  await h.call('addReceipt',{receivableId, date:'2026-11-30', amount:400, collectionType:'employee_cash',
    collectorEmployeeId:data.employees[0].id, feePayer:'company', idempotencyKey:'SYN-HELD'});
  const payment={bankId:bank, date:'2026-12-02', amount:100, feePayer:'company', paymentMethod:'銀行轉帳'};
  await h.call('addReceipt',{...payment,receivableId,idempotencyKey:'SYN-AR'});
  await h.call('addRetentionReceipt',{...payment,receivableId,idempotencyKey:'SYN-RET'});
  const {payableId}=await h.call('addInventoryReceipt',{material:'material-'+vendor,
    date:'2026-11-05', quantity:10, unitPrice:100, idempotencyKey:'SYN-STOCK'});
  await h.call('addPayablePayment',{...payment,payableId,idempotencyKey:'SYN-AP'});
  if (h.prohibited.length || h.commits.length!==5) throw Error('unexpected fixture activity');
  console.log(JSON.stringify(h.state()));
})().catch(error=>{console.error(error);process.exitCode=1});
"""

SETUP = """async seed => {
  const source = window.KuSheERPStore;
  await source.loadEphemeralSnapshot(seed, {userId:'SYN'});
  if (!source.isEphemeralMode()) throw Error('Expected temporary in-memory data');
  const store = {};
  for (const key of ['getState','num','customerDisplayName','receiptCashAmount','receiptDeductions',
      'reversalReview','receiptSettlementAmount','receiptDeductionAmount','employeeCashCollectionDate',
      'receivableFinancialState','receivableChequeCapacity','receivableChequeSnapshot',
      'inputInvoiceReview','subcontractPaymentIssue','subcontractPaymentSnapshot']) {
    store[key] = source[key];
  }
  window.submissions = [];
  window.messages = [];
  store.completeEmployeeCashHandover = async (id, args) => {
    submissions.push([id, args.date, args.bankId]);
    throw Error('SYNTHETIC-STOP');  // Intercept the valid submit, never persist it.
  };
  window.KuSheERPStore = Object.freeze(store);
  window.KushePhase1 = {toast: message => messages.push(String(message))};
  window.KusheKpi = {register() {}};
  document.querySelector('#loginView').hidden = true;
  document.querySelector('#appShell').hidden = false;
  document.body.dataset.route = 'receivables';
  return JSON.stringify(store.getState());
}"""


def dialogs(page):
    # Expose the real dialog entry points only within this offline page.
    page.add_script_tag(path=JS / 'receivable-cheques.js')
    for file, marker, names in (
        ('billing', 'window.KusheBilling={',
         'openEmployeeCashHandover,openReceipt,openEditReceipt,openEditRetentionReceipt,'),
        ('payables', 'window.KushePayables = {', 'openPayment,openEditPayment,'),
    ):
        source = (JS / f'{file}.js').read_text(encoding='utf-8')
        assert source.count(marker) == 1
        page.add_script_tag(content=source.replace(marker, marker + names))


def date_control(form):
    field = form.locator('input[type=date][name=date]')
    assert field.is_visible() and field.get_attribute('max') == TODAY, form.inner_text()
    field.fill('2026-12-25')
    assert field.evaluate('el => el.validity.rangeOverflow && !el.checkValidity()')
    field.fill(TODAY)
    assert field.evaluate('el => el.checkValidity()')
    return field


def handover(page, held, bank):
    page.evaluate('id => KusheBilling.openEmployeeCashHandover(id)', held)
    form = page.locator('#employeeCashHandoverForm')
    assert form.is_visible(), page.evaluate('messages')
    form.locator('[name=bankId]').select_option(bank)
    field = date_control(form)
    assert field.get_attribute('min') == '2026-11-30'
    assert form.evaluate('el => el.checkValidity()')
    submit = form.locator('button[type=submit]')
    for date, reason in [('2026-11-29', 'rangeUnderflow'), ('2026-12-25', 'rangeOverflow')]:
        field.fill(date)
        assert field.evaluate('(el,key) => el.validity[key]', reason)
        submit.evaluate('b => b.form.requestSubmit(b)')
        assert not page.evaluate('submissions.length')
    field.fill('2026-11-30')
    assert form.evaluate('el => el.checkValidity()')
    field.fill('2026-12-07')
    submit.click()
    assert page.evaluate('submissions') == [[held, '2026-12-07', bank]]
    assert page.evaluate('messages') == ['SYNTHETIC-STOP']


def other_dates(page, seed):
    ar = seed['receivables'][0]['id']
    receipt = next(r['id'] for r in seed['receipts'] if r['collectionType'] == 'bank')
    for api, method, key, selector in [
        ('KusheBilling', 'openReceipt', ar, '#receiptEditorForm'),
        ('KusheBilling', 'openEditReceipt', receipt, '#receiptEditorForm'),
        ('KusheReceivables', 'openRetentionReceipt', ar, '#retentionReceiptForm'),
        ('KusheBilling', 'openEditRetentionReceipt', seed['retentionReceipts'][0]['id'], '#editRetentionReceiptForm'),
        ('KushePayables', 'openPayment', seed['payables'][0]['id'], '#payablePaymentForm'),
        ('KushePayables', 'openEditPayment', seed['payments'][0]['id'], '#editPayablePaymentForm'),
    ]:
        page.evaluate('([api,method,key]) => window[api][method](key)', [api, method, key])
        form = page.locator(selector)
        assert form.is_visible(), (selector, page.evaluate('messages'))
        posting = date_control(form)
        if method in ('openReceipt', 'openRetentionReceipt'):
            form.locator('[name=paymentMethod]').select_option(label='支票')
            due = form.locator('[name=chequeDueDate]')
            due.fill('2027-01-15')
            assert due.is_enabled() and due.evaluate('el => el.checkValidity()')
            assert posting.get_attribute('max') == TODAY
            form.locator('[name=paymentMethod]').select_option(label='銀行轉帳')
            assert posting.get_attribute('max') == TODAY
        form.locator('[data-close-detail]').first.evaluate('b => b.click()')
        assert not form.count()


def check(browser, markup, seed, mobile):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors = []
    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile,
                             has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW',
                             timezone_id='Asia/Taipei' if mobile else 'UTC') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda req: errors.append(req.url))
        page = ctx.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_default_timeout(6000)
        # Taipei Dec 24, while it is still Dec 23 in UTC.
        page.clock.set_fixed_time('2026-12-23T16:05:00Z')
        page.set_content(markup)
        page.evaluate(shared['ISOLATE'])
        page.add_script_tag(path=JS / 'erp-store.js')
        before = page.evaluate(SETUP, seed)
        dialogs(page)
        held = next(r for r in seed['receipts'] if r['collectionType'] == 'employee_cash')
        assert held['date'] == held['collectedAt'] == '2026-11-30'
        handover(page, held['id'], seed['banks'][0]['id'])
        other_dates(page, seed)
        assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == before
        assert not errors and not page.evaluate('attempts.length'), (errors, page.evaluate('attempts'))
        print('PASS', width, 'handover, receipts, retention, payable dates and future cheque maturity, no writes')


if __name__ == '__main__':
    data = json.loads(subprocess.check_output(['node', '-e', SEED], cwd=ROOT))
    html = shared['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for touch in (False, True):
                check(chromium, html, data, touch)
        finally:
            chromium.close()
