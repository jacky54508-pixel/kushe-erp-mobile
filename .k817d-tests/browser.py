"""Exercise real material purchases, AP cards and bank reconciliation in offline Chromium."""
import copy
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'


def fixture():
    script = """
    const {boot,newSeed,bank,vendor,otherVendor}=require(process.cwd()+'/.k46-tests/store_fixture.cjs');
    (async()=>{
      const seed=newSeed();
      for (const [key,rows] of Object.entries(seed)) {
        if (Array.isArray(rows)) seed[key]=rows.filter(row=>key==='banks' ? row.id===bank :
          key==='vendors' ? [vendor,otherVendor].includes(row.id) :
          key==='materials' && [vendor,otherVendor].includes(row.vendor));
      }
      seed.meta={};
      const h=await boot(seed);
      const receive=id=>h.call('addInventoryReceipt',{material:'material-'+id, date:'2026-10-01',
        quantity:1,unitPrice:1000,idempotencyKey:'SYN-IN-'+id});
      const a=await receive(vendor);
      await receive(otherVendor);
      await h.call('addPayablePayment',{payableId:a.payableId,bankId:bank,date:'2026-10-02',
        amount:400,fee:15,feePayer:'company',idempotencyKey:'SYN-PAY'});
      if(h.prohibited.length) throw Error('Unexpected access');
      console.log(JSON.stringify(h.state()));
    })().catch(e=>{console.error(e.stack);process.exitCode=1});
    """
    return json.loads(subprocess.check_output(['node', '-e', script], cwd=ROOT,
        env={**os.environ, 'PYTHON': sys.executable, 'PYTHONDONTWRITEBYTECODE': '1'}))


def cases(data):
    a, b = sorted(data['payables'], key=lambda ap: -ap['paid'])
    assert a['vendor'] != b['vendor'] and a['vendorName'] == b['vendorName']
    assert a['paid'] == 400 and data['bankTransactions'][0]['amount'] == 415
    yield 'normal', data, set()
    wrong = copy.deepcopy(data)
    wrong['bankTransactions'][0]['vendor'] = b['vendor']
    yield 'vendor', wrong, {a['id']}
    summary = copy.deepcopy(data)
    next(row for row in summary['payables'] if row['id'] == a['id'])['paid'] = 700
    yield 'summary', summary, {a['id']}
    moved = copy.deepcopy(data)
    original, target = sorted(moved['payables'], key=lambda ap: -ap['paid'])
    for key in ('paid', 'fee', 'bankId', 'payDate', 'feeParty', 'status'):
        target[key] = original.pop(key)
    original.update(paid=0, status='未付款')
    moved['payments'][0]['payableId'] = target['id']
    moved['bankTransactions'][0].update(payableId=target['id'], vendor=target['vendor'],
                                         sourceNo=target['payableNo'])
    assert json.loads(moved['payments'][0]['requestFingerprint'])['target'] == original['id']
    yield 'moved', moved, {a['id'], b['id']}


ISOLATE = """() => {
  window.attempts=[];
  const stop=key=>()=>{attempts.push(key); throw Error(key)};
  const storage={length:0,getItem:()=>null,setItem:stop('write'),removeItem:stop('remove'),clear:stop('clear')};
  for (const name of ['localStorage','sessionStorage']) Object.defineProperty(window,name,{value:storage});
  Object.defineProperty(window,'indexedDB',{value:{open:stop('db'),deleteDatabase:stop('delete')}});
  window.KusheAuthGate={user:()=>({id:'SYN'}),session:()=>({access_token:'SYN'})};
  window.fetch=stop('fetch');
  window.confirm=stop('confirm');
}"""
SETUP = """async data => {
  const reader=window.KuSheERPStore, store={load:async()=>{}};
  window.loadFixture=async seed=>{
    await reader.loadEphemeralSnapshot(seed,{userId:'SYN'});
    return JSON.stringify(reader.getState());
  };
  const initial=await loadFixture(data);
  for(const key of ['getState','num','businessDate','masterOptions','materialInventorySummary',
    'inventoryReceiptPayablePreview','materialVendorOptions','materialLineAmount','materialPaymentIssue',
    'subcontractPaymentIssue','subcontractPaymentSnapshot','subcontractDebitIssue','subcontractLedgerIssue',
    'receiptCashAmount','receiptSettlementAmount','payrollPaymentTruth','payrollTransferIssue',
    'inputInvoiceReview','employeeCashCollectionDate','customerDisplayName']) store[key]=reader[key];
  for (const name of ['addPayablePayment','updatePayablePayment','deletePayablePayment'])
    store[name]=async()=>{attempts.push(name); throw Error(name)};
  window.KuSheERPStore=Object.freeze(store);
  window.KushePhase1={toast:m=>attempts.push(m)};
  document.querySelector('#loginView').hidden=true;
  document.querySelector('#appShell').hidden=false;
  window.showRoute=name=>{
    document.body.dataset.route=name;
    document.querySelectorAll('.app-view').forEach(view=>{
      view.hidden=view.dataset.view!==name;
      view.classList.toggle('is-active',!view.hidden);
    });
  };
  return initial;
}"""


def check_sources(page, data, flagged):
    page.evaluate("() => {showRoute('materials'); KusheMaterials.activate()}")
    for ap in data['payables']:
        selector = '[data-material-payment-review]' if ap['id'] in flagged else '.material-receipt-linked'
        label = page.locator('#materialsApp ' + selector + ':visible').filter(has_text=ap['payableNo'])
        assert label.count() == 1, (ap['payableNo'], selector)
        if ap['id'] in flagged:
            assert '應付待核對' in label.inner_text()
    page.evaluate("async () => {KusheMaterials.deactivate(); showRoute('banks'); await KusheBanks.activate()}")
    page.locator('[data-bank-view="reconciliation"]').click()
    if not flagged:
        page.locator('[data-bank-reconciliation-normal-toggle]').click()
    row = page.locator('[data-reconciliation-source="payable"]:visible')
    assert row.count() == 1 and '415' in row.inner_text(), row.all_inner_texts()
    assert row.get_attribute('data-reconciliation-status') == ('conflict' if flagged else 'normal')
    page.evaluate('KusheBanks.deactivate()')


def check_cards(page, data, flagged):
    page.evaluate("async () => {showRoute('payables'); await KushePayables.activate()}")
    assert page.locator('[data-kpi="ap.open"] strong').text_content().replace('NT', '') == (
        '待核對' if flagged else '$1,600')
    paid = page.locator('[data-kpi="ap.paid"]')
    assert paid.locator('strong').text_content().replace('NT', '') == ('$0' if flagged else '$400')
    assert ('待核對' in paid.locator('small').text_content()) == bool(flagged)
    for ap in sorted(data['payables'], key=lambda row: row['paid']):
        key = ap['id']
        blocked = key in flagged
        has_payment = key == data['payments'][0]['payableId']
        toggle = page.locator(f'[data-vendor-toggle="vendor:{ap["vendor"]}"]:visible')
        assert ('付款待核對' in toggle.text_content()) == blocked
        toggle.click()
        card = page.locator(f'[data-mobile-payable="{key}"]')
        assert (card.locator('.payable-account-state').inner_text() == '付款待核對') == blocked
        card.locator('[data-mobile-payable-expand]').click()
        warning = card.locator('[data-material-payment-review]')
        assert warning.is_visible() == blocked
        if blocked:
            assert '核對前僅供查閱' in warning.inner_text()
            meta = card.locator('.payable-account-meta')
            assert '原單已付紀錄' in meta.inner_text()
            assert meta.locator('div').filter(has_text='未付金額').locator('dd').inner_text() == '待核對'
            assert not card.locator('[data-payable-more],[data-review-monthly]').count()
        assert card.locator('[data-pay]').count() == int(not blocked)
        for action in ('edit', 'delete'):
            assert card.locator(f'[data-mobile-{action}-payment]').count() == int(has_payment and not blocked)
        if has_payment:
            history = card.locator('.mobile-detail-item').filter(has_text='原紀錄扣款' if blocked else '實際扣款')
            assert history.is_visible()
            assert all(item in history.text_content() for item in ('2026-10-02', '$400', '$15', '$415'))


def check_stale_form(page, damaged):
    # A form was opened when evidence agreed. The next in-memory snapshot introduces a conflict.
    page.locator('[data-mobile-edit-payment]:visible').click()
    form = page.locator('#editPayablePaymentForm')
    submit = form.locator('button[type="submit"]')
    assert form.is_visible() and submit.is_enabled()
    changed = page.evaluate('data=>loadFixture(data)', damaged)
    form.dispatch_event('submit')
    alert = form.locator('[data-subcontract-issue][role="alert"]:visible')
    assert submit.is_disabled() and alert.count() == 1 and alert.text_content().strip()
    assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == changed


def check(browser, markup, width, name, data, flagged, damaged):
    mobile = width == 390
    errors = []
    with browser.new_context(viewport={'width': width, 'height': 844 if mobile else 1000},
                             has_touch=mobile, is_mobile=mobile, locale='zh-TW', timezone_id='Asia/Taipei',
                             offline=True, service_workers='block', reduced_motion='reduce') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda req: errors.append(req.url))
        page = ctx.new_page()
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.set_default_timeout(5000)
        page.clock.set_fixed_time('2026-10-29T04:00:00Z')
        page.set_content(markup)
        page.evaluate(ISOLATE)
        page.add_script_tag(path=JS / 'erp-store.js')
        initial = page.evaluate(SETUP, data)
        for module in ('kpi-navigation', 'display-sort', 'materials', 'banks', 'payables'):
            page.add_script_tag(path=JS / (module + '.js'))
        check_sources(page, data, flagged)
        check_cards(page, data, flagged)
        assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == initial
        if name == 'normal':
            check_stale_form(page, damaged)
        assert not errors and not page.evaluate('attempts.length'), (errors, page.evaluate('attempts'))
        print('PASS', width, name, 'materials, reconciliation, AP status, history, actions and no writes')


if __name__ == '__main__':
    html = runpy.run_path(str(ROOT / '.k815-tests/browser.py'))['shell']()
    samples = list(cases(fixture()))
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for size in (1440, 390):
                for scenario in samples:
                    check(chromium, html, size, *scenario, samples[1][1])
        finally:
            chromium.close()
