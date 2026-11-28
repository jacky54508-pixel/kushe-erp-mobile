"""K31 reuses only the public-safe K30 fixture, never any user backup."""
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k30-tests'))
from k30_fixture import (HTML, PREFIX, DATE, IDS, ARS, FIELDS, ORIGINALS,
    REDUCTIONS, CUSTOMER, GROUP_SETUP, allowance_input, reversal_input,
    output_invoice, fixture as k30_fixture)

PUBLIC_NOTE = 'SYN-K31-PUBLIC <img src=x onerror="window.__k31Injected=1"> & 客戶核對'
PRIVATE_NOTE = 'SYN-K31-PRIVATE-INTERNAL-AGREEMENT-DO-NOT-PRINT'
EFFECTIVE = [{key: original[key] - reduction[key] for key in FIELDS}
    for original, reduction in zip(ORIGINALS, REDUCTIONS)]


def fixture(kind='standard'):
    state = k30_fixture('standard' if kind in ('mixed-invoices', 'fractional') else kind)
    if kind == 'fractional':
        bill = next(row for row in state['billings'] if row['id'] == IDS[0])
        original = bill['lines'][0]
        bill['lines'] = [{**original, 'id': original['id'] + '-1', 'qty': 0.5, 'price': 99999.2,
            'subtotal': 49999.6, 'amount': 49999.6},
            {**original, 'id': original['id'] + '-2', 'item': 'SYN-K31-FRACTIONAL-SECOND',
            'itemName': 'SYN-K31-FRACTIONAL-SECOND', 'qty': 0.5, 'price': 100000.6,
            'subtotal': 50000.3, 'amount': 50000.3}]
    if kind == 'mixed-invoices':
        bill = next(row for row in state['billings'] if row['id'] == IDS[1])
        bill.update(invoiceStatus='invoiced', invoiceNo='SYN-K31-PRIVATE-ISSUED-B', invoiceDate='2026-10-18')
        next(row for row in state['receivables'] if row['id'] == ARS[1]).update(invoiceStatus='invoiced', invoiceNo=bill['invoiceNo'])
        state['invoices'] = [output_invoice(bill) if row['id'] == bill['id'] + '-INVOICE' else row for row in state['invoices']]
    for bill in state['billings']:
        if bill.get('id') in IDS:
            bill['publicNote'] = PUBLIC_NOTE
            bill['note'] = PRIVATE_NOTE
    return state


if __name__ == '__main__':
    import json
    print(json.dumps({'states': {kind: fixture(kind) for kind in ('standard', 'issued', 'legacy-consumers', 'fractional')},
        'ids': IDS, 'originals': ORIGINALS, 'reductions': REDUCTIONS,
        'effective': EFFECTIVE, 'inputs': [allowance_input(index=i) for i in range(3)]}, ensure_ascii=False))
