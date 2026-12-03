#!/usr/bin/env python3
"""Exercise original search controls in fresh, synthetic, loopback-only profiles.

Baseline retains actual failing behavioral assertions. It exits successfully only
when all five historical focus defects and the material IME defect are observed,
every case completes, and all storage/network invariants hold. Candidate requires
every assertion to pass. No production session or authenticated endpoint is used.
"""
import argparse
import hashlib
import importlib
import json
from pathlib import Path
import subprocess
import sys
import traceback

sys.dont_write_bytecode = True

from playwright.sync_api import sync_playwright

MODULES = [
    ('projects', '#projectQuery'),
    ('quotations', '#quoteQuery'),
    ('billings', '#billingQueryFilter'),
    ('receivables', '#receivablesApp input[type="search"]:visible'),
    ('materials', '#materialQuery'),
    ('payables', '#payableQuery'),
]
VIEWPORTS = [('desktop', 1440, 1000), ('mobile', 390, 844)]
RESULT_ROWS = {
    'projects': ('#projectsApp [data-open-project]', '#projectsApp .project-mobile-card'),
    'quotations': ('#quotationsApp .quotation-desktop-list [data-quote-view]',
        '#quotationsApp .mobile-quotations [data-quote-view]'),
    'billings': ('#billingsApp .billing-desktop-list [data-billing-detail]',
        '#billingsApp .mobile-billings [data-billing-detail]'),
    # Original account nodes remain in their real grouped list even when a
    # project group is collapsed; legacy duplicate desktop/mobile rows are
    # intentionally excluded from this result count.
    'receivables': ('#receivablesApp .ar-list .ar-record', '#receivablesApp .ar-list .ar-record'),
    'materials': ('#materialsApp .materials-desktop-table [data-edit-material-master]',
        '#materialsApp .materials-mobile-list [data-edit-material-master]'),
    'payables': ('#payablesApp .payable-vendor-card', '#payablesApp .payable-vendor-card'),
}
SOURCE_FILES = ['assets/js/search-input.js', 'assets/js/projects.js',
    'assets/js/quotations.js', 'assets/js/billing.js', 'assets/js/materials.js',
    'assets/js/payables.js', 'assets/js/invoices.js', 'assets/js/app.js',
    'assets/js/erp-store.js', 'index.html']


def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True,
        separators=(',', ':')).encode()).hexdigest()


def snapshot(ui, page):
    return {'raw': ui.finance.raw(page), 'public': ui.finance.public(page),
        'webStorage': page.evaluate('''()=>Object.fromEntries(
            ['localStorage','sessionStorage'].map(k=>[k,Object.fromEntries(
            Object.keys(window[k]).sort().map(n=>[n,window[k].getItem(n)]))]))''')}


def settle(page):
    # Actual app debounce is 120–180 ms. Do not replace timers or event handlers.
    page.wait_for_timeout(280)
    page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')


def field(page, selector):
    return page.locator(selector).first


def describe(locator):
    return locator.evaluate('''e=>({value:e.value, focused:document.activeElement===e,
        start:e.selectionStart,end:e.selectionEnd,direction:e.selectionDirection,
        bound:Boolean(window.KusheSearchInput?.isBound(e))})''')


def reset(page, selector):
    field(page, selector).fill('')
    settle(page)


def search_case(page, ui, report, device, module, selector, candidate):
    label = device + '-' + module
    ui.navigate(page, device, module)
    search = field(page, selector)
    search.wait_for(state='visible')
    record = {'device': device, 'module': module, 'complete': False}
    report.data['cases'].append(record)
    if candidate:
        report.check(label + ' uses the real shared search binding',
            search.evaluate('e=>window.KusheSearchInput?.isBound(e)===true'))

    # A bound field that merely accepts text is insufficient: its callback
    # must actually update the real results. This also covers inputs bound
    # before their mobile filter bar is attached to the module root.
    view = page.locator('#' + module + 'View')
    row_selector = RESULT_ROWS[module][1 if device == 'mobile' else 0]
    before_count = page.locator(row_selector).count()
    before_results = view.inner_text()
    report.check(label + ' starts from populated synthetic result rows', before_count > 0,
        {'selector': row_selector, 'count': before_count})
    search.fill('SYN-K42-NO-MATCH-746193')
    settle(page)
    after_results = view.inner_text()
    empty_count = page.locator(row_selector).count()
    result_change = {'beforeSha256': hashlib.sha256(before_results.encode()).hexdigest(),
        'afterSha256': hashlib.sha256(after_results.encode()).hexdigest(),
        'selector': row_selector, 'beforeCount': before_count, 'unmatchedCount': empty_count,
        'changed': before_results != after_results,
        'emptyFeedback': '沒有' in after_results or '尚無' in after_results}
    record['realFiltering'] = result_change
    report.check(label + ' updates actual rendered results for an unmatched query',
        before_count > 0 and empty_count == 0 and result_change['changed']
        and result_change['emptyFeedback'], result_change)
    reset(page, selector)
    restored_count = page.locator(row_selector).count()
    result_change['restoredCount'] = restored_count
    report.check(label + ' clearing search restores every original result row',
        before_count > 0 and restored_count == before_count, result_change)

    # Ordinary physical key events pause after each letter, exposing the old
    # bug that a completed filter removes keyboard focus after the first key.
    search.fill('S')
    settle(page)
    first = describe(field(page, selector))
    record['firstDebounce'] = first
    report.check(label + ' retains keyboard focus after filtering', first['focused'], first)
    page.keyboard.type('Y')
    settle(page)
    page.keyboard.type('N')
    settle(page)
    continuous = describe(field(page, selector))
    record['continuous'] = continuous
    report.check(label + ' accepts consecutive keys across debounce',
        continuous['value'] == 'SYN' and continuous['focused'], continuous)

    # Editing the middle must retain the exact insertion position, including
    # the existing payable search which previously forced the caret to the end.
    field(page, selector).fill('SYN')
    settle(page)
    field(page, selector).evaluate('e=>{e.focus();e.setSelectionRange(1,2)}')
    page.keyboard.type('Z')
    settle(page)
    middle = describe(field(page, selector))
    record['middle'] = middle
    report.check(label + ' keeps the middle edit value and insertion point',
        middle['value'] == 'SZN' and middle['focused'] and
        middle['start'] == middle['end'] == 2, middle)
    field(page, selector).evaluate('''e=>{e.focus();e.setSelectionRange(0,2,'backward');
        e.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:null}));}''')
    settle(page)
    selection = describe(field(page, selector))
    record['selection'] = selection
    report.check(label + ' keeps selection start end and direction',
        selection['focused'] and selection['start'] == 0 and
        selection['end'] == 2 and selection['direction'] == 'backward', selection)

    # Do not steal focus back from a stable header control while a search is
    # pending. The target is outside the module renderer on both viewport sizes.
    header = '#mobileMenuButton' if device == 'mobile' else '#globalSearch'
    field(page, selector).evaluate('''(e,header)=>{e.focus();e.value='SYN';
        e.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'N'}));
        document.querySelector(header).focus();}''', header)
    settle(page)
    moved = page.locator(header).evaluate('e=>document.activeElement===e')
    record['movedFocusPreserved'] = moved
    report.check(label + ' does not steal focus after the user moves away', moved)

    # A prior Latin key schedules a timer immediately before IME composition.
    # Dispatch actual DOM composition/input events; do not call or replace the
    # implementation under test. The original input must survive mid-composition.
    reset(page, selector)
    field(page, selector).evaluate('''e=>{window.__k42ImeInput=e;e.focus();e.value='X';
        e.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'X'}));
        e.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:''}));
        e.value='Xㄘ';e.dispatchEvent(new InputEvent('input',{bubbles:true,
          inputType:'insertCompositionText',data:'ㄘ',isComposing:true}));}''')
    settle(page)
    ime = page.evaluate('''()=>({connected:__k42ImeInput.isConnected,
        focused:document.activeElement===__k42ImeInput,value:__k42ImeInput.value})''')
    record['composing'] = ime
    report.check(label + ' cancels pending filtering while IME is composing',
        ime['connected'] and ime['focused'] and ime['value'] == 'Xㄘ', ime)
    page.evaluate('''()=>{const e=__k42ImeInput;e.value='合成';
        e.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'合成'}));
        e.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'合成'}));}''')
    settle(page)
    completed = describe(field(page, selector))
    record['compositionEnd'] = completed
    report.check(label + ' applies final Chinese text and retains focus',
        completed['value'] == '合成' and completed['focused'], completed)

    # Late events from the previous input must not navigate, steal focus or
    # overwrite a query after the module has been deactivated and reactivated.
    field(page, selector).evaluate('''(e,header)=>{window.__k42RetiredInput=e;
        e.focus();e.value='SYN';e.dispatchEvent(new InputEvent('input',{bubbles:true,data:'N'}));
        window.KushePhase1.navigate('dashboard');document.querySelector(header).focus();
        e.value='STALE-K42';e.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'STALE-K42'}));
        e.dispatchEvent(new InputEvent('input',{bubbles:true,data:'STALE-K42'}));}''', header)
    settle(page)
    route = page.evaluate('()=>document.body.dataset.route')
    stale_focus = page.locator(header).evaluate('e=>document.activeElement===e')
    report.check(label + ' pending callback cannot leave the next module', route == 'dashboard', route)
    report.check(label + ' pending callback cannot steal focus from the next module', stale_focus)
    ui.navigate(page, device, module)
    value = field(page, selector).input_value()
    record['queryAfterReturn'] = value
    report.check(label + ' detached input cannot overwrite the current query', value == 'SYN', value)
    reset(page, selector)
    record['complete'] = True


def customer_case(page, ui, report, device, candidate):
    ui.navigate(page, device, 'projects')
    page.locator('#manageCustomers').click()
    selector = '[data-customer-manager-body] .customer-manager-search input'
    search = field(page, selector)
    search.wait_for(state='visible')
    if candidate:
        report.check(device + ' customer dialog uses shared search binding',
            search.evaluate('e=>window.KusheSearchInput?.isBound(e)===true'))
    search.fill('SYN')
    settle(page)
    field(page, selector).evaluate('e=>{e.focus();e.setSelectionRange(1,2)}')
    page.keyboard.type('Z')
    settle(page)
    state = describe(field(page, selector))
    report.check(device + ' customer dialog keeps the middle caret',
        state['value'] == 'SZN' and state['focused'] and state['start'] == state['end'] == 2, state)
    # Closing a pending search never reopens the customer dialog.
    field(page, selector).fill('pending')
    page.locator('.customer-manager-modal [data-close-detail]').first.click()
    settle(page)
    report.check(device + ' closed customer search never reopens its dialog',
        page.locator('.customer-manager-modal').count() == 0)


def invoice_case(page, ui, report, device):
    ui.navigate(page, device, 'invoices')
    search = page.locator('#invoiceQuery')
    search.wait_for(state='visible')
    report.check(device + ' invoice search uses real shared binding',
        search.evaluate('e=>window.KusheSearchInput?.isBound(e)===true'))
    search.fill('A')
    settle(page)
    page.keyboard.type('B')
    settle(page)
    actual = describe(search)
    report.check(device + ' invoice search keeps consecutive typing',
        actual['value'] == 'AB' and actual['focused'], actual)
    search.fill('')
    settle(page)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--mode', choices=['baseline', 'candidate'], required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--browser')
    args = parser.parse_args()
    args.source = args.source.resolve()
    args.output = args.output.resolve()
    candidate = args.mode == 'candidate'
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(args.source / '.p41-k35-tests'))
    ui = importlib.import_module('interface_acceptance')
    if ui.ROOT.resolve() != args.source:
        raise RuntimeError('UI harness resolved to a different source tree')
    report = ui.Report(args.output, baseline=not candidate)
    report.data.update(schema='kushe-k42-search-ui-v1', source=str(args.source),
        mode=args.mode, formSubmissions=0, implementationReplaced=False,
        syntheticCompositionEvents=True, realImeKeyboardTested=False,
        actualPhoneTested=False, productionDataTouched=False,
        sourceSha256={f: hashlib.sha256((args.source/f).read_bytes()).hexdigest()
            for f in SOURCE_FILES if (args.source/f).exists()},
        headCommit=subprocess.check_output(['git','rev-parse','HEAD'],cwd=args.source,text=True).strip(),
        storageEvidence={})
    invariant_checks = []
    try:
        styles, scripts, body = ui.paths_and_dom()
        if candidate:
            report.check('candidate index loads the actual shared helper before its consumers',
                'assets/js/search-input.js' in scripts and all(
                    scripts.index('assets/js/search-input.js') < scripts.index(f)
                    for f in ['assets/js/projects.js','assets/js/quotations.js',
                        'assets/js/billing.js','assets/js/materials.js',
                        'assets/js/payables.js','assets/js/invoices.js']))
        with ui.make_server(styles, scripts) as server, sync_playwright() as runtime:
            launch = {'headless': True}
            if args.browser:
                launch['executable_path'] = args.browser
            browser = runtime.chromium.launch(**launch)
            try:
                for device, width, height in VIEWPORTS:
                    with browser.new_context(viewport={'width':width,'height':height},
                            is_mobile=device=='mobile',has_touch=device=='mobile',
                            locale='zh-TW',timezone_id='Asia/Taipei',service_workers='block') as context:
                        page = ui.seed_and_install(context, server, report, device, styles, scripts, body)
                        initial = snapshot(ui, page)
                        dump(args.output/(device+'-storage-before.json'), initial)
                        page.evaluate('''()=>{window.__k42SearchCommits=0;
                            window.addEventListener('kushe:data-updated',()=>__k42SearchCommits++);}''')
                        for module, selector in MODULES:
                            search_case(page, ui, report, device, module, selector, candidate)
                        customer_case(page, ui, report, device, candidate)
                        if candidate:
                            invoice_case(page, ui, report, device)
                        final = snapshot(ui, page)
                        dump(args.output/(device+'-storage-after.json'), final)
                        equal = initial == final
                        commits = page.evaluate('()=>__k42SearchCommits')
                        report.data['storageEvidence'][device] = {
                            'before':digest(initial),'after':digest(final),'equal':equal,'commits':commits}
                        report.check(device+' complete persisted/public/web storage is unchanged', equal)
                        report.check(device+' emits no business update event', commits == 0)
                        invariant_checks.extend([equal, commits == 0])
                        report.flush()
            finally:
                browser.close()
        safe = not report.data['externalRequests'] and not report.data['pageErrors']
        report.check('all requests are exact owned loopback GET resources', not report.data['externalRequests'], report.data['externalRequests'])
        report.check('no uncaught page errors', not report.data['pageErrors'], report.data['pageErrors'])
        complete = len(report.data['cases']) == 12 and all(c['complete'] for c in report.data['cases'])
        report.check('all twelve module and viewport profiles completed', complete)
        if candidate:
            success = all(c['passed'] for c in report.data['checks'])
            report.data['status'] = 'PASS' if success else 'FAIL'
        else:
            primary = [c for c in report.data['cases'] if c['module'] != 'payables']
            material = [c for c in report.data['cases'] if c['module'] == 'materials']
            observed = len(primary) == 10 and all(not c['firstDebounce']['focused'] for c in primary)
            observed = observed and len(material) == 2 and all(not c['composing']['connected'] for c in material)
            success = observed and complete and safe and all(invariant_checks)
            report.data['baselineDefectsReproduced'] = observed
            report.data['status'] = 'BASELINE_DEFECTS_REPRODUCED' if success else 'BASELINE_INCOMPLETE'
            report.data['baselineMeaning'] = 'Behavioral FAIL assertions are retained; successful execution means known defects were observed with unchanged synthetic data, not that the original UI passed.'
    except Exception as exc:
        success = False
        report.data['status'] = 'ERROR'
        report.data['error'] = {'type':type(exc).__name__,'message':str(exc),'traceback':traceback.format_exc()}
        report.data['exception'] = report.data['error']
    report.flush()
    print(json.dumps({k: report.data.get(k) for k in ['status','mode','headCommit',
        'passCount','failCount','baselineDefectsReproduced','storageEvidence','error']},ensure_ascii=False,indent=2))
    return 0 if success else 1


if __name__ == '__main__':
    raise SystemExit(main())
