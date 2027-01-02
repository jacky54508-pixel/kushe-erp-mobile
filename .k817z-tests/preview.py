"""Self-contained demo. Only the isolated fixture's controls call this calculator."""
import hashlib
import json
import os
from pathlib import Path
import re
import runpy

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DEMO = r"""
window.previewReceipt = model => {
  const dialog = document.querySelector('#trial');
  const input = dialog.querySelector('input'), due = model.outstanding;
  const money = n => '$' + n.toLocaleString('en-US');
  document.querySelector('#trial-doc').textContent = model.projectName + ' · ' + model.sourceNo;
  document.querySelector('#trial-due').textContent = money(due);
  input.max = input.value = String(due);
  input.oninput = () => {
    document.querySelector('#trial-result').textContent = input.checkValidity()
      ? '試算後本期未收　' + money(due - input.valueAsNumber)
      : '請輸入 1 至 ' + money(due) + ' 的整數金額';
  };
  input.oninput();
  document.querySelector('#trial-close').onclick = () => dialog.close();
  dialog.showModal();
  input.select();
};

"""


# Supply the same native filter controls as billing.js without a store. The
# preview and the actual list render share all sorting and retention handling.
FIXTURE = r"""
  let view = 'outstanding', query = '';
  window.KusheReceivables = {render: () => renderList()};
  function filters() {
    const kpis = document.createElement('section');
    kpis.className = 'receivable-kpis';
    for (const [key, field, title] of [['open','outstanding','本期未收'], ['retention','retentionOutstanding','保留款待收']]) {
      const card = document.createElement('article');
      card.dataset.kpi = 'ar.' + key;
      const amount = document.createElement('strong');
      amount.textContent = ui.money(models.reduce((n, m) => n + m[field], 0));
      card.append(title + ' ', amount);
      kpis.append(card);
    }
    const bar = document.createElement('section');
    bar.className = 'commission-filters';
    const tabs = document.createElement('div');
    tabs.className = 'receivable-view-switch';
    for (const [key, label] of [['outstanding','待收'], ['settled','已結清'], ['all','全部']]) {
      const item = document.createElement('button');
      item.type = 'button';
      item.dataset.receivableView = key;
      item.classList.toggle('is-active', view === key);
      item.setAttribute('aria-pressed', String(view === key));
      item.textContent = label;
      item.onclick = () => {if (view !== key) {view = key; renderList()}};
      tabs.append(item);
    }
    const search = document.createElement('input');
    search.type = 'search';
    search.id = 'receivableQuery';
    search.placeholder = '搜尋案場、客戶或單號';
    search.setAttribute('aria-label', search.placeholder);
    search.value = query;
    search.oninput = event => {
      if (event.isComposing) return;
      const pos = search.selectionStart;
      query = search.value;
      renderList();
      const next = document.getElementById('receivableQuery');
      next.focus({preventScroll:true});
      next.setSelectionRange(pos,pos);
    };
    bar.append(tabs, search);
    root.prepend(kpis, bar);
  }
  function include(model) {
    const open = model.outstanding > 0 || model.retentionOutstanding > 0;
    if (view === 'outstanding' && !open || view === 'settled' && open) return false;
    return [model.projectName, model.customerName, model.sourceNo]
      .some(s => s.toLowerCase().includes(query.trim().toLowerCase()));
  }
"""

def build():
    test = runpy.run_path(str(ROOT / '.k817z-tests/browser.py'))
    source = (ROOT / 'index.html').read_text()
    paths = re.findall(r'<link rel="stylesheet" href="(assets/css/[^"?]+)', source)
    css = [f for f in paths if Path(f).name.startswith(('receivable-', 'receivables-compact',
           'layout-finance-k39', 'enterprise-modules-k35')) and 'cheques' not in f]
    js = [f for f in re.findall(r'<script src="(assets/js/receivable-[\w-]+\.js)', source) if 'cheques' not in f]
    assert len(css) == 10 and len(js) == 5
    styles = '\n'.join((ROOT / f).read_text() for f in css)
    scripts = '\n'.join((ROOT / f).read_text() for f in js)
    fixture = test['SETUP']
    # Include only the list. No navigation, store, login, or mock merged document.
    setup = ('rows => {\n' + fixture[fixture.index('  const root = '):fixture.index('    if (!filter) {')]
             + fixture[fixture.index('    KusheReceivableList.mount('):])
    setup = setup.replace('  window.renderList =', FIXTURE + '  window.renderList =')
    setup = setup.replace('    const table =', '    filters();\n    const table =')
    setup = setup.replace('      visible.set(model.id,model);', '      if (include(model)) visible.set(model.id,model); else continue;')
    setup = setup.replace('    KusheReceivableList.mount(root,visible,ui);', '''    KusheReceivableList.mount(root,visible,ui);
    if (!visible.size) root.querySelector('.billing-list-panel').textContent = '沒有符合條件的單據。';''')
    scripts += '\n(' + setup + ')(' + json.dumps(test['ROWS'], ensure_ascii=False) + ');\n' + DEMO
    assert not re.search(r'fetch\(|XMLHttpRequest|indexedDB|localStorage|sessionStorage|supabase|</script>|\.setItem\(|window\.open\(|WebSocket|https?:|navigator\.|document\.cookie', scripts, re.I)
    assert not re.search(r'@import|url\s*\(|</style>', styles, re.I)
    return """<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; connect-src 'none'">
<title>應收帳款｜收款試用｜酷舍 ERP</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#f1f5f9;color:#153650;font:16px/1.5 system-ui,"Microsoft JhengHei",sans-serif}
.page-frame{height:100vh;height:100dvh;overflow-y:auto;overscroll-behavior:contain}
.preview-bar{background:#112b42;color:white;padding:14px 0;border-bottom:3px solid #4388b4}
.wrap{width:min(calc(100% - 32px),1168px);margin-inline:auto}
.preview-bar .wrap{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
.preview-bar b{font-size:17px;letter-spacing:.03em}
.preview-bar span{font-size:13px;color:#c5e4f4}
.preview-intro{padding:22px 0 16px}
.preview-intro h1{font-size:24px;margin:0 0 6px;line-height:1.4}
.preview-intro p{font-size:15px;margin:0;color:#425b71}
#receivablesApp .billing-list-panel{border-radius:10px;background:white;box-shadow:0 1px 4px #1736500c;border:1px solid #d4e0ec;padding:0;margin:0;overflow:clip}
#receivablesApp .ar-record-body > .ar-desktop:has(.receivable-actions-cell),#receivablesApp .ar-record-body > .ar-mobile{display:none}
#appShell #receivablesApp .commission-filters{display:flex;align-items:center;flex-wrap:wrap;gap:8px 18px;justify-content:space-between;margin:0 0 12px}
#appShell #receivablesApp .ar-overview{display:none}
.receivable-view-switch{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.receivable-view-switch button{font:600 .9rem/1.35 system-ui;min-height:44px;border:0;border-bottom:3px solid transparent;background:transparent;color:#516a82;cursor:pointer}
.receivable-view-switch button.is-active{border-bottom-color:currentColor;color:#005ac6}
#receivableQuery{min-width:0;max-width:100%;width:280px;border:1px solid #cedce7;padding:10px 12px;border-radius:8px;font-size:16px}
@media(max-width:620px){#receivableQuery{width:100%}}
#trial{width:min(380px,92vw);border:none;border-radius:16px;padding:24px;color:#133752;box-shadow:0 16px 64px #142c4640}
#trial::backdrop{background:#09294470}#trial h2{font-size:22px;margin:4px 0}#trial span,#trial-doc{color:#52718b;font-size:14px}
#trial p{margin:8px 0 18px}#trial label{display:block;font-size:14px;margin-bottom:5px}
#trial input,#trial button{width:100%;min-height:46px;border:1px solid #a0bbd0;border-radius:8px;padding:8px 12px;font-size:17px}
#trial button{background:#125f9f;color:white;cursor:pointer;border:0;font-weight:600}#trial-result{font-size:15px;color:#0e6b5b}
.preview-note{font-size:13px;color:#526b80;margin:16px 0 30px}
@media(max-width:620px){.wrap{width:calc(100% - 24px)}.preview-intro h1{font-size:21px}.preview-intro p{font-size:14px}.preview-intro{padding:14px 0}}
</style>
<style>"""+styles+"""</style></head>
<body data-route="receivables">
<div id="appShell"><div class="page-frame">
<header class="preview-bar"><div class="wrap"><b>酷舍 ERP</b><span>離線試用　／　虛構資料</span></div></header>
<main class="app-view commissions-view is-active wrap" id="receivablesView" data-view="receivables">
<div class="preview-intro"><h1>應收帳款</h1>
<p>直接點「收款」試算金額。若有多張請款單，先選要收的那一張。</p></div>
<div id="receivablesApp" aria-live="polite"></div>
<noscript>請下載後用瀏覽器開啟，並允許此離線頁面執行 JavaScript。</noscript>
<p class="preview-note">點案場可切換明細，點單號可看請款金額。此頁只做試算，不會儲存或連線到正式系統。</p>
</main></div></div>
<dialog id="trial" aria-labelledby="trial-title">
<span>虛構資料　／　僅供試算</span>
<h2 id="trial-title">收款</h2>
<p id="trial-doc"></p>
<p>本期未收　<b id="trial-due"></b></p>
<label for="trial-amount">本次收款金額（元）</label>
<input id="trial-amount" inputmode="numeric" type="number" required min="1" step="1">
<p id="trial-result" aria-live="polite"></p>
<button id="trial-close" type="button">關閉試算</button>
</dialog>
<script>"""+scripts+"""</script></body></html>"""


if __name__ == '__main__':
    output = os.getenv('K817Z_SCREENSHOTS')
    if output:
        Path(output).mkdir(parents=True, exist_ok=True)
    markup = build()
    print('Demo SHA256', hashlib.sha256(markup.encode()).hexdigest(), flush=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
        for width in [390, 1440]:
            with browser.new_context(offline=True, viewport={'width':width,'height':900},
                                     has_touch=width==390, service_workers='block') as ctx:
                page = ctx.new_page()
                errors = []
                page.on('request', lambda r: errors.append(r.url))
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.set_default_timeout(5000)
                page.set_content(markup)
                page.evaluate('() => document.fonts.ready.then(() => true)')
                listing = page.locator('.ar-list')
                rows = listing.locator(':scope > details')
                assert rows.count() == 5 and not listing.locator('details[open]').count()
                assert page.locator('.ar-glance-due strong').inner_text() == '$706,600'
                assert page.locator('.ar-glance-held strong').inner_text() == '$12,000'
                assert rows.first.locator(':scope > summary').inner_text().find('$314,000') >= 0
                assert rows.locator(':scope > summary .ar-collect-slot button:visible').count() == 5
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
                assert listing.evaluate('e=>e.scrollWidth <= e.clientWidth + 1')
                if output:
                    page.screenshot(path=Path(output) / f'overview-{width}.png', animations='disabled')
                page.locator('.ar-sort').click()
                assert '$20,000' in rows.first.locator(':scope > summary').inner_text()
                page.locator('.ar-sort').click()
                page.locator('[data-ar-held]').click()
                assert rows.count() == 1 and '$12,000' in rows.first.locator(':scope > summary').inner_text()
                assert not listing.locator('.ar-quick-receive, .ar-choose-bill').count()
                page.locator('[data-receivable-view="settled"]').click()
                assert rows.count() == 2 and not listing.locator('.ar-quick-receive').count()
                page.locator('[data-receivable-view="all"]').click()
                assert rows.count() == 6
                page.locator('#receivableQuery').fill('B20261223')
                assert rows.count() == 1
                assert page.locator('.ar-glance-due strong').inner_text() == '$706,600'
                page.locator('#receivableQuery').fill('')
                page.locator('.ar-glance-held').click()
                assert rows.count() == 1
                page.locator('[data-receivable-view="outstanding"]').click()
                assert rows.count() == 5
                rows.first.locator(':scope > summary .ar-choose-bill').click()
                trigger = page.locator('[data-ar-record="ar:A2"] .ar-quick-receive')
                trigger.tap() if width == 390 else trigger.click()
                assert '20261223' in page.locator('#trial-doc').inner_text()
                assert page.locator('#trial-amount').input_value() == '128000'
                page.locator('#trial-amount').fill('28000')
                assert '$100,000' in page.locator('#trial-result').inner_text()
                page.locator('#trial-amount').fill('128001')
                assert not page.locator('#trial-amount').evaluate('e=>e.checkValidity()')
                page.locator('#trial-close').click()
                assert not page.locator('dialog').is_visible()
                assert page.locator('[data-ar-record="ar:A2"] .ar-open-amount strong').inner_text() == '$128,000'
                assert not errors, errors
                print('PASS offline demo', width)
        browser.close()
