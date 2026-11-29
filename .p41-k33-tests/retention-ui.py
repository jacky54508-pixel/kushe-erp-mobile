#!/usr/bin/env python3
"""K33 desktop/mobile acceptance through the real Store and real UI.

Owned empty browser profiles, an exact loopback resource allowlist and wholly
synthetic history only. No financial calculation, writer or renderer is mocked.
"""
import argparse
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
from k30_browser_store import (Report, Server, raw, public, call, invoke, select_browser,
                              restrict, JOURNAL, EMERGENCY, STORE_TOKEN, RECEIPT_TOKEN, GATES)
from k30_browser_ui import STYLES as OLD_STYLES, SCRIPTS as OLD_SCRIPTS, VIEWPORTS
from retention_ui_fixture import fixture, html, CUSTOMER, ARS, AR, SOURCE, NOTE, ESCAPED_NOTE
from playwright.sync_api import sync_playwright

STYLES = [*OLD_STYLES, 'assets/css/retention-claims.css']
SCRIPTS = ['assets/js/retention-claims.js', *OLD_SCRIPTS, 'assets/js/dashboard.js']
PATHS = ['assets/js/erp-store.js', *STYLES, *SCRIPTS]
META_WRITES = {'retentionClaimPlans', 'updatedAt', 'businessSnapshotRevision', 'receiptCommitVersion'}
FILTERS = ('outstanding', 'all', 'claimable', 'upcoming', 'unplanned',
           'conditions_pending', 'scheduled', 'settled', 'invalid')
FORM = '#retentionClaimForm'
DATE = FORM + ' input[name="claimDate"]'
NOTE_FIELD = FORM + ' textarea[name="conditionNote"]'
CONFIRMED = FORM + ' input[name="conditionsConfirmed"]'
OVERLAY = '.retention-claims-overlay'


def ledger(state):
    result = state.get('meta', {}).get('retentionClaimPlans', [])
    if not isinstance(result, list):
        raise AssertionError('retentionClaimPlans must be an append-only array')
    return result


def rows(page, receivable_id=''):
    # JSON represents a deliberately non-finite invalid balance as null. Keep
    # that distinct from zero in the machine evidence and amount assertions.
    return page.evaluate('(id)=>JSON.parse(JSON.stringify(KuSheERPStore.retentionClaimRows(id)))', receivable_id)


def one_row(page, receivable_id):
    found = rows(page, receivable_id)
    if len(found) != 1 or found[0]['receivableId'] != receivable_id:
        raise AssertionError('expected one exact retention source: ' + receivable_id)
    return found[0]


def readonly(report, name, page, before):
    report.check(name + ': primary, mirrors, journal, tokens and public state remain exact',
                 raw(page) == before and public(page) == before['idb']['main'])


def commit(report, name, page, before, receivable_id):
    after = raw(page)
    old, new = before['idb']['main'], after['idb']['main']
    old_plans, new_plans = ledger(old), ledger(new)
    report.check(name + ': exactly one plan event is appended without rewriting its history',
                 len(new_plans) == len(old_plans) + 1 and new_plans[:-1] == old_plans)
    event = new_plans[-1]
    report.check(name + ': appended event identifies the exact original receivable',
                 event.get('schema') == 'kushe.retention.claim-plan.v1'
                 and event.get('receivableId') == receivable_id and bool(event.get('id')), event)
    report.check(name + ': every financial collection, source, setting and record order stays byte-equivalent',
                 set(new) == set(old)
                 and all(new.get(key) == value for key, value in old.items() if key not in ('meta', 'audit')))
    report.check(name + ': unrelated metadata stays byte-equivalent',
                 {k: v for k, v in new['meta'].items() if k not in META_WRITES}
                 == {k: v for k, v in old['meta'].items() if k not in META_WRITES})
    revision, previous = new['meta']['businessSnapshotRevision'], old['meta']['businessSnapshotRevision']
    report.check(name + ': one audit entry and one revision with the exact parent are committed',
                 len(new['audit']) == len(old['audit']) + 1 and new['audit'][1:] == old['audit']
                 and revision['sequence'] == previous['sequence'] + 1 and revision['parentId'] == previous['id'])
    report.check(name + ': committed plan agrees across primary, mirrors, tokens and public state',
                 public(page) == new and json.loads(after['local'][EMERGENCY]) == new
                 and after['idb'][JOURNAL]['phase'] == 'COMMIT_VERIFIED'
                 and json.loads(after['local'][STORE_TOKEN])['revisionId'] == revision['id']
                 and after['local'][RECEIPT_TOKEN] == revision['id']
                 and all(after[layer][gate] is None for layer in ('idb', 'local', 'session') for gate in GATES))
    return after


def setup_plan(page, report, name, receivable_id, claim_date, confirmed, note=NOTE):
    before = raw(page)
    snapshot = invoke(page, report, name, 'retentionClaimSnapshot', receivable_id)
    invoke(page, report, name, 'saveRetentionClaimPlan', receivable_id,
           {'claimDate': claim_date, 'conditionNote': note, 'conditionsConfirmed': confirmed,
            'expectedSnapshot': snapshot, 'idempotencyKey': 'SYN-K33-UI-PLAN-' + name})
    return commit(report, name, page, before, receivable_id)


def install_ui(page, server, report, name, served):
    for path in STYLES:
        page.add_style_tag(url=server.origin + '/' + path)
    # Fixture navigation only. Production dialogs and their geometry use the
    # candidate's unchanged styles; no layout correction is applied to them.
    page.add_style_tag(content='''.page-frame{margin-left:0!important}.page-frame>.view{display:none!important;min-width:0;max-width:100%;padding:18px}.page-frame>.view.synthetic-visible{display:block!important}#dashboard{display:none!important}#dashboard.synthetic-visible{display:block!important}*{scroll-behavior:auto!important;animation:none!important;transition:none!important}@media(max-width:620px){.page-frame>.view{padding:12px}}''')
    for path in SCRIPTS:
        page.add_script_tag(url=server.origin + '/' + path)
    page.evaluate('''() => {
      window.__k33Show=async route=>{
        KusheReceivables.deactivate(); document.body.dataset.route=route;
        document.querySelectorAll('.page-frame>.view').forEach(node=>node.classList.toggle('synthetic-visible',route==='receivables'&&node.id==='receivablesView'));
        document.getElementById('dashboard').classList.toggle('synthetic-visible',route==='dashboard');
        if(route==='receivables')await KusheReceivables.activate();else KusheDashboard.refresh();
      };
      KusheDashboard.init();
    }''')
    page.evaluate("()=>__k33Show('receivables')")
    report.check(name + ': every served production source matches the exact candidate bytes',
                 served == report.data['sources'], served)
    report.data.setdefault('servedSources', []).append({'case': name, 'sha256': dict(served)})
    report.check(name + ': real receivables renderer mounts one retention toolbar',
                 page.locator('#retentionClaimToolbar').count() == 1)


def boot(browser, server, report, name, device, plans=False, failure_probe=False):
    context = browser.new_context(viewport=VIEWPORTS[device], is_mobile=device == 'mobile',
                                  has_touch=device == 'mobile', service_workers='block',
                                  timezone_id='Asia/Taipei' if device == 'mobile' else 'UTC')
    try:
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
        report.check(name + ': fresh owned profile accepts only the public synthetic fixture',
                     page.evaluate('x=>__k28Seed(x)', fixture()) is True)
        page.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
        invoke(page, report, name, 'load')
        invoke(page, report, name, 'saveCustomer',
               {'name': 'SYN-K33 虛構客戶', 'note': 'SYN-K33 explicit fixture normalization'}, CUSTOMER)
        before = raw(page)
        report.check(name + ': normalized public baseline equals durable primary', public(page) == before['idb']['main'])
        report.check(name + ': immutable historical financial witnesses are present',
                     all(before['idb']['main'].get(key) for key in ('invoices', 'receipts', 'retentionReceipts',
                         'commissions', 'dailyLogs', 'payroll', 'salaryPayments', 'bankTransactions', 'banks')))
        report.check(name + ': loading historical records does not manufacture claim plans',
                     'retentionClaimPlans' not in before['idb']['main'].get('meta', {}))
        today = page.evaluate('''()=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return `${p.year}-${p.month}-${p.day}`}''')
        if plans:
            for kind, offset, confirmed in [('conditions_pending', -1, False), ('claimable', 0, True),
                                            ('upcoming', 7, True), ('scheduled', 8, True)]:
                setup_plan(page, report, name + '-setup-' + kind, AR[kind],
                           (date.fromisoformat(today) + timedelta(days=offset)).isoformat(), confirmed)
        before = raw(page)
        if failure_probe:
            # Only presentation failure is injected. Every write, calculation,
            # permission check and transaction still executes the real Store.
            page.evaluate('''() => {
              const real=KuSheERPStore,toast=KushePhase1.toast;
              window.__k33FailureMode='';window.__k33ReadFailure=false;
              window.KuSheERPStore=Object.freeze({...real,
                retentionClaimRows(...args){
                  if(__k33ReadFailure)throw new Error('SYN-K33 post-commit display read failure');
                  return real.retentionClaimRows(...args);
                },
                async saveRetentionClaimPlan(...args){
                  const result=await real.saveRetentionClaimPlan(...args);
                  if(__k33FailureMode==='read')window.__k33ReadFailure=true;
                  return result;
                }});
              KushePhase1.toast=(...args)=>{
                if(__k33FailureMode==='toast')throw new Error('SYN-K33 toast presentation failure');
                return toast(...args);
              };
            }''')
        install_ui(page, server, report, name, served)
        readonly(report, name + '-load-ui', page, before)
        return context, page, before, today, served
    except Exception:
        context.close()
        raise


def manager_ids(page):
    return page.locator(OVERLAY + ' [data-retention-row]').evaluate_all('nodes=>nodes.map(n=>n.dataset.retentionRow)')


def expected_ids(all_rows, filter_value, query=''):
    query = query.strip().lower()
    return sorted(row['receivableId'] for row in all_rows
                  if (filter_value == 'all' or filter_value == 'outstanding' and row['reminderState'] != 'settled'
                      or row['reminderState'] == filter_value)
                  and (not query or query in ' '.join(str(row.get(key) or '') for key in
                       ('sourceNo', 'customerName', 'projectName', 'conditionNote')).lower()))


def geometry(page, report, name):
    card = page.locator(OVERLAY + ' .retention-claims-card')
    facts = card.evaluate('''node=>{
      const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
      const body=node.querySelector('.retention-claims-body');
      return {box:rect(node),viewport:{width:innerWidth,height:innerHeight},body:{...rect(body),scroll:body.scrollWidth,client:body.clientWidth},
        controls:[...node.querySelectorAll('input,textarea,select,button')].filter(e=>e.getClientRects().length).map(e=>({name:e.name||e.id||e.textContent.trim(),...rect(e)}))};
    }''')
    box, viewport, body = facts['box'], facts['viewport'], facts['body']
    report.check(name + ': dialog fits the real viewport and has no horizontal content clipping',
                 box['left'] >= -1 and box['right'] <= viewport['width'] + 1
                 and box['top'] >= -1 and box['bottom'] <= viewport['height'] + 1
                 and body['scroll'] <= body['client'] + 1
                 and all(control['left'] >= box['left'] - 1 and control['right'] <= box['right'] + 1
                         and control['height'] > 0 for control in facts['controls']), facts)
    report.check(name + ': one named accessible dialog owns the manager or form',
                 page.locator(OVERLAY).count() == 1 and card.get_attribute('role') == 'dialog'
                 and card.get_attribute('aria-modal') == 'true'
                 and bool(page.locator('#retentionClaimsTitle').inner_text().strip()))
    report.save(name + '-geometry.json', facts)
    page.screenshot(path=str(report.qa / (name + '.png')), full_page=False)


def close_dialog(page):
    page.locator(OVERLAY + ' [data-retention-close]').first.click()
    page.locator(OVERLAY).wait_for(state='detached')


def open_manager(page):
    page.locator('#retentionClaimToolbar button').click()
    page.locator('#retentionClaimFilter').wait_for(state='visible')


def open_plan(page, receivable_id):
    page.locator(OVERLAY + ' [data-retention-plan="' + receivable_id + '"]').click()
    page.locator(FORM).wait_for(state='visible')


def fill_plan(page, claim_date, note, confirmed):
    page.locator(DATE).fill(claim_date)
    page.locator(NOTE_FIELD).fill(note)
    page.locator(CONFIRMED).set_checked(confirmed)


def save_plan(page, report, name, receivable_id, expected):
    before = raw(page)
    page.locator('[data-retention-save]').click()
    page.wait_for_function('(count)=>KuSheERPStore.getState().meta.retentionClaimPlans?.length===count+1',
                           arg=len(ledger(before['idb']['main'])))
    page.locator(FORM).wait_for(state='detached')
    page.locator('#retentionClaimFilter').wait_for(state='visible')
    after = commit(report, name, page, before, receivable_id)
    row = one_row(page, receivable_id)
    report.check(name + ': saved date, note, confirmation and reminder state match the explicit UI choices',
                 all(row.get(key) == value for key, value in expected.items()), row)
    report.save(name + '.json', {'before': before, 'after': after, 'row': row})
    return after


def ime_binding_probe(page):
    """Observe native binding support without changing the production input."""
    return page.evaluate('''() => {
      const descriptor=(node,key)=>{
        for(let owner=node;owner;owner=Object.getPrototypeOf(owner)){
          const d=Object.getOwnPropertyDescriptor(owner,key);
          if(d)return {owner:owner.constructor?.name||'',get:typeof d.get,set:typeof d.set,value:typeof d.value};
        }
        return null;
      };
      const cases=[];
      for(const eventClass of ['CompositionEvent','Event']){
        const node=document.createElement('input');node.type='search';
        const before={startIn:'oncompositionstart' in node,endIn:'oncompositionend' in node,
          startDescriptor:descriptor(node,'oncompositionstart'),endDescriptor:descriptor(node,'oncompositionend'),
          inputDescriptor:descriptor(node,'oninput')};
        const counts={compositionstart:{listener:0,property:0},compositionend:{listener:0,property:0}};
        const events=[];
        for(const type of Object.keys(counts)){
          node.addEventListener(type,event=>{counts[type].listener++;events.push({binding:'listener',type:event.type,eventClass:event.constructor.name})});
          node['on'+type]=event=>{counts[type].property++;events.push({binding:'property',type:event.type,eventClass:event.constructor.name})};
        }
        for(const type of Object.keys(counts))node.dispatchEvent(new window[eventClass](type,{bubbles:true,composed:true,data:'SYN-K33'}));
        cases.push({eventClass,detached:!node.isConnected,before,after:{startOwn:Object.hasOwn(node,'oncompositionstart'),
          endOwn:Object.hasOwn(node,'oncompositionend'),startDescriptor:descriptor(node,'oncompositionstart'),
          endDescriptor:descriptor(node,'oncompositionend')},counts,events});
      }
      return {userAgent:navigator.userAgent,platform:navigator.platform,cases};
    }''')


def start_ime_trace(page):
    page.evaluate('''() => {
      const original=window.__k33OldSearch,events=[],started=performance.now();
      const types=['focus','blur','focusin','focusout','compositionstart','compositionupdate','compositionend','beforeinput','input','change'];
      const snapshot=()=>{const current=document.querySelector('#retentionClaimSearch');return {
        sameNode:current===original,originalConnected:original.isConnected,
        activeIsOriginal:document.activeElement===original,activeId:document.activeElement?.id||'',
        activeTag:document.activeElement?.tagName||'',value:current?.value??null,
        originalValue:original.value,filter:document.querySelector('#retentionClaimFilter')?.value??null};};
      const record=(type,event)=>{if(events.length>=100)return;events.push({sequence:events.length,
        elapsedMs:Math.round((performance.now()-started)*100)/100,type,
        ...(event?{eventClass:event.constructor.name,isTrusted:event.isTrusted,
          isComposing:typeof event.isComposing==='boolean'?event.isComposing:null,
          inputType:event.inputType??null,data:event.data??null,targetIsOriginal:event.target===original}:{}),...snapshot()});};
      const listener=event=>{if(event.target===original||event.target?.id==='retentionClaimSearch')record(event.type,event)};
      types.forEach(type=>document.addEventListener(type,listener,true));
      const observer=new MutationObserver(()=>record('body-child-mutation'));
      observer.observe(document.body,{childList:true});
      window.__k33ImeEvidence=()=>({userAgent:navigator.userAgent,snapshot:snapshot(),events:[...events]});
      window.__k33StopImeTrace=()=>{record('trace-end');types.forEach(type=>document.removeEventListener(type,listener,true));observer.disconnect();return __k33ImeEvidence()};
      record('trace-start');
    }''')


def search(page, report, name, value, all_rows, filter_value='all', ime=False):
    if ime:
        report.save(name + '-binding-probe.json', ime_binding_probe(page))
    field = page.locator('#retentionClaimSearch')
    field.focus()
    page.evaluate('()=>{window.__k33OldSearch=document.querySelector("#retentionClaimSearch")}')
    if ime:
        start_ime_trace(page)
        field.dispatch_event('compositionstart')
    try:
        field.fill(value)
        if ime:
            # Keep the original operation, interval and assertion unchanged.
            # Evidence separates a missing event binding from native fill
            # ending a composition, or an unrelated focus/DOM replacement.
            page.wait_for_timeout(250)
            evidence = page.evaluate('()=>__k33ImeEvidence()')
            report.save(name + '-ime-before-commit.json', evidence)
            report.check(name + ': composing text retains its original input node and focus',
                         page.evaluate('()=>document.querySelector("#retentionClaimSearch")===__k33OldSearch&&document.activeElement===__k33OldSearch'),
                         evidence)
            field.dispatch_event('compositionend')
        page.wait_for_function('()=>document.querySelector("#retentionClaimSearch")!==__k33OldSearch')
        page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
        report.check(name + ': debounced search keeps focus, complete query and chosen filter',
                     page.evaluate('()=>document.activeElement===document.querySelector("#retentionClaimSearch")')
                     and page.locator('#retentionClaimSearch').input_value() == value
                     and page.locator('#retentionClaimFilter').input_value() == filter_value)
        report.check(name + ': search displays exactly matching real source identities',
                     sorted(manager_ids(page)) == expected_ids(all_rows, filter_value, value))
    finally:
        if ime:
            report.save(name + '-ime-events.json', page.evaluate('()=>__k33StopImeTrace()'))


def read_only_flow(browser, server, report, device):
    name = 'ui-' + device + '-historical-read-cancel-reload'
    print('RUN', name, flush=True)
    context, page, before, today, served = boot(browser, server, report, name, device)
    try:
        old = one_row(page, AR['unplanned'])
        report.check(name + ': old claimable label alone never invents a date or confirms conditions',
                     old['reminderState'] == 'unplanned' and old['claimDate'] == ''
                     and old['conditionsConfirmed'] is False and old['hasPlan'] is False
                     and old['legacyStatus'] == 'claimable', old)
        # Deliberately select a month with none of the target historical bills.
        month_selector = '#receivableMonth' if device == 'desktop' else '#receivablesApp .mobile-filter-common input[type="month"]'
        page.locator(month_selector).fill(today[:7])
        page.locator(month_selector).dispatch_event('change')
        open_manager(page)
        report.check(name + ': retention entry includes old sources across all billing periods',
                     AR['unplanned'] in manager_ids(page)
                     and page.locator('#retentionClaimFilter').input_value() == 'outstanding')
        geometry(page, report, name + '-manager')
        open_plan(page, AR['unplanned'])
        fill_plan(page, today, NOTE, True)
        geometry(page, report, name + '-cancel-form')
        readonly(report, name + '-unsaved-fields', page, before)
        page.keyboard.press('Escape')
        page.locator(OVERLAY).wait_for(state='detached')
        readonly(report, name + '-cancel', page, before)
        served.clear()
        page.reload()
        page.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
        invoke(page, report, name + '-reload', 'load')
        install_ui(page, server, report, name + '-reload', served)
        open_manager(page)
        open_plan(page, AR['unplanned'])
        report.check(name + ': reload retains blank historical fields and discards cancelled input',
                     page.locator(DATE).input_value() == '' and page.locator(NOTE_FIELD).input_value() == ''
                     and not page.locator(CONFIRMED).is_checked())
        close_dialog(page)
        readonly(report, name + '-reload', page, before)
        report.save(name + '.json', {'before': before, 'after': raw(page), 'historicalRow': old})
        report.case(name)
    finally:
        context.close()


def edit_flow(browser, server, report, device):
    name = 'ui-' + device + '-explicit-plan-save-clear'
    print('RUN', name, flush=True)
    context, page, _, today, served = boot(browser, server, report, name, device)
    try:
        receivable_id = AR['unplanned']
        yesterday = (date.fromisoformat(today) - timedelta(days=1)).isoformat()
        open_manager(page)
        open_plan(page, receivable_id)
        fill_plan(page, yesterday, NOTE, False)
        save_plan(page, report, name + '-pending', receivable_id,
                  {'claimDate': yesterday, 'conditionNote': NOTE, 'conditionsConfirmed': False,
                   'reminderState': 'conditions_pending'})
        open_plan(page, receivable_id)
        page.locator(CONFIRMED).check()
        save_plan(page, report, name + '-confirmed', receivable_id,
                  {'claimDate': yesterday, 'conditionNote': NOTE, 'conditionsConfirmed': True,
                   'reminderState': 'claimable'})
        open_plan(page, receivable_id)
        page.locator(NOTE_FIELD).fill(ESCAPED_NOTE)
        report.check(name + ': editing the condition note requires fresh confirmation', not page.locator(CONFIRMED).is_checked())
        page.locator(CONFIRMED).check()
        page.locator(DATE).fill(today)
        report.check(name + ': editing the date also clears the old confirmation', not page.locator(CONFIRMED).is_checked())
        save_plan(page, report, name + '-changed-conditions', receivable_id,
                  {'claimDate': today, 'conditionNote': ESCAPED_NOTE, 'conditionsConfirmed': False,
                   'reminderState': 'conditions_pending'})
        row = page.locator(OVERLAY + ' [data-retention-row="' + receivable_id + '"]')
        report.check(name + ': condition content stays literal text without injected elements or execution',
                     row.locator('.retention-claim-note').inner_text() == ESCAPED_NOTE
                     and row.locator('.retention-claim-note svg').count() == 0
                     and page.evaluate('()=>window.__k33Injected!==true'))
        open_plan(page, receivable_id)
        page.locator(DATE).fill('')
        cleared = save_plan(page, report, name + '-cleared-date', receivable_id,
                            {'claimDate': '', 'conditionNote': ESCAPED_NOTE, 'conditionsConfirmed': False,
                             'reminderState': 'unplanned'})
        served.clear()
        page.reload()
        page.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
        invoke(page, report, name + '-reopen-saved', 'load')
        install_ui(page, server, report, name + '-reopen-saved', served)
        open_manager(page)
        open_plan(page, receivable_id)
        report.check(name + ': cleared date and exact condition text survive real durable reload',
                     page.locator(DATE).input_value() == '' and page.locator(NOTE_FIELD).input_value() == ESCAPED_NOTE
                     and not page.locator(CONFIRMED).is_checked())
        geometry(page, report, name + '-saved-form')
        close_dialog(page)
        readonly(report, name + '-reopen-saved', page, cleared)
        report.case(name)
    finally:
        context.close()


def reminder_flow(browser, server, report, device):
    name = 'ui-' + device + '-reminders-filters-search'
    print('RUN', name, flush=True)
    context, page, before, today, _ = boot(browser, server, report, name, device, plans=True)
    try:
        all_rows = rows(page)
        for kind in AR:
            report.check(name + ': fixture exercises actual ' + kind + ' classification',
                         one_row(page, AR[kind])['reminderState'] == kind)
        open_manager(page)
        for filter_value in FILTERS:
            page.locator('#retentionClaimFilter').select_option(filter_value)
            report.check(name + ': ' + filter_value + ' filter preserves exact source identity and count',
                         sorted(manager_ids(page)) == expected_ids(all_rows, filter_value))
        for kind in ('invalid', 'settled'):
            page.locator('#retentionClaimFilter').select_option(kind)
            report.check(name + ': ' + kind + ' source has no collection action',
                         page.locator(OVERLAY + ' [data-retention-collect="' + AR[kind] + '"]').count() == 0)
            if kind == 'invalid':
                source = page.locator(OVERLAY + ' [data-retention-row="' + AR[kind] + '"]')
                report.check(name + ': invalid money is visibly pending verification, never a false zero',
                             '待核對' in source.locator('.retention-claim-money').inner_text()
                             and source.locator('.retention-claim-issue').inner_text().strip())
            open_plan(page, AR[kind])
            report.check(name + ': ' + kind + ' arrangement is available for read-only inspection',
                         page.locator(DATE).is_disabled() and page.locator(NOTE_FIELD).is_disabled()
                         and page.locator(CONFIRMED).is_disabled() and page.locator('[data-retention-save]').count() == 0)
            page.locator('[data-retention-back]').click()
        page.locator('#retentionClaimFilter').select_option('all')
        for index, query in enumerate(('SYN-K33', SOURCE['claimable'], 'SYN-K33-no-matching-source')):
            search(page, report, name + '-search-' + str(index), query, all_rows)
        search(page, report, name + '-ime', '虛構案場', all_rows, ime=True)
        geometry(page, report, name + '-search')
        close_dialog(page)
        page.evaluate("()=>__k33Show('dashboard')")
        items = page.evaluate('(asOf)=>JSON.parse(JSON.stringify(KusheRetentionClaims.attentionItems(KuSheERPStore.getState(),asOf)))', today)
        snapshot = page.evaluate('()=>JSON.parse(JSON.stringify(KusheDashboard.readSnapshot().attentions.filter(row=>row.retentionFilter)))')
        report.check(name + ': homepage uses the same disjoint retention categories as the manager',
                     sorted((row['retentionFilter'], row['count'], row['amount']) for row in snapshot)
                     == sorted((row['retentionFilter'], row['count'], row['amount']) for row in items))
        report.check(name + ': settled funds are not counted as another reminder or duplicate legacy total',
                     sum(item['count'] for item in items) == len([row for row in all_rows if row['reminderState'] != 'settled'])
                     and page.locator('#attentionList [data-retention-filter]').count() == len(items)
                     and page.evaluate('()=>!KusheDashboard.readSnapshot().attentions.some(row=>row.type==="保留款待收")'))
        for item in items:
            state = item['retentionFilter']
            expected = [row for row in all_rows if row['reminderState'] == state]
            amount = None if any(row['outstanding'] is None for row in expected) else sum(row['outstanding'] for row in expected)
            report.check(name + ': ' + state + ' reminder counts and sums only its exact outstanding sources',
                         item['count'] == len(expected) and item['amount'] == amount)
            button = page.locator('#attentionList [data-retention-filter="' + state + '"]')
            report.check(name + ': retention shortcut avoids generic module navigation', button.get_attribute('data-module') is None)
            button.click()
            report.check(name + ': homepage ' + state + ' shortcut opens that exact source filter',
                         page.locator('#retentionClaimFilter').input_value() == state
                         and sorted(manager_ids(page)) == expected_ids(all_rows, state))
            if state == 'claimable':
                geometry(page, report, name + '-homepage-claimable')
            close_dialog(page)
        page.screenshot(path=str(report.qa / (name + '-dashboard.png')), full_page=True)
        readonly(report, name + '-all-read-actions', page, before)
        report.save(name + '.json', {'asOf': today, 'rows': all_rows, 'attentionItems': items,
                                   'dashboardAttentions': snapshot, 'before': before, 'after': raw(page)})
        report.case(name)
    finally:
        context.close()


def stale_and_collection_flow(browser, server, report, device):
    name = 'ui-' + device + '-stale-guard-original-collection'
    print('RUN', name, flush=True)
    context, page, _, today, _ = boot(browser, server, report, name, device, plans=True)
    try:
        receivable_id = AR['claimable']
        open_manager(page)
        open_plan(page, receivable_id)
        fill_plan(page, today, 'SYN-K33 unsaved user input must remain visible', True)
        changed = setup_plan(page, report, name + '-concurrent-real-save', receivable_id, today, False,
                             'SYN-K33 separately committed condition revision')
        page.wait_for_function('()=>document.querySelector("[data-retention-save]")?.disabled===true')
        report.check(name + ': changed source disables stale save and explains preserved input',
                     page.locator(NOTE_FIELD).input_value() == 'SYN-K33 unsaved user input must remain visible'
                     and page.locator(OVERLAY + ' .retention-claims-feedback').is_visible()
                     and '重新核對' in page.locator(OVERLAY + ' .retention-claims-feedback').inner_text())
        # Native form submission also must honor the stale guard; a disabled
        # button alone is not sufficient protection for an already-open form.
        page.locator(FORM).evaluate('form=>form.requestSubmit()')
        readonly(report, name + '-stale-native-submit', page, changed)
        geometry(page, report, name + '-stale-form')
        page.locator('[data-retention-back]').click()
        open_plan(page, receivable_id)
        report.check(name + ': reopening reads the actual committed revision',
                     page.locator(NOTE_FIELD).input_value() == 'SYN-K33 separately committed condition revision'
                     and not page.locator(CONFIRMED).is_checked() and page.locator('[data-retention-save]').is_enabled())
        page.locator('[data-retention-back]').click()
        target = one_row(page, ARS[1])
        report.check(name + ': original partial retention history remains linked with the expected balance',
                     target['retentionAmount'] == 4000 and target['retentionReceived'] == 1000 and target['outstanding'] == 3000)
        page.locator(OVERLAY + ' [data-retention-collect="' + ARS[1] + '"]').click()
        form = page.locator('#retentionReceiptForm')
        form.wait_for(state='visible')
        report.check(name + ': bridge opens the original single-source retention receipt form',
                     page.locator(OVERLAY).count() == 0
                     and page.locator('.erp-detail-overlay').count() == 1
                     and form.locator('[name="amount"]').input_value() == '3000'
                     and form.locator('[name="amount"]').get_attribute('max') == '3000'
                     and form.locator('[name="bankAccountId"]').count() == 1
                     and form.locator('[name="fee"]').count() == 1
                     and form.locator('[name="paymentMethod"]').count() == 1)
        page.screenshot(path=str(report.qa / (name + '-original-receipt-form.png')), full_page=False)
        page.locator('.erp-detail-overlay [data-close-detail]').first.click()
        page.locator('#retentionReceiptForm').wait_for(state='detached')
        readonly(report, name + '-collection-open-cancel', page, changed)
        report.save(name + '.json', {'beforeBridge': changed, 'afterBridge': raw(page), 'source': target})
        report.case(name)
    finally:
        context.close()


def committed_presentation_failure(browser, server, report, device, mode):
    name = 'ui-' + device + '-committed-' + mode + '-failure'
    print('RUN', name, flush=True)
    context, page, before, today, served = boot(browser, server, report, name, device, failure_probe=True)
    try:
        receivable_id = AR['unplanned']
        open_manager(page)
        open_plan(page, receivable_id)
        fill_plan(page, today, NOTE, True)
        page.evaluate('(mode)=>{window.__k33FailureMode=mode}', mode)
        page.locator('[data-retention-save]').click()
        page.wait_for_function('(count)=>KuSheERPStore.getState().meta.retentionClaimPlans?.length===count+1',
                               arg=len(ledger(before['idb']['main'])))
        feedback = page.locator(OVERLAY + ' .retention-claims-feedback')
        page.wait_for_function('()=>document.querySelector(".retention-claims-feedback")?.textContent.includes("畫面更新異常")')
        report.check(name + ': a durable success remains visibly identified as saved after a presentation error',
                     feedback.is_visible() and '已儲存' in feedback.inner_text()
                     and '勿重送' in feedback.inner_text() and '未儲存' not in feedback.inner_text())
        if mode == 'read':
            report.check(name + ': post-commit read failure preserves submitted input and disables resubmission',
                         page.locator(FORM).is_visible() and page.locator('[data-retention-save]').is_disabled()
                         and page.locator(DATE).input_value() == today and page.locator(NOTE_FIELD).input_value() == NOTE)
            page.locator(FORM).evaluate('form=>form.requestSubmit()')
        else:
            report.check(name + ': notification failure keeps the saved manager visible',
                         page.locator('#retentionClaimFilter').is_visible() and page.locator(FORM).count() == 0)
        saved = commit(report, name, page, before, receivable_id)
        page.evaluate('()=>{window.__k33FailureMode="";window.__k33ReadFailure=false}')
        geometry(page, report, name)
        close_dialog(page)
        served.clear()
        page.reload()
        page.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
        invoke(page, report, name + '-reload', 'load')
        install_ui(page, server, report, name + '-reload', served)
        open_manager(page)
        open_plan(page, receivable_id)
        report.check(name + ': reload proves the original single commit and exact saved values survived',
                     page.locator(DATE).input_value() == today and page.locator(NOTE_FIELD).input_value() == NOTE
                     and page.locator(CONFIRMED).is_checked() and len(ledger(public(page))) == 1)
        close_dialog(page)
        readonly(report, name + '-no-replay', page, saved)
        report.save(name + '.json', {'before': before, 'after': saved, 'reloaded': raw(page),
                                    'injectedFailure': 'presentation only, after the real Store commit'})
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
    report.data.update(schema='k33-real-retention-ui-v1', baseCommit='0426f5b45d632e771e68f815b77f101f751324fe',
                       headCommit=subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip(),
                       sources={path: hashlib.sha256((root / path).read_bytes()).hexdigest() for path in PATHS},
                       indexSha256=hashlib.sha256((root / 'index.html').read_bytes()).hexdigest(),
                       productionDataTouched=False, databaseChanged=False,
                       fixtureMethod='public synthetic financial witnesses; exact real Store, dashboard and receivables UI; loopback only')
    try:
        server = Server((root / 'assets/js/erp-store.js').read_bytes(), root, extra=[*STYLES, *SCRIPTS])
        server.resources['/fixture.html'] = (html(root).encode('utf-8'), 'text/html; charset=utf-8')
        with server, sync_playwright() as playwright:
            executable = select_browser(args.browser)
            browser = playwright.chromium.launch(headless=True, **({'executable_path': executable} if executable else {}))
            try:
                for device in VIEWPORTS:
                    for case, arguments in ((read_only_flow, ()), (edit_flow, ()), (reminder_flow, ()),
                                            (stale_and_collection_flow, ()),
                                            (committed_presentation_failure, ('read',)),
                                            (committed_presentation_failure, ('toast',))):
                        try:
                            case(browser, server, report, device, *arguments)
                        except Exception as error:
                            report.data['failures'].append({'case': case.__name__, 'device': device,
                                                           'arguments': list(arguments),
                                                           'message': str(error), 'traceback': traceback.format_exc()})
                            report.flush()
                            traceback.print_exc()
            finally:
                browser.close()
        report.check('all requests stay within the exact owned loopback resource allowlist',
                     not report.data['externalRequests'], report.data['externalRequests'])
        report.check('no unhandled retention, dashboard or receivables UI page errors',
                     not report.data['pageErrors'], report.data['pageErrors'])
        report.data['status'] = 'BLOCKED' if report.data['failures'] or any(not item['passed'] for item in report.data['checks']) else 'K33_RETENTION_UI_PASS'
        return 0 if report.data['status'] == 'K33_RETENTION_UI_PASS' else 1
    except Exception as error:
        report.data['status'] = 'BLOCKED'
        report.data['failures'].append({'message': str(error), 'traceback': traceback.format_exc()})
        traceback.print_exc()
        return 1
    finally:
        report.save('SOURCE_SCOPE.json', {'sources': report.data['sources'], 'indexSha256': report.data['indexSha256'],
                                         'servedSources': report.data.get('servedSources', [])})
        report.flush()
        print(json.dumps({key: report.data[key] for key in ('status', 'passCount', 'failCount', 'failures')}, ensure_ascii=False, indent=2), flush=True)


if __name__ == '__main__':
    raise SystemExit(main())
