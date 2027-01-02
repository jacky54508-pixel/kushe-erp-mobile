"""Exercise the real AR presentation stack with synthetic, immutable renderer inputs."""
import argparse
import os
import re
import runpy
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
shell = runpy.run_path(str(ROOT / '.k816c-tests/browser.py'))['shell']
isolate = runpy.run_path(str(ROOT / '.k816m-tests/browser.py'))['ISOLATE']

# id, project, customer, project title, billing date, gross, cleared, retention
ROWS = [
    ['A1', 'A', '澄禾建設', '晴川一邸 A 區', '2027-01-02', 186000, 0, 0],
    ['B1', 'B', '原森工程', '日光之森', '2027-01-01', 112000, 0, 0],
    ['S', 'S', '朗青設計', '青田寓所', '2026-12-29', 48500, 0, 0],
    ['A2', 'A', '澄禾建設', '晴川一邸 A 區', '2026-12-23', 240000, 100000, 12000],
    ['D', 'D', '沐澤營造', '沐澤商辦大樓', '2026-12-18', 210000, 210000, 0],
    ['A3', 'A', '澄禾建設', '晴川一邸 A 區', '2026-12-09', 72000, 72000, 0],
    ['B2', 'B', '原森工程', '日光之森', '2026-12-03', 86500, 0, 0],
    ['E', 'E', '澄禾建設', '晴川一邸 B 區', '2026-11-27', 125600, 0, 0],
    ['F', 'F', '朗青設計', '光影藝廊', '2026-11-13', 32000, 12000, 0],
]

# Recreate only the pre-mount desktop/mobile sources and read callbacks supplied
# by billing.js. Never load a store, the application bootstrap, or any writer.
SETUP = r"""rows => {
  document.querySelector('#loginView').hidden = true;
  document.querySelector('#appShell').hidden = false;
  document.body.dataset.route = 'receivables';
  for (const view of document.querySelectorAll('.app-view')) {
    view.hidden = view.dataset.view !== 'receivables';
    view.classList.toggle('is-active', !view.hidden);
  }
  document.querySelectorAll('.nav-item').forEach(item =>
    item.classList.toggle('active', item.dataset.module === 'receivables'));
  document.querySelector('#welcomeTitle').textContent = '應收帳款';
  document.querySelector('.welcome p').textContent = '介面預覽 · 虛構資料';
  document.querySelector('#todayLabel').textContent = '2027 年 1 月';
  document.querySelector('#dashboardMonth').innerHTML = '<option>2027 年 1 月</option>';
  KusheIcons.render(document);
  const root = document.querySelector('#receivablesApp');
  function freeze(value) {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  }
  window.models = freeze(rows.map(([id,project,customerName,projectName,billingDate,gross,received,retention]) => ({
    id, projectName, customerName, billingDate, sourceNo:'B'+billingDate.replaceAll('-','')+'-001',
    received, retention, retentionOutstanding:retention, outstanding:gross-received-retention,
    statusText:received === gross ? '本期已沖銷' : received ? '部分收款' : '本期未收',
    detail:{resolved:true,groups:[]},
    row:{id,customer:customerName,project,billingGross:gross,amount:gross-retention,received,
      retention,retentionReceived:0,retentionOutstanding:retention,invoiceStatus:'no_invoice',
      financial:{valid:true,history:[]}}
  })));
  window.reads = [];
  window.collections = [];
  function action(parent, model, phone) {
    const slot = document.createElement('div'), button = document.createElement('button');
    slot.className = 'receivable-action-primary-row';
    button.className = 'receivable-action-collect';
    button.type = 'button';
    button.disabled = model.outstanding <= 0;
    if (!phone) button.dataset.receive = model.id;
    button.textContent = button.disabled ? '本期已收清' : '收款';
    button.onclick = event => {
      event.stopPropagation();
      collections.push([model.id, phone, model.outstanding]);
      window.previewReceipt?.(model);
    };
    slot.append(button);
    parent.append(slot);
  }
  const ui = {money:x=>'$'+x.toLocaleString('en-US'), invoiceLabel:()=> '免開發票',
    toggleReceivableDetail:(id,show)=>{if (show) reads.push(id)}};
  window.renderList = (filter='') => {
    root.innerHTML = '<section class="commission-panel billing-list-panel">' +
      '<div class="commission-table-wrap"><table class="commission-table receivable-table">' +
      '<thead><tr><th>請款單號</th></tr></thead><tbody></tbody></table></div>' +
      '<div class="mobile-receivables"></div></section>';
    const table = root.querySelector('tbody'), cards = root.querySelector('.mobile-receivables');
    const visible = new Map();
    for (const model of models) {
      if (filter && !filter.split(',').includes(model.row.project)) continue;
      visible.set(model.id,model);
      const row = table.insertRow(), card = document.createElement('article');
      row.dataset.expandReceivable = card.dataset.mobileReceivable = model.id;
      const cell = row.insertCell();
      cell.className = 'receivable-actions-cell';
      action(cell, model, false);
      action(card, model, true);
      cards.append(card);
    }
    if (!filter) {
      const row = table.insertRow(), card = document.createElement('article');
      row.dataset.bgGroup = card.dataset.bgGroup = 'M';
      card.dataset.billingAmount = '$65,000';
      card.innerHTML = '<h3>湖畔園邸</h3><span class="bg-caption">森川營造</span>' +
        '<div class="bg-amount"><strong>$65,000</strong></div><span class="bg-state">本期未收</span>';
      const source = {...models[2], id:'M1', customerName:'森川營造', projectName:'湖畔園邸',
        sourceNo:'B20261108-001', billingDate:'2026-11-08', outstanding:65000,
        row:{...models[2].row, id:'M1', project:'M', customer:'森川營造', billingGross:65000, amount:65000}};
      visible.set(source.id, source);
      for (const [host, phone] of [[row.insertCell(),false],[card,true]]) {
        const toggle = document.createElement('button'), original = document.createElement('div');
        toggle.dataset.bgExpand = '';
        toggle.setAttribute('aria-expanded','false');
        toggle.textContent = '查看原單';
        original.dataset[phone ? 'mobileReceivable' : 'expandReceivable'] = source.id;
        original.hidden = true;
        original.innerHTML = '<details class="bg-source-account-menu"><summary>收款／紀錄</summary></details>';
        action(original.firstElementChild, source, phone);
        toggle.onclick = () => {
          original.hidden = !original.hidden;
          toggle.setAttribute('aria-expanded', String(!original.hidden));
        };
        host.append(toggle, original);
      }
      cards.append(card);
    }
    KusheReceivableList.mount(root,visible,ui);
  };
  renderList();
}"""


def verify(page, mobile, output):
    listing = page.locator('#receivablesApp .ar-list')
    groups = listing.locator(':scope > .ar-k343-project-group')
    a, b = groups.nth(0), groups.nth(1)
    child = a.locator('[data-ar-record="ar:A1"]')
    single = listing.locator(':scope > [data-ar-record="ar:S"]')
    merged = listing.locator(':scope > [data-ar-record="group:M"]')
    opened = listing.locator(':scope > details[open]')

    def settle():
        # Native <details> dispatches coalesced toggle events asynchronously.
        page.evaluate('() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())))')

    def check(target):
        settle()
        assert opened.count() == int(target is not None), opened.all_text_contents()
        if target is not None:
            assert target.evaluate('e=>e.open')

    def activate(item, key=None):
        summary = item.locator(':scope > summary')
        summary.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
        if key:
            summary.press(key)
        elif mobile:
            summary.tap()
        else:
            summary.click()
        settle()

    check(None)
    assert groups.count() == 2 and listing.locator('.ar-record').count() == len(ROWS) + 1, listing.inner_text()
    assert a.locator('[data-ar-month]').evaluate_all(
        'els=>els.map(e=>e.dataset.arMonth)') == ['2027-01', '2026-12']
    assert a.locator('.ar-k343-project-amount strong').all_text_contents() == ['$498,000', '$314,000']
    assert a.locator('.ar-k343-project-status .ar-k3444-retention-chip').count() == 1
    def press_button(button):
        if mobile:
            button.tap()
        else:
            button.click()
        settle()

    # Only the top-level project/document order changes. A merged document
    # appears once and settled accounts stay available in this unfiltered fixture.
    order = listing.locator(':scope > details > summary').locator('.ar-open-amount strong, .ar-k343-project-amount.is-open strong')
    expected = ['$314,000', '$198,500', '$125,600', '$65,000', '$48,500', '$20,000', '$0']
    assert order.all_text_contents() == expected
    press_button(listing.locator('.ar-sort'))
    assert order.all_text_contents() == expected[::-1]
    press_button(listing.locator('.ar-sort'))
    assert order.all_text_contents() == expected
    assert not page.evaluate('collections.length')
    assert listing.locator('[data-ar-record="ar:D"] .ar-quick-receive').count() == 0
    assert a.locator('[data-ar-record="ar:A3"] .ar-quick-receive').count() == 0
    press_button(a.locator(':scope > summary .ar-choose-bill'))
    assert not page.evaluate('collections.length')
    check(a)
    assert child.locator(':scope > summary').is_visible()
    assert a.locator('.ar-doc-month').all_text_contents() == ['2027/01', '2026/12', '2026/12']
    assert child.locator('.ar-same-project .ar-reference').inner_text() == 'B20270102-001'
    assert listing.locator('.ar-list-heading .ar-k3442-info').count() == 1
    assert listing.locator('.ar-k3442-info').count() == 1
    assert listing.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    if mobile:
        assert child.locator(':scope > summary').bounding_box()['height'] < 100
    else:
        assert child.locator(':scope > summary').bounding_box()['height'] <= 55
    top = a.locator('.ar-k343-project-amount.is-open').bounding_box()
    doc = child.locator('.ar-open-amount').first.bounding_box()
    assert abs(top['x'] + top['width'] - doc['x'] - doc['width']) <= 1
    assert abs(child.locator('.ar-quick-receive').bounding_box()['x'] -
               single.locator('.ar-quick-receive').bounding_box()['x']) <= 1
    assert not child.locator(':scope > summary .ar-money').first.is_visible()
    assert a.locator('.ar-project-gross').is_visible()
    if output:
        page.evaluate("""() => {
          document.querySelector('.page-frame').scrollTop=0;
          window.scrollTo(0,0);
        }""")
        page.mouse.move(0, 0)
        if mobile:
            page.wait_for_timeout(400)  # Let the browser's native tap highlight fade.
        page.screenshot(path=output / ('mobile.png' if mobile else 'desktop.png'), animations='disabled')

    press_button(child.locator('button.ar-quick-receive'))
    check(a)
    assert not child.evaluate('e=>e.open')
    a.locator('[data-ar-record="ar:A2"] button.ar-quick-receive').press('Enter')
    check(a)
    assert page.evaluate('collections') == [['A1',mobile,186000],['A2',mobile,128000]]
    info = listing.locator('.ar-k3442-info')
    activate(info)
    assert info.locator('p').is_visible()
    check(a)
    activate(info)
    activate(child)
    check(a)
    assert child.locator('.ar-k342-hero').is_visible() and page.evaluate("reads.includes('A1')")
    nested = child.locator('.ar-k342-invoice-facts')
    activate(nested)
    check(a)
    assert nested.evaluate('e=>e.open') and child.evaluate('e=>e.open')
    other = a.locator('[data-ar-record="ar:A2"]')
    activate(other)
    check(a)
    assert child.evaluate('e=>e.open') and other.evaluate('e=>e.open')
    page.evaluate('renderList();renderList()')
    check(a)
    assert child.evaluate('e=>e.open') and other.evaluate('e=>e.open')
    for target in (b, single, a):
        activate(target)
        check(target)
        assert not child.evaluate('e=>e.open')
    activate(a)
    check(None)
    press_button(single.locator('.ar-quick-receive'))
    check(None)
    assert page.evaluate('collections.at(-1)') == ['S',mobile,48500]
    single.locator('.receivable-action-collect').evaluate_all('els=>els.forEach(b=>b.disabled=true)')
    press_button(single.locator('.ar-quick-receive'))
    assert page.evaluate('collections.length') == 3
    press_button(merged.locator('.ar-choose-bill'))
    check(merged)
    assert page.evaluate('collections.length') == 3
    pane = '.ar-mobile' if mobile else '.ar-desktop'
    assert merged.locator(pane + ' .bg-source-account-menu').evaluate('e=>e.open')
    activate(b, 'Enter')
    check(b)
    activate(a, 'Space')
    check(a)

    # Rebuild with a subset, then restore all rows. Old selections cannot
    # cause several projects to open together after remounting.
    page.evaluate("renderList('B')")
    settle()
    assert groups.count() == 1 and listing.locator('.ar-record').count() == 2
    check(None)
    activate(groups.first)
    check(groups.first)
    page.evaluate('renderList()')
    check(b)
    activate(single)
    check(single)
    page.evaluate('renderList()')
    check(single)
    page.evaluate("renderList('S,D')")
    check(single)
    standalone = listing.locator(':scope > [data-ar-record="ar:D"]')
    activate(standalone)
    check(standalone)
    # Exercise the JS fallback without native name support.
    listing.evaluate("e=>e.querySelectorAll(':scope > details').forEach(d=>d.removeAttribute('name'))")
    activate(single)
    check(single)
    page.evaluate("renderList('NONE');renderList()")
    check(None)
    assert not re.search(r'NaN|undefined|Infinity', listing.text_content())
    if mobile:
        # Stress a long synthetic amount, document number and project on narrow screens.
        # Change only the rendered text, keeping all source models frozen.
        single.locator('summary .ar-identity strong').first.evaluate(
            "e=>e.textContent='北區商業大樓外牆更新與室內裝修工程第一期'")
        single.locator('summary .ar-reference').first.evaluate(
            "e=>e.textContent='TEST-LONG-DOCUMENT-20270102-000000001'")
        single.locator('summary .ar-open-amount strong').evaluate_all(
            "els=>els.forEach(e=>e.textContent='$123,456,789')")
        for width in (320, 360, 390, 430, 620):
            page.set_viewport_size({'width':width, 'height':844})
            settle()
            assert listing.evaluate('e=>e.scrollWidth<=e.clientWidth+1'), width
            assert single.locator('summary .ar-open-amount strong').evaluate(
                "e=>e.scrollWidth<=e.clientWidth+1"), width
            assert single.locator('.ar-quick-receive').bounding_box()['height'] >= 44
    page.evaluate("""() => {
      const original = models;
      for (const patch of [{gap:{reason:'待核對'}}, {row:{financial:{valid:false}}},
               {row:{financial:{valid:true,settlement:{available:0}}}},
               {outstanding:0,retentionOutstanding:12000,retention:12000}]) {
        window.models = [{...original[2],...patch,row:{...original[2].row,...patch.row}}];
        renderList('S');
        if (document.querySelector('.ar-quick-receive')) throw Error('unexpected collection shortcut');
      }
      window.models = original;
      renderList();
    }""")
    # The original editor reserves pending current-period cheques even when
    # no allowance projection exists. Reservations must not reduce the displayed debt.
    page.evaluate("""() => {
      const original = models, calls = collections.length;
      const bill = original.find(m => m.id === 'A2');
      const paid = original.find(m => m.id === 'D');
      const pending = reservedAmount => ({status:'pending', reservedAmount});
      const held = {...pending(12000), purpose:'retention'};
      const check = (label, source, tickets, expected, settlement) => {
        const row = {...source.row, receivableCheques:tickets,
          financial:settlement ? {valid:true, settlement} : null};
        window.models = [{...source, row}];
        renderList(row.project);
        const record = document.querySelector('[data-ar-record="ar:' + source.id + '"]');
        if (!record || record.querySelectorAll('.ar-quick-receive').length !== Number(expected))
          throw Error(label + ': incorrect receipt shortcut');
        if (record.querySelector('.ar-open-amount strong').textContent !==
            '$' + source.outstanding.toLocaleString('en-US'))
          throw Error(label + ': cheque was counted as a payment');
        if (collections.length !== calls) throw Error(label + ': unexpected receipt action');
      };
      try {
        check('fully reserved', bill, [pending(128000)], false);
        check('combined reservations', bill, [pending(90000), pending(38000)], false);
        check('partially reserved', bill, [pending(90000)], true);
        check('retention only', bill, [held], true);
        check('separate retention', bill, [pending(116000), held], true);
        check('cleared or cancelled', bill, [{status:'cleared', reservedAmount:100000},
          {status:'cancelled', reservedAmount:28000}], true);
        check('already paid', paid, [], false);
        check('projected reservation', bill, [], false, {pendingChequeReserved:128000});
        check('projected available', bill, [pending(90000)], true,
          {available:38000, pendingChequeReserved:90000});
      } finally {
        window.models = original;
        renderList();
      }
    }""")


def run(browser, markup, mobile, output):
    errors = []
    viewport = dict(width=390, height=844) if mobile else dict(width=1440, height=1000)
    with browser.new_context(viewport=viewport, is_mobile=mobile, has_touch=mobile, offline=True,
                             service_workers='block', locale='zh-TW', timezone_id='Asia/Taipei',
                             reduced_motion='reduce') as ctx:
        ctx.route('**/*', lambda route: route.abort())
        ctx.on('request', lambda req: errors.append(req.url))
        page = ctx.new_page()
        page.set_default_timeout(7000)
        page.on('pageerror', lambda err: errors.append(str(err)))
        page.set_content(markup)
        page.evaluate(isolate)
        html = (ROOT / 'index.html').read_text(encoding='utf-8')
        for name in re.findall(r'<script src="assets/js/(lucide\.min|receivable-[\w-]+)\.js', html):
            if name != 'receivable-cheques':
                page.add_script_tag(path=ROOT / 'assets/js' / (name + '.js'))
        page.evaluate(SETUP, ROWS)
        before = page.evaluate('models')
        verify(page, mobile, output)
        assert page.evaluate('models') == before
        assert not page.evaluate('attempts.length') and not errors, errors
        print('PASS', viewport, 'receivable summaries, disclosures, keyboard, remount, offline, no writes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path)
    output = parser.parse_args().output
    if output:
        output.mkdir(parents=True, exist_ok=True)
    markup = shell()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        try:
            for mobile in (False, True):
                run(browser, markup, mobile, output)
        finally:
            browser.close()
