#!/usr/bin/env python3
"""K81.2A real unbilled, billing draft and invoice UI on synthetic loopback only."""
from pathlib import Path
import re
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / '.p41-k37-tests'))
from browser_store import ROOT, DATE, NEW_PROJECT, Report, base, coherent, invoke, save, values
from interface_acceptance import VIEWPORTS, money_number
from playwright.sync_api import sync_playwright


OUT = Path('/tmp/k812a-ui')
STORE = 'assets/js/erp-store.js'
STYLES = ['assets/css/' + name + '.css' for name in (
    'app', 'commissions-scoped', 'project-billing-defaults', 'billing-groups',
    'enterprise-shell-k35', 'enterprise-modules-k35', 'layout-foundation-k39',
    'layout-finance-k39', 'list-actions-k40', 'billing-list-k43')]
SCRIPTS = ['assets/js/' + name + '.js' for name in (
    'display-sort', 'project-billing-defaults', 'unbilled-work', 'billing-adjustment-print',
    'billing-print', 'billing-bundle-print', 'billing-allowance-ui', 'billing-groups', 'billing')]
UNTOUCHED = ('banks', 'bankTransactions', 'receipts', 'retentionReceipts',
             'payments', 'salaryPayments', 'commissionSettlements')
INVOICE = 'ZZ81200001'


def views():
    # Keep only the three original view hosts, never the login or application bootstrap.
    html = (ROOT / 'index.html').read_text(encoding='utf-8')
    sections = re.findall(r'<main\b[^>]+data-view="(?:unbilled-work|billings|billing-draft)"[^>]*>.*?</main>',
                          html, re.S)
    if len(sections) != 3 or any(re.search(r'<(?:script|iframe|link)\b', s, re.I) for s in sections):
        raise AssertionError('Unexpected billing view markup')
    return ''.join(sections)


def mount(page, server, route):
    page.evaluate("""markup => {
      const vp = document.createElement('meta');
      vp.name = 'viewport';
      vp.content = 'width=device-width,initial-scale=1';
      document.head.append(vp);
      const shell = document.createElement('div');
      shell.id = 'appShell';
      shell.className = 'app-shell';
      shell.innerHTML = '<div class="page-frame">' + markup + '</div>';
      document.body.replaceChildren(shell);
      window.KusheKpi = {register() {}};
      window.KushePhase1 = {
        toast(message) { console.log(message); },
        async navigate(target) {
          const next = shell.querySelector('main[data-view="' + target + '"]');
          if (!next) throw Error('Unexpected route ' + target);
          if (document.body.dataset.route === 'unbilled-work') KusheUnbilledWork.deactivate();
          if (document.body.dataset.route === 'billing-draft') KusheBilling.deactivateDraft();
          document.body.dataset.route = target;
          for (const view of shell.querySelectorAll('main')) view.hidden = view !== next;
          if (target === 'unbilled-work') return KusheUnbilledWork.activate();
          if (target === 'billing-draft') return KusheBilling.activateDraft();
          return KusheBilling.activate();
        }
      };
    }""", views())
    for path in STYLES:
        page.add_style_tag(url=server.origin + '/' + path)
    for path in SCRIPTS:
        page.add_script_tag(url=server.origin + '/' + path)
    page.evaluate('route => KushePhase1.navigate(route)', route)


def unchanged(page, report, name, before):
    report.check(name + ': no preview writes to public state, primary, mirrors or journal',
                 base.raw(page) == before and base.public(page) == before['idb']['main'])


def summary(page, report, name, amounts):
    cells = page.locator('.erp-detail-overlay .billing-detail-summary b')
    cells.first.wait_for(state='visible')
    actual = [money_number(text) for text in cells.all_inner_texts()]
    report.check(name + ': invoice preview includes retention, receivable and outstanding',
                 actual == [*amounts, amounts[-1]], actual)


def check_records(report, name, state, bid, amounts, status, number):
    bill, = [b for b in state['billings'] if b['id'] == bid]
    ar, = [a for a in state['receivables'] if a.get('billingId') == bid]
    invoices = [i for i in state['invoices'] if i.get('billingId') == bid]
    untaxed, tax, gross, retention, due = amounts
    report.check(name + ': unpaid bill and corresponding receivable agree',
                 bill['receivableId'] == ar['id'] and ar['received'] == 0
                 and bill['amount'] == ar['untaxedAmount'] == untaxed
                 and bill['total'] == ar['amount'] == due
                 and all(row['preTaxAmount'] == untaxed and row['tax'] == row['taxAmount'] == tax
                         and row['grossTotal'] == row['taxIncludedAmount'] == gross
                         and row['retention'] == row['retentionAmount'] == row['remainingRetention'] == retention
                         and row['retentionReceived'] == 0 and row['invoiceNo'] == number
                         for row in (bill, ar))
                 and bill['invoiceStatus'] == status)
    if status == 'no_invoice':
        report.check(name + ': no invoice exists yet', not invoices)
        return
    invoice, = invoices
    report.check(name + ': one linked output invoice keeps the full gross and invoice identity',
                 invoice['sourceId'] == bid and invoice['invoiceType'] == 'output'
                 and invoice['invoiceNumber'] == invoice['number'] == number
                 and invoice['status'] == ('issued' if number else 'pending')
                 and invoice['invoiceDate'] == bill['invoiceDate']
                 and (invoice['netAmount'], invoice['taxAmount'], invoice['grossAmount'])
                 == (untaxed, tax, gross))


def create_billing(page, server, report, name, fixed):
    work = values(('50',))
    work['lines'][0].update(qty='1', inputPrice=10000, unitPrice=10000, house='SYN-K812A')
    _, _, before, _ = save(page, report, name + '-synthetic-work', work)
    mount(page, server, 'unbilled-work')
    page.locator('#unbilledProject').select_option(NEW_PROJECT)
    page.locator('[data-unbilled-month="' + DATE[:7] + '"]').check()
    page.locator('[data-create-billing]').click()
    page.locator('#billingTaxMode').select_option('未稅')
    page.locator('[name=billingRetentionChoice][value=has]').check()
    page.locator('#billingRetentionMode').select_option('custom')
    page.locator('[name=billingRetentionBase][value=taxIncluded]').check()
    page.locator('#billingRetentionRate').fill('0' if fixed else '10')
    page.locator('#billingRetentionCustom').fill('1000' if fixed else '0')
    choice = 'invoice_required' if fixed else 'no_invoice'
    page.locator('[name=billingInvoiceChoice][value="' + choice + '"]').check()
    expected = [10000, 500, 10500, 1000, 9500] if fixed else [10000, 0, 10000, 1000, 9000]
    amounts = [money_number(page.locator('#draft' + field).inner_text())
               for field in ('Untaxed', 'Tax', 'Gross', 'Retention', 'Receivable')]
    report.check(name + ': creation preview', amounts == expected, amounts)
    unchanged(page, report, name + '-draft', before)
    page.locator('#confirmBilling').click()
    page.locator('#billingInvoiceEditor').wait_for(state='visible')
    created = coherent(page, report, name + '-create', before, 'createBilling')
    state = created['idb']['main']
    bid, = [b['id'] for b in state['billings'] if b['project'] == NEW_PROJECT]
    check_records(report, name + '-create', state, bid, expected,
                  'invoice_pending' if fixed else 'no_invoice', '')
    report.check(name + ': new bill is unlocked', invoke(page, report, name, 'billingEditable', bid))
    summary(page, report, name + '-created', expected)
    return bid, created


def run_case(browser, server, report, device, fixed):
    name = device + ('-fixed' if fixed else '-rate')
    context = browser.new_context(viewport=VIEWPORTS[device], service_workers='block',
                                  is_mobile=device == 'mobile', has_touch=device == 'mobile')
    try:
        page, initial = base.boot(context, server, report, name)
        bid, before = create_billing(page, server, report, name, fixed)
        form = page.locator('#billingInvoiceEditor')
        required = form.locator('[name=invoiceChoice][value=invoice_required]')
        report.check(name + ': editable initial invoice choice', required.is_enabled()
                     and required.is_checked() == fixed)
        if fixed:
            # No toggle or date change. Only supply the missing invoice number.
            form.locator('[name=invoiceNo]').fill(INVOICE)
            amounts, status, number = [10000, 500, 10500, 1000, 9500], 'invoiced', INVOICE
        else:
            required.check()
            amounts, status, number = [10000, 500, 10500, 1050, 9450], 'invoice_pending', ''
        summary(page, report, name + '-preview', amounts)
        unchanged(page, report, name + '-invoice', before)
        form.scroll_into_view_if_needed()
        page.screenshot(path=str(OUT / (name + '-preview.png')))
        old_form = form.element_handle()
        form.locator('button[type=submit]').click()
        old_form.wait_for_element_state('hidden')
        form.wait_for(state='visible')
        saved = coherent(page, report, name + '-invoice', before, 'updateBillingInvoice')
        state = saved['idb']['main']
        check_records(report, name + '-saved', state, bid, amounts, status, number)
        summary(page, report, name + '-saved', amounts)
        report.check(name + ': invoice number and status reflected on the linked receivable',
                     form.locator('[name=invoiceNo]').input_value() == number
                     and next(a for a in state['receivables'] if a.get('billingId') == bid)['invoiceStatus'] == status)
        report.check(name + ': bank, payment and receipt ledgers remain unchanged',
                     all(initial['idb']['main'][key] == state[key] for key in UNTOUCHED))

        # Same fresh synthetic profile. Reload the actual Store from IndexedDB without reseeding.
        page.reload()
        page.add_script_tag(url=server.origin + '/' + STORE)
        invoke(page, report, name + '-reload', 'load')
        mount(page, server, 'billings')
        page.locator('#billingsApp [data-billing-detail="' + bid + '"]:visible').click()
        summary(page, report, name + '-reload', amounts)
        check_records(report, name + '-reload', base.public(page), bid, amounts, status, number)
        report.check(name + ': reopening through the visible list preserves invoice fields and storage',
                     required.is_checked() and form.locator('[name=invoiceNo]').input_value() == number
                     and base.raw(page) == saved)
        form.scroll_into_view_if_needed()
        page.screenshot(path=str(OUT / (name + '-reloaded.png')))
        report.case(name)
        print('PASS', name, 'retention / receivable', amounts[-2:], flush=True)
    finally:
        context.close()


def main():
    report = Report(OUT)
    report.data.pop('baseCommit', None)
    report.data.update(schema='k812a-invoice-ui-v1', syntheticOnly=True, viewports=VIEWPORTS)
    try:
        with base.Server((ROOT / STORE).read_bytes(), ROOT, extra=STYLES + SCRIPTS) as server, \
                sync_playwright() as runtime:
            browser = runtime.chromium.launch(headless=True)
            try:
                for device in VIEWPORTS:
                    for fixed in (True, False):
                        run_case(browser, server, report, device, fixed)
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
