#!/usr/bin/env python3
"""K36 history UI in owned loopback profiles, using the real app and Store.

Existing K35/K30/K28 helpers are imported without changing their source. All
synthetic fixture writes happen before the captured baseline. Thereafter only
real navigation, filter, search, expand/collapse and back controls are clicked.
No hosted ERP, Supabase, account credentials or user backup is available.
"""
import argparse
from copy import deepcopy
import importlib.util
import json
from pathlib import Path
import sys
import traceback

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k35-tests'))
spec = importlib.util.spec_from_file_location('k36_existing_k35_interface', ROOT / '.p41-k35-tests/interface_acceptance.py')
base = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = base
spec.loader.exec_module(base)
finance = base.finance

PROJECT = 'SYN-K30-PROJECT-A'
OTHER_PROJECT = 'SYN-K30-PROJECT-B'
HISTORY = '[data-k36-history]'
ENTRY = '[data-k36-entry]'
HOSTILE = 'SYN-K36-條件 <img src=x onerror="window.__k36Injected=1"> & " <svg onload="window.__k36Injected=2">'


class Report(base.Report):
    def __init__(self, output):
        super().__init__(output)
        self.data.update(schema='k36-project-history-interface-v1',
                         fixture='unchanged K35/K30/K28 synthetic bootstrap plus real pre-baseline Store writers',
                         settingsTemporaryMode='display-only synthetic deviceSecurityStatus; no actual security or Store mode change',
                         storageFingerprints=[], sourceModel=[])

    def require(self, name, condition, details=None):
        self.check(name, condition, details)
        if not condition:
            raise AssertionError(name)


def invoke(page, report, name, method, *args):
    result = finance.call(page, method, *args)
    report.require(name + ' real synthetic ' + method + ' succeeds', result['ok'], result if not result['ok'] else None)
    return result.get('result')


def prepare_history_sources(page, report, device):
    """Only synthetic writer calls before the read-only baseline begins."""
    page.evaluate('()=>{if(!window.__k35Synthetic)throw Error("K36_SYNTHETIC_ONLY");window.__k36Injected=0;}')
    group = page.evaluate(finance.GROUP_SETUP)
    document = group['document']
    report.require(device + ' synthetic merged document contains both project originals',
                   set(document['sourceIds']) == set(finance.IDS[:2]))
    values = finance.allowance_input(group_id=document['id'], key='K36-HISTORY-POST')
    preview = invoke(page, report, device, 'billingAllowancePreview', values)
    report.require(device + ' real allowance preview admits synthetic source', preview.get('allowed') is True, preview.get('blockers'))
    posted = invoke(page, report, device, 'postBillingAllowance', {**deepcopy(values), 'expectedSnapshot':preview['snapshot']})
    reverse_values = finance.reversal_input(posted['id'], key='K36-HISTORY-REVERSE')
    reverse_preview = invoke(page, report, device, 'billingAllowancePreview', reverse_values)
    report.require(device + ' real reversal preview admits the same source', reverse_preview.get('allowed') is True, reverse_preview.get('blockers'))
    reversed_event = invoke(page, report, device, 'reverseBillingAllowance', posted['id'], {**deepcopy(reverse_values), 'expectedSnapshot':reverse_preview['snapshot']})
    snapshot = invoke(page, report, device, 'retentionClaimSnapshot', finance.ARS[0])
    invoke(page, report, device, 'saveRetentionClaimPlan', finance.ARS[0], {
        'claimDate':'2026-11-09', 'conditionNote':HOSTILE, 'conditionsConfirmed':False,
        'expectedSnapshot':snapshot, 'idempotencyKey':'SYN-K36-HISTORY-PLAN'})
    state = finance.public(page)
    plan = state['meta']['retentionClaimPlans'][-1]
    report.require(device + ' synthetic sources preserve post and reverse as separate ledger events',
                   posted['id'] != reversed_event['id'] and reversed_event['reverseOf'] == posted['id'])
    report.require(device + ' condition plan is explicitly unconfirmed', plan['conditionsConfirmed'] is False)
    page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
    return {'merged':document['id'],'post':posted['id'],'reverse':reversed_event['id'],'plan':plan['id']}


def storage_checkpoint(page, baseline, report, label):
    current = finance.raw(page)
    before_hash, after_hash = base.digest(baseline), base.digest(current)
    report.data['storageFingerprints'].append({'step':label,'before':before_hash,'after':after_hash})
    report.require(label + ' keeps all durable data, mirrors, tokens and sessions unchanged', current == baseline,
                   None if current == baseline else {'before':before_hash,'after':after_hash})
    report.require(label + ' keeps published data equal to durable primary', finance.public(page) == baseline['idb']['main'])
    report.require(label + ' invokes no Store commit notification', page.evaluate('()=>__k36CommitEvents.length') == 0)


def reset_page_top(page):
    page.evaluate('()=>{const frame=document.querySelector(".page-frame");if(frame)frame.scrollTo({top:0,left:0,behavior:"instant"});window.scrollTo(0,0)}')


def history_to_top(page):
    page.locator(HISTORY).evaluate('''el=>{
      const frame=document.querySelector('.page-frame'),header=document.querySelector('.topbar');
      if(frame&&header)frame.scrollTop+=el.getBoundingClientRect().top-header.getBoundingClientRect().bottom-12;
    }''')


def capture_card(page, card, path):
    """Capture a complete card without changing app styles, markup or data.

    Interaction/layout acceptance stays at the declared viewport. Only this
    screenshot temporarily gets more vertical room so the fixed-height frame
    cannot clip the card or place its sticky header over the captured content.
    """
    viewport = page.viewport_size
    if not viewport:
        raise RuntimeError('Card capture requires the declared test viewport')
    saved = page.evaluate('''()=>{
      const frame=document.querySelector('.page-frame'),header=document.querySelector('.topbar');
      if(!frame||!header)throw Error('K36_CARD_CAPTURE_SHELL_MISSING');
      return {top:frame.scrollTop,left:frame.scrollLeft,scrollHeight:frame.scrollHeight,
        headerHeight:header.getBoundingClientRect().height,windowX:scrollX,windowY:scrollY};
    }''')
    height = int(max(viewport['height'], saved['scrollHeight'] + saved['headerHeight'] + 96))
    settle = '()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))'
    try:
        page.set_viewport_size({'width':viewport['width'], 'height':height})
        reset_page_top(page)
        page.evaluate(settle)
        bounds = card.evaluate('''el=>{
          const r=el.getBoundingClientRect(),f=document.querySelector('.page-frame').getBoundingClientRect(),
            h=document.querySelector('.topbar').getBoundingClientRect();
          return {card:{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height},
            frame:{left:f.left,right:f.right,top:f.top,bottom:f.bottom},headerBottom:h.bottom,
            viewport:{width:innerWidth,height:innerHeight}};
        }''')
        rect, frame, actual = bounds['card'], bounds['frame'], bounds['viewport']
        if not (rect['width'] > 0 and rect['height'] > 0
                and rect['left'] >= max(0, frame['left']) - 1
                and rect['right'] <= min(actual['width'], frame['right']) + 1
                and rect['top'] >= max(0, frame['top'], bounds['headerBottom']) - 1
                and rect['bottom'] <= min(actual['height'], frame['bottom']) + 1):
            raise RuntimeError('Card capture would be clipped or obscured: ' + json.dumps(bounds))
        card.screenshot(path=path)
    finally:
        page.set_viewport_size(viewport)
        page.evaluate('''saved=>{
          const frame=document.querySelector('.page-frame');
          if(frame)frame.scrollTo({top:saved.top,left:saved.left,behavior:'instant'});
          window.scrollTo({top:saved.windowY,left:saved.windowX,behavior:'instant'});
        }''', saved)
        page.evaluate(settle)


def visible_entries(page):
    return page.locator(HISTORY + ' ' + ENTRY).evaluate_all('rows=>rows.map(e=>({id:e.dataset.k36Entry,type:e.dataset.k36Type}))')


def exact_entries(page, report, label, expected):
    actual = visible_entries(page)
    report.require(label + ' shows every matching source exactly once',
                   [x['id'] for x in actual] == [x['id'] for x in expected],
                   {'actual':actual,'expected':[{'id':e['id'],'type':e['type']} for e in expected]})
    report.require(label + ' source types agree with the model',
                   {(e['id'],e['type']) for e in actual} == {(e['id'],e['type']) for e in expected})
    dates = page.locator(HISTORY + ' ' + ENTRY).evaluate_all('''rows=>rows.map(e=>({
      id:e.dataset.k36Entry,date:e.querySelector('time')?.getAttribute('datetime')||null,
      text:e.querySelector('.k36-history-date')?.textContent||'',
      amountText:e.querySelector('.k36-history-amount strong')?.textContent||null,
      amountUnknown:!!e.querySelector('.k36-history-amount.is-unknown'),
      amountNote:e.querySelector('.k36-history-amount-note')?.textContent||null}))''')
    by_id = {e['id']:e for e in expected}
    report.require(label + ' shows actual saved dates rather than only date-field labels',
                   all((row['date'] == by_id[row['id']]['date']
                        and by_id[row['id']]['date'][:10] in row['text'])
                       if by_id[row['id']]['date'] else (row['date'] is None and '日期未記錄' in row['text'])
                       for row in dates), dates)
    null_values = [row for row in dates if by_id[row['id']]['amount'] is None]
    report.require(label + ' never renders an unknown or unallocated amount as zero',
                   all((row['amountText'] == '金額未記錄或待核對' and row['amountUnknown'])
                       if by_id[row['id']].get('amountDisplay') == 'unknown'
                       else (row['amountText'] is None and row['amountNote'] == by_id[row['id']]['amountLabel'])
                       for row in null_values), null_values)


def layout(page, report, label):
    geometry = base.geometry(page, HISTORY)
    report.require(label + ' has no document overflow or controls outside the viewport',
                   geometry['documentWidth'] <= geometry['viewport'] + 1
                   and geometry['view']['left'] >= -1
                   and geometry['view']['right'] <= geometry['viewport'] + 1
                   and not geometry['overflow'], geometry)
    controls = page.locator(HISTORY + ' button,' + HISTORY + ' input,' + HISTORY + ' summary').evaluate_all('''nodes=>nodes.filter(e=>e.getBoundingClientRect().width>0).map(e=>({tag:e.tagName,height:e.getBoundingClientRect().height,text:(e.textContent||'').slice(0,30)}))''')
    report.require(label + ' exposes actual operable controls', len(controls) > 0)


def open_project(page, report, device, project_id):
    base.navigate(page, device, 'projects')
    target = page.locator('[data-open-project="' + project_id + '"]:visible,[data-project-detail="' + project_id + '"]:visible').first
    report.require(device + ' selected project is reachable by its original visible control', target.count() == 1)
    target.click()
    page.locator('#backProjects').wait_for(state='visible')
    expected_name = next(r['name'] for r in finance.public(page)['projects'] if r['id'] == project_id)
    report.require(device + ' existing detail opens the selected project', page.locator('#projectsApp .project-detail-head h1').inner_text() == expected_name)
    tabs = page.locator('#projectsApp .project-tabs [data-project-tab]').evaluate_all('nodes=>nodes.map(e=>({id:e.dataset.projectTab,text:e.textContent.trim()}))')
    report.require(device + ' all six original project tabs remain in order', [e['id'] for e in tabs[:6]] == ['overview','daily','billing','costs','people','settings'], tabs)
    report.require(device + ' history adds exactly one tab', len([e for e in tabs if e['id'] == 'history']) == 1)
    page.locator('[data-project-tab="history"]').click()
    page.locator(HISTORY).wait_for(state='visible')
    report.require(device + ' actual history tab is selected', 'is-active' in (page.locator('[data-project-tab="history"]').get_attribute('class') or ''))
    model = page.evaluate('(projectId)=>KusheProjectHistoryModel.build({snapshot:KuSheERPStore.getState(),projectId})', project_id)
    report.require(device + ' real saved fixture has a valid history model', model['valid'] is True)
    report.data['sourceModel'].append({'device':device,'projectId':project_id,'events':model['events'],'notices':model['notices']})
    exact_entries(page, report, device + ' initial history', model['events'])
    history_to_top(page)
    layout(page, report, device + ' initial history')
    return model


def exercise_history(page, report, device, baseline, sources):
    model = open_project(page, report, device, PROJECT)
    expected_types = {'construction','billing','merged_document','allowance','receipt','retention_condition'}
    report.require(device + ' fixture actually exercises construction, financial lineage and condition history',
                   expected_types <= {e['type'] for e in model['events']}, [e['type'] for e in model['events']])
    page.screenshot(path=report.qa/(device + '-project-history.png'), full_page=False)
    storage_checkpoint(page, baseline, report, device + ' open history')

    for category in sorted({event['type'] for event in model['events']}):
        button = page.locator(HISTORY + ' button[data-k36-filter="' + category + '"]')
        button.click()
        report.require(device + ' category ' + category + ' has pressed state', button.get_attribute('aria-pressed') == 'true')
        expected = [event for event in model['events'] if event['type'] == category]
        exact_entries(page, report, device + ' category ' + category, expected)
        if category == 'allowance':
            allowance = page.locator(HISTORY + ' ' + ENTRY).filter(has=page.locator('[data-k36-source-id="' + sources['post'] + '"]'))
            allowance_details = allowance.locator('details[data-k36-details]')
            allowance_details.locator(':scope > summary').click()
            capture_card(page, allowance, report.qa/(device + '-project-history-allowance-card.png'))
            allowance_details.locator(':scope > summary').click()
        storage_checkpoint(page, baseline, report, device + ' category ' + category)

    absent_types = {'construction','billing','merged_document','allowance','receipt','retention_receipt','cheque','retention_condition'} - {event['type'] for event in model['events']}
    if absent_types:
        empty_category = sorted(absent_types)[0]
        page.locator(HISTORY + ' button[data-k36-filter="' + empty_category + '"]').click()
        report.require(device + ' existing zero-count category shows honest empty state',
                       page.locator(HISTORY + ' ' + ENTRY).count() == 0 and page.locator(HISTORY + ' [data-k36-empty]').is_visible())
        storage_checkpoint(page, baseline, report, device + ' empty category')

    page.locator(HISTORY + ' button[data-k36-filter="all"]').click()
    search = page.locator(HISTORY + ' input[data-k36-search]')
    search.fill('SYN-K36-條件')
    page.wait_for_function('()=>document.querySelectorAll("[data-k36-history] [data-k36-entry]").length===1')
    exact_entries(page, report, device + ' literal condition search', [e for e in model['events'] if e['source']['id'] == sources['plan']])
    report.require(device + ' search retains the actual focused input', search.evaluate('e=>document.activeElement===e'))
    storage_checkpoint(page, baseline, report, device + ' search')
    search.fill('SYN-K36-NO-MATCH-9d629d')
    report.require(device + ' unmatched search removes all prior entries', page.locator(HISTORY + ' ' + ENTRY).count() == 0)
    report.require(device + ' unmatched search exposes a zero result count', '0' in page.locator(HISTORY + ' [data-k36-result-count]').inner_text())
    search.fill('')
    exact_entries(page, report, device + ' clear search restores complete history', model['events'])

    page.locator(HISTORY + ' button[data-k36-filter="retention_condition"]').click()
    entry = page.locator(HISTORY + ' ' + ENTRY).first
    details = entry.locator('details[data-k36-details]')
    details.locator(':scope > summary').click()
    report.require(device + ' actual details control expands source details', details.get_attribute('open') is not None)
    report.require(device + ' retained hostile source text is readable as literal text', HOSTILE in entry.inner_text())
    report.require(device + ' exact saved source identity remains bound to its entry',
                   entry.locator('[data-k36-source]').get_attribute('data-k36-source-id') == sources['plan'])
    plan_event = next(e for e in model['events'] if e['source']['id'] == sources['plan'])
    report.require(device + ' expanded lineage displays every recorded source reference',
                   all(str(row['value']) in entry.inner_text() for row in plan_event['lineage']))
    report.require(device + ' saved future date does not become a completion event', '2026-11-09' in entry.inner_text())
    report.require(device + ' stored markup creates no executable elements', page.locator(HISTORY + ' [onerror],' + HISTORY + ' [onload],' + HISTORY + ' img[src="x"]').count() == 0)
    report.require(device + ' no stored event handler executed', page.evaluate('()=>window.__k36Injected') == 0)
    history_to_top(page)
    layout(page, report, device + ' expanded condition')
    page.screenshot(path=report.qa/(device + '-project-history-condition.png'), full_page=False)
    capture_card(page, entry, report.qa/(device + '-project-history-condition-card.png'))
    details.locator(':scope > summary').click()
    report.require(device + ' actual details control collapses again', details.get_attribute('open') is None)
    storage_checkpoint(page, baseline, report, device + ' expand and collapse')

    page.locator('#backProjects').click()
    page.locator('#newProject').wait_for(state='visible')
    report.require(device + ' original back button returns to the project list', page.locator(HISTORY).count() == 0)
    storage_checkpoint(page, baseline, report, device + ' back to projects')
    other = open_project(page, report, device, OTHER_PROJECT)
    report.require(device + ' other project does not inherit first project condition', not any(e['source']['id'] == sources['plan'] for e in other['events']))
    report.require(device + ' other project includes its saved retention receipt', any(e['type'] == 'retention_receipt' for e in other['events']))
    page.locator(HISTORY + ' button[data-k36-filter="retention_receipt"]').click()
    exact_entries(page, report, device + ' other project retention receipt', [e for e in other['events'] if e['type'] == 'retention_receipt'])
    history_to_top(page)
    page.screenshot(path=report.qa/(device + '-project-history-retention.png'), full_page=False)
    capture_card(page, page.locator(HISTORY + ' ' + ENTRY).first,
                 report.qa/(device + '-project-history-retention-card.png'))
    storage_checkpoint(page, baseline, report, device + ' project ID separation')
    page.locator('#backProjects').click()
    page.locator('#newProject').wait_for(state='visible')


def exercise_temporary_settings_copy(page, report, device, baseline):
    # This changes only the synthetic display contract after real Store bootstrap.
    # setDeviceMode remains the unchanged K35 throwing stub and is never clicked.
    page.evaluate('''()=>{
      if(!window.__k35Synthetic||!KuSheERPStore.getState().meta.k35Synthetic)throw Error('K36_SYNTHETIC_ONLY');
      window.__k36SecurityStatusBefore=KusheCloudSync.deviceSecurityStatus;
      KusheCloudSync.deviceSecurityStatus=()=>({trusted:false,mode:'temporary',explicit:false});
    }''')
    base.navigate(page, device, 'settings')
    card = page.locator('#settingsApp .settings-device-security')
    card.wait_for(state='visible')
    text = card.inner_text()
    report.require(device + ' settings removes obsolete next-stage text', '下一階段啟用' not in page.locator('#settingsApp').inner_text())
    report.require(device + ' settings explains actual temporary session memory',
                   '目前工作階段的記憶體' in text and '不寫入本機帳務快取' in text)
    report.require(device + ' settings distinguishes cloud session from persistent cache',
                   '本機快取與自動同步' in text and '不啟用（使用雲端即時模式）' in text)
    report.require(device + ' original trust control remains visible without being clicked', card.locator('#settingsDeviceTrust').is_visible())
    report.require(device + ' temporary fixture still disables full backup download', page.locator('#settingsBackup').is_disabled())
    card.screenshot(path=report.qa/(device + '-settings-temporary-copy.png'))
    storage_checkpoint(page, baseline, report, device + ' settings copy under temporary display contract')
    page.evaluate('()=>{KusheCloudSync.deviceSecurityStatus=window.__k36SecurityStatusBefore;delete window.__k36SecurityStatusBefore;}')


def run_device(browser, server, report, device, styles, scripts, body):
    width, height = base.VIEWPORTS[device]
    with browser.new_context(viewport={'width':width,'height':height},is_mobile=device=='mobile',
                             has_touch=device=='mobile',timezone_id='Asia/Taipei',locale='zh-TW',service_workers='block') as context:
        page = base.seed_and_install(context, server, report, device, styles, scripts, body)
        try:
            report.require(device + ' real viewport is exact', page.evaluate('()=>innerWidth') == width)
            report.require(device + ' new pure model is loaded by the original entrypoint', page.evaluate('()=>typeof KusheProjectHistoryModel?.build==="function"'))
            sources = prepare_history_sources(page, report, device)
            baseline = finance.raw(page)
            report.data.setdefault('baselineDigests', {})[device] = base.digest(baseline)
            page.evaluate('''()=>{window.__k36CommitEvents=[];window.addEventListener('kushe:store-committed',e=>__k36CommitEvents.push(e.detail||{}));}''')
            storage_checkpoint(page, baseline, report, device + ' captured baseline')
            exercise_history(page, report, device, baseline, sources)
            exercise_temporary_settings_copy(page, report, device, baseline)
            storage_checkpoint(page, baseline, report, device + ' complete read-only session')
            report.data['cases'].append({'device':device,'complete':True})
        except Exception as error:
            report.check(device + ' history interaction completes', False, str(error))
            report.data.setdefault('diagnostics', []).append({'device':device,**base.interaction_diagnostic(page)})
            page.screenshot(path=report.qa/(device + '-failure.png'), full_page=False)
            traceback.print_exc()
        finally:
            report.flush()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--browser')
    parser.add_argument('--devices',default='desktop,mobile')
    args = parser.parse_args()
    report = Report(args.output.resolve())
    try:
        styles, scripts, body = base.paths_and_dom()
        report.require('new project history model is an actual entrypoint script', 'assets/js/project-history-k36.js' in scripts)
        with base.make_server(styles, scripts) as server, sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True,executable_path=args.browser)
            try:
                for device in args.devices.split(','):
                    run_device(browser, server, report, device, styles, scripts, body)
            finally:
                browser.close()
        report.require('both declared desktop and mobile sessions complete', len(report.data['cases']) == len(args.devices.split(',')))
        report.require('no external request attempted', not report.data['externalRequests'], report.data['externalRequests'])
        report.require('no uncaught browser error', not report.data['pageErrors'], report.data['pageErrors'])
        report.data['status'] = 'PASS' if not report.data['failures'] else 'FAIL'
    except Exception as error:
        report.check('harness completes', False, str(error))
        report.data['status'] = 'FAIL'
        traceback.print_exc()
    finally:
        report.flush()
        print(report.data['status'],report.data['passCount'],'PASS',report.data['failCount'],'FAIL',flush=True)
    return 0 if report.data['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
