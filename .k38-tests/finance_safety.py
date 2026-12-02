#!/usr/bin/env python3
"""K38 AP source and invoice linkage acceptance, synthetic real Store only.

The exact candidate Store runs inside empty disposable Chromium profiles. Every
network request is restricted to an owned loopback server. No business snapshot,
credential, real cloud endpoint, migration or data repair is used.
"""
import argparse
from copy import deepcopy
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
from k28_fixture import fixture, CUSTOMER, EMPLOYEE, NEW_PROJECT, PROJECT, BANK, STAMP

PREFIX = 'SYN-K38-FIN-'
VENDOR = PREFIX + 'VENDOR'
OTHER_VENDOR = PREFIX + 'OTHER-VENDOR'
MATERIAL = PREFIX + 'MATERIAL'
USAGE = PREFIX + 'USAGE'
PAYABLE = PREFIX + 'PAYABLE'
COST = PREFIX + 'COST'
INVOICE = PREFIX + 'INVOICE'
DATE = '2026-06-01'


class Report(base.Report):
    def __init__(self, output):
        super().__init__(output)
        self.data.update(schema='k38-finance-safety-v1',
                         baseCommit='b76d4b04fbc308ee934cc5f1948403ca90c789c4',
                         fixes=['D01', 'D03'], productionDataTouched=False)


def invoke(page, report, name, method, *args):
    result = base.call(page, method, *args)
    report.check(name + ': ' + method + ' succeeds', result['ok'],
                 result if not result['ok'] else None)
    return result.get('result')


def cost_values(**changes):
    value = {'date': DATE, 'project': NEW_PROJECT, 'category': '外包',
             'description': 'SYN K38 protected cost', 'amount': 1000,
             'vendor': VENDOR, 'createPayable': True, 'note': 'SYN ONLY'}
    value.update(changes)
    return value


def usage_values(**changes):
    value = {'date': DATE, 'employee': EMPLOYEE, 'project': NEW_PROJECT,
             'material': MATERIAL, 'vendor': VENDOR, 'quantity': 10,
             'unitPrice': 100, 'note': 'SYN ONLY'}
    value.update(changes)
    return value


def seed_data(kind='empty', *, invoice_kind=None):
    seed = fixture()
    seed['vendors'] = [{'id': x, 'name': x} for x in (VENDOR, OTHER_VENDOR)]
    if kind in ('material', 'cost', 'shared-material'):
        seed['payables'] = [{'id': PAYABLE, 'payableNo': 'AP-SYN-K38-001',
            'date': DATE, 'vendor': VENDOR, 'vendorName': VENDOR,
            'project': NEW_PROJECT, 'projectName': NEW_PROJECT,
            'amount': 1000, 'paid': 0, 'status': '未付款',
            'sourceType': 'project-cost' if kind == 'cost' else 'material-project',
            'sourceId': COST if kind == 'cost' else USAGE,
            'createdAt': STAMP, 'updatedAt': STAMP}]
    if kind == 'cost':
        seed['projectCosts'] = [dict(cost_values(), id=COST, payableId=PAYABLE,
            projectName=NEW_PROJECT, vendorName=VENDOR,
            createdAt=STAMP, updatedAt=STAMP)]
    if kind in ('material', 'shared-material'):
        seed['materials'] = [{'id': MATERIAL, 'name': MATERIAL, 'vendor': VENDOR,
            'vendorName': VENDOR, 'unit': '包', 'unitPrice': 100, 'stock': 90,
            'openingStock': 100, 'inventoryInitializedAt': STAMP}]
        seed['materialUsages'] = [dict(usage_values(), id=USAGE,
            employeeName=EMPLOYEE, projectName=NEW_PROJECT, materialName=MATERIAL,
            vendorName=VENDOR, amount=1000, unit='包', payableId=PAYABLE,
            inventoryDeductedAt=STAMP, inventoryQuantity=10,
            inventoryMaterialId=MATERIAL, createdAt=STAMP, updatedAt=STAMP)]
        seed['payables'][0]['usageIds'] = [USAGE]
        if kind == 'shared-material':
            seed['materialUsages'][0].update(quantity=6, inventoryQuantity=6, amount=600)
            extra = deepcopy(seed['materialUsages'][0])
            extra.update(id=USAGE+'-SECOND', quantity=4, inventoryQuantity=4, amount=400)
            seed['materialUsages'].append(extra)
            seed['payables'][0]['usageIds'].append(extra['id'])
    if invoice_kind:
        invoice = {'id': INVOICE, 'invoiceId': INVOICE, 'invoiceType': 'input',
            'type': '進項', 'invoiceNumber': 'ZZ00000001', 'number': 'ZZ00000001',
            'invoiceDate': DATE, 'date': DATE, 'vendorId': VENDOR, 'party': VENDOR,
            'sourceType': 'payable', 'sourceId': PAYABLE, 'payableId': PAYABLE,
            'sourceNo': 'AP-SYN-K38-001', 'taxMode': '未稅',
            'netAmount': 1000, 'taxAmount': 50, 'grossAmount': 1050,
            'amount': 1000, 'tax': 50, 'total': 1050, 'status': 'issued',
            'createdAt': STAMP, 'updatedAt': STAMP}
        if invoice_kind == 'legacy':
            for key in ('sourceType', 'sourceId', 'payableId', 'vendorId'):
                invoice.pop(key, None)
        elif invoice_kind in ('pending', 'void'):
            invoice.update(status=invoice_kind, number='', invoiceNumber='')
        elif invoice_kind == 'included':
            invoice.update(taxMode='含稅', netAmount=952, amount=952,
                           taxAmount=48, tax=48, grossAmount=1000, total=1000)
        seed['invoices'] = [invoice]
    return seed


def boot(context, server, report, name, seed=None):
    base.restrict(context, server, report, name)
    page = base.open_page(context, server)
    seed = seed_data() if seed is None else seed
    report.check(name + ': fresh owned profile receives synthetic seed',
                 page.evaluate('x => __k28Seed(x)', seed) is True)
    page.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
    invoke(page, report, name, 'load')
    invoke(page, report, name, 'saveCustomer',
           {'name': CUSTOMER, 'note': 'SYN K38 normalization'}, CUSTOMER)
    report.check(name + ': public state equals durable synthetic snapshot',
                 base.public(page) == base.raw(page)['idb']['main'])
    return page


def invoice_save(page, report, name, payable_id, tax_mode='未稅', amount=1000):
    return invoke(page, report, name, 'saveInvoice', {
        'invoiceType': 'input', 'sourceId': payable_id, 'status': 'issued',
        'invoiceNumber': 'ZZ00000002', 'invoiceDate': DATE,
        'taxMode': tax_mode, 'amount': amount, 'note': 'SYN K38 only'})


def rejected_unchanged(page, report, name, method, args, reason):
    before, public = base.raw(page), base.public(page)
    result = base.call(page, method, *args)
    report.check(name + ': ' + method + ' rejects the unsafe source change',
                 result['ok'] is False and reason in result['error']['message'], result)
    report.check(name + ': rejected change preserves complete public state',
                 base.public(page) == public)
    report.check(name + ': rejected change preserves IDB, mirror, journal and tokens',
                 base.raw(page) == before)
    report.save(name + '.json', {'result': result, 'before': before,
                                'after': base.raw(page)})


def durable_commit(page, report, name, before, allowed):
    after = base.raw(page)
    old, current = before['idb']['main'], after['idb']['main']
    report.check(name + ': all unrelated collections are byte-equivalent',
                 all(current.get(key) == value for key, value in old.items()
                     if key not in set(allowed) | {'meta', 'audit'}))
    report.check(name + ': exactly one durable revision is created',
                 current['meta']['businessSnapshotRevision']['sequence']
                 == old['meta']['businessSnapshotRevision']['sequence'] + 1)
    report.check(name + ': primary, emergency mirror and public state agree',
                 base.public(page) == current
                 and json.loads(after['local'][base.EMERGENCY]) == current
                 and after['idb'][base.JOURNAL]['phase'] == 'COMMIT_VERIFIED')
    return current


def source_guard_cases(browser, server, report):
    cost_mutations = (
        ('delete', 'deleteProjectCost', None),
        ('unlink', 'saveProjectCost', {'createPayable': False}),
        ('amount', 'saveProjectCost', {'amount': 2000}),
        ('vendor', 'saveProjectCost', {'vendor': OTHER_VENDOR}),
        ('new-vendor', 'saveProjectCost', {'vendor': '', 'payeeName': PREFIX+'NEW-VENDOR'}),
        ('project', 'saveProjectCost', {'project': PROJECT}),
        ('date', 'saveProjectCost', {'date': '2026-06-02'}),
        ('description', 'saveProjectCost', {'description': 'SYN changed source'}),
    )
    for mode, method, changes in cost_mutations:
        name = 'issued-cost-' + mode
        print('RUN', name, flush=True)
        context = browser.new_context(service_workers='block')
        try:
            page = boot(context, server, report, name)
            cost = invoke(page, report, name, 'saveProjectCost', cost_values())
            invoice_save(page, report, name, cost['payableId'])
            args = [cost['id']] if changes is None else [cost_values(**changes), cost['id']]
            rejected_unchanged(page, report, name, method, args, '發票')
            report.case(name)
        finally:
            context.close()
    for kind, method, args in (
        ('material', 'deleteMaterialUsage', [USAGE]),
        ('material', 'saveMaterialUsage', [usage_values(quantity=11), USAGE]),
        ('material', 'saveMaterialUsage', [usage_values(vendor=OTHER_VENDOR), USAGE]),
        ('shared-material', 'deleteMaterialUsage', [USAGE]),
    ):
        name = 'issued-' + kind + '-' + method + '-' + str(len(report.data['cases']))
        print('RUN', name, flush=True)
        context = browser.new_context(service_workers='block')
        try:
            page = boot(context, server, report, name, seed_data(kind))
            invoice_save(page, report, name, PAYABLE)
            rejected_unchanged(page, report, name, method, args, '發票')
            report.case(name)
        finally:
            context.close()


def historical_relation_cases(browser, server, report):
    for kind in ('legacy', 'pending', 'void', 'included', 'invoice-number',
                 'invoice-status', 'bank-only', 'unknown-relation'):
        name = 'preserve-existing-' + kind
        print('RUN', name, flush=True)
        seed = seed_data('cost', invoice_kind=kind if kind in
                         ('legacy', 'pending', 'void', 'included') else None)
        reason = '發票'
        if kind == 'invoice-number':
            seed['payables'][0]['invoiceNo'] = 'ZZ00000003'
        elif kind == 'invoice-status':
            seed['payables'][0]['invoiceStatus'] = 'invoiced'
        elif kind == 'bank-only':
            seed['bankTransactions'].append({'id': PREFIX+'AP-BANK', 'payableId': PAYABLE,
                                             'bankId': BANK, 'amount': 1000,
                                             'type': '支出', 'sourceType': 'payable'})
            reason = '銀行'
        elif kind == 'unknown-relation':
            seed['unrecognizedSourceRows'] = [{'id': PREFIX+'UNKNOWN', 'payableId': PAYABLE}]
            reason = '未識別'
        context = browser.new_context(service_workers='block')
        try:
            page = boot(context, server, report, name, seed)
            preview = invoke(page, report, name, 'payableDeletePreview', PAYABLE)
            report.check(name + ': direct AP preview preserves downstream evidence',
                         preview['allowed'] is False)
            for index, (method, args) in enumerate((
                ('deleteProjectCost', [COST]),
                ('saveProjectCost', [cost_values(amount=2000), COST]),
                ('saveProjectCost', [cost_values(createPayable=False), COST]),
            )):
                rejected_unchanged(page, report, name+'-'+method+'-'+str(index),
                                   method, args, reason)
            report.case(name)
        finally:
            context.close()


def note_only_cases(browser, server, report):
    for kind in ('cost', 'material', 'material-legacy-no-inventory'):
        name = 'invoice-linked-' + kind + '-note-only'
        print('RUN', name, flush=True)
        context = browser.new_context(service_workers='block')
        try:
            seed = seed_data('cost' if kind == 'cost' else 'material', invoice_kind='issued')
            if kind == 'material-legacy-no-inventory':
                seed['materials'][0].update(stock=0, openingStock=0)
                seed['materials'][0].pop('inventoryInitializedAt')
                for key in ('inventoryDeductedAt', 'inventoryQuantity', 'inventoryMaterialId'):
                    seed['materialUsages'][0].pop(key)
            page = boot(context, server, report, name, seed)
            before = base.raw(page)
            method = 'saveProjectCost' if kind == 'cost' else 'saveMaterialUsage'
            identifier = COST if kind == 'cost' else USAGE
            values = cost_values(note='SYN safe note') if kind == 'cost' else usage_values(note='SYN safe note')
            invoke(page, report, name, method, values, identifier)
            collection = 'projectCosts' if kind == 'cost' else 'materialUsages'
            after = durable_commit(page, report, name, before,
                                   [collection, 'payables'] if kind == 'cost' else [collection])
            old_row = before['idb']['main'][collection][0]
            new_row = after[collection][0]
            report.check(name + ': source changes only note and timestamp',
                         new_row['note'] == 'SYN safe note'
                         and {k: v for k, v in new_row.items() if k not in ('note', 'updatedAt')}
                         == {k: v for k, v in old_row.items() if k not in ('note', 'updatedAt')})
            if kind == 'cost':
                old_ap, new_ap = before['idb']['main']['payables'][0], after['payables'][0]
                report.check(name + ': AP money and source fields stay unchanged',
                             new_ap['note'] == 'SYN safe note'
                             and {k: v for k, v in new_ap.items() if k not in ('note', 'updatedAt')}
                             == {k: v for k, v in old_ap.items() if k not in ('note', 'updatedAt')})
            report.save(name+'.json', {'before': before, 'after': base.raw(page)})
            report.case(name)
        finally:
            context.close()


def allowed_controls(browser, server, report):
    for kind in ('cost', 'material'):
        name = 'unpaid-uninvoiced-' + kind + '-control'
        print('RUN', name, flush=True)
        context = browser.new_context(service_workers='block')
        try:
            page = boot(context, server, report, name, seed_data(kind))
            before = base.raw(page)
            if kind == 'cost':
                invoke(page, report, name, 'saveProjectCost', cost_values(amount=2000), COST)
                current = durable_commit(page, report, name, before, ['projectCosts', 'payables'])
                report.check(name + ': ordinary source edit still updates AP',
                             next(x for x in current['payables'] if x['id'] == PAYABLE)['amount'] == 2000)
                before = base.raw(page)
                invoke(page, report, name, 'saveProjectCost', cost_values(amount=2000, createPayable=False), COST)
                current = durable_commit(page, report, name, before, ['projectCosts', 'payables'])
                report.check(name + ': unprotected source can still remove its AP',
                             not any(x['id'] == PAYABLE for x in current['payables']))
                before = base.raw(page)
                invoke(page, report, name, 'deleteProjectCost', COST)
                current = durable_commit(page, report, name, before, ['projectCosts'])
                report.check(name + ': unprotected cost can still be deleted',
                             not any(x['id'] == COST for x in current['projectCosts']))
            else:
                invoke(page, report, name, 'saveMaterialUsage', usage_values(quantity=11), USAGE)
                current = durable_commit(page, report, name, before, ['materialUsages', 'materials', 'payables'])
                usage = next(x for x in current['materialUsages'] if x['id'] == USAGE)
                report.check(name + ': ordinary legacy usage edit keeps AP and inventory coherent',
                             next(x for x in current['payables'] if x['id'] == usage['payableId'])['amount'] == 1100
                             and current['materials'][0]['stock'] == 89)
                before = base.raw(page)
                invoke(page, report, name, 'deleteMaterialUsage', USAGE)
                current = durable_commit(page, report, name, before, ['materialUsages', 'materials', 'payables'])
                report.check(name + ': ordinary legacy usage delete restores inventory',
                             current['materials'][0]['stock'] == 100
                             and not any(x['id'] == USAGE for x in current['materialUsages'])
                             and not any(x['id'] == usage['payableId'] for x in current['payables']))
            report.case(name)
        finally:
            context.close()


def paid_and_broken_controls(browser, server, report):
    name = 'paid-source-control'
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    try:
        page = boot(context, server, report, name)
        cost = invoke(page, report, name, 'saveProjectCost', cost_values())
        invoke(page, report, name, 'addPayablePayment',
               {'payableId': cost['payableId'], 'date': DATE, 'amount': 1,
                'bankId': BANK, 'fee': 0, 'feePayer': 'company',
                'idempotencyKey': PREFIX + 'PAID-CONTROL'})
        for index, (method, args) in enumerate((
            ('deleteProjectCost', [cost['id']]),
            ('saveProjectCost', [cost_values(createPayable=False), cost['id']]),
            ('saveProjectCost', [cost_values(amount=2000), cost['id']]),
        )):
            rejected_unchanged(page, report, name+'-'+method+'-'+str(index), method, args, '付款')
        report.case(name)
    finally:
        context.close()
    for kind in ('cost', 'material'):
        name = 'missing-linked-ap-' + kind
        print('RUN', name, flush=True)
        seed = seed_data(kind)
        seed['payables'] = []
        context = browser.new_context(service_workers='block')
        try:
            page = boot(context, server, report, name, seed)
            method = 'deleteProjectCost' if kind == 'cost' else 'deleteMaterialUsage'
            rejected_unchanged(page, report, name, method, [COST if kind == 'cost' else USAGE], '關聯不完整')
            report.case(name)
        finally:
            context.close()


def assignment_control(browser, server, report):
    name = 'legacy-material-reassignment-skips-invoiced-ap'
    print('RUN', name, flush=True)
    seed = seed_data('material', invoice_kind='issued')
    second_ap = deepcopy(seed['payables'][0])
    second_ap.update(id=PAYABLE+'-EDITABLE', payableNo='AP-SYN-K38-002',
                     sourceId=USAGE+'-EDITABLE', usageIds=[USAGE+'-EDITABLE'], amount=400)
    seed['payables'].append(second_ap)
    second_usage = deepcopy(seed['materialUsages'][0])
    second_usage.update(id=USAGE+'-EDITABLE', payableId=second_ap['id'], quantity=4,
                        inventoryQuantity=4, amount=400)
    seed['materialUsages'].append(second_usage)
    seed['materials'][0]['stock'] = 86
    context = browser.new_context(service_workers='block')
    try:
        page = boot(context, server, report, name, seed)
        before = base.raw(page)
        old_protected = next(x for x in before['idb']['main']['payables'] if x['id'] == PAYABLE)
        invoke(page, report, name, 'saveMaterialUsage', usage_values(quantity=5), second_usage['id'])
        current = durable_commit(page, report, name, before, ['materialUsages', 'materials', 'payables'])
        report.check(name + ': invoiced same-vendor AP stays byte-equivalent',
                     next(x for x in current['payables'] if x['id'] == PAYABLE) == old_protected)
        edited = next(x for x in current['materialUsages'] if x['id'] == second_usage['id'])
        report.check(name + ': editable usage does not join invoiced AP',
                     edited['payableId'] != PAYABLE
                     and next(x for x in current['payables'] if x['id'] == edited['payableId'])['amount'] == 500)
        report.check(name + ': protected usage and invoice remain byte-equivalent',
                     current['invoices'] == before['idb']['main']['invoices']
                     and next(x for x in current['materialUsages'] if x['id'] == USAGE)
                     == next(x for x in before['idb']['main']['materialUsages'] if x['id'] == USAGE))
        report.case(name)
    finally:
        context.close()


def source_ownership_cases(browser, server, report):
    modes = ('shared-cost', 'cost-material', 'cost-inventory', 'material-cost',
             'material-unlisted-direct', 'material-missing-usage', 'material-source-only')
    for mode in modes:
        name = 'source-ownership-' + mode
        print('RUN', name, flush=True)
        cost_mode = mode in ('shared-cost', 'cost-material', 'cost-inventory')
        seed = seed_data('cost' if cost_mode else 'shared-material' if mode == 'material-unlisted-direct' else 'material')
        if mode == 'shared-cost':
            extra = deepcopy(seed['projectCosts'][0])
            extra['id'] = COST+'-SECOND'
            seed['projectCosts'].append(extra)
        elif mode == 'cost-material':
            seed['materialUsages'] = seed_data('material')['materialUsages']
            seed['materials'] = seed_data('material')['materials']
        elif mode == 'cost-inventory':
            seed['inventoryReceipts'] = [{'id': PREFIX+'RECEIPT', 'date': DATE,
                'material': MATERIAL, 'quantity': 10, 'unitPrice': 100,
                'amount': 1000, 'payableId': PAYABLE, 'accountingMode': 'purchase-receipt'}]
        elif mode == 'material-cost':
            seed['projectCosts'] = seed_data('cost')['projectCosts']
        elif mode == 'material-unlisted-direct':
            seed['payables'][0]['usageIds'] = [USAGE]
        elif mode == 'material-missing-usage':
            seed['payables'][0]['usageIds'].append(USAGE+'-MISSING')
        elif mode == 'material-source-only':
            seed['materialUsages'][0].pop('payableId')
            seed['payables'][0].pop('usageIds')
        context = browser.new_context(service_workers='block')
        try:
            page = boot(context, server, report, name, seed)
            method = 'deleteProjectCost' if cost_mode else 'deleteMaterialUsage'
            rejected_unchanged(page, report, name, method, [COST if cost_mode else USAGE], '關聯')
            report.case(name)
        finally:
            context.close()
    name = 'valid-grouped-material-removal-control'
    print('RUN', name, flush=True)
    context = browser.new_context(service_workers='block')
    try:
        page = boot(context, server, report, name, seed_data('shared-material'))
        before = base.raw(page)
        invoke(page, report, name, 'deleteMaterialUsage', USAGE)
        current = durable_commit(page, report, name, before, ['materialUsages', 'materials', 'payables'])
        ap = next(x for x in current['payables'] if x['id'] == PAYABLE)
        report.check(name + ': remaining grouped source keeps AP and correct stock',
                     ap['amount'] == 400 and ap['usageIds'] == [USAGE+'-SECOND']
                     and current['materials'][0]['stock'] == 96
                     and current['materialUsages'][0]['payableId'] == PAYABLE)
        report.case(name)
    finally:
        context.close()


def tax_projection_cases(browser, server, report):
    for tax_mode in ('含稅', '未稅'):
        name = 'saved-input-' + ('inclusive' if tax_mode == '含稅' else 'exclusive')
        print('RUN', name, flush=True)
        context = browser.new_context(service_workers='block')
        try:
            page = boot(context, server, report, name)
            payable = invoke(page, report, name, 'savePayable',
                {'date': DATE, 'vendorId': VENDOR, 'projectId': NEW_PROJECT,
                 'amount': 1000, 'category': '材料', 'item': 'SYN K38 tax source'})
            before_save = base.raw(page)
            invoice = invoice_save(page, report, name, payable['id'], tax_mode)
            current = durable_commit(page, report, name, before_save, ['invoices'])
            before_read = base.raw(page)
            for round_no in range(3):
                rows = invoke(page, report, name, 'invoiceRows')
                linked = [x for x in rows if x.get('sourceType') == 'payable'
                          and x.get('sourceId') == payable['id']]
                report.check(name + ': exactly one issued row and no virtual duplicate round '+str(round_no),
                             len(linked) == 1 and linked[0]['id'] == invoice['id']
                             and linked[0]['status'] == 'issued' and not linked[0].get('virtual'))
                expected = (952, 48, 1000) if tax_mode == '含稅' else (1000, 50, 1050)
                report.check(name + ': saved and displayed tax amounts are unchanged',
                             tuple(linked[0][k] for k in ('netAmount', 'taxAmount', 'grossAmount')) == expected
                             and next(x for x in current['invoices'] if x['id'] == invoice['id']) == invoice)
            report.check(name + ': projection is read-only in every durable layer',
                         base.raw(page) == before_read and base.public(page) == current)
            page.reload(wait_until='load')
            page.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
            invoke(page, report, name, 'load')
            rows = invoke(page, report, name, 'invoiceRows')
            linked = [x for x in rows if x.get('sourceType') == 'payable'
                      and x.get('sourceId') == payable['id']]
            report.check(name + ': reload retains exact invoice link without repair writes',
                         len(linked) == 1 and linked[0]['id'] == invoice['id']
                         and not linked[0].get('virtual') and base.raw(page) == before_read)
            report.save(name+'.json', {'saved': invoice, 'projection': linked, 'durable': before_read})
            report.case(name)
        finally:
            context.close()


def projection_integrity_cases(browser, server, report):
    for mode in ('legacy-net-inclusive', 'legacy-gross-only', 'legacy-direct-net-inclusive',
                 'modern-net-inclusive', 'wrong-amount', 'wrong-vendor', 'vendor-id-conflict',
                 'wrong-number', 'non-ap-number-conflict', 'inconsistent-gross', 'conflicting-ids',
                 'missing-modern-source', 'ambiguous-legacy'):
        name = 'invoice-integrity-' + mode
        print('RUN', name, flush=True)
        seed = seed_data('cost', invoice_kind='included')
        invoice = seed['invoices'][0]
        expected_link = mode in ('legacy-net-inclusive', 'legacy-direct-net-inclusive', 'modern-net-inclusive')
        if mode in ('legacy-net-inclusive', 'legacy-gross-only', 'ambiguous-legacy'):
            for key in ('sourceType', 'sourceId', 'payableId', 'vendorId'):
                invoice.pop(key, None)
        if mode in ('legacy-net-inclusive', 'legacy-direct-net-inclusive', 'modern-net-inclusive', 'ambiguous-legacy'):
            invoice.update(netAmount=1000, amount=1000, taxAmount=50, tax=50, grossAmount=1050, total=1050)
        if mode == 'legacy-direct-net-inclusive':
            invoice.pop('sourceType')
        if mode == 'wrong-amount':
            invoice.update(netAmount=1905, amount=1905, taxAmount=95, tax=95, grossAmount=2000, total=2000)
        elif mode == 'wrong-vendor':
            invoice.update(party=OTHER_VENDOR, vendorId=OTHER_VENDOR)
        elif mode == 'vendor-id-conflict':
            invoice['vendorId'] = OTHER_VENDOR
        elif mode == 'wrong-number':
            invoice['sourceNo'] = 'AP-SYN-K38-OTHER'
        elif mode == 'non-ap-number-conflict':
            invoice['sourceNo'] = 'SYN unrelated reference'
        elif mode == 'inconsistent-gross':
            invoice.update(taxAmount=95, tax=95)
        elif mode == 'conflicting-ids':
            invoice['payableId'] = PAYABLE+'-OTHER'
        elif mode == 'missing-modern-source':
            invoice.update(sourceId=PAYABLE+'-MISSING', payableId=PAYABLE+'-MISSING')
        elif mode == 'ambiguous-legacy':
            other = deepcopy(seed['payables'][0])
            other.update(id=PAYABLE+'-DUPLICATE', sourceId=COST+'-OTHER')
            seed['payables'].append(other)
        context = browser.new_context(service_workers='block')
        try:
            page = boot(context, server, report, name, seed)
            before, public = base.raw(page), base.public(page)
            rows = invoke(page, report, name, 'invoiceRows')
            actual = next(x for x in rows if x['id'] == INVOICE)
            report.check(name + ': exact valid relationship or fail-closed legacy classification',
                         (actual['sourceType'] == 'payable' and actual['sourceId'] == PAYABLE)
                         if expected_link else (actual['sourceType'] == 'legacy_invoice' and actual['sourceId'] == ''), actual)
            report.check(name + ': existing invoice and all business state remain byte-equivalent',
                         base.raw(page) == before and base.public(page) == public)
            if expected_link:
                preview = invoke(page, report, name, 'payableDeletePreview', PAYABLE)
                report.check(name + ': inferred legacy invoice also protects source mutation',
                             preview['invoiceRecordCount'] == 1)
                rejected_unchanged(page, report, name, 'deleteProjectCost', [COST], '發票')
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
                source_guard_cases(browser, server, report)
                historical_relation_cases(browser, server, report)
                note_only_cases(browser, server, report)
                allowed_controls(browser, server, report)
                paid_and_broken_controls(browser, server, report)
                assignment_control(browser, server, report)
                source_ownership_cases(browser, server, report)
                tax_projection_cases(browser, server, report)
                projection_integrity_cases(browser, server, report)
            finally:
                browser.close()
        report.check('all network requests remained inside owned loopback', not report.data['externalRequests'])
        report.check('no uncaught page errors', not report.data['pageErrors'])
        report.data['status'] = 'PASS'
    except Exception:
        report.data['status'] = 'FAIL'
        report.data['failures'].append(traceback.format_exc())
    finally:
        report.flush()
    print(json.dumps({'status': report.data['status'], 'passCount': report.data['passCount'],
                      'failCount': report.data['failCount'], 'caseCount': len(report.data['cases'])}, ensure_ascii=False))
    return 0 if report.data['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
