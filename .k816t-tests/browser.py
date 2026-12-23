"""Synthetic invoice edits through the real desktop table and mobile card controls."""
import os
import runpy
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'
base = runpy.run_path(str(ROOT / '.k816m-tests/browser.py'))
fill, SUBMIT = base['fill'], base['SUBMIT']

# Reuse the K81.6M synthetic APs and rejected writer. Add two issued sales bills for
# one customer. The source month differs from the invoice month intentionally.
SALES = """async () => {
  const data = structuredClone(reader.getState());
  data.customers = [{id:'C',name:'合成業主'}];
  for (const [id,number] of [['A','ZZ00000301'],['B','ZZ00000302']]) {
    const bill = {id,number:'BL-'+id,date:'2026-10-08',customer:'C',customerName:'合成業主',
      project:'P',projectName:'合成案場',taxMode:'未稅',amount:1800,tax:90,total:1890,grossTotal:1890,
      invoiceNo:number,invoiceDate:id==='A'?'2026-12-05':'2026-12-03',hasInvoice:true,invoiceStatus:'invoiced'};
    data.billings.push(bill);
    data.invoices.push({id:'OUT-'+id,invoiceId:'OUT-'+id,invoiceType:'output',type:'銷項',
      sourceType:'billing',sourceId:id,billingId:id,sourceNo:bill.number,status:'issued',
      invoiceNumber:number,number,invoiceDate:bill.invoiceDate,date:bill.invoiceDate,
      customerId:'C',party:bill.customerName,projectId:'P',projectName:bill.projectName,
      taxMode:bill.taxMode,netAmount:1800,taxAmount:90,grossAmount:1890});
  }
  await reader.loadEphemeralSnapshot(data,{userId:'SYN'});
  window.KuSheERPStore = Object.freeze({...KuSheERPStore,invoiceEntryReview:reader.invoiceEntryReview});
  return JSON.stringify(reader.getState());
}"""


def load(page, html):
    page.set_content(html)
    page.evaluate(base['ISOLATE'])
    page.add_script_tag(path=JS / 'erp-store.js')
    page.evaluate('() => { window.reader = KuSheERPStore; }')
    page.evaluate(base['shared']['FIXTURE'])
    page.evaluate(base['FIXTURE'])
    initial = page.evaluate(SALES)
    page.add_script_tag(path=JS / 'invoices.js')
    page.evaluate("""async () => {
        await KusheInvoices.activate();
        const picker = document.querySelector('#invoiceMonth');
        picker.value = '2026-12';
        picker.dispatchEvent(new Event('change',{bubbles:true}));
    }""")
    return initial


def draft(form):
    return form.evaluate('f => Array.from(new FormData(f))')


def check_alert(form, alert):
    assert alert.is_visible(), form.inner_text()
    assert alert.evaluate("""el => {
      const b = el.getBoundingClientRect();
      return b.width > 0 && b.left >= -1 && b.right <= innerWidth + 1 &&
        [el,el.closest('.erp-detail-body'),el.closest('form')].every(
          node=>node.scrollWidth <= node.clientWidth + 2);
    }"""), alert.inner_text()
    return alert.inner_text().strip()


def blocked(page, form, alert):
    assert check_alert(form, alert)
    assert form.locator(SUBMIT).is_disabled()
    before = draft(form)
    form.evaluate('f => f.requestSubmit()')
    assert draft(form) == before
    assert page.evaluate('calls.length === 0 && attempts.length === 0')


def intercepted(page, source, number):
    calls = page.evaluate('calls.splice(0)')
    assert len(calls) == 1 and calls[0]['method'] == 'saveInvoice', calls
    fields, key = calls[0]['args']
    assert key == ('IM' if source == 'M' else 'OUT-B') and fields['sourceId'] == source
    assert fields['invoiceNumber'] == number and fields['invoiceDate'] == '2026-12-05'
    assert fields['status'] == 'issued' and fields['note'] == '保留測試草稿'


def check(browser, html, mobile):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors, dialogs = [], []
    accept = False

    def respond(dialog):
        dialogs.append((dialog.type, dialog.message))
        if accept and dialog.type == 'confirm':
            dialog.accept()
        else:
            dialog.dismiss()

    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile,
                             has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda request: errors.append(request.url))
        page = ctx.new_page()
        page.set_default_timeout(5000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', respond)
        initial = load(page, html)
        view = '.mobile-invoices' if mobile else '.invoice-desktop-table-wrap'
        for kind, source, original, other, valid in [
            ('input', 'M', 'ZZ00000202', 'ZZ00000201', 'ZZ00000203'),
            ('output', 'B', 'ZZ00000302', 'ZZ00000301', 'ZZ00000303'),
        ]:
            page.locator(f'{view} [data-edit-invoice][data-source="{source}"]').click()
            form = page.locator(f'#{kind}InvoiceForm')
            alert = form.locator(f'[data-{kind}-invoice-review][role="alert"]')
            submit = form.locator(SUBMIT)
            assert form.locator('[name=invoiceNumber]').input_value() == original
            assert submit.is_enabled() and alert.is_hidden()
            fill(form, note='保留測試草稿', invoiceDate='')
            blocked(page, form, alert)
            fill(form, invoiceDate='2026-12-05', status='pending')
            blocked(page, form, alert)
            assert form.locator('[name=invoiceNumber]').input_value() == original
            fill(form, status='issued', invoiceDate='2026-12-03', invoiceNumber=other)
            text = check_alert(form, alert)
            assert other in text and not dialogs, (text, dialogs)
            if kind == 'input':
                blocked(page, form, alert)
                assert not page.locator('[data-injected]').count()
            else:
                blocked(page, form, alert)
                fill(form, invoiceDate='2026-12-05')
                text = check_alert(form, alert)
                assert other in text and 'BL-A' in text and 'BL-B' in text, text
                assert submit.is_enabled()
                before = draft(form)
                submit.click()
                assert len(dialogs) == 1 and dialogs[0][0] == 'confirm', dialogs
                assert draft(form) == before and submit.is_enabled()
                assert page.evaluate('calls.length === 0 && attempts.length === 0')
                accept = True
                submit.click()
                accept = False
                assert len(dialogs) == 2 and dialogs[1][0] == 'confirm', dialogs
                intercepted(page, source, other)
                dialogs.clear()
            fill(form, invoiceNumber=valid, invoiceDate='2026-12-05')
            assert submit.is_enabled() and alert.is_hidden()
            submit.click()
            intercepted(page, source, valid)
            assert not dialogs and not errors, (dialogs, errors)
            assert page.evaluate('JSON.stringify(reader.getState())') == initial
            assert page.evaluate('attempts.length === 0')
            form.locator('[data-close-detail]').first.click()
        assert not errors, errors
        print('PASS', width, 'issued date, pending status, input conflict, sales cancel/confirm, edits, no writes')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            markup = base['shell']()
            for mobile in (False, True):
                check(browser, markup, mobile)
        finally:
            browser.close()
