#!/usr/bin/env python3
"""K51.10 exact K50.2 synthetic form-close and AR-empty diagnosis.

Observation-only: never asserts missing functionality as PASS; never saves real
records. Every browser profile and datum is synthetic and loopback-only.
"""
import json,sys,traceback
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.k51-9-tests'))
import ui_probe as legacy
base=legacy.base
CASES=[('quotations','#addQuotation','#quotationForm'),
       ('commissions','#addCommission','#dailyWorkForm')]
INSPECT=r'''node=>{
 const r=e=>{const b=e.getBoundingClientRect();return {x:b.x,y:b.y,width:b.width,height:b.height,right:b.right,bottom:b.bottom}};
 const controls=[...node.querySelectorAll('[data-cancel],.quotation-close,[data-close-detail],button[type=button]')].map(e=>({
  text:(e.textContent||'').trim().slice(0,45),selector:e.outerHTML.slice(0,240),
  rect:r(e),hidden:getComputedStyle(e).display==='none',
  scrollParent:(()=>{let p=e.parentElement;while(p&&p!==node){if(/auto|scroll/.test(getComputedStyle(p).overflowY))return {tag:p.tagName,cls:p.className,rect:r(p)};p=p.parentElement;}return null})()}));
 const modal=node.closest('[role=dialog],.commission-drawer,.erp-detail-card,.receipt-card')||node;
 return {form:r(node),modal:r(modal),viewport:{w:innerWidth,h:innerHeight},
   active:document.activeElement?.outerHTML.slice(0,180),controls};
}'''
def collect_dialog(browser,server,report,device,module,trigger,form,styles,scripts,body):
 w,h=legacy.VIEWPORTS[device]
 with browser.new_context(viewport={'width':w,'height':h},is_mobile=device.startswith('mobile'),
  has_touch=device.startswith('mobile'),timezone_id='Asia/Taipei',locale='zh-TW',service_workers='block') as ctx:
  page=base.seed_and_install(ctx,server,report,device+'-'+module,styles,scripts,body)
  before=base.finance.raw(page)
  base.navigate(page,device,module)
  page.locator(trigger+':visible').first.click()
  f=page.locator(form);f.wait_for(state='visible')
  opened=f.evaluate(INSPECT)
  page.keyboard.press('Escape');page.wait_for_timeout(180)
  escaped=not f.is_visible()
  after_escape=f.evaluate(INSPECT) if not escaped else None
  actions=[]
  if not escaped:
   nodes=f.locator('[data-cancel],.quotation-close')
   for i in range(min(nodes.count(),3)):
    el=nodes.nth(i)
    item={'html':el.evaluate('e=>e.outerHTML.slice(0,250)'),'isVisible':el.is_visible()}
    try:el.scroll_into_view_if_needed(timeout=1000);el.click(trial=True,timeout=1000);item['clickTrial']='PASS'
    except Exception as exc:item['clickTrial']='BLOCKED';item['reason']=str(exc)[:350]
    actions.append(item)
  result={'device':device,'module':module,'escapeClosed':escaped,
    'opened':opened,'afterEscape':after_escape,'closeControlTrials':actions}
  (report.qa/(device+'-'+module+'-k5110.png')).parent.mkdir(parents=True,exist_ok=True)
  page.screenshot(path=report.qa/(device+'-'+module+'-k5110.png'))
  base.assert_storage(page,before,report,device+' '+module+' no source writes')
  return result
def collect_receivables(browser,server,report,styles,scripts,body):
 device='mobile-narrow';w,h=legacy.VIEWPORTS[device]
 with browser.new_context(viewport={'width':w,'height':h},is_mobile=True,has_touch=True,
   timezone_id='Asia/Taipei',locale='zh-TW',service_workers='block') as ctx:
  page=base.seed_and_install(ctx,server,report,'k5110-ar',styles,scripts,body)
  before=base.finance.raw(page)
  base.navigate(page,device,'receivables')
  q=page.locator('#receivablesView input[type=search]:visible').first
  q.fill('SYN-AUDIT-NO-MATCH-9840');page.wait_for_timeout(500)
  result=page.locator('#receivablesView').evaluate(r'''root=>{
   const matches=[...root.querySelectorAll('*')].filter(e=>e.children.length===0&&(e.textContent||'').includes('沒有應收帳款'));
   return matches.map(e=>({html:e.outerHTML.slice(0,700),text:e.textContent.trim(),role:e.getAttribute('role'),
     rect:(()=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}})(),
     ancestor:e.parentElement?.outerHTML.slice(0,420)}));
  }''')
  base.assert_storage(page,before,report,'AR empty feedback no business writes')
  return {'matches':result,'inputValue':q.input_value(),'focusRetained':q.evaluate('e=>document.activeElement===e')}
def main():
 out=Path(sys.argv[1]).resolve();out.mkdir(parents=True,exist_ok=True)
 report=legacy.Report(out);report.data['schema']='k51-10-dialog-and-empty-state-diagnostic-v1'
 data={'dialogs':[],'emptyState':None,'classification':'OBSERVATION_ONLY','sourceModified':False}
 try:
  styles,scripts,body=base.paths_and_dom()
  with base.make_server(styles,scripts) as server,sync_playwright() as pw:
   browser=pw.chromium.launch(headless=True)
   try:
    for device in ('desktop','mobile-narrow'):
     for module,trigger,form in CASES:
      try:data['dialogs'].append(collect_dialog(browser,server,report,device,module,trigger,form,styles,scripts,body))
      except Exception as e:data['dialogs'].append({'device':device,'module':module,'error':str(e),'traceback':traceback.format_exc()})
    try:data['emptyState']=collect_receivables(browser,server,report,styles,scripts,body)
    except Exception as e:data['emptyState']={'error':str(e),'traceback':traceback.format_exc()}
   finally:browser.close()
  report.check('all requested observations recorded',len(data['dialogs'])==4 and data['emptyState'] is not None)
  report.check('only synthetic loopback requests',not report.data['externalRequests'],report.data['externalRequests'])
  report.check('no uncaught browser error',not report.data['pageErrors'],report.data['pageErrors'])
  report.data['status']='PASS' if not report.data['failures'] else 'FAIL'
 except Exception:report.data['status']='BLOCKED';report.data['failures'].append(traceback.format_exc())
 finally:
  report.data['k5110']=data;report.flush()
  (out/'DIAGNOSIS.json').write_text(json.dumps(data,ensure_ascii=False,indent=2))
  print(json.dumps({'status':report.data['status'],'passCount':report.data['passCount'],
    'failCount':report.data['failCount'],'dialogs':[{k:v for k,v in r.items() if k in ('device','module','escapeClosed','error','closeControlTrials')} for r in data['dialogs']],
    'ar':data['emptyState']},ensure_ascii=False)[:11000])
 return 0 if report.data['status']=='PASS' else 1
if __name__=='__main__':raise SystemExit(main())
