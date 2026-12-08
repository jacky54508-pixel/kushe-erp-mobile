#!/usr/bin/env python3
"""K61 no-production browser acceptance. Actual K50 mount into projectsApp,
using synthetic finance rows only; no Store, login, Supabase or network calls.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
import re

ROOT=Path(__file__).resolve().parents[1]
html=(ROOT/'index.html').read_text(encoding='utf8')
assert 'id="projectsApp"' in html
assert "KushePaymentCalendar.mount('#projectsApp',data)" in (ROOT/'assets/js/projects.js').read_text(encoding='utf8')
scripts=[
  'payment-calendar-k50.js','payment-reality-k57.js','payment-day-k58.js',
  'payment-coverage-k59.js','payment-compact-k592.js','payment-sections-k593.js'
]
styles=[
  'payment-calendar-k50.css','payment-reality-k57.css','payment-day-k58.css',
  'payment-coverage-k59.css','payment-compact-k592.css','payment-sections-k593.css'
]
for asset in scripts[:-1] + ['payment-calendar-k50.css']:
    assert asset+'?v=k61-payment-forecast-preview-1' in html,asset
assert 'payment-sections-k593.js?v=k59-3-candidate-1' in html
style='\n'.join((ROOT/'assets/css'/name).read_text(encoding='utf8') for name in styles)
style=style.replace('</style','<\\/style')
fixture="""
() => {
  const rule=KushePaymentCalendar.normalize({enabled:true,cutoffs:'10',payments:'30',
    monthOffset:0,weekend:'none',reminderDays:3});
  const data={
    customers:[{id:'SYN-C1',name:'合成建商',paymentCalendar:rule}],
    projects:[{id:'SYN-P1',name:'合成舊案場',customer:'SYN-C1',status:'進行中'}],
    billings:[{id:'SYN-B1',number:'SYN-B-001',customer:'SYN-C1',
      project:'SYN-P1',receivableId:'SYN-AR1',date:'2026-12-08',
      retentionAmount:0}],
    receivables:[{id:'SYN-AR1',billingId:'SYN-B1',sourceNo:'SYN-B-001',
      customer:'SYN-C1',project:'SYN-P1',date:'2026-12-08',
      amount:273000,received:0,retention:0,retentionReceived:0}],
    receipts:[],retentionReceipts:[],bankTransactions:[]
  };
  const before=JSON.stringify(data);
  KushePaymentCalendar.mount('#projectsApp',data);
  return {
    same:JSON.stringify(data)===before,
    billDueProperty:Object.hasOwn(data.billings[0],'dueDate'),
    projectModeProperty:Object.hasOwn(data.projects[0],'paymentCalendarMode')
  };
}
"""
viewports=[(1440,900,4,3),(900,850,2,3),(390,844,2,1),(320,700,2,1)]
with sync_playwright() as playwright:
    browser=playwright.chromium.launch(headless=True)
    for width,height,card_cols,tools_cols in viewports:
        context=browser.new_context(viewport={'width':width,'height':height},
            locale='zh-TW',timezone_id='Asia/Taipei',service_workers='block')
        page=context.new_page()
        page.set_content('<!doctype html><html lang="zh-Hant"><head>'
          '<meta name="viewport" content="width=device-width, initial-scale=1">'
          '<style>*,*::before,*::after{box-sizing:border-box}'
          'html,body{margin:0;width:100%;font:16px sans-serif}'
          '#projectsView,#projectsApp{width:100%;min-width:0}'
          '#projectsApp{padding:12px}.commission-panel{border:1px solid #dce7ef;'
          'border-radius:12px;margin:12px 0}</style>'
          '<style>'+style+'</style></head><body>'
          '<main id="dashboard" hidden></main>'
          '<main id="projectsView"><div id="projectsApp">'
          '<section class="commission-filters">案場篩選</section></div></main>'
          '</body></html>')
        # Pin current day in test so CI result stays deterministic in future.
        page.evaluate("""() => {
          const NativeDate=window.Date;
          const now=NativeDate.parse('2026-12-08T04:00:00Z');
          class FixedDate extends NativeDate {
            constructor(...args){super(...(args.length?args:[now]));}
            static now(){return now;}
          }
          window.Date=FixedDate;
        }""")
        for script in scripts:
            page.add_script_tag(path=str(ROOT/'assets/js'/script))
        meta=page.evaluate(fixture)
        assert meta=={'same':True,'billDueProperty':False,'projectModeProperty':False}, (width,meta)
        result=page.evaluate("""() => {
          const cards=[...document.querySelectorAll('#projectsApp .k592-card')];
          const tools=[...document.querySelectorAll('#projectsApp .k593-button')];
          const countRow=arr=>arr.filter(x=>
            Math.abs(x.getBoundingClientRect().top-arr[0].getBoundingClientRect().top)<2).length;
          return {
            cardCount:cards.length,toolCount:tools.length,
            cardColumns:countRow(cards),toolColumns:countRow(tools),
            cardDisplay:getComputedStyle(document.querySelector('.k592-tiles')).display,
            toolDisplay:getComputedStyle(document.querySelector('.k593-buttons')).display,
            bodyWidth:document.documentElement.scrollWidth,
            viewportWidth:innerWidth,
            card:cards[0].textContent,
            cutoffText:document.querySelector('#projectsApp .k592-panel').textContent,
            oldPageHasPayment:document.querySelectorAll('#dashboard .k592-panel').length,
            pending:document.querySelector('.k50-legacy-review')?.textContent||''
          }
        }""")
        assert result['cardCount']==4 and result['toolCount']==3,(width,result)
        assert result['cardColumns']==card_cols and result['toolColumns']==tools_cols,(width,result)
        assert result['cardDisplay']==result['toolDisplay']=='grid',(width,result)
        assert result['oldPageHasPayment']==0,(width,result)
        assert result['bodyWidth']<=width+1,(width,result)
        assert 'NT$273,000' in result['card'],(width,result)
        assert '尚未確認沿用建商週期' in result['pending'],(width,result)
        card=page.locator('#projectsApp [data-k592-select="month"]')
        details=page.locator('#projectsApp [data-k592-details]')
        assert details.is_hidden()
        card.click()
        assert details.is_visible()
        details.locator('details.k592-group summary').first.click()
        assert 'SYN-B-001' in details.inner_text()
        assert '2026-12-10' in details.inner_text()
        assert '暫估' in details.inner_text()
        card.click()
        assert details.is_hidden()
        for key,needle in [('k58','2026-12-30'),('k57','2026-12-10')]:
            button=page.locator(f'#projectsApp [data-k593-target="{key}"]')
            button.click()
            panel=page.locator(f'#projectsApp #k593-{key}-source')
            assert panel.is_visible()
            if key=='k57':
                panel.locator('details.k57-project-group summary').first.click()
            assert needle in panel.inner_text(),(width,key,panel.inner_text())
            button.click()
            assert panel.is_hidden()
        # K59.1 original classification available via the K59.2 original toggle.
        page.locator('#projectsApp button[data-k592-original]').click()
        original=page.locator('#projectsApp .k59-coverage-panel')
        assert original.is_visible()
        original.locator('details.k59-coverage-group summary').first.click()
        assert '2026-12-30' in original.inner_text()
        print(f'PASS K61 {width}x{height}: actual projectsApp, expected NT$273,000, '
              f'{card_cols} cards/{tools_cols} tool columns, source evidence, toggles, zero writes')
        context.close()
    browser.close()
print('K61 real-host synthetic browser 4/4 PASS')
