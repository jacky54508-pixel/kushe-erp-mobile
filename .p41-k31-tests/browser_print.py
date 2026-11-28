#!/usr/bin/env python3
"""Real Store -> real print buttons -> real Chromium PDFs, synthetic loopback only."""
import argparse
import base64
from copy import deepcopy
import hashlib
import json
from pathlib import Path
import re
import sys
import traceback
from urllib.parse import quote, urlsplit

from playwright.sync_api import sync_playwright
from fixture import (ROOT, HTML, fixture, PREFIX, DATE, IDS, ARS, FIELDS,
    ORIGINALS, REDUCTIONS, EFFECTIVE, CUSTOMER, GROUP_SETUP, allowance_input,
    reversal_input, PUBLIC_NOTE, PRIVATE_NOTE)

sys.path.insert(0, str(ROOT / '.p41-k29-tests'))
from pdf_support import Server, restrict, browser_options, artifact_pdf, pdf_image_paints, synthetic_assets
from pdf_acceptance import text_key
from k30_browser_store import Report as K30Report, raw, public, call, invoke, post, receipt, cheque
from k30_browser_ui import STYLES, SCRIPTS, VIEWPORTS

PRINT_PATHS = ['billing-print.html', 'billing-bundle-print.html', 'external-billing-print.html',
    'assets/js/external-billing-print.js', 'assets/js/p41-quote-pagination.js',
    'assets/css/p41-quote-pagination.css', 'assets/css/p40-16cd-mint-quotation-billing.css']
HELPER = 'assets/js/billing-adjustment-print.js'
SCRIPTS = [HELPER, *SCRIPTS]

PRINT_PROBE = r'''(() => {
  if(!/(?:billing-print|billing-bundle-print|external-billing-print)\.html$/.test(location.pathname))return;
  window.__k31PrintCalls=[];window.__k31Writes=[];window.print=()=>__k31PrintCalls.push({
    ready:window.__billingPrintReady===true||window.__billingBundlePrintReady===true,
    disabled:document.querySelector('#safePrintButton')?.disabled===true});
  for(const method of ['setItem','removeItem','clear'])Storage.prototype[method]=function(){
    __k31Writes.push('Storage.'+method);throw Error('SYN_K31_PRINT_WRITE_FORBIDDEN');};
  IDBFactory.prototype.open=function(){__k31Writes.push('indexedDB.open');throw Error('SYN_K31_PRINT_IDB_FORBIDDEN');};
})();'''


class Report(K30Report):
    def __init__(self, output):
        super().__init__(output)
        self.data.update(schema='k31-real-store-to-print-browser-v1',
            baseCommit='fdc581d5c8ec36b7c41d33263e0f71ed37ba82bf',
            browserTest=True, persistenceTest=True, productionDataTouched=False,
            databaseChanged=False,
            fixtureMethod='real K30 Store writers in owned empty loopback profiles; observation starts after synthetic setup')
        self.qa = output / 'internal-qa'
        self.qa.mkdir(parents=True, exist_ok=True)


def make_resources(root):
    paths = list(dict.fromkeys(['assets/js/erp-store.js', *STYLES, *SCRIPTS, *PRINT_PATHS]))
    resources = {'/fixture.html': (HTML.encode(), 'text/html; charset=utf-8'),
        '/favicon.ico': (b'', 'image/x-icon'), '/enterprise/index.html': (synthetic_assets(), 'text/html')}
    for path in paths:
        mime = 'text/html' if path.endswith('.html') else 'text/css' if path.endswith('.css') else 'text/javascript'
        resources['/' + path] = ((root / path).read_bytes(), mime + '; charset=utf-8')
    return resources, paths


def setup(browser, server, report, name, kind='standard', device='desktop'):
    context = browser.new_context(viewport=VIEWPORTS[device], is_mobile=device == 'mobile',
        has_touch=device == 'mobile', service_workers='block')
    restrict(context, server, report, name)
    context.add_init_script(PRINT_PROBE)
    page = context.new_page()
    page.set_default_timeout(20000)
    page.goto(server.origin + '/fixture.html')
    report.check(name + ': fresh owned profile receives public-safe fixture only', page.evaluate('x=>__k28Seed(x)', fixture(kind)) is True)
    page.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
    invoke(page, report, name, 'load')
    invoke(page, report, name, 'saveCustomer', {'name': PREFIX + '合成客戶', 'note': 'SYN-K31 synthetic fixture normalization'}, CUSTOMER)
    report.check(name + ': actual Store publication is durable synthetic primary', public(page) == raw(page)['idb']['main'])
    return context, page


def install_ui(page, server):
    for path in STYLES:
        page.add_style_tag(url=server.origin + '/' + path)
    page.add_style_tag(content='.page-frame{margin-left:0!important}.page-frame>.view{display:block!important;padding:18px;min-width:0;max-width:100%}*{scroll-behavior:auto!important;animation:none!important;transition:none!important}@media(max-width:620px){.page-frame>.view{padding:12px}}')
    for path in SCRIPTS:
        page.add_script_tag(url=server.origin + '/' + path)
    page.evaluate("async()=>{document.body.dataset.route='billings';await KusheBilling.activate()}")
    page.locator('#billingMonthFilter').fill('2026-10')
    page.locator('#billingMonthFilter').dispatch_event('change')


def storage(page):
    return page.evaluate('''()=>({local:Object.fromEntries(Object.keys(localStorage).sort().map(key=>[key,localStorage.getItem(key)])),session:Object.fromEntries(Object.keys(sessionStorage).sort().map(key=>[key,sessionStorage.getItem(key)]))})''')


def observe(page):
    before = {'raw': raw(page), 'public': public(page), 'storage': storage(page)}
    page.evaluate('''()=>{
      window.__k31Writes=[];
      for(const method of ['setItem','removeItem','clear']){const original=Storage.prototype[method];Storage.prototype[method]=function(...args){__k31Writes.push('Storage.'+method);throw Error('SYN_K31_READONLY_EXPORT_WRITE');};}
      for(const method of ['put','add','delete','clear'])IDBObjectStore.prototype[method]=function(){__k31Writes.push('IDB.'+method);throw Error('SYN_K31_READONLY_EXPORT_WRITE');};
    }''')
    return before


def unchanged(context, server, report, name, source, before, printed=None):
    # A real export may navigate its source tab. This separate observer only
    # reads existing IndexedDB/Storage; it never loads or normalizes a Store.
    observer = context.new_page()
    try:
        observer.goto(server.origin + '/fixture.html')
        after = raw(observer)
        report.check(name + ': print route leaves primary, journal, mirrors and tokens byte-equivalent', after == before['raw'])
        report.check(name + ': every localStorage key stays exact', storage(observer)['local'] == before['storage']['local'])
        if '/fixture.html' in source.url:
            report.check(name + ': active source Store remains exact and attempted no writes', public(source) == before['public'] and source.evaluate('()=>__k31Writes') == [])
        if printed is not None:
            report.check(name + ': print page never opens a database or writes any storage', printed.evaluate('()=>__k31Writes') == [])
            report.check(name + ': current tab session storage is unchanged', storage(printed)['session'] == before['storage']['session'])
    finally:
        observer.close()


def click_print(context, source, selector):
    previous = list(context.pages)
    button = source.locator(selector + ':visible').first
    try:
        button.wait_for(state='visible')
        if not button.is_enabled():
            raise AssertionError('Visible print control is disabled: ' + selector)
        button.click()
    except Exception as error:
        controls = source.locator(selector).evaluate_all('''nodes=>nodes.map(node=>({
            text:node.textContent,classes:node.className,disabled:node.disabled,
            visible:node.getClientRects().length>0&&getComputedStyle(node).visibility!=='hidden'}))''')
        raise AssertionError('Actual visible print control was not actionable: ' + selector + '\n' +
            json.dumps(controls, ensure_ascii=False) + '\n' + str(error)) from error
    # Inspect the real browser routing choice: existing same-tab and new-tab
    # products are both supported without changing or mocking the producer.
    if source.url.endswith('/fixture.html'):
        source.wait_for_timeout(100)
    spawned = [page for page in context.pages if page not in previous]
    printed = spawned[-1] if spawned else source
    printed.wait_for_url(re.compile(r'/(?:billing-print|billing-bundle-print)\.html\?'))
    printed.wait_for_function('()=>window.__billingPrintReady===true||window.__billingBundlePrintReady===true')
    return printed


def view_of(page):
    return page.evaluate("()=>location.pathname.endsWith('billing-bundle-print.html')?data:d")


def money(value):
    return '$' + format(value, ',')


def pdf_checks(page, report, name, expected, original=False, saved_group=False, exact_pages=None, maximum_pages=None):
    projection = page.evaluate('''()=>{const v=location.pathname.endsWith('billing-bundle-print.html')?data:d;return v.billingAdjustment||null}''')
    report.check(name + ': actual rendered payload retains validated current/original edition', projection is not None and projection['edition'] == ('original' if original else 'current'), projection)
    report.check(name + ': actual adjusted amount fields match independent oracle', projection['effective'] == expected, projection)
    expected_amounts = projection['original'] if original else expected
    report.check(name + ': public note is text, never executable markup', page.evaluate('()=>window.__k31Injected!==1'))
    page.screenshot(path=str(report.qa / (name + '.png')), full_page=True)
    page.emulate_media(media='print')
    count, text, boxes = artifact_pdf(page, report.qa / (name + '.pdf'))
    report.data.setdefault('pdfDocuments', []).append({'case': name, 'pages': count,
        'a4PageBoxes': boxes, 'edition': projection['edition'],
        'exactPagesForThisFixture': exact_pages, 'maximumPagesForThisFixture': maximum_pages})
    compact = text_key(text)
    report.check(name + ': actual PDF is A4 and retains all selected five amounts',
        count >= 1 and all(594 <= width <= 596 and 841 <= height <= 843 for width, height in boxes)
        and all(text_key(money(value)) in compact for value in expected_amounts.values()), {'pages': count, 'amounts': expected_amounts})
    report.check(name + ': logo and company seal are painted in actual PDF', sum(pdf_image_paints(report.qa / (name + '.pdf'))) >= 2)
    if exact_pages is not None:
        report.check(name + ': this short single-document fixture fits one complete A4 page including seals',
            count == exact_pages, {'pages': count, 'expectedPages': exact_pages, 'a4PageBoxes': boxes})
    if maximum_pages is not None:
        report.check(name + ': this two-source one-line-per-source fixture fits at most two A4 pages including seals',
            count <= maximum_pages, {'pages': count, 'maximumPages': maximum_pages, 'a4PageBoxes': boxes})
    report.check(name + ': original source work markers survive adjustment rendering',
        'SYN-K30-ORIGINAL-WORK-A' in compact or 'SYN-K30-ORIGINAL-WORK-B' in compact)
    report.check(name + ': internal agreement and invoice evidence never reach customer PDF',
        PRIVATE_NOTE not in text and 'SYN-K31-PRIVATE-ISSUED-B' not in text and 'SYN-K31-PRIVATE-ISSUED-A' not in text and 'SYN-K31-PRIVATE-VOUCHER' not in text)
    if saved_group:
        report.check(name + ': saved merged PDF exposes only selected outward project', 'SYN-K30-PROJECT-B' not in text)
    if original:
        report.check(name + ': original edition is visibly a historical copy and has no current settlement rows',
            ('原請款' in compact or '歷史保存' in compact) and page.locator('[data-settlement]').count() == 0)
    else:
        report.check(name + ': current document visibly explains approved adjustment', '折讓' in compact and '調整' in compact)
    report.check(name + ': print callbacks use verified ready document only', all(
        row['ready'] and not row['disabled'] for row in page.evaluate('()=>__k31PrintCalls')))
    report.save(name + '-view.json', view_of(page))
    return text


def single_case(browser, server, report, device='desktop', original=False, index=0, fractional=False):
    name = 'single-' + device + ('-original-copy' if original else '-current') + ('-fractional-lines' if fractional else '-unpaid-retention' if index else '-partial-pending-cheque')
    context, page = setup(browser, server, report, name, kind='fractional' if fractional else 'standard', device=device)
    try:
        post(page, report, name + '-synthetic-post', allowance_input(index=index))
        if index == 0:
            invoke(page, report, name, 'saveReceivableCheque', ARS[0], cheque(page, 10000, key='K31-PENDING'))
        install_ui(page, server)
        before = observe(page)
        page.locator('[data-billing-detail="' + IDS[index] + '"]:visible').first.click()
        printed = click_print(context, page, '[data-export-original-billing]' if original else '[data-export-billing]')
        view = view_of(printed)
        report.check(name + ': original line values and original monetary anchors stay intact',
            (view['lines'][0]['amount'] == 49999.6 if fractional else view['lines'][0]['amount'] == ORIGINALS[index]['untaxed']) and view['salesAmount'] == ORIGINALS[index]['untaxed']
            and view['totalAmount'] == ORIGINALS[index]['grossTotal'] and view['receivableAmount'] == ORIGINALS[index]['receivable'])
        # This bound belongs only to the explicit <=2-line/short-note fixture,
        # never to arbitrary long customer documents or saved merged layouts.
        report.check(name + ': one-page layout case has at most two original lines and the fixed short public note',
            len(view['lines']) <= 2 and view['publicNote'] == PUBLIC_NOTE)
        text = pdf_checks(printed, report, name, EFFECTIVE[index], original, exact_pages=1)
        report.check(name + ': public note survives as complete escaped text in actual PDF', text_key(PUBLIC_NOTE) in text_key(text))
        if fractional:
            report.check(name + ': exact original decimal values and rounded-total basis remain in the view',
                [line['qty'] for line in view['lines']] == [0.5, 0.5]
                and [line['price'] for line in view['lines']] == [99999.2, 100000.6]
                and [line['amount'] for line in view['lines']] == [49999.6, 50000.3]
                and round(sum(line['amount'] for line in view['lines'])) == view['salesAmount'] == 100000
                and view['billingAdjustment']['original']['untaxed'] == 100000)
            # Published K30 ordinary billing uses m(price), with zero currency
            # decimals. Four-decimal display is reserved for historical/external
            # lines; this test does not claim that ordinary PDF prices retain it.
            report.check(name + ': accepted ordinary PDF preserves published rounded-price formatting',
                all(token in text_key(text) for token in ('0.5', '$99,999', '$100,001')))
        projection = view['billingAdjustment']
        if index == 0:
            report.check(name + ': pending cheque is reserved, never represented as paid', projection['settlement'] == {
                'received': 40000, 'outstanding': 50000, 'retentionReceived': 0,
                'retentionOutstanding': 4500, 'pendingChequeReserved': 10000, 'available': 40000}, projection)
            if not original:
                for key, value in projection['settlement'].items():
                    node = printed.locator('[data-settlement="' + key + '"]')
                    report.check(name + ': visible settlement ' + key + ' equals exact reader', node.count() == 1 and money(value) in node.inner_text())
                report.check(name + ': all three distinct collection figures survive actual PDF', all(value in text_key(text) for value in ('$40,000', '$50,000', '$10,000')))
            else:
                report.check(name + ': original PDF does not request today\'s reduced balance', '$50,000' not in text_key(text))
        else:
            report.check(name + ': unpaid principal and already-received retention remain separate',
                projection['settlement']['received'] == 0 and projection['settlement']['outstanding'] == 72000
                and projection['settlement']['retentionReceived'] == 1000 and projection['settlement']['retentionOutstanding'] == 2600)
        unchanged(context, server, report, name, page, before, printed)
        report.case(name)
    finally:
        context.close()


def bundle_case(browser, server, report):
    name = 'ad-hoc-two-source-bundle-current'
    context, page = setup(browser, server, report, name)
    try:
        for index in (0, 1):
            post(page, report, name + '-post-' + str(index), allowance_input(index=index, key='K31-BUNDLE-' + str(index)))
        install_ui(page, server)
        before = observe(page)
        for billing_id in IDS[:2]:
            page.locator('[data-billing-bundle-select="' + billing_id + '"]:visible').first.check()
        page.locator('#exportBillingBundle').click()
        review = page.locator('[data-export-billing-bundle]').locator('xpath=ancestor::section[1]')
        report.check(name + ': real confirmation shows effective total and original-copy alternative',
            '$170,100' in review.inner_text() and page.locator('[data-export-original-billing-bundle]').is_visible())
        page.screenshot(path=str(report.qa / (name + '-confirm.png')), full_page=True)
        printed = click_print(context, page, '[data-export-billing-bundle]')
        expected = {key: EFFECTIVE[0][key] + EFFECTIVE[1][key] for key in FIELDS}
        view = view_of(printed)
        report.check(name + ': both source sections retain their original line and summary values',
            len(view['billings']) == 2 and view['totals']['totalAmount'] == 189000
            and all(len(row['lines']) == 1 and row['publicNote'] == PUBLIC_NOTE for row in view['billings'])
            and {row['lines'][0]['amount'] for row in view['billings']} == {100000, 80000})
        report.check(name + ': current combined total is source sum and has no invented receivable',
            view['billingAdjustment']['effective'] == expected and view['billingAdjustment']['settlement'] is None)
        pdf_checks(printed, report, name, expected, maximum_pages=2)
        report.check(name + ': both source markers survive real PDF',
            all(marker in text_key((report.qa / (name + '-reading.txt')).read_text()) for marker in ('SYN-K30-ORIGINAL-WORK-A', 'SYN-K30-ORIGINAL-WORK-B')))
        unchanged(context, server, report, name, page, before, printed)
        report.case(name)
    finally:
        context.close()


def saved_group_case(browser, server, report, original=False):
    name = 'saved-mixed-stage-zero-issued-' + ('historical' if original else 'current-after-receipt-and-issue')
    context, page = setup(browser, server, report, name, kind='mixed-invoices')
    try:
        group = page.evaluate(GROUP_SETUP)
        values = allowance_input(group_id=group['document']['id'], key='K31-MIXED-GROUP')
        values['allocations'][1]['reductions'] = {key: 0 for key in FIELDS}
        values['approvedGrossReduction'] = 10500
        values['reason'] = PRIVATE_NOTE
        values['reference'] = 'SYN-K31-PRIVATE-VOUCHER'
        post(page, report, name + '-synthetic-group-post', values)
        invoke(page, report, name, 'addReceipt', receipt(1000, key='K31-AFTER-GROUP'))
        financial = invoke(page, report, name, 'billingFinancialState', IDS[0])
        issued = invoke(page, report, name, 'saveInvoice', {'invoiceType': 'output', 'sourceId': IDS[0],
            'status': 'issued', 'invoiceNumber': 'SYN-K31-PRIVATE-ISSUED-A', 'invoiceDate': DATE,
            'expectedFinancialSnapshot': financial['snapshot']})
        report.check(name + ': actual later invoice includes preinvoice allowance once',
            issued['netAmount'] == 90000 and issued['taxAmount'] == 4500 and issued['grossAmount'] == 94500)
        current = invoke(page, report, name, 'externalBillingDocumentIndex')['documents'][0]
        report.check(name + ': original saved document remains exact despite legitimate current drift',
            current['document'] == group['document'] and current['termsChanged'] and current['settlementChanged'] and current['canGroup'])
        install_ui(page, server)
        before = observe(page)
        printed = click_print(context, page, '[data-bg-original-pdf]' if original else '[data-bg-pdf]')
        expected = {key: EFFECTIVE[0][key] + ORIGINALS[1][key] for key in FIELDS}
        view = view_of(printed)
        if original and not view.get('billingAdjustment'):
            # Existing historical-copy path intentionally uses its saved input
            # without consulting current balances. Its notice is still required.
            report.check(name + ': historical saved edition keeps exact original amounts and rows',
                view['salesAmount'] == 180000 and view['taxAmount'] == 9000 and view['totalAmount'] == 189000
                and len(view['lines']) == 2 and '歷史保存版本' in view['publicNote'])
            printed.screenshot(path=str(report.qa / (name + '.png')), full_page=True)
            _, text, _ = artifact_pdf(printed, report.qa / (name + '.pdf'))
            report.check(name + ': historical PDF has original sum and no current collection demand',
                '$189,000' in text_key(text) and '$129,000' not in text_key(text) and '非本次付款通知' in text_key(text)
                and printed.locator('[data-settlement]').count() == 0)
        else:
            pdf_checks(printed, report, name, expected, original=original, saved_group=True)
            report.check(name + ': current saved group sums actual latest receipts without changing zero issued source',
                view['billingAdjustment']['settlement']['received'] == 41000
                and view['billingAdjustment']['settlement']['outstanding'] == 129000
                and view['billingAdjustment']['effective']['tax'] == 8500)
        unchanged(context, server, report, name, page, before, printed)
        report.case(name)
    finally:
        context.close()


def reversal_case(browser, server, report):
    name = 'actual-post-reverse-and-double-reversal'
    context, page = setup(browser, server, report, name)
    try:
        event = post(page, report, name + '-post', allowance_input())[0]
        values = reversal_input(event['id'], key='K31-REVERSE')
        plan = invoke(page, report, name, 'billingAllowancePreview', values)
        invoke(page, report, name, 'reverseBillingAllowance', event['id'], {**values, 'expectedSnapshot': plan['snapshot']})
        before_repeat = raw(page)
        repeated = call(page, 'reverseBillingAllowance', event['id'], {**values,
            'idempotencyKey': 'SYN-K31-SECOND-REVERSAL', 'expectedSnapshot': plan['snapshot']})
        report.check(name + ': actual repeated reversal is refused with no durable change', not repeated['ok'] and raw(page) == before_repeat, repeated)
        install_ui(page, server)
        before = observe(page)
        page.locator('[data-billing-detail="' + IDS[0] + '"]:visible').first.click()
        printed = click_print(context, page, '[data-export-billing]')
        view = view_of(printed)
        report.check(name + ': current print keeps two events and zero net reduction after reversal',
            view['billingAdjustment']['eventCount'] == 2 and view['billingAdjustment']['hasActiveAllowance'] is False
            and view['billingAdjustment']['adjustment'] == {key: 0 for key in FIELDS}
            and view['billingAdjustment']['effective'] == ORIGINALS[0])
        report.check(name + ': reversal layout case remains the same one-line short-note original',
            len(view['lines']) == 1 and view['publicNote'] == PUBLIC_NOTE)
        pdf_checks(printed, report, name, ORIGINALS[0], exact_pages=1)
        unchanged(context, server, report, name, page, before, printed)
        report.case(name)
    finally:
        context.close()


def malformed_print_case(browser, server, report, failure='projection'):
    name = 'tampered-' + failure + '-renderer-fails-closed'
    context, page = setup(browser, server, report, name)
    try:
        post(page, report, name + '-post', allowance_input())
        install_ui(page, server)
        before = observe(page)
        view = page.evaluate('id=>KusheBillingPrint.buildExternalView(KuSheERPStore.getState().billings.find(row=>row.id===id))', IDS[0])
        if failure == 'line-total':
            view['lines'][0]['amount'] += 3
        else:
            view['billingAdjustment']['effective']['grossTotal'] += 1
        encoded = quote(base64.b64encode(json.dumps(view, ensure_ascii=False).encode()).decode(), safe='')
        printed = context.new_page()
        printed.goto(server.origin + '/billing-print.html?print=1#' + encoded)
        printed.wait_for_function('()=>document.querySelector("#safePrintButton")?.disabled===true')
        report.check(name + ': invalid financial identity blocks actual auto print and shows reason',
            printed.evaluate('()=>window.__billingPrintReady!==true&&__k31PrintCalls.length===0')
            and any(word in printed.locator('body').inner_text() for word in ('核對', '不一致', '無法', '停止')))
        printed.evaluate('()=>{if(typeof printDocument==="function")printDocument()}')
        report.check(name + ': manual print cannot bypass invalid projection', printed.evaluate('()=>__k31PrintCalls.length===0'))
        printed.screenshot(path=str(report.qa / (name + '.png')), full_page=True)
        unchanged(context, server, report, name, page, before, printed)
        report.case(name)
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--browser', type=Path)
    args = parser.parse_args()
    root, output = args.root.resolve(), args.output.resolve()
    report = Report(output)
    try:
        resources, paths = make_resources(root)
        report.data['sources'] = {path: hashlib.sha256((root / path).read_bytes()).hexdigest() for path in paths}
        with Server(resources) as server, sync_playwright() as playwright:
            browser = playwright.chromium.launch(**browser_options(args.browser))
            try:
                cases = [(single_case, {}), (single_case, {'device': 'mobile'}), (single_case, {'fractional': True}),
                    (single_case, {'original': True}), (single_case, {'index': 1}),
                    (bundle_case, {}), (saved_group_case, {}), (saved_group_case, {'original': True}),
                    (reversal_case, {}), (malformed_print_case, {}), (malformed_print_case, {'failure': 'line-total'})]
                for function, options in cases:
                    try:
                        function(browser, server, report, **options)
                    except Exception as error:
                        report.data['failures'].append({'case': function.__name__, 'options': options,
                            'message': str(error), 'traceback': traceback.format_exc()})
                        report.flush()
                report.check('all requests remain on enumerated owned loopback resources', not report.data['externalRequests'], report.data['externalRequests'])
                report.check('all browser routes have zero uncaught errors', not report.data['pageErrors'], report.data['pageErrors'])
                report.data['status'] = 'FAIL' if report.data['failures'] else 'PASS'
            finally:
                browser.close()
    except Exception as error:
        report.data['status'] = 'BLOCKED' if 'Executable doesn' in str(error) or 'browserType.launch' in str(error) else 'FAIL'
        report.data['failures'].append({'message': str(error), 'traceback': traceback.format_exc()})
    finally:
        report.flush()
    print(json.dumps({'status': report.data['status'], 'cases': len(report.data['cases']),
        'checks': report.data['passCount'], 'failures': len(report.data['failures'])}))
    return 0 if report.data['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
