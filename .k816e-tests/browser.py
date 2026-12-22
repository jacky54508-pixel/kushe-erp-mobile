"""Exercise the production daily drawer with synthetic data and a rejecting save spy."""
import re
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'


def shell():
    html = (ROOT / 'index.html').read_text(encoding='utf-8')
    html = re.sub(r'<script\b.*?</script>|<img\b[^>]*>', '', html, flags=re.I | re.S)

    def inline(match):
        path = (ROOT / match[1]).resolve()
        assert path.is_relative_to(ROOT / 'assets/css')
        return '<style>' + path.read_text(encoding='utf-8') + '</style>'

    html = re.sub(r'<link rel="stylesheet" href="(assets/css/[^"?]+)[^"]*">', inline, html)
    assert '<script' not in html and '<link ' not in html
    return html


FIXTURE = """() => {
  document.querySelector('#loginView').hidden = true;
  document.querySelector('#appShell').hidden = false;
  document.body.dataset.route = 'commissions';
  document.querySelectorAll('.app-view').forEach(view => {
    view.hidden = view.dataset.view !== 'commissions';
    view.classList.toggle('is-active', !view.hidden);
  });
  document.querySelector('#commissionsApp').innerHTML =
    '<div class="commission-drawer-layer" id="commissionDrawerLayer" hidden></div>';
  const date = '2026-12-03';
  const daily = {date, employee:'A', project:'P', workMode:'daily', workQty:0.5, workRate:2400,
                 isPrimaryWork:true, employeeName:'合成甲', customer:'C'};
  window.sample = {
    settings:{defaultTax:5}, customers:[{id:'C',name:'合成客戶'}], projects:[{id:'P',customer:'C',name:'合成案場'}],
    employees:[{id:'A',name:'合成甲',dailyRate:2400,hourlyRate:300},{id:'B',name:'合成乙',dailyRate:2000,hourlyRate:200}],
    dailyLogs:[{...daily,id:'L',batchId:'FIRST',groupId:'FIRST:P',items:[]}],
    attendance:[{...daily,id:'W',days:0.5,dailyRate:2400,amount:1200,fuel:0,sourceType:'daily-log',sourceId:'L'}],
    payroll:[{id:'S',employee:'A',month:'2026-12',baseSalary:1200,total:1200}],
    commissions:[],salaryPayments:[],commissionSettlements:[],bankTransactions:[],quotations:[],billings:[]
  };
  window.calls = [];
  window.KusheKpi = {register(){}};
  window.KusheProjectBillingDefaults = {mountQuick(){return {}}};
  window.KusheAuthGate = {user:()=>({id:'SYN-TEST'})};
  return JSON.stringify(sample);
}"""

# Bind production readers to a frozen fixture inside this page only. No live writers are exported.
EXPORT = """
  state = publishedState = freezeStoreState(window.sample);
  window.KuSheERPStore = Object.freeze({
    getState:publicStore.getState, masterOptions, num,
    dailyWagePreview:publicStore.dailyWagePreview, dailyDraftSnapshot, dailyDraftReview,
    dailyManualItems:()=>[], confirmedQuotationItems:()=>[],
    async saveDailyBatch(values, batch, options) {
      window.calls.push(structuredClone({values, batch, options}));
      throw new Error('SYN-STOP');
    }
  });
"""


def load_drawer(page):
    source = (JS / 'erp-store.js').read_text(encoding='utf-8')
    export = 'window.KuSheERPStore=Object.freeze(publicStore);'
    assert source.count(export) == 1
    page.add_script_tag(content=source.replace(export, EXPORT))
    page.add_script_tag(path=str(JS / 'daily-draft-review.js'))
    ui = (JS / 'commissions.js').read_text(encoding='utf-8')
    target = 'window.KusheCommissions = {'
    assert ui.count(target) == 1
    page.add_script_tag(content=ui.replace(target, target + 'openDailyDrawer,'))
    page.add_script_tag(path=str(JS / 'daily-pay-compact.js'))
    page.evaluate('() => KusheCommissions.openDailyDrawer()')
    page.wait_for_selector('#dailyWorkForm')
    page.evaluate("""() => {
      const form = document.querySelector('#dailyWorkForm');
      window.setField = (selector, value) => {
        const el = form.querySelector(selector);
        if (el.type === 'checkbox' || el.type === 'radio') el.checked = value;
        else el.value = value;
        for (const event of ['input','change']) el.dispatchEvent(new Event(event,{bubbles:true}));
      };
      window.draft = () => form._dailySubmitContext.readDraft();
      window.submitDraft = () => form.onsubmit({currentTarget:form,preventDefault(){}});
      setField('[name=date]','2026-12-03');
      setField('[name=dailyEmployees][value=A]',true);
      setField('[name=commissionEnabled]',false);
      setField('.daily-house-project','P');
      setField('.daily-house-name','A1');
      setField('.daily-line-choice','manual');
      setField('.daily-line-item','合成補漆');
      setField('.daily-line-qty','1');
      setField('.daily-line-price','1200');
      setField('[name=note]','保留這筆草稿');
      setField('[name=workMode]','daily');
      setField('[name=workQty]','0.5');
    }""")


def amount(el):
    raw = el.text_content()
    assert not re.search(r'NaN|undefined|Infinity', raw), raw
    return int(re.sub(r'[^0-9]', '', raw))


def check(browser, html, mobile):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors, requests, prompts = [], [], []
    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile, has_touch=mobile,
                             offline=True, service_workers='block', reduced_motion='reduce',
                             locale='zh-TW', timezone_id='Asia/Taipei') as context:
        context.route('**/*', lambda route: route.abort())
        context.on('request', lambda request: requests.append(request.url))
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_default_timeout(5000)
        page.set_content(html)
        initial = page.evaluate(FIXTURE)
        load_drawer(page)
        form = page.locator('#dailyWorkForm')
        panel = form.locator('#dailyWageReview')
        footer = form.locator('#dailyWorkTotal')
        assert panel.is_visible() and '當日已計' in panel.inner_text() and '本次計入' in panel.inner_text()
        assert '不會再計' in panel.inner_text() and amount(footer) == 0
        assert panel.evaluate('el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 2'), width

        def amounts(employee, existing, credited):
            row = panel.locator(f'[data-wage-employee="{employee}"]')
            assert row.is_visible(), (width, panel.inner_text())
            assert amount(row.locator('[data-existing]')) == existing, row.inner_text()
            assert amount(row.locator('[data-credited]')) == credited, row.inner_text()

        def change(selector, value):
            page.evaluate('([s,v]) => setField(s,v)', [selector, value])

        accept = False

        def confirm(dialog):
            prompts.append((dialog.type, dialog.message))
            dialog.accept() if accept else dialog.dismiss()

        page.on('dialog', confirm)
        amounts('A', 1200, 0)
        change('[name=dailyEmployees][value=B]', True)
        amounts('A', 1200, 0)
        amounts('B', 0, 1000)
        assert amount(footer) == 1000
        change('[name=dailyEmployees][value=B]', False)

        # No submit call or changes to the draft after cancel.
        draft = page.evaluate('draft()')
        page.evaluate('submitDraft()')
        assert len(prompts) == 1 and prompts[0][0] == 'confirm' and '合成甲' in prompts[0][1], prompts
        assert page.evaluate('calls.length') == 0 and page.evaluate('draft()') == draft
        assert form.locator('button[type=submit]').is_enabled()
        assert '已保留本次輸入' in form.locator('.daily-save-feedback').text_content()
        assert panel.evaluate('el => document.activeElement === el')

        # Confirm only the intended draft. Our spy deliberately rejects it before any write.
        accept = True
        page.evaluate('submitDraft()')
        assert len(prompts) == 2 and page.evaluate('calls.length') == 1
        assert page.evaluate('calls[0].values') == draft
        assert page.evaluate('calls[0].options.expectedDraftPrincipal') == 'SYN-TEST'
        assert page.evaluate('!!calls[0].options.expectedDailyDraftSnapshot')
        assert 'SYN-STOP' in form.locator('.daily-save-feedback').inner_text()
        assert page.evaluate('draft()') == draft
        accept = False

        change('[name=date]', '2026-12-04')
        amounts('A', 0, 1200)
        assert amount(footer) == 1200 and '不會再計' not in panel.inner_text()
        change('[name=date]', '2026-12-03')
        amounts('A', 1200, 0)
        change('[name=workMode]', 'hourly')
        change('[name=workQty]', '4')
        amounts('A', 1200, 1200)
        change('[name=dailyWorkRate]', '350')
        amounts('A', 1200, 1400)
        assert amount(footer) == 1400
        page.evaluate('submitDraft()')
        assert len(prompts) == 2 and page.evaluate('calls.length') == 2
        assert page.evaluate('calls[1].values.workMode') == 'hourly'

        # Work-only daily duplicates are blocked by the existing Store policy.
        change('[name=entryMode][value=workOnly]', True)
        change('[name=workDescription]', '合成修繕')
        change('[name=workMode]', 'daily')
        change('[name=workQty]', '0.5')
        page.evaluate('submitDraft()')
        assert '已有日薪' in panel.inner_text() and '待核對' in panel.inner_text()
        assert len(prompts) == 2 and page.evaluate('calls.length') == 2
        assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == initial
        assert not errors and not requests, (errors, requests)
        print('PASS', width, 'daily drawer, per-employee wages, cancel, confirmation, hourly, date, work only, no writes')


if __name__ == '__main__':
    markup = shell()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            for touch in (False, True):
                check(browser, markup, touch)
        finally:
            browser.close()
