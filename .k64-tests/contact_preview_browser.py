#!/usr/bin/env python3
"""K64 entirely fictional in-memory browser contract; do NOT touch ERP website."""
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
fixture=ROOT/'.k64-tests'/'contact_preview.html'
src=(ROOT/'assets/js'/'collection-contact-k64.js').read_text(encoding='utf-8')
html=fixture.read_text(encoding='utf-8')
assert 'KusheContactLedgerK64' in src
assert 'assets/js/collection-contact-k64.js' in html
for forbidden in ('KusheERPStore', 'KusheCloudSync', 'supabase.', 'indexedDB', 'localStorage.setItem', 'fetch('):
    assert forbidden not in src
assert '只存在目前網頁記憶體' in html
sizes=[(1440,900,3),(900,850,2),(390,844,1),(320,700,1)]
with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True)
    for width,height,expected_cols in sizes:
        context=browser.new_context(viewport={'width':width,'height':height},
            locale='zh-TW',timezone_id='Asia/Taipei',service_workers='block')
        page=context.new_page()
        requests=[]
        page.on('request',lambda req: requests.append(req.url) if req.url.startswith('https:') else None)
        page.goto(fixture.as_uri())
        assert page.locator('#count').inner_text()=='0'
        assert '隔離測試' in page.locator('#warning').inner_text()
        grid=page.locator('.grid')
        fields=grid.locator('.field')
        coords=fields.evaluate_all("""nodes => nodes.map(n=>({
           top:n.getBoundingClientRect().top,
           left:n.getBoundingClientRect().left
        }))""")
        assert len(coords)==9,(width,len(coords))
        first_y=coords[0]['top']
        cols=sum(abs(p['top']-first_y)<2 for p in coords)
        assert cols==expected_cols,(width,cols,expected_cols)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'),width
        page.locator('#contactPerson').fill('虛構窗口甲')
        page.locator('#submit').click()
        assert page.locator('#count').inner_text()=='1'
        assert page.locator('.item').count()==1
        assert '未儲存到任何地方' in page.locator('#status').inner_text()
        page.locator('#outcome').select_option('promised')
        page.locator('#submit').click()
        assert 'K64_PROMISE_DATE_REQUIRED' in page.locator('#status').inner_text()
        assert page.locator('#count').inner_text()=='1'
        page.locator('#promiseDate').fill('2026-12-30')
        page.locator('#nextFollowUpDate').fill('2026-12-15')
        page.locator('#submit').click()
        assert page.locator('#count').inner_text()=='2'
        assert page.locator('.item').count()==2
        assert '2026-12-15' in page.locator('.item').first.inner_text()
        before=page.locator('script').count()
        page.locator('#contactPerson').fill('<img src=x onerror=alert(1)>')
        page.locator('#outcome').select_option('answered')
        page.locator('#promiseDate').fill('')
        page.locator('#submit').click()
        assert page.locator('#count').inner_text()=='3'
        assert page.locator('img').count()==0
        assert page.locator('script').count()==before
        assert '<img src=x onerror=alert(1)>' in page.locator('.item').first.inner_text()
        assert not requests,(width,requests)
        page.reload()
        assert page.locator('#count').inner_text()=='0'
        assert page.locator('.item').count()==0
        assert not requests,(width,requests)
        print(f'PASS K64 isolated fictional browser {width}x{height}: columns={cols}, no persistent writes')
        context.close()
    browser.close()
print('PASS K64 browser synthetic-only 4/4')
