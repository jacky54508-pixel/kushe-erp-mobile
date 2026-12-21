#!/usr/bin/env python3
"""General receipt reversals, retention-first settlement and visible AR filters on loopback."""
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / '.k812c-tests'))
from replay_ui import (ROOT, STORE, VIEWPORTS, RESOURCES, Report, base, coherent,
                       create_billing, invoke, money_number, mount_receivables,
                       prepare, rejected, unchanged)
from playwright.sync_api import sync_playwright


OUT = Path('/tmp/k812d-ui')


def record(page, aid):
    return page.locator(f'#receivablesApp .ar-record[data-ar-record="ar:{aid}"]')


def collect(page, report, name, prior, aid, date, bank, amount):
    row = record(page, aid)
    if row.get_attribute('open') is None:
        row.locator('.ar-record-summary').click()
    row.locator('.receivable-action-collect:visible').click()
    form = page.locator('#receiptEditorForm')
    form.locator('[name=date]').fill(date)
    form.locator('[name=cashAmount]').fill(str(amount))
    form.locator('[name=bankId]').select_option(bank)
    report.check(name + ': ordinary bank transfer preview',
                 form.locator('[name=paymentMethod]').input_value() == '銀行轉帳'
                 and money_number(form.locator('#customerBankPreview').inner_text()) == amount)
    unchanged(page, report, name + '-preview', prior)
    form.locator('button[type=submit]').click()
    form.wait_for(state='hidden')
    after = coherent(page, report, name, prior, 'addReceipt')
    old_ids = {r['id'] for r in prior['idb']['main']['receipts']}
    receipt, = [r for r in after['idb']['main']['receipts'] if r['id'] not in old_ids]
    report.check(name + ': one payment with a unique identifier',
                 receipt['receivableId'] == aid and receipt['idempotencyKey'] and receipt['amount'] == amount)
    return after, receipt


def verify_filter(page, report, device, stage, aid, snapshot, partial=False, reserved=False):
    status = page.locator('.mobile-filter-common select' if device == 'mobile' else '#receivableStatus')
    expected, wrong = ('部分沖銷', '本期已沖銷') if partial else ('本期已沖銷', '部分沖銷')
    raw = '部分收款' if partial else '本期已收清'
    name = device + '-' + stage
    row = record(page, aid)
    status.select_option(label=wrong)
    report.check(name + ': other category excludes the source', row.count() == 0)
    status.select_option(label=expected)
    label = row.locator('.ar-record-summary .ar-status > strong')
    label.wait_for(state='visible')
    report.check(name + ': the visible filter selects this exact source once',
                 status.input_value() == raw and row.count() == 1 and expected in label.inner_text()
                 and bool(row.locator('.ar-record-summary .ar-k3444-retention-chip').count()) == reserved)
    label.scroll_into_view_if_needed()
    page.screenshot(path=str(OUT / (name + '.png')))
    status.select_option(value='')
    unchanged(page, report, name + '-filters', snapshot)


def run_case(browser, server, report, device):
    context = browser.new_context(viewport=VIEWPORTS[device], service_workers='block',
                                  is_mobile=device == 'mobile', has_touch=device == 'mobile')
    try:
        page, _ = base.boot(context, server, report, device)
        bid, before = create_billing(page, server, report, device, fixed=True)
        initial = before['idb']['main']
        aid, = [r['id'] for r in initial['receivables'] if r.get('billingId') == bid]
        date, = [r['date'] for r in initial['billings'] if r['id'] == bid]
        bank = initial['banks'][0]
        mount_receivables(page, server)
        part, first = collect(page, report, device + '-first', before, aid, date, bank['id'], 4000)
        verify_filter(page, report, device, 'partial', aid, part, partial=True, reserved=True)
        state, second = collect(page, report, device + '-second', part, aid, date, bank['id'], 5500)
        verify_filter(page, report, device, 'current-paid', aid, state, reserved=True)

        for receipt in (second, first):
            invoke(page, report, device, 'deleteReceipt', receipt['id'])
            state = coherent(page, report, device + '-reverse', state, 'deleteReceipt')
        mount_receivables(page, server)
        restored = state['idb']['main']
        report.check(device + ': both reversals restore the original bank and receipts',
                     restored['bankTransactions'] == initial['bankTransactions']
                     and restored['receipts'] == initial['receipts']
                     and restored['banks'][0]['balance'] == bank['balance'])
        for receipt in (first, second):
            request = {key: receipt[key] for key in ('receivableId', 'idempotencyKey', 'date', 'cashAmount',
                       'amount', 'collectionType', 'bankId', 'paymentMethod', 'fee', 'feePayer', 'note', 'deductions')}
            rejected(page, report, device + '-retry', 'addReceipt', request, code='RECEIPT_REVERSED')
        unchanged(page, report, device + '-replay-after-reload', state)

        form = prepare(page, aid, bank['id'], date, '1000')
        form.locator('[name=fee]').fill('0')
        form.locator('button[type=submit]').click()
        form.wait_for(state='hidden')
        retained = coherent(page, report, device + '-retention-first', state, 'addRetentionReceipt')
        final, fresh = collect(page, report, device + '-final', retained, aid, date, bank['id'], 9500)
        mount_receivables(page, server)
        unchanged(page, report, device + '-settled-reload', final)
        saved = final['idb']['main']
        bill, = [r for r in saved['billings'] if r['id'] == bid]
        ar, = [r for r in saved['receivables'] if r['id'] == aid]
        report.check(device + ': retention first, then ordinary payment, settled after reload',
                     bill['status'] == '全部收清' and ar['received'] == ar['amount'] == 9500
                     and ar['retentionReceived'] == bill['retentionReceived'] == 1000
                     and ar['remainingRetention'] == bill['remainingRetention'] == 0
                     and len({r['idempotencyKey'] for r in (first, second, fresh)}) == 3
                     and saved['banks'][0]['balance'] == bank['balance'] + 10500
                     and len([t for t in saved['bankTransactions'] if t.get('receivableId') == aid]) == 2)
        report.check(device + ': closed source leaves the outstanding view', record(page, aid).count() == 0)
        tabs = page.locator('.mobile-filter-views' if device == 'mobile' else '.receivable-view-switch')
        tabs.get_by_role('button', name='已沖銷完', exact=True).click()
        verify_filter(page, report, device, 'settled', aid, final)
        report.case(device)
        print('PASS', device, 'reversals, replay refusal, retention-first settlement and status filters', flush=True)
    finally:
        context.close()


def main():
    report = Report(OUT)
    for field in ('baseCommit', 'rule'):
        report.data.pop(field, None)
    report.data.update(schema='k812d-settlement-ui-v1', syntheticOnly=True, viewports=VIEWPORTS)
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
