"""Exercise both cost entry routes in isolated pages with rejecting Store writers."""
import runpy
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
shared = runpy.run_path(str(ROOT / '.k816f-tests/browser.py'))
fill = shared['fill']


def paid_manual_details(page):
    # Expose the real detail renderers only for this offline copy of the module.
    source = (ROOT / 'assets/js/payables.js').read_text(encoding='utf-8')
    marker = 'window.KushePayables = {'
    assert source.count(marker) == 1
    page.add_script_tag(content=source.replace(marker, marker +
        'payableView,buildPayablePresentation,detailMarkup,mobilePayableCardMarkup,'))
    notices = page.evaluate("""() => {
      const s = KuSheERPStore.getState(), view = KushePayables;
      const row = view.payableView(s.payables.find(p => p.id === 'M'), s);
      const model = view.buildPayablePresentation(row, s);
      if (model.outstanding || model.canPay || model.payments.count !== 1) throw Error('Expected settled AP');
      return [view.detailMarkup(model), view.mobilePayableCardMarkup(model, 'syn')].map(markup => {
        const table = document.createElement('table');
        table.innerHTML = markup;
        return table.querySelector('[data-subcontract-costs]')?.textContent || '';
      });
    }""")
    assert all('不會自動' in notice for notice in notices), notices


def load(page, html):
    page.set_content(html)
    page.evaluate("""() => {
      window.accesses = [];
      for (const key of ['indexedDB','localStorage','sessionStorage'])
        Object.defineProperty(window, key, {get() {accesses.push(key); throw new Error(key)}});
    }""")
    page.add_script_tag(path=ROOT / 'assets/js/erp-store.js')
    page.evaluate(shared['FIXTURE'])
    paid_manual_details(page)
    page.evaluate("""() => {
      const ref = KuSheERPStore.getState();
      const base = {date:'2026-12-02', vendor:'V', vendorName:'合成廠商', project:'P',
                    projectName:'合成案場', category:'外包', amount:1800};
      const linked = Object.freeze({...base, id:'SYNC', description:'粉刷', createPayable:true, payableId:'AP'});
      const loose = Object.freeze({...base, id:'SOLO', description:'<em>補漆</em> & A' + 'x'.repeat(65),
                                   createPayable:false, payableId:''});
      const next = Object.freeze({...loose, id:'NEW', description:'追加工項', amount:2300});
      const bill = Object.freeze({...base, id:'AP', payableNo:'AP-SYN', sourceType:'project-cost',
                                  sourceId:'SYNC', item:linked.description, paid:0, status:'未付款'});
      const state = Object.freeze({...ref, payables:Object.freeze([bill]), payments:Object.freeze([]),
        bankTransactions:Object.freeze([]), projectCosts:Object.freeze([linked, loose])});
      const legacy = Object.freeze({...loose, id:'LEGACY', vendorId:'V', amount:2700});
      const updated = Object.freeze({...state, projectCosts:Object.freeze([...state.projectCosts, next, legacy])});
      const broken = Object.freeze({...updated,
        projectCosts:Object.freeze([Object.freeze({...linked,payableId:''}), loose, next, legacy]),
        payables:Object.freeze([Object.freeze({...bill,sourceId:''})])});
      window.KuSheERPStore = Object.freeze({...KuSheERPStore,
        getState:()=>window.disconnected ? broken : window.arrived ? updated : state});
    }""")
    shared['load_forms'](page)


def panel(form, *ids):
    box = form.locator('[data-subcontract-costs]')
    assert box.is_visible()
    rows = box.locator('[data-cost-match-id]:visible')
    found = rows.evaluate_all('els => els.map(el => el.dataset.costMatchId)')
    assert sorted(found) == sorted(ids), (ids, found, box.inner_text())
    assert box.evaluate("""el => {
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.left >= -1 && rect.right <= innerWidth + 1 &&
        [el, el.closest('.erp-detail-body'), el.closest('form')].every(
          node => node.scrollWidth <= node.clientWidth + 2);
    }""")
    if not ids:
        assert all(word in box.inner_text() for word in ('不會自動', '成本'))
    labels = {'SYNC': ('已同步', '1800', '粉刷'), 'SOLO': ('未同步', '1800', '<em>補漆</em>'),
              'NEW': ('未同步', '2300', '追加工項')}
    for key in ids:
        row = box.locator(f'[data-cost-match-id="{key}"]')
        text = row.inner_text().replace(',', '')
        assert all(part in text for part in labels[key]), text
        if key == 'SOLO':
            assert row.locator('em').count() == 0


def check(browser, markup, mobile):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors, requests, prompts = [], [], []
    accept = False

    def respond(dialog):
        prompts.append((dialog.type, dialog.message))
        dialog.accept() if accept else dialog.dismiss()

    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile, has_touch=mobile,
                             offline=True, service_workers='block', reduced_motion='reduce',
                             locale='zh-TW', timezone_id='Asia/Taipei') as context:
        context.route('**/*', lambda route: route.abort())
        context.on('request', lambda request: requests.append(request.url))
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', respond)
        page.set_default_timeout(5000)
        load(page, markup)

        def submit(form, method, confirm=True, both=False, arrived=False):
            nonlocal accept
            data = 'f => Array.from(new FormData(f))'
            before = form.evaluate(data)
            initial = page.evaluate('JSON.stringify(KuSheERPStore.getState())')
            assert form.evaluate('f => f.checkValidity()') and not page.evaluate('calls.length')
            button = form.locator('button[type="submit"]')
            if confirm:
                accept = False
                button.click()
                assert len(prompts) == 1 and prompts[0][0] == 'confirm' and '成本' in prompts[0][1], prompts
                if both:
                    assert all(word in prompts[0][1] for word in ('AP-SYN', '已付', '未付')), prompts
                if arrived:
                    panel(form, 'NEW')
                assert not page.evaluate('calls.length') and button.is_enabled() and form.evaluate(data) == before
            accept = True
            button.click()
            assert len(prompts) == (2 if confirm else 0) and (not prompts or prompts[0] == prompts[1]), prompts
            prompts.clear()
            calls = page.evaluate('calls.splice(0)')
            assert len(calls) == 1 and calls[0]['method'] == method, calls
            assert page.evaluate('toasts.splice(0)') == ['SYNTHETIC-STOP'] and button.is_enabled()
            assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == initial
            form.locator('[data-close-detail]').first.click()
            return calls[0]['args']

        page.evaluate("showRoute('payables')")
        form = page.locator('#newPayableForm')
        for project in ('P', 'Q'):
            page.evaluate('KushePayables.openNewPayable()')
            draft = dict(date='2026-12-02', vendorId='V', projectId=project, category='外包／協力廠商',
                         amount='1800', item='粉刷', note='保留應付草稿')
            fill(form, **draft)
            panel(form, *(['SYNC', 'SOLO'] if project == 'P' else []))
            args = submit(form, 'savePayable', both=project == 'P')
            assert draft.items() <= args[0].items()

        page.evaluate("showRoute('projects')")
        form = page.locator('#projectCostForm')
        for sync in (False, True):
            page.evaluate("KusheProjects.openCostForm('P')")
            draft = dict(date='2026-12-02', vendor='V', category='外包', amount='1800',
                         description='粉刷', createPayable=sync, note='保留成本草稿')
            fill(form, **draft)
            panel(form, 'SYNC', 'SOLO')
            fill(form, category='運費')
            assert not form.locator('[data-subcontract-costs]:visible').count()
            fill(form, category='外包')
            panel(form, 'SYNC', 'SOLO')
            args = submit(form, 'saveProjectCost', both=sync)
            assert draft.items() <= args[0].items() and args[0]['project'] == 'P' and args[1] == ''

        # A newly arrived cost must be caught even without a form change event.
        page.evaluate("KusheProjects.openCostForm('P')")
        fill(form, **{**draft, 'amount': '2300', 'createPayable': False})
        assert not form.locator('[data-cost-match-id]:visible').count()
        page.evaluate("window.arrived = true")
        args = submit(form, 'saveProjectCost', arrived=True)
        assert args[0]['amount'] == '2300' and not args[0]['createPayable']

        page.evaluate("KusheProjects.openCostForm('P','NEW')")
        fill(form, note='編輯原筆並同步', createPayable=True)
        assert not form.locator('[data-cost-match-id]:visible').count()
        args = submit(form, 'saveProjectCost', confirm=False)
        assert args[1] == 'NEW' and args[0]['createPayable']

        def blocked(reason):
            before = form.evaluate('f => Array.from(new FormData(f))')
            assert form.evaluate('f => f.checkValidity()')
            form.locator('button[type="submit"]').click()
            issue = form.locator('[data-subcontract-issue][role="alert"]')
            assert issue.is_visible() and reason in issue.inner_text()
            assert issue.evaluate('el => el === document.activeElement')
            assert form.evaluate('f => Array.from(new FormData(f))') == before
            assert not prompts and not page.evaluate('calls.length || toasts.length')

        # A changed face value must not hide a link lost after opening the form.
        page.evaluate("KusheProjects.openCostForm('P','SYNC')")
        fill(form, amount='1700', createPayable=True)
        assert not form.locator('[data-subcontract-issue]').count()
        page.evaluate('window.disconnected = true')
        blocked('一一對應')
        fill(form, category='運費', createPayable=False)
        blocked('一一對應')
        form.locator('[data-close-detail]').first.click()
        page.evaluate('window.disconnected = false')

        page.evaluate("KusheProjects.openCostForm('P','LEGACY')")
        fill(form, vendor='W', createPayable=True)
        blocked('廠商編號')
        fill(form, vendor='V')
        assert not form.locator('[data-subcontract-issue]').count()
        args = submit(form, 'saveProjectCost', confirm=False)
        assert args[1] == 'LEGACY' and args[0]['vendor'] == 'V'
        assert not errors and not requests and not page.evaluate('accesses.length'), (errors, requests)
        print('PASS', width, 'manual, linked, standalone, combined dialog, recheck, edit, lost links, aliases, escaping, no writes')


if __name__ == '__main__':
    html = shared['shell']()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            for touch in (False, True):
                check(browser, html, touch)
        finally:
            browser.close()
