"""Exercise real AP and project cost forms offline. All Store writes reject."""
import re
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
JS = ROOT / 'assets/js'


def shell():
    html = (ROOT / 'index.html').read_text(encoding='utf-8')
    assert html.index('assets/js/payables.js') < html.index('assets/js/projects.js')
    assert 'assets/css/subcontract-review.css' in html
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
  window.showRoute = route => {
    document.body.dataset.route = route;
    document.querySelectorAll('.app-view').forEach(view => {
      view.hidden = view.dataset.view !== route;
      view.classList.toggle('is-active', !view.hidden);
    });
  };
  const common = {date:'2026-12-02',vendor:'V',vendorName:'合成廠商',project:'P',
                  projectName:'合成案場',amount:1500,category:'外包'};
  const cost = {...common,id:'COST',description:'合成外包',createPayable:true,payableId:'L'};
  const other = {...cost,id:'EDIT',date:'2026-12-01',description:'合成維修',amount:420,payableId:'E'};
  const payables = [
    {...common,id:'M',payableNo:'AP-PAID',sourceType:'manual-payable',sourceId:'M',
     item:cost.description,category:'外包／協力廠商',paid:1500,status:'已付清'},
    {...common,id:'L',payableNo:'AP-PART',sourceType:'project-cost',sourceId:cost.id,
     item:cost.description,paid:600,status:'部分付款'},
    {...common,id:'E',payableNo:'AP-EDIT',sourceType:'project-cost',sourceId:other.id,
     date:other.date,item:other.description,amount:other.amount,paid:0,status:'未付款'}
  ];
  const payments = payables.filter(row => row.paid).map(row => ({
    id:'P'+row.id,payableId:row.id,date:'2026-12-04',amount:row.paid,actualDebit:row.paid,
    bankId:'BANK',bankAccountId:'BANK',bankTransactionId:'T'+row.id,
    paymentMethod:'銀行轉帳',fee:0,feePayer:'company'
  }));
  const bankTransactions = payments.map(p => ({
    id:p.bankTransactionId,date:p.date,sourceType:'payable_payment',sourceId:p.id,
    bankId:p.bankId,bankAccountId:p.bankId,payableId:p.payableId,amount:p.amount,
    payableAmount:p.amount,actualDebit:p.amount,fee:0,feePayer:'company',
    type:'支出',direction:'out',category:'應付帳款付款',vendor:'V',project:'P'
  }));
  function freeze(value) {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  }
  const data = freeze({
    payables,payments,bankTransactions,invoices:[],projectCosts:[cost,other],
    projects:[{id:'P',name:common.projectName},{id:'Q',name:'另一案場'}],
    vendors:[{id:'V',name:common.vendorName},{id:'W',name:'另一廠商'}],
    banks:[{id:'BANK',name:'合成銀行'}],materials:[],materialUsages:[],inventoryReceipts:[]
  });
  window.calls = [];
  window.toasts = [];
  const reject = method => async (...args) => {
    calls.push({method,args:structuredClone(args)});
    throw new Error('SYNTHETIC-STOP');
  };
  window.KuSheERPStore = Object.freeze({
    inputInvoiceReview:window.KuSheERPStore.inputInvoiceReview,
    subcontractPaymentIssue:window.KuSheERPStore.subcontractPaymentIssue,
    subcontractPaymentSnapshot:window.KuSheERPStore.subcontractPaymentSnapshot,
    getState:()=>data,masterOptions:key=>data[key],num:value=>Number(value)||0,
    savePayable:reject('savePayable'),saveProjectCost:reject('saveProjectCost'),
    addPayablePayment:reject('addPayablePayment'),updatePayablePayment:reject('updatePayablePayment')
  });
  window.KusheKpi = {register(){}};
  window.KushePhase1 = {toast:message=>toasts.push(message)};
  return JSON.stringify(data);
}"""


def load_forms(page):
    # Expose the existing modal openers in this isolated copy only.
    for name, export, methods in [
        ('payables', 'window.KushePayables = {', 'openNewPayable,openPayment,openEditPayment,'),
        ('projects', 'window.KusheProjects={', 'openCostForm,'),
    ]:
        source = (JS / f'{name}.js').read_text(encoding='utf-8')
        assert source.count(export) == 1
        page.add_script_tag(content=source.replace(export, export + methods))


def fill(form, **values):
    form.evaluate("""(form, values) => {
      for (const [name,value] of Object.entries(values)) {
        const field = form.elements.namedItem(name);
        if (field.type === 'checkbox') field.checked = value;
        else field.value = value;
        for (const type of ['input','change']) field.dispatchEvent(new Event(type,{bubbles:true}));
      }
    }""", values)


def matches(form, *ids):
    panel = form.locator('[data-subcontract-review]')
    assert panel.count() == 1
    rows = panel.locator('[data-match-id]:visible')
    found = rows.evaluate_all('els => els.map(el => el.dataset.matchId)')
    assert sorted(found) == sorted(ids), (ids, found, form.inner_text())
    if not ids:
        assert panel.is_hidden()
        return
    assert '外包' in panel.inner_text() and '核對' in panel.inner_text()
    assert panel.evaluate('el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 2')
    expected = {'M': ('AP-PAID', 1500, 0), 'L': ('AP-PART', 600, 900)}
    for key in ids:
        number, paid, remaining = expected[key]
        text = panel.locator(f'[data-match-id="{key}"]').inner_text().replace(',', '')
        assert number in text and not re.search('NaN|undefined|Infinity', text), text
        assert ('已付清' if not remaining else '部分付款') in text, text
        for label, amount in [('原額', 1500), ('已付', paid), ('未付', remaining)]:
            assert re.search(rf'{label}\D*{amount}(?!\d)', text), text


def check(browser, html, mobile):
    width, height = (390, 844) if mobile else (1440, 1000)
    errors, requests, prompts = [], [], []
    accept = False

    def respond(dialog):
        prompts.append((dialog.type, dialog.message))
        if accept:
            dialog.accept()
        else:
            dialog.dismiss()

    with browser.new_context(viewport={'width': width, 'height': height}, is_mobile=mobile, has_touch=mobile,
                             offline=True, service_workers='block', reduced_motion='reduce',
                             locale='zh-TW', timezone_id='Asia/Taipei') as context:
        context.route('**/*', lambda route: route.abort())
        context.on('request', lambda request: requests.append(request.url))
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('dialog', respond)
        page.set_default_timeout(5000)
        page.set_content(html)
        page.add_script_tag(path=JS / 'erp-store.js')
        initial = page.evaluate(FIXTURE)
        load_forms(page)

        def submit(form, method, *ids, cost_only=False):
            nonlocal accept
            matches(form, *ids)
            before = form.evaluate('f => Array.from(new FormData(f))')
            assert form.evaluate('f => f.checkValidity()'), before
            button = form.locator('button[type="submit"]')
            assert not page.evaluate('calls.length') and not prompts
            if ids or cost_only:
                accept = False
                button.click()
                assert len(prompts) == 1 and prompts[0][0] == 'confirm', prompts
                expected = ('外包', '核對', 'AP-PAID', '已付', '未付') if ids else ('外包', '核對', '成本')
                assert all(s in prompts[0][1] for s in expected), prompts
                assert not page.evaluate('calls.length') and button.is_enabled()
                assert form.evaluate('f => Array.from(new FormData(f))') == before
                panel = '[data-subcontract-review]' if ids else '[data-subcontract-costs]'
                assert form.locator(panel).evaluate('el => el === document.activeElement')
                matches(form, *ids)
            accept = True
            button.click()
            assert len(prompts) == (2 if ids or cost_only else 0), prompts
            assert not prompts or prompts[0] == prompts[1]
            calls = page.evaluate('calls.splice(0)')
            assert len(calls) == 1 and calls[0]['method'] == method, calls
            assert page.evaluate("toasts.splice(0)") == ['SYNTHETIC-STOP'] and button.is_enabled()
            assert page.evaluate('JSON.stringify(KuSheERPStore.getState())') == initial
            prompts.clear()
            form.locator('[data-close-detail]').first.click()
            assert form.count() == 0
            return calls[0]['args']

        page.evaluate("showRoute('payables')")
        values = dict(date='2026-12-02', vendorId='V', projectId='P', category='外包／協力廠商',
                      item='合成外包', amount='1500', note='保留這筆草稿')
        for change in [{}, {'projectId': 'Q'}, {'category': '材料採購'}]:
            page.evaluate('KushePayables.openNewPayable()')
            form = page.locator('#newPayableForm')
            fill(form, **values)
            matches(form, 'M', 'L')
            fill(form, vendorId='W')
            matches(form)
            fill(form, vendorId='V', item='另一項外包')
            matches(form, 'M', 'L')
            draft = {**values, **change}
            fill(form, **draft)
            args = submit(form, 'savePayable', *([] if change else ['M', 'L']), cost_only=change.get('projectId') == 'Q')
            assert draft.items() <= args[0].items(), args

        # Cross-check against the original AP date and face value, excluding the current AP.
        for edit in (False, True):
            if edit:
                page.evaluate("KushePayables.openEditPayment('PL')")
                form = page.locator('#editPayablePaymentForm')
            else:
                page.evaluate("KushePayables.openPayment('L')")
                form = page.locator('#payablePaymentForm')
            draft = dict(bankId='BANK', date='2026-12-09', amount='500' if edit else '450',
                         fee='15', feePayer='company', note='保留這筆付款')
            fill(form, **draft)
            assert 'AP-PART' in form.locator('[data-subcontract-review]').inner_text()
            args = submit(form, 'updatePayablePayment' if edit else 'addPayablePayment', 'M')
            assert 'COST' in args[-1]['expectedSubcontractSource']
            if edit:
                assert args[0] == 'PL' and draft.items() <= args[1].items(), args
            else:
                assert args[0]['payableId'] == 'L' and args[0]['idempotencyKey']
                assert draft.items() <= args[0].items(), args

        page.evaluate("showRoute('projects')")
        form = page.locator('#projectCostForm')
        for create in (True, False):
            page.evaluate("KusheProjects.openCostForm('P')")
            draft = dict(date=values['date'], vendor='V', category='外包', description=values['item'],
                         amount='1500', createPayable=create, note='保留這筆成本')
            fill(form, **draft)
            args = submit(form, 'saveProjectCost', *(['M', 'L'] if create else []), cost_only=not create)
            assert args[0]['project'] == 'P' and draft.items() <= args[0].items() and args[1] == '', args
        page.evaluate("KusheProjects.openCostForm('P','EDIT')")
        form = page.locator('#projectCostForm')
        fill(form, note='編輯原成本')
        args = submit(form, 'saveProjectCost')
        assert args[1] == 'EDIT' and args[0]['createPayable'] and args[0]['note'] == '編輯原成本', args
        assert not errors and not requests, (errors, requests)
        print('PASS', width, 'subcontract AP, cost, pay, edit, exclusions, cancellation, one call, no writes')


if __name__ == '__main__':
    markup = shell()
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        try:
            for touch in (False, True):
                check(browser, markup, touch)
        finally:
            browser.close()
