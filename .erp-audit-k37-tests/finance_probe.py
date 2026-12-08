#!/usr/bin/env python3
"""Read-only release audit: reproduce source/AP invoice gaps on synthetic data.

The application source is never modified. All writer calls run against disposable
loopback profiles containing only K28 synthetic records. Exit 0 means the probe
executed as expected; findings are explicitly reported separately from checks.
No production service, credentials, cloud endpoint or actual ledger is used.
"""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import traceback

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k28-tests'))
from playwright.sync_api import sync_playwright
import k28_browser_store as base
from k28_fixture import fixture, CUSTOMER, EMPLOYEE, NEW_PROJECT, BANK, STAMP

PREFIX = 'SYN-AUDIT-FIN-'
VENDOR = PREFIX + 'VENDOR'
MATERIAL = PREFIX + 'MATERIAL'
USAGE = PREFIX + 'USAGE'
PAYABLE = PREFIX + 'PAYABLE'
DATE = '2026-06-01'


class Report(base.Report):
    def __init__(self, output):
        super().__init__(output)
        self.data.update(schema='erp-audit-k37-finance-probe-v1',
                         findings=[], productionDataTouched=False,
                         interpretation='PASS verifies reproducibility, not absence of defects')

    def finding(self, name, code, details):
        self.data['findings'].append({'case': name, 'code': code,
                                     'classification': 'confirmed', 'details': details})
        self.flush()


def invoke(page, report, name, method, *args):
    result = base.call(page, method, *args)
    report.check(name + ': ' + method + ' succeeds', result['ok'],
                 result if not result['ok'] else None)
    return result.get('result')


def boot(context, server, report, name, legacy=False):
    base.restrict(context, server, report, name)
    page = base.open_page(context, server)
    seed = fixture()
    seed['vendors'] = [{'id': VENDOR, 'name': VENDOR}]
    if legacy:
        seed['materials'] = [{'id': MATERIAL, 'name': MATERIAL, 'vendor': VENDOR,
            'unit': '包', 'unitPrice': 100, 'stock': 90, 'openingStock': 100,
            'inventoryInitializedAt': STAMP}]
        seed['materialUsages'] = [{'id': USAGE, 'date': DATE, 'employee': EMPLOYEE,
            'employeeName': EMPLOYEE, 'project': NEW_PROJECT,
            'projectName': NEW_PROJECT, 'material': MATERIAL,
            'materialName': MATERIAL, 'vendor': VENDOR, 'vendorName': VENDOR,
            'quantity': 10, 'unitPrice': 100, 'amount': 1000, 'unit': '包',
            'payableId': PAYABLE, 'inventoryDeductedAt': STAMP,
            'inventoryQuantity': 10, 'inventoryMaterialId': MATERIAL,
            'createdAt': STAMP, 'updatedAt': STAMP}]
        seed['payables'] = [{'id': PAYABLE, 'payableNo': 'AP-SYN-AUDIT-001',
            'date': DATE, 'vendor': VENDOR, 'vendorName': VENDOR,
            'project': NEW_PROJECT, 'projectName': NEW_PROJECT,
            'amount': 1000, 'paid': 0, 'status': '未付款',
            'sourceType': 'material-project', 'sourceId': USAGE,
            'usageIds': [USAGE], 'createdAt': STAMP, 'updatedAt': STAMP}]
    report.check(name + ': fresh owned profile receives synthetic seed',
                 page.evaluate('x => __k28Seed(x)', seed) is True)
    page.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
    invoke(page, report, name, 'load')
    invoke(page, report, name, 'saveCustomer',
           {'name': CUSTOMER, 'note': 'SYN audit normalization'}, CUSTOMER)
    report.check(name + ': public state equals durable synthetic snapshot',
                 base.public(page) == base.raw(page)['idb']['main'])
    return page


def cost_values(amount=1000, create=True):
    return {'date': DATE, 'project': NEW_PROJECT, 'category': '外包',
            'description': 'SYN audit invoice-linked cost', 'amount': amount,
            'vendor': VENDOR, 'createPayable': create, 'note': 'SYN ONLY'}


def issued_invoice(page, report, name, payable_id):
    invoice = invoke(page, report, name, 'saveInvoice',
        {'invoiceType': 'input', 'sourceId': payable_id, 'status': 'issued',
         'invoiceNumber': 'ZZ00000001', 'invoiceDate': DATE,
         'taxMode': '未稅', 'amount': 1000, 'note': 'SYN audit only'})
    preview = invoke(page, report, name, 'payableDeletePreview', payable_id)
    report.check(name + ': ordinary AP delete refuses the persisted input invoice',
                 preview['allowed'] is False
                 and any(x['key'] == 'invoices' for x in preview['blockers']), preview)
    report.check(name + ': saved invoice is issued and points to exact AP',
                 invoice['status'] == 'issued' and invoice['sourceId'] == payable_id)
    return invoice


def source_case(browser, server, report, mode):
    name = 'issued-input-invoice-' + mode
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    try:
        legacy = mode == 'legacy-material-delete'
        page = boot(context, server, report, name, legacy=legacy)
        cost = None if legacy else invoke(page, report, name, 'saveProjectCost', cost_values())
        payable_id = PAYABLE if legacy else cost['payableId']
        invoice = issued_invoice(page, report, name, payable_id)
        before = base.raw(page)
        if mode == 'cost-delete':
            invoke(page, report, name, 'deleteProjectCost', cost['id'])
        elif mode == 'cost-unlink':
            invoke(page, report, name, 'saveProjectCost', cost_values(create=False), cost['id'])
        elif mode == 'cost-amount-edit':
            invoke(page, report, name, 'saveProjectCost', cost_values(amount=2000), cost['id'])
        elif legacy:
            invoke(page, report, name, 'deleteMaterialUsage', USAGE)
        after = base.raw(page)
        current = after['idb']['main']
        retained = next(x for x in current['invoices'] if x['id'] == invoice['id'])
        report.check(name + ': input invoice remains byte-equivalent', retained == invoice)
        ap = next((x for x in current['payables'] if x['id'] == payable_id), None)
        if mode == 'cost-amount-edit':
            report.check(name + ': source edit changes AP without changing issued invoice',
                         ap is not None and ap['amount'] == 2000
                         and retained['netAmount'] == 1000)
            code = 'ISSUED_INPUT_SOURCE_AMOUNT_DIVERGENCE'
        else:
            report.check(name + ': source writer removes AP while invoice retains its ID',
                         ap is None and retained['sourceId'] == payable_id)
            code = 'ISSUED_INPUT_SOURCE_ORPHAN'
        if legacy:
            report.check(name + ': legacy usage deletion also restores saved stock',
                         next(x for x in current['materials'] if x['id'] == MATERIAL)['stock'] == 100)
        rows = invoke(page, report, name, 'invoiceRows')
        normalized = next(x for x in rows if x['id'] == invoice['id'])
        report.check(name + ': projection loses direct AP link',
                     normalized['sourceId'] == '' and normalized['sourceType'] == 'legacy_invoice', normalized)
        report.check(name + ': unrelated bank and payment amounts are unchanged',
                     all(before['idb']['main'][key] == current[key]
                         for key in ('banks', 'bankTransactions', 'payments', 'salaryPayments')))
        report.check(name + ': changed synthetic state is durably committed',
                     base.public(page) == current
                     and json.loads(after['local'][base.EMERGENCY]) == current
                     and after['idb'][base.JOURNAL]['phase'] == 'COMMIT_VERIFIED')
        report.save(name + '.json', {'before': before, 'after': after,
                                     'invoiceProjection': normalized})
        report.finding(name, code, {'invoiceId': invoice['id'], 'payableId': payable_id,
                                    'sourceOperation': mode, 'syntheticOnly': True})
        report.case(name)
    finally:
        context.close()


def paid_control(browser, server, report):
    name = 'paid-cost-source-control'
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    try:
        page = boot(context, server, report, name)
        cost = invoke(page, report, name, 'saveProjectCost', cost_values())
        invoke(page, report, name, 'addPayablePayment',
               {'payableId': cost['payableId'], 'date': DATE, 'amount': 1,
                'bankId': BANK, 'fee': 0, 'feePayer': 'company',
                'idempotencyKey': PREFIX + 'PAID-CONTROL'})
        before = base.raw(page)
        for method, args in (
            ('deleteProjectCost', [cost['id']]),
            ('saveProjectCost', [cost_values(create=False), cost['id']]),
            ('saveProjectCost', [cost_values(amount=2000), cost['id']]),
        ):
            result = base.call(page, method, *args)
            report.check(name + ': ' + method + ' still refuses paid source',
                         result['ok'] is False and '付款' in result['error']['message'], result)
            report.check(name + ': refusal changes no durable layer', base.raw(page) == before)
        report.case(name)
    finally:
        context.close()


def tax_inclusive_case(browser, server, report):
    name = 'input-tax-inclusive-valid-source-projection'
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    try:
        page = boot(context, server, report, name)
        payable = invoke(page, report, name, 'savePayable',
            {'date': DATE, 'vendorId': VENDOR, 'projectId': NEW_PROJECT,
             'amount': 1000, 'category': '材料', 'item': 'SYN included-tax purchase'})
        before = base.raw(page)
        invoice = invoke(page, report, name, 'saveInvoice',
            {'invoiceType': 'input', 'sourceId': payable['id'], 'status': 'issued',
             'invoiceNumber': 'ZZ00000002', 'invoiceDate': DATE,
             'taxMode': '含稅', 'amount': 1000, 'note': 'SYN audit only'})
        after = base.raw(page)
        rows = invoke(page, report, name, 'invoiceRows')
        normalized = next(x for x in rows if x['id'] == invoice['id'])
        pending = [x for x in rows if x.get('virtual') and x['sourceId'] == payable['id']]
        report.check(name + ': actual saved amounts follow tax-inclusive input',
                     invoice['netAmount'] == 952 and invoice['taxAmount'] == 48
                     and invoice['grossAmount'] == 1000 and invoice['sourceId'] == payable['id'])
        report.check(name + ': source AP and bank/payment records remain unchanged',
                     all(before['idb']['main'][key] == after['idb']['main'][key]
                         for key in ('payables', 'banks', 'bankTransactions', 'payments')))
        report.check(name + ': valid direct saved link is omitted by invoice projection',
                     normalized['sourceType'] == 'legacy_invoice' and normalized['sourceId'] == '')
        report.check(name + ': projection adds a pending invoice for already issued source',
                     len(pending) == 1 and pending[0]['status'] == 'pending'
                     and normalized['status'] == 'issued', pending)
        report.save(name + '.json', {'before': before, 'after': after,
                                     'invoiceProjection': normalized, 'extraPending': pending})
        report.finding(name, 'INPUT_TAX_INCLUSIVE_LINK_LOST',
                       {'invoiceId': invoice['id'], 'payableId': payable['id'],
                        'savedGross': 1000, 'savedNet': 952,
                        'extraVirtualPendingCount': len(pending), 'syntheticOnly': True})
        report.case(name)
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    report = Report(args.output)
    source = (ROOT / 'assets/js/erp-store.js').read_bytes()
    report.data['storeSha256'] = hashlib.sha256(source).hexdigest()
    try:
        with base.Server(source, ROOT) as server, sync_playwright() as runtime:
            browser = runtime.chromium.launch(headless=True)
            try:
                for mode in ('cost-delete', 'cost-unlink', 'cost-amount-edit', 'legacy-material-delete'):
                    source_case(browser, server, report, mode)
                paid_control(browser, server, report)
                tax_inclusive_case(browser, server, report)
            finally:
                browser.close()
        report.check('all requests remained inside owned loopback', not report.data['externalRequests'])
        report.check('no uncaught page errors', not report.data['pageErrors'])
        report.data['status'] = 'PASS'
    except Exception:
        report.data['status'] = 'FAIL'
        report.data['failures'].append(traceback.format_exc())
    finally:
        report.data['findingCount'] = len(report.data['findings'])
        report.flush()
    print(json.dumps({'status': report.data['status'],
                      'passCount': report.data['passCount'],
                      'failCount': report.data['failCount'],
                      'findingCount': report.data['findingCount']}, ensure_ascii=False))
    return 0 if report.data['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
