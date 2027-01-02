"""Exercise the real AR discount actions and cancel every form on synthetic data."""
import os
from pathlib import Path
import runpy
from tempfile import TemporaryDirectory
import traceback

from playwright.sync_api import sync_playwright

layout = runpy.run_path(str(Path(__file__).with_name('layout.py')))
ROOT, finance, PREFIX = layout['ROOT'], layout['finance'], layout['PREFIX']


PERMISSIONS = """() => {
  // Keep the authenticated K30 fixture principal, company and local-only session.
  const gate = window.KusheAuthGate, company = gate.companyContext();
  if (gate.user().id !== 'SYN-K30-OWNER' || company.userId !== gate.user().id ||
      company.companyId !== 'SYN-K30-COMPANY' ||
      company.status !== 'active' || !company.shadowVerified) throw Error('Missing synthetic identity');
  window.deniedModule = '';
  const canWrite = module => module !== window.deniedModule;
  window.KusheAuthGate = {...gate, canView: () => true, canWrite, canEdit: canWrite};
  window.previewAttempts = 0;
  document.addEventListener('click', event => {
    if (event.target.closest('[data-allowance-preview],[data-allowance-post]')) window.previewAttempts++;
  }, true);
}"""


FIRST_ROW = """row => {
  const summary = row.querySelector(':scope > summary');
  const amount = summary.querySelector('.ar-k343-project-amount.is-open strong');
  const range = document.createRange();
  range.selectNodeContents(amount);
  const buttons = [...summary.querySelectorAll('.ar-collect-slot button')].filter(b => b.getClientRects().length);
  const top = row.closest('.page-frame').querySelector('.topbar').getBoundingClientRect().bottom;
  const fits = r => r.left >= -1 && r.right <= innerWidth + 1 && r.top >= top - 1 &&
    r.bottom <= innerHeight + 1 && r.width > 0 && r.height > 0;
  const rects = [range.getBoundingClientRect(), ...buttons.map(b => b.getBoundingClientRect())];
  return {
    amount: amount.textContent.trim(), lines: range.getClientRects().length,
    buttons: buttons.map(b => b.innerText.trim()), rects: rects.map(r => r.toJSON()),
    visible: rects.every(fits) && buttons.every((button,i) => {
      const b = rects[i+1];
      return !button.disabled && button.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2));
    }),
    separate: rects.every((a,i) => rects.slice(i+1).every(b =>
      a.right <= b.left+1 || b.right <= a.left+1 || a.bottom <= b.top+1 || b.bottom <= a.top+1))
  };
}"""


def boot(page, server, scripts):
    data = layout['fixture']()
    assert page.evaluate('x=>__k28Seed(x)', data) is True
    page.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
    assert finance.call(page, 'load')['ok']
    normalized = finance.call(page, 'saveCustomer', {'name': PREFIX + '合成客戶',
                              'note': PREFIX + 'NORMALIZED-SYNTHETIC-BASELINE'}, finance.CUSTOMER)
    assert normalized['ok'], normalized
    merged = page.evaluate(layout['GROUP_SETUP'])['document']
    assert merged['sourceIds'] == finance.IDS[:2] and merged['status'] == 'active'
    baseline = finance.raw(page)
    assert finance.public(page) == baseline['idb']['main']
    page.evaluate(PERMISSIONS)
    # Count actual Store calls without replacing the Store or any financial method.
    session = page.context.new_cdp_session(page)
    session.send('Profiler.enable')
    session.send('Profiler.startPreciseCoverage', {'callCount': True, 'detailed': False})
    for path in scripts:
        page.add_script_tag(url=server.origin + '/' + path)
    page.evaluate(layout['ACTIVATE'])
    return baseline, merged, session


def check_no_preview(session):
    coverage = session.send('Profiler.takePreciseCoverage')['result']
    session.send('Profiler.stopPreciseCoverage')
    session.detach()
    called = {fn['functionName'] for script in coverage if script['url'].endswith('/assets/js/erp-store.js')
              for fn in script['functions'] if fn['ranges'][0]['count']}
    assert 'billingFinancialState' in called, 'Missing Store coverage'
    assert not called.intersection({'billingAllowancePreview', 'postBillingAllowance', 'reverseBillingAllowance'})


def discount(row, label='議價折讓'):
    slot = row.locator(':scope > summary .ar-collect-slot')
    assert slot.count() == 1
    collect = slot.locator('button.ar-quick-receive:visible, button.ar-choose-bill:visible')
    action = slot.locator('button.ar-discount')
    assert collect.count() == 1 and collect.inner_text() == '收款' and collect.is_enabled()
    assert action.count() == 1 and action.is_visible() and action.is_enabled()
    assert action.inner_text() == label and action.get_attribute('type') == 'button'
    return action


def exercise(page, mobile, baseline, merged, capture):
    app = page.locator('#receivablesApp')
    overview = app.locator('details.ar-overview')
    toggle = overview.locator(':scope > summary')
    project = app.locator('.ar-list > .ar-k343-project-group')
    merged_row = app.locator('[data-ar-record="group:' + merged['id'] + '"]')
    form = page.locator('#billingAllowanceForm')
    originals = finance.IDS[:2]

    def original(ar_id):
        return app.locator(f'[data-ar-record="ar:{ar_id}"]')

    def press(button):
        button.tap() if mobile else button.click()

    def unchanged():
        assert not page.locator('#receiptEditorForm, #billingAllowanceForm, .billing-allowance-overlay').count()
        assert page.evaluate('[window.submitAttempts, window.previewAttempts]') == [0, 0]
        assert finance.raw(page) == baseline and finance.public(page) == baseline['idb']['main']

    def first_row():
        assert app.locator('.ar-list > details').first.evaluate('r=>r.matches(".ar-k343-project-group")')
        metrics = project.evaluate(FIRST_ROW)
        assert metrics['amount'] == '$1,106,000' and metrics['lines'] == 1, metrics
        assert sorted(metrics['buttons']) == sorted(['收款', '議價折讓']), metrics
        assert metrics['visible'] and metrics['separate'], metrics
        assert app.evaluate('e=>e.scrollWidth<=e.clientWidth+1')

    def open_cancel(row, ids, screenshot=None, escape=False):
        assert not row.evaluate('e=>e.open')
        action = discount(row, '整組折讓' if len(ids) > 1 else '議價折讓')
        action.evaluate('e=>e.scrollIntoView({block:"center",behavior:"instant"})')
        press(action)
        form.wait_for()
        assert not row.evaluate('e=>e.open') and not page.locator('#receiptEditorForm').count()
        sources = form.locator('[data-allowance-source]')
        actual = sources.evaluate_all('items=>items.map(e=>e.dataset.allowanceSource)')
        assert actual == ids, (actual, ids)
        assert page.locator('#billingAllowanceTitle').inner_text() == ('整組' if len(ids) > 1 else '') + '議價／折讓入帳'
        assert form.locator('[data-allowance-review]').is_hidden()
        assert form.locator('[data-allowance-post]').is_disabled()
        assert not form.locator('[name=approvedGrossReduction]').input_value()
        assert sources.locator('input[data-reduction]').evaluate_all(
            '(inputs,n)=>inputs.length===5*n && inputs.every(i=>i.value==="0")', len(ids))
        if screenshot:
            capture(screenshot)
        if escape:
            page.keyboard.press('Escape')
        else:
            press(page.locator('.billing-allowance-modal > header [data-allowance-close]'))
        form.wait_for(state='detached')
        unchanged()

    capture('')
    assert not overview.evaluate('e=>e.open') and not project.evaluate('e=>e.open')
    first_row()
    single_key = PREFIX + 'LAYOUT-2'
    single = original(single_key + '-AR')
    discount(single)
    assert merged_row.count() == 1 and all(not original(ar).count() for ar in finance.ARS[:2])
    press(toggle)
    assert overview.locator('[data-kpi]:visible').count() == 5
    assert overview.locator('.bg-list-toolbar [data-bg-mode]').is_visible()
    capture('-open')
    if not mobile:
        first_row()
    press(toggle)
    assert not overview.evaluate('e=>e.open')

    # A project is never an accounting source. Choose both bills explicitly, second first.
    press(discount(project))
    assert project.evaluate('e=>e.open') and not project.locator('.ar-record[open]').count()
    assert project.locator('.ar-record:visible').count() == 2
    unchanged()
    capture('-choose')
    for index in (11, 1):
        key = PREFIX + f'LAYOUT-{index}'
        child = project.locator(f'[data-ar-record="ar:{key}-AR"]')
        open_cancel(child, [key + '-BILL'], escape=index == 1)
    press(project.locator(':scope > summary .ar-k343-project-identity strong'))
    assert not project.evaluate('e=>e.open')
    open_cancel(single, [single_key + '-BILL'], '-single')
    open_cancel(merged_row, originals, '-merged', escape=True)

    # Both original rows must still lead to the whole active document.
    press(toggle)
    mode = overview.locator('.bg-list-toolbar [data-bg-mode]')
    assert mode.get_attribute('aria-pressed') == 'false'
    press(mode)
    assert mode.get_attribute('aria-pressed') == 'true' and not merged_row.count()
    if overview.evaluate('e=>e.open'):
        press(toggle)
    for index, ar_id in enumerate(finance.ARS[:2]):
        open_cancel(original(ar_id), originals, escape=bool(index))
    open_cancel(original(finance.ARS[2]), [finance.IDS[2]])

    # A stale button must also reject a switch to another synthetic company.
    action = discount(single)
    page.evaluate('()=>{window.__k28Auth.companyId="SYN-K30-OTHER"}')
    press(action)
    page.evaluate('()=>{window.__k28Auth.companyId="SYN-K30-COMPANY"}')
    unchanged()

    # Revoke each write grant after rendering. A stale button cannot launch a form.
    for module in ('billings', 'receivables'):
        action = discount(single)
        page.evaluate('module=>window.deniedModule=module', module)
        press(action)
        unchanged()
        page.evaluate('()=>KusheReceivables.render()')
        assert not app.locator('button.ar-discount:enabled').count(), module
        if module == 'billings':
            assert single.locator(':scope > summary .ar-quick-receive').is_visible()
        unchanged()
        page.evaluate('()=>{window.deniedModule=""; KusheReceivables.render()}')
        discount(single)
    unchanged()


def main():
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
                name, mobile = f'discount-{width}x{height}', width <= 620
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
                        baseline, merged, session = boot(page, server, scripts)
                        exercise(page, mobile, baseline, merged, capture)
                        check_no_preview(session)
                        print('PASS', name, 'single/project/merge/originals, grants, cancel, no preview or write', flush=True)
                    except Exception:
                        capture('-failure')
                        traceback.print_exc()
                        failures.append(name)
        assert not report.data['externalRequests'] and not report.data['pageErrors'], report.data
        assert not failures, failures


if __name__ == '__main__':
    main()
