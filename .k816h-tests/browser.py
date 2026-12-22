"""Offline payment dialogs with the actual Store reader and synthetic, rejecting writers."""
import os
import runpy
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
shared = runpy.run_path(str(ROOT / '.k816f-tests/browser.py'))


def load(page, html):
    page.set_content(html)
    page.evaluate("""() => {
      window.attempts = [];
      for (const key of ['indexedDB', 'localStorage', 'sessionStorage']) {
        Object.defineProperty(window, key, {get() {attempts.push(key); throw new Error(key)}});
      }
    }""")
    page.add_script_tag(path=ROOT / 'assets/js/erp-store.js')
    page.evaluate("window.checkSource = KuSheERPStore.subcontractPaymentIssue")
    assert page.evaluate("typeof checkSource === 'function'")
    page.evaluate(shared['FIXTURE'])
    page.evaluate("""() => {
      const good = KuSheERPStore.getState();
      const bad = Object.freeze({...good, projectCosts:Object.freeze(good.projectCosts.map(c =>
        c.id === 'COST' ? Object.freeze({...c, amount:1000}) : c))});
      const updated = {...bad, payables:good.payables.map(p => p.id === 'L' ? {...p, amount:1000} : p)};
      window.KuSheERPStore = Object.freeze({...KuSheERPStore, subcontractPaymentIssue:checkSource,
        getState:() => window.changed === 'both' ? updated : window.changed ? bad : good});
      showRoute('payables');
    }""")
    shared['load_forms'](page)


def blocked(form):
    issue = form.locator('[data-subcontract-issue][role="alert"]')
    assert issue.is_visible() and form.locator('button[type="submit"]').is_disabled()
    text = issue.inner_text().replace(',', '')
    assert all(word in text for word in ('外包', '原額', '1000', '1500')), text
    assert issue.evaluate("""el => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && box.left >= -1 && box.right <= innerWidth + 1 &&
        [el, el.closest('.erp-detail-body'), el.closest('form')].every(
          node => node.scrollWidth <= node.clientWidth + 2);
    }""")


def check(browser, html, mobile):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors, requests, prompts = [], [], []

    def dismiss(dialog):
        prompts.append((dialog.type, dialog.message))
        dialog.dismiss()

    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile,
                             has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda request: requests.append(request.url))
        page = ctx.new_page()
        page.set_default_timeout(5000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', dismiss)
        load(page, html)
        for opener, selector in [
            ("KushePayables.openPayment('L')", '#payablePaymentForm'),
            ("KushePayables.openEditPayment('PL')", '#editPayablePaymentForm')
        ]:
            form = page.locator(selector)
            page.evaluate("window.changed = true")
            page.evaluate(opener)
            blocked(form)
            form.locator('[data-close-detail]').first.click()
            page.evaluate("window.changed = false")
            page.evaluate(opener)
            shared['fill'](form, bankId='BANK', date='2026-12-09', amount='450', fee='15',
                           feePayer='company', note='核對原單後再付款')
            shared['matches'](form, 'M')
            assert not form.locator('[data-subcontract-issue]:visible').count()
            before = form.evaluate('f => Array.from(new FormData(f))')
            button = form.locator('button[type="submit"]')
            button.click()
            assert len(prompts) == 1 and prompts[0][0] == 'confirm' and 'AP-PAID' in prompts[0][1]
            prompts.clear()
            # A new snapshot arrives after the first, cancelled attempt.
            page.evaluate("window.changed = true")
            button.click()
            blocked(form)
            form.evaluate('f => f.requestSubmit()')
            assert form.evaluate('f => Array.from(new FormData(f))') == before
            assert not prompts and page.evaluate('calls.length === 0 && attempts.length === 0')
            form.locator('[data-close-detail]').first.click()
            page.evaluate("window.changed = false")
            page.evaluate(opener)
            shared['fill'](form, bankId='BANK', amount='350')
            page.evaluate("window.changed = 'both'")
            button.click()
            assert '帳款已變更' in form.locator('[data-subcontract-issue]').inner_text()
            assert button.is_disabled() and not prompts and page.evaluate('calls.length === 0')
            form.locator('[data-close-detail]').first.click()
        assert not errors and not requests, (errors, requests)
        print('PASS', width, 'add/edit, initial mismatch, duplicate review, changed source, draft kept, no writes')


if __name__ == '__main__':
    markup = shared['shell']()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for touch in (False, True):
                check(browser, markup, touch)
        finally:
            browser.close()
