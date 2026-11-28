#!/usr/bin/env python3
"""Explicit formal-presentation successor; historical test files stay immutable.

Exact, unique source edits below supersede only logo-presence and billing-pixel
identity requirements that conflict with the user's new style. Every source
transformation is included as a unified diff in the acceptance artifacts.
"""
import argparse
import base64
from collections import Counter
import difflib
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import traceback
import types
from urllib.parse import quote

from formal_assertions import FORMAL_CSS, VERSION, check_formal_document, is_candidate

PREDECESSOR = '99c2176c8eaf8a5fb1b5b0ba85250fa4962086a6'
HELPER = 'assets/js/billing-adjustment-print.js'
EVIDENCE = {'schema': 'k31-formal-explicit-presentation-successor-v1', 'predecessor': PREDECESSOR,
            'historicalFilesModified': False, 'productionDataTouched': False, 'sourceAdapters': []}


def load_derived(root, relative, name, edits=()):
    path = root / relative
    raw = path.read_bytes()
    baseline = subprocess.check_output(['git', '-C', str(root), 'show', PREDECESSOR + ':' + relative])
    if raw != baseline:
        raise AssertionError('Historical verification file changed: ' + relative)
    original = raw.decode('utf-8')
    changed = original
    for reason, old, new in edits:
        if changed.count(old) != 1:
            raise AssertionError('Explicit successor patch must match once: ' + reason)
        changed = changed.replace(old, new, 1)
    EVIDENCE['sourceAdapters'].append({'path': relative, 'sha256': hashlib.sha256(raw).hexdigest(),
        'derivedSha256': hashlib.sha256(changed.encode()).hexdigest(),
        'authorizedChanges': [reason for reason, _, _ in edits],
        'diff': ''.join(difflib.unified_diff(original.splitlines(keepends=True), changed.splitlines(keepends=True),
                                         fromfile=relative, tofile=relative + ' (formal successor)'))})
    module = types.ModuleType(name)
    module.__file__ = str(path)
    module.__dict__.update(check_formal_document=check_formal_document, is_candidate=is_candidate)
    sys.modules[name] = module
    exec(compile(changed, str(path) + '::<formal-successor>', 'exec'), module.__dict__)
    return module


def adjusted(root):
    sys.path.insert(0, str(root / '.p41-k31-tests'))
    old = "    report.check(name + ': logo and company seal are painted in actual PDF', sum(pdf_image_paints(report.qa / (name + '.pdf'))) >= 2)"
    historical = "            _, text, _ = artifact_pdf(printed, report.qa / (name + '.pdf'))"
    module = load_derived(root, '.p41-k31-tests/browser_print.py', 'formal_adjusted_routes', [
        ('replace requested logo paint with no-logo plus retained actual seal and formal layout', old,
         "    check_formal_document(page, report, name, report.qa / (name + '.pdf'))"),
        ('also verify historical saved-copy formal presentation and actual seal', historical,
         historical + "\n            check_formal_document(printed, report, name, report.qa / (name + '.pdf'))")])
    module.PRINT_PATHS.append(FORMAL_CSS)
    EVIDENCE['resourceExtensions'] = [FORMAL_CSS]
    return module


def dense(root):
    sys.path.insert(0, str(root / '.p41-k29-tests'))
    old = "        report.check(name + ': PDF actually paints logo and company seal', sum(image_paints) >= 2, image_paints)"
    new = "        if version == 'after':\n            check_formal_document(page, report, name, report.qa / (name + '.pdf'))\n        else:\n    " + old
    decoded = "            report.check(name + ': logo and seal are decoded before auto-print', page.evaluate('()=>[...document.querySelectorAll(\"#formalCompanyLogo,#formalCompanySeal\")].every(i=>i.complete&&i.naturalWidth>0&&i.naturalHeight>0)'))"
    decoded_new = "            if version == 'after':\n                check_formal_document(page, report, name)\n            else:\n    " + decoded
    painted = "            fields = bundle_pdf_fields(text)"
    module = load_derived(root, '.p41-k29-tests/pdf_acceptance.py', 'formal_dense_routes', [
        ('candidate has no logo and retains real seal; pinned before still checks both images', old, new),
        ('candidate bundle validates exact no-logo seal-only readiness; before retains legacy check', decoded, decoded_new),
        ('candidate bundle PDF verifies formal style and painted seal', painted,
         "            if version == 'after':\n                check_formal_document(page, report, name, report.qa / (name + '.pdf'))\n" + painted)])
    source = module.source
    module.FILES += [HELPER, FORMAL_CSS]

    def with_resources(base, path, version):
        if path in (HELPER, FORMAL_CSS):
            return b'/* Not referenced by pinned historical baseline. */\n' if version == 'before' else (base / path).read_bytes()
        return source(base, path, version)

    module.source = with_resources
    EVIDENCE['resourceExtensions'] = [HELPER, FORMAL_CSS]
    return module


def billing_style_comparison(checks, browser, server, report, merged=False):
    """The old billing screenshot-identity contract is explicitly superseded.

    Compare every displayed table cell, summary and source note against baseline,
    all exact payload values, actual PDF monetary tokens and original work labels.
    Candidate must adopt the new visible style and preserve storage unchanged.
    """
    from pdf_support import artifact_pdf
    from pdf_acceptance import text_key
    name = 'formal-billing-merged' if merged else 'formal-billing-single'
    document = checks.billing_document(merged)
    context = checks.fresh_context(browser, server, report)
    before, after = context.new_page(), context.new_page()
    try:
        before.goto(checks.url_for(server.origin, 'baseline', document))
        after.goto(checks.url_for(server.origin, 'candidate', document))
        checks.ready(before)
        checks.ready(after)
        snapshot = '''()=>({tables:[...document.querySelectorAll('#paper table')].map(table=>[...table.rows].map(row=>[...row.cells].map(cell=>cell.textContent))),summary:[...document.querySelectorAll('#paper .summary-row')].map(row=>row.textContent),notes:[...document.querySelectorAll('#paper .note')].map(node=>node.textContent)})'''
        report.check(name + ': all original table cells summaries and public notes remain exact', before.evaluate(snapshot) == after.evaluate(snapshot))
        report.check(name + ': quotation paginator stays off billing', after.locator(checks.PAGE).count() == 0)
        for viewport in ({'width': 1366, 'height': 950}, {'width': 390, 'height': 844}):
            after.set_viewport_size(viewport)
            after.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
            after.screenshot(path=str(report.output / (name + '-' + str(viewport['width']) + '.png')), full_page=True)
            check_formal_document(after, report, name + '-' + str(viewport['width']))
            report.check(name + ': formal preview stays within ' + str(viewport['width']) + 'px viewport',
                         after.evaluate('()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2'))
        readings = []
        for version, page in (('before', before), ('after', after)):
            page.set_viewport_size({'width': 1366, 'height': 950})
            page.emulate_media(media='print')
            path = report.output / (name + '-' + version + '.pdf')
            count, text, boxes = artifact_pdf(page, path)
            compact = text_key(text)
            readings.append({'money': dict(Counter(re.findall(r'\$[\d,]+(?:\.\d+)?', compact))),
                'items': {line['item']: compact.count(text_key(line['item'])) for line in document['lines']}})
            report.check(name + ': actual ' + version + ' PDF keeps A4 paper and complete original items',
                         count >= 1 and all(594 <= width <= 596 and 841 <= height <= 843 for width, height in boxes)
                         and all(value >= 1 for value in readings[-1]['items'].values())
                         and text_key(document['publicNote']) in compact and '客戶簽章' in compact and '公司大小章' in compact)
            if version == 'after':
                check_formal_document(page, report, name, path)
                report.check(name + ': short three-row ordinary bill stays on one complete page', merged or count == 1, count)
        report.check(name + ': actual PDF preserves exact monetary tokens and every item occurrence', readings[0] == readings[1], readings)
        report.check(name + ': original billing payload and storage remain unchanged',
                     after.evaluate('()=>d') == document and after.evaluate('()=>window.__p41WriteAttempts') == [])
    finally:
        context.close()


def quotations(root):
    sys.path.insert(0, str(root / '.p41-k29-tests'))
    module = load_derived(root, '.p41-k27-tests/test_quote_export_route.py', 'formal_quote_routes')
    module.EXPECTED_VERSION = VERSION
    EVIDENCE['quotationVersion'] = {'old': 'p41-k27-quote-export-20261127-4', 'expectedCurrent': VERSION,
                                  'reason': 'both actual producer and caller identify the new published template'}

    def load_checks(base):
        path = base / '.p41-quote-tests/test_quotation_pagination.py'
        content = path.read_text(encoding='utf-8')
        start = content.index("    report.check(name + ': original logo and seal IDs remain unique'")
        end = content.index('    if actual:\n', start)
        old = content[start:end]
        new = "    if is_candidate(page):\n        check_formal_document(page, report, name)\n    else:\n" + ''.join('    ' + line for line in old.splitlines(keepends=True))
        checks = load_derived(base, '.p41-quote-tests/test_quotation_pagination.py', 'formal_quote_checks', [
            ('candidate explicitly removes logo and retains decoded seal; baseline logo assertions preserved', old, new)])
        checks.BASE = module.BASE
        checks.billing_comparison = lambda browser, server, report, merged=False: billing_style_comparison(checks, browser, server, report, merged)
        EVIDENCE['billingVisualIdentitySuccessor'] = 'new billing_style_comparison preserves exact tables, notes, payload, money tokens and item counts, checks current formal presentation, A4 and real seal'
        return checks

    module.load_checks = load_checks
    server_base = module.FixtureServer

    class FixtureServer(server_base):
        def __init__(self, base, output, checks):
            super().__init__(base, output, checks)
            for path in (HELPER, FORMAL_CSS):
                self.assets.add(path)
                self.baseline[path] = b'/* Not referenced by historical baseline. */\n'
            EVIDENCE['servedCandidateSources'] = {path: hashlib.sha256((base / path).read_bytes()).hexdigest() for path in sorted(self.assets)}

    module.FixtureServer = FixtureServer
    signature_pdf = module.verify_signature_date_pdf

    def with_formal_pdf(checks, original, report, name, page, metrics, output, *args, **kwargs):
        count = signature_pdf(checks, original, report, name, page, metrics, output, *args, **kwargs)
        check_formal_document(page, report, name, output / (name + '.pdf'))
        return count

    module.verify_signature_date_pdf = with_formal_pdf
    EVIDENCE['resourceExtensions'] = [HELPER, FORMAL_CSS]
    return module


def asset_independence(root, output):
    """Removing the logo must remove its fetch/decode precondition, not the seal."""
    sys.path.insert(0, str(root / '.p41-k29-tests'))
    from playwright.sync_api import sync_playwright
    from pdf_support import Report, Server, browser_options, restrict, synthetic_assets, artifact_pdf
    checks = load_derived(root, '.p41-quote-tests/test_quotation_pagination.py', 'formal_asset_fixture')
    legacy = load_derived(root, '.p41-k29-tests/pdf_acceptance.py', 'formal_asset_bundle_fixture')
    report = Report(output, 'k31-formal-seal-only-readiness-v1')
    resources = {'/favicon.ico': (b'', 'image/x-icon')}
    paths = set(legacy.FILES) | {HELPER, FORMAL_CSS}
    for path in paths:
        mime = 'text/html' if path.endswith('.html') else 'text/css' if path.endswith('.css') else 'text/javascript'
        resources['/' + path] = ((root / path).read_bytes(), mime + '; charset=utf-8')
    assets = synthetic_assets().decode()
    seal_only = '\n'.join(line for line in assets.splitlines() if line.startswith('const companySealAsset=')) + '\n'
    assert 'companyLogoAsset' not in seal_only and len(seal_only) > 1024
    resources['/enterprise/index.html'] = (seal_only.encode(), 'text/html')
    report.data['sources'] = {path: hashlib.sha256((root / path).read_bytes()).hexdigest() for path in sorted(paths)}
    probe = "window.__formalPrintCalls=0;window.__formalWrites=[];window.print=()=>__formalPrintCalls++;for(const m of ['setItem','removeItem','clear'])Storage.prototype[m]=()=>{__formalWrites.push(m);throw Error('FORMAL_NO_WRITE')};IDBFactory.prototype.open=()=>{__formalWrites.push('IDB');throw Error('FORMAL_NO_IDB')};"
    try:
        with Server(resources) as server, sync_playwright() as playwright:
            browser = playwright.chromium.launch(**browser_options())
            try:
                for kind in ('billing', 'quotation', 'bundle'):
                    for corrupt in (False, True):
                        name = kind + ('-corrupt-seal-blocked' if corrupt else '-logo-absent-seal-ready')
                        context = browser.new_context(viewport={'width': 1366, 'height': 950}, service_workers='block')
                        restrict(context, server, report, name)
                        context.add_init_script(probe)
                        try:
                            if corrupt:
                                content = "const companySealAsset='data:image/png;base64," + 'x' * 1800 + "';\n"
                                context.route('**/enterprise/index.html', lambda route: route.fulfill(status=200, body=content))
                            document = legacy.bundle_document() if kind == 'bundle' else checks.quote_document(3, 'actual', 'SYN-FORMAL-NOTE 完整備註保留') if kind == 'quotation' else checks.billing_document()
                            path = 'billing-bundle-print.html' if kind == 'bundle' else 'billing-print.html'
                            encoded = quote(base64.b64encode(json.dumps(document, ensure_ascii=False).encode()).decode(), safe='')
                            page = context.new_page()
                            page.goto(server.origin + '/' + path + '?print=1#' + encoded)
                            if corrupt:
                                page.locator('#sealLoadError').wait_for()
                                page.evaluate('()=>printDocument()')
                                report.check(name + ': missing usable seal blocks manual and automatic print',
                                    page.locator('#safePrintButton').is_disabled() and page.evaluate('()=>__formalPrintCalls===0&&window.__billingPrintReady!==true&&window.__billingBundlePrintReady!==true'))
                            else:
                                page.wait_for_function('()=>__formalPrintCalls===1||window.__billingPrintError||window.__billingBundlePrintError')
                                ready = page.evaluate('()=>({calls:__formalPrintCalls,billing:window.__billingPrintReady===true,bundle:window.__billingBundlePrintReady===true,error:window.__billingPrintError||window.__billingBundlePrintError||null})')
                                report.check(name + ': absent logo reaches verified readiness without a renderer error',
                                             ready['calls'] == 1 and (ready['billing'] or ready['bundle']) and not ready['error'], ready)
                                page.emulate_media(media='print')
                                target = report.qa / (name + '.pdf')
                                pages, text, boxes = artifact_pdf(page, target)
                                report.check(name + ': absent logo asset does not block one-page A4 document', pages == 1 and all(594 <= w <= 596 and 841 <= h <= 843 for w, h in boxes), {'pages': pages})
                                check_formal_document(page, report, name, target)
                                page.evaluate('()=>printDocument()')
                                report.check(name + ': seal-only manual print stays on verified ready gate', page.evaluate('()=>__formalPrintCalls') == 2)
                            report.check(name + ': rendering leaves payload exact and performs no persistence writes', page.evaluate('()=>location.pathname.endsWith("billing-bundle-print.html")?data:d') == document and page.evaluate('()=>__formalWrites') == [])
                            page.screenshot(path=str(report.qa / (name + '.png')), full_page=True)
                            report.data['cases'].append(name)
                        finally:
                            context.close()
                report.check('all asset-only cases stay on enumerated loopback', not report.data['externalRequests'], report.data['externalRequests'])
                report.check('all asset-only cases have no uncaught browser errors', not report.data['pageErrors'], report.data['pageErrors'])
                report.data['status'] = 'PASS'
            finally:
                browser.close()
    except Exception as error:
        report.data['status'] = 'FAIL'
        report.data['failure'] = {'message': str(error), 'traceback': traceback.format_exc()}
    finally:
        report.flush()
    print(json.dumps({'status': report.data['status'], 'cases': len(report.data['cases']), 'checks': report.data['passCount']}))
    return 0 if report.data['status'] == 'PASS' else 1


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--suite', choices=('adjusted', 'dense', 'quotations', 'assets'), required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    root, output = args.root.resolve(), args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    try:
        if args.suite == 'assets':
            return asset_independence(root, output)
        module = {'adjusted': adjusted, 'dense': dense, 'quotations': quotations}[args.suite](root)
        sys.argv = [str(module.__file__), '--root', str(root), '--output', str(output)]
        return module.main() or 0
    finally:
        (output / 'PRESENTATION_SUCCESSOR.json').write_text(json.dumps(EVIDENCE, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    raise SystemExit(main())
