#!/usr/bin/env python3
"""K62 actual #projectsApp read-only browser acceptance.
Four viewports, real K50→K59.3→K62 mount, synthetic-only finance, never production.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
index=(ROOT/'index.html').read_text(encoding='utf8')
k50=(ROOT/'assets/js/payment-calendar-k50.js').read_text(encoding='utf8')
projects=(ROOT/'assets/js/projects.js').read_text(encoding='utf8')
assert "KushePaymentReviewK62.mount(host,data," in k50
assert "KushePaymentCalendar.mount('#projectsApp',data)" in projects
assert 'payment-review-k62.js?v=k62-candidate-review-1' in index
assert 'payment-review-k62.css?v=k62-candidate-review-1' in index
assert 'payment-calendar-k50.js?v=k62-candidate-review-1' in index
sources=[
 'payment-calendar-k50.js','payment-reality-k57.js','payment-day-k58.js',
 'payment-coverage-k59.js','payment-compact-k592.js','payment-sections-k593.js',
 'payment-review-k62.js'
]
styles=[
 'payment-calendar-k50.css','payment-reality-k57.css','payment-day-k58.css',
 'payment-coverage-k59.css','payment-compact-k592.css','payment-sections-k593.css',
 'payment-review-k62.css'
]
sheet='\n'.join((ROOT/'assets/css'/name).read_text(encoding='utf8') for name in styles)
sheet=sheet.replace('</style','<\\/style')
fixture=r"""() => {
 const cadence=KushePaymentCalendar.normalize({enabled:true,
  cutoffs:'10',payments:'30',monthOffset:0,weekend:'none',reminderDays:3});
 const data={
  customers:[{id:'SYN-C1',name:'合成建商',paymentCalendar:cadence},
   {id:'SYN-C2',name:'合成無週期'}],
  projects:[{id:'SYN-P1',name:'合成舊案場',customer:'SYN-C1',status:'進行中'},
   {id:'SYN-P2',name:'合成無期案場',customer:'SYN-C2',status:'進行中'}],
  billings:[],receivables:[],receipts:[],retentionReceipts:[],bankTransactions:[]
 };
 function add(no,project,date,amount,due='') {
   const bill='SYN-B-'+no,ar='SYN-AR-'+no,customer=project==='SYN-P1'?'SYN-C1':'SYN-C2';
   data.billings.push({id:bill,number:no,receivableId:ar,date,
      project,customer,retentionAmount:0,...due?{dueDate:due}:{}});
   data.receivables.push({id:ar,billingId:bill,sourceNo:no,
      customer,project,date,amount,received:0,retention:0,retentionReceived:0});
 }
 add('SYN-EST','SYN-P1','2026-11-08',550200);
 add('SYN-CONF','SYN-P1','2026-11-10',30000,'2026-12-01');
 add('SYN-SOON','SYN-P1','2026-12-08',4000,'2026-12-10');
 add('SYN-NODATE','SYN-P2','2026-12-07',20000);
 add('SYN-FUTURE','SYN-P1','2026-12-08',273000);
 const before=JSON.stringify(data);
 window.__k62SyntheticOnly=data;
 KushePaymentCalendar.mount('#projectsApp',data);
 return {unchanged:JSON.stringify(data)===before,
   noDue:Object.hasOwn(data.billings[0],'dueDate')===false,
   noMasterMode:Object.hasOwn(data.projects[0],'paymentCalendarMode')===false};
}"""
sizes=[(1440,900,5),(900,850,3),(390,844,2),(320,700,1)]
with sync_playwright() as pw:
 browser=pw.chromium.launch(headless=True)
 for width,height,columns in sizes:
  with browser.new_context(viewport={'width':width,'height':height},locale='zh-TW',
      timezone_id='Asia/Taipei',service_workers='block') as context:
   page=context.new_page()
   page.set_content('<!doctype html><html lang="zh-Hant"><head>'+
    '<meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<style>*,*::before,*::after{box-sizing:border-box}html,body{margin:0;width:100%;font:16px sans-serif}'+
    '#projectsView,#projectsApp{width:100%;min-width:0}#projectsApp{padding:12px}'+
    '.commission-panel{border:1px solid #dce7ef;border-radius:12px;margin:12px 0}</style>'+
    '<style>'+sheet+'</style></head><body>'+
    '<main id="dashboard" hidden></main><main id="projectsView">'+
    '<div id="projectsApp"><section class="commission-filters">案場篩選</section>'+
    '</div></main></body></html>')
   page.evaluate("""() => {
      const D=window.Date,now=D.parse('2026-12-08T04:00:00Z');
      class FixedDate extends D {
        constructor(...args){super(...(args.length?args:[now]));}
        static now(){return now;}
      }
      window.Date=FixedDate;
   }""")
   for path in sources:
    page.add_script_tag(path=str(ROOT/'assets/js'/path))
   check=page.evaluate(fixture)
   assert all(check.values()),(width,check)
   snapshot=page.evaluate('JSON.stringify(window.__k62SyntheticOnly)')
   result=page.evaluate("""() => {
      const panel=document.querySelector('#projectsApp>.k62-panel');
      const cards=[...panel.querySelectorAll('.k62-tile')];
      const top=cards[0].getBoundingClientRect().top;
      return {
        k62Count:document.querySelectorAll('#projectsApp>.k62-panel').length,
        k61Count:document.querySelectorAll('#projectsApp>.k592-panel').length,
        k593Count:document.querySelectorAll('#projectsApp>.k593-panel').length,
        columns:cards.filter(x=>Math.abs(x.getBoundingClientRect().top-top)<2).length,
        count:cards.length,display:getComputedStyle(panel.querySelector('.k62-grid')).display,
        width:document.documentElement.scrollWidth,
        viewport:innerWidth,labels:panel.innerText,
        sameParent:panel.parentElement.id==='projectsApp'
      };
   }""")
   assert result['k62Count']==result['k61Count']==result['k593Count']==1,(width,result)
   assert result['sameParent'] and result['count']==5,(width,result)
   assert result['display']=='grid' and result['columns']==columns,(width,result)
   assert result['width']<=width+1,(width,result)
   assert 'NT$550,200' in result['labels'],(width,result)
   assert 'NT$30,000' in result['labels'],(width,result)
   assert 'NT$20,000' in result['labels'],(width,result)
   assert 'NT$4,000' in result['labels'],(width,result)
   assert '尚未確認是否逾期' in result['labels'],(width,result)
   detail=page.locator('#projectsApp [data-k62-details]')
   assert detail.is_hidden()
   btn=page.locator('#projectsApp button[data-k62-select="estimatedPast"]')
   btn.click()
   assert detail.is_visible()
   assert btn.get_attribute('aria-pressed')=='true'
   view=page.locator('#projectsApp [data-k62-view="estimatedPast"]')
   assert view.is_visible()
   assert view.locator('details.k62-item').count()==1
   view.locator('details.k62-item summary').click()
   assert 'SYN-EST' in view.inner_text()
   assert '2026-11-10' in view.inner_text()
   # Consecutive K50 rerender preserves the user's selected review category.
   page.evaluate("KushePaymentCalendar.mount('#projectsApp',window.__k62SyntheticOnly)")
   btn=page.locator('#projectsApp button[data-k62-select="estimatedPast"]')
   assert btn.get_attribute('aria-pressed')=='true'
   view=page.locator('#projectsApp [data-k62-view="estimatedPast"]')
   assert view.locator('details.k62-item').first.get_attribute('open') is not None
   btn.click()
   assert page.locator('#projectsApp [data-k62-details]').is_hidden()
   for key,needle in [('confirmedPast','SYN-CONF'),('soon','SYN-SOON'),
      ('missing','SYN-NODATE')]:
    page.locator(f'#projectsApp button[data-k62-select="{key}"]').click()
    loc=page.locator(f'#projectsApp [data-k62-view="{key}"]')
    assert loc.is_visible()
    loc.locator('details.k62-item summary').first.click()
    assert needle in loc.inner_text(),(width,key,loc.inner_text())
    page.locator(f'#projectsApp button[data-k62-select="{key}"]').click()
   k61=page.locator('#projectsApp [data-k592-select="month"]')
   k61.click()
   assert 'SYN-FUTURE' in page.locator('#projectsApp [data-k592-details]').inner_text() or \
      page.locator('#projectsApp [data-k592-details] details.k592-group').count()>0
   # K59.3 expand and collapse remains unchanged after K62 renders.
   toggle=page.locator('#projectsApp [data-k593-target="k58"]')
   toggle.click()
   assert page.locator('#projectsApp #k593-k58-source').is_visible()
   toggle.click()
   assert page.locator('#projectsApp #k593-k58-source').is_hidden()
   assert page.evaluate('JSON.stringify(window.__k62SyntheticOnly)')==snapshot
   assert page.evaluate("document.querySelectorAll('#dashboard .k62-panel').length")==0
   print(f'PASS K62 {width}x{height}: {columns} columns; K50/K61/K62 original source, no writes')
 browser.close()
print('PASS K62 complete isolated real-host browser 4/4')
