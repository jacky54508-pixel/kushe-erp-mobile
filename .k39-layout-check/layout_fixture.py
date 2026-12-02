"""Additional wholly synthetic layout witnesses, installed before the baseline.

The original K35/K30 fixtures are not edited. One companion invoice-free billing
produces a real project group. The optional boundary fixture also contains long
names and a ten-digit billing whose current balance is paid but retention is due.
"""
from copy import deepcopy

COMPANION_BILL = 'SYN-K39-COMPANION-BILL'
COMPANION_AR = COMPANION_BILL + '-AR'
LARGE_BILL = 'SYN-K39-LARGE-BILL'
LARGE_AR = LARGE_BILL + '-AR'
LONG_PROJECT = '合成中央商務住宅整合建築工程第三期東側公共設施與外牆修繕－ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'


def clone_pair(state, bill_id, number, project, date, gross, retention, paid=0):
    original=next(row for row in state['billings'] if row['id']=='SYN-K30-BILL-C')
    original_ar=next(row for row in state['receivables'] if row['id']=='SYN-K30-BILL-C-AR')
    bill,ar=deepcopy(original),deepcopy(original_ar)
    ar_id=bill_id+'-AR'
    current=gross-retention
    project_row=next(row for row in state['projects'] if row['id']==project)
    common={'project':project,'projectName':project_row['name'],'date':date,
        'preTaxAmount':gross,'tax':0,'taxAmount':0,'grossTotal':gross,'taxIncludedAmount':gross,
        'retention':retention,'retentionAmount':retention,'retentionReceived':0,
        'remainingRetention':retention,'retentionEnabled':retention>0,
        'retentionStatus':'unreceived' if retention else 'no_retention',
        'invoiceStatus':'no_invoice','invoiceNo':'','invoiceDate':''}
    bill.update(common,id=bill_id,number=number,receivableId=ar_id,amount=gross,total=current,
        hasInvoice=False,status='已收款' if paid==current else '未收款',
        sourceItemRefs=[],sourceContractRefs=[],note='SYN-K39 synthetic layout witness')
    bill['lines']=[{'id':bill_id+'-LINE','house':'合成-A1','item':'合成版面驗收工程',
        'itemName':'合成版面驗收工程','unit':'式','qty':1,'price':gross,
        'subtotal':gross,'amount':gross,'taxMode':'未稅'}]
    ar.update(common,id=ar_id,billingId=bill_id,sourceNo=number,amount=current,
        untaxedAmount=gross,received=paid,legacyReceived=0,legacyRetentionReceived=0,
        receivableCheques=[],status='已收' if paid==current else '未收')
    state['billings'].append(bill)
    state['receivables'].append(ar)
    if paid:
        bank_id='SYN-K30-BANK'
        receipt_id=bill_id+'-RECEIPT'
        transaction_id=receipt_id+'-BANK'
        state['receipts'].append({'id':receipt_id,'receivableId':ar_id,'billingId':bill_id,
            'date':date,'amount':paid,'cashAmount':paid,'settlementAmount':paid,
            'deductionAmount':0,'deductions':[],'fee':0,'feePayer':'company','netAmount':paid,
            'collectionType':'bank','bankId':bank_id,'bankAccountId':bank_id,
            'bankTransactionId':transaction_id,'paymentMethod':'銀行轉帳',
            'note':'SYN-K39 synthetic paid-current, pending-retention witness'})
        state['bankTransactions'].append({'id':transaction_id,'bankId':bank_id,
            'bankAccountId':bank_id,'sourceType':'receipt','sourceId':receipt_id,
            'receiptId':receipt_id,'receivableId':ar_id,'billingId':bill_id,'sourceNo':number,
            'date':date,'type':'收入','direction':'in','amount':paid,'actualCredit':paid,
            'netAmount':paid,'receiptAmount':paid,'fee':0,'feePayer':'company'})
        bank=next(row for row in state['banks'] if row['id']==bank_id)
        bank['income']+=paid
        bank['balance']+=paid


def extend_fixture(state, boundary=False):
    state=deepcopy(state)
    state['meta']['k39SyntheticLayout']=True
    state['meta']['k39LayoutBoundary']=boundary
    clone_pair(state,COMPANION_BILL,'SYN-K39-202609-001','SYN-K30-PROJECT-A',
               '2026-09-16',20000,2000)
    if not boundary:
        return state
    state['projects'].append({'id':'SYN-K39-LONG-PROJECT','name':LONG_PROJECT,
        'customer':'SYN-K30-CUSTOMER','customerName':'青禾建設（合成）',
        'status':'進行中','address':'合成測試市中央大道一百二十三號第三期東側公共設施修繕工程',
        'note':'SYN-K39 long-text fixture; not a customer record'})
    gross,retention=1234567890,123456789
    clone_pair(state,LARGE_BILL,'SYN-K39-202610-LARGE-000000000001','SYN-K39-LONG-PROJECT',
               '2026-10-16',gross,retention,paid=gross-retention)
    # Existing IDs and relationships are retained; only pre-seed synthetic
    # display names are extended. No writer is called by this fixture helper.
    state['materials'][-1]['name']='合成超長材料名稱－大型公共工程表面保護與修繕專用材料ABCDEFGHIJKLMNOPQRSTUVWXYZ'
    state['materials'][-1]['model']='合成規格 48mm × 999m／特殊長規格代碼ABCDEFGHIJKLMN0123456789'
    state['employees'][-1]['name']='合成王師傅（中央公共工程機動支援施工組）'
    state['materialUsages'].append({'id':'SYN-K39-MATERIAL-USAGE','date':'2026-10-17',
        'employee':state['employees'][-1]['id'],'employeeName':state['employees'][-1]['name'],
        'project':'SYN-K39-LONG-PROJECT','projectName':LONG_PROJECT,
        'material':state['materials'][-1]['id'],'materialName':state['materials'][-1]['name'],
        'vendor':'SYN-K35-VENDOR','vendorName':'合成建材供應商','unit':'箱',
        'quantity':2,'unitPrice':600,'amount':1200,
        'note':'合成補料長備註：公共設施修繕與保護工程，用於窄螢幕版面驗收。'})
    return state
