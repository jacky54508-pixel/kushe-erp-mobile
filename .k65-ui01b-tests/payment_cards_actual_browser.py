#!/usr/bin/env python3
"""K65 payment-card integration: exact candidate CSS/JS, synthetic data, no ERP connections."""
import json
import re
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
INDEX = (ROOT / 'index.html').read_text(encoding='utf-8')
CANDIDATE = (ROOT / 'assets/css/app.css').read_text(encoding='utf-8')
assert 'assets/css/app.css?v=k65-ui01b-payment-cards-20261214' in INDEX
assert '/* K65-UI-01B:' in CANDIDATE
assert 'id="projectsApp"' in INDEX and 'id="projectsView"' in INDEX

# Reconstruct the exact head CSS load order from the committed candidate, including
# the older inline fallback and all late project/business theme overrides.
head = INDEX.split('</head>', 1)[0]
css_parts = []
for match in re.finditer(r'<link\b[^>]*>|<style\b[^>]*>[\s\S]*?</style>', head, re.I):
    tag = match.group()
    if tag.startswith('<link'):
        if not re.search(r'\brel=["\']stylesheet["\']', tag):
            continue
        href = re.search(r'\bhref=["\']([^"\']+)["\']', tag)
        assert href, 'missing stylesheet href'
        relative = href.group(1).split('?', 1)[0]
        assert relative.startswith('assets/css/') and '..' not in relative, relative
        asset = ROOT / relative
        assert asset.is_file(), 'stylesheet missing: ' + relative
        css_parts.append(asset.read_text(encoding='utf-8'))
    else:
        css_parts.append(tag[tag.index('>') + 1:tag.lower().rindex('</style>')])
assert len(css_parts) >= 20
css = '\n'.join(css_parts).replace('</style', '<\\/style')

# Exact original payment scripts. app.js, Store, cloud-sync, Supabase, auth and
# production settings are deliberately NEVER loaded.
modules = [
    'payment-calendar-k50.js', 'payment-reality-k57.js',
    'payment-day-k58.js', 'payment-coverage-k59.js',
    'payment-compact-k592.js', 'payment-sections-k593.js',
    'payment-review-k62.js', 'payment-priority-k63.js',
]
for name in modules:
    assert (ROOT / 'assets/js' / name).is_file(), name

fixture = r"""() => {
  const today=Date.parse('2026-12-09T04:00:00Z');
  const NativeDate=Date;
  class PinnedDate extends NativeDate {
    constructor(...args){super(...(args.length?args:[today]));}
    static now(){return today;}
  }
  window.Date=PinnedDate;
  const cycle=KushePaymentCalendar.normalize({enabled:true,cutoffs:'10',payments:'30',monthOffset:0,weekend:'none',reminderDays:3});
  const state={
    customers:[{id:'SYN-C-A',name:'虛構建商甲',paymentCalendar:cycle},{id:'SYN-C-B',name:'虛構建商乙'}],
    projects:[{id:'SYN-P-A',name:'虛構既有案場',customer:'SYN-C-A',status:'進行中'},
              {id:'SYN-P-B',name:'虛構缺日期案場',customer:'SYN-C-B',status:'進行中'}],
    billings:[],receivables:[],receipts:[],retentionReceipts:[],bankTransactions:[]
  };
  function add(no,project,date,amount,due){
    const id='SYN-B-'+no,ar='SYN-AR-'+no,customer=project==='SYN-P-A'?'SYN-C-A':'SYN-C-B';
    state.billings.push({id,number:no,receivableId:ar,customer,project,date,retentionAmount:0,...(due?{dueDate:due}:{})});
    state.receivables.push({id:ar,billingId:id,sourceNo:no,customer,project,date,amount,received:0,retention:0,retentionReceived:0});
  }
  add('SYN-OLD-EST','SYN-P-A','2026-11-08',550200);
  add('SYN-OLD-AGREED','SYN-P-A','2026-11-10',30000,'2026-12-01');
  add('SYN-UPCOMING','SYN-P-A','2026-12-08',4000,'2026-12-10');
  add('SYN-UNKNOWN','SYN-P-B','2026-12-08',20000);
  add('SYN-NEXT-MONTH','SYN-P-A','2026-12-08',273000);
  window.__K65_SYNTHETIC=state;
  window.__K65_BEFORE=JSON.stringify(state);
  KushePaymentCalendar.mount('#projectsApp',state);
}"""

screens = [
    (1440, 900, (4, 5, 5, 3)),
    (1100, 900, (4, 3, 3, 3)),
    (900, 850, (2, 3, 3, 1)),
    (390, 844, (2, 2, 2, 1)),
    (320, 700, (2, 1, 1, 1)),
]
output = Path('/tmp/k65-ui01b-browser-evidence')
output.mkdir(parents=True, exist_ok=True)
result = []
with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True)
    for width, height, expected in screens:
        context = browser.new_context(viewport={'width': width, 'height': height},
                                      locale='zh-TW', timezone_id='Asia/Taipei',
                                      service_workers='block')
        attempted = []
        context.route('**/*', lambda route: (attempted.append(route.request.url), route.abort()))
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda exc: errors.append(str(exc)))
        page.set_content('''<!doctype html><html lang="zh-Hant"><head>
          <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
          <style>''' + css + '''</style></head><body data-route="projects">
          <div id="appShell" class="app-shell">
          <aside class="sidebar" aria-hidden="true"></aside>
          <div class="page-frame">
            <main class="dashboard app-view" id="dashboard" hidden></main>
            <main class="commissions-view app-view is-active" id="projectsView" data-view="projects">
              <div id="projectsApp" aria-live="polite">
                <section class="commission-filters commission-panel">虛構專用案場</section>
              </div>
            </main>
          </div></div></body></html>''')
        for module in modules:
            page.add_script_tag(path=str(ROOT / 'assets/js' / module))
        page.evaluate(fixture)
        actual = page.evaluate("""() => {
          const grids=['.k592-tiles','.k62-grid','.k63-grid','.k593-buttons'];
          const cards=['.k592-card','.k62-tile','.k63-tile','.k593-button'];
          const host=document.querySelector('#projectsApp');
          const rowColumns=s=>{
            const children=[...host.querySelector(s).children];
            const y=children[0].getBoundingClientRect().top;
            return children.filter(x=>Math.abs(x.getBoundingClientRect().top-y)<2).length;
          };
          return {
            hosts:['k592-panel','k62-panel','k63-panel','k593-panel'].map(k=>host.querySelectorAll(':scope > .'+k).length),
            columns:grids.map(rowColumns),
            displays:grids.map(s=>getComputedStyle(host.querySelector(s)).display),
            cards:cards.map(s=>({count:host.querySelectorAll(s).length,display:getComputedStyle(host.querySelector(s)).display})),
            gridOverflow:grids.map(s=>{const x=host.querySelector(s);return x.scrollWidth>x.clientWidth+2}),
            htmlOverflow:document.documentElement.scrollWidth>innerWidth+1,
            wrongHost:document.querySelectorAll('#dashboard .k592-panel,#dashboard .k593-panel').length,
            storeUnchanged:JSON.stringify(window.__K65_SYNTHETIC)===window.__K65_BEFORE
          };
        }""")
        assert actual['hosts'] == [1, 1, 1, 1], (width, actual)
        assert actual['columns'] == list(expected), (width, actual)
        assert actual['displays'] == ['grid'] * 4, (width, actual)
        assert [c['count'] for c in actual['cards']] == [4, 5, 5, 3], (width, actual)
        assert all(c['display'] == 'flex' for c in actual['cards']), (width, actual)
        assert not actual['htmlOverflow'] and not any(actual['gridOverflow']), (width, actual)
        assert actual['wrongHost'] == 0 and actual['storeUnchanged'], (width, actual)

        card = page.locator('#projectsApp [data-k592-select="month"]')
        detail = page.locator('#projectsApp [data-k592-details]')
        assert detail.is_hidden()
        card.click()
        assert detail.is_visible() and card.get_attribute('aria-pressed') == 'true'
        card.click()
        assert detail.is_hidden() and card.get_attribute('aria-pressed') == 'false'
        for key in ['k58', 'k50', 'k57']:
            toggle = page.locator(f'#projectsApp [data-k593-target="{key}"]')
            target = page.locator(f'#projectsApp #k593-{key}-source')
            assert target.is_hidden() and toggle.get_attribute('aria-expanded') == 'false', (width,key)
            toggle.click()
            assert target.is_visible() and toggle.get_attribute('aria-expanded') == 'true', (width,key)
            toggle.click()
            assert target.is_hidden() and toggle.get_attribute('aria-expanded') == 'false', (width,key)
        for prefix, attribute, value, details in [
                ('k62', 'data-k62-select', 'missing', 'data-k62-details'),
                ('k63', 'data-k63-category', 'estimatedPast', 'data-k63-detail')]:
            button=page.locator(f'#projectsApp [{attribute}="{value}"]')
            target=page.locator(f'#projectsApp [{details}]')
            assert target.is_hidden(), (width,prefix)
            button.click()
            assert target.is_visible() and button.get_attribute('aria-pressed') == 'true', (width,prefix)
            button.click()
            assert target.is_hidden(), (width,prefix)
        # Real rerender through the original calculator, retaining both K59 parts.
        page.evaluate("KushePaymentCalendar.mount('#projectsApp',window.__K65_SYNTHETIC)")
        assert page.locator('#projectsApp > .k592-panel').count() == 1
        assert page.locator('#projectsApp > .k593-panel').count() == 1
        assert page.evaluate('JSON.stringify(window.__K65_SYNTHETIC)===window.__K65_BEFORE')
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
        assert not errors, (width,errors)
        assert not attempted, (width,attempted)
        if width in (1440,390):
            page.locator('#projectsApp > .k592-panel').scroll_into_view_if_needed()
            page.screenshot(path=str(output / f'k65-{width}.png'), full_page=False)
        result.append({'width':width,'height':height,'columns':actual['columns'],
                       'synthetic_only':True,'external_requests':0,'data_writes':0,'status':'PASS'})
        print(f'PASS K65 integrated {width}x{height}: {actual["columns"]}, buttons and no writes', flush=True)
        context.close()
    browser.close()
report={'status':'PASS','commit':'952bfb5c3f87a7d1433975bb6e715a8e89cf314b',
        'scope':'isolated original JS/CSS + fabricated in-memory data', 'cases':result}
(output/'result.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('K65-UI-01B isolated payment-card integration PASS 5/5', flush=True)
