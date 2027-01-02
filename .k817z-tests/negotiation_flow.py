"""Verify non-posting negotiations in disposable K30 profiles on loopback only."""
import json
import os
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import traceback

from playwright.sync_api import sync_playwright

discount = runpy.run_path(str(Path(__file__).with_name('discount_flow.py')))
layout, finance = discount['layout'], discount['finance']
ROOT, PREFIX = layout['ROOT'], layout['PREFIX']
SINGLE = PREFIX + 'LAYOUT-2'
BILL = SINGLE + '-BILL'
GROSS, TARGET, GAP = 348705, 300000, 48705
base_fixture = layout['fixture']


def fixture():
    # Replace only a generated bill, before seeding the empty disposable profile.
    from k30_fixture import output_invoice
    data = base_fixture()
    bill = next(b for b in data['billings'] if b['id'] == BILL)
    ar = next(r for r in data['receivables'] if r['id'] == SINGLE + '-AR')
    assert ar['billingId'] == bill['id'] and bill['receivableId'] == ar['id']
    assert not any(i.get('billingId') == BILL for i in data['invoices'])
    for item in (bill, ar):
        item.update(invoiceStatus='invoiced', invoiceNo=PREFIX + 'ISSUED-TEST', invoiceDate='2026-10-18',
                    taxMode='未稅', preTaxAmount=332100, tax=16605, taxAmount=16605,
                    grossTotal=GROSS, taxIncludedAmount=GROSS, retention=0, retentionAmount=0,
                    retentionEnabled=False, remainingRetention=0, retentionStatus='none')
    bill.update(amount=332100, total=GROSS, hasInvoice=True)
    bill['lines'][0].update(price=332100, amount=332100, subtotal=332100)
    ar.update(amount=GROSS, untaxedAmount=332100)
    data['invoices'].append(output_invoice(bill))
    assert layout['balances'](data) == (2874705, 124000)
    return data


def events(state):
    rows = state['meta'].get('billingNegotiations', [])
    assert isinstance(rows, list)
    return rows


def check_append(page, before, kind):
    after = finance.raw(page)
    old, new = before['idb']['main'], after['idb']['main']
    prior, rows = events(old), events(new)
    assert len(rows) == len(prior) + 1 and rows[:-1] == prior
    event = rows[-1]
    assert event['kind'] == kind and event['id'] and event['id'] not in {e['id'] for e in prior}
    assert finance.public(page) == new and json.loads(after['local'][finance.EMERGENCY]) == new
    # No edits to any non-metadata collection, including invoice and bank witnesses.
    assert set(new) == set(old)
    assert all(new[k] == value for k, value in old.items() if k not in ('meta', 'audit'))
    allowed = {'updatedAt', 'businessSnapshotRevision', 'receiptCommitVersion', 'billingNegotiations'}
    assert ({k: v for k, v in new['meta'].items() if k not in allowed} ==
            {k: v for k, v in old['meta'].items() if k not in allowed})
    revision, parent = new['meta']['businessSnapshotRevision'], old['meta']['businessSnapshotRevision']
    assert revision['sequence'] == parent['sequence'] + 1 and revision['parentId'] == parent['id']
    assert len(new['audit']) == len(old['audit']) + 1 and new['audit'][1:] == old['audit']
    journal = after['idb'][finance.JOURNAL]
    assert journal['phase'] == 'COMMIT_VERIFIED' and journal['operationType'] == 'saveBillingNegotiation'
    assert all(after[layer][gate] is None for layer in ('idb', 'local', 'session') for gate in finance.GATES)
    return after, event


def financial_state(page):
    # Independently read the real Store's effective amounts, settlement and history.
    ids = finance.IDS + [PREFIX + f'LAYOUT-{n}-BILL' for n in (1, 2, 11)]
    rows = page.evaluate('ids=>ids.map(id=>KuSheERPStore.billingFinancialState(id))', ids)
    assert all(r['valid'] and r['billingId'] == bid for r, bid in zip(rows, ids))
    assert [r['settlement']['outstanding'] for r in rows] == [60000, 80000, 18000, 864000, GROSS, 242000]
    return rows


def check_coverage(session):
    coverage = session.send('Profiler.takePreciseCoverage')['result']
    session.send('Profiler.stopPreciseCoverage')
    called = {fn['functionName'] for script in coverage if script['url'].endswith('/assets/js/erp-store.js')
              for fn in script['functions'] if fn['ranges'][0]['count']}
    assert 'billingFinancialState' in called, 'Missing Store coverage'
    forbidden = {'billingAllowancePreview', 'writeBillingAllowance', 'postBillingAllowance',
                 'reverseBillingAllowance', 'addReceipt', 'updateReceipt', 'deleteReceipt',
                 'addRetentionReceipt', 'updateRetentionReceipt', 'deleteRetentionReceipt',
                 'createBilling', 'updateBilling', 'deleteBilling', 'saveInvoice', 'updateBillingInvoice'}
    assert not called.intersection(forbidden), sorted(called.intersection(forbidden))


def view(page, **scope):
    answer = finance.call(page, 'billingNegotiationView', scope)
    assert answer['ok'] and answer['result']['valid'], answer
    return answer['result']


def check_reopen_and_voucher(context, server, expected, projection, record):
    # A separate page reopens the existing loopback profile without re-seeding it.
    reopened = finance.open_page(context, server)
    try:
        reopened.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
        assert finance.call(reopened, 'load')['ok']
        reopened.evaluate(discount['PERMISSIONS'])
        assert finance.raw(reopened) == expected and finance.public(reopened) == expected['idb']['main']
        assert financial_state(reopened) == projection
        current = view(reopened, billingId=BILL)
        assert current['latest']['id'] == record['id'] and not current['stale']
        # Only the independent read-only Store check calls the formal preview.
        # The UI must never invoke it, prepare a cloud write or send a form.
        proposal = finance.allowance_input(reductions=dict(untaxed=46386, tax=2319, grossTotal=GAP,
                                                           retention=0, receivable=GAP))
        proposal['billingId'] = proposal['allocations'][0]['billingId'] = BILL
        proposal['date'] = record['date']
        proposal.pop('confirmed')
        preview = finance.call(reopened, 'billingAllowancePreview', proposal)
        assert preview['ok'] and not preview['result']['allowed'], preview
        assert any(b['code'] == 'ALLOWANCE_INVOICE_EVIDENCE_REQUIRED'
                   for b in preview['result']['blockers']), preview
        assert finance.raw(reopened) == expected and finance.public(reopened) == expected['idb']['main']
    finally:
        reopened.close()


def exercise(page, server, mobile, baseline, merged, session, capture):
    app = page.locator('#receivablesApp')
    single = app.locator(f'[data-ar-record="ar:{SINGLE}-AR"]')
    group = app.locator('[data-ar-record="group:' + merged['id'] + '"]')
    modal = page.locator('.billing-allowance-modal')
    panel = modal.locator('[data-neg-panel]')
    target = panel.locator('[data-neg-target]')
    save = panel.locator('[data-neg-save]')
    badge = single.locator('[data-neg-badge]')
    form = modal.locator('#billingAllowanceForm')
    projection = financial_state(page)
    assert not events(baseline['idb']['main'])
    page.evaluate("""() => {
      window.cloudAttempts = 0;
      const prepare = KusheCloudSync.prepareBillingAllowanceWrite;
      KusheCloudSync.prepareBillingAllowanceWrite = async (...args) => {
        window.cloudAttempts++;
        return prepare(...args);
      };
    }""")

    def press(button):
        button.tap() if mobile else button.click()

    def unchanged(expected):
        assert page.evaluate('[submitAttempts, previewAttempts, cloudAttempts]') == [0, 0, 0]
        assert finance.raw(page) == expected and finance.public(page) == expected['idb']['main']
        assert financial_state(page) == projection
        assert app.locator('.ar-glance-due strong').inner_text() == '$2,874,705'
        assert app.locator('.ar-glance-held strong').inner_text() == '$124,000'
        assert single.locator(':scope > summary .ar-open-amount strong').inner_text() == '$348,705'

    def open_plan(row, grouped=False):
        action = discount['discount'](row, '整組折讓' if grouped else '議價折讓')
        action.evaluate('e=>e.scrollIntoView({block:"center",behavior:"instant"})')
        press(action)
        modal.wait_for()
        if grouped and not panel.is_visible():
            press(modal.locator('[data-neg-tab="plan"]'))
        panel.wait_for()
        assert form.is_hidden() and not row.evaluate('e=>e.open')
        assert modal.evaluate('e=>e.scrollWidth<=e.clientWidth+1')

    def fill(amount, gap):
        target.fill(str(amount))
        assert f'{gap:,}' in panel.locator('[data-neg-gap]').inner_text()
        assert save.get_attribute('type') == 'button' and save.is_enabled()

    def check_form(ids):
        press(modal.locator('[data-neg-tab="formal"]'))
        form.wait_for()
        assert panel.is_hidden()
        sources = form.locator('[data-allowance-source]')
        assert sources.evaluate_all('rows=>rows.map(e=>e.dataset.allowanceSource)') == ids
        assert sources.locator('[data-reduction]').evaluate_all(
            '(rows,n)=>rows.length===n*5 && rows.every(i=>i.value==="0")', len(ids))
        assert not form.locator('[name=approvedGrossReduction]').input_value()
        assert form.locator('[data-allowance-post]').is_disabled()
        assert form.locator('[data-allowance-review]').is_hidden()
        if ids == [BILL]:
            evidence = form.locator('[data-evidence-billing="' + BILL + '"]')
            assert evidence.is_visible() and not evidence.locator('[data-voucher-reference]').input_value()
            assert not evidence.locator('[data-voucher-verified]').is_checked()

    def close():
        if modal.is_visible():
            page.keyboard.press('Escape')
            modal.wait_for(state='detached')

    def receipt(pending):
        press(single.locator(':scope > summary .ar-quick-receive'))
        editor = page.locator('#receiptEditorForm')
        editor.wait_for()
        cash = editor.locator('[name=cashAmount]')
        assert cash.get_attribute('max') == str(GROSS)
        assert cash.input_value() == ('' if pending else str(GROSS))
        assert not editor.locator('[data-deduction-rows] .customer-deduction-row').count()
        hint = page.locator('.receipt-card [data-neg-receipt]')
        if pending:
            assert hint.is_visible() and '300,000' in hint.inner_text()
            assert cash.evaluate('e=>e.defaultValue === "" && e.required && !e.validity.valid && e.matches(":placeholder-shown")')
            assert cash.get_attribute('placeholder') == '輸入本次實際收款'
            assert cash.evaluate('''e=>{
                const r=e.getBoundingClientRect();
                return r.bottom<=innerHeight && e===document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
            }'''), cash.bounding_box()
            capture('-receipt')
            cash.fill(str(TARGET))
            capture('-entered')
            assert '48,705' in editor.locator('#customerOutstandingPreview').inner_text()
            assert not editor.locator('[name=deductionAmount]').count()
        else:
            assert not hint.is_visible()
        press(page.locator('.receipt-card > header [data-close-detail]'))
        editor.wait_for(state='detached')

    current = view(page, billingId=BILL)
    assert current['basisGross'] == GROSS and current['canSave'] and not current['latest']
    # An issued bill defaults to the non-posting panel. No amount is transferred to the formal tab.
    open_plan(single)
    date = panel.locator('[data-neg-date]').input_value()
    assert date == page.evaluate('()=>KuSheERPStore.businessDate()')
    assert not target.input_value() and save.is_disabled()
    for invalid in ('0', '-1', '300000.5', '30,00', str(GROSS), str(GROSS + 1)):
        target.fill(invalid)
        assert save.is_disabled() and panel.locator('[data-neg-gap]').inner_text() == '—', invalid
    fill('300,000', GAP)
    target.press('Enter')
    assert not panel.locator('[data-neg-note]').input_value()
    capture('-plan')
    check_form([BILL])
    close()
    unchanged(baseline)

    # Revoke a grant after the draft is open. Neither module may be bypassed.
    for denied in ('billings', 'receivables'):
        open_plan(single)
        fill(TARGET, GAP)
        page.evaluate('module=>window.deniedModule=module', denied)
        press(save)
        assert '權限' in panel.locator('[data-neg-message]').inner_text()
        blocked = finance.call(page, 'saveBillingNegotiation',
                               dict(billingId=BILL, kind='record', date=date, targetGross=TARGET,
                                    expectedSnapshot=current['snapshot'], idempotencyKey=PREFIX+'DENY-'+denied))
        assert not blocked['ok'] and blocked['error']['code'] == 'NEGOTIATION_PERMISSION_DENIED', blocked
        close()
        unchanged(baseline)
        page.evaluate('()=>{window.deniedModule=""; KusheReceivables.render()}')

    open_plan(single)
    fill(TARGET, GAP)
    press(save)
    modal.wait_for(state='detached')
    badge.wait_for()
    assert '300,000' in badge.inner_text() and '待' in badge.inner_text()
    single.evaluate('e=>e.scrollIntoView({block:"center",behavior:"instant"})')
    capture('-record')
    committed, event = check_append(page, baseline, 'record')
    assert event['billingId'] == BILL and not event.get('externalDocumentId')
    assert (event['basisGross'], event['targetGross'], event['difference']) == (GROSS, TARGET, GAP)
    assert event['date'] == date and not event.get('note')
    unchanged(committed)
    # Isolate the deliberate read-only preview even if Chromium reuses a renderer.
    check_coverage(session)
    check_reopen_and_voucher(page.context, server, committed, projection, event)
    session.send('Profiler.startPreciseCoverage', {'callCount': True, 'detailed': False})
    stale = finance.call(page, 'saveBillingNegotiation',
                         dict(billingId=BILL, kind='record', date=date, targetGross=310000,
                              expectedSnapshot=current['snapshot'], idempotencyKey=PREFIX+'STALE'))
    assert not stale['ok'] and stale['error']['code'] == 'NEGOTIATION_STALE', stale
    unchanged(committed)
    receipt(True)
    unchanged(committed)

    open_plan(single)
    assert panel.locator('[data-neg-void]').is_visible()
    assert target.input_value() == str(TARGET) and save.is_disabled()
    assert '48,705' in panel.locator('.neg-current').inner_text()
    press(panel.locator('.neg-history > summary'))
    assert '300,000' in panel.locator('.neg-history').inner_text()
    capture('-history')
    check_form([BILL])
    press(modal.locator('[data-neg-tab="plan"]'))
    press(panel.locator('[data-neg-void]'))
    confirm = panel.locator('[data-neg-confirm-void]')
    confirm.wait_for()
    unchanged(committed)
    press(confirm)
    page.wait_for_function('()=>KuSheERPStore.getState().meta.billingNegotiations.length===2')
    close()
    cancelled, cancel = check_append(page, committed, 'cancel')
    assert cancel['billingId'] == BILL and cancel['replacesId'] == event['id'] and cancel['difference'] == 0
    assert view(page, billingId=BILL)['latest']['id'] == cancel['id']
    assert not badge.is_visible()
    receipt(False)
    unchanged(cancelled)

    # The merged document is a single negotiation scope with two original bills.
    group_view = view(page, externalDocumentId=merged['id'])
    assert group_view['canSave'] and group_view['basisGross'] == 189000 and group_view['minimumGross'] == 41000
    for source in finance.IDS[:2]:
        member = finance.call(page, 'billingNegotiationView', {'billingId': source})
        assert member['ok'] and not member['result']['valid'] and not member['result']['canSave']
    open_plan(group, grouped=True)
    target.fill('40999')
    assert save.is_disabled()
    fill(180000, 9000)
    check_form(finance.IDS[:2])
    press(modal.locator('[data-neg-tab="plan"]'))
    fill(180000, 9000)
    note = '虛構驗收，整組議價待核對'
    panel.locator('[data-neg-note]').fill(note)
    capture('-group')
    press(save)
    modal.wait_for(state='detached')
    after, record = check_append(page, cancelled, 'record')
    assert record['externalDocumentId'] == merged['id'] and not record.get('billingId')
    assert (record['basisGross'], record['targetGross'], record['difference']) == (189000, 180000, 9000)
    assert record['note'] == note and view(page, externalDocumentId=merged['id'])['latest']['id'] == record['id']
    assert not badge.is_visible() and '180,000' in group.locator('[data-neg-badge]').inner_text()
    unchanged(after)


def main():
    # The runpy namespace belongs only to this script. Leave the shared fixtures unchanged.
    layout['fixture'] = fixture
    html, scripts = layout['shell_and_scripts']()
    server = finance.Server((ROOT / 'assets/js/erp-store.js').read_bytes(), ROOT, extra=scripts)
    server.resources['/fixture.html'] = (html.encode(), 'text/html; charset=utf-8')
    output = os.getenv('K817Z_SCREENSHOTS')
    if output:
        output = Path(output)
        output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as tmp, server, sync_playwright() as pw:
        report, failures = finance.Report(Path(tmp)), []
        with pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH')) as browser:
            for width, height in layout['SIZES']:
                name, mobile = f'negotiation-{width}x{height}', width <= 620
                with browser.new_context(viewport=dict(width=width, height=height), is_mobile=mobile,
                                         has_touch=mobile, service_workers='block', locale='zh-TW',
                                         timezone_id='Asia/Taipei', reduced_motion='reduce') as ctx:
                    finance.restrict(ctx, server, report, name)
                    page = finance.open_page(ctx, server)
                    page.set_default_timeout(8000)

                    def capture(suffix):
                        if output:
                            page.screenshot(path=output / (name + suffix + '.png'), animations='disabled')

                    try:
                        baseline, merged, session = discount['boot'](page, server, scripts)
                        exercise(page, server, mobile, baseline, merged, session, capture)
                        check_coverage(session)
                        session.detach()
                        print('PASS', name, 'negotiation records, permissions and unchanged accounts', flush=True)
                    except Exception:
                        capture('-failure')
                        traceback.print_exc()
                        failures.append(name)
        assert not report.data['externalRequests'] and not report.data['pageErrors'], report.data
        assert not failures, failures


if __name__ == '__main__':
    main()
