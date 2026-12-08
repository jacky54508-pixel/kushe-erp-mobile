#!/usr/bin/env python3
"""K51.3 read-only synthetic UI diagnosis, never touches production."""
import sys, json, traceback
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'.p41-k29-tests'))
import sync_browser as old
from playwright.sync_api import sync_playwright
def main():
    target=Path(sys.argv[1]);target.mkdir(parents=True,exist_ok=True)
    report=old.Report(target,'candidate')
    report.data['schema']='k51-3-unbilled-ui-diagnostic-v1'
    store=(ROOT/'assets/js/erp-store.js').read_bytes()
    cloud=(ROOT/'assets/js/cloud-sync.js').read_bytes()
    result={}
    try:
      with old.Server(store,ROOT,old.UI_RESOURCES) as server,sync_playwright() as p:
        server.resources['/'+old.CLOUD]=(cloud,'text/javascript; charset=utf-8')
        browser=p.chromium.launch(headless=True)
        try:
          context=browser.new_context(viewport={'width':1440,'height':1000},service_workers='block')
          page,_=old.boot(context,server,report,'k51-3-ui')
          args=old.prepare_values(page,report,'k51-3-ui','saveDailyUnbilledItems',partially_billed=True)
          old.mount_cloud(page,server,report,'k51-3-ui')
          page.evaluate("""()=>{
            document.body.dataset.route='commissions';
            const section=document.createElement('section');section.id='commissionsView';section.className='view';
            section.append(document.querySelector('#commissionsApp'));document.querySelector('#appShell').append(section);
            window.KusheKpi={register(){}};window.KushePhase1={toast(){}};
          }""")
          for resource in old.UI_RESOURCES:
            if resource.endswith('.css'):page.add_style_tag(url=server.origin+'/'+resource)
            else:page.add_script_tag(url=server.origin+'/'+resource)
          page.evaluate('()=>KusheCommissions.activate()')
          page.locator('#commissionMonthFilter').fill('2026-05')
          page.locator('#commissionMonthFilter').dispatch_event('change')
          page.locator('[data-workforce-tab="daily"]').click()
          result=page.evaluate("""(batchId)=>{
            const all=[...document.querySelectorAll('[data-daily-batch], [data-daily-unbilled], [data-daily-view], [data-workforce-tab]')];
            const entries=all.map(el=>({tag:el.tagName,text:(el.textContent||'').trim().slice(0,100),
              batch:el.getAttribute('data-daily-batch'),unbilled:el.getAttribute('data-daily-unbilled'),
              view:el.getAttribute('data-daily-view'),display:getComputedStyle(el).display,
              visible:!!(el.getClientRects().length),html:el.outerHTML.slice(0,350)}));
            return {batchId,entries,month:document.querySelector('#commissionMonthFilter')?.value,
              bodyRoute:document.body.dataset.route,appText:document.querySelector('#commissionsApp')?.innerText.slice(0,3000),
              targetCount:document.querySelectorAll('[data-daily-unbilled="'+batchId+'"]').length,
              preview:KuSheERPStore.dailyUnbilledEditPreview(batchId),
              diagnostics:window.KusheCloudSync?.editorReadiness?.()};
          }""",args[0])
          report.data['diagnosis']=result
          (target/'diagnosis.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
          result['cssDiagnostics']=page.evaluate('''(batchId)=>[...document.querySelectorAll('[data-daily-unbilled="'+batchId+'"]')].map(el=>({visible:getComputedStyle(el).visibility,display:getComputedStyle(el).display,rects:el.getClientRects().length,parents:[...function*(x){for(let i=0;x&&i<9;i++,x=x.parentElement)yield {tag:x.tagName,id:x.id,cls:x.className,display:getComputedStyle(x).display,visibility:getComputedStyle(x).visibility,hidden:x.hidden}}(el)]}))''',args[0])
          target_count=result['targetCount']
          (target/'diagnosis.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
          report.check('fixture preview safe',bool(result['preview'].get('safe')),result['preview'])
          report.check('batch row in DOM',any(e['batch']==args[0] for e in result['entries']),result['entries'])
          if target_count:
            row=page.locator('[data-daily-batch="'+args[0]+'"]').first
            menu=row.locator('details.k40-row-menu')
            report.check('desktop K40 more-actions menu exists',menu.count()==1)
            report.check('menu starts closed',menu.get_attribute('open') is None)
            menu.locator('summary').click()
            report.check('menu expanded',menu.get_attribute('open') is not None)
            el=row.locator('[data-daily-unbilled="'+args[0]+'"]')
            report.check('unbilled button visible after more menu opens',el.is_visible(),result['cssDiagnostics'])
            el.click()
            report.check('edit form opens',page.locator('#dailyWorkForm').is_visible())
            result['classification']='BUTTON_PRESENT'
          else:
            result['classification']='BUTTON_MISSING'
          report.data['status']='PASS' if target_count else 'FINDING'
        finally:browser.close()
    except Exception as e:
      report.data['status']='BLOCKED';report.data['failures'].append({'message':str(e),'traceback':traceback.format_exc()})
    finally:
      report.flush()
      print(json.dumps({'status':report.data['status'],'classification':result.get('classification'),'month':result.get('month'),
        'batch':result.get('batchId'),'targetCount':result.get('targetCount'),
        'entries':result.get('entries',[])[:10],'errors':report.data.get('failures')},ensure_ascii=False))
    return 0 if report.data['status'] in ('PASS','FINDING') else 1
if __name__=='__main__':raise SystemExit(main())
