"""Offline settlement forms and payroll history. No submission, network or storage."""
import json
import os
import re
import runpy
import subprocess
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'
base = runpy.run_path(str(ROOT / '.k816n-tests/browser.py'))
amount = base['amount']
CASES = ('open', 'mixed', 'crossMixed', 'company', 'recipient', 'multi', 'invalid', 'regular')
DRAFT = {
    'bankAccountId': 'SYN-K46-BANK', 'date': '2026-09-05', 'fee': '15', 'feePayer': 'recipient',
    'note': '合成核對 & "A"\n</textarea><em data-untrusted>保留原文</em>',
}


def values(form):
    return {key: form.locator(f'[name="{key}"]').input_value() for key in DRAFT}


def enter_draft(form):
    for key, value in DRAFT.items():
        control = form.locator(f'[name="{key}"]')
        if key in ('bankAccountId', 'feePayer'):
            control.select_option(value)
        else:
            control.fill(value)
    assert values(form) == DRAFT


def verify_total(form, expected):
    assert amount(form.locator('.project-settlement-summary strong')) == expected
    assert form.locator('button[type=submit]').is_enabled() == (expected > 0)
    assert not form.locator('[data-untrusted]').count()
    assert form.locator('.project-settlement-body').evaluate('''body => {
      const rect = s => body.querySelector(s).getBoundingClientRect();
      return rect('.project-settlement-houses').bottom <= rect('.project-settlement-payment').top
        && body.scrollWidth <= body.clientWidth + 2;
    }''')


def project(page, case):
    page.evaluate("""async () => {
      KushePayroll.deactivate();
      showRoute('commissions');
      await KusheCommissions.activate();
    }""")
    page.locator('[data-workforce-tab=commissions]').click()
    launch = page.locator('#projectCommissionSettlementOpen')
    launch.click()
    form = page.locator('#projectSettlementForm')
    employee, site = (form.locator(f'[name={name}]') for name in ('employeeId', 'projectId'))
    employee.select_option('E')
    site.select_option('P')
    a, b = (form.locator(f'[data-settlement-house="{house}"]') for house in ('A', 'B'))
    all_open = form.locator('[data-settlement-select-all]')
    close = form.locator('footer [data-settlement-close]')
    if case == 'open':
        defaults = values(form)
        assert a.is_checked() and b.is_checked()
        verify_total(form, 900)
        enter_draft(form)
        for box, total in ((a, 300), (a, 900), (b, 600), (a, 0), (all_open, 900)):
            box.click()
            verify_total(form, total)
            assert values(form) == DRAFT
        assert a.is_checked() and b.is_checked()
        for control, other, original in ((employee, 'E2', 'E'), (site, 'P2', 'P')):
            control.select_option(other)
            assert values(form) == defaults
            control.select_option(original)
            assert values(form) == defaults
            enter_draft(form)
        close.click()
        launch.click()
        assert values(form) == defaults
    elif case == 'company':
        all_open.click()
        assert a.is_disabled() and not a.is_checked() and b.is_checked()
        verify_total(form, 300)
    else:
        assert form.locator('[data-settlement-house]').count() == 1
        assert a.is_enabled() and a.is_checked()
        assert amount(form.locator('.project-settlement-house-money b')) == 600
        locked = form.locator('[data-settlement-locked]')
        assert locked.is_visible() and '未收款' in locked.inner_text() and '300' in locked.inner_text()
        verify_total(form, 600)
        a.click()
        verify_total(form, 0)
        all_open.click()
        verify_total(form, 600)
        assert a.is_checked() and locked.is_visible()
    close.click()


def payroll(page, case, mobile):
    page.evaluate("async () => { showRoute('payroll'); await KushePayroll.activate(); }")
    host = page.locator('.payroll-mobile-list' if mobile else '.payroll-desktop-table')
    parent = 'xpath=ancestor::article[1]' if mobile else 'xpath=ancestor::tr[1]'
    months = [('2026-10', 600), ('2026-11', 300)] if case == 'multi' else [('2026-11', 600)]
    for month, share in months:
        host.locator(f'[data-salary-expand][aria-label*="{month}"]').click()
        details = host.locator('[data-project-transfer]')
        if case == 'regular':
            assert not details.count()
            delete = host.locator('[data-salary-delete]')
            assert delete.is_visible()
            assert re.findall(r'\$(\d+)', delete.locator(parent).inner_text()) == ['600', '15', '615']
            continue
        assert details.count() == 1 and details.is_visible()
        row = details.locator(parent)
        assert not row.locator('[data-salary-edit], [data-salary-delete]').count()
        text = details.inner_text()
        if case == 'invalid':
            assert '待核對' in text and not re.search(r'\$\s*\d', text), text
            continue
        principal = 900 if case == 'multi' else 600
        company = case != 'recipient'
        assert ('公司負擔' if company else '員工負擔') in text
        for label, value in [('轉帳本金', principal), ('手續費', 15),
                             ('員工實收', principal if company else principal - 15),
                             ('銀行實扣', principal + 15 if company else principal)]:
            assert re.search(rf'{label}\s*\$\s*{value}(?!\d)', text), text
        if case == 'multi':
            assert '同一筆轉帳，勿重複加總' in row.inner_text()
            assert '本月分攤' in row.inner_text() and f'${share}' in row.inner_text()
            assert page.evaluate('KuSheERPStore.getState().bankTransactions.length') == 1


def check(browser, html, seed, case, mobile):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors = []
    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile,
                             has_touch=mobile, offline=True, service_workers='block',
                             reduced_motion='reduce', locale='zh-TW', timezone_id='Asia/Taipei') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda request: errors.append(request.url))
        page = ctx.new_page()
        page.set_default_timeout(5000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_content(html)
        page.evaluate(base['shared']['ISOLATE'])
        page.add_script_tag(path=JS / 'erp-store.js')
        initial = page.evaluate(base['SETUP'], seed)
        for name in ('commissions', 'payroll-commission-picker', 'payroll'):
            page.add_script_tag(path=JS / f'{name}.js')
        if case in ('company', 'recipient', 'multi', 'invalid', 'regular'):
            payroll(page, case, mobile)
        if case in ('open', 'mixed', 'crossMixed', 'company'):
            project(page, case)
        assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == initial
        assert not page.evaluate('attempts') and not errors, (page.evaluate('attempts'), errors)
        print('PASS', width, case, 'offline, no writes')


if __name__ == '__main__':
    seeds = json.loads(subprocess.check_output(['node', '.k816p-tests/verify.cjs', '--seeds'], cwd=ROOT))
    markup = base['shared']['shell']()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for touch in (False, True):
                for name in CASES:
                    check(browser, markup, seeds[name], name, touch)
        finally:
            browser.close()
