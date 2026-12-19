#!/usr/bin/env python3
"""K63 true #projectsApp isolated synthetic browser acceptance; zero ERP writes."""
from pathlib import Path
from playwright.sync_api import sync_playwright
R=Path(__file__).resolve().parents[1]
index=(R/'index.html').read_text(encoding='utf8')
assert 'payment-priority-k63.js?v=k63-readonly-candidate-1' in index
assert 'payment-priority-k63.css?v=k63-readonly-candidate-1' in index
assert 'payment-review-k62.js?v=k75-date-status-20261219-1' in index
assert 'KushePaymentPriorityK63.mount(host,result)' in (R/'assets/js/payment-review-k62.js').read_text(encoding='utf8')
assert "KushePaymentCalendar.mount('#projectsApp',data)" in (R/'assets/js/projects.js').read_text(encoding='utf8')
source=[
 'payment-calendar-k50.js','payment-reality-k57.js','payment-day-k58.js',
 'payment-coverage-k59.js','payment-compact-k592.js','payment-sections-k593.js',
 'payment-review-k62.js','payment-priority-k63.js'
]
styles=[
 'payment-calendar-k50.css','payment-reality-k57.css','payment-day-k58.css',
 'payment-coverage-k59.css','payment-compact-k592.css','payment-sections-k593.css',
 'payment-review-k62.css','payment-priority-k63.css'
]
css='\n'.join((R/'assets/css'/x).read_text(encoding='utf8') for x in styles).replace('</style','<\\/style')
fixture=r"""() => {
 const schedule=KushePaymentCalendar.normalize({enabled:true,
   cutoffs:'10',payments:'30',monthOffset:0,weekend:'none',reminderDays:3});
 const a={
   customers:[{id:'SYN-C-A',name:'虛構建商甲',paymentCalendar:schedule},
    {id:'SYN-C-B',name:'虛構建商乙'}],
   projects:[{id:'SYN-P-A',name:'虛構既有案場',customer:'SYN-C-A',status:'進行中'},
    {id:'SYN-P-B',name:'虛構缺日期案場',customer:'SYN-C-B',status:'進行中'}],
   billings:[],receivables:[],receipts:[],retentionReceipts:[],bankTransactions:[]
 };
 function add(no,project,issued,amount,due='') {
   const b='SYN-B-'+no,r='SYN-AR-'+no,
     c=project==='SYN-P-A'?'SYN-C-A':'SYN-C-B';
   a.billings.push({id:b,number:no,receivableId:r,customer:c,project,
     date:issued,retentionAmount:0,...due?{dueDate:due}:{}});
   a.receivables.push({id:r,billingId:b,sourceNo:no,customer:c,project,
     date:issued,amount,received:0,retention:0,retentionReceived:0});
 }
 add('SYN-OLD-EST','SYN-P-A','2026-11-08',550200);
 add('SYN-OLD-AGREED','SYN-P-A','2026-11-10',30000,'2026-12-01');
 add('SYN-UPCOMING','SYN-P-A','2026-12-08',4000,'2026-12-10');
 add('SYN-UNKNOWN','SYN-P-B','2026-12-08',20000);
 add('SYN-NEXT-MONTH','SYN-P-A','2026-12-08',273000);
 const before=JSON.stringify(a);
 window.__k63Synthetic=a;
 KushePaymentCalendar.mount('#projectsApp',a);
 return {noMutation:JSON.stringify(a)===before,
     noCycleWritten:!Object.hasOwn(a.projects[0],'paymentCalendarMode'),
     noDueWritten:!Object.hasOwn(a.billings[0],'dueDate')};
}"""
viewports=[(1440,900,5),(900,850,3),(390,844,2),(320,700,1)]
with sync_playwright() as pw:
 browser=pw.chromium.launch(headless=True)
 for width,height,cols in viewports:
  ctx=browser.new_context(viewport={'width':width,'height':height},
      locale='zh-TW',timezone_id='Asia/Taipei',service_workers='block')
  page=ctx.new_page()
  page.set_content('<!doctype html><html lang="zh-Hant"><head>'+
      '<meta name="viewport" content="width=device-width,initial-scale=1">'+
      '<style>*,*::before,*::after{box-sizing:border-box}html,body{margin:0;width:100%;font:16px sans-serif}'+
      '#projectsApp,#projectsView{width:100%;min-width:0}#projectsApp{padding:12px}'+
      '.commission-panel{border:1px solid #dce7ef;border-radius:12px;margin:12px 0}</style>'+
      '<style>'+css+'</style></head><body>'+
      '<main id="dashboard" hidden></main><main id="projectsView">'+
      '<div id="projectsApp"><section class="commission-filters">案場篩選</section></div>'+
      '</main></body></html>')
  page.evaluate("""() => {
    const RealDate=window.Date,now=RealDate.parse('2026-12-09T04:00:00Z');
    class Pinned extends RealDate{
      constructor(...args){super(...(args.length?args:[now]));}
      static now(){return now;}
    }
    window.Date=Pinned;
  }""")
  for name in source:
   page.add_script_tag(path=str(R/'assets/js'/name))
  result=page.evaluate(fixture)
  assert all(result.values()),(width,result)
  frozen=page.evaluate('JSON.stringify(window.__k63Synthetic)')
  ux=page.evaluate("""() => {
    const panel=document.querySelector('#projectsApp>.k63-panel'),
      b=[...panel.querySelectorAll('.k63-tile')];
    const y=b[0].getBoundingClientRect().top;
    return {
      count:b.length,cols:b.filter(x=>Math.abs(x.getBoundingClientRect().top-y)<2).length,
      width:document.documentElement.scrollWidth,viewport:innerWidth,
      k63:document.querySelectorAll('#projectsApp>.k63-panel').length,
      k62:document.querySelectorAll('#projectsApp>.k62-panel').length,
      k592:document.querySelectorAll('#projectsApp>.k592-panel').length,
      note:panel.innerText
    };
  }""")
  assert (ux['count'],ux['cols'],ux['k63'],ux['k62'],ux['k592'])==(5,cols,1,1,1),ux
  assert ux['width']<=width+1,ux
  for label in ['原單到期日已過','週期預估日已過','七日內待確認','放款日期待補','來源需要釐清']:
   assert label in ux['note'],(width,label)
  assert '無獨立資料來源' in ux['note'],(width,ux['note'])
  assert 'NT$550,200' in ux['note'] and 'NT$30,000' in ux['note']
  assert 'NT$4,000' in ux['note'] and 'NT$20,000' in ux['note']
  detail=page.locator('#projectsApp [data-k63-detail]')
  assert detail.is_hidden()
  for key,source_no in [('confirmedPast','SYN-OLD-AGREED'),
      ('estimatedPast','SYN-OLD-EST'),('soon','SYN-UPCOMING'),
      ('missing','SYN-UNKNOWN')]:
   button=page.locator(f'#projectsApp [data-k63-category="{key}"]')
   button.click()
   assert detail.is_visible()
   assert button.get_attribute('aria-pressed')=='true'
   group=page.locator(f'#projectsApp [data-k63-view="{key}"]')
   assert group.is_visible() and group.locator('details.k63-row').count()==1
   row=group.locator('details.k63-row').first
   row.locator('summary').click()
   assert source_no in group.inner_text()
   assert '不能確認是否曾聯絡' in group.inner_text()
   if key=='estimatedPast':
    assert '已過 9 天' in group.inner_text()
    assert '建議請款批次' in group.inner_text()
   if key=='confirmedPast':
    assert '已過 8 天' in group.inner_text()
   button.click()
   assert detail.is_hidden()
  # One redraw preserves selected category and open original, not data writes.
  btn=page.locator('#projectsApp [data-k63-category="estimatedPast"]')
  btn.click()
  row=page.locator('#projectsApp [data-k63-view="estimatedPast"] details.k63-row')
  if row.get_attribute('open') is None:
   row.locator('summary').click()
  assert row.get_attribute('open') is not None
  page.evaluate("KushePaymentCalendar.mount('#projectsApp',window.__k63Synthetic)")
  btn=page.locator('#projectsApp [data-k63-category="estimatedPast"]')
  assert btn.get_attribute('aria-pressed')=='true'
  assert page.locator('#projectsApp [data-k63-view="estimatedPast"] details.k63-row').get_attribute('open') is not None
  btn.click()
  assert page.locator('#projectsApp [data-k63-detail]').is_hidden()
  assert page.locator('#projectsApp button[data-k62-select="estimatedPast"]').count()==1
  assert page.locator('#projectsApp [data-k592-select="month"]').count()==1
  page.locator('#projectsApp [data-k592-select="month"]').click()
  assert page.locator('#projectsApp [data-k592-details]').is_visible()
  assert page.evaluate("JSON.stringify(window.__k63Synthetic)")==frozen
  assert page.evaluate("document.querySelectorAll('#dashboard .k63-panel').length")==0
  print(f'PASS K63 {width}x{height}: {cols} columns, verified K62 originals, no writes')
  ctx.close()
 browser.close()
print('PASS K63 isolated browser 4/4')
