#!/usr/bin/env python3
"""K32 actual draft/defaults UI against the real Store in owned loopback profiles.

Only public synthetic fixtures are seeded. The submit observer forwards the exact
real button payload to the real Store writer; it never replaces writer behavior.
"""
import argparse
from collections import Counter
from datetime import date, timedelta
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import traceback
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k30-tests'))
from k30_browser_store import Report, Server, raw, public, call, invoke, select_browser, restrict
from k30_fixture import HTML as ORIGINAL_HTML, fixture as old_fixture, CUSTOMER, EMPLOYEE
from k30_browser_ui import STYLES as OLD_STYLES, SCRIPTS as OLD_SCRIPTS, VIEWPORTS
from playwright.sync_api import sync_playwright

PROJECT = 'SYN-K32-COLLECTION-PROJECT'
WORK_IDS = ['SYN-K32-COLLECTION-WORK-1', 'SYN-K32-COLLECTION-WORK-2']
TERMS = 'SYN-K32 月底匯款；以實際入帳紀錄核對'
EDITED_TERMS = 'SYN-K32 每月 25 日結算\n次月 10 日匯款 <確認條件>'
STYLES = list(dict.fromkeys([*OLD_STYLES, 'assets/css/projects-scoped.css', 'assets/css/project-billing-defaults.css']))
SCRIPTS = list(dict.fromkeys(['assets/js/project-billing-defaults.js', *OLD_SCRIPTS,
                            'assets/js/unbilled-work.js', 'assets/js/projects.js']))
PATHS = ['assets/js/erp-store.js', *STYLES, *SCRIPTS]
HTML = ORIGINAL_HTML.replace('</main>', '''
<section class="view" id="unbilledWorkView"><div id="unbilledWorkApp"></div></section>
<section class="view" id="billingDraftView"><div id="billingDraftApp"></div></section>
<section class="view" id="projectsView"><div id="projectsApp"></div></section></main>''')
NAVIGATION = '''() => {
  const routes={'unbilled-work':['unbilledWorkView',()=>KusheUnbilledWork.activate()],
    'billing-draft':['billingDraftView',()=>KusheBilling.activateDraft()],
    'billings':['billingsView',()=>KusheBilling.activate()],
    'projects':['projectsView',()=>KusheProjects.activate()]};
  window.KushePhase1.navigate=async route=>{
    KusheBilling.deactivate();KusheBilling.deactivateDraft();KusheUnbilledWork.deactivate();KusheProjects.deactivate();
    document.body.dataset.route=route;
    document.querySelectorAll('.page-frame>.view').forEach(node=>node.classList.toggle('synthetic-visible',node.id===routes[route]?.[0]));
    return routes[route]?.[1]();
  };
}'''


def seed(days=30):
    result = old_fixture('standard')
    customer = next(row for row in result['customers'] if row['id'] == CUSTOMER)
    customer.update(defaultPaymentDays=14, defaultPaymentTerms='SYN-K32 existing customer terms', projectDefaultsConfigured=True)
    project = {'id': PROJECT, 'name': 'SYN-K32 預計收款測試案場', 'customer': CUSTOMER,
        'status': '進行中', 'defaultPricingMode': 'actual', 'defaultRetentionMode': 'none',
        'defaultRetentionRate': 0, 'defaultRetentionBase': 'taxIncluded',
        'defaultInvoiceChoice': 'no_invoice', 'defaultTaxMode': '未稅'}
    if days != 'missing':
        project.update(defaultPaymentDays=days, defaultPaymentTerms=TERMS)
    result['projects'].append(project)
    for index, wid in enumerate(WORK_IDS):
        result['dailyLogs'].append({'id': wid, 'groupId': wid, 'employee': EMPLOYEE,
            'project': PROJECT, 'projectName': project['name'], 'customer': CUSTOMER,
            'date': '2026-11-' + ('20' if index == 0 else '21'), 'billingStatus': '未請款',
            'billable': True, 'pricingMode': 'actual', 'taxMode': '未稅', 'note': 'SYN-K32 new synthetic work',
            'items': [{'workItemId': wid + '-ITEM', 'item': 'SYN-K32 門框', 'house': 'SYN-1',
                'unit': '支', 'qty': 1, 'price': 1000, 'untaxedSubtotal': 1000,
                'pricingType': 'actual', 'taxMode': '未稅', 'billingStatus': '未請款', 'billable': True}]})
    return result


def boot(browser, server, report, name, device, days=30):
    context = browser.new_context(viewport=VIEWPORTS[device], is_mobile=device == 'mobile',
                                  has_touch=device == 'mobile', service_workers='block')
    restrict(context, server, report, name)
    page = context.new_page()
    page.set_default_timeout(15000)
    served = {}
    def response(item):
        path = urlsplit(item.url).path.lstrip('/')
        if path in PATHS:
            served[path] = hashlib.sha256(item.body()).hexdigest()
    page.on('response', response)
    page.goto(server.origin + '/fixture.html')
    report.check(name + ': only a fresh owned profile accepts synthetic seed', page.evaluate('x=>__k28Seed(x)', seed(days)) is True)
    page.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
    invoke(page, report, name, 'load')
    invoke(page, report, name, 'saveCustomer', {'name': 'SYN-K32 synthetic customer', 'note': 'SYN-K32 fixture normalization only'}, CUSTOMER)
    before = raw(page)
    report.check(name + ': baseline public state equals durable primary', public(page) == before['idb']['main'])
    # A forwarding observer records actual UI submissions without simulating,
    # bypassing or modifying any Store calculation/validation/transaction.
    page.evaluate('''() => {
      const real=window.KuSheERPStore;window.__k32UiSubmissions=[];
      window.KuSheERPStore={...real,createBilling:async(...args)=>{
        window.__k32UiSubmissions.push(structuredClone(args[0]));return real.createBilling(...args);
      }};
    }''')
    for path in STYLES:
        page.add_style_tag(url=server.origin + '/' + path)
    page.add_style_tag(content='''.page-frame{margin-left:0!important}.page-frame>.view{display:none!important;min-width:0;max-width:100%;padding:18px}.page-frame>.view.synthetic-visible{display:block!important}*{scroll-behavior:auto!important;animation:none!important;transition:none!important}@media(max-width:620px){.page-frame>.view{padding:12px}}''')
    for path in SCRIPTS:
        page.add_script_tag(url=server.origin + '/' + path)
    page.evaluate(NAVIGATION)
    report.check(name + ': every served production source matches the exact candidate bytes', served == report.data['sources'], served)
    report.data.setdefault('servedSources', []).append({'case': name, 'sha256': served})
    report.check(name + ': loading actual UI does not write existing business records', public(page) == before['idb']['main'] and raw(page) == before)
    return context, page, before


def start_draft(page):
    page.evaluate("()=>KushePhase1.navigate('unbilled-work')")
    page.locator('#unbilledProject').select_option(PROJECT)
    page.locator('[data-unbilled-month="2026-11"]').check()
    page.locator('[data-create-billing]:visible').click()
    page.locator('#billingDueDate').wait_for(state='visible')


def set_date(page, selector, value):
    page.locator(selector).fill(value)
    page.locator(selector).dispatch_event('change')


def readonly(report, name, page, before):
    report.check(name + ': editing draft leaves all durable and public business data exact',
                 raw(page) == before and public(page) == before['idb']['main'])


def geometry(page, report, name, selector='.billing-collection-settings'):
    node = page.locator(selector)
    node.scroll_into_view_if_needed()
    facts = node.evaluate('''node=>{
      const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,height:r.height}};
      return {box:rect(node),viewport:innerWidth,scroll:node.scrollWidth,client:node.clientWidth,
        fields:[...node.querySelectorAll('input,textarea,button')].map(e=>({tag:e.tagName,rect:rect(e),name:e.name||e.id}))};
    }''')
    report.check(name + ': new collection controls fit the viewport',
        facts['box']['left'] >= -1 and facts['box']['right'] <= facts['viewport'] + 1
        and facts['scroll'] <= facts['client'] + 1
        and all(row['rect']['left'] >= facts['box']['left'] - 1 and row['rect']['right'] <= facts['box']['right'] + 1
                and row['rect']['height'] > 0 for row in facts['fields']), facts)
    report.save(name + '-geometry.json', facts)
    page.screenshot(path=str(report.qa / (name + '.png')), full_page=False)


def assert_created(page, report, name, before, expected_due, expected_terms):
    old = before['idb']['main']
    page.locator('#confirmBilling').click()
    page.wait_for_function('(n)=>KuSheERPStore.getState().billings.length===n+1', arg=len(old['billings']))
    after = public(page)
    new_ids = {row['id'] for row in old['billings']}
    billing = next(row for row in after['billings'] if row['id'] not in new_ids)
    ar = next(row for row in after['receivables'] if row.get('billingId') == billing['id'])
    submitted = page.evaluate('()=>__k32UiSubmissions')[-1]
    report.check(name + ': real button submits exactly the displayed date and terms',
        submitted['dueDate'] == expected_due and submitted['paymentTerms'] == expected_terms, submitted)
    report.check(name + ': real Store commits matching billing and AR collection fields',
        billing.get('dueDate') == ar.get('dueDate') == expected_due
        and billing.get('paymentTerms') == ar.get('paymentTerms') == expected_terms)
    report.check(name + ': collection fields do not change work amount or create receipts',
        billing['amount'] == billing['grossTotal'] == billing['total'] == ar['amount'] == 2000
        and billing['tax'] == billing['retention'] == ar['received'] == 0)
    for key, rows in old.items():
        if not isinstance(rows, list) or key == 'audit':
            continue
        protected = [row for row in rows if not (key == 'dailyLogs' and isinstance(row, dict) and row.get('id') in WORK_IDS)]
        encoded = lambda records: Counter(json.dumps(row, ensure_ascii=False, sort_keys=True, separators=(',', ':')) for row in records)
        wanted, actual = encoded(protected), encoded(after.get(key, []))
        report.check(name + ': original ' + key + ' records are byte-equivalent without deletions or duplicate replacement',
            all(actual[value] >= count for value, count in wanted.items())
            and len(after.get(key, [])) == len(rows) + (1 if key in ('billings', 'receivables') else 0))
    report.check(name + ': chosen synthetic work is billed once and retains source identity',
        len(billing['sourceItemRefs']) == 2 and {ref['workItemId'] for ref in billing['sourceItemRefs']} == {wid + '-ITEM' for wid in WORK_IDS})
    report.check(name + ': actual durable commit agrees with public state', raw(page)['idb']['main'] == after)
    page.locator('.erp-detail-overlay').wait_for(state='visible')
    detail = page.locator('.billing-detail-meta').text_content()
    report.check(name + ': detail shows saved collection date and terms without re-inference',
        (expected_due or '未設定') in detail and (not expected_terms or expected_terms in detail), detail)
    return billing



def edit_collection(page, report, name, billing):
    before = public(page)
    for expected_due, expected_terms in [('2027-03-05', 'SYN-K32 revised payment agreement'), ('', '')]:
        page.locator('[data-edit-billing="' + billing['id'] + '"]').click()
        form = page.locator('#billingEditForm')
        form.locator('[name="dueDate"]').fill(expected_due)
        form.locator('[name="paymentTerms"]').fill(expected_terms)
        form.locator('button[type="submit"]').click()
        page.wait_for_function('(x)=>{const row=KuSheERPStore.getState().billings.find(b=>b.id===x.id);return row.dueDate===x.due&&row.paymentTerms===x.terms}',
            arg={'id': billing['id'], 'due': expected_due, 'terms': expected_terms})
        page.locator('#billingEditForm').wait_for(state='detached')
        after = public(page)
        updated = next(row for row in after['billings'] if row['id'] == billing['id'])
        ar = next(row for row in after['receivables'] if row.get('billingId') == billing['id'])
        report.check(name + ': explicit edit/clear updates matching collection fields on billing and AR',
            ar.get('dueDate') == updated.get('dueDate') == expected_due
            and ar.get('paymentTerms') == updated.get('paymentTerms') == expected_terms)
        money_fields = ('amount', 'tax', 'grossTotal', 'total', 'retention', 'retentionAmount', 'preTaxAmount', 'taxIncludedAmount')
        report.check(name + ': editing collection fields preserves exact original money and construction references',
            all(updated.get(key) == billing.get(key) for key in money_fields)
            and updated['sourceItemRefs'] == billing['sourceItemRefs']
            and [(row['item'], row['qty'], row['price'], row['subtotal'], row.get('sourceRefs')) for row in updated['lines']]
             == [(row['item'], row['qty'], row['price'], row['subtotal'], row.get('sourceRefs')) for row in billing['lines']])
        for key in ('receipts', 'retentionReceipts', 'commissions', 'payroll', 'salaryPayments', 'bankTransactions', 'projects', 'customers'):
            report.check(name + ': collection edit leaves ' + key + ' unchanged', after[key] == before[key])
        for key in ('billings', 'receivables'):
            original = [row for row in before[key] if row['id'] not in (billing['id'], billing['receivableId'])]
            actual = {row['id']: row for row in after[key]}
            report.check(name + ': collection edit cannot rewrite other ' + key, all(actual.get(row['id']) == row for row in original))
        report.check(name + ': saved collection edit is durable', raw(page)['idb']['main'] == after)
        detail = page.locator('.billing-detail-meta').text_content()
        report.check(name + ': edited detail displays current fields and preserves explicit blank',
            (expected_due or '未設定') in detail and (not expected_terms or expected_terms in detail))


def run_draft(browser, server, report, device):
    name = 'collection-draft-' + device
    context, page, before = boot(browser, server, report, name, device)
    try:
        start_draft(page)
        issued = page.locator('#draftBillingDate').input_value()
        report.check(name + ': project days and terms populate only the new draft',
            page.locator('#billingDueDate').input_value() == (date.fromisoformat(issued) + timedelta(days=30)).isoformat()
            and page.locator('#billingPaymentTerms').input_value() == TERMS)
        submissions_before = len(page.evaluate('()=>__k32UiSubmissions'))
        set_date(page, '#draftBillingDate', '')
        report.check(name + ': blank billing date clears stale automatic collection date', page.locator('#billingDueDate').input_value() == '')
        page.locator('#confirmBilling').click()
        report.check(name + ': blank billing date blocks submission before the real writer',
            len(page.evaluate('()=>__k32UiSubmissions')) == submissions_before and page.locator('#confirmBilling').is_enabled())
        readonly(report, name + '-blank-billing-date', page, before)
        set_date(page, '#draftBillingDate', '2026-12-15')
        report.check(name + ': automatic date follows changed billing date across year boundary', page.locator('#billingDueDate').input_value() == '2027-01-14')
        page.locator('#billingPaymentTerms').fill(EDITED_TERMS)
        page.locator('#billingDueDate').fill('2027-02-10')
        set_date(page, '#draftBillingDate', '2026-12-16')
        report.check(name + ': manual due date is not overwritten by billing date edits', page.locator('#billingDueDate').input_value() == '2027-02-10')
        page.locator('[data-billing-mode="daily"]').click()
        report.check(name + ': daily-mode rerender preserves both user fields', page.locator('#billingDueDate').input_value() == '2027-02-10' and page.locator('#billingPaymentTerms').input_value() == EDITED_TERMS)
        set_date(page, '#draftBillingDate', '2026-12-17')
        report.check(name + ': manual-mode marker survives rerender', page.locator('#billingDueDate').input_value() == '2027-02-10')
        page.locator('#billingDueDate').fill('')
        page.locator('[data-billing-mode="merged"]').click()
        set_date(page, '#draftBillingDate', '2026-12-18')
        report.check(name + ': explicit blank date stays blank after mode and date changes', page.locator('#billingDueDate').input_value() == '')
        page.locator('#billingRecalculateDueDate').click()
        report.check(name + ': explicit recalculation returns to project days without replacing edited terms', page.locator('#billingDueDate').input_value() == '2027-01-17' and page.locator('#billingPaymentTerms').input_value() == EDITED_TERMS)
        page.locator('[data-billing-mode="daily"]').click()
        set_date(page, '#draftBillingDate', '2026-12-19')
        report.check(name + ': automatic mode persists through mode rerender', page.locator('#billingDueDate').input_value() == '2027-01-18')
        geometry(page, report, name)
        readonly(report, name, page, before)
        # Invalid date is submitted by the actual button to the real validation.
        page.locator('#billingDueDate').fill('2026-12-18')
        page.locator('#confirmBilling').click()
        page.wait_for_function('()=>__k30Toasts.some(t=>t.includes("預計收款日不可早於請款日期"))')
        report.check(name + ': invalid earlier date leaves retry controls and user input intact',
            page.locator('#confirmBilling').is_enabled() and page.locator('#billingDueDate').input_value() == '2026-12-18'
            and page.locator('#billingPaymentTerms').input_value() == EDITED_TERMS)
        report.check(name + ': refused date cannot change financial records or consume work', public(page) == before['idb']['main'] and raw(page)['idb']['main'] == before['idb']['main'])
        page.locator('#billingDueDate').fill('2027-02-10')
        billing = assert_created(page, report, name, before, '2027-02-10', EDITED_TERMS)
        edit_collection(page, report, name, billing)
        report.case(name)
    finally:
        context.close()


def run_blank(browser, server, report, device, days):
    name = 'collection-' + ('blank-existing-defaults' if days == 'missing' else 'explicit-clear') + '-' + device
    context, page, before = boot(browser, server, report, name, device, days)
    try:
        start_draft(page)
        if days == 'missing':
            report.check(name + ': existing project without collection settings stays blank', page.locator('#billingDueDate').input_value() == '' and page.locator('#billingPaymentTerms').input_value() == '' and page.locator('#billingRecalculateDueDate').count() == 0)
        else:
            page.locator('#billingDueDate').fill('')
            page.locator('#billingPaymentTerms').fill('')
        page.locator('[data-billing-mode="daily"]').click()
        set_date(page, '#draftBillingDate', '2026-12-20')
        report.check(name + ': blank selections survive mode and date edits', page.locator('#billingDueDate').input_value() == '' and page.locator('#billingPaymentTerms').input_value() == '')
        readonly(report, name, page, before)
        assert_created(page, report, name, before, '', '')
        report.case(name)
    finally:
        context.close()


def run_project_settings(browser, server, report, device):
    name = 'collection-project-settings-' + device
    context, page, before = boot(browser, server, report, name, device)
    try:
        page.evaluate("()=>KushePhase1.navigate('projects')")
        page.evaluate('(id)=>KusheProjects.openProject(id)', PROJECT)
        page.locator('[data-project-tab="settings"]').click()
        form = page.locator('#projectBillingSettingsForm')
        report.check(name + ': project settings read the saved collection fields', form.locator('[name="defaultPaymentDays"]').input_value() == '30' and form.locator('[name="defaultPaymentTerms"]').input_value() == TERMS)
        form.locator('[name="defaultPaymentDays"]').fill('0')
        form.locator('[name="defaultPaymentTerms"]').fill(EDITED_TERMS)
        geometry(page, report, name, '#projectBillingSettingsForm .project-billing-setting-block:last-child')
        readonly(report, name + '-before-save', page, before)
        form.locator('button[type="submit"]').click()
        page.wait_for_function('(id)=>KuSheERPStore.getState().projects.find(p=>p.id===id).defaultPaymentDays===0', arg=PROJECT)
        after = public(page)
        for key in ('billings', 'receivables', 'receipts', 'retentionReceipts', 'dailyLogs', 'commissions', 'payroll', 'salaryPayments', 'bankTransactions'):
            report.check(name + ': explicitly saving defaults leaves old ' + key + ' untouched', after[key] == before['idb']['main'][key])
        page.locator('#editCurrentProject').click()
        master = page.locator('#projectMasterForm')
        report.check(name + ': master editor shows the same zero-day and edited-terms defaults', master.locator('[name="defaultPaymentDays"]').input_value() == '0' and master.locator('[name="defaultPaymentTerms"]').input_value() == EDITED_TERMS)
        master.locator('[data-close-detail]').click()
        start_draft(page)
        report.check(name + ': zero is a valid same-day default for the next new draft', page.locator('#billingDueDate').input_value() == page.locator('#draftBillingDate').input_value() and page.locator('#billingPaymentTerms').input_value() == EDITED_TERMS)
        report.check(name + ': opening future draft does not backfill earlier records', public(page) == after)
        report.case(name)
    finally:
        context.close()



def run_legacy_project_rename(browser, server, report, device):
    name = 'collection-legacy-project-rename-' + device
    context, page, before = boot(browser, server, report, name, device, 'missing')
    try:
        page.evaluate("()=>KushePhase1.navigate('projects')")
        page.evaluate('(id)=>KusheProjects.openProject(id)', PROJECT)
        page.locator('#editCurrentProject').click()
        master = page.locator('#projectMasterForm')
        report.check(name + ': an old project without collection fields is presented with empty controls',
            master.locator('[name="defaultPaymentDays"]').input_value() == ''
            and master.locator('[name="defaultPaymentTerms"]').input_value() == '')
        master.locator('[name="name"]').fill('SYN-K32 legacy project renamed only')
        master.locator('button[type="submit"]').click()
        page.locator('#projectMasterForm').wait_for(state='detached')
        after = public(page)
        project = next(row for row in after['projects'] if row['id'] == PROJECT)
        old_customer = next(row for row in before['idb']['main']['customers'] if row['id'] == CUSTOMER)
        customer = next(row for row in after['customers'] if row['id'] == CUSTOMER)
        report.check(name + ': unrelated rename does not materialize blank collection fields on old project',
            project['name'] == 'SYN-K32 legacy project renamed only'
            and 'defaultPaymentDays' not in project and 'defaultPaymentTerms' not in project)
        report.check(name + ': unrelated old-project save cannot erase existing customer collection defaults',
            customer['defaultPaymentDays'] == old_customer['defaultPaymentDays'] == 14
            and customer['defaultPaymentTerms'] == old_customer['defaultPaymentTerms'] == 'SYN-K32 existing customer terms')
        for key in ('billings', 'receivables', 'receipts', 'retentionReceipts', 'dailyLogs', 'commissions', 'payroll', 'salaryPayments', 'bankTransactions'):
            report.check(name + ': old project rename leaves ' + key + ' exact', after[key] == before['idb']['main'][key])
        report.case(name)
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--browser', type=Path)
    args = parser.parse_args()
    root = args.root.resolve()
    report = Report(args.output.resolve())
    report.data.update(schema='k32-real-collection-ui-v1', baseCommit='6ea7380c8b90b1e12b12be2330389a925260682a',
        headCommit=subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),
        sources={path:hashlib.sha256((root/path).read_bytes()).hexdigest() for path in PATHS},
        productionDataTouched=False, databaseChanged=False,
        fixtureMethod='public synthetic history; exact real Store and UI; forwarding submit observer; loopback only')
    try:
        server = Server((root/'assets/js/erp-store.js').read_bytes(),root,extra=[*STYLES,*SCRIPTS])
        server.resources['/fixture.html'] = (HTML.encode('utf-8'),'text/html; charset=utf-8')
        with server, sync_playwright() as playwright:
            executable = select_browser(args.browser)
            browser = playwright.chromium.launch(headless=True,**({'executable_path':executable} if executable else {}))
            try:
                for device in VIEWPORTS:
                    for fn, arguments in [(run_draft,()),(run_blank,('missing',)),(run_blank,(30,)),(run_project_settings,()),(run_legacy_project_rename,())]:
                        try:
                            fn(browser,server,report,device,*arguments)
                        except Exception as error:
                            report.data['failures'].append({'case':fn.__name__,'device':device,'arguments':list(arguments),'message':str(error),'traceback':traceback.format_exc()})
                            report.flush()
                            traceback.print_exc()
            finally:
                browser.close()
        report.check('all browser requests remain in the exact owned loopback allowlist', not report.data['externalRequests'], report.data['externalRequests'])
        report.check('no unhandled collection UI page errors', not report.data['pageErrors'], report.data['pageErrors'])
        report.data['status'] = 'BLOCKED' if report.data['failures'] or any(not item['passed'] for item in report.data['checks']) else 'K32_COLLECTION_UI_PASS'
        return 0 if report.data['status'] == 'K32_COLLECTION_UI_PASS' else 1
    except Exception as error:
        report.data['status']='BLOCKED'
        report.data['failures'].append({'message':str(error),'traceback':traceback.format_exc()})
        traceback.print_exc()
        return 1
    finally:
        report.save('SOURCE_SCOPE.json',{'sources':report.data['sources'],'servedSources':report.data.get('servedSources',[])})
        report.flush()
        print(json.dumps({key:report.data[key] for key in ('status','passCount','failCount','failures')},ensure_ascii=False,indent=2),flush=True)


if __name__ == '__main__':
    raise SystemExit(main())
