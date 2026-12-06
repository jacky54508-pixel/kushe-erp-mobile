#!/usr/bin/env python3
"""K51.10 exact K50.2 synthetic form-close and AR-empty diagnosis.

Observation-only: never asserts missing functionality as PASS; never saves real
records. Every browser profile and datum is synthetic and loopback-only.
"""
import json,sys,traceback
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.k52-tests'))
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
  original=page.locator(trigger+':visible').first
  original.click()
  f=page.locator(form);f.wait_for(state='visible')
  dialog=f.evaluate_handle('e=>e.closest("[role=dialog],.commission-drawer,.erp-detail-card,.receipt-card")||e')
  stages=[{'stage':'open','geometry':f.evaluate(INSPECT)}]
  submit=f.locator('button[type="submit"]:visible').last
  submit_status={}
  try:
   submit.scroll_into_view_if_needed(timeout=4000)
   submit.click(trial=True,timeout=4000)
   submit_status['trial']='PASS'
  except Exception as exc:
   submit_status['trial']='FAIL';submit_status['error']=str(exc)[:850]
  stages.append({'stage':'submit-trial','geometry':f.evaluate(INSPECT)})
  first=dialog.evaluate(legacy.FOCUS_EDGE,'first')
  if first:
   page.keyboard.press('Shift+Tab')
  after_shift=dialog.evaluate('e=>e.contains(document.activeElement)')
  stages.append({'stage':'shift-tab','firstFocused':first,'focusWithin':after_shift,
                 'geometry':f.evaluate(INSPECT)})
  last=dialog.evaluate(legacy.FOCUS_EDGE,'last')
  if last:
   page.keyboard.press('Tab')
  after_tab=dialog.evaluate('e=>e.contains(document.activeElement)')
  stages.append({'stage':'tab','lastFocused':last,'focusWithin':after_tab,
                 'geometry':f.evaluate(INSPECT)})
  dialog.evaluate(legacy.FOCUS_EDGE,'first')
  stages.append({'stage':'pre-escape','geometry':f.evaluate(INSPECT)})
  page.evaluate("""() => {
    window.__k52Keys = [];
    for(const capture of [true,false]){
      document.addEventListener('keydown', event => {
        if(event.key !== 'Escape') return;
        window.__k52Keys.push({
          phase:capture?'capture':'bubble',target:event.target?.outerHTML?.slice(0,350)||'',
          prevented:event.defaultPrevented,cancelBubble:event.cancelBubble,
          active:document.activeElement?.outerHTML?.slice(0,350)||'',
          sourceDialog:document.querySelector('#quotationForm,#dailyWorkForm')?.outerHTML?.slice(0,250)||''
        });
      },capture);
    }
  }""")
  # Only in this disposable profile: record whether a native confirm was invoked.
  page.evaluate("""() => {
    window.__k52ConfirmCalls=[];
    const originalConfirm=window.confirm.bind(window);
    window.confirm=(message)=>{
      window.__k52ConfirmCalls.push(String(message).slice(0,250));
      return true; // synthetic user approves discard; no business data leaves profile
    };
  }""")
  js_dialogs=[]
  def handle_js_dialog(d):
   js_dialogs.append({'type':d.type,'message':d.message[:250]})
   d.accept()
  page.on('dialog',handle_js_dialog)
  page.keyboard.press('Escape')
  # K50.2 closes quotation after 120ms and daily drawer after 180ms.
  # Two requestAnimationFrame ticks are not a reliable close-completion gate.
  try:
   f.wait_for(state='hidden',timeout=1500)
   escape_closed=True
  except Exception:
   escape_closed=not f.is_visible()
  keys=page.evaluate('()=>window.__k52Keys')
  confirmCalls=page.evaluate('()=>window.__k52ConfirmCalls')
  stages.append({'stage':'escape','closed':escape_closed,
    'geometry':f.evaluate(INSPECT) if not escape_closed else None})
  fallback=[]
  if not escape_closed:
   options=f.locator('[data-close-detail]:visible,[data-close-employee]:visible,[data-cancel]:visible,.quotation-close:visible')
   for idx in range(min(2,options.count())):
    node=options.nth(idx)
    item={'html':node.evaluate('e=>e.outerHTML.slice(0,250)'),'visible':node.is_visible()}
    try:
     node.scroll_into_view_if_needed(timeout=2200)
     node.click(trial=True,timeout=2200)
     item['clickTrial']='PASS'
     node.click(timeout=2200)
     item['closedAfterClick']=not f.is_visible()
    except Exception as exc:item.update(clickTrial='FAIL',error=str(exc)[:850])
    fallback.append(item)
    if not f.is_visible():break
  result={'device':device,'module':module,'escapeClosed':escape_closed,'confirmationDialogs':js_dialogs,'confirmCalls':confirmCalls,'escapeKeyTrace':keys,
    'submitTrial':submit_status,'firstFocusInside':first,'lastFocusInside':last,
    'afterShiftFocusInside':after_shift,'afterTabFocusInside':after_tab,
    'fallback':fallback,'stages':stages}
  if f.is_visible():
   page.screenshot(path=report.qa/(device+'-'+module+'-still-open.png'))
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
 report=legacy.Report(out);report.data['schema']='k51-11-original-full-key-sequence-v1'
 data={'dialogs':[],'emptyState':None,'classification':'ORIGINAL_SEQUENCE_REPLAY','sourceModified':False}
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
  report.check('K52 all four full-sequence Escape exits close the empty form',
               len(data['dialogs'])==4 and all(x.get('escapeClosed') is True for x in data['dialogs']),
               [{'device':x.get('device'),'module':x.get('module'),'escapeClosed':x.get('escapeClosed'),'confirmations':x.get('confirmationDialogs'),'error':x.get('error')} for x in data['dialogs']])
  report.check('only synthetic loopback requests',not report.data['externalRequests'],report.data['externalRequests'])
  report.check('no uncaught browser error',not report.data['pageErrors'],report.data['pageErrors'])
  report.data['status']='PASS' if not report.data['failures'] else 'FAIL'
 except Exception:report.data['status']='BLOCKED';report.data['failures'].append(traceback.format_exc())
 finally:
  report.data['k5110']=data;report.flush()
  (out/'DIAGNOSIS.json').write_text(json.dumps(data,ensure_ascii=False,indent=2))
  print(json.dumps({'status':report.data['status'],'passCount':report.data['passCount'],
    'failCount':report.data['failCount'],'dialogs':[{k:v for k,v in r.items() if k in ('device','module','escapeClosed','submitTrial','firstFocusInside','lastFocusInside','afterShiftFocusInside','afterTabFocusInside','fallback','confirmationDialogs','confirmCalls','escapeKeyTrace','error')} for r in data['dialogs']],
    'ar':data['emptyState']},ensure_ascii=False)[:11000])
 return 0 if report.data['status']=='PASS' else 1
if __name__=='__main__':raise SystemExit(main())
