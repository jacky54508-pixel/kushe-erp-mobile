#!/usr/bin/env python3
"""Owner-review PDFs from exact candidate renderers and original company seals.

Only the customer, project and transaction content are newly invented. The real
print producer supplies the company heading; the real renderer fetches the
unchanged enterprise source and performs its existing seal preparation. No ERP
Store, account, historical backup or production service is loaded.
"""
import argparse
import base64
from io import BytesIO
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
import traceback
from urllib.parse import quote

from PIL import Image
from playwright.sync_api import sync_playwright
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k29-tests'))
from pdf_support import Report, Server, browser_options, restrict
from acceptance_assertions import check_formal_document, compact

DATE = '2026-11-29'
ASSETS = (
    'billing-print.html', 'enterprise/index.html',
    'assets/css/p40-16cd-mint-quotation-billing.css',
    'assets/css/p41-quote-pagination.css', 'assets/css/p41-k31-formal-documents.css',
    'assets/js/display-sort.js', 'assets/js/external-billing-invoice.js',
    'assets/js/billing-adjustment-print.js', 'assets/js/p41-quote-pagination.js',
    'assets/js/billing-print.js',
)
PROBE = """window.__previewWrites=[];window.__previewPrintCalls=0;
window.print=()=>window.__previewPrintCalls++;
for(const method of ['setItem','removeItem','clear'])Storage.prototype[method]=function(){
  __previewWrites.push(method);throw Error('OWNER_PREVIEW_STORAGE_WRITE_FORBIDDEN');
};
IDBFactory.prototype.open=function(){__previewWrites.push('indexedDB.open');throw Error('OWNER_PREVIEW_IDB_FORBIDDEN')};
"""
BRIDGE = b'''<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8">
<title>K32 owner preview producer</title><link rel="icon" href="data:,"></head><body>
<script>window.KuSheERPStore={getState:()=>window.__previewState};</script>
<script src="assets/js/display-sort.js"></script>
<script src="assets/js/billing-print.js"></script></body></html>'''


def sha(value):
    return hashlib.sha256(value).hexdigest()


def original_seal(enterprise):
    text = enterprise.decode('utf-8')
    start = text.index('const companySealAsset=')
    end = re.search(r';\r?\n', text[start:])
    assert end is not None, 'Original company seal declaration must be complete'
    encoded = ''.join(re.findall(r"'([^']*)'", text[start:start + end.start()]))
    prefix = 'data:image/png;base64,'
    assert encoded.startswith(prefix)
    raw = base64.b64decode(encoded[len(prefix):], validate=True)
    with Image.open(BytesIO(raw)) as image:
        assert image.format == 'PNG'
        size = list(image.size)
    return {'originalPngSha256': sha(raw), 'dataUrlSha256': sha(encoded.encode()),
            'bytes': len(raw), 'dimensions': size,
            'preparation': 'Unchanged production renderer decodes the original PNG and applies its existing near-white background preparation.'}


def fixture(kind):
    rows = [
        {'house': '示例 A1', 'item': '室內鋁窗美容', 'unit': '戶', 'qty': 1,
         'price': 15000, 'amount': 15000, 'note': '示例施工範圍：室內鋁窗局部修繕。'},
        {'house': '示例 A1', 'item': '玄關門框修繕', 'unit': '樘', 'qty': 2,
         'price': 1200, 'amount': 2400, 'note': '示例施工範圍：門框表面局部修補。'},
        {'house': '示例 A2', 'item': '公共區域局部修補', 'unit': '式', 'qty': 1,
         'price': 3500, 'amount': 3500, 'note': '示例項目與金額僅供版面確認。'},
    ]
    for row in rows:
        row.update(pricingType='actual', priceSource='manual')
        if kind == 'quotation':
            row['house'] = ''
    return {
        'id': 'OWNER-PREVIEW-' + kind.upper(), 'number': 'PREVIEW-NOT-A-BUSINESS-RECORD',
        'customerName': '版面預覽測試客戶（虛構）',
        'projectName': '版面預覽測試案場（虛構）',
        'date': DATE, 'pricingMode': 'actual', 'taxMode': '未稅',
        'invoiceStatus': 'invoice_pending', 'lines': rows,
        'amount': 20900, 'tax': 1045, 'grossTotal': 21945, 'total': 21945,
        'retention': 0,
        'publicNote': '本文件僅供版面預覽；客戶、案場、施工內容、數量及金額均為虛構，非正式報價或請款。\n'
                      '施工範圍及數量依雙方書面確認。',
    }


def ready(page):
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        facts = page.evaluate('()=>({ready:window.__billingPrintReady===true,error:window.__billingPrintError||null})')
        if facts['error']:
            raise AssertionError(facts)
        if facts['ready']:
            page.evaluate('async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))}')
            return
        time.sleep(.05)
    raise AssertionError('Exact renderer did not become print-ready')


def build_preview(browser, server, report, root, kind, seal):
    label = '報價單' if kind == 'quotation' else '請款單'
    stem = 'K32_' + label + '版面預覽'
    record = fixture(kind)
    context = browser.new_context(viewport={'width': 1366, 'height': 1100}, service_workers='block')
    restrict(context, server, report, stem)
    context.add_init_script(PROBE)
    try:
        page = context.new_page()
        page.goto(server.origin + '/owner-preview.html')
        state = {'settings': {}, 'quotationPrices': [], 'billings': [record] if kind == 'billing' else [],
                 'quotations': [record] if kind == 'quotation' else []}
        result = page.evaluate('''({kind,state,record})=>{
          const freeze=x=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x)}return x};
          window.__previewState=freeze(state);const source=JSON.stringify(record);freeze(record);
          const bridge=kind==='quotation'?KusheQuotationPrint:KusheBillingPrint;
          const view=bridge.buildExternalView(record);
          return {view,sourceUnchanged:JSON.stringify(record)===source,writes:__previewWrites};
        }''', {'kind': kind, 'state': state, 'record': record})
        view = result['view']
        report.check(stem + ': real producer preserves frozen synthetic input without persistence',
                     result['sourceUnchanged'] and result['writes'] == [])
        report.check(stem + ': actual producer supplies original company identity',
                     view['company']['name'] == '酷舍企業有限公司' and view['company']['taxId'] == '82980636')
        encoded = quote(base64.b64encode(json.dumps(view, ensure_ascii=False).encode()).decode(), safe='')
        page.goto(server.origin + '/billing-print.html?print=0#' + encoded)
        ready(page)
        report.check(stem + ': actual renderer retains exact producer document', page.evaluate('()=>d') == view)
        dimensions = page.locator('#formalCompanySeal').evaluate('(image)=>[image.naturalWidth,image.naturalHeight]')
        report.check(stem + ': original company seal retains its decoded dimensions', dimensions == seal['dimensions'], dimensions)
        page.emulate_media(media='print')
        ready(page)
        pdf = report.output / (stem + '.pdf')
        pdf.write_bytes(page.pdf(format='A4', print_background=True, prefer_css_page_size=True))
        reader = PdfReader(pdf)
        report.check(stem + ': short preview is one complete A4 page', len(reader.pages) == 1 and all(
            594 <= float(p.mediabox.width) <= 596 and 841 <= float(p.mediabox.height) <= 843 for p in reader.pages))
        check_formal_document(page, report, stem, pdf)
        text = subprocess.check_output(['pdftotext', '-layout', '-enc', 'UTF-8', str(pdf), '-'],
                                       timeout=30).decode('utf-8') if shutil.which('pdftotext') else '\n'.join(p.extract_text() or '' for p in reader.pages)
        report.check(stem + ': PDF keeps every fixture item, note and explicit preview identity',
                     all(compact(value) in compact(text) for value in [
                         view['company']['name'], view['customer'], view['project'], view['publicNote'],
                         *[row['item'] for row in view['lines']]]))
        if kind == 'billing':
            report.check(stem + ': billing PDF preserves all fixture money and item summary',
                         all(value in compact(text) for value in ('$20,900', '$1,045', '$21,945', '施工項目彙總')))
        report.check(stem + ': print remains strictly read-only', page.evaluate('()=>__previewWrites') == [])
        (report.output / (stem + '-text.txt')).write_text(text, encoding='utf-8')
        if shutil.which('pdftoppm'):
            subprocess.run(['pdftoppm', '-f', '1', '-l', '1', '-singlefile', '-scale-to', '1800',
                            '-png', str(pdf), str(report.output / stem)], check=True, capture_output=True, timeout=60)
            image_kind = 'actual-pdf-render'
        else:
            page.screenshot(path=str(report.output / (stem + '.png')), full_page=True)
            image_kind = 'actual-renderer-print-media-screenshot; independent PDF raster review pending'
        report.data.setdefault('ownerPreviews', []).append({
            'kind': kind, 'pdf': pdf.name, 'pdfSha256': sha(pdf.read_bytes()), 'png': stem + '.png',
            'imageKind': image_kind, 'pageCount': len(reader.pages), 'company': view['company'],
            'fixtureOnly': True, 'sourceDate': DATE, 'companySeal': seal,
        })
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    root = args.root.resolve()
    report = Report(args.output.resolve(), 'k32-owner-document-previews-v1')
    report.data.update(syntheticBusinessData=True, originalCompanyIdentityAndSeal=True,
                       headCommit=subprocess.check_output(['git', '-C', str(root), 'rev-parse', 'HEAD'], text=True).strip(),
                       sourceFiles={name: sha((root / name).read_bytes()) for name in ASSETS})
    try:
        resources = {'/owner-preview.html': (BRIDGE, 'text/html; charset=utf-8'), '/favicon.ico': (b'', 'image/x-icon')}
        for name in ASSETS:
            mime = 'text/html' if name.endswith('.html') else 'text/css' if name.endswith('.css') else 'text/javascript'
            resources['/' + name] = ((root / name).read_bytes(), mime + '; charset=utf-8')
        seal = original_seal(resources['/enterprise/index.html'][0])
        report.data['originalCompanySeal'] = seal
        with Server(resources) as server, sync_playwright() as playwright:
            browser = playwright.chromium.launch(**browser_options())
            try:
                for kind in ('quotation', 'billing'):
                    build_preview(browser, server, report, root, kind, seal)
            finally:
                browser.close()
            report.data['requestedPaths'] = sorted(set(server.requests))
        report.check('all preview requests remain in the exact loopback allowlist', not report.data['externalRequests'])
        report.check('no unhandled renderer errors', not report.data['pageErrors'], report.data['pageErrors'])
        report.data['status'] = 'OWNER_PREVIEWS_PASS'
        return 0
    except Exception as error:
        report.data.update(status='BLOCKED', error={'type': type(error).__name__, 'message': str(error),
                                                  'traceback': traceback.format_exc()})
        traceback.print_exc()
        return 1
    finally:
        report.flush()
        print(json.dumps({key: report.data[key] for key in ('status', 'passCount', 'failCount')}, ensure_ascii=False))


if __name__ == '__main__':
    raise SystemExit(main())
