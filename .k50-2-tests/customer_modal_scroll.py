#!/usr/bin/env python3
"""K50.2 customer-master modal scrolling acceptance on the released ERP shell.

Tests *real edit and new dialogs* in an isolated localhost-only Playwright
profile with synthetic business records. Scroll tests use 1295x900 (reported
screen), a short desktop viewport, and touch-sized phone. Never saves a form.
"""
import argparse,sys
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.p41-k35-tests'))
import interface_acceptance as app
from interface_acceptance import finance

VIEWS={'desktop-screenshot':(1295,900,False),
       'desktop-short':(1280,600,False),
       'mobile':(390,844,True),
       'mobile-short':(390,570,True)}

def snapshot(page):
    return page.evaluate(r'''()=>{
      const card=document.querySelector('.customer-master-form-modal');
      const form=card?.querySelector('#customerMasterForm');
      const body=form?.querySelector('.erp-detail-body');
      const footer=form?.querySelector(':scope > footer');
      const calendar=form?.querySelector('.k50-calendar-fields');
      if(!card||!form||!body||!footer||!calendar)return {missing:true};
      const geometry=e=>{
        const r=e.getBoundingClientRect();
        return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,
          width:r.width,height:r.height};
      };
      return {
        viewport:{w:innerWidth,h:innerHeight},
        card:geometry(card),form:geometry(form),body:geometry(body),
        footer:geometry(footer),calendar:geometry(calendar),
        scrollHeight:body.scrollHeight,clientHeight:body.clientHeight,
        scrollTop:body.scrollTop,overflowY:getComputedStyle(body).overflowY,
        editVisible:!!form.querySelector('[name="name"]'),
        submit:geometry(form.querySelector('button[type="submit"]')),
        containsPayControls:!!form.querySelector('[name="paymentCalendarCutoffs"]')
          && !!form.querySelector('[name="paymentCalendarPayments"]'),
      };
    }''')

def scrolltest(page,report,label,width,height):
    form=page.locator('#customerMasterForm')
    form.wait_for(state='visible')
    body=form.locator('.erp-detail-body')
    before=snapshot(page)
    report.check(label+' modal body owns vertical scrolling',
      before.get('overflowY') in ('auto','scroll'),before)
    report.check(label+' long form has bounded scroll height',
      before.get('scrollHeight',0)>before.get('clientHeight',0)+30,
      {'scrollHeight':before.get('scrollHeight'),'clientHeight':before.get('clientHeight')})
    report.check(label+' header/footer inside viewport',
      bool(before.get('card',{}).get('top',-5)>=-2 and
           before.get('footer',{}).get('top',-5)>=-2 and
           before.get('footer',{}).get('bottom',height+5)<=height+2),
      {'card':before.get('card'),'footer':before.get('footer')})
    report.check(label+' action button available even before scroll',
      bool(before.get('submit',{}).get('bottom',height+5)<=height+2 and
           before.get('submit',{}).get('top',-5)>=-2),before.get('submit'))
    report.check(label+' no horizontal modal clipping',
      bool(before.get('card',{}).get('left',-5)>=-2 and
           before.get('card',{}).get('right',width+5)<=width+2),before.get('card'))
    body.evaluate('e=>{e.scrollTop=0}')
    # Check a real wheel event, not just an assignment, to catch modal scroll traps.
    b=body.bounding_box()
    page.mouse.move(b['x']+min(100,b['width']/2),b['y']+min(150,b['height']/2))
    page.mouse.wheel(0,700)
    page.wait_for_timeout(180)
    wheel=snapshot(page)
    report.check(label+' mouse-wheel scroll moves inner content',
      wheel.get('scrollTop',0)>20,{'scrollTop':wheel.get('scrollTop'),'clientHeight':wheel.get('clientHeight')})
    body.evaluate('e=>e.scrollTop=e.scrollHeight')
    after=snapshot(page)
    report.check(label+' scroll reaches K50 schedule inputs',
      bool(after.get('scrollTop',0)>20 and after.get('calendar',{}).get('bottom',height+5)
      <=after.get('body',{}).get('bottom',0)+2),
      {'scrollTop':after.get('scrollTop'),'calendar':after.get('calendar'),'body':after.get('body')})
    report.check(label+' save stays pinned after scroll',
      bool(after.get('footer',{}).get('bottom',height+5)<=height+2 and
      abs(after.get('footer',{}).get('bottom',0)-before.get('footer',{}).get('bottom',9999))<=2),
      {'before':before.get('footer'),'after':after.get('footer')})
    report.check(label+' K50 fields remain interactive',
      after.get('containsPayControls') and form.locator('[name="paymentCalendarMode"]').count()==1)
    page.screenshot(path=report.qa/(label.replace(' ','-')+'.png'),full_page=False)

def case(browser,server,report,kind,styles,scripts,body):
    width,height,is_mobile=VIEWS[kind]
    with browser.new_context(viewport={'width':width,'height':height},
      locale='zh-TW',timezone_id='Asia/Taipei',is_mobile=is_mobile,has_touch=is_mobile,
      service_workers='block') as context:
      page=app.seed_and_install(context,server,report,kind,styles,scripts,body)
      page.on('dialog',lambda dialog:dialog.accept())
      baseline=finance.raw(page)
      device='mobile' if is_mobile else 'desktop'
      app.navigate(page,device,'projects')
      page.locator('#newCustomer:visible').click()
      scrolltest(page,report,kind+' new customer',width,height)
      page.locator('.customer-master-form-modal > header [data-close-detail]').click()
      page.locator('#customerMasterForm').wait_for(state='hidden')
      page.locator('#manageCustomers:visible').click()
      page.locator('.customer-manager-modal [data-edit-customer]:visible').first.click()
      scrolltest(page,report,kind+' edit customer',width,height)
      page.locator('.customer-master-form-modal > header [data-close-detail]').click()
      page.locator('#customerMasterForm').wait_for(state='hidden')
      app.assert_storage(page,baseline,report,kind+' all modal inspections no business writes')
      report.data['cases'].append({'device':kind,'complete':True})

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--output',required=True,type=Path)
    args=parser.parse_args()
    report=app.Report(args.output.resolve())
    report.data['schema']='k50-2-customer-modal-scroll-v1'
    try:
      styles,scripts,body=app.paths_and_dom()
      with app.make_server(styles,scripts) as server,sync_playwright() as pw:
        browser=pw.chromium.launch(headless=True)
        try:
          for kind in VIEWS:
            try:case(browser,server,report,kind,styles,scripts,body)
            except Exception as err:
              report.check(kind+' complete form examination',False,str(err))
        finally:browser.close()
      report.check('no external network use',not report.data['externalRequests'],report.data['externalRequests'])
      report.check('no browser JS exceptions',not report.data['pageErrors'],report.data['pageErrors'])
      report.check('all four screen sizes examined',len(report.data['cases'])==4,report.data['cases'])
    except Exception as err:
      report.check('harness finishes',False,str(err))
    report.data['status']='PASS' if not report.data['failures'] else 'FAIL'
    report.flush()
    print(report.data['status'],report.data['passCount'],'PASS',report.data['failCount'],'FAIL',flush=True)
    return int(bool(report.data['failures']))
if __name__=='__main__':raise SystemExit(main())
