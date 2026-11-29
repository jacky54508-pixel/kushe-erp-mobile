"""Wholly synthetic K33 UI sources layered on the frozen public K30 fixture.

No production URL, backup, account, or persisted user data is read. Historical
K30 invoices, receipts, bank entries and salary rows remain immutable witnesses.
"""
from copy import deepcopy
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k30-tests'))
from k30_fixture import (HTML as ORIGINAL_HTML, fixture as historical_fixture,
                         CUSTOMER, BANK, IDS, ARS, STAMP)

PREFIX = 'SYN-K33-UI-'
KINDS = ('unplanned', 'conditions_pending', 'claimable', 'upcoming', 'scheduled', 'settled', 'invalid')
SOURCE = {kind: PREFIX + kind.upper() for kind in KINDS}
AR = {kind: value + '-AR' for kind, value in SOURCE.items()}
INVALID_DUPLICATE = AR['invalid'] + '-DUPLICATE'
NOTE = 'SYN-K33 虛構驗收條件：簽收單與保固約定\n<確認內容> & "原樣保留"'
ESCAPED_NOTE = 'SYN-K33 <svg onload="window.__k33Injected=true"></svg> 僅為虛構文字'


def fixture():
    state = historical_fixture('standard')
    state['meta'].update(k33Synthetic=True)
    state['meta'].pop('retentionClaimPlans', None)
    template_bill = next(row for row in state['billings'] if row['id'] == IDS[2])
    template_ar = next(row for row in state['receivables'] if row['id'] == ARS[2])
    bank = next(row for row in state['banks'] if row['id'] == BANK)
    for index, kind in enumerate(KINDS):
        billing_id, receivable_id = SOURCE[kind], AR[kind]
        project_id = billing_id + '-PROJECT'
        project_name = 'SYN-K33 虛構案場 ' + kind + ' ／長名稱版面核對'
        retention = 700 + 100 * index
        received = retention if kind == 'settled' else 0
        # Months deliberately differ from the current AR selection: retention
        # reminders must not omit an old source merely because its bill is old.
        source_date = '2024-03-05' if kind == 'unplanned' else '2026-01-15'
        state['projects'].append({'id': project_id, 'name': project_name,
                                  'customer': CUSTOMER, 'status': '進行中'})
        bill, ar = deepcopy(template_bill), deepcopy(template_ar)
        for row in (bill, ar):
            row.update(date=source_date, project=project_id, projectName=project_name,
                       retention=retention, retentionAmount=retention,
                       retentionReceived=received, remainingRetention=retention - received,
                       retentionStatus='collected' if received else 'claimable' if kind == 'unplanned' else 'holding',
                       note='SYN-K33 fictional source only; preserve original business bytes')
        bill.update(id=billing_id, number=billing_id + '-NO', receivableId=receivable_id,
                    total=bill['grossTotal'] - retention)
        bill['lines'][0].update(id=billing_id + '-LINE', item='SYN-K33 虛構施作項目', itemName='SYN-K33 虛構施作項目')
        ar.update(id=receivable_id, billingId=billing_id, sourceNo=bill['number'],
                  amount=bill['grossTotal'] - retention, received=0, legacyReceived=0,
                  legacyRetentionReceived=0)
        state['billings'].append(bill)
        state['receivables'].append(ar)
        if received:
            rid, txid = billing_id + '-RETENTION-HISTORY', billing_id + '-BANK-HISTORY'
            state['retentionReceipts'].append({
                'id': rid, 'retentionReceiptId': rid, 'receivableId': receivable_id,
                'billingId': billing_id, 'projectId': project_id, 'customerId': CUSTOMER,
                'date': '2026-02-02', 'amount': received, 'fee': 0, 'feePayer': 'company',
                'netAmount': received, 'bankId': BANK, 'bankAccountId': BANK,
                'bankTransactionId': txid, 'paymentMethod': '銀行轉帳',
                'note': 'SYN-K33 fully settled fictional historical receipt',
                'createdAt': STAMP, 'updatedAt': STAMP,
            })
            state['bankTransactions'].append({
                'id': txid, 'bankId': BANK, 'bankAccountId': BANK,
                'sourceType': 'retention_receipt', 'sourceId': rid, 'retentionReceiptId': rid,
                'receivableId': receivable_id, 'billingId': billing_id, 'sourceNo': bill['number'],
                'date': '2026-02-02', 'type': '收入', 'direction': 'in', 'amount': received,
                'actualCredit': received, 'netAmount': received, 'receiptAmount': received,
                'fee': 0, 'feePayer': 'company', 'createdAt': STAMP, 'updatedAt': STAMP,
            })
            bank['income'] += received
            bank['balance'] += received
        if kind == 'invalid':
            duplicate = deepcopy(ar)
            duplicate['id'] = INVALID_DUPLICATE
            state['receivables'].append(duplicate)
    return state


def html(root):
    """Use the candidate's actual dashboard markup with the proven seed guard."""
    source = (root / 'index.html').read_text(encoding='utf-8')
    match = re.search(r'<main\b[^>]*\bid="dashboard"[^>]*>.*?</main>', source, re.S)
    if not match:
        raise AssertionError('actual dashboard markup is missing from candidate index.html')
    dashboard = match.group(0)
    controls = ('<div hidden><select id="dashboardMonth"></select>'
                '<span id="notificationCount"></span><span id="noticeTotal"></span>'
                '<div id="notificationItems"></div></div>')
    return ORIGINAL_HTML.replace('</main>', '</main>' + controls + dashboard, 1)
