#!/usr/bin/env python3
"""Actual K37 daily form at desktop and mobile sizes, synthetic loopback only."""
import argparse
import json
from pathlib import Path
import sys
import traceback

sys.dont_write_bytecode = True
from browser_store import (ROOT, RULE, DATE, AMOUNT, Report, base,
                           EMPLOYEE, OTHER_EMPLOYEE, NEW_PROJECT,
                           assert_saved, coherent, assert_financial_unchanged)
from playwright.sync_api import sync_playwright

SCRIPTS = (
    'assets/js/display-sort.js',
    'assets/js/project-billing-defaults.js',
    'assets/js/daily-draft-review.js',
    'assets/js/commission-agreement-ui.js',
    'assets/js/commissions.js',
    'assets/js/daily-pay-compact.js',
)
STYLES = (
    'assets/css/app.css',
    'assets/css/commissions-scoped.css',
    'assets/css/daily-pay-compact.css',
    'assets/css/daily-draft-review.css',
    'assets/css/project-billing-defaults.css',
    'assets/css/enterprise-shell-k35.css',
    'assets/css/enterprise-modules-k35.css',
)
VIEWPORTS = {'desktop': {'width': 1440, 'height': 1000},
             'mobile': {'width': 390, 'height': 844}}


def mount(page, server, report, name):
    before = base.raw(page)
    page.evaluate('''() => {
      document.body.dataset.route='commissions';
      const root=document.querySelector('#commissionsApp');
      const section=document.createElement('section');
      section.id='commissionsView';section.className='view';
      root.before(section);section.append(root);
      const viewport=document.createElement('meta');
      viewport.name='viewport';viewport.content='width=device-width,initial-scale=1';
      document.head.append(viewport);
      window.__k37Toasts=[];
      window.KusheKpi={register(){}};
      window.KushePhase1={toast(message){window.__k37Toasts.push(String(message))}};
      window.__k37Commits=[];
      window.addEventListener('kushe:data-updated',event=>__k37Commits.push(event.detail));
    }''')
    for path in STYLES:
        page.add_style_tag(url=server.origin + '/' + path)
    for path in SCRIPTS:
        page.add_script_tag(url=server.origin + '/' + path)
    page.evaluate('()=>KusheCommissions.activate()')
    page.locator('#commissionMonthFilter').fill(DATE[:7])
    page.locator('#commissionMonthFilter').dispatch_event('change')
    report.check(name + ': real UI mounting preserves business storage',
                 base.raw(page) == before and base.public(page) == before['idb']['main'])


def read_draft(page):
    return page.evaluate('()=>document.querySelector("#dailyWorkForm")._dailySubmitContext.readDraft()')


def rate(page, employee=EMPLOYEE):
    return page.locator('#dailyWorkForm input[name=dailyCommissionRate][data-employee-id="' + employee + '"]')


def money_number(text):
    return int(''.join(character for character in text if character.isdigit()))


def fill_form(page):
    page.locator('#addCommission').click()
    page.locator('#dailyWorkForm').wait_for(state='visible')
    page.locator('#dailyWorkForm [name=date]').fill(DATE)
    page.locator('#dailyWorkForm [name=dailyEmployees][value="' + EMPLOYEE + '"]').check()
    page.locator('#dailyWorkForm .daily-house-project').select_option(NEW_PROJECT)
    page.locator('#dailyWorkForm .daily-house-name').fill('SYN-K37-HOUSE')
    page.locator('#dailyWorkForm .daily-house-name').dispatch_event('change')
    page.locator('#dailyWorkForm .daily-line-choice').select_option('manual')
    page.locator('#dailyWorkForm .daily-line-item').fill('SYN-K37-WORK')
    page.locator('#dailyWorkForm .daily-line-price').fill('500')
    page.locator('#dailyWorkForm .daily-line-qty').fill('22')
    page.locator('#dailyWorkForm [name=note]').fill('SYN-K37 actual daily form')
    details = page.locator('#dailyWorkForm .daily-pay-details')
    if details.get_attribute('open') is None:
        details.locator(':scope > summary').click()


def screenshot(page, report, device, label, locator=None):
    if locator:
        locator.scroll_into_view_if_needed()
    page.screenshot(path=str(report.output / 'screenshots' / (device + '-daily-60-' + label + '.png')),
                    full_page=False)


def ordinary_ui(browser, server, report, device):
    name = 'ordinary-daily-ui-' + device
    print('RUN', name, flush=True)
    context = browser.new_context(viewport=VIEWPORTS[device],
                                  is_mobile=device == 'mobile', has_touch=device == 'mobile',
                                  service_workers='block')
    page = None
    try:
        page, before = base.boot(context, server, report, name)
        mount(page, server, report, name)
        fill_form(page)
        default = read_draft(page)
        report.check(name + ': one selected worker still defaults to fifty percent',
                     default['employeeIds'] == [EMPLOYEE]
                     and default['commissionRates'][EMPLOYEE] == '50'
                     and default.get('commissionRateRule') == RULE
                     and default['workMode'] == 'none', default)
        report.check(name + ': default preview uses the full eleven-thousand pretax basis',
                     money_number(page.locator('#dailyUntaxedTotal').inner_text()) == AMOUNT
                     and money_number(page.locator('#dailyCommissionTotal').inner_text()) == 5500)
        rate(page).fill('60')
        report.check(name + ': sixty percent is visibly valid and previews six-thousand-six-hundred',
                     page.locator('#dailyCommissionPoolStatus').get_attribute('data-valid') == 'true'
                     and '60.00%' in page.locator('#dailyCommissionPoolStatus').inner_text()
                     and money_number(page.locator('#dailyCommissionTotal').inner_text()) == 6600)
        ordinary_draft = read_draft(page)
        agreement = page.locator('#dailyWorkForm [data-daily-commission-agreement][data-project-id="'
                                 + NEW_PROJECT + '"] [data-agreement-enabled]')
        agreement.check()
        policy_draft = read_draft(page)
        report.check(name + ': selecting the existing agreement policy retains sixty but enforces fifty',
                     agreement.is_checked() and rate(page).input_value() == '60'
                     and rate(page).get_attribute('max') == '50'
                     and page.locator('#dailyCommissionPoolStatus').get_attribute('data-rule') == 'discounted-pretax-v1'
                     and page.locator('#dailyCommissionPoolStatus').get_attribute('data-valid') == 'false'
                     and 'commissionRateRule' not in policy_draft
                     and policy_draft['commissionAgreementsByProject'][NEW_PROJECT]['policy'] == 'discounted-pretax-v1')
        report.check(name + ': agreement selection is read-only before any confirmation or submission',
                     base.raw(page) == before and base.public(page) == before['idb']['main'])
        agreement.uncheck()
        report.check(name + ': cancelling the policy restores valid ordinary sixty without changing the draft',
                     not agreement.is_checked() and rate(page).input_value() == '60'
                     and rate(page).get_attribute('max') == '100'
                     and page.locator('#dailyCommissionPoolStatus').get_attribute('data-rule') == RULE
                     and page.locator('#dailyCommissionPoolStatus').get_attribute('data-valid') == 'true'
                     and read_draft(page) == ordinary_draft)
        report.check(name + ': the entire policy toggle changes no durable or public records',
                     base.raw(page) == before and base.public(page) == before['idb']['main'])
        second = page.locator('#dailyWorkForm [name=dailyEmployees][value="' + OTHER_EMPLOYEE + '"]')
        second.check()
        report.check(name + ': adding a coworker keeps the entered sixty and gives the new worker zero',
                     rate(page).input_value() == '60' and float(rate(page, OTHER_EMPLOYEE).input_value()) == 0
                     and money_number(page.locator('#dailyCommissionTotal').inner_text()) == 6600)
        second.uncheck()
        report.check(name + ': removing the coworker does not redistribute the entered percentage',
                     rate(page).input_value() == '60'
                     and page.locator('#dailyWorkForm input[name=dailyCommissionRate]').count() == 1
                     and money_number(page.locator('#dailyCommissionTotal').inner_text()) == 6600)
        draft = read_draft(page)
        report.check(name + ': draft keeps the original numeric string and explicit ordinary rule',
                     draft['commissionRates'] == {EMPLOYEE: '60'}
                     and draft.get('commissionRateRule') == RULE
                     and 'commissionAgreementsByProject' not in draft, draft)
        report.check(name + ': preview and worker changes have made no business writes',
                     base.raw(page) == before and base.public(page) == before['idb']['main'])
        screenshot(page, report, device, 'draft', page.locator('#dailyCommissionRatePanel'))

        invalids = []
        for label, value in (('over-one-hundred', '100.01'), ('missing', '')):
            rate(page).fill(value)
            invalid_draft = read_draft(page)
            page.locator('#dailyWorkForm button[type=submit]').click()
            report.check(name + ': invalid ' + label + ' stays in the actual form',
                         page.locator('#dailyWorkForm').is_visible()
                         and read_draft(page) == invalid_draft
                         and rate(page).input_value() == value)
            report.check(name + ': invalid ' + label + ' has an invalid rate status and no success result',
                         page.locator('#dailyCommissionPoolStatus').get_attribute('data-valid') == 'false'
                         and not page.locator('#dailyWorkForm').get_attribute('data-last-saved-batch')
                         and page.locator('.daily-save-feedback[data-tone=success]').count() == 0)
            report.check(name + ': invalid ' + label + ' changes no durable or public data',
                         base.raw(page) == before and base.public(page) == before['idb']['main'])
            invalids.append({'label': label, 'draft': invalid_draft,
                            'status': page.locator('#dailyCommissionPoolStatus').inner_text()})
            if label == 'over-one-hundred':
                screenshot(page, report, device, 'invalid', page.locator('#dailyCommissionRatePanel'))

        rate(page).fill('60')
        report.check(name + ': correcting the same draft restores the exact intended payload',
                     read_draft(page) == draft)
        page.locator('#dailyWorkForm button[type=submit]').click()
        page.wait_for_function('()=>Boolean(document.querySelector("#dailyWorkForm")?.dataset.lastSavedBatch)')
        page.wait_for_function('()=>document.querySelector("#dailyWorkForm .daily-save-feedback")?.dataset.tone==="success"')
        batch = page.locator('#dailyWorkForm').get_attribute('data-last-saved-batch')
        after = coherent(page, report, name, before, 'saveDailyBatch')
        logs = assert_saved(page, report, name, batch, {EMPLOYEE: '60'})
        base.original_rows(report, name, before['idb']['main'], after['idb']['main'])
        assert_financial_unchanged(report, name, before['idb']['main'], after['idb']['main'])
        commit_events = page.evaluate('()=>__k37Commits')
        revision = after['idb']['main']['meta']['businessSnapshotRevision']
        report.check(name + ': exactly one source and one matching durable commit event result from the real save',
                     len(after['idb']['main']['dailyLogs']) == len(before['idb']['main']['dailyLogs']) + 1
                     and len(commit_events) == 1
                     and commit_events[0]['operationId'] == after['idb'][base.JOURNAL]['operationId']
                     and commit_events[0]['operationId'] == revision['operationId']
                     and commit_events[0]['revisionId'] == revision['id'],
                     {'events': commit_events, 'revision': revision})
        report.check(name + ': saved feedback is visible and the current drawer fits its viewport',
                     page.locator('.daily-save-feedback[data-tone=success]').is_visible()
                     and page.evaluate('()=>document.documentElement.scrollWidth<=window.innerWidth+1'))
        screenshot(page, report, device, 'saved', page.locator('.daily-save-feedback[data-tone=success]'))
        report.save(name + '.json', {'defaultDraft': default, 'savedDraft': draft,
                                    'policyDraft': policy_draft, 'invalidDrafts': invalids, 'savedLogs': logs,
                                    'before': before, 'after': after})
        report.case(name)
    except Exception:
        if page:
            try:
                page.screenshot(path=str(report.output / 'screenshots' / (device + '-failure.png')),
                                full_page=False)
                report.save(name + '-failure-state.json', {'durable': base.raw(page),
                            'draft': read_draft(page) if page.locator('#dailyWorkForm').count() else None})
            except Exception:
                pass
        raise
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    root = args.root.resolve()
    store = (root / 'assets/js/erp-store.js').read_bytes()
    report = Report(args.output.resolve())
    report.data.update(schema='k37-actual-daily-ui-v1', viewports=VIEWPORTS,
                       sourceSha256={'assets/js/erp-store.js': base.sha(store),
                                     **{path: base.sha((root / path).read_bytes()) for path in SCRIPTS + STYLES}})
    (report.output / 'screenshots').mkdir(exist_ok=True)
    try:
        with base.Server(store, root, extra=list(SCRIPTS + STYLES)) as server, sync_playwright() as runtime:
            browser = runtime.chromium.launch(headless=True)
            report.data['browserVersion'] = browser.version
            try:
                for device in VIEWPORTS:
                    ordinary_ui(browser, server, report, device)
                report.check('All UI requests use only exact owned loopback resources',
                             not report.data['externalRequests'], report.data['externalRequests'])
                report.check('No unhandled UI errors', not report.data['pageErrors'], report.data['pageErrors'])
                report.data['status'] = 'PASS'
            finally:
                browser.close()
    except Exception as error:
        report.data['status'] = 'FAIL'
        report.data['failures'].append({'message': str(error), 'traceback': traceback.format_exc()})
        raise
    finally:
        report.flush()
        print(json.dumps({key: report.data.get(key) for key in
                          ('status', 'passCount', 'failCount', 'cases', 'failures')},
                         ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
