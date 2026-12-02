#!/usr/bin/env python3
"""Read-only usability evidence on exact K37 modules and synthetic loopback data.

Existing K35 bootstrap and Store helpers are imported without modification.
The bootstrap's synthetic writes finish before the baseline. The probe then
only navigates, searches, opens/cancels forms and moves keyboard focus. It never
submits a form, accepts a destructive confirmation, or uses a hosted ERP.
"""
import argparse
import importlib.util
import json
from pathlib import Path
import sys
import traceback

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k35-tests'))
spec = importlib.util.spec_from_file_location(
    'erp_audit_existing_k35_interface', ROOT / '.p41-k35-tests/interface_acceptance.py')
base = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = base
spec.loader.exec_module(base)
from playwright.sync_api import sync_playwright

VIEWPORTS = {'desktop': (1440, 900), 'mobile-narrow': (320, 640)}
DIALOGS = (
    ('projects', '#newProject', '#projectMasterForm'),
    ('quotations', '#addQuotation', '#quotationForm'),
    ('payables', '#newPayable', '#newPayableForm'),
    ('materials', '#newMaterial', '#materialMasterForm'),
    ('employees', '#newEmployee', '#employeeForm'),
    ('commissions', '#addCommission', '#dailyWorkForm'),
    ('invoices', '#newInputInvoice', '#inputInvoiceForm'),
    ('receivables', None, '#receiptEditorForm'),
)

INVENTORY = r'''root => {
  const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden';};
  const clean=s=>String(s||'').replace(/\s+/g,' ').trim();
  const describe=e=>({tag:e.tagName,id:e.id,name:e.name||'',type:e.type||'',text:clean(e.innerText||e.textContent).slice(0,100),ariaLabel:e.getAttribute('aria-label')||'',title:e.title||''});
  const labelled=e=>clean(e.getAttribute('aria-label'))||clean((e.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent||'').join(' '))||clean([...(e.labels||[])].map(l=>l.textContent).join(' '));
  const controls=[...root.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,summary,[role=button]')].filter(visible);
  const inputs=controls.filter(e=>e.matches('input,select,textarea'));
  const unnamed=controls.filter(e=>!e.matches('input,select,textarea')&&!labelled(e)&&!clean(e.title)&&(!clean(e.innerText||e.textContent)||/^[×✕+−–\-→←›‹…⋮▾▸◀▶↑↓?✎🗑\s]+$/u.test(clean(e.innerText||e.textContent))));
  const smallTargets=controls.map(e=>{const target=e.matches('input[type=checkbox],input[type=radio]')&&e.closest('label')?e.closest('label'):e,r=target.getBoundingClientRect();return {...describe(e),width:Math.round(r.width),height:Math.round(r.height)};}).filter(e=>e.width<40||e.height<40);
  const textSamples=[...root.querySelectorAll('p,small,label,th,td,dt,dd')].filter(visible).map(e=>({tag:e.tagName,text:clean(e.innerText||e.textContent).slice(0,100),fontSize:parseFloat(getComputedStyle(e).fontSize)})).filter(e=>e.text);
  const statuses=[...root.querySelectorAll('.commission-status,.project-status,.receipt-status,.ar-k3444-status,.ar-status-badge,[data-status-label]')].filter(visible).map(e=>clean(e.textContent)).filter(Boolean);
  const scrollTables=[...root.querySelectorAll('table')].filter(visible).map(e=>{let p=e.parentElement;while(p&&p!==root&&!/(auto|scroll)/.test(getComputedStyle(p).overflowX))p=p.parentElement;return {className:e.className,columns:e.querySelectorAll('thead th').length,rows:e.querySelectorAll('tbody tr').length,horizontalScroller:Boolean(p&&p!==root&&p.scrollWidth>p.clientWidth+1),scrollerTabIndex:p?.tabIndex??null};});
  return {controls:controls.length,unnamedControls:unnamed.map(describe),inputsWithoutExplicitLabel:inputs.filter(e=>!labelled(e)).map(e=>({...describe(e),placeholder:e.placeholder||''})),smallTargets,textBelow14:textSamples.filter(e=>e.fontSize<14).slice(0,70),statuses:[...new Set(statuses)],tables:scrollTables};
}'''

DIALOG_GEOMETRY = r'''node => {
  const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden';};
  const clean=s=>String(s||'').replace(/\s+/g,' ').trim();
  const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
  const name=clean(node.getAttribute('aria-label'))||clean((node.getAttribute('aria-labelledby')||'').split(/\s+/).map(id=>document.getElementById(id)?.textContent||'').join(' '));
  const controls=[...node.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,summary,[tabindex]')].filter(e=>!e.disabled&&e.tabIndex>=0&&visible(e));
  return {rect:rect(node),viewport:{width:innerWidth,height:innerHeight},role:node.getAttribute('role'),modal:node.getAttribute('aria-modal'),accessibleName:name,visibleTitle:clean(node.querySelector('h1,h2,h3')?.textContent),focusWithin:node.contains(document.activeElement),active:{tag:document.activeElement?.tagName,id:document.activeElement?.id||''},focusableCount:controls.length};
}'''

FOCUS_EDGE = r'''(node, edge) => {
  const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden';};
  const controls=[...node.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,summary,[tabindex]')].filter(e=>!e.disabled&&e.tabIndex>=0&&visible(e));
  const target=edge==='first'?controls[0]:controls[controls.length-1];
  target?.focus();return Boolean(target&&document.activeElement===target);
}'''


class Report(base.Report):
    def __init__(self, output):
        super().__init__(output)
        self.data.update(schema='erp-k37-readonly-ui-audit-v1',
                         releaseBase='b76d4b04', viewports=VIEWPORTS,
                         inventory=[], dialogs=[], searches=[], globalSearch=[],
                         scope='15 modules; 8 cancelled form types; keyboard and narrow viewport observations',
                         productionDataTouched=False, formSubmissions=0)


def settle(page):
    page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')


def storage(page, baseline, report, label):
    base.assert_storage(page, baseline, report, label)
    report.check(label + ' emits no business commit', page.evaluate('()=>__erpAuditCommits.length') == 0)


def search_probe(page, report, device, module, view):
    search = page.locator(view + ' input[type="search"]:visible').first
    if not search.count():
        return
    marker = 'SYN-AUDIT-NO-MATCH-9840'
    before = page.locator(view).inner_text()
    search.fill(marker)
    # Existing module search debounces are at most a few hundred milliseconds.
    # Observe the settled real UI; no timers, handlers, data or styles are replaced.
    page.wait_for_timeout(450)
    settle(page)
    current = page.locator(view + ' input[type="search"]:visible').first
    after = page.locator(view).inner_text()
    focus = current.evaluate('e=>document.activeElement===e')
    empty = page.locator(view).evaluate(r'''root=>[...root.querySelectorAll('[class*=empty],[role=status]')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0;}).map(e=>e.textContent.trim()).filter(Boolean)''')
    record = {'device': device, 'module': module, 'query': marker,
              'inputRetained': current.input_value() == marker,
              'focusRetained': focus, 'visibleEmptyFeedback': empty,
              'textChanged': before != after, 'afterText': after[-1600:]}
    report.data['searches'].append(record)
    report.check(device + ' ' + module + ' search keeps keyboard focus after filtering', focus, record)
    report.check(device + ' ' + module + ' no-match search provides readable empty feedback', bool(empty), record)
    if device.startswith('mobile'):
        page.screenshot(path=report.qa / (device + '-' + module + '-no-match.png'))
    current.fill('')
    page.wait_for_timeout(450)
    settle(page)


def global_search_probe(page, baseline, report, device):
    search = page.locator('#globalSearch')
    if not search.is_visible():
        report.data['globalSearch'].append({'device': device, 'visible': False})
        return
    state = base.finance.public(page)
    bill = next((row for row in state['billings'] if row.get('number') or row.get('sourceNo')), None)
    if not bill:
        raise RuntimeError('Synthetic billing search witness is missing')
    query = bill.get('number') or bill['sourceNo']
    search.fill(query)
    settle(page)
    results = page.locator('#searchPopover [data-search-module="billings"]')
    record = {'device': device, 'visible': True, 'query': query,
              'results': results.evaluate_all('(rows)=>rows.map(e=>({text:e.textContent.trim(),module:e.dataset.searchModule,targetId:e.dataset.searchTargetId||null}))')}
    if results.count():
        results.first.click()
        settle(page)
        record.update(routeAfter=page.evaluate('()=>document.body.dataset.route'),
                      visibleDialogCount=page.locator('[role="dialog"]:visible').count(),
                      billingFilter=page.locator('#billingQuery').input_value() if page.locator('#billingQuery').count() else None)
        page.screenshot(path=report.qa / (device + '-global-billing-search-destination.png'))
    report.data['globalSearch'].append(record)
    if search.is_visible():
        search.fill('')
        search.press('Escape')
    storage(page, baseline, report, device + ' global search destination')


def receipt_trigger(page):
    record = page.locator('[data-ar-record="ar:SYN-K30-BILL-A-AR"]')
    group = page.locator('#receivablesApp .ar-k343-project-group').filter(has=record).first
    if group.count() and not group.evaluate('e=>e.open'):
        group.locator(':scope > summary').click()
    if not record.evaluate('e=>e.open'):
        record.locator(':scope > summary').click()
    return record.locator('.receivable-action-collect:visible').first


def close_form(page, form):
    candidate = page.locator(
        form + ' [data-close-detail]:visible,' + form + ' [data-close-employee]:visible,' +
        form + ' [data-cancel]:visible,.quotation-close:visible').first
    if not candidate.count():
        raise RuntimeError('No original cancel control for ' + form)
    candidate.click()
    page.locator(form).wait_for(state='hidden')


def dialog_probe(page, baseline, report, device, module, trigger_selector, form):
    label = device + ' ' + module + ' form'
    base.navigate(page, device, module)
    trigger = page.locator(trigger_selector + ':visible').first if trigger_selector else receipt_trigger(page)
    trigger_handle = trigger.element_handle()
    trigger.click()
    form_node = page.locator(form)
    form_node.wait_for(state='visible')
    settle(page)
    dialog = form_node.evaluate_handle('e=>e.closest("[role=dialog],.commission-drawer,.erp-detail-card,.receipt-card")||e')
    info = dialog.evaluate(DIALOG_GEOMETRY)
    report.check(label + ' opening moves focus into the dialog', info['focusWithin'], info)
    report.check(label + ' exposes a programmatic dialog name', bool(info['accessibleName']), info)
    report.check(label + ' stays within viewport horizontally',
                 info['rect']['left'] >= -1 and info['rect']['right'] <= info['viewport']['width'] + 1, info)
    inventory = dialog.evaluate(INVENTORY)
    submit = form_node.locator('button[type="submit"]:visible').last
    reach_error = None
    try:
        submit.scroll_into_view_if_needed(timeout=4000)
        submit.click(trial=True, timeout=4000)
        reachable = submit.evaluate(r'''e=>{const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);return {rect:{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height},withinViewport:r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1,receivesPointer:hit===e||e.contains(hit)};}''')
    except Exception as error:
        reach_error = str(error)
        reachable = {'withinViewport': False, 'receivesPointer': False}
    report.check(label + ' original submit can be reached without submitting',
                 reachable['withinViewport'] and reachable['receivesPointer'],
                 {'button': reachable, 'error': reach_error})
    page.screenshot(path=report.qa / (device + '-' + module + '-form-footer.png'))
    first_focused = dialog.evaluate(FOCUS_EDGE, 'first')
    if first_focused:
        page.keyboard.press('Shift+Tab')
        backwards = dialog.evaluate('e=>e.contains(document.activeElement)')
    else:
        backwards = False
    report.check(label + ' Shift-Tab remains inside the modal', backwards)
    last_focused = dialog.evaluate(FOCUS_EDGE, 'last')
    if last_focused:
        page.keyboard.press('Tab')
        forwards = dialog.evaluate('e=>e.contains(document.activeElement)')
    else:
        forwards = False
    report.check(label + ' Tab remains inside the modal', forwards)
    dialog.evaluate(FOCUS_EDGE, 'first')
    page.keyboard.press('Escape')
    settle(page)
    escape_closed = not form_node.is_visible()
    report.check(label + ' Escape closes the unsaved empty form', escape_closed)
    if not escape_closed:
        close_form(page, form)
    restored = trigger_handle.evaluate('e=>document.activeElement===e')
    report.check(label + ' closing returns focus to the opener', restored)
    report.data['dialogs'].append({'device': device, 'module': module, 'form': form,
                                  'opening': info, 'inventory': inventory,
                                  'submit': reachable, 'submitError': reach_error,
                                  'shiftTabContained': backwards, 'tabContained': forwards,
                                  'escapeClosed': escape_closed, 'focusRestored': restored})
    storage(page, baseline, report, label + ' cancelled')


def run_device(browser, server, report, device, styles, scripts, body):
    width, height = VIEWPORTS[device]
    with browser.new_context(viewport={'width': width, 'height': height},
                             is_mobile=device.startswith('mobile'),
                             has_touch=device.startswith('mobile'),
                             timezone_id='Asia/Taipei', locale='zh-TW',
                             service_workers='block') as context:
        page = base.seed_and_install(context, server, report, device, styles, scripts, body)
        baseline = base.finance.raw(page)
        page.evaluate('()=>{window.__erpAuditCommits=[];window.addEventListener("kushe:store-committed",event=>__erpAuditCommits.push(event.detail));}')
        report.data.setdefault('baselineDigests', {})[device] = base.digest(baseline)
        for module, title, view, primary in base.MODULES:
            label = device + ' ' + module
            print('AUDIT', label, flush=True)
            try:
                base.navigate(page, device, module)
                page.locator(view).wait_for(state='visible')
                base.prepare_overview(page, report, label, module, view)
                geometry = base.geometry(page, view)
                report.check(label + ' overview has no page overflow',
                             geometry['documentWidth'] <= width + 1 and not geometry['overflow'], geometry)
                inventory = page.locator(view).evaluate(INVENTORY)
                report.data['inventory'].append({'device': device, 'module': module,
                                                 'title': title, 'geometry': geometry,
                                                 **inventory})
                if device.startswith('mobile'):
                    page.screenshot(path=report.qa / (device + '-' + module + '-overview.png'))
                search_probe(page, report, device, module, view)
                storage(page, baseline, report, label + ' overview and search')
            except Exception as error:
                report.check(label + ' probe completes', False, str(error))
                page.screenshot(path=report.qa / (device + '-' + module + '-probe-failure.png'))
            report.flush()
        try:
            global_search_probe(page, baseline, report, device)
        except Exception as error:
            report.check(device + ' global search probe completes', False, str(error))
        for module, trigger, form in DIALOGS:
            try:
                dialog_probe(page, baseline, report, device, module, trigger, form)
            except Exception as error:
                report.check(device + ' ' + module + ' dialog probe completes', False, str(error))
                page.screenshot(path=report.qa / (device + '-' + module + '-dialog-probe-failure.png'))
                if page.locator(form).is_visible():
                    close_form(page, form)
            report.flush()
        storage(page, baseline, report, device + ' complete read-only probe')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--devices', default='desktop,mobile-narrow')
    args = parser.parse_args()
    report = Report(args.output.resolve())
    try:
        styles, scripts, body = base.paths_and_dom()
        with base.make_server(styles, scripts) as server, sync_playwright() as runtime:
            browser = runtime.chromium.launch(headless=True)
            report.data['browserVersion'] = browser.version
            try:
                for device in args.devices.split(','):
                    run_device(browser, server, report, device, styles, scripts, body)
            finally:
                browser.close()
        report.check('no external request attempted', not report.data['externalRequests'], report.data['externalRequests'])
        report.check('no uncaught browser error', not report.data['pageErrors'], report.data['pageErrors'])
        report.data['status'] = 'FAIL' if report.data['failures'] else 'PASS'
    except Exception as error:
        report.check('audit harness completes', False, {'error': str(error), 'traceback': traceback.format_exc()})
        report.data['status'] = 'FAIL'
    finally:
        report.flush()
        print(json.dumps({key: report.data.get(key) for key in ('status', 'passCount', 'failCount')}, ensure_ascii=False), flush=True)
    return 0 if report.data['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
