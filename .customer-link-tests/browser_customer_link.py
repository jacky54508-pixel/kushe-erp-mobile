#!/usr/bin/env python3
"""Real Store, real UI and print routes on two viewports; synthetic loopback only."""
import argparse
import base64
import json
import os
from pathlib import Path
import subprocess
import sys
import traceback
from urllib.parse import quote

from playwright.sync_api import sync_playwright
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k30-tests'))
sys.path.insert(0, str(ROOT / '.p41-k29-tests'))
from k30_fixture import HTML, GROUP_SETUP, CUSTOMER, IDS
from k30_browser_store import call, raw, public
from pdf_support import Server, Report, restrict, synthetic_assets

OLD = '虛構舊名營造'
NEW = '虛構新名營造股份有限公司'
UI = ['search-input.js','display-sort.js','billing-adjustment-print.js','billing-print.js',
      'billing-bundle-print.js','external-billing-invoice.js','external-billing-invoice-ui.js',
      'billing-allowance-ui.js','billing-groups.js','billing.js','quotations.js','invoices.js','banks.js']
CSS = ['app.css','commissions-scoped.css','receivables-scoped.css','receivable-cheques.css',
       'billing-groups.css','billing-list-k43.css','list-quotations-k40.css','banks-scoped.css']

def fixture():
    return json.loads(subprocess.check_output(['node','-e',
        "process.stdout.write(JSON.stringify(require('./.customer-link-tests/fixture.cjs').seed()))"],
        cwd=ROOT, text=True))

def resources():
    extra = ''.join(f'<section class="view" id="{name}View"><div id="{name}App"></div></section>'
                    for name in ('quotations','invoices','banks'))
    html = HTML.replace('<main class="page-frame">','<div id="appShell"><main class="page-frame">')
    html = html.replace('</main>',extra+'</main></div>').replace('</body>',
        '<script>KusheKpi.attrs=()=>"";</script></body>')
    data = {'/fixture.html':(html.encode(),'text/html; charset=utf-8'),
            '/favicon.ico':(b'','image/x-icon'),
            '/enterprise/index.html':(synthetic_assets(),'text/html; charset=utf-8')}
    for directory, mime in [('assets/js','text/javascript'),('assets/css','text/css')]:
        for path in (ROOT / directory).rglob('*'):
            if path.is_file(): data['/'+path.relative_to(ROOT).as_posix()] = (path.read_bytes(),mime+'; charset=utf-8')
    for name in ('billing-print.html','billing-bundle-print.html','external-billing-print.html'):
        data['/'+name] = ((ROOT/name).read_bytes(),'text/html; charset=utf-8')
    return data

def invoke(page, method, *args):
    result = call(page,method,*args)
    if not result['ok']: raise AssertionError(method+': '+json.dumps(result,ensure_ascii=False))
    return result['result']

def prepare(browser,server,report,device,seed):
    context = browser.new_context(viewport={'width':1440 if device=='desktop' else 390,
        'height':1000 if device=='desktop' else 844},is_mobile=device=='mobile',
        has_touch=device=='mobile',locale='zh-TW',timezone_id='Asia/Taipei',service_workers='block')
    restrict(context,server,report,device)
    context.add_init_script("""(() => {if(/(?:billing-print|billing-bundle-print|external-billing-print)\\.html$/.test(location.pathname)) {
      window.print=()=>{};window.__printWrites=[];
      for(const key of ['setItem','removeItem','clear'])Storage.prototype[key]=function(){__printWrites.push(key);throw Error('SYNTHETIC_PRINT_WRITE');};
      IDBFactory.prototype.open=function(){__printWrites.push('IDB.open');throw Error('SYNTHETIC_PRINT_IDB');};
    }})();""")
    page=context.new_page();page.set_default_timeout(10000)
    page.goto(server.origin+'/fixture.html')
    assert page.evaluate('x=>__k28Seed(x)',seed)
    page.add_script_tag(url=server.origin+'/assets/js/erp-store.js')
    invoke(page,'load')
    # Normalize through the genuine writer before the observation boundary.
    current=next(row for row in public(page)['customers'] if row['id']==CUSTOMER)
    invoke(page,'saveCustomer',{**current,'name':OLD},CUSTOMER)
    for name in CSS:page.add_style_tag(url=server.origin+'/assets/css/'+name)
    page.add_style_tag(content='''.page-frame{margin-left:0!important}.page-frame>.view{display:block!important;padding:18px;min-width:0;max-width:100%}.page-frame>.view[hidden]{display:none!important}*{scroll-behavior:auto!important;animation:none!important;transition:none!important}@media(max-width:620px){.page-frame>.view{padding:12px}}''')
    for name in UI:page.add_script_tag(url=server.origin+'/assets/js/'+name)
    return context,page

def show(page, module, api):
    page.evaluate("""async x=>{for(const s of document.querySelectorAll('.page-frame>.view'))s.hidden=s.id!==x.module+'View';document.body.dataset.route=x.module;await window[x.api].activate()}""",{'module':module,'api':api})

def fill(page, selector, value, event='input'):
    page.locator(selector).fill(value)
    if event!='input':page.locator(selector).dispatch_event(event)
    else:page.wait_for_timeout(250)

def name_check(page,report,device,selector,label):
    text=page.locator(selector).inner_text()
    report.check(device+': '+label+' displays new name',NEW in text,text[:1000])
    report.check(device+': '+label+' no stale customer name',OLD not in text)

def ui_case(browser,server,report,device,seed):
    context,page=prepare(browser,server,report,device,seed)
    try:
        before=public(page)
        current=next(row for row in before['customers'] if row['id']==CUSTOMER)
        invoke(page,'saveCustomer',{**current,'name':NEW},CUSTOMER)
        after=public(page)
        for key in ('billings','receivables','quotations','invoices','receipts','retentionReceipts','bankTransactions','banks','payroll','salaryPayments'):
            report.check(device+': actual rename leaves '+key+' exact',after[key]==before[key])
        durable=raw(page)
        page.evaluate("""()=>{window.__nameWrites=[];for(const m of ['setItem','removeItem','clear'])Storage.prototype[m]=function(){__nameWrites.push('Storage.'+m);throw Error('SYNTHETIC_DISPLAY_WRITE');};for(const m of ['put','add','delete','clear'])IDBObjectStore.prototype[m]=function(){__nameWrites.push('IDB.'+m);throw Error('SYNTHETIC_DISPLAY_WRITE');};}""")
        show(page,'billings','KusheBilling')
        fill(page,'#billingMonthFilter','2026-10','change')
        fill(page,'#billingQueryFilter',NEW)
        billing_list='#billingsApp .mobile-billings' if device=='mobile' else '#billingsApp .billing-list-panel'
        name_check(page,report,device,billing_list,'billing search results')
        report.check(device+': new-name billing search finds original IDs',page.locator('[data-billing-detail="'+IDS[0]+'"]:visible').count()>0)
        page.screenshot(path=str(report.qa/(device+'-billing-new-name.png')),full_page=True)
        if device=='mobile':
            card=page.locator('#billingsApp .mobile-billing-card:has([data-billing-detail="'+IDS[0]+'"])')
            card.scroll_into_view_if_needed()
            card.screenshot(path=str(report.qa/'mobile-billing-card-new-name.png'))
        page.locator('[data-billing-detail="'+IDS[0]+'"]:visible').first.click()
        name_check(page,report,device,'.erp-detail-overlay','billing detail')
        page.evaluate("()=>document.querySelectorAll('.erp-detail-overlay').forEach(x=>x.remove())")
        show(page,'receivables','KusheReceivables')
        receivable_month='#receivablesApp .mobile-filter-common input[type="month"]' if device=='mobile' else '#receivableMonth'
        receivable_query='#receivablesApp .mobile-filter-bar input[type="search"]' if device=='mobile' else '#receivableQuery'
        fill(page,receivable_month,'2026-10','change')
        fill(page,receivable_query,NEW)
        name_check(page,report,device,'#receivablesApp .billing-list-panel','receivables search results')
        show(page,'quotations','KusheQuotations')
        fill(page,'#quoteQuery',NEW)
        name_check(page,report,device,'#quotationsApp','quotation search results')
        report.check(device+': new-name quotation search finds saved quotation',page.locator('[data-quote-view="SYN-CUSTOMER-LINK-QUOTE"]:visible').count()>0)
        page.locator('[data-quote-view="SYN-CUSTOMER-LINK-QUOTE"]:visible').first.click()
        name_check(page,report,device,'#quotationLayer','quotation detail')
        page.evaluate("()=>document.querySelector('#quotationLayer')?.remove()")
        show(page,'invoices','KusheInvoices')
        fill(page,'#invoiceQuery',NEW)
        name_check(page,report,device,'#invoicesApp .invoice-list-panel','output invoice search results')
        show(page,'banks','KusheBanks')
        fill(page,'[data-bank-month-input]','2026-10','change')
        name_check(page,report,device,'#banksApp','bank receipt counterparts')
        page.locator('[data-bank-view="reconciliation"]').click()
        fill(page,'[data-bank-reconciliation-filter="keyword"]',NEW)
        # Normal rows can be collapsed; their rendered DOM must still carry current labels.
        report.check(device+': bank reconciliation search uses current name',NEW in page.locator('#banksApp').text_content())
        report.check(device+': bank reconciliation has no stale name',OLD not in page.locator('#banksApp').text_content())
        report.check(device+': display and search leave public state exact',public(page)==after)
        report.check(device+': display and search leave IndexedDB journal and mirrors exact',raw(page)==durable)
        report.check(device+': no display path attempts a persistent write',page.evaluate('()=>__nameWrites')==[])
    finally:context.close()

def pdf_check(page,report,label,name):
    page.wait_for_function('()=>window.__billingPrintReady===true||window.__billingBundlePrintReady===true')
    text=page.locator('#paper').inner_text()
    report.check(label+': rendered print page uses selected name',name in text,text[:600])
    report.check(label+': print page writes no storage or database',page.evaluate('()=>__printWrites')==[])
    page.emulate_media(media='print')
    target=report.qa/(label+'.pdf')
    page.pdf(path=str(target),format='A4',print_background=True)
    pdf=PdfReader(str(target));content=''.join(p.extract_text() or '' for p in pdf.pages)
    report.check(label+': PDF text contains selected customer name',name in ''.join(content.split()))
    report.check(label+': PDF has A4 pages',all(594<float(p.mediabox.width)<596 and 841<float(p.mediabox.height)<843 for p in pdf.pages))

def print_case(browser,server,report,seed):
    context,page=prepare(browser,server,report,'desktop',seed)
    try:
        document=page.evaluate(GROUP_SETUP)['document']
        current=next(row for row in public(page)['customers'] if row['id']==CUSTOMER)
        invoke(page,'saveCustomer',{**current,'name':NEW},CUSTOMER)
        before=public(page);durable=raw(page)
        for label,code in [
            ('single-current',"KusheBillingPrint.buildExternalView(KuSheERPStore.getState().billings.find(x=>x.id==='"+IDS[0]+"'))"),
            ('quotation-current',"KusheQuotationPrint.prepare(KuSheERPStore.getState().quotations.find(x=>x.id==='SYN-CUSTOMER-LINK-QUOTE')).view")]:
            view=page.evaluate('()=>'+code)
            encoded=quote(base64.b64encode(json.dumps(view,ensure_ascii=False).encode()).decode(),safe='')
            printed=context.new_page();printed.goto(server.origin+'/billing-print.html?print=0#'+encoded)
            pdf_check(printed,report,label,NEW);printed.close()
        for historical in (False,True):
            label='saved-group-history' if historical else 'saved-group-current'
            with context.expect_page() as opened:
                page.evaluate('x=>KusheBillingGroups.printSaved(x.id,0,x.historical)',{'id':document['id'],'historical':historical})
            printed=opened.value
            printed.wait_for_url('**/billing-print.html?**')
            pdf_check(printed,report,label,OLD if historical else NEW)
            if historical:report.check(label+': explicit historical-copy notice survives','歷史保存版本' in printed.locator('#paper').inner_text())
            printed.close()
        report.check('real print routes retain exact source Store snapshot',public(page)==before)
        report.check('real print routes retain exact source storage, journal and mirrors',raw(page)==durable)
    finally:context.close()

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output',type=Path,default=ROOT/'.customer-link-tests/artifacts/browser')
    args=parser.parse_args();report=Report(args.output,'customer-link-real-browser-v1');seed=fixture()
    try:
        with Server(resources()) as server,sync_playwright() as pw:
            options={'headless':True}
            if os.environ.get('KUSHE_TEST_BROWSER'):
                options['executable_path']=os.environ['KUSHE_TEST_BROWSER']
            browser=pw.chromium.launch(**options)
            try:
                for device in ('desktop','mobile'):ui_case(browser,server,report,device,seed)
                print_case(browser,server,report,seed)
            finally:browser.close()
        report.check('no external or non-GET request was attempted',report.data['externalRequests']==[],report.data['externalRequests'])
        report.check('no browser page errors',report.data['pageErrors']==[],report.data['pageErrors'])
        report.data['status']='PASS'
    except Exception:
        report.data['status']='FAIL';report.data['failure']=traceback.format_exc();raise
    finally:report.flush();print(json.dumps({key:report.data.get(key) for key in ('status','passCount','failCount')},ensure_ascii=False))

if __name__=='__main__':main()
