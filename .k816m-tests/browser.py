"""Synthetic, offline invoice and payment dialogs. All writer calls are intercepted."""
import os
import runpy
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'
shell = runpy.run_path(str(ROOT / '.k816c-tests/browser.py'))['shell']
shared = runpy.run_path(str(ROOT / '.k816f-tests/browser.py'))
fill = shared['fill']
ALERT = '[data-input-invoice-review][role="alert"]'
SUBMIT = 'button[type="submit"]'

ISOLATE = """() => {
  window.attempts = [];
  const stop = key => {attempts.push(key); throw new Error(key)};
  for (const key of ['localStorage','sessionStorage']) {
    Object.defineProperty(window,key,{value:Object.freeze({getItem:()=>null,
      setItem:()=>stop(key),removeItem:()=>stop(key),clear:()=>stop(key)})});
  }
  Object.defineProperty(window,'indexedDB',{get:()=>stop('indexedDB')});
  window.KusheAuthGate={user:()=>({id:'SYN'}),session:()=>({access_token:'SYN'})};
}"""

FIXTURE = """async () => {
  const fake = KuSheERPStore, data = structuredClone(fake.getState());
  Object.assign(data,{meta:{},settings:{defaultTax:5},billings:[],receivables:[],customers:[],projectCosts:[]});
  for (const ap of data.payables) Object.assign(ap,{
    sourceId:ap.id,sourceType:'manual-payable',category:'材料採購',amount:1500,
    item:'合成材料',payableNo:'AP-'+ap.id+'<em data-injected>測試</em>&'
  });
  const invoice = (id,number) => ({
    id:'I'+id, invoiceId:'I'+id, invoiceType:'input', type:'進項', status:'issued',
    sourceId:id, payableId:id, sourceType:'payable', sourceNo:data.payables.find(p=>p.id===id).payableNo,
    vendorId:'V', vendor:'V', party:'合成廠商', projectId:'P', project:'P',
    date:'2026-12-03', invoiceDate:'2026-12-03', invoiceNumber:number, number,
    taxMode:'未稅', netAmount:1500, taxAmount:75, grossAmount:1575
  });
  window.snapshot = async duplicate => {
    data.invoices=[invoice('L','ZZ00000201'),invoice('M',duplicate?'ZZ00000201':'ZZ00000202')];
    await reader.loadEphemeralSnapshot(data,{userId:'SYN'});
    return JSON.stringify(reader.getState());
  };
  const {getState,invoiceRows,inputInvoiceSourceIds,invoiceAmounts,inputInvoiceReview} = reader;
  window.KuSheERPStore=Object.freeze({...fake,getState,invoiceRows,inputInvoiceSourceIds,
    invoiceAmounts,inputInvoiceReview,load:async()=>{},
    saveInvoice:async(...args)=>{calls.push({method:'saveInvoice',args});throw new Error('SYNTHETIC-STOP')}
  });
  showRoute('invoices');
  return snapshot(false);
}"""


def load(page, html):
    page.set_content(html)
    page.evaluate(ISOLATE)
    page.add_script_tag(path=JS / 'erp-store.js')
    page.evaluate('() => { window.reader = KuSheERPStore; }')
    page.evaluate(shared['FIXTURE'])
    initial = page.evaluate(FIXTURE)
    shared['load_forms'](page)
    source = (JS / 'invoices.js').read_text(encoding='utf-8')
    marker = 'window.KusheInvoices={'
    assert source.count(marker) == 1
    page.add_script_tag(content=source.replace(marker, marker + 'openInput,'))
    return initial


def blocked(page, form, invoice=False):
    alert = form.locator(ALERT)
    assert alert.is_visible() and form.locator(SUBMIT).is_disabled(), form.inner_text()
    text = alert.inner_text().replace(',', '')
    assert all(s in text for s in ('進項發票', 'ZZ00000201', '重複', '<em data-injected>測試</em>')), text
    expected = ('AP-L', '已付 $600', '未付 $900') if invoice else ('AP-M', '已付 $1500', '未付 $0')
    assert all(s in text for s in expected), text
    assert not page.locator('[data-injected]').count()
    assert alert.evaluate("""el => {
      const b = el.getBoundingClientRect();
      return b.width > 0 && b.left >= -1 && b.right <= innerWidth + 1 &&
        [el,el.closest('.erp-detail-body'),el.closest('form')].every(
          node=>node.scrollWidth <= node.clientWidth + 2);
    }""")
    before = form.evaluate('f => Array.from(new FormData(f))')
    form.evaluate('f => f.requestSubmit()')
    assert form.evaluate('f => Array.from(new FormData(f))') == before
    assert page.evaluate('calls.length === 0 && attempts.length === 0')


def check(browser, html, mobile):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors = []

    def dismiss(dialog):
        errors.append(dialog.message)
        dialog.dismiss()

    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile,
                             has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda request: errors.append(request.url))
        page = ctx.new_page()
        page.set_default_timeout(5000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', dismiss)
        initial = load(page, html)
        for edit in (False, True):
            page.evaluate("""edit => KusheInvoices.openInput(edit ?
              KuSheERPStore.invoiceRows().find(r=>r.id==='IM') : null)""", edit)
            form = page.locator('#inputInvoiceForm')
            assert form.locator('[name=sourceId]').input_value() == ('M' if edit else 'E')
            assert form.locator(SUBMIT).is_enabled() and not form.locator(ALERT).is_visible()
            fill(form, status='issued', invoiceDate='2026-12-03', note='保留發票草稿',
                 invoiceNumber='ＺＺ-０００００２０１' if edit else 'ZZ00000201')
            blocked(page, form, invoice=True)
            fill(form, invoiceNumber='ZZ00000203')
            assert not form.locator(ALERT).is_visible() and form.locator(SUBMIT).is_enabled()
            form.locator(SUBMIT).click()
            calls = page.evaluate('calls.splice(0)')
            assert len(calls) == 1 and calls[0]['method'] == 'saveInvoice', calls
            draft, key = calls[0]['args']
            assert key == ('IM' if edit else '') and draft['sourceId'] == ('M' if edit else 'E')
            assert draft['invoiceNumber'] == 'ZZ00000203' and draft['note'] == '保留發票草稿'
            assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == initial
            form.locator('[data-close-detail]').first.click()
        page.evaluate("showRoute('payables')")
        for opener, selector in [("KushePayables.openPayment('L')", '#payablePaymentForm'),
                                 ("KushePayables.openEditPayment('PL')", '#editPayablePaymentForm')]:
            for late in (False, True):
                expected = page.evaluate('snapshot(true)' if not late else 'snapshot(false)')
                page.evaluate(opener)
                form = page.locator(selector)
                fill(form, bankId='BANK', amount='450', note='保留付款草稿')
                if late:
                    assert form.locator(SUBMIT).is_enabled() and not form.locator(ALERT).is_visible()
                    expected = page.evaluate('snapshot(true)')
                    form.locator(SUBMIT).click()
                blocked(page, form)
                assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == expected
                form.locator('[data-close-detail]').first.click()
        assert not errors, errors
        print('PASS', width, 'duplicate invoice and payment guards, escaped text, unchanged drafts, no writes')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            markup = shell()
            assert (ROOT / 'assets/css/input-invoice-review.css').read_text(encoding='utf-8') in markup
            for mobile in (False, True):
                check(browser, markup, mobile)
        finally:
            browser.close()
