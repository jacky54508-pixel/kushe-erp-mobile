#!/usr/bin/env python3
"""K81.1 mixed-price daily work on synthetic, isolated loopback profiles."""
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / '.p41-k37-tests'))
from interface_acceptance import (SCRIPTS, STYLES, VIEWPORTS, mount, money_number,
                                  rate, read_draft)
from browser_store import (ROOT, DATE, EMPLOYEE, OTHER_EMPLOYEE, NEW_PROJECT, RULE,
                           Report, assert_financial_unchanged, assert_saved, base,
                           coherent, invoke)
from playwright.sync_api import sync_playwright


OUT = Path('/tmp/k811-ui')
WORKERS = (EMPLOYEE, OTHER_EMPLOYEE)
PROGRESS = 'SYN-K811-PROGRESS'
ACTUAL = 'SYN-K811-ACTUAL'
HOUSE = 'SYN-K811-HOUSE'


def confirmed_quote(page, report, name):
    # Only the disposable K28 profile is populated. Use the real quotation
    # writer so both options come from the project's confirmed price list.
    quote = invoke(page, report, name, 'saveQuotation', {
        'customer': base.CUSTOMER, 'project': NEW_PROJECT, 'date': DATE,
        'pricingMode': 'mixed', 'status': '已確認', 'taxMode': '未稅',
        'lines': [
            {'id': PROGRESS, 'item': '總價進度', 'unit': '式',
             'pricingType': 'lump_sum', 'lumpSumAmount': 100000, 'qty': 1},
            {'id': ACTUAL, 'item': '實做實算', 'unit': '式',
             'pricingType': 'actual', 'price': 10000, 'qty': 1},
        ],
    })
    report.check(name + ': both lines belong to a confirmed mixed quotation',
                 quote['status'] == '已確認' and quote['pricingMode'] == 'mixed'
                 and {line['id'] for line in quote['lines']} == {PROGRESS, ACTUAL})
    return quote['id']


def select_line(row, quote_id, line_id, quantity):
    key = json.dumps([quote_id, line_id], separators=(',', ':'))
    row.locator('.daily-line-choice').select_option(value=key)
    row.locator('.daily-line-qty').fill(str(quantity))


def check_preview(page, report, name, label, basis, commission):
    totals = {key: money_number(page.locator('#daily' + key + 'Total').inner_text())
              for key in ('Gross', 'Untaxed', 'Billing', 'Commission')}
    report.check(name + ': ' + label,
                 totals == dict(Gross=basis, Untaxed=basis, Billing=basis, Commission=commission),
                 totals)


def check_layout(page, report, name, stage):
    result = page.locator('#dailyWorkForm').evaluate("""async form => {
      await document.fonts.ready;
      const nodes = [form, ...form.querySelectorAll(
        '.daily-total-bar, #dailyCommissionTotal, #dailyBillingTotal, button[type=submit]'
      )];
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        clipped: nodes.filter(node => {
          const box = node.getBoundingClientRect();
          return !box.width || !box.height || box.left < -2 || box.right > innerWidth + 2;
        }).map(node => node.id || node.className)
      };
    }""")
    report.check(name + ': ' + stage + ' drawer, totals and submit fit horizontally',
                 result['overflow'] <= 1 and not result['clipped'], result)


def fill_mixed_work(page, report, name, quote_id):
    page.locator('#addCommission').click()
    form = page.locator('#dailyWorkForm')
    form.locator('[name=date]').fill(DATE)
    for worker in WORKERS:
        form.locator('[name=dailyEmployees][value="' + worker + '"]').check()
    form.locator('.daily-house-project').select_option(NEW_PROJECT)
    house = form.locator('.daily-house-name')
    house.fill(HOUSE)
    house.dispatch_event('change')
    lines = form.locator('.daily-line')
    select_line(lines.nth(0), quote_id, PROGRESS, 2)
    check_preview(page, report, name, 'progress alone carries no daily value', 0, 0)
    form.locator('.daily-house-add').click()
    select_line(lines.nth(1), quote_id, ACTUAL, 1)
    form.locator('[name=note]').fill('SYN-K811 mixed daily work')

    details = form.locator('.daily-pay-details')
    if details.get_attribute('open') is None:
        details.locator(':scope > summary').click()
    # The form only exposes a combined preview. Isolate each worker's share
    # before restoring the two agreed rates and submitting the same draft.
    first, second = (rate(page, worker) for worker in WORKERS)
    first.fill('25')
    second.fill('0')
    check_preview(page, report, name, 'first worker alone at 25%', 10000, 2500)
    second.fill('25')
    first.fill('0')
    check_preview(page, report, name, 'second worker alone at 25%', 10000, 2500)
    first.fill('25')
    check_preview(page, report, name, 'both workers at 25% each', 10000, 5000)
    draft = read_draft(page)
    progress, actual = draft['lines']
    report.check(name + ': both workers use ordinary percentages for one project',
                 draft.get('commissionRateRule') == RULE and draft['commissionEnabled']
                 and draft['commissionRates'] == {worker: '25' for worker in WORKERS}
                 and draft['workMode'] == 'none'
                 and form.locator('#dailyCommissionPoolStatus').get_attribute('data-valid') == 'true')
    report.check(name + ': both quotation sources and quantities selected through the form',
                 all(line['project'] == NEW_PROJECT and line['house'] == HOUSE
                     and line['sourceType'] == 'quotation' and line['quotationId'] == quote_id
                     for line in draft['lines'])
                 and progress['quotationLineId'] == PROGRESS and progress['pricingType'] == 'lump_sum'
                 and progress['inputPrice'] == 100000 and float(progress['qty']) == 2
                 and not progress['billable'] and actual['quotationLineId'] == ACTUAL
                 and actual['pricingType'] == 'actual' and actual['inputPrice'] == 10000
                 and float(actual['qty']) == 1 and actual['billable'], draft)
    return draft


def run_case(browser, server, report, device):
    name = 'mixed-progress-' + device
    context = browser.new_context(viewport=VIEWPORTS[device], service_workers='block',
                                  is_mobile=device == 'mobile', has_touch=device == 'mobile')
    try:
        page, _ = base.boot(context, server, report, name)
        quote_id = confirmed_quote(page, report, name)
        before = base.raw(page)
        mount(page, server, report, name)
        draft = fill_mixed_work(page, report, name, quote_id)
        report.check(name + ': preview is read-only',
                     base.raw(page) == before and base.public(page) == before['idb']['main'])
        check_layout(page, report, name, 'preview')
        page.screenshot(path=str(OUT / (name + '-preview.png')))
        form = page.locator('#dailyWorkForm')
        form.locator('button[type=submit]').click()
        form.locator('.daily-save-feedback[data-tone=success]').wait_for(state='visible')
        batch = form.get_attribute('data-last-saved-batch')
        report.check(name + ': actual daily form saved a batch', bool(batch))
        after = coherent(page, report, name, before, 'saveDailyBatch')
        logs = assert_saved(page, report, name, batch, draft['commissionRates'], base_amount=10000)
        old, new = before['idb']['main'], after['idb']['main']
        base.original_rows(report, name, old, new)
        assert_financial_unchanged(report, name, old, new)
        events = page.evaluate('() => window.__k37Commits')
        report.check(name + ': one save creates two worker logs and two commission sources',
                     len(new['dailyLogs']) == len(old['dailyLogs']) + 2
                     and len(new['commissions']) == len(old['commissions']) + 2
                     and len(events) == 1
                     and events[0]['operationId'] == after['idb'][base.JOURNAL]['operationId'])
        for log in logs:
            items = {item['quotationLineId']: item for item in log['items']}
            progress, actual = items[PROGRESS], items[ACTUAL]
            report.check(name + ': ' + log['employee'] + ' retains progress with zero daily value',
                         len(log['items']) == 2 and log['commission'] == 2500
                         and log['grossTotal'] == log['billingTotal'] == 10000
                         and progress['qty'] == 2 and progress['lumpSumAmount'] == 100000
                         and progress['subtotal'] == progress['untaxedSubtotal'] == 0
                         and not progress['billable'] and actual['billable']
                         and actual['untaxedSubtotal'] == 10000, log)
        check_layout(page, report, name, 'saved')
        page.screenshot(path=str(OUT / (name + '-saved.png')))
        report.case(name)
        print('PASS', name, '25% × 2, preview 5000, saved 2500 per worker', flush=True)
    finally:
        context.close()


def main():
    report = Report(OUT)
    report.data.pop('baseCommit', None)
    report.data.update(schema='k811-mixed-progress-ui-v1', viewports=VIEWPORTS)
    store = (ROOT / 'assets/js/erp-store.js').read_bytes()
    try:
        with base.Server(store, ROOT, extra=SCRIPTS + STYLES) as server, sync_playwright() as runtime:
            browser = runtime.chromium.launch(headless=True)
            try:
                for device in VIEWPORTS:
                    run_case(browser, server, report, device)
                for key in ('externalRequests', 'pageErrors'):
                    report.check('No ' + key, not report.data[key], report.data[key])
                report.data['status'] = 'PASS'
            finally:
                browser.close()
    except Exception as error:
        report.data['status'] = 'FAIL'
        report.data['failures'].append({'message': str(error)})
        raise
    finally:
        report.flush()


if __name__ == '__main__':
    main()
