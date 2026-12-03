"""Owned synthetic list witnesses, added before the immutable read-only snapshot.

No backup, remote record or signed-in ERP profile is read. Original K35/K30
fixtures remain byte-identical. Signed amounts exercise formatting, not posting.
"""
from copy import deepcopy

LONG_CUSTOMER = '合成大中華中央商務建築工程管理股份有限公司第三期整合規劃部門'
LONG_PROJECT = '合成中央商務住宅整合建築工程第三期東側公共設施與外牆修繕－ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
QUOTE_IDS = {
    'draft': 'SYN-K40-Q-DRAFT',
    'sent': 'SYN-K40-Q-SENT',
    'confirmed': 'SYN-K40-Q-CONFIRMED',
    'used': 'SYN-K40-Q-USED',
    'void': 'SYN-K40-Q-VOID',
    'negative': 'SYN-K40-Q-NEGATIVE',
    'sparse': 'SYN-K40-Q-SPARSE',
    'last': 'SYN-K40-Q-LAST',
}
QUOTE_NUMBERS = {key:'Q-K40-'+key.upper() for key in QUOTE_IDS}
QUOTE_NUMBERS['sent'] = 'Q-K40-LONG-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-20261018'
EXPECTED_ACTIONS = {
    QUOTE_IDS['draft']: ['delete', 'edit', 'view'],
    QUOTE_IDS['sent']: ['delete', 'edit', 'view'],
    QUOTE_IDS['confirmed']: ['unconfirm', 'view'],
    QUOTE_IDS['used']: ['revise', 'view'],
    QUOTE_IDS['void']: ['view'],
    QUOTE_IDS['negative']: ['delete', 'edit', 'view'],
    QUOTE_IDS['sparse']: ['delete', 'edit', 'view'],
    QUOTE_IDS['last']: ['delete', 'edit', 'view'],
}


def extend_fixture(original):
    state = deepcopy(original)
    state['meta']['k40Synthetic'] = True
    customer = deepcopy(state['customers'][0])
    customer.update(id='SYN-K40-LONG-CUSTOMER', name=LONG_CUSTOMER)
    state['customers'].append(customer)
    project = deepcopy(state['projects'][0])
    project.update(id='SYN-K40-LONG-PROJECT', name=LONG_PROJECT,
                   customer=customer['id'], customerName=customer['name'])
    state['projects'].append(project)
    standard = state['quotations'][0]
    specs = [
        ('draft', '草稿', 'actual', 120000, 6000, 126000, '2026-10-19'),
        ('sent', '已送出', 'mixed', 1111111101, 123456789, 1234567890, '2026-10-18'),
        ('confirmed', '已確認', 'lump_sum', 500000, 25000, 525000, '2026-10-17'),
        ('used', '已確認', 'mixed', 220000, 11000, 231000, '2026-10-16'),
        ('void', '作廢', 'actual', 42000, 2100, 44100, '2026-10-15'),
        ('negative', '草稿', 'mixed', -1111111101, -123456789, -1234567890, '2026-10-14'),
        ('sparse', '草稿', 'lump_sum', 0, 0, 0, '2026-10-13'),
        ('last', '草稿', 'lump_sum', 70000, 3500, 73500, '2026-10-01'),
    ]
    for key, status, pricing, amount, tax, total, date in specs:
        q = deepcopy(standard)
        qid = QUOTE_IDS[key]
        number = QUOTE_NUMBERS[key]
        q.update(id=qid, number=number, date=date, status=status, pricingMode=pricing,
                 amount=amount, tax=tax, total=total, lumpSumTotal=amount,
                 dueDate='' if key == 'sparse' else '2026-11-30',
                 publicNote='SYN-K40 合成報價，僅供隔離列表驗收；不建立正式業務資料。',
                 internalNote='SYN-K40 synthetic only')
        q['lines'] = [dict(id=qid+'-LINE-A', house='A1', item='合成外牆修繕',
                          unit='式', qty=1, price=amount, subtotal=amount,
                          amount=amount, pricingType='actual' if pricing != 'lump_sum' else 'lump_sum',
                          lumpSumAmount=amount, note='唯讀測試')]
        if pricing == 'mixed':
            q['lines'].append(dict(id=qid+'-LINE-B', house='B2', item='合成總價附項',
                                   unit='式', qty=1, price=0, subtotal=0, amount=0,
                                   pricingType='lump_sum', lumpSumAmount=0, note=''))
        if key == 'sent':
            q.update(customer=customer['id'], customerName=LONG_CUSTOMER,
                     project=project['id'], projectName=LONG_PROJECT,
                     number=QUOTE_NUMBERS[key])
        if key == 'sparse':
            q.update(customer='', customerName='', project='', projectName='',
                     dueDate='', publicNote='', internalNote='', lines=[])
        state['quotations'].append(q)
    # Existing actual Store quotationUsage must recognize one confirmed quote
    # as used. This relation is synthetic and established before Store loading.
    state['billings'][0]['quotationId'] = QUOTE_IDS['used']
    material = deepcopy(state['materials'][0])
    material.update(id='SYN-K40-MATERIAL-UNINITIALIZED', name='合成尚未設定期初材料',
                    code='K40-EMPTY-STOCK', openingStock=0, openingQuantity=0,
                    inventoryInitialized=False, note='只驗證既有設定期初操作仍保留')
    state['materials'].append(material)
    for suffix, status in [('ACTIVE', '在職'), ('INACTIVE', '離職')]:
        employee = deepcopy(state['employees'][0])
        employee.update(id='SYN-K40-EMPLOYEE-'+suffix, name='合成未使用員工 '+suffix,
                        status=status, phone='04-0000-0040', role='合成驗收',
                        startDate='2026-10-01')
        state['employees'].append(employee)
    return state
