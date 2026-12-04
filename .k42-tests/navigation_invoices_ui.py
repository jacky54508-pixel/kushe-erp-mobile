#!/usr/bin/env python3
"""K42 exact document navigation and invoice lookup, actual app/Store on loopback.

The existing K35 harness supplies only synthetic auth/cloud preconditions. All
tested search, routes, module projections and persistent Store remain real.
Fixture writes finish before raw snapshots; every observed operation is read-only.
"""
import argparse
from copy import deepcopy
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import traceback

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k35-tests'))
import interface_acceptance as app
sys.path.insert(0, str(ROOT / '.material-precision-tests'))
from ui_precision import ALL_STORAGE
from playwright.sync_api import sync_playwright

RELEASE = '3459e4bb97138743f6b35935d4c9fba8c0040f7a'
SHARED = 'SYN-K42-SHARED-NO'
UNSAFE = 'SYN-K42-MARKUP <img src=x onerror="window.__k42Injected=1">'
BASE_BUILD = app.build_fixture


def build_fixture(base):
    data = BASE_BUILD(base)
    for tag, number, amount, date in [('A', SHARED, 2000, '2026-08-10'),
                                      ('B', SHARED, 3000, '2026-09-09'),
                                      ('MARKUP', UNSAFE, 4000, '2026-10-05')]:
        bid = 'SYN-K42-BILL-' + tag
        aid = 'SYN-K42-AR-' + tag
        invoice = 'QA' + {'A': '12345678', 'B': '87654321', 'MARKUP': '11223344'}[tag]
        bill = deepcopy(data['billings'][1])
        bill.update(id=bid, number=number, date=date, customerName='搜尋測試客戶 ' + tag,
                    projectName='搜尋測試案場 ' + tag, amount=amount, preTaxAmount=amount,
                    tax=amount // 20, taxAmount=amount // 20, grossTotal=amount * 105 // 100,
                    taxIncludedAmount=amount * 105 // 100, total=amount * 105 // 100,
                    retention=0, retentionAmount=0, retentionRate=0, retentionEnabled=False,
                    retentionReceived=0, remainingRetention=0, retentionStatus='no_retention',
                    receivableId=aid, status='未收', invoiceStatus='invoiced', hasInvoice=True,
                    invoiceNo=invoice, invoiceDate=date, note='唯讀搜尋來源 ' + tag + ' ' + UNSAFE,
                    lines=[dict(id=bid+'-LINE', house=tag, item='唯一施工來源 ' + tag,
                                unit='式', qty=1, price=amount, subtotal=amount,
                                sourceRefs=[], pricingType='actual')])
        ar = deepcopy(data['receivables'][1])
        ar.update(id=aid, billingId=bid, sourceNo=number, date=date,
                  customerName=bill['customerName'], projectName=bill['projectName'],
                  amount=bill['total'], received=0, legacyReceived=0,
                  untaxedAmount=amount, preTaxAmount=amount, tax=bill['tax'],
                  taxAmount=bill['tax'], taxIncludedAmount=bill['grossTotal'], grossTotal=bill['grossTotal'],
                  retention=0, retentionAmount=0, retentionRate=0, retentionReceived=0,
                  remainingRetention=0, retentionStatus='no_retention', retentionEnabled=False,
                  status='未收', invoiceStatus='invoiced', invoiceNo=invoice,
                  note='唯一應收來源 ' + tag)
        inv = deepcopy(data['invoices'][0])
        inv.update(id=bid+'-INVOICE', invoiceId=bid+'-INVOICE', sourceId=bid, billingId=bid,
                   sourceNo=number, invoiceNumber=invoice, number=invoice,
                   invoiceDate=date, date=date, customerId=bill['customer'], customer=bill['customer'],
                   projectId=bill['project'], project=bill['project'], projectName=bill['projectName'],
                   customerName=bill['customerName'], netAmount=amount, amount=amount,
                   taxAmount=bill['tax'], tax=bill['tax'], grossAmount=bill['grossTotal'],
                   total=bill['grossTotal'], note='SYN-K42 invoice note ' + tag)
        data['billings'].append(bill)
        data['receivables'].append(ar)
        data['invoices'].append(inv)

    # Preserve canonical numeric IDs when reading pre-existing receipt relations.
    data['receivables'].append(dict(id=424242, sourceNo='SYN-K42-NUMERIC-AR',
        date='2026-06-01', customer='SYN-K30-CUSTOMER', customerName='數字來源測試客戶',
        project='SYN-K30-PROJECT-A', projectName='數字來源測試案場', amount=1500,
        received=500, legacyReceived=0, retention=0, retentionReceived=0,
        taxIncludedAmount=1500, invoiceStatus='no_invoice', note='數字ID收款連結'))
    data['receipts'].append(dict(id='SYN-K42-NUMERIC-RECEIPT', receivableId=424242,
        date='2026-06-02', amount=500, cashAmount=500, settlementAmount=500,
        customerDeductionAmount=0, fee=0, netAmount=500, paymentMethod='銀行轉帳',
        bankAccountId=data['banks'][0]['id'], note='數字關聯原收款紀錄'))

    # Intentionally ambiguous source IDs are isolated synthetic rejection controls.
    # They must never be resolved by selecting the first record or matching its number.
    for kind in ('billings', 'receivables'):
        for tag in ('FIRST', 'SECOND'):
            row = deepcopy(data[kind][-1])
            row['id'] = 'SYN-K42-DUPLICATE-' + kind
            row['number' if kind == 'billings' else 'sourceNo'] = 'SYN-K42-DUPLICATE-' + tag
            row['note'] = 'DUPLICATE-' + tag
            row['customerName'] = '重複 ID 拒絕對照客戶 ' + tag
            row['projectName'] = '重複 ID 拒絕對照案場 ' + tag
            if kind == 'billings':
                row['receivableId'] = ''
            else:
                row['billingId'] = ''
            data[kind].append(row)

    vendor = {'id': 'SYN-K42-VENDOR', 'name': '搜尋測試供應商', 'status': '啟用'}
    data['vendors'].append(vendor)
    for tag, status, number in [('ISSUED', 'issued', 'ZA12345678'), ('PENDING', 'pending', '')]:
        pid = 'SYN-K42-PAYABLE-' + tag
        payable = deepcopy(data['payables'][0])
        payable.update(id=pid, payableNo='AP-SYN-K42-'+tag, sourceNo='AP-SYN-K42-'+tag,
                       vendor=vendor['id'], vendorName=vendor['name'], amount=1000, paid=0,
                       date='2026-10-05', description='搜尋專用採購 ' + tag)
        data['payables'].append(payable)
        data['invoices'].append(dict(id='SYN-K42-INPUT-'+tag, invoiceId='SYN-K42-INPUT-'+tag,
            invoiceType='input', type='進項', sourceType='payable', sourceId=pid, payableId=pid,
            sourceNo=payable['payableNo'], status=status, invoiceNumber=number, number=number,
            invoiceDate='2026-10-05' if status == 'issued' else '',
            date='2026-10-05' if status == 'issued' else '', vendor=vendor['id'], vendorId=vendor['id'],
            vendorName=vendor['name'], project=payable['project'], projectName=payable['projectName'],
            taxMode='未稅', netAmount=1000, amount=1000, taxAmount=50, tax=50,
            grossAmount=1050, total=1050, note='literal [.*] '+UNSAFE if tag == 'ISSUED' else '待開查找'))
    return data


class Report:
    def __init__(self, output, mode):
        self.output = output
        self.qa = output / 'screenshots'
        self.qa.mkdir(parents=True, exist_ok=True)
        self.data = {'schema': 'k42-navigation-invoice-ui-v1', 'status': 'RUNNING',
                     'mode': mode, 'acceptedBase': RELEASE, 'syntheticOnly': True,
                     'productionDataTouched': False, 'realAuthenticationTested': False,
                     'remoteSyncTested': False, 'checks': [], 'failures': [], 'cases': [],
                     'externalRequests': [], 'pageErrors': [], 'storageEvidence': {},
                     'operationStorageEvidence': [], 'commits': 0,
                     'fixtureBoundary': 'Existing K35 actual index/app/modules/Store; synthetic auth/cloud and fixture records only; no business writes after per-profile baseline.'}

    def check(self, name, condition, details=None):
        item = {'name': name, 'passed': bool(condition)}
        if details is not None:
            item['details'] = details
        self.data['checks'].append(item)
        if not condition:
            self.data['failures'].append(item)
            print('FAIL', name, flush=True)
        self.flush()
        return bool(condition)

    def save(self, name, value):
        (self.output / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')

    def flush(self):
        self.data['passCount'] = sum(c['passed'] for c in self.data['checks'])
        self.data['failCount'] = sum(not c['passed'] for c in self.data['checks'])
        self.save('RESULT.json', self.data)


def snapshot(page):
    return {'storage': page.evaluate(ALL_STORAGE), 'public': app.finance.public(page)}


def unchanged(page, before, report, name):
    after = snapshot(page)
    equal = after == before
    path = name + '-storage.json'
    report.save(path, {'before': before, 'after': after, 'equal': equal})
    entry={'case': name, 'equal': equal, 'path': path,
           'beforeDigest': app.digest(before), 'afterDigest': app.digest(after)}
    report.data['operationStorageEvidence'].append(entry)
    if name.endswith('-entire-profile'):
        report.data['storageEvidence'][name.removesuffix('-entire-profile')]=entry
    report.check(name+' complete memory/local/session/IndexedDB snapshot unchanged', equal)


def search(page, term):
    box = page.locator('#globalSearch')
    box.focus()
    box.fill(term)
    page.wait_for_function("()=>document.querySelector('#searchPopover').classList.contains('is-open')")
    return page.locator('#searchPopover [data-search-module]')


def search_result(page, module, target, term):
    search(page, term)
    # Inspect the real rendered IDs. Baseline has no document IDs; still click the
    # existing module result so its actual destination can be observed without timeout.
    nodes = page.locator('#searchPopover [data-search-module="'+module+'"]')
    for i in range(nodes.count()):
        if nodes.nth(i).get_attribute('data-search-target-id') == target:
            return nodes.nth(i), True
    return (nodes.first, False) if nodes.count() else (None, False)


def open_document(page, report, device, module, target, term, witness, scenario):
    name = device+'-'+scenario
    before = snapshot(page)
    origin = page.evaluate('()=>document.body.dataset.route')
    node, exact = search_result(page, module, target, term)
    report.check(name+' result carries exact source ID', exact)
    if node is None:
        report.check(name+' search result exists', False)
        unchanged(page, before, report, name)
        return
    scroll = page.locator('#searchPopover').evaluate('e=>{e.scrollTop=40;return e.scrollTop}')
    node.click()
    page.wait_for_timeout(120)
    detail = page.locator('.k42-search-detail-overlay')
    present = detail.count() == 1
    report.check(name+' opens exactly one read-only document', present)
    if present:
        report.check(name+' dialog belongs to selected module and ID',
                     detail.get_attribute('data-search-detail-kind') == module and
                     detail.get_attribute('data-search-detail-id') == target)
        report.check(name+' displays selected record witness', witness in detail.inner_text())
        geometry = detail.locator('.receipt-history-scroll,.billing-desktop-detail').evaluate_all('''nodes=>nodes.filter(node=>node.getClientRects().length).map(scroller=>{
          const box=scroller.getBoundingClientRect();
          return {noHorizontalScroll:scroller.scrollWidth<=scroller.clientWidth+1,
            cells:[...scroller.querySelectorAll('th,td')].map(cell=>{
              const r=cell.getBoundingClientRect();
              return {text:cell.textContent,left:r.left,right:r.right,
                inside:r.left>=box.left-1&&r.right<=box.right+1,
                uncut:cell.scrollWidth<=cell.clientWidth+1,
                readable:parseFloat(getComputedStyle(cell).fontSize)>=12};})};})''')
        report.check(name+' financial values fit the read-only card without horizontal scrolling',
                     bool(geometry) and all(item['noHorizontalScroll'] and item['cells'] and
                         all(cell['inside'] and cell['uncut'] and cell['readable'] for cell in item['cells'])
                         for item in geometry), geometry)
        report.check(name+' has no form, editable field or business action',
                     detail.locator('form,input,select,textarea,[contenteditable=true]').count() == 0 and
                     detail.locator('button:not([data-close-search-document])').count() == 0)
        report.check(name+' literal markup remains text', detail.locator('img,svg,script').count() == 0 and
                     page.evaluate('()=>window.__k42Injected||0') == 0)
        report.check(name+' focus starts within read-only dialog', detail.evaluate('e=>e.contains(document.activeElement)'))
        report.check(name+' background is inert', page.locator('#appShell').evaluate('e=>e.inert'))
        page.keyboard.press('Shift+Tab')
        report.check(name+' reverse Tab remains inside', detail.evaluate('e=>e.contains(document.activeElement)'))
        page.keyboard.press('Tab')
        report.check(name+' forward Tab remains inside', detail.evaluate('e=>e.contains(document.activeElement)'))
        if scenario.endswith('A'):
            page.screenshot(path=report.qa/(name+'.png'), full_page=True)
        page.keyboard.press('Escape')
        report.check(name+' Escape closes only the read-only dialog', detail.count() == 0)
        restored = page.evaluate('''() => ({route:document.body.dataset.route,
          value:document.querySelector('#globalSearch').value,
          open:document.querySelector('#searchPopover').classList.contains('is-open'),
          scroll:document.querySelector('#searchPopover').scrollTop,
          target:document.activeElement?.dataset.searchTargetId,
          module:document.activeElement?.dataset.searchModule,
          inert:document.querySelector('#appShell').inert})''')
        report.check(name+' restores route, search value, result position and focus',
                     restored['route'] == origin and restored['value'] == term and restored['open'] and
                     restored['target'] == target and restored['module'] == module and
                     abs(restored['scroll']-scroll) <= 1 and not restored['inert'], restored)
    else:
        report.check(name+' never opens receipt or invoice editor',
                     page.locator('#receiptEditorForm,#billingInvoiceEditor,#inputInvoiceForm,#outputInvoiceForm').count() == 0)
    unchanged(page, before, report, name)
    report.data['cases'].append({'name': name, 'detailPresent': present})


def rejection_cases(page, report, device):
    for module in ('billings', 'receivables'):
        for bad in ('SYN-K42-NOT-FOUND', 'SYN-K42-DUPLICATE-'+module):
            name=device+'-'+module+'-'+('missing' if bad.endswith('FOUND') else 'duplicate')
            before=snapshot(page)
            node, _ = search_result(page,module,'SYN-K42-BILL-A' if module=='billings' else 'SYN-K42-AR-A',SHARED)
            if node is None:
                report.check(name+' controllable rendered search result exists',False)
                continue
            # A stale/tampered rendered target exercises real setupSearch -> navigate
            # -> activate; no product function or Store method is replaced.
            node.evaluate('(e,id)=>e.dataset.searchTargetId=id',bad)
            node.click()
            page.wait_for_timeout(120)
            report.check(name+' refuses to show an arbitrary first record',page.locator('.k42-search-detail-overlay').count()==0)
            report.check(name+' explains non-unique or missing target',
                         '找不到唯一對應單據' in page.locator('#toastHost').inner_text())
            unchanged(page,before,report,name)
    # The synthetic auth contract is the only substituted boundary. Restricting it
    # must still be enforced by the actual app search and navigation handlers.
    before=snapshot(page)
    node,_=search_result(page,'billings','SYN-K42-BILL-A',SHARED)
    route=page.evaluate('()=>document.body.dataset.route')
    page.evaluate("()=>{window.__k42CanView=KusheAuthGate.canView;KusheAuthGate.canView=module=>module!=='billings'&&__k42CanView(module)}")
    if node is not None:
        node.click()
        page.wait_for_timeout(80)
    report.check(device+' stale result cannot bypass current module permission',
                 page.evaluate('()=>document.body.dataset.route')==route and page.locator('.k42-search-detail-overlay').count()==0)
    search(page,SHARED)
    report.check(device+' fresh search hides disallowed module results',
                 page.locator('#searchPopover [data-search-module="billings"]').count()==0)
    page.evaluate('()=>{KusheAuthGate.canView=window.__k42CanView;delete window.__k42CanView}')
    unchanged(page,before,report,device+'-permission')


def disposal_cases(page, report, device):
    for kind in ('external-remove','route-deactivate'):
        before=snapshot(page)
        node,_=search_result(page,'billings','SYN-K42-BILL-A',SHARED)
        if node is None:
            report.check(device+'-'+kind+' searchable source exists',False)
            continue
        node.click()
        page.wait_for_timeout(100)
        detail=page.locator('.k42-search-detail-overlay')
        if detail.count():
            if kind=='external-remove':
                detail.evaluate('e=>e.remove()')
            else:
                # Use the real public route API, as hash/popstate and existing KPI
                # navigation may redirect while a read-only detail is open.
                page.evaluate("()=>KushePhase1.navigate('invoices',{instant:true})")
            page.wait_for_timeout(80)
            report.check(device+'-'+kind+' always releases dialog and inert background',
                         detail.count()==0 and not page.locator('#appShell').evaluate('e=>e.inert'))
        else:
            report.check(device+'-'+kind+' read-only detail is available',False)
        unchanged(page,before,report,device+'-'+kind)


def invoice_rows(page):
    return page.locator('.invoice-desktop-table-wrap tbody tr').evaluate_all('''nodes=>nodes.filter(n=>!n.querySelector('.billing-empty')).map(n=>{
      const c=[...n.cells].map(e=>e.textContent.trim());return {type:c[0],number:c[2],party:c[3],source:c[5],status:c[9]};})''')


def invoice_query(page, report, device, value, expected, name):
    before=snapshot(page)
    page.locator('#invoiceQuery').fill(value)
    page.wait_for_timeout(230)
    rows=invoice_rows(page)
    report.check(device+'-'+name+' exact matching invoice sources',
                 sorted(r['source'] for r in rows)==sorted(expected),rows)
    report.check(device+'-'+name+' keeps keyboard focus',page.locator('#invoiceQuery').evaluate('e=>e===document.activeElement'))
    unchanged(page,before,report,device+'-'+name)


def invoices(page, report, device):
    app.navigate(page,device,'invoices')
    page.locator('#invoiceMonth').wait_for()
    exists=page.locator('#invoiceQuery').count()==1
    report.check(device+' invoice text search exists',exists)
    if not exists:
        report.data['cases'].append({'name':device+'-invoice-lookup','available':False})
        report.check(device+' invoice number/customer/vendor/source/note lookup is available',False)
        return
    report.check(device+' invoice query binds real shared IME helper',
                 page.evaluate("()=>KusheSearchInput.isBound(document.querySelector('#invoiceQuery'))"))
    before=snapshot(page)
    kpi=page.locator('#invoicesApp .commission-kpis').inner_text()
    invoice_query(page,report,device,'  za12345678  ',['AP-SYN-K42-ISSUED'],'invoice-number')
    report.check(device+' text lookup leaves month KPI scope unchanged',page.locator('#invoicesApp .commission-kpis').inner_text()==kpi)
    page.locator('#invoiceType').select_option('output')
    report.check(device+' invoice query combines with output/input type',invoice_rows(page)==[])
    page.locator('#invoiceType').select_option('input')
    page.locator('#invoiceStatus').select_option('pending')
    report.check(device+' invoice query combines with invoice status',invoice_rows(page)==[])
    page.locator('#invoiceStatus').select_option('issued')
    report.check(device+' exact issued input result restored',len(invoice_rows(page))==1)
    page.locator('#invoiceMonth').fill('2026-09')
    page.locator('#invoiceMonth').dispatch_event('change')
    report.check(device+' issued invoices still respect selected month',invoice_rows(page)==[])
    page.locator('#invoiceStatus').select_option('pending')
    invoice_query(page,report,device,'AP-SYN-K42-PENDING',['AP-SYN-K42-PENDING'],'pending-source')
    page.locator('#invoiceMonth').fill('2026-10')
    page.locator('#invoiceMonth').dispatch_event('change')
    page.locator('#invoiceStatus').select_option('')
    invoice_query(page,report,device,'搜尋測試供應商',['AP-SYN-K42-PENDING','AP-SYN-K42-ISSUED'],'vendor-name')
    page.locator('#invoiceType').select_option('output')
    invoice_query(page,report,device,'搜尋測試客戶 MARKUP',[UNSAFE],'customer-name')
    page.locator('#invoiceType').select_option('input')
    invoice_query(page,report,device,'[.*]',['AP-SYN-K42-ISSUED'],'literal-query')
    invoice_query(page,report,device,'<img src=x onerror="window.__k42Injected=1">',['AP-SYN-K42-ISSUED'],'literal-markup')
    report.check(device+' query text cannot create HTML or execute content',
                 page.locator('#invoicesApp .invoice-filter-grid img').count()==0 and page.evaluate('()=>window.__k42Injected||0')==0)
    invoice_query(page,report,device,'SYN-K42-NO-MATCH-491',[],'empty-result')
    report.check(device+' empty result explains current filters',
                 '此篩選條件下沒有發票資料。' in page.locator('#invoicesApp').inner_text())
    page.locator('#invoiceStatus').select_option('issued')
    page.locator('#invoiceQueryClear').click()
    report.check(device+' clear affects only search text and returns focus',
                 page.locator('#invoiceQuery').input_value()=='' and
                 page.locator('#invoiceType').input_value()=='input' and
                 page.locator('#invoiceStatus').input_value()=='issued' and
                 page.locator('#invoiceMonth').input_value()=='2026-10' and
                 page.locator('#invoiceQuery').evaluate('e=>e===document.activeElement'))
    report.check(device+' clear restores filtered input invoice',
                 [r['source'] for r in invoice_rows(page)]==['AP-SYN-K42-ISSUED'])
    page.screenshot(path=report.qa/(device+'-invoice-query.png'),full_page=True)
    geometry=app.geometry(page,'#invoicesView')
    report.check(device+' invoice query controls fit viewport',not geometry['overflow'] and geometry['documentWidth']<=geometry['viewport']+1,geometry)
    unchanged(page,before,report,device+'-invoice-all')
    report.data['cases'].append({'name':device+'-invoice-lookup','available':True})


def profile(browser, server, report, device, styles, scripts, body):
    width,height=app.VIEWPORTS[device]
    context=browser.new_context(viewport={'width':width,'height':height},service_workers='block')
    try:
        page=app.seed_and_install(context,server,report,device,styles,scripts,body)
        baseline=snapshot(page)
        page.evaluate("()=>{window.__k42ReadOnlyCommits=0;window.addEventListener('kushe:data-updated',()=>{window.__k42ReadOnlyCommits++})}")
        app.navigate(page,device,'billings')
        page.locator('#billingMonthFilter').wait_for()
        page.locator('#billingMonthFilter').fill('2099-01')
        page.locator('#billingMonthFilter').dispatch_event('change')
        page.locator('#billingReceiptFilter').select_option('已收')
        for tag in ('A','B'):
            open_document(page,report,device,'billings','SYN-K42-BILL-'+tag,SHARED,
                          '唯一施工來源 '+tag,'billing-old-filter-'+tag)
        report.check(device+' document lookup preserves billing month/status filters',
                     page.locator('#billingMonthFilter').input_value()=='2099-01' and
                     page.locator('#billingReceiptFilter').input_value()=='已收')
        app.navigate(page,device,'receivables')
        if device == 'mobile':
            # K42 can run against either the historical or current mobile label.
            settled = page.locator('#receivablesApp .mobile-filter-views').get_by_role('button', name=re.compile(r'^(已收完|已沖銷完)$'))
        else:
            settled = page.locator('#receivablesApp [data-receivable-view="settled"]:visible')
        settled.click()
        for tag in ('A','B'):
            open_document(page,report,device,'receivables','SYN-K42-AR-'+tag,SHARED,
                          '唯一應收來源 '+tag,'receivable-settled-filter-'+tag)
        open_document(page,report,device,'billings','SYN-K42-BILL-MARKUP','SYN-K42-MARKUP',
                      '唯一施工來源 MARKUP','escaped-number')
        open_document(page,report,device,'receivables','424242','SYN-K42-NUMERIC-AR',
                      '2026-06-02','numeric-receipt-source')
        rejection_cases(page,report,device)
        disposal_cases(page,report,device)
        invoices(page,report,device)
        unchanged(page,baseline,report,device+'-entire-profile')
        commits=page.evaluate('()=>window.__k42ReadOnlyCommits')
        report.data['commits']+=commits
        report.check(device+' has zero Store data-update commits after baseline',commits==0,commits)
        report.data['cases'].append({'name':device+'-profile-complete','completed':True})
    finally:
        context.close()


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--source',type=Path,default=ROOT)
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--mode',choices=['baseline','candidate'],default='candidate')
    parser.add_argument('--browser',type=Path)
    args=parser.parse_args()
    source=args.source.resolve()
    report=Report(args.output.resolve(),args.mode)
    app.ROOT=source
    app.build_fixture=build_fixture
    try:
        styles,scripts,body=app.paths_and_dom()
        paths=['index.html','assets/js/erp-store.js',*scripts]
        report.data['sourceSha256']={p:hashlib.sha256((source/p).read_bytes()).hexdigest() for p in paths}
        report.data['headCommit']=subprocess.run(['git','rev-parse','HEAD'],cwd=source,text=True,capture_output=True,check=True).stdout.strip()
        with app.make_server(styles,scripts) as server,sync_playwright() as runtime:
            launch={'headless':True}
            if args.browser:
                launch['executable_path']=str(args.browser)
            browser=runtime.chromium.launch(**launch)
            report.data['browserVersion']=browser.version
            for device in app.VIEWPORTS:
                try:
                    profile(browser,server,report,device,styles,scripts,body)
                except Exception as error:
                    report.data.setdefault('profileExceptions',[]).append({'device':device,'error':str(error),'traceback':traceback.format_exc()})
                    report.check(device+' completes all scoped UI observations without exception',False,str(error))
            browser.close()
        report.check('all browser requests are owned loopback resources',not report.data['externalRequests'],report.data['externalRequests'])
        report.check('actual modules have no uncaught page errors',not report.data['pageErrors'],report.data['pageErrors'])
        observed=(len(report.data['storageEvidence'])==2 and
                  all(entry['equal'] for entry in report.data['storageEvidence'].values()) and
                  not report.data.get('profileExceptions') and not report.data['pageErrors'] and
                  not report.data['externalRequests'] and report.data['commits']==0)
        report.data['status']=('BASELINE_REPRODUCED' if args.mode=='baseline' and observed and report.data['failCount']>0
                               else 'FAIL' if report.data['failures'] else 'PASS')
    except Exception as error:
        report.data['status']='ERROR'
        report.data['exception']={'message':str(error),'traceback':traceback.format_exc()}
    report.flush()
    print(json.dumps({'status':report.data['status'],'passCount':report.data['passCount'],'failCount':report.data['failCount']},ensure_ascii=False))
    return 0 if report.data['status'] in ('PASS','BASELINE_REPRODUCED') else 1


if __name__=='__main__':
    raise SystemExit(main())
