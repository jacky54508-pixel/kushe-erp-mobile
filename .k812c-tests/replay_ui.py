#!/usr/bin/env python3
"""K81.2C retention transfers and reversal, with real forms and isolated browser storage."""
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / '.k812b-tests'))
from cheque_ui import (ROOT, STORE, VIEWPORTS, RESOURCES, Report, base, coherent,
                       create_billing, money_number, mount_receivables, unchanged)
from browser_store import invoke, rejected
from playwright.sync_api import sync_playwright


OUT = Path('/tmp/k812c-ui')
TRANSFER = dict(amount='400', fee='15', feePayer='company', paymentMethod='銀行轉帳', note='')


def prepare(page, aid, bank, date, amount):
    page.evaluate('id => KusheReceivables.openRetentionReceipt(id)', aid)
    form = page.locator('#retentionReceiptForm')
    form.locator('[name=paymentMethod]').select_option(TRANSFER['paymentMethod'])
    form.locator('[name=date]').fill(date)
    form.locator('[name=amount]').fill(amount)
    form.locator('[name=bankAccountId]').select_option(bank)
    form.locator('[name=feePayer]').select_option(TRANSFER['feePayer'])
    form.locator('[name=fee]').fill(TRANSFER['fee'])
    return form


def submit(page, report, name, before, aid, payment):
    form = prepare(page, aid, payment['bankAccountId'], payment['date'], payment['amount'])
    report.check(name + ': transfer preview deducts the company fee',
                 money_number(form.locator('#retentionNetPreview').inner_text()) == 385)
    unchanged(page, report, name, before)
    form.locator('button[type=submit]').click()
    form.wait_for(state='hidden')
    after = coherent(page, report, name, before, 'addRetentionReceipt')
    prior = {r['id'] for r in before['idb']['main']['retentionReceipts']}
    receipt, = [r for r in after['idb']['main']['retentionReceipts'] if r['id'] not in prior]
    return after, receipt


def ledger(report, name, raw, initial, aid, date, active):
    state = raw['idb']['main']
    ar, = [r for r in state['receivables'] if r['id'] == aid]
    bill, = [r for r in state['billings'] if r['id'] == ar['billingId']]
    receipts = [r for r in state['retentionReceipts'] if r['receivableId'] == aid]
    entries = [t for t in state['bankTransactions'] if t.get('receivableId') == aid]
    bank, = state['banks']
    original, = initial['banks']
    n = len(active)
    report.check(name + ': exactly the intended receipts and corresponding bank entries remain',
                 len(receipts) == len(entries) == n
                 and {r['id']: r for r in receipts} == {r['id']: r for r in active}
                 and len({r['idempotencyKey'] for r in receipts}) == n
                 and len({t['id'] for t in entries}) == n)
    for r in receipts:
        tx, = [t for t in entries if t['id'] == r['bankTransactionId']]
        report.check(name + ': receipt and bank transaction match',
                     r['idempotencyKey'] and r['paymentMethod'] == '銀行轉帳'
                     and r['date'] == tx['date'] == date and tx['sourceType'] == 'retention_receipt'
                     and r['id'] == tx['sourceId'] and r['bankAccountId'] == tx['bankId'] == bank['id']
                     and r['amount'] == 400 and r['fee'] == 15 and r['netAmount'] == tx['amount'] == 385)
    report.check(name + ': bill, retention balance, ordinary AR and bank balance agree',
                 all(r['retentionReceived'] == n * 400 and r['remainingRetention'] == 1000 - n * 400
                     for r in (ar, bill))
                 and ar['amount'] == 9500 and ar['received'] == 0
                 and bank['income'] == original['income'] + n * 385
                 and bank['balance'] == original['balance'] + n * 385)
    report.check(name + ': historical bank entries, invoices, ordinary receipts and payroll preserved',
                 [t for t in state['bankTransactions'] if t.get('receivableId') != aid]
                 == initial['bankTransactions']
                 and all(state[key] == initial[key] for key in
                         ('invoices', 'receipts', 'payments', 'salaryPayments', 'commissionSettlements')))


def run_case(browser, server, report, device):
    context = browser.new_context(viewport=VIEWPORTS[device], service_workers='block',
                                  is_mobile=device == 'mobile', has_touch=device == 'mobile')
    try:
        page, _ = base.boot(context, server, report, device)
        bid, before = create_billing(page, server, report, device, fixed=True)
        initial = before['idb']['main']
        aid, = [r['id'] for r in initial['receivables'] if r.get('billingId') == bid]
        date, = [r['date'] for r in initial['billings'] if r['id'] == bid]
        bank = initial['banks'][0]['id']
        payment = dict(TRANSFER, receivableId=aid, date=date, bankAccountId=bank)
        mount_receivables(page, server)

        one, first = submit(page, report, device + '-first', before, aid, payment)
        ledger(report, device + '-first', one, initial, aid, date, [first])
        original_snapshot = invoke(page, report, device, 'receivableChequeSnapshot', aid)
        two, second = submit(page, report, device + '-second', one, aid, payment)
        ledger(report, device + '-second', two, initial, aid, date, [first, second])
        old = dict(payment, idempotencyKey=second['idempotencyKey'])
        original = dict(old, expectedSnapshot=original_snapshot)
        same = invoke(page, report, device + '-retry', 'addRetentionReceipt', original)
        report.check(device + ': retry before reversal returns the same receipt', same['id'] == second['id'])
        unchanged(page, report, device + '-retry', two)

        # Leave a valid form open while a different operation reverses the second installment.
        stale = prepare(page, aid, bank, date, '100')
        invoke(page, report, device, 'deleteRetentionReceipt', second['id'])
        reversed_state = coherent(page, report, device + '-reverse', two, 'deleteRetentionReceipt')
        ledger(report, device + '-reverse', reversed_state, initial, aid, date, [first])
        stale.locator('button[type=submit]').click()
        warning = stale.locator('.cheque-entry-feedback')
        warning.wait_for(state='visible')
        report.check(device + ': stale form warns and preserves input',
                     '已變動' in warning.inner_text() and stale.locator('[name=amount]').input_value() == '100')
        unchanged(page, report, device + '-stale-form', reversed_state)
        page.screenshot(path=str(OUT / (device + '-stale-form.png')))

        # Reload the same IndexedDB without reseeding. The original form request,
        # a legacy request and a request with a fresh snapshot must all stay reversed.
        mount_receivables(page, server)
        unchanged(page, report, device + '-reload', reversed_state)
        snapshot = invoke(page, report, device, 'receivableChequeSnapshot', aid)
        for label, request in [('original', original), ('legacy', old),
                               ('current', dict(old, expectedSnapshot=snapshot))]:
            rejected(page, report, device + '-' + label, 'addRetentionReceipt', request,
                     code='RETENTION_RECEIPT_REVERSED')
        unchanged(page, report, device + '-replayed', reversed_state)

        # The user can still intentionally book a new identical installment on the same day.
        final, third = submit(page, report, device + '-fresh', reversed_state, aid, payment)
        report.check(device + ': the three form submissions have distinct keys and receipt IDs',
                     all(len({r[key] for r in (first, second, third)}) == 3
                         for key in ('id', 'idempotencyKey', 'bankTransactionId')))
        mount_receivables(page, server)
        unchanged(page, report, device + '-final-reload', final)
        ledger(report, device + '-final', final, initial, aid, date, [first, third])
        rejected(page, report, device + '-still-reversed', 'addRetentionReceipt', old,
                 code='RETENTION_RECEIPT_REVERSED')
        report.case(device)
        print('PASS', device, 'bank deltas +385, +770, +385, replay unchanged, fresh +770', flush=True)
    finally:
        context.close()


def main():
    report = Report(OUT)
    for field in ('baseCommit', 'rule'):
        report.data.pop(field, None)
    report.data.update(schema='k812c-retention-replay-ui-v1', syntheticOnly=True, viewports=VIEWPORTS)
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
