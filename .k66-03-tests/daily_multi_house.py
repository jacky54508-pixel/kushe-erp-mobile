#!/usr/bin/env python3
"""K66-03: original ERP daily multi-house UI -> real Store -> unbilled -> payroll -> billing.
Everything runs in disposable 127.0.0.1 browser contexts containing fabricated records.
No Supabase, production login, user file, backup, migration or live site is accessed.
"""
import json
import sys
import traceback
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.p41-k35-tests'))
import interface_acceptance as app

OUTPUT=Path('/tmp/k66-03-evidence')
PROJECT='SYN-K30-PROJECT-A'
EMPLOYEE='SYN-K30-EMPLOYEE'
ITEM='SYN-K66-03-表面修繕'
DAY='2026-11-12'
CASES=[]
report=app.Report(OUTPUT)
report.data['schema']='k66-03-daily-multi-house-real-store-v1'
report.data['syntheticOnly']=True
report.data['productionDataTouched']=False
report.data['externalServiceConnected']=False

def check(name,value,details=None):
    report.check(name,bool(value),details)
    if not value:
        raise AssertionError(name+(': '+repr(details)[:900] if details is not None else ''))

def new_page(browser,server,styles,scripts,body,device,width):
    mobile=device!='desktop'
    context=browser.new_context(viewport={'width':width,'height':844 if mobile else 930},
        is_mobile=mobile,has_touch=mobile,locale='zh-TW',timezone_id='Asia/Taipei',
        service_workers='block')
    page=app.seed_and_install(context,server,report,device,styles,scripts,body)
    page.set_default_timeout(15000)
    app.navigate(page,device,'commissions')
    page.locator('#addCommission:visible').click()
    page.locator('#dailyWorkForm').wait_for(state='visible')
    return context,page

def initial_form(page, set_employee=True):
    form=page.locator('#dailyWorkForm')
    form.locator('input[name=date]').fill(DAY)
    if set_employee:
        form.locator('input[name=dailyEmployees][value="'+EMPLOYEE+'"]').check()
    first=page.locator('#dailyLines .daily-project-block').first
    check('one initial project block',page.locator('#dailyLines .daily-project-block').count()==1)
    first.locator('.daily-house-project').select_option(PROJECT)
    group=first.locator('.daily-house-group').first
    group.locator('.daily-house-name').fill('3E')
    row=group.locator('.daily-line').first
    row.locator('.daily-line-choice').select_option('manual')
    row.locator('.daily-line-item').fill(ITEM)
    row.locator('.daily-line-unit').fill('面')
    row.locator('.daily-line-price').fill('1000')
    row.locator('.daily-line-qty').fill('5')
    check('3E preview is NT$5,000','5,000' in group.locator('.daily-house-subtotal').inner_text())
    first.locator('.daily-next-house').click()
    groups=first.locator('.daily-house-group')
    check('next house keeps a single project selection',page.locator('#dailyLines .daily-project-block').count()==1 and groups.count()==2)
    second=groups.nth(1)
    check('next house clears house and qty',second.locator('.daily-house-name').input_value()=='' and second.locator('.daily-line-qty').input_value()=='')
    check('next house reuses manual item and snapshot price',
        second.locator('.daily-line-item').input_value()==ITEM
        and float(second.locator('.daily-line-price').input_value())==1000
        and second.locator('.daily-line-choice').input_value()=='manual')
    check('next house never clones previous persisted work source',
        second.locator('.daily-line').get_attribute('data-work-item-id') in ('',None))
    return form,first,group,second

def draft_and_save(page,device):
    before=app.finance.raw(page)
    before_state=app.finance.public(page)
    form,block,first,second=initial_form(page)
    # Explicit duplicate house must not be silently accepted.
    second.locator('.daily-house-name').fill('3E')
    second.locator('.daily-house-name').blur()
    check('duplicate 3E house rejected',second.locator('.daily-house-name').input_value()!='3E')
    second.locator('.daily-house-name').fill('3J')
    # Validate blank quantity is never saved. This must happen before any writer.
    form.locator('button[type=submit]').click()
    page.wait_for_function("""()=>{
      const node=document.querySelector('#dailyWorkForm .daily-save-feedback');
      return node && node.dataset.tone==='error' && /數量/.test(node.textContent);
    }""")
    check('blank quantity cannot mutate real Store',
          app.finance.raw(page)==before and app.finance.public(page)==before_state)
    check('blank quantity row is retained for correction',
          second.locator('.daily-line-qty').input_value()=='')
    second.locator('.daily-line-qty').fill('1')
    check('3J preview is NT$1,000','1,000' in second.locator('.daily-house-subtotal').inner_text())
    check('combined display is NT$6,000','6,000' in form.locator('#dailyGrossTotal').inner_text()
          and '6,000' in form.locator('#dailyBillingTotal').inner_text())
    check('2 houses and 2 separate work rows are shown',
          len(form.locator('.daily-house-group').all())==2
          and len(form.locator('.daily-line').all())==2)
    form.locator('.daily-pay-details > summary').click()
    form.locator('select[name=workMode]').select_option('daily')
    form.locator('input[name=workQty]').fill('1')
    rate=form.locator('input[name=dailyWorkRate][data-employee-id="'+EMPLOYEE+'"]')
    rate.fill('2000')
    com=form.locator('input[name=dailyCommissionRate][data-employee-id="'+EMPLOYEE+'"]')
    com.fill('50')
    check('employee commission is based on untaxed 6,000', '3,000' in form.locator('#dailyCommissionTotal').inner_text())
    salaryProbe=page.evaluate(r"""() => {
      const form=document.querySelector('#dailyWorkForm');
      const el=s=>form.querySelector(s);
      const value=s=>el(s)?.value ?? null;
      const visible=s=>el(s)?.textContent?.trim() ?? null;
      const selected=[...form.querySelectorAll('input[name="dailyEmployees"]:checked')].map(x=>x.value);
      const rateInputs=[...form.querySelectorAll('input[name="dailyWorkRate"]')].map(x=>({
        employee:x.dataset.employeeId,value:x.value,disabled:x.disabled,connected:x.isConnected
      }));
      const qty=Number(value('input[name="workQty"]')||0);
      const rates=Object.fromEntries(rateInputs.map(x=>[x.employee,Number(x.value)||0]));
      return {
        deviceWidth:innerWidth,mode:value('select[name="workMode"]'),
        entryMode:value('input[name="entryMode"]:checked'),
        qtyRaw:value('input[name="workQty"]'),selectedEmployees:selected,
        rateInputs,
        expectedFromVisibleFields:selected.reduce((sum,id)=>sum+qty*(rates[id]||0),0),
        dailyWorkTotal:visible('#dailyWorkTotal'),
        dailyPaySummary:visible('#dailyPaySummary'),
        totalCommission:visible('#dailyCommissionTotal'),
        payrollPanelVisible:!el('#dailyWorkRatePanel')?.hidden,
        payrollDetailsOpen:el('.daily-pay-details')?.open,
        visibleWorkCards:[...form.querySelectorAll('[data-work-card-total]')].map(x=>x.textContent.trim()),
        formErrors:[...form.querySelectorAll('[aria-invalid="true"]')].map(x=>x.name||x.id)
      };
    }""")
    page.wait_for_timeout(170)
    salaryProbe['after170ms']=form.locator('#dailyWorkTotal').inner_text()
    (report.output/(device+'-salary-preview-diagnostic.json')).write_text(
        json.dumps(salaryProbe,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    page.locator('#dailyWorkForm').screenshot(
        path=str(report.qa/(device+'-salary-preview-before-assert.png')))
    print('K66-03A_SALARY_PROBE '+device+' '+json.dumps(salaryProbe,ensure_ascii=False),flush=True)
    check('one day work salary is 2,000', '2,000' in salaryProbe['dailyWorkTotal'], salaryProbe)
    page.locator('#dailyWorkForm').screenshot(path=str(report.qa/(device+'-two-houses-draft.png')))
    form.locator('button[type=submit]').click()
    page.wait_for_function("""date=>{
      return window.KuSheERPStore.getState().dailyLogs.some(
        x=>x.date===date && x.note==='SYN-K66-03-SAVED'
      );
    }""",arg=DAY,timeout=25000) if False else None
    # Existing production UI may keep or reset the form after a successful save.
    page.wait_for_function("""ids=>{
      const known=new Set(ids);
      return KuSheERPStore.getState().dailyLogs.some(x=>!known.has(x.id)
        && x.date==='2026-11-12' && x.project==='SYN-K30-PROJECT-A');
    }""",arg=[x['id'] for x in before_state['dailyLogs']],timeout=35000)
    after=app.finance.public(page)
    original_ids={x['id'] for x in before_state['dailyLogs']}
    added=[x for x in after['dailyLogs'] if x['id'] not in original_ids]
    check('one employee/project daily log created',len(added)==1
          and added[0]['project']==PROJECT and added[0]['employee']==EMPLOYEE,
          [{'id':x.get('id'),'project':x.get('project')} for x in added])
    work=added[0]
    items=work['items']
    check('two independent item sources retained',len(items)==2
          and {x['house'] for x in items}=={'3E','3J'}
          and len({x['workItemId'] for x in items})==2
          and all(x['workItemId'] for x in items))
    result={x['house']:(float(x['qty']),float(x['price'])) for x in items}
    check('exact house price and quantities',result=={'3E':(5.0,1000.0),'3J':(1.0,1000.0)},result)
    check('untaxed daily work total unchanged 6,000',round(sum(float(x['qty'])*float(x['price']) for x in items))==6000)
    check('original billings/receivables/bank unaffected',
          all(after[k]==before_state[k] for k in ('billings','receivables','bankTransactions','receipts','retentionReceipts')))
    for key in ('dailyLogs','commissions','attendance'):
        check('original '+key+' sources preserved',all(
            any(n.get('id')==o.get('id') and n==o for n in after[key])
            for o in before_state[key]))
    newcom=[x for x in after['commissions'] if x.get('sourceType')=='daily-log' and x.get('sourceId')==work['id']]
    newatt=[x for x in after['attendance'] if x.get('sourceType')=='daily-log' and x.get('sourceId')==work['id']]
    check('commission source linked exactly once and equals 3,000',
          len(newcom)==1 and float(newcom[0]['commission'])==3000)
    check('daily payroll salary source linked exactly once and equals 2,000',
          len(newatt)==1 and float(newatt[0]['amount'])==2000)
    grouped=app.finance.call(page,'monthlyPayrollGroups')
    check('payroll projection is readable',grouped['ok'],grouped)
    member=[x for x in grouped['result'] if x.get('employeeId')==EMPLOYEE and x.get('month')=='2026-11']
    check('new month payroll reconciles 2,000 + 3,000',len(member)==1
          and float(member[0]['total'])>=5000
          and float(member[0]['commission'])>=3000
          and float(member[0]['baseSalary'])>=2000)
    unbilled=app.finance.call(page,'unbilledWork',{'project':PROJECT})
    check('original unbilled reader succeeds',unbilled['ok'])
    details=[x for row in unbilled['result'] for x in row.get('details',[])
             if x.get('item')==ITEM and x.get('house') in ('3E','3J')]
    check('unbilled has two independent source records',len(details)==2
          and {x['house']:round(float(x['subtotal'])) for x in details}=={'3E':5000,'3J':1000})
    # A separate local browser reload proves actual IndexedDB persisted it.
    page.reload(wait_until='load')
    page.add_script_tag(url=page.url.replace('/fixture.html','')+'/assets/js/erp-store.js')
    load=app.finance.call(page,'load')
    check('real Store reload succeeds',load['ok'])
    restored=app.finance.public(page)
    check('reload preserves original distinct 3E/3J sources',
          any(x.get('id')==work['id'] and x.get('items')==items for x in restored['dailyLogs']))
    before_bill=app.finance.raw(page)
    # Create a wholly fictitious invoice-free billing using the real source refs.
    refs=[{k:d[k] for k in ('sourceGroupKey','sourceItemIndex','workItemId') if k in d} for d in details]
    vals={'date':'2026-11-13','number':'SYN-K66-03-BILL-'+device.upper(),
          'customer':'SYN-K30-CUSTOMER','project':PROJECT,
          'projectName':'合成案場','invoiceStatus':'no_invoice','taxMode':'未稅',
          'retentionMode':'none','sourceItemRefs':refs,
          'lines':[{'house':d['house'],'item':ITEM,'unit':'面',
                    'qty':d['qty'],'price':d['price'],'sourceRefs':[ref]}
                   for d,ref in zip(details,refs)]}
    created=app.finance.call(page,'createBilling',vals)
    check('original billing writer accepts two independent house refs',created['ok'],created)
    bill=created['result']
    check('billing 6,000 and 0 withholding',float(bill['amount'])==6000
          and float(bill['total'])==6000 and len(bill['sourceItemRefs'])==2)
    state2=app.finance.public(page)
    linked=[x for x in state2['receivables'] if x.get('billingId')==bill['id']]
    check('exactly one new receivable for 6,000',len(linked)==1 and float(linked[0]['amount'])==6000)
    unbilledAfter=app.finance.call(page,'unbilledWork',{'project':PROJECT})
    check('original sources no longer counted after fictitious billing',
          unbilledAfter['ok'] and not [d for row in unbilledAfter['result']
          for d in row.get('details',[]) if d.get('item')==ITEM
          and d.get('house') in ('3E','3J')])
    check('billing leaves existing real-synthetic bank and payroll evidence untouched',
          state2['bankTransactions']==before_bill['idb']['main']['bankTransactions']
          and state2['payroll']==before_bill['idb']['main']['payroll'])
    CASES.append({'device':device,'viewport':page.viewport_size,'two_house_total':6000,
        'commission':3000,'daily_work':2000,'billing':6000,'new_receivable':6000,
        'bank_writes':0,'remote_requests':0,'status':'PASS'})
    print('PASS K66-03 '+device+': UI 3E/3J -> real Store -> unbilled -> payroll -> billing',flush=True)

def quote_cancel(page,device):
    before=app.finance.raw(page)
    form,block,first,second=initial_form(page,set_employee=False)
    quoted=first.locator('.daily-line-choice')
    value=json.dumps(['SYN-K35-QUOTE','SYN-K35-QUOTE-LINE'],separators=(',',':'))
    quoted.select_option(value)
    check('confirmed quote selection records immutable source',
          first.locator('.daily-line').get_attribute('data-quotation-id')=='SYN-K35-QUOTE')
    block.locator('.daily-next-house').click()
    latest=block.locator('.daily-house-group').last
    check('quote chosen for new house retains source and clears qty',
          latest.locator('.daily-line').get_attribute('data-quotation-id')=='SYN-K35-QUOTE'
          and latest.locator('.daily-line-qty').input_value()=='')
    page.locator('#dailyWorkForm [data-cancel]').click()
    check('cancel of quote-only draft leaves every Store mirror unchanged',
          app.finance.raw(page)==before)
    CASES.append({'device':device,'scenario':'quotation source clone then cancel',
        'writes':0,'status':'PASS'})
    print('PASS K66-03 '+device+': quotation source retained in unsaved next house',flush=True)

def main():
    try:
        styles,scripts,body=app.paths_and_dom()
        with app.make_server(styles,scripts) as server,sync_playwright() as pw:
            browser=pw.chromium.launch(headless=True)
            try:
                for device,width in [('desktop',1440),('mobile',390)]:
                    context,page=new_page(browser,server,styles,scripts,body,device,width)
                    try:
                        draft_and_save(page,device)
                    finally:
                        context.close()
                context,page=new_page(browser,server,styles,scripts,body,'mobile-narrow',320)
                try:
                    quote_cancel(page,'mobile-narrow')
                finally:
                    context.close()
            finally:
                browser.close()
        check('no external service requests',not report.data['externalRequests'],
              report.data['externalRequests'])
        check('no browser page errors',not report.data['pageErrors'],
              report.data['pageErrors'])
    except Exception:
        report.check('isolated K66-03 entire acceptance completed',False,traceback.format_exc())
        traceback.print_exc()
    report.data['cases']=CASES
    report.data['status']='PASS' if not report.data['failures'] else 'FAIL'
    report.flush()
    print('K66-03',report.data['status'],len(CASES),'cases',report.data['passCount'],
          'checks /',report.data['failCount'],'failures',flush=True)
    return 0 if report.data['status']=='PASS' else 1

if __name__=='__main__':
    raise SystemExit(main())
