#!/usr/bin/env python3
"""K42 U09: original quotation editor, local synthetic Store, no submission.

Run the exact same native interaction sequence against K41 and the candidate.
Baseline defects stay failed assertions; a baseline run succeeds only when the
known column mismatch is reproduced and every safety/operation check passes.
The candidate must preserve the original financial/field trace exactly.
"""
import argparse
import hashlib
import importlib
import json
from pathlib import Path
import subprocess
import sys
import traceback

from playwright.sync_api import sync_playwright

sys.dont_write_bytecode = True
VIEWPORTS = {'desktop': (1440, 1000), 'mobile': (390, 844)}
RELEASE = '3459e4bb97138743f6b35935d4c9fba8c0040f7a'


def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2,
                               allow_nan=False) + '\n', encoding='utf-8')


def snapshot(ui, page, all_storage):
    return {'memory': ui.finance.public(page), 'primaryAndMirrors': ui.finance.raw(page),
            'allOriginStorage': page.evaluate(all_storage)}


READ_EDITOR = r'''form => {
 const table=form.querySelector('.quotation-lines-table');
 const headers=[...table.querySelectorAll('thead th')];
 const fields=['quote-house','quote-item','quote-unit','quote-qty','quote-price',
   'quote-lump-amount','quote-pricing-type','quote-line-note'];
 const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,
   width:r.width,top:r.top,bottom:r.bottom,height:r.height}};
 const shown=e=>!!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
 const visibleHeaders=headers.map((e,index)=>({index,text:e.textContent.trim(),
   hidden:e.hidden,shown:shown(e),box:rect(e)})).filter(x=>!x.hidden);
 const rows=[...table.querySelectorAll('tbody .quotation-line')].map(tr=>{
   const cells=[...tr.children];
   return {cells:cells.map((cell,index)=>({index,hidden:cell.hidden,shown:shown(cell),
       box:rect(cell),label:getComputedStyle(cell,'::before').content,
       placeholder:!!cell.querySelector('.quote-field-unavailable')&&shown(cell.querySelector('.quote-field-unavailable'))})),
     fields:Object.fromEntries(fields.map(cls=>{const el=tr.querySelector('.'+cls);
       return [cls,{value:el.value,disabled:el.disabled,readOnly:el.readOnly??null,
         shown:shown(el),cellIndex:cells.indexOf(el.closest('td')),box:rect(el)}]})),
     priceSource:tr.dataset.priceSource,priceId:tr.dataset.priceId,
     sourceShown:shown(tr.querySelector('.price-source')),
     source:tr.querySelector('.price-source').textContent.trim(),
     subtotal:tr.querySelector('.quote-subtotal').textContent.trim()};
 });
 const amount=selector=>Number(form.querySelector(selector).textContent.replace(/[^\d.-]/g,''));
 return {mode:form.elements.pricingMode.value,taxMode:form.elements.taxMode.value,
   lumpSumTotal:form.elements.lumpSumTotal.value,
   totals:[amount('#quoteAmount'),amount('#quoteTax'),amount('#quoteTotal')],
   headers:visibleHeaders,rows,viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,
   form:rect(form),table:rect(table),scroll:{width:table.parentElement.clientWidth,
     content:table.parentElement.scrollWidth,left:table.parentElement.scrollLeft},
   commits:window.__k42QuotationCommits||0};
}'''


def financial_trace(observation):
    return {key: observation[key] for key in ('mode', 'taxMode', 'lumpSumTotal', 'totals')} | {
        'rows': [{'fields': {name: {key: value[key] for key in ('value', 'disabled', 'readOnly')}
                            for name, value in row['fields'].items()},
                  'priceSource': row['priceSource'], 'priceId': row['priceId'],
                  'source': row['source'], 'subtotal': row['subtotal']} for row in observation['rows']]}


def inspect(page, report, device, stage, expected_totals):
    form = page.locator('#quotationForm')
    observation = form.evaluate(READ_EDITOR)
    prefix = device + ' ' + stage
    expected_indices = [h['index'] for h in observation['headers']]
    row_indices = [[c['index'] for c in row['cells'] if not c['hidden']]
                   for row in observation['rows']]
    report.check('U09: ' + prefix + ' every row keeps the same semantic columns as its headers',
                 all(indices == expected_indices for indices in row_indices),
                 {'headerIndices': expected_indices, 'rowIndices': row_indices})
    if device == 'desktop':
        geometry = []
        for row in observation['rows']:
            for h in observation['headers']:
                c = row['cells'][h['index']]
                if not c['hidden']:
                    geometry.append({'column': h['text'], 'header': h['box'], 'cell': c['box'],
                                     'aligned': abs(h['box']['left'] - c['box']['left']) < 1.1
                                     and abs(h['box']['right'] - c['box']['right']) < 1.1})
        report.check('U09: ' + prefix + ' desktop visible fields align with their own header',
                     bool(geometry) and all(g['aligned'] for g in geometry), geometry)
    report.check(prefix + ' keeps 11 original data cells and all original controls',
                 all(len(row['cells']) == 11 and len(row['fields']) == 8
                     for row in observation['rows']))
    report.check(prefix + ' preserves expected original quotation arithmetic',
                 observation['totals'] == expected_totals, observation['totals'])
    controls = []
    for row in observation['rows']:
        actual = row['fields']['quote-pricing-type']['value'] == 'actual'
        whole_lump = observation['mode'] == 'lump_sum'
        controls.extend([
            row['fields']['quote-qty']['shown'] == (actual or whole_lump),
            row['fields']['quote-price']['shown'] == (actual or whole_lump),
            row['fields']['quote-lump-amount']['shown'] == (not actual),
            row['sourceShown'] == actual,
        ])
    report.check(prefix + ' only applicable original inputs and price source remain visible',
                 all(controls), observation['rows'])
    report.check(prefix + ' emits no business commit', observation['commits'] == 0)
    report.check(prefix + ' form and page remain within viewport horizontally',
                 observation['documentWidth'] <= observation['viewport'] + 1
                 and observation['form']['left'] >= -1
                 and observation['form']['right'] <= observation['viewport'] + 1,
                 {'form': observation['form'], 'viewport': observation['viewport'],
                  'documentWidth': observation['documentWidth']})
    if device == 'mobile':
        report.check(prefix + ' mobile has no clipped horizontal editor content',
                     observation['scroll']['content'] <= observation['scroll']['width'] + 1,
                     observation['scroll'])
        labels = {0: '項目計價', 1: '戶別', 2: '品名／施工項目', 3: '單位',
                  4: '預估數量', 5: '單價', 6: '總價', 7: '價格來源',
                  8: '預估／總價金額', 9: '工作範圍／備註', 10: '操作'}
        report.check(prefix + ' mobile original card labels remain associated with their fields',
                     all(cell['hidden'] or cell['label'].strip('"\'') == labels[cell['index']]
                         for row in observation['rows'] for cell in row['cells']),
                     [[{'index': c['index'], 'label': c['label']} for c in r['cells']]
                      for r in observation['rows']])
    report.data['observations'][device][stage] = observation
    report.data['financialTraces'][device][stage] = financial_trace(observation)
    dump(report.output / (prefix.replace(' ', '-') + '.json'), observation)
    if stage in ('actual', 'mixed', 'whole-lump', 'restored-mixed'):
        form.locator('.quotation-lines-section').scroll_into_view_if_needed()
        page.screenshot(path=str(report.qa / (device + '-' + stage + '.png')), full_page=False)


def run_device(ui, browser, server, report, device, assets, all_storage):
    width, height = VIEWPORTS[device]
    context = browser.new_context(viewport={'width': width, 'height': height}, service_workers='block')
    try:
        page = ui.seed_and_install(context, server, report, device, *assets)
        ui.navigate(page, device, 'quotations')
        page.locator('#addQuotation').wait_for(state='visible')
        page.wait_for_timeout(180)
        if report.data['mode'] == 'candidate':
            report.check(device + ' candidate loads the shared search helper from actual index',
                         page.evaluate("() => typeof window.KusheSearchInput?.bind === 'function'"))
        before = snapshot(ui, page, all_storage)
        dump(report.output / (device + '-before.json'), before)
        page.evaluate("() => {window.__k42QuotationCommits=0;window.addEventListener('kushe:data-updated',()=>window.__k42QuotationCommits++);}")
        page.locator('#addQuotation').click()
        form = page.locator('#quotationForm')
        form.wait_for(state='visible')
        first = form.locator('.quotation-line').first
        first.locator('.quote-house').fill('SYN-A1')
        first.locator('.quote-item').fill('SYN-K42-原表單測試')
        first.locator('.quote-qty').fill('3.25')
        first.locator('.quote-price').fill('1200')
        first.locator('.quote-line-note').fill('SYN-K42 合成資料；取消後不保存')
        page.wait_for_timeout(180)
        inspect(page, report, device, 'actual', [3900, 195, 4095])

        form.locator('[name="pricingMode"][value="mixed"]').check()
        form.locator('#addQuoteLine').click()
        second = form.locator('.quotation-line').nth(1)
        second.locator('.quote-house').fill('SYN-B2')
        second.locator('.quote-item').fill('SYN-K42-總價測試')
        second.locator('.quote-pricing-type').select_option('lump_sum')
        second.locator('.quote-lump-amount').fill('2400')
        page.wait_for_timeout(180)
        inspect(page, report, device, 'mixed', [6300, 315, 6615])

        second.locator('.quote-pricing-type').select_option('actual')
        second.locator('.quote-qty').fill('2')
        second.locator('.quote-price').fill('800')
        inspect(page, report, device, 'mixed-two-actual', [5500, 275, 5775])
        second.locator('.quote-pricing-type').select_option('lump_sum')
        inspect(page, report, device, 'mixed-restored-line', [6300, 315, 6615])

        form.locator('[name="pricingMode"][value="lump_sum"]').check()
        inspect(page, report, device, 'whole-lump', [5500, 275, 5775])
        form.locator('[name="pricingMode"][value="mixed"]').check()
        inspect(page, report, device, 'restored-mixed', [6300, 315, 6615])
        form.locator('[name="pricingMode"][value="actual"]').check()
        inspect(page, report, device, 'restored-actual', [5500, 275, 5775])
        form.locator('[name="pricingMode"][value="mixed"]').check()
        inspect(page, report, device, 'mixed-again', [6300, 315, 6615])

        second.locator('.daily-line-remove').click()
        inspect(page, report, device, 'removed-row', [3900, 195, 4095])
        form.locator('#addQuoteLine').click()
        inspect(page, report, device, 'added-row', [3900, 195, 4095])
        submit = form.locator('button[type="submit"]')
        submit.scroll_into_view_if_needed()
        reachable = submit.evaluate('''el=>{const r=el.getBoundingClientRect();
          const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
          return {reachable:hit===el||el.contains(hit),top:r.top,bottom:r.bottom,height:innerHeight};}''')
        report.check(device + ' original save button remains reachable without submitting',
                     reachable['reachable'] and reachable['top'] >= -1
                     and reachable['bottom'] <= reachable['height'] + 1, reachable)
        form.locator('[data-cancel]').click()
        form.wait_for(state='detached')
        after = snapshot(ui, page, all_storage)
        dump(report.output / (device + '-after-cancel.json'), after)
        report.data['storageEvidence'][device] = {
            'before': device + '-before.json', 'after': device + '-after-cancel.json',
            'equal': before == after,
            'beforeSha256': hashlib.sha256(json.dumps(before, sort_keys=True, ensure_ascii=False).encode()).hexdigest(),
            'afterSha256': hashlib.sha256(json.dumps(after, sort_keys=True, ensure_ascii=False).encode()).hexdigest(),
        }
        report.check(device + ' cancel preserves complete memory, primary, mirrors and origin storage',
                     before == after)
        report.check(device + ' entire editor interaction emits no business commit',
                     page.evaluate('() => window.__k42QuotationCommits') == 0)
        report.data['cases'].append({'name': device, 'stages': 10,
                                     'cancelStorageUnchanged': before == after,
                                     'formSubmissions': 0})
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--mode', choices=('baseline', 'candidate'), required=True)
    parser.add_argument('--baseline-result', type=Path)
    parser.add_argument('--browser')
    args = parser.parse_args()
    args.source = args.source.resolve()
    sys.path.insert(0, str(args.source / '.p41-k35-tests'))
    sys.path.insert(0, str(args.source / '.material-precision-tests'))
    ui = importlib.import_module('interface_acceptance')
    all_storage = importlib.import_module('ui_precision').ALL_STORAGE
    if ui.ROOT.resolve() != args.source:
        raise RuntimeError('Wrong source tree used by original UI fixture')
    report = ui.Report(args.output.resolve(), baseline=args.mode == 'baseline')
    report.data.update(schema='k42-original-quotation-editor-v1', acceptedBase=RELEASE,
                       observations={device: {} for device in VIEWPORTS},
                       financialTraces={device: {} for device in VIEWPORTS},
                       storageEvidence={},
                       source=str(args.source), formSubmissions=0,
                       originalBusinessHandlersReplaced=False,
                       limitations=['Original UI and Store in synthetic loopback profiles only.',
                                    'No actual login, cloud sync or production data used.',
                                    'Unit input and explicit preset-save buttons are not edited or activated.',
                                    'Mobile means narrow viewport, not a physical touch device.'])
    try:
        baseline = json.loads(args.baseline_result.read_text()) if args.baseline_result else None
        if args.mode == 'candidate':
            if not baseline or baseline.get('status') != 'BASELINE_REPRODUCED':
                raise RuntimeError('Candidate requires a complete original K41 reproduction')
            if len(baseline.get('cases', [])) != 2 or baseline['externalRequests'] or baseline['pageErrors']:
                raise RuntimeError('Incomplete or unsafe baseline reference')
            report.data['baselineResultSha256'] = hashlib.sha256(args.baseline_result.read_bytes()).hexdigest()
        assets = ui.paths_and_dom()
        report.data['sourceSha256'] = {path: hashlib.sha256((args.source / path).read_bytes()).hexdigest()
                                      for path in ['index.html'] + assets[0] + assets[1]}
        report.data['head'] = subprocess.check_output(['git', '-C', str(args.source), 'rev-parse', 'HEAD'], text=True).strip()
        with ui.make_server(assets[0], assets[1]) as server, sync_playwright() as p:
            launch = {'headless': True}
            if args.browser:
                launch['executable_path'] = args.browser
            browser = p.chromium.launch(**launch)
            try:
                report.data['browserVersion'] = browser.version
                for device in VIEWPORTS:
                    run_device(ui, browser, server, report, device, assets, all_storage)
            finally:
                browser.close()
        report.check('all requested device flows finish', len(report.data['cases']) == 2)
        report.check('no external requests', not report.data['externalRequests'], report.data['externalRequests'])
        report.check('no uncaught page errors', not report.data['pageErrors'], report.data['pageErrors'])
        if args.mode == 'candidate':
            report.check('all original financial, input and pricing traces equal exact K41 baseline',
                         report.data['financialTraces'] == baseline['financialTraces'])
            report.data['status'] = 'PASS' if not report.data['failures'] else 'FAIL'
        else:
            defects = [c for c in report.data['failures'] if c['name'].startswith('U09: ')]
            unexpected = [c for c in report.data['failures'] if not c['name'].startswith('U09: ')]
            complete_reproduction = all(any(c['name'] == 'U09: ' + device + ' ' + stage +
                                           ' every row keeps the same semantic columns as its headers'
                                           for c in defects)
                                        for device in VIEWPORTS for stage in ('actual', 'mixed'))
            report.data['expectedDefectAssertions'] = len(defects)
            report.data['unexpectedFailures'] = unexpected
            report.data['status'] = 'BASELINE_REPRODUCED' if complete_reproduction and not unexpected else 'FAIL'
    except Exception as error:
        report.data['status'] = 'FAIL'
        report.data['exception'] = str(error)
        report.data['traceback'] = traceback.format_exc()
    report.flush()
    print(json.dumps({key: report.data.get(key) for key in
                      ('status', 'passCount', 'failCount', 'expectedDefectAssertions', 'exception')},
                     ensure_ascii=False), flush=True)
    return 0 if report.data['status'] in ('PASS', 'BASELINE_REPRODUCED') else 1


if __name__ == '__main__':
    raise SystemExit(main())
