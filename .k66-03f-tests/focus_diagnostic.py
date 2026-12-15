#!/usr/bin/env python3
"""K66-03C original UI salary input regression for the ORIGINAL daily salary UI.

Never submits a valid daily batch, creates billing, or touches production. Genuine
commissions.js and Store load only in disposable 127.0.0.1 Chromium with the
existing wholly fabricated K35 fixture. Detailed input/focus traces are written
even when the real UI incorrectly directs typing to another field.
"""
import json
import sys
import traceback
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.p41-k35-tests'))
import interface_acceptance as app

OUT=Path('/tmp/k66-03b-focus-proof')
OUT.mkdir(parents=True,exist_ok=True)
report=app.Report(OUT)
report.data.update(schema='k66-03b-real-ui-focus-diagnostic-v1',
                   productionDataTouched=False,syntheticOnly=True,
                   remoteAuthenticationTested=False,remoteSyncTested=False)
EMPLOYEE='SYN-K30-EMPLOYEE'
PROJECT='SYN-K30-PROJECT-A'
ITEM='SYN-K66-03-表面修繕'
scenarios=[]

TRACE_INIT=r"""() => {
  const form=document.querySelector('#dailyWorkForm');
  if(!form || window.__k66Focus)throw Error('NO_OR_DUPLICATE_DAILY_FORM');
  const info={events:[],stages:[],changes:0,nextId:0,ids:new WeakMap()};
  const idFor=e=>{if(!e)return null;if(!info.ids.has(e))info.ids.set(e,++info.nextId);return info.ids.get(e)};
  const label=e=>{
    if(!e)return null;
    if(!form.contains(e))return (e.id||e.tagName||'outside')+'#'+idFor(e);
    if(e.matches?.('input[name="workQty"]'))return 'workQty#'+idFor(e);
    if(e.matches?.('input[name="dailyWorkRate"]'))return 'dailyWorkRate#'+idFor(e);
    if(e.matches?.('input[name="dailyCommissionRate"]'))return 'dailyCommissionRate#'+idFor(e);
    if(e.matches?.('select[name="workMode"]'))return 'workMode#'+idFor(e);
    return (e.name||e.className||e.id||e.tagName||'?')+'#'+idFor(e);
  };
  const get=(q)=>form.querySelector(q);
  const vals=()=>{
    const qty=get('input[name="workQty"]'),mode=get('select[name="workMode"]');
    const rates=[...form.querySelectorAll('input[name="dailyWorkRate"]')];
    const commission=get('input[name="dailyCommissionRate"]');
    return {
      mode:mode?.value??null,qty:qty?.value??null,
      rate:rates.map(e=>({employee:e.dataset.employeeId,value:e.value,
        domId:idFor(e),connected:e.isConnected,focus:document.activeElement===e})),
      commission:commission?.value??null,
      totalWork:get('#dailyWorkTotal')?.textContent?.trim()??null,
      totalCommission:get('#dailyCommissionTotal')?.textContent?.trim()??null,
      summary:get('#dailyPaySummary')?.textContent?.trim()??null,
      active:label(document.activeElement),
      qtyNodeId:idFor(qty),rateNodes:rates.length,payOpen:get('.daily-pay-details')?.open??null
    };
  };
  const eventTypes=['focusin','focusout','beforeinput','input','change','keydown'];
  const payInput=e=>e?.matches?.('input[name="workQty"],input[name="dailyWorkRate"],input[name="dailyCommissionRate"],select[name="workMode"]');
  for(const type of eventTypes)document.addEventListener(type,e=>{
    if(!payInput(e.target))return;
    const t=e.target;
    info.events.push({index:info.events.length,type,target:label(t),val:t.value,
      active:label(document.activeElement),qty:get('input[name="workQty"]')?.value??null,
      rate:get('input[name="dailyWorkRate"]')?.value??null,
      key:type==='keydown'?e.key:null,
      data:type==='beforeinput'||type==='input'?e.data:null});
    if(info.events.length>350)info.events.shift();
  },true);
  const panel=get('#dailyWorkRatePanel');
  if(!panel)throw Error('MISSING_ORIGINAL_WORK_RATE_PANEL');
  const observer=new MutationObserver(records=>{
    const count=records.filter(r=>r.type==='childList').length;
    if(!count)return;
    info.changes+=count;
    info.events.push({index:info.events.length,type:'rate-panel-rerender',
      count,changeSequence:info.changes,active:label(document.activeElement),
      qty:get('input[name="workQty"]')?.value??null,
      rate:get('input[name="dailyWorkRate"]')?.value??null});
  });
  observer.observe(panel,{childList:true,subtree:true});
  window.__k66Focus=info;
  window.__k66FocusSnapshot=stage=>{
    const snap={stage,...vals(),mutationCount:info.changes,eventCount:info.events.length};
    info.stages.push(snap);
    return snap;
  };
  window.__k66FocusReport=()=>({
    stages:info.stages,events:info.events,ratePanelMutations:info.changes,
    final:vals()
  });
}"""

def snap(page,stage):
    result=page.evaluate('(stage)=>window.__k66FocusSnapshot(stage)',stage)
    print('SNAP '+stage+' '+json.dumps(result,ensure_ascii=False),flush=True)
    return result

def safely_dump(page,device,path='complete'):
    try:
        trace=page.evaluate('()=>window.__k66FocusReport?.()||null')
        (OUT/(device+'-'+path+'-focus-events.json')).write_text(
            json.dumps(trace,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
        return trace
    except Exception as ex:
        print('DIAGNOSTIC_EXPORT_ERROR',device,str(ex),flush=True)
        return None

def run_one(browser,server,styles,scripts,body,device,width,keyboard=False):
    mobile=width<700
    context=browser.new_context(viewport={'width':width,'height':844 if mobile else 900},
      is_mobile=mobile,has_touch=mobile,locale='zh-TW',timezone_id='Asia/Taipei',
      service_workers='block')
    page=None
    try:
        page=app.seed_and_install(context,server,report,device,styles,scripts,body)
        page.set_default_timeout(17000)
        app.navigate(page,device,'commissions')
        page.locator('#addCommission:visible').click()
        form=page.locator('#dailyWorkForm')
        form.wait_for(state='visible')
        baseline=app.finance.raw(page)
        baseline_public=app.finance.public(page)
        page.evaluate(TRACE_INIT)
        snap(page,device+':opened')
        form.locator('input[name=date]').fill('2026-11-12')
        form.locator('input[name=dailyEmployees][value="'+EMPLOYEE+'"]').check()
        block=page.locator('#dailyLines .daily-project-block').first
        block.locator('.daily-house-project').select_option(PROJECT)
        first=block.locator('.daily-house-group').first
        first.locator('.daily-house-name').fill('3E')
        row=first.locator('.daily-line').first
        row.locator('.daily-line-choice').select_option('manual')
        row.locator('.daily-line-item').fill(ITEM)
        row.locator('.daily-line-unit').fill('面')
        row.locator('.daily-line-price').fill('1000')
        row.locator('.daily-line-qty').fill('5')
        block.locator('.daily-next-house').click()
        groups=block.locator('.daily-house-group')
        assert groups.count()==2,device+': expected 2 distinct houses'
        second=groups.nth(1)
        assert second.locator('.daily-line-qty').input_value()=='',device+': expected blank next-house quantity'
        second.locator('.daily-house-name').fill('3E')
        second.locator('.daily-house-name').blur()
        assert second.locator('.daily-house-name').input_value()!='3E',device+': duplicate house accepted'
        second.locator('.daily-house-name').fill('3J')
        form.locator('button[type=submit]').click()
        page.wait_for_function("""()=>{
          const e=document.querySelector('#dailyWorkForm .daily-save-feedback');
          return e && e.dataset.tone==='error' && /數量/.test(e.textContent)
        }""")
        assert app.finance.raw(page)==baseline,device+': invalid form mutated Store'
        second.locator('.daily-line-qty').fill('1')
        assert '6,000' in form.locator('#dailyGrossTotal').inner_text(),device+': multi-house gross not 6000'
        snap(page,device+':two-houses-ready')
        form.locator('.daily-pay-details > summary').click()
        snap(page,device+':details-open')
        form.locator('select[name=workMode]').select_option('daily')
        beforeQty=snap(page,device+':selected-daily')
        form.locator('input[name=workQty]').fill('1')
        afterQty=snap(page,device+':filled-one-day')
        assert len(beforeQty['rate'])==1 and len(afterQty['rate'])==1,device+': work rate control missing'
        assert beforeQty['rate'][0]['domId']==afterQty['rate'][0]['domId'],(
            device+': work rate field was replaced on daily-quantity change')
        cardQty=page.locator('#dailyWorkForm [data-work-card] .daily-work-card-metric:not(.is-total) b').first.inner_text().strip()
        assert cardQty=='1',device+': quantity card did not refresh: '+repr(cardQty)
        rate=form.locator('input[name=dailyWorkRate][data-employee-id="'+EMPLOYEE+'"]')
        if keyboard:
            rate.focus()
            snap(page,device+':rate-focused-for-typing')
            rate.press('ControlOrMeta+A')
            rate.press_sequentially('2000',delay=35)
        else:
            rate.fill('2000')
        snap(page,device+':filled-rate-2000')
        com=form.locator('input[name=dailyCommissionRate][data-employee-id="'+EMPLOYEE+'"]')
        com.fill('50')
        final=snap(page,device+':filled-commission-50')
        page.wait_for_timeout(100)
        final=snap(page,device+':settled')
        page.locator('#dailyWorkForm').screenshot(path=str(report.qa/(device+'-pay-fields.png')))
        observed=final.get('rate',[])
        expected=final['qty']=='1' and len(observed)==1 and observed[0]['value']=='2000' \
                 and ('2,000' in (final['totalWork'] or ''))
        reason=('MATCHED_2000' if expected else 'FOCUS_OR_RERENDER_MISMATCH')
        assert final.get('mode')=='daily',device+': test never selected daily'
        assert app.finance.raw(page)==baseline,device+': salary preview altered durable Store'
        assert app.finance.public(page)==baseline_public,device+': salary preview altered public Store'
        report.check(device+' original UI record fully captured without Store writes',True)
        print('K66-03B_CAPTURE '+device+' '+reason+' '+json.dumps({
          'qty':final['qty'],'rate':observed,'workTotal':final['totalWork'],
          'active':final['active'],'ratePanelMutations':final['mutationCount']
        },ensure_ascii=False),flush=True)
        return {'device':device,'mode':'keyboard' if keyboard else 'original-fill',
          'diagnosis':reason,'final':final,'syntheticOnly':True,
          'persistedDailySaves':0,'externalRequests':0,
          'productionDataTouched':False}
    finally:
        if page is not None:
            safely_dump(page,device)
        context.close()

def main():
    try:
        styles,scripts,body=app.paths_and_dom()
        with app.make_server(styles,scripts) as server,sync_playwright() as pw:
            browser=pw.chromium.launch(headless=True)
            try:
                for device,width,keyboard in [
                   ('desktop-fill',1440,False),
                   ('mobile-fill',390,False),
                   ('desktop-keyboard',1440,True),
                   ('mobile-keyboard',390,True)
                ]:
                    print('RUN K66-03B',device,flush=True)
                    result=run_one(browser,server,styles,scripts,body,device,width,keyboard)
                    scenarios.append(result)
                    assert result['diagnosis']=='MATCHED_2000',(
                        device+': original source still misroutes salary entry: '+repr(result['final']))
            finally:
                browser.close()
        report.check('all original UI focus scenarios recorded',len(scenarios)==4)
        report.check('no external service request attempted',not report.data['externalRequests'],
                     report.data['externalRequests'])
        report.check('no page errors',not report.data['pageErrors'],report.data['pageErrors'])
    except Exception:
        report.check('isolated focus diagnostic completed without harness error',
                     False,traceback.format_exc())
        traceback.print_exc()
    report.data['diagnosticCases']=scenarios
    report.data['status']='PASS_DIAGNOSTIC_ONLY' if not report.data['failures'] else 'FAIL'
    report.data['notFunctionAcceptance']=True
    report.data['noBillingOrSalaryWriterInvokedAfterSyntheticSetup']=True
    report.flush()
    print('K66-03B',report.data['status'],'cases='+str(len(scenarios)),
          'failCount='+str(report.data['failCount']),flush=True)
    return 0 if report.data['status']=='PASS_DIAGNOSTIC_ONLY' else 1

if __name__=='__main__':
    raise SystemExit(main())
