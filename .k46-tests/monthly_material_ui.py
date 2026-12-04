"""K46 end-to-end monthly material settlement on a fresh, loopback-only ERP."""
import argparse
import json
import re
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k35-tests'))
import interface_acceptance as app

VENDOR = 'SYN-K35-VENDOR'
BANK = 'SYN-K30-BANK'
NAME = 'K46 月結材料（合成）'


def amount(locator):
    return int(re.sub(r'[^0-9-]', '', locator.inner_text()))


def submit(form):
    form.locator('[type=submit]:visible').click()
    form.wait_for(state='detached')


def check_profile(browser, server, assets, report, device):
    width, height = app.VIEWPORTS[device]
    with browser.new_context(viewport={'width': width, 'height': height}, has_touch=device == 'mobile',
                             is_mobile=device == 'mobile', locale='zh-TW', timezone_id='Asia/Taipei',
                             service_workers='block') as ctx:
        page = app.seed_and_install(ctx, server, report, device, *assets)
        page.evaluate("()=>document.dispatchEvent(new Event('DOMContentLoaded'))")
        check = lambda label, value: report.check(device + ' ' + label, value)
        state = lambda: app.finance.public(page)
        original = state()
        historical = next(x for x in original['payables'] if x['id'] == 'SYN-K35-PAYABLE')
        bank_before = next(x for x in original['banks'] if x['id'] == BANK)['balance']
        app.navigate(page, device, 'materials')
        page.locator('#newMaterial:visible').click()
        form = page.locator('#materialMasterForm')
        check('new purchase defaults to monthly net', form.locator('[name=settlementMode]').input_value() == 'monthly-tax')
        form.locator('[name=inventoryMode]').select_option('opening')
        check('opening stock hides settlement control', not form.locator('[name=settlementMode]').is_visible())
        form.locator('[name=inventoryMode]').select_option('purchase')
        form.locator('[name=materialName]').fill(NAME)
        form.locator('[name=vendor]').select_option(VENDOR)
        form.locator('[name=unit]').fill('包')
        form.locator('[name=unitPrice]').fill('4000')
        form.locator('[name=purchaseQuantity]').fill('1')
        form.locator('[name=purchaseDate]').fill('2026-10-03')
        submit(form)
        first = state()
        mid = next(x['id'] for x in first['materials'] if x['name'] == NAME)
        pid = next(x['payableId'] for x in first['inventoryReceipts'] if x['material'] == mid)
        if device == 'desktop':
            page.locator('tr:visible').filter(has_text=NAME).locator('[data-k40-row-menu] > summary').click()
        page.locator(f'[data-inventory-receive="{mid}"]:visible').first.click()
        form = page.locator('#materialReceiptForm')
        check('existing material receipt defaults to monthly net',
              form.locator('[name=settlementMode]').input_value() == 'monthly-tax')
        form.locator('[name=date]').fill('2026-10-20')
        form.locator('[name=quantity]').fill('1')
        form.locator('[name=unitPrice]').fill('6000')
        submit(form)
        pre = state()
        receipts = [x for x in pre['inventoryReceipts'] if x['payableId'] == pid]
        check('two receipt sources remain independent', sorted(x['amount'] for x in receipts) == [4000, 6000])
        app.navigate(page, device, 'payables')
        vendor_toggle = page.locator('[data-vendor-toggle]:visible').filter(has_text='合成建材供應商').first
        if vendor_toggle.get_attribute('aria-expanded') != 'true':
            vendor_toggle.click()
        review = page.locator(f'[data-review-monthly="{pid}"]:visible').first
        check('open month provides a review action', review.is_visible())
        check('payment blocked before close', not page.locator(f'[data-pay="{pid}"]:visible:enabled').count())
        review.click()
        dialog = page.locator('#materialMonthlySettlement')
        check('preview subtotals include every receipt and vendor month only',
              [amount(dialog.locator('[data-monthly-' + key + ']')) for key in ('net','tax','gross')] == [10000,500,10500]
              and set(dialog.locator('[data-monthly-receipt]').evaluate_all(
                  'rows=>rows.map(r=>r.dataset.monthlyReceipt)')) == {x['id'] for x in receipts})
        dimensions = dialog.evaluate('e=>({left:e.getBoundingClientRect().left,right:e.getBoundingClientRect().right,width:innerWidth})')
        check('statement fits viewport', dimensions['left'] >= -1 and dimensions['right'] <= dimensions['width'] + 1)
        page.screenshot(path=report.qa / (device + '-monthly-statement.png'))
        check('opening and viewing a statement does not write business data', state() == pre)
        dialog.locator('[data-confirm-monthly]').click()
        dialog.wait_for(state='detached')
        closed = state()
        row = next(x for x in closed['payables'] if x['id'] == pid)
        check('closing posts only the 500 monthly tax', row['amount'] == 10500 and row['settlementStatus'] == 'closed')
        check('closing does not post any bank movement', closed['bankTransactions'] == pre['bankTransactions'])
        app.navigate(page, device, 'invoices')
        page.locator('#newInputInvoice').click()
        form = page.locator('#inputInvoiceForm')
        form.locator('[name=sourceId]').select_option(pid)
        check('monthly invoice defaults to net basis and does not tax gross again',
              form.locator('[name=amount]').input_value() == '10000' and amount(form.locator('#invoiceGross')) == 10500)
        form.locator('[name=taxMode]').select_option('含稅')
        check('switching basis preserves net tax and gross',
              form.locator('[name=amount]').input_value() == '10500' and
              [amount(form.locator('#' + k)) for k in ('invoiceNet','invoiceTax','invoiceGross')] == [10000,500,10500])
        form.locator('[name=status]').select_option('issued')
        form.locator('[name=invoiceNumber]').fill('ZZ00000001')
        submit(form)
        check('posted invoice keeps payable gross and creates a single document',
              next(x['amount'] for x in state()['payables'] if x['id'] == pid) == 10500 and
              len([x for x in state()['invoices'] if x.get('sourceId') == pid]) == 1)
        app.navigate(page, device, 'payables')
        if vendor_toggle.get_attribute('aria-expanded') != 'true':
            vendor_toggle.click()
        page.locator(f'[data-pay="{pid}"]:visible').first.click()
        form = page.locator('#payablePaymentForm')
        check('payment defaults to gross remaining balance', form.locator('[name=amount]').input_value() == '10500')
        form.locator('[name=bankId]').select_option(BANK)
        submit(form)
        end = state()
        account = next(x for x in end['payables'] if x['id'] == pid)
        movements = [x['amount'] for x in end['bankTransactions'] if x.get('payableId') == pid]
        check('one actual bank debit for gross', account['paid'] == 10500 and account['status'] == '已付清'
              and movements == [10500] and next(x['balance'] for x in end['banks'] if x['id'] == BANK) == bank_before - 10500)
        check('historical vendor payable untouched', next(x for x in end['payables'] if x['id'] == historical['id']) == historical)
        check('saved IndexedDB contains the final public state', app.finance.raw(page)['idb']['main'] == end)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--browser', type=Path)
    args = parser.parse_args()
    report = app.Report(args.output)
    report.data.update(schema='k46-monthly-material-ui-v1')
    assets = app.paths_and_dom()
    try:
        with app.make_server(assets[0],assets[1]) as server, sync_playwright() as p:
            browser = p.chromium.launch(**({'executable_path':str(args.browser)} if args.browser else {}))
            try:
                for device in ('desktop','mobile'):
                    check_profile(browser,server,assets,report,device)
            finally:
                browser.close()
        report.check('loopback access only', not report.data['externalRequests'])
        report.check('no browser exception', not report.data['pageErrors'], report.data['pageErrors'])
    finally:
        report.data['status'] = 'FAIL' if sys.exc_info()[0] or report.data['failures'] else 'PASS'
        report.flush()
        print(json.dumps({k:report.data[k] for k in ('status','passCount','failCount')}))
    return 0 if report.data['status']=='PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
