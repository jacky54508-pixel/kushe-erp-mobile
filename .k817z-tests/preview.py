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
document.querySelector('.ar-k343-project-group').open = true;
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
