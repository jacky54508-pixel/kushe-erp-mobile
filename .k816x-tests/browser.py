"""Offline dashboard, reconciliation and payable guards on an actual synthetic installment."""
import copy
import json
import os
import runpy
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'
base = runpy.run_path(str(ROOT / '.k816r-tests/browser.py'))
SETUP = base['SETUP'].replace("'subcontractPaymentIssue',", """
       'subcontractPaymentIssue','subcontractPaymentSnapshot','subcontractDebitIssue',
       'reversalReview','subcontractLedgerIssue','inputInvoiceReview','dailyAttendanceReviews','masterOptions',""").replace(
    'window.KuSheERPStore = Object.freeze(store);', """
    for (const name of ['addPayablePayment','updatePayablePayment','deletePayablePayment']) {
      store[name] = async () => { attempts.push(name); throw new Error('SYNTHETIC-STOP'); };
    }
    window.KuSheERPStore = Object.freeze(store);""")


def cases(data):
    ap, payment, tx = (data[key][0] for key in ('payables', 'payments', 'bankTransactions'))
    assert ap['paid'] == payment['amount'] == tx['amount'] == 700
    assert ap['amount'] == 2000 and ap['payableNo'] == tx['sourceNo']
    assert len(data['bankTransactions']) == 1 and tx['sourceId'] == payment['id']
    yield 'normal', data
    for field, value in [('vendor', 'SYN-K46-OTHER'), ('project', 'B'), ('sourceNo', 'SYN-WRONG')]:
        assert tx[field] != value
        draft = copy.deepcopy(data)
        draft['bankTransactions'][0][field] = value
        yield field, draft


def dashboard(page, blocked):
    page.evaluate("dashboard('2026-11')")
    card = page.locator('#kpiGrid .kpi-card').filter(has_text='淨現金流')
    value = base['clean'](card.locator('.kpi-value').inner_text())
    assert value == ('待核對' if blocked else '-700'), value
    warning = page.locator('#cashFlowReview [data-cash-review]')
    assert warning.is_visible() == blocked
    if blocked:
        for module in ('payables', 'banks'):
            assert warning.locator(f'[data-module="{module}"]').is_visible()


def bank(page, blocked):
    page.evaluate("async () => {showRoute('banks'); await KusheBanks.activate()}")
    page.locator('[data-bank-view="reconciliation"]').click()
    if not blocked:
        page.locator('[data-bank-reconciliation-normal-toggle]').click()
    status = 'conflict' if blocked else 'normal'
    row = page.locator('[data-reconciliation-source="payable"]:visible')
    assert row.count() == 1 and row.get_attribute('data-reconciliation-status') == status, row.all_inner_texts()
    assert '700' in row.inner_text()
    page.evaluate('KusheBanks.deactivate()')


def payable(page, data, blocked):
    page.evaluate("async () => {showRoute('payables'); await KushePayables.activate()}")
    ap = data['payables'][0]
    payment = data['payments'][0]
    warning = page.locator('#payablesApp [data-payment-review]')
    assert warning.is_visible() == blocked
    if blocked:
        assert '待核對' in warning.inner_text()
        warning.locator('summary').click()
        assert ap['payableNo'] in warning.inner_text()
    # Simulate opening from an old list as well as direct programmatic submission.
    for method, key, selector in [('openPayment', ap['id'], '#payablePaymentForm'),
                                  ('openEditPayment', payment['id'], '#editPayablePaymentForm')]:
        page.evaluate('([method,key])=>KushePayables[method](key)', [method, key])
        form = page.locator(selector)
        alert = form.locator('[data-subcontract-issue][role="alert"]')
        button = form.locator('button[type="submit"]')
        assert form.is_visible() and button.is_disabled() == blocked
        assert alert.is_visible() == blocked
        if blocked:
            assert alert.inner_text().strip()
            form.dispatch_event('submit')
            assert button.is_disabled() and not page.evaluate('attempts.length')
        form.locator('[data-close-detail]').first.click()
        assert not form.count()
    # A stale action must honor the same guard before offering a reversal.
    result = page.evaluate("""async ([payment, ap]) => {
      const result = {prompts:0, messages:[]};
      window.confirm=()=>{result.prompts++; return false};
      KushePhase1.toast=message=>result.messages.push(String(message));
      await KushePayables.deletePaymentAction(payment,ap,false);
      return result;
    }""", [payment['id'], ap['id']])
    if blocked:
        assert result['prompts'] == 0 and len(result['messages']) == 1, result
        assert any(word in result['messages'][0] for word in ('外包', '核對')), result
    else:
        assert result == {'prompts': 1, 'messages': []}, result


def check(browser, markup, mobile, case, data):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors = []
    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile,
                             has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda req: errors.append(req.url))
        page = ctx.new_page()
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.set_default_timeout(6000)
        page.clock.set_fixed_time('2026-11-29T06:00:00Z')
        page.set_content(markup)
        page.evaluate(base['shared']['ISOLATE'])
        for name in ('kpi-navigation', 'erp-store'):
            page.add_script_tag(path=JS / f'{name}.js')
        initial = page.evaluate(SETUP, data)
        for name in ('dashboard', 'display-sort', 'payables', 'banks'):
            src = (JS / f'{name}.js').read_text(encoding='utf-8')
            if name == 'payables':
                token = 'window.KushePayables = {'
                assert src.count(token) == 1
                src = src.replace(token, token + 'openPayment,openEditPayment,deletePaymentAction,')
            page.add_script_tag(content=src)
        blocked = case != 'normal'
        dashboard(page, blocked)
        bank(page, blocked)
        payable(page, data, blocked)
        assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == initial
        assert not errors and not page.evaluate('attempts.length'), (errors, page.evaluate('attempts'))
        print('PASS', width, case, 'cash, bank, payables, payment, edit and reversal guards, no writes')


if __name__ == '__main__':
    seed = json.loads(subprocess.check_output(['node', '.k816x-tests/controls.cjs', '--browser-partial'], cwd=ROOT))
    html = base['shared']['shell']()
    with sync_playwright() as pw:
        chromium = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for touch in (False, True):
                for scenario in cases(seed):
                    check(chromium, html, touch, *scenario)
        finally:
            chromium.close()
