#!/usr/bin/env python3
"""Focused G01 quantity invariants against the real, isolated ERP Store.

Every case gets an empty Chromium profile and synthetic K28 fixture. The only
served application is the supplied source tree on owned loopback; non-loopback
traffic is blocked. This runner never opens a production page or service.

Baseline defects are failures, not expected passes. Checks continue within each
case and the next case starts even after an exception. UI cancellation is outside
this writer-only runner and must be checked separately through the real form.
"""
from __future__ import annotations

import argparse
from copy import deepcopy
from decimal import Decimal, InvalidOperation
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import traceback

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
ACCEPTED_MAIN = 'e9f27066efd6df27e4e48f485a8706ef08dd186c'
TARGET = 'SYN-G01-MATERIAL'
CONTROL = 'SYN-G01-FROZEN-MATERIAL'
SECOND = 'SYN-G01-SECOND-MATERIAL'
UNINITIALIZED = 'SYN-G01-UNINITIALIZED-MATERIAL'
LEGACY_USAGE = 'SYN-G01-LEGACY-USAGE'
VENDOR = 'SYN-G01-VENDOR'
STAMP = '2026-06-01T00:00:00.000Z'
DATE = '2026-06-01'
UNIT_PRICE = 1000


def stable(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'))


def same(left, right):
    return stable(left) == stable(right)


def sha(value):
    return hashlib.sha256(value).hexdigest()


def exact_quantity(value, expected):
    try:
        actual = Decimal(str(value))
        return actual.is_finite() and actual == Decimal(expected)
    except (InvalidOperation, ValueError, TypeError):
        return False


class Report:
    def __init__(self, output, phase):
        self.output = output
        output.mkdir(parents=True, exist_ok=True)
        self.current = None
        self.data = {
            'schema': 'kushe-g01-real-store-precision-v1', 'status': 'RUNNING',
            'phase': phase, 'acceptedMain': ACCEPTED_MAIN,
            'productionDataTouched': False, 'storeMethodsReplaced': False,
            'historicalTestsModified': False, 'uiTested': False,
            'checks': [], 'cases': [], 'failures': [],
            'externalRequests': [], 'pageErrors': [],
            'limitations': [
                'Actual Store transactions, reload and durable storage are tested with synthetic records only.',
                'This runner does not exercise real forms or cancellation; the UI uses its own stock comparison and requires a separate focused check.',
                'Expected quantities are decimal constants. No epsilon, display rounding or negative-stock allowance is used to turn a precision defect into PASS.',
                'New receipt AP amounts use an integer unit price of 1000. Tax, invoice and payment semantics are not changed or designed here.',
            ],
        }

    def save(self, name, value):
        path = self.output / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')
        return name

    def check(self, name, condition, details=None):
        row = {'name': name, 'passed': bool(condition)}
        if self.current:
            row['case'] = self.current['name']
        if details is not None:
            row['details'] = details
        self.data['checks'].append(row)
        if not condition:
            self.data['failures'].append(row)
        return bool(condition)

    def require(self, name, condition, details=None):
        if not self.check(name, condition, details):
            raise RuntimeError(name)

    def flush(self):
        self.data['passCount'] = sum(c['passed'] for c in self.data['checks'])
        self.data['failCount'] = sum(not c['passed'] for c in self.data['checks'])
        self.save('RESULT.json', self.data)


def seed_fixture(base, opening, name=''):
    seed = deepcopy(base.fixture())
    seed['meta']['g01Synthetic'] = True
    seed.setdefault('vendors', []).append({'id': VENDOR, 'name': '小數材料廠商（合成）'})
    seed.setdefault('materials', []).extend([
        {'id': TARGET, 'name': '小數庫存材料（合成）', 'vendor': VENDOR,
         'vendorName': '小數材料廠商（合成）', 'unit': '包', 'unitPrice': UNIT_PRICE,
         'stock': float(Decimal(opening)), 'openingStock': float(Decimal(opening)),
         'inventoryInitializedAt': STAMP, 'inventoryUpdatedAt': STAMP,
         'createdAt': STAMP, 'updatedAt': STAMP, 'note': 'SYN-G01 only'},
        {'id': CONTROL, 'name': '不得改變的對照材料（合成）', 'vendor': VENDOR,
         'vendorName': '小數材料廠商（合成）', 'unit': '包', 'unitPrice': 200,
         'stock': 11, 'openingStock': 11, 'inventoryInitializedAt': STAMP,
         'inventoryUpdatedAt': STAMP, 'createdAt': STAMP, 'updatedAt': STAMP},
    ])
    if name in {'cross-material-edit', 'historical-tail-not-rewritten'}:
        second = deepcopy(seed['materials'][-2])
        second.update(id=SECOND, name='第二筆小數材料（合成）', stock=0.5, openingStock=0.5)
        seed['materials'].append(second)
    if name == 'raw-quantity-roundtrip':
        unopened = deepcopy(seed['materials'][-2])
        unopened.update(id=UNINITIALIZED, name='未設定期初材料（合成）', stock=0, openingStock=0)
        unopened.pop('inventoryInitializedAt')
        unopened.pop('inventoryUpdatedAt')
        seed['materials'].append(unopened)
    if name in {'legacy-undeducted-delete', 'historical-tail-not-rewritten'}:
        legacy = {
            'id': LEGACY_USAGE, 'date': DATE, 'employee': base.EMPLOYEE,
            'employeeName': base.EMPLOYEE, 'project': base.NEW_PROJECT,
            'projectName': base.NEW_PROJECT, 'material': TARGET,
            'materialName': '小數庫存材料（合成）', 'vendor': VENDOR,
            'vendorName': '小數材料廠商（合成）', 'quantity': 0.1,
            'unitPrice': UNIT_PRICE, 'amount': 100, 'unit': '包', 'payableId': '',
            'createdAt': STAMP, 'updatedAt': STAMP, 'note': 'SYN-G01 historical fixture',
        }
        if name == 'historical-tail-not-rewritten':
            next(m for m in seed['materials'] if m['id'] == TARGET)['openingStock'] = 0.3
            legacy.update(inventoryDeductedAt=STAMP, inventoryQuantity=0.1,
                          inventoryMaterialId=TARGET, accountingMode='inventory-cost-only')
        seed['materialUsages'].append(legacy)
    return seed


class Case:
    def __init__(self, base, page, report, name, opening, allow_receipts=False):
        self.base, self.page, self.report = base, page, report
        self.name, self.opening = name, opening
        self.allow_receipts = allow_receipts
        self.mutable_stock_ids = ({SECOND} if name == 'historical-tail-not-rewritten'
                                  else {TARGET, SECOND} if name == 'cross-material-edit' else {TARGET})
        self.allowed_deleted_usage_ids = {LEGACY_USAGE} if name == 'legacy-undeducted-delete' else set()
        self.step = 0
        self.baseline = self.snapshot()
        report.save(name + '/baseline.json', self.baseline)
        self.stock('initial stock', opening)

    def snapshot(self):
        return {
            'durable': self.base.raw(self.page), 'public': self.base.public(self.page),
            'webStorage': self.page.evaluate('''() => ({
                local: Object.fromEntries(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])),
                session: Object.fromEntries(Object.keys(sessionStorage).sort().map(k => [k, sessionStorage.getItem(k)]))
            })'''),
        }

    def material(self, snapshot=None, material_id=TARGET):
        state = (snapshot or self.snapshot())['public']
        matches = [x for x in state['materials'] if x['id'] == material_id]
        if len(matches) != 1:
            raise RuntimeError('Synthetic target material is no longer unique')
        return matches[0]

    def stock(self, label, expected, material_id=TARGET):
        snap = self.snapshot()
        value = self.material(snap, material_id)['stock']
        self.report.check(label + ' equals the exact decimal quantity', exact_quantity(value, expected),
                          {'actual': value, 'expectedDecimal': expected})
        self.report.check(label + ' is nonnegative', Decimal(str(value)) >= 0)
        self.consistency(label, snap)

    def consistency(self, label, snap):
        raw = snap['durable']
        self.report.check(label + ' primary and public state agree', same(raw['idb']['main'], snap['public']))
        mirror = raw['local'].get(self.base.EMERGENCY)
        self.report.check(label + ' emergency mirror and primary agree',
                          bool(mirror) and same(json.loads(mirror), raw['idb']['main']))
        self.report.check(label + ' latest transaction is verified',
                          raw['idb'].get(self.base.JOURNAL, {}).get('phase') == 'COMMIT_VERIFIED')

    def frozen(self, label, snap):
        initial, current = self.baseline['public'], snap['public']
        allowed = {'materials', 'materialUsages'}
        if self.allow_receipts:
            allowed |= {'inventoryReceipts', 'payables'}
        changed = []
        for key, original in initial.items():
            if key in {'meta', 'audit'}:
                continue
            if key not in allowed:
                if not same(original, current.get(key)):
                    changed.append(key)
                continue
            # Only named scenario material stock/timestamps may change. The old
            # undeducted usage may disappear, but cannot be otherwise rewritten.
            for old in original:
                matches = [x for x in current.get(key, []) if x.get('id') == old.get('id')]
                if key == 'materialUsages' and old.get('id') in self.allowed_deleted_usage_ids and not matches:
                    continue
                if len(matches) != 1:
                    changed.append(key + ':' + str(old.get('id')))
                    continue
                new = matches[0]
                if key == 'materials' and old.get('id') in self.mutable_stock_ids:
                    skip = {'stock', 'updatedAt', 'inventoryUpdatedAt'}
                    old, new = ({k: v for k, v in obj.items() if k not in skip} for obj in (old, new))
                if not same(old, new):
                    changed.append(key + ':' + str(old.get('id')))
            if key == 'materials' and len(current.get(key, [])) != len(original):
                changed.append('materials: unexpected record count')
        self.report.check(label + ' every unrelated original record stays frozen', not changed, changed)

    def usage(self, quantity, material_id=TARGET):
        return {'date': DATE, 'employee': self.base.EMPLOYEE,
                'project': self.base.NEW_PROJECT, 'material': material_id, 'vendor': VENDOR,
                'quantity': quantity, 'unitPrice': UNIT_PRICE, 'note': 'SYN-G01 controlled usage'}

    def write(self, label, method, *args, reject=False, insufficient_stock=True,
              expected_error_code=None, expected_error_text=None):
        self.step += 1
        before = self.snapshot()
        result = self.base.call(self.page, method, *args)
        after = self.snapshot()
        filename = self.report.save(self.name + '/' + str(self.step).zfill(2) + '-' + label + '.json',
                                    {'method': method, 'arguments': args, 'expectedReject': reject,
                                     'result': result, 'before': before, 'after': after})
        self.report.current['operations'].append({'label': label, 'method': method,
                                                  'ok': result.get('ok') is True, 'evidence': filename})
        self.report.check(label + (' rejects the request' if reject else ' commits successfully'),
                          result.get('ok') is (not reject), result if result.get('ok') is not (not reject) else None)
        if reject or not result.get('ok'):
            self.report.check(label + ' rejection preserves all storage and public state', same(before, after))
            if reject and insufficient_stock:
                self.report.check(label + ' rejection identifies insufficient stock',
                                  '庫存不足' in result.get('error', {}).get('message', ''), result)
            elif reject:
                self.report.check(label + ' rejection provides a readable validation reason',
                                  bool(result.get('error', {}).get('message', '').strip()), result)
            if reject and expected_error_code:
                self.report.check(label + ' rejection identifies the expected validation category',
                                  result.get('error', {}).get('code') == expected_error_code, result)
            if reject and expected_error_text:
                self.report.check(label + ' rejection identifies the original replay guard',
                                  expected_error_text in result.get('error', {}).get('message', ''), result)
        if result.get('ok') and not reject:
            old_revision = before['durable']['idb']['main']['meta']['businessSnapshotRevision']['sequence']
            new_revision = after['durable']['idb']['main']['meta']['businessSnapshotRevision']['sequence']
            self.report.check(label + ' creates exactly one committed revision', new_revision == old_revision + 1,
                              {'before': old_revision, 'after': new_revision})
        self.consistency(label, after)
        self.frozen(label, after)
        return result.get('result') if result.get('ok') else None

    def replay(self, label, method, *args):
        self.step += 1
        before = self.snapshot()
        result = self.base.call(self.page, method, *args)
        after = self.snapshot()
        filename = self.report.save(self.name + '/' + str(self.step).zfill(2) + '-' + label + '.json',
                                    {'method': method, 'arguments': args, 'expectedIdempotentReplay': True,
                                     'result': result, 'before': before, 'after': after})
        self.report.current['operations'].append({'label': label, 'method': method,
                                                  'ok': result.get('ok') is True, 'evidence': filename})
        self.report.check(label + ' returns successfully through the actual writer', result.get('ok') is True, result)
        self.report.check(label + ' preserves complete raw and public state without a new revision', same(before, after))
        self.consistency(label, after)
        self.frozen(label, after)
        return result.get('result') if result.get('ok') else None

    def reload(self, label):
        before = self.snapshot()
        self.page.reload(wait_until='load')
        self.page.add_script_tag(url=self.page.url.rsplit('/', 1)[0] + '/assets/js/erp-store.js')
        answer = self.base.call(self.page, 'load')
        self.report.require(label + ' real Store reload succeeds', answer.get('ok'), answer)
        after = self.snapshot()
        self.report.check(label + ' reload preserves the complete prior snapshot', same(before, after))
        self.consistency(label, after)
        self.frozen(label, after)
        self.report.save(self.name + '/' + label + '.json', {'before': before, 'after': after})


def sequential_usage(case):
    case.write('first-usage-010', 'saveMaterialUsage', case.usage('0.10'))
    case.stock('after first usage', '0.20')
    case.reload('reload-after-first-usage')
    case.write('second-usage-020', 'saveMaterialUsage', case.usage('0.20'))
    case.stock('after consuming the full 0.30', '0.00')


def receipt_addition(case):
    for token, quantity, expected in [('first', '0.10', '0.10'), ('second', '0.20', '0.30')]:
        case.write(token + '-receipt', 'addInventoryReceipt',
                   {'material': TARGET, 'quantity': quantity, 'unitPrice': UNIT_PRICE,
                    'date': DATE, 'idempotencyKey': 'SYN-G01-RECEIPT-' + token, 'note': 'SYN-G01 only'})
        case.stock('stock after ' + token + ' receipt', expected)
    state = case.snapshot()['public']
    receipts = [x for x in state.get('inventoryReceipts', []) if x.get('material') == TARGET]
    payables = [x for x in state.get('payables', []) if x.get('sourceType') == 'inventory-receipt'
                and x.get('sourceId') in {r['id'] for r in receipts}]
    case.report.check('two receipts create exactly two separate AP records', len(receipts) == len(payables) == 2)
    case.report.check('receipt/AP amounts and source identities remain exact',
        sorted(x['amount'] for x in payables) == [100, 200]
        and all(len([p for p in payables if p['id'] == r['payableId'] and p['sourceId'] == r['id']
                     and p['amount'] == r['amount'] and p['paid'] == 0]) == 1 for r in receipts))
    case.reload('reload-after-receipts')
    case.write('consume-all-receipts', 'saveMaterialUsage', case.usage('0.30'))
    case.stock('after consuming exactly both receipts', '0.00')
    final = case.snapshot()['public']
    case.report.check('using stock leaves purchase AP and receipt records untouched',
                      same(state.get('payables'), final.get('payables'))
                      and same(state.get('inventoryReceipts'), final.get('inventoryReceipts')))


def same_material_edit(case):
    first = case.write('initial-usage-010', 'saveMaterialUsage', case.usage('0.10'))
    case.report.require('first usage exposes its actual ID', bool(first and first.get('id')))
    case.write('reject-edit-031', 'saveMaterialUsage', case.usage('0.31'), first['id'], reject=True)
    edited = case.write('edit-same-material-to-020', 'saveMaterialUsage', case.usage('0.20'), first['id'])
    case.report.check('edit retains the original usage identity', bool(edited) and edited['id'] == first['id'])
    case.stock('stock after editing 0.10 to 0.20', '0.10')
    case.reload('reload-after-edit')
    case.write('consume-remaining-010', 'saveMaterialUsage', case.usage('0.10'))
    case.stock('stock after edited usage and remaining use', '0.00')


def delete_restores(case):
    first = case.write('usage-to-delete', 'saveMaterialUsage', case.usage('0.10'))
    case.report.require('deletable usage exposes its actual ID', bool(first and first.get('id')))
    case.reload('reload-before-delete')
    case.write('delete-usage', 'deleteMaterialUsage', first['id'])
    case.stock('deleted 0.10 is restored to the original 0.30', '0.30')
    case.report.check('deleted usage is absent', all(x['id'] != first['id'] for x in case.snapshot()['public']['materialUsages']))


def over_issue(case):
    case.write('reject-031-from-030', 'saveMaterialUsage', case.usage('0.31'), reject=True)
    case.stock('rejected over-issue leaves stock at 0.30', '0.30')


def integer_control(case):
    case.write('integer-usage-1', 'saveMaterialUsage', case.usage('1'))
    case.stock('integer remaining stock', '2')
    case.write('integer-usage-2', 'saveMaterialUsage', case.usage('2'))
    case.stock('integer exact exhaustion', '0')


def three_decimal_usage(case):
    case.write('first-usage-0001', 'saveMaterialUsage', case.usage('0.001'))
    case.stock('three-decimal quantity remains after first use', '0.002')
    case.reload('reload-between-three-decimal-uses')
    case.write('second-usage-0002', 'saveMaterialUsage', case.usage('0.002'))
    case.stock('three-decimal quantity is exhausted exactly', '0')


def three_decimal_receipts(case):
    for token, quantity, expected in [('first', '0.001', '0.001'), ('second', '0.002', '0.003')]:
        receipt = case.write(token + '-three-decimal-receipt', 'addInventoryReceipt',
                            {'material': TARGET, 'quantity': quantity, 'unitPrice': UNIT_PRICE,
                             'date': DATE, 'idempotencyKey': 'SYN-G01-THREE-' + token})
        case.report.check(token + ' receipt retains the full three-decimal quantity',
                          bool(receipt) and exact_quantity(receipt.get('quantity'), quantity))
        case.stock(token + ' three-decimal receipt stock', expected)
    case.write('consume-three-decimal-receipts', 'saveMaterialUsage', case.usage('0.003'))
    case.stock('three-decimal receipts are exhausted exactly', '0')


def cross_material_edit(case):
    first = case.write('initial-first-material-usage', 'saveMaterialUsage', case.usage('0.10'))
    case.report.require('cross-material edit has an actual original ID', bool(first and first.get('id')))
    case.stock('first material after original use', '0.20')
    case.stock('second material before editing', '0.50', SECOND)
    case.write('reject-cross-material-overissue', 'saveMaterialUsage',
               case.usage('0.51', SECOND), first['id'], reject=True)
    edited = case.write('move-usage-to-second-material', 'saveMaterialUsage',
                        case.usage('0.20', SECOND), first['id'])
    case.report.check('cross-material edit keeps identity and records the new inventory source',
                      bool(edited) and edited.get('id') == first['id']
                      and edited.get('material') == SECOND
                      and edited.get('inventoryMaterialId') == SECOND
                      and exact_quantity(edited.get('inventoryQuantity'), '0.20'))
    case.stock('cross-material edit returns the original exact quantity', '0.30')
    case.stock('cross-material edit deducts only the new exact quantity', '0.30', SECOND)
    case.reload('reload-after-cross-material-edit')
    case.write('delete-cross-material-usage', 'deleteMaterialUsage', first['id'])
    case.stock('deleting edited usage leaves original material restored once', '0.30')
    case.stock('deleting edited usage returns quantity to the current material', '0.50', SECOND)


def legacy_undeducted_delete(case):
    before = case.snapshot()['public']
    legacy = next(x for x in before['materialUsages'] if x['id'] == LEGACY_USAGE)
    case.report.require('legacy control has never deducted inventory', not legacy.get('inventoryDeductedAt'))
    case.write('delete-legacy-undeducted-usage', 'deleteMaterialUsage', LEGACY_USAGE)
    after = case.snapshot()['public']
    case.report.check('legacy undeducted deletion leaves every material field unchanged',
                      same(before['materials'], after['materials']))
    case.report.check('legacy undeducted usage is removed without rewriting other usage records',
                      same([x for x in before['materialUsages'] if x['id'] != LEGACY_USAGE],
                           after['materialUsages']))
    case.stock('legacy deletion never adds unconsumed stock', '0.30')


def historical_tail_not_rewritten(case):
    original = deepcopy(case.material())
    case.write('reject-rounding-up-a-stored-historical-tail', 'saveMaterialUsage',
               case.usage('0.20'), reject=True)
    case.write('use-only-another-material', 'saveMaterialUsage', case.usage('0.10', SECOND))
    case.stock('unrelated material quantity is calculated exactly', '0.40', SECOND)
    case.stock('historical tail remains exactly as previously stored', '0.19999999999999998')
    case.report.check('another material write does not normalize any historical material field',
                      same(original, case.material()))
    case.reload('reload-retains-historical-tail')
    case.report.check('reload does not normalize any historical material field', same(original, case.material()))


def tiny_true_overissue(case):
    requested, available = Decimal('0.10000000000000002'), Decimal('0.1')
    case.report.require('tiny excess is a strictly positive exact decimal quantity', requested > available)
    case.write('reject-real-tiny-excess', 'saveMaterialUsage', case.usage(str(requested)), reject=True)
    case.stock('tiny true overissue preserves exact stock', '0.1')
    case.write('consume-exact-available-after-rejection', 'saveMaterialUsage', case.usage('0.1'))
    case.stock('a true boundary quantity still succeeds', '0')


def huge_stock_fraction_rejected(case):
    for operation, method, values in [
        ('reject-unrepresentable-fractional-deduction', 'saveMaterialUsage', case.usage('0.1')),
        ('reject-unrepresentable-fractional-addition', 'addInventoryReceipt',
         {'material': TARGET, 'quantity': '0.1', 'unitPrice': UNIT_PRICE,
          'date': DATE, 'idempotencyKey': 'SYN-G01-HUGE-RECEIPT'}),
    ]:
        case.write(operation, method, values, reject=True, insufficient_stock=False,
                   expected_error_code='INVENTORY_QUANTITY_PRECISION')
        case.stock(operation + ' keeps the full prior stock', '9007199254740990')


def raw_quantity_roundtrip(case):
    raw = '0.10000000000000001'
    case.report.require('raw quantity witness loses information through Number-compatible float',
                        Decimal(raw) != Decimal(str(float(raw))))
    case.write('reject-lossy-usage-input', 'saveMaterialUsage', case.usage(raw),
               reject=True, insufficient_stock=False, expected_error_code='INVENTORY_QUANTITY_PRECISION')
    case.write('reject-lossy-receipt-input', 'addInventoryReceipt',
               {'material': TARGET, 'quantity': raw, 'unitPrice': UNIT_PRICE,
                'date': DATE, 'idempotencyKey': 'SYN-G01-LOSSY-RECEIPT'},
               reject=True, insufficient_stock=False, expected_error_code='INVENTORY_QUANTITY_PRECISION')
    case.write('reject-lossy-opening-input', 'setMaterialOpeningStock', UNINITIALIZED, raw,
               reject=True, insufficient_stock=False, expected_error_code='INVENTORY_QUANTITY_PRECISION')
    common = {'vendor': VENDOR, 'unit': '包', 'unitPrice': UNIT_PRICE}
    case.write('reject-lossy-new-material-opening', 'saveMaterial',
               {**common, 'name': 'SYN-G01-LOSSY-OPENING', 'inventoryMode': 'opening', 'openingStock': raw},
               reject=True, insufficient_stock=False, expected_error_code='INVENTORY_QUANTITY_PRECISION')
    case.write('reject-lossy-new-material-purchase', 'saveMaterial',
               {**common, 'name': 'SYN-G01-LOSSY-PURCHASE', 'inventoryMode': 'purchase',
                'openingStock': '0', 'purchaseQuantity': raw, 'purchaseDate': DATE,
                'idempotencyKey': 'SYN-G01-LOSSY-PURCHASE'}, reject=True, insufficient_stock=False,
               expected_error_code='INVENTORY_QUANTITY_PRECISION')
    case.stock('all lossy quantity entry points preserve the original stock', '0.30')


def canonical_equivalent_inputs(case):
    for index, raw in enumerate(['.1000', '1e-1']):
        values = {'material': TARGET, 'quantity': raw, 'unitPrice': UNIT_PRICE,
                  'date': DATE, 'idempotencyKey': 'SYN-G01-CANONICAL-' + str(index)}
        receipt = case.write('canonical-receipt-' + str(index), 'addInventoryReceipt', values)
        case.report.check('equivalent receipt input ' + raw + ' retains exact numeric value',
                          bool(receipt) and exact_quantity(receipt.get('quantity'), '0.1'))
        case.stock('stock after equivalent receipt ' + raw, '0.1' if index == 0 else '0.2')
        if index == 0:
            replay = case.replay('equivalent-quantity-idempotent-replay', 'addInventoryReceipt',
                                 {**values, 'quantity': '1e-1'})
            case.report.check('equivalent replay returns the same complete receipt and payable identity',
                              bool(receipt) and bool(replay) and same(receipt, replay)
                              and bool(receipt.get('id')) and bool(receipt.get('payableId')))
            state = case.snapshot()['public']
            same_key = [r for r in state['inventoryReceipts'] if r.get('idempotencyKey') == values['idempotencyKey']]
            linked = [p for p in state['payables'] if receipt and
                      (p.get('id') == receipt.get('payableId') or p.get('sourceId') == receipt.get('id'))]
            case.report.check('equivalent replay retains exactly one receipt and one matching payable',
                              len(same_key) == len(linked) == 1 and bool(receipt)
                              and same_key[0].get('id') == receipt.get('id')
                              and linked[0].get('id') == receipt.get('payableId')
                              and linked[0].get('sourceId') == receipt.get('id'))
            case.write('reject-changed-quantity-with-same-key', 'addInventoryReceipt',
                       {**values, 'quantity': '0.2'}, reject=True, insufficient_stock=False,
                       expected_error_text='入庫重送內容或應付關聯不同')
            case.stock('both replays leave stock at the original single receipt quantity', '0.1')
    for index, raw in enumerate(['.1000', '1e-1']):
        usage = case.write('canonical-usage-' + str(index), 'saveMaterialUsage', case.usage(raw))
        case.report.check('equivalent usage input ' + raw + ' retains exact numeric value',
                          bool(usage) and exact_quantity(usage.get('quantity'), '0.1')
                          and exact_quantity(usage.get('inventoryQuantity'), '0.1'))
        case.stock('stock after equivalent usage ' + raw, '0.1' if index == 0 else '0')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, default=ROOT)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--phase', choices=['baseline', 'candidate'], default='baseline')
    parser.add_argument('--chromium-executable')
    args = parser.parse_args()
    source = args.source.resolve()
    sys.path.insert(0, str(source / '.p41-k28-tests'))
    import k28_browser_store as base
    from playwright.sync_api import sync_playwright

    report = Report(args.output.resolve(), args.phase)
    source_files = ['assets/js/erp-store.js', 'assets/js/materials.js', 'assets/js/projects.js',
                    '.p41-k28-tests/k28_browser_store.py', '.p41-k28-tests/k28_fixture.py']
    report.data['sourceSha256'] = {p: sha((source / p).read_bytes()) for p in source_files}
    report.data['source'] = str(source)
    try:
        report.data['sourceCommit'] = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=source, text=True).strip()
    except (OSError, subprocess.CalledProcessError):
        report.data['sourceCommit'] = None
    scenarios = [
        ('sequential-decimal-usage', '0.30', False, sequential_usage),
        ('fractional-purchase-receipts', '0.00', True, receipt_addition),
        ('same-material-edit', '0.30', False, same_material_edit),
        ('delete-usage-restores-stock', '0.30', False, delete_restores),
        ('over-issue-rejected', '0.30', False, over_issue),
        ('integer-control', '3', False, integer_control),
        ('three-decimal-usage', '0.003', False, three_decimal_usage),
        ('three-decimal-receipts', '0', True, three_decimal_receipts),
        ('cross-material-edit', '0.30', False, cross_material_edit),
        ('legacy-undeducted-delete', '0.30', False, legacy_undeducted_delete),
        ('historical-tail-not-rewritten', '0.19999999999999998', False, historical_tail_not_rewritten),
        ('tiny-true-overissue', '0.1', False, tiny_true_overissue),
        ('huge-stock-fraction-rejected', '9007199254740990', False, huge_stock_fraction_rejected),
        ('raw-quantity-roundtrip', '0.30', False, raw_quantity_roundtrip),
        ('canonical-equivalent-inputs', '0', True, canonical_equivalent_inputs),
    ]
    try:
        with base.Server((source / 'assets/js/erp-store.js').read_bytes(), source) as server, sync_playwright() as p:
            launch = {'headless': True}
            if args.chromium_executable:
                launch['executable_path'] = args.chromium_executable
            browser = p.chromium.launch(**launch)
            report.data['browserVersion'] = browser.version
            for name, opening, receipts, scenario in scenarios:
                row = {'name': name, 'status': 'RUNNING', 'operations': [], 'openingDecimal': opening}
                report.data['cases'].append(row)
                report.current = row
                start = len(report.data['checks'])
                context = browser.new_context(locale='zh-TW', timezone_id='Asia/Taipei', service_workers='block')
                try:
                    base.restrict(context, server, report, name)
                    page = base.open_page(context, server)
                    seed = seed_fixture(base, opening, name)
                    report.require('owned empty profile accepts only synthetic seed',
                                   page.evaluate('x => __k28Seed(x)', seed) is True)
                    seeded = base.raw(page)
                    report.save(name + '/seeded-before-load.json', seeded)
                    page.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
                    loaded = base.call(page, 'load')
                    report.require('actual Store loads the synthetic fixture', loaded.get('ok'), loaded)
                    normalized = base.call(page, 'saveCustomer', {'name': base.CUSTOMER, 'note': 'SYN-G01 baseline'}, base.CUSTOMER)
                    report.require('synthetic baseline normalization succeeds', normalized.get('ok'), normalized)
                    case = Case(base, page, report, name, opening, receipts)
                    if name == 'historical-tail-not-rewritten':
                        before_material = next(m for m in seeded['idb']['main']['materials'] if m['id'] == TARGET)
                        report.check('first Store load and unrelated setup preserve the historical tail record',
                                     same(before_material, case.material()))
                    scenario(case)
                    case.reload('final-reload')
                    final = case.snapshot()
                    case.frozen('final state', final)
                    report.save(name + '/final.json', final)
                    row['completed'] = True
                except Exception:
                    row['exception'] = traceback.format_exc()
                    row['completed'] = False
                    report.check('case completes without a setup or runtime exception', False, row['exception'])
                finally:
                    context.close()
                    own = report.data['checks'][start:]
                    row.update(passCount=sum(c['passed'] for c in own), failCount=sum(not c['passed'] for c in own))
                    row['status'] = 'PASS' if row['completed'] and not row['failCount'] else 'FAIL'
                    report.save(name + '/case-result.json', {**row, 'checks': own})
                    report.flush()
                    report.current = None
            browser.close()
    except Exception:
        report.data['exception'] = traceback.format_exc()
        report.check('isolated browser execution completes', False, report.data['exception'])
    report.check('all six original and nine boundary scenarios were attempted', len(report.data['cases']) == len(scenarios))
    report.check('no outside requests were permitted or attempted', not report.data['externalRequests'], report.data['externalRequests'])
    report.check('no browser page errors occurred', not report.data['pageErrors'], report.data['pageErrors'])
    report.data['status'] = 'PASS' if report.data['checks'] and all(c['passed'] for c in report.data['checks']) else 'FAIL'
    report.flush()
    print(json.dumps({k: report.data[k] for k in ['status', 'phase', 'passCount', 'failCount']}, ensure_ascii=False))
    return 0 if report.data['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
