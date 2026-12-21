#!/usr/bin/env python3
"""Exercise retention-cheque forms against a disposable, synthetic loopback Store."""
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / '.k812a-tests'))
from invoice_ui import (ROOT, STORE, VIEWPORTS, SCRIPTS, STYLES, Report, base,
                        coherent, create_billing, money_number, unchanged)
from playwright.sync_api import sync_playwright


OUT = Path('/tmp/k812b-ui')
NUMBER = '0000812B'
INDEX = (ROOT / 'index.html').read_text(encoding='utf-8')
# Keep stylesheet order and the actual receivables view. No sign-in, cloud or application bootstrap.
AR_CSS = re.findall(r'<link rel="stylesheet" href="(assets/css/[a-z0-9.-]+\.css)\?', INDEX)
AR_JS = ['assets/js/' + name + '.js' for name in (
    'form-dialog-guard-k44', 'receivable-cheques', 'retention-claims',
    'display-sort', 'project-billing-defaults', 'billing-adjustment-print', 'billing-print',
    'billing-bundle-print', 'billing-allowance-ui', 'billing-groups', 'receivable-list',
    'receivable-detail-k342', 'receivable-project-groups-k343', 'receivable-list-k344',
    'receivable-finance-ui-k3444', 'billing')]
RESOURCES = sorted(set(STYLES + SCRIPTS + AR_CSS + AR_JS))


def mount_receivables(page, server):
    section, = re.findall(r'<main\b[^>]+data-view="receivables"[^>]*>.*?</main>', INDEX, re.S)
    if (re.search(r'<(?:script|iframe|link)\b', section, re.I)
            or 'assets/css/receivable-cheques.css' not in AR_CSS):
        raise AssertionError('Unexpected receivables resources')
    page.reload()
    page.add_script_tag(url=server.origin + '/' + STORE)
    page.evaluate('() => KuSheERPStore.load()')
    page.evaluate("""markup => {
      const viewport = document.createElement('meta');
      viewport.name = 'viewport';
      viewport.content = 'width=device-width,initial-scale=1';
      document.head.append(viewport);
      document.body.dataset.route = 'receivables';
      document.body.innerHTML = '<div class="app-shell" id="appShell"><div class="page-frame">'
        + markup + '</div></div>';
      document.querySelector('#receivablesView').hidden = false;
      window.KusheKpi = {register() {}};
      window.KushePhase1 = {toast(message) {console.log(message)}};
    }""", section)
    for path in AR_CSS:
        page.add_style_tag(url=server.origin + '/' + path)
    for path in AR_JS:
        page.add_script_tag(url=server.origin + '/' + path)
    page.evaluate('() => KusheReceivables.activate()')


def capture(page, report, name):
    dialog = page.locator('.erp-detail-overlay [role=dialog]:visible')
    dialog.wait_for()
    issues = dialog.evaluate("""dialog => {
      const errors = [];
      for (const n of [dialog, ...dialog.querySelectorAll(
          '.erp-detail-body, .cheque-body, input, select, textarea, button')]) {
        if (!n.getClientRects().length) continue;
        const rect = n.getBoundingClientRect();
        if (rect.left < -1 || rect.right > innerWidth + 1 ||
            (!n.matches('input,select,textarea') && n.scrollWidth > n.clientWidth + 1))
          errors.push([n.name || n.className, rect.left, rect.right, n.scrollWidth, n.clientWidth]);
      }
      return errors;
    }""")
    page.screenshot(path=str(OUT / (name + '.png')))
    report.check(name + ': visible controls and modal fit horizontally', not issues, issues)


def register(page, report, device, aid, before):
    page.evaluate('id => KusheReceivables.openRetentionReceipt(id)', aid)
    form = page.locator('#retentionReceiptForm')
    method = form.locator('[name=paymentMethod]')
    submit = form.locator('button[type=submit]')
    number = form.locator('[name=chequeNumber]')
    bank = form.locator('[name=bankAccountId]')
    method.select_option('支票')
    number.wait_for(state='visible')
    method.select_option('銀行轉帳')
    report.check(device + ': switching back restores immediate bank collection',
                 bank.is_visible() and bank.is_enabled() and number.is_hidden())
    method.select_option('支票')
    form.locator('[name=amount]').fill('400')
    number.fill(NUMBER)
    form.locator('[name=chequeDueDate]').fill(form.locator('[name=date]').input_value())
    form.locator('[name=chequeIssuerBank]').fill('虛構付款銀行')
    report.check(device + ': cheque mode requires no receiving account and does not post money',
                 all(field.is_hidden() and field.is_disabled() for field in
                     (bank, form.locator('[name=fee]'), form.locator('[name=feePayer]')))
                 and '待兌現' in submit.inner_text()
                 and money_number(form.locator('#retentionNetPreview').inner_text()) == 0
                 and money_number(form.locator('#retentionRemainingPreview').inner_text()) == 1000)
    unchanged(page, report, device + '-before-save', before)
    capture(page, report, device + '-register')
    submit.click()
    form.wait_for(state='hidden')
    pending = coherent(page, report, device + '-register', before, 'saveReceivableCheque')
    state = pending['idb']['main']
    ar, = [row for row in state['receivables'] if row['id'] == aid]
    ticket, = ar['receivableCheques']
    report.check(device + ': one pending retention cheque leaves principal and both ledgers unchanged',
                 ticket['purpose'] == 'retention' and ticket['number'] == NUMBER
                 and ticket['status'] == 'pending' and ticket['amount'] == 400
                 and ar['remainingRetention'] == 1000 and ar['retentionReceived'] == ar['received'] == 0
                 and all(state[key] == before['idb']['main'][key] for key in
                         ('receipts', 'retentionReceipts', 'banks', 'bankTransactions',
                          'payments', 'salaryPayments', 'commissionSettlements')))
    return pending


def open_ticket(page, report, name, status):
    button = page.locator('#chequeToolbar button')
    collapsed = page.locator('.ar-overview:not([open]) > summary')
    if collapsed.count():
        collapsed.click()
    button.click()
    page.locator('#chequeFilter').select_option(status)
    row = page.locator('.cheque-list-row').filter(has_text=NUMBER)
    report.check(name + ': manager identifies the retention ticket', '保留款' in row.inner_text())
    capture(page, report, name + '-list')
    row.locator('[data-cheque-open]').click()
    report.check(name + ': detail identifies the retention ticket',
                 '保留款' in page.locator('.cheque-card').inner_text())


def clear(page, report, device, aid, pending):
    initial = pending['idb']['main']
    bank, = initial['banks']
    page.evaluate('id => KusheReceivables.openRetentionReceipt(id)', aid)
    entry = page.locator('#retentionReceiptForm')
    amount = entry.locator('[name=amount]')
    report.check(device + ': pending ticket reserves 400 without lowering the outstanding 1000',
                 amount.input_value() == amount.get_attribute('max') == '600'
                 and '400' in entry.locator('.cheque-entry-note').inner_text())
    entry.locator('[data-close-detail]').click()
    entry.wait_for(state='hidden')
    open_ticket(page, report, device + '-pending', 'pending')
    page.locator('#chequeClear').click()
    form = page.locator('#chequeClearForm')
    form.locator('[name=bankId]').select_option(bank['id'])
    form.locator('[name=fee]').fill('15')
    confirm = form.locator('[name=confirmed]')
    report.check(device + ': confirmation is explicit, credit preview deducts the company fee',
                 confirm.evaluate('node => node.required && !node.checked')
                 and money_number(form.locator('#chequeBankCredit').inner_text()) == 385
                 and '保留款' in page.locator('.cheque-card').inner_text())
    confirm.check()
    unchanged(page, report, device + '-before-clear', pending)
    capture(page, report, device + '-clear')
    page.locator('button[form=chequeClearForm][type=submit]').click()
    page.locator('.cheque-success').wait_for(state='visible')
    cleared = coherent(page, report, device + '-clear', pending, 'clearReceivableCheque')
    state = cleared['idb']['main']
    ar, = [row for row in state['receivables'] if row['id'] == aid]
    bill, = [row for row in state['billings'] if row['id'] == ar['billingId']]
    ticket, = ar['receivableCheques']
    receipt, = [r for r in state['retentionReceipts'] if r['receivableId'] == aid]
    tx, = [t for t in state['bankTransactions'] if t.get('receivableId') == aid]
    report.check(device + ': exactly one linked entry for 400 less 15, no ordinary collection',
                 ticket['status'] == 'cleared' and ticket['id'] == receipt['chequeId']
                 and tx['sourceType'] == 'retention_receipt' and tx['chequeId'] == ticket['id']
                 and receipt['id'] == tx['sourceId'] == ticket['retentionReceiptId']
                 and tx['id'] == receipt['bankTransactionId'] == ticket['bankTransactionId']
                 and receipt['amount'] == 400 and tx['amount'] == receipt['netAmount'] == 385
                 and state['banks'][0]['balance'] == bank['balance'] + 385
                 and state['bankTransactions'][1:] == initial['bankTransactions']
                 and state['receipts'] == initial['receipts'] and ar['received'] == 0
                 and ar['remainingRetention'] == bill['remainingRetention'] == 600
                 and ar['retentionReceived'] == bill['retentionReceived'] == 400)
    return cleared


def run_case(browser, server, report, device):
    context = browser.new_context(viewport=VIEWPORTS[device], service_workers='block',
                                  is_mobile=device == 'mobile', has_touch=device == 'mobile')
    try:
        page, _ = base.boot(context, server, report, device)
        bid, before = create_billing(page, server, report, device, fixed=True)
        aid, = [a['id'] for a in before['idb']['main']['receivables'] if a.get('billingId') == bid]
        mount_receivables(page, server)
        pending = register(page, report, device, aid, before)
        mount_receivables(page, server)
        cleared = clear(page, report, device, aid, pending)
        mount_receivables(page, server)
        open_ticket(page, report, device + '-cleared', 'cleared')
        page.locator('.cheque-success').wait_for(state='visible')
        report.check(device + ': cleared ticket has no second clear, edit or cancel action',
                     page.locator('#chequeClear,#chequeEdit,#chequeCancel').count() == 0)
        unchanged(page, report, device + '-reload', cleared)
        capture(page, report, device + '-cleared')
        report.case(device)
        print('PASS', device, 'retention 1000 -> 1000 -> 600, bank +0 -> +385', flush=True)
    finally:
        context.close()


def main():
    report = Report(OUT)
    for field in ('baseCommit', 'rule'):
        report.data.pop(field, None)
    report.data.update(schema='k812b-retention-cheque-ui-v1', syntheticOnly=True, viewports=VIEWPORTS)
    try:
        with base.Server((ROOT / STORE).read_bytes(), ROOT, extra=RESOURCES) as server, \
                sync_playwright() as runtime:
            browser = runtime.chromium.launch(headless=True)
            try:
                for device in VIEWPORTS:
                    run_case(browser, server, report, device)
                for key in ('externalRequests', 'pageErrors'):
                    report.check('No ' + key, not report.data[key], report.data[key])
                report.data['status'] = 'PASS'
            finally:
                browser.close()
    except Exception as error:
        report.data['status'] = 'FAIL'
        report.data['failures'].append({'message': str(error)})
        raise
    finally:
        report.flush()


if __name__ == '__main__':
    main()
