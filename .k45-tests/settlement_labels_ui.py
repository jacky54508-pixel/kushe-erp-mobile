#!/usr/bin/env python3
"""K45 settlement views with K44's real app, handlers and synthetic loopback fixture."""
import argparse
import hashlib
import json
import subprocess
import sys
import traceback
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
BASE = '3799a4c89d782f36468313890882ffe36ec9c10d'
sys.path[:0] = [str(ROOT / path) for path in ('.p41-k35-tests', '.k39-layout-check',
                                              '.k43-tests', '.material-precision-tests')]
import interface_acceptance as app
from billing_ui import Report, dump
from layout_fixture import clone_pair
from ui_precision import ALL_STORAGE
from playwright.sync_api import sync_playwright

MIXED, PARTIAL, RETAINED, UNPAID = ['SYN-K45-' + s for s in ('MIXED', 'PARTIAL', 'RETENTION', 'UNPAID')]
WITNESSES = {MIXED, PARTIAL, RETAINED, UNPAID}
ORIGINAL_BUILD = app.build_fixture
PROFILES = {'desktop': (1440, 1000), 'mobile': (390, 844)}
TABS = ('outstanding', 'settled', 'all', 'employee_cash')


def fixture(base):
    data = ORIGINAL_BUILD(base)
    for bid, retention, paid in [(MIXED, 0, 0), (PARTIAL, 0, 400), (RETAINED, 100, 900), (UNPAID, 0, 0)]:
        clone_pair(data, bid, bid, 'SYN-K30-PROJECT-C', '2026-10-18', 1000, retention, paid)
    return data


def settle(page):
    page.evaluate('()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')


def state(page):
    return {'public': app.finance.public(page), 'allStorage': page.evaluate(ALL_STORAGE)}


def ar_views(page, report, device, group_id):
    app.navigate(page, device, 'receivables')
    panel = '#receivablesApp .' + ('mobile-filter-views' if device == 'mobile' else 'receivable-view-switch')
    tabs = page.locator(panel + ' button:visible')
    tabs.first.wait_for()
    if tabs.count() != 4:
        raise ValueError(f'{device}: expected four visible receivable view buttons, got {tabs.count()}')
    labels = tabs.all_inner_texts()
    report.check(device + ' four settlement tab captions', labels == ['待收款', '已沖銷完', '全部', '員工代收款'],
                 labels, category='U10')
    if device == 'mobile':
        sizes = tabs.evaluate_all('buttons=>buttons.map(b=>({w:b.getBoundingClientRect().width,h:b.getBoundingClientRect().height}))')
        report.check('mobile four targets each at least 44px in both dimensions',
                     all(min(s['w'], s['h']) >= 44 for s in sizes), sizes, category='U10')
    results = {}
    expected = {'outstanding': {PARTIAL, RETAINED, UNPAID}, 'settled': {MIXED},
                'all': WITNESSES, 'employee_cash': set()}
    for choice in ('all', 'settled', 'outstanding', 'employee_cash', 'all'):
        idx = TABS.index(choice)
        (tabs.nth(idx).tap if device == 'mobile' else tabs.nth(idx).click)()
        settle(page)
        if choice == 'employee_cash':
            cash_panel = page.locator('#employeeCashReceivablePanel')
            report.check(device + ' employee cash opens its dedicated panel', cash_panel.is_visible())
            back = cash_panel.locator('[data-employee-cash-back]')
            (back.tap if device == 'mobile' else back.click)()
            settle(page)
            report.check(device + ' native return button returns to outstanding',
                         tabs.nth(0).get_attribute('aria-pressed') == 'true')
            continue
        pressed = tabs.evaluate_all("buttons=>buttons.map(b=>b.getAttribute('aria-pressed'))")
        report.check(device + ' AR active ' + choice,
                     pressed == ['true' if k == choice else 'false' for k in TABS], pressed)
        ids = page.locator('#receivablesApp .ar-list [data-ar-record]').evaluate_all(
            'nodes=>nodes.map(n=>n.dataset.arRecord).sort()')
        normalized = sorted('group:SYN-K45-GROUP' if x == 'group:' + group_id else x for x in ids)
        actual = {x for x in WITNESSES if 'ar:' + x + '-AR' in ids}
        report.check(device + ' real AR filter membership ' + choice, actual == expected[choice],
                     {'expected': sorted(expected[choice]), 'actual': sorted(actual), 'allIds': normalized})
        if choice in results:
            report.check(device + ' returning to all restores the original set', normalized == results[choice])
        results[choice] = normalized
        if choice == 'settled':
            record = page.locator('#receivablesApp [data-ar-record="ar:' + MIXED + '-AR"]')
            group = record.locator('xpath=ancestor::details[contains(@class,"ar-k343-project-group")][1]')
            if group.count() and not group.evaluate('e=>e.open'):
                group.locator(':scope > summary').click()
            report.check(device + ' settled witness is visible after expanding its real project group',
                         record.locator(':scope > summary').is_visible())
            tabs.nth(idx).scroll_into_view_if_needed()
            page.screenshot(path=report.qa / (device + '-ar-settled.png'))
    return results


def billing_rows(page, device):
    # Read top-level sources only, using the actual desktop table or phone card.
    selector = ('#billingsApp .mobile-billings > .mobile-billing-card'
                if device == 'mobile' else
                '#billingsApp .billing-desktop-list > .commission-table-wrap > .billing-list-table > tbody > tr')
    return page.locator(selector + ':visible').evaluate_all('''rows=>rows.flatMap(row=>{
      const button=row.querySelector('[data-billing-detail]'),badge=row.querySelector('.commission-status');
      if(!button||!badge||row.hasAttribute('data-bg-group')||row.hasAttribute('data-bg-details'))return [];
      const amounts=row.matches('tr')?[...row.cells].slice(5,10).map(c=>c.textContent.trim()):
         [row.querySelector('.mobile-billing-amount strong').textContent];
      return [{id:button.dataset.billingDetail,label:badge.textContent.trim(),classes:badge.className,amounts}];
    })''')


def billing_views(page, report, device, group_id):
    app.navigate(page, device, 'billings')
    pane = page.locator('#billingsApp')
    raw_mode = pane.locator('[data-bg-mode]:visible')
    raw_mode.wait_for()
    group = pane.locator(('.bg-group-mobile' if device == 'mobile' else 'tr') +
                         '[data-bg-group="' + group_id + '"]:visible')
    report.check(device + ' real K30 merged document is present beside independent sources', group.count() == 1)
    group_label = group.locator('.bg-state' if device == 'mobile' else '.bg-inline-state').first.inner_text()
    signatures = {'groupStatus': group_label}
    expected_badges = {MIXED: ('已沖銷', 'settled'), PARTIAL: ('部分沖銷', 'partial'),
                       RETAINED: ('已沖銷', 'settled'), UNPAID: ('未收', None)}

    def inspect(key, expected, check_labels=False):
        rows = billing_rows(page, device)
        ids = {r['id'] for r in rows}
        report.check(device + ' billing source filter membership ' + key,
                     ids & WITNESSES == expected, sorted(ids))
        signatures[key] = sorted([{'id': r['id'], 'amounts': r['amounts'], 'classes': r['classes']}
                                  for r in rows], key=lambda r: r['id'])
        if check_labels:
            for bid, (label, css) in expected_badges.items():
                row = next(r for r in rows if r['id'] == bid)
                report.check(device + ' ' + key + ' readable ' + bid + ' badge', row['label'] == label,
                             row['label'], category='U10' if css else 'behavior')
                report.check(device + ' ' + key + ' ' + bid + ' financial status class',
                             (css in row['classes'].split()) if css else
                             not {'settled','partial'}.intersection(row['classes'].split()), row['classes'])

    inspect('grouped', WITNESSES, True)
    raw_mode.click()
    settle(page)
    report.check(device + ' original-list button selected', raw_mode.get_attribute('aria-pressed') == 'true')
    inspect('original', WITNESSES, True)
    filter_ = pane.locator('#billingReceiptFilter')
    option_values = filter_.locator('option').evaluate_all('options=>options.map(o=>o.value)')
    report.check(device + ' original receipt filter values', option_values == ['', '未收', '部分收款', '已收'], option_values)
    for value, key, expected in [('已收','fully-settled',{MIXED,RETAINED}),
                                 ('部分收款','partially-settled',{PARTIAL}),('未收','unpaid',{UNPAID})]:
        filter_.select_option(value)
        settle(page)
        inspect(key, expected)
        if key == 'fully-settled':
            surface = (pane.locator('.mobile-billing-card') if device == 'mobile'
                       else pane.locator('.billing-list-table > tbody > tr'))
            row = surface.filter(has=page.locator('[data-billing-detail="' + MIXED + '"]')).first
            row.scroll_into_view_if_needed()
            row.screenshot(path=report.qa / (device + '-billing-settled.png'))
    return signatures


def run_profile(browser, server, app_files, report, device, comparison):
    width, height = PROFILES[device]
    with browser.new_context(viewport={'width': width, 'height': height}, has_touch=device=='mobile',
                             is_mobile=device=='mobile', locale='zh-TW', timezone_id='Asia/Taipei',
                             service_workers='block') as ctx:
        page = app.seed_and_install(ctx, server, report, device, *app_files)
        page.evaluate("()=>document.dispatchEvent(new Event('DOMContentLoaded'))")
        setup = app.finance.call(page, 'addReceipt', {'receivableId': MIXED + '-AR', 'date':'2026-10-19',
            'cashAmount': 900, 'bankId': 'SYN-K30-BANK', 'fee':0, 'feePayer':'company',
            'paymentMethod':'銀行轉帳', 'idempotencyKey':'SYN-K45-RECEIPT', 'deductions':[
                {'category':'清潔費', 'amount':100, 'note':'SYN-K45 synthetic'}]})
        if not setup['ok']:
            raise ValueError('Real synthetic setup failed: ' + str(setup))
        merged = page.evaluate(app.finance.GROUP_SETUP)
        if not merged['canGroup']:
            raise ValueError('Real Store did not create the synthetic document')
        settle(page)
        before = state(page)
        public = before['public']
        receipt = next(r for r in public['receipts'] if r['receivableId'] == MIXED + '-AR')
        payment = next(t for t in public['bankTransactions'] if t['id'] == receipt['bankTransactionId'])
        witness = [receipt['cashAmount'],receipt['deductionAmount'],receipt['settlementAmount'],payment['amount']]
        report.check(device + ' real receipt and bank credit distinguish cash and deduction',
                     witness == [900, 100, 1000, 900], witness)
        page.evaluate("()=>{window.__k45Count=0;window.addEventListener('kushe:data-updated',()=>__k45Count++)}")
        gid = merged['document']['id']
        values = {'ar':ar_views(page,report,device,gid), 'billing':billing_views(page,report,device,gid),
                  'receipt':witness}
        after = state(page)
        equal = before == after
        dump(report.output / (device + '-storage.json'), {'before':before, 'after':after})
        report.data['storageEvidence'][device] = {'equal':equal, 'before':app.digest(before),'after':app.digest(after)}
        report.check(device + ' full public Store and all durable storage are equal', equal)
        count = page.evaluate('()=>__k45Count')
        report.data['commits'] += count
        report.check(device + ' view and filtering emit no business commit', count == 0)
        report.data['signatures'][device] = values
        if comparison:
            report.check(device + ' K44 and K45 keep identical record IDs, financial classes and figures',
                         values == comparison['signatures'][device])
        report.data['cases'].append({'device':device, 'complete':True})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--mode', choices=('baseline','candidate'), required=True)
    parser.add_argument('--baseline-result', type=Path)
    parser.add_argument('--browser', type=Path)
    args = parser.parse_args()
    report = Report(args.output.resolve(), args.mode)
    # The shared K43 report's repository-wide test-change flag does not describe this suite.
    report.data.pop('originalTestsModified', None)
    report.data.update(schema='k45-settlement-labels-v1', baseCommit=BASE, widths=[1440,390], profiles=list(PROFILES))
    try:
        source = args.source.resolve()
        head = subprocess.check_output(['git','rev-parse','HEAD'],cwd=source,text=True).strip()
        if args.mode=='baseline' and head != BASE:
            raise ValueError('Baseline must be a checkout of the accepted K44')
        app.ROOT = source
        app.build_fixture = fixture
        assets = app.paths_and_dom()
        report.data.update(headCommit=head,sourceSha256={p:hashlib.sha256((source/p).read_bytes()).hexdigest()
                           for p in ['index.html',*assets[0],*assets[1]]})
        comparison = None
        if args.mode == 'candidate':
            if not args.baseline_result:
                raise ValueError('candidate requires the complete baseline RESULT.json')
            raw = args.baseline_result.read_bytes()
            comparison = json.loads(raw)
            if (comparison['status'] != 'BASELINE_REPRODUCED' or comparison['headCommit'] != BASE
                    or list(comparison['signatures']) != list(PROFILES)):
                raise ValueError('Incomplete K44 reference')
            report.data['baselineResultSha256'] = hashlib.sha256(raw).hexdigest()
        with app.make_server(assets[0],assets[1]) as server, sync_playwright() as p:
            browser = p.chromium.launch(**({'executable_path':str(args.browser)} if args.browser else {}))
            try:
                for device in PROFILES:
                    run_profile(browser,server,assets,report,device,comparison)
            finally:
                browser.close()
        sig = report.data['signatures']
        report.check('desktop and mobile AR filter memberships match',sig['desktop']['ar']==sig['mobile']['ar'])
        report.check('desktop and mobile original billing filter memberships match',all(
            [x['id'] for x in sig['desktop']['billing'][key]]==[x['id'] for x in sig['mobile']['billing'][key]]
            for key in ('grouped','original','fully-settled','partially-settled','unpaid')))
        report.check('both sizes preserve official group status wording',
                     sig['desktop']['billing']['groupStatus']==sig['mobile']['billing']['groupStatus'])
        report.check('owned loopback only and no browser errors',
                     not report.data['externalRequests'] and not report.data['pageErrors'])
        failures = report.data['failures']
        if args.mode=='baseline':
            report.data['status'] = 'BASELINE_REPRODUCED' if failures and all(
                f.get('category')=='U10' and f['name'].startswith('mobile') for f in failures) else 'FAIL'
        else:
            report.data['status'] = 'FAIL' if failures else 'PASS'
    except Exception:
        report.data['exception'] = traceback.format_exc()
        report.data['status'] = 'FAIL'
        print(report.data['exception'], flush=True)
    report.flush()
    print(json.dumps({k:report.data[k] for k in ('status','passCount','failCount','headCommit') if k in report.data}))
    return 0 if report.data['status'] in ('PASS','BASELINE_REPRODUCED') else 1


if __name__ == '__main__':
    raise SystemExit(main())
