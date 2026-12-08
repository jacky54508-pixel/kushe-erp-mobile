#!/usr/bin/env python3
"""K51.7 safely verify input VAT-inclusive source and virtual pending linkage.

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
        self.data.update(schema='k51-2-finance-source-guard-v1',
                         findings=[], productionDataTouched=False,
                         interpretation='PASS means prohibited source changes were rejected and durable state preserved')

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
    name = 'k51-2-' + mode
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
            result = base.call(page, 'deleteProjectCost', cost['id'])
        elif mode == 'cost-unlink':
            result = base.call(page, 'saveProjectCost', cost_values(create=False), cost['id'])
        elif mode == 'cost-amount-edit':
            result = base.call(page, 'saveProjectCost', cost_values(amount=2000), cost['id'])
        else:
            result = base.call(page, 'deleteMaterialUsage', USAGE)
        report.check(name + ': prohibited mutation rejected', result['ok'] is False, result)
        report.check(name + ': rejection explains issued invoice relation',
                     '發票' in str(result.get('error',{}).get('message','')), result)
        after = base.raw(page)
        report.check(name + ': all IDB, emergency and journal unchanged', before == after)
        current = after['idb']['main']
        report.check(name + ': original AP remains', any(str(p['id']) == str(payable_id) for p in current['payables']))
        report.check(name + ': issued invoice remains', any(str(i['id']) == str(invoice['id']) for i in current['invoices']))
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


def tax_source_case(browser, server, report, mode):
    name='k51-7-tax-inclusive-'+mode
    print('RUN',name,flush=True)
    context=browser.new_context(service_workers='block')
    try:
        page=boot(context,server,report,name)
        payable=invoke(page,report,name,'savePayable',{
            'date':DATE,'vendorId':VENDOR,'projectId':NEW_PROJECT,
            'amount':1000,'category':'材料','item':'SYN tax-inclusive expense'})
        pay_id=payable['id']
        before=base.raw(page)
        values={'invoiceType':'input','sourceId':pay_id,'status':'issued' if mode=='issued' else 'pending',
                'invoiceNumber':'ZZ00000002' if mode=='issued' else '',
                'invoiceDate':DATE,'taxMode':'含稅','amount':1000,
                'note':'SYN-only'}
        invoice=invoke(page,report,name,'saveInvoice',values)
        rows=invoke(page,report,name,'invoiceRows')
        normalized=next(x for x in rows if x['id']==invoice['id'])
        pending=[x for x in rows if x.get('virtual') and x.get('sourceId')==pay_id]
        report.check(name+': 5-percent inclusive tax split',invoice['netAmount']==952 and invoice['taxAmount']==48 and invoice['grossAmount']==1000,invoice)
        report.check(name+': direct source and payable identities stay exact',invoice['sourceType']=='payable' and invoice['sourceId']==pay_id and invoice['payableId']==pay_id,invoice)
        report.check(name+': invoice projection retains AP identity',normalized['sourceType']=='payable' and normalized['sourceId']==pay_id and normalized['payableId']==pay_id,normalized)
        report.check(name+': no duplicate virtual pending invoice',len(pending)==0,pending)
        report.check(name+': correct lifecycle status',normalized['status']==mode,normalized)
        current=base.raw(page)
        report.check(name+': source AP and bank data unaffected',
                     all(before['idb']['main'][key]==current['idb']['main'][key]
                         for key in ('payables','banks','bankTransactions','payments')))
        report.check(name+': persisted invoice matches public Store',base.public(page)==current['idb']['main'])
        report.check(name+': emergency mirror matches committed Store',
                     json.loads(current['local'][base.EMERGENCY])==current['idb']['main'])
        source_ids=invoke(page,report,name,'inputInvoiceSourceIds')
        report.check(name+': source cannot be allocated twice',pay_id not in source_ids,source_ids)
        original=base.raw(page)
        rejected=base.call(page,'saveInvoice',{**values,'invoiceNumber':'ZZ00000003','status':'issued'})
        report.check(name+': duplicate input invoice rejected',not rejected['ok'],rejected)
        report.check(name+': rejected duplicate leaves durable state unchanged',base.raw(page)==original)
        report.case(name)
    finally:
        context.close()


def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output',type=Path,required=True);args=parser.parse_args()
    report=Report(args.output)
    report.data['schema']='k51-7-input-tax-inclusive-link-v1'
    report.data['storeSha256']=hashlib.sha256((ROOT/'assets/js/erp-store.js').read_bytes()).hexdigest()
    try:
        with base.Server((ROOT/'assets/js/erp-store.js').read_bytes(),ROOT) as server,sync_playwright() as runtime:
            browser=runtime.chromium.launch(headless=True)
            try:
                for mode in ('issued','pending'):
                    tax_source_case(browser,server,report,mode)
            finally:browser.close()
        report.check('no external network',not report.data['externalRequests'])
        report.check('no page error',not report.data['pageErrors'])
        report.data['status']='PASS'
    except Exception:
        report.data['status']='FAIL';report.data['failures'].append(traceback.format_exc())
    finally:report.flush()
    print(json.dumps({'status':report.data['status'],'passed':report.data['passCount'],'failed':report.data['failCount'],'failures':report.data['failures'][-2:]},ensure_ascii=False))
    return 0 if report.data['status']=='PASS' else 1
if __name__=='__main__':raise SystemExit(main())
