#!/usr/bin/env python3
"""K58 standalone fake HTML viewport check; never loads the live ERP origin."""
import argparse
import json
from pathlib import Path
import subprocess
import traceback

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    result = {'schema':'k58-visual-preview-v1','status':'RUNNING',
              'productionDataTouched':False,'networkRequests':[],
              'checks':[],'failures':[],'screenshots':[]}
    def check(name, condition, detail=None):
        value = bool(condition)
        result['checks'].append({'name':name,'passed':value})
        if not value:
            result['failures'].append({'name':name,'detail':detail})
        print(('PASS ' if value else 'FAIL ')+name, flush=True)
    try:
        subprocess.run(['node',str(ROOT/'.k58-tests/build_preview.cjs'),
                        '--output',str(output)],cwd=ROOT,check=True,timeout=30)
        metadata = json.loads((output/'K58_PREVIEW_META.json').read_text(encoding='utf-8'))
        check('synthetic fixture expected totals are 170k, confirmed 140k and forecast 30k',
              metadata['totalExpected']==170000 and metadata['confirmedExpected']==140000
              and metadata['estimatedExpected']==30000, metadata)
        check('synthetic sources include 3 groups, 1 review and 1 settled',
              metadata['groups']==3 and metadata['review']==1 and metadata['settled']==1)
        html = (output/'K58_SYNTHETIC_READONLY_PREVIEW.html').resolve()
        check('preview is an actual local file',html.is_file())
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                for name,width,height in [('desktop',1440,900),('mobile',390,844),('mobile320',320,640)]:
                    with browser.new_context(viewport={'width':width,'height':height},
                          locale='zh-TW',timezone_id='Asia/Taipei',
                          is_mobile=name!='desktop',has_touch=name!='desktop',
                          service_workers='block') as context:
                        page=context.new_page()
                        requests=[]
                        page.on('request', lambda req: requests.append(req.url)
                                if not req.url.startswith('file:') else None)
                        page.goto(html.as_uri(), wait_until='load', timeout=15000)
                        check(name+' preview clearly labels synthetic-only source',
                              '100% 虛構資料' in page.locator('.top').inner_text())
                        check(name+' has 3 separate same-day date group cards',
                              page.locator('details.k58-group').count()==3)
                        check(name+' no forms, editing, saving or posting controls',
                              page.locator('input,select,textarea,form,button').count()==0)
                        check(name+' horizontal screen overflow absent',
                              page.evaluate('document.documentElement.scrollWidth <= innerWidth+1'),
                              page.evaluate('({scroll:document.documentElement.scrollWidth,width:innerWidth})'))
                        check(name+' actual two bills group separately and expand correctly',
                              page.locator('details.k58-group').first.locator('summary').count()==1)
                        cards=page.locator('details.k58-group')
                        for i in range(cards.count()):
                            cards.nth(i).locator('summary').click()
                            check(name+' expanded group '+str(i)+' opens',
                                  cards.nth(i).get_attribute('open') is not None)
                        body=page.locator('body').inner_text()
                        check(name+' both original billing months kept',
                              'SYN-10-25' in body and 'SYN-11-05' in body)
                        check(name+' estimated and confirmed dates visually distinguished',
                              '建商週期預估' in body and '原單約定' in body)
                        check(name+' missing date stays explicitly in review',
                              'SYN-NO-CYCLE' in body and '待核對' in body)
                        check(name+' no outgoing HTTP requests',not requests,requests)
                        image=output/(name+'-k58-same-day-preview.png')
                        page.screenshot(path=str(image),full_page=True)
                        result['screenshots'].append(str(image))
            finally:
                browser.close()
    except Exception:
        result['failures'].append({'name':'harness-exception','detail':traceback.format_exc()})
        traceback.print_exc()
    result['status']='PASS' if not result['failures'] else 'FAIL'
    result['passCount']=sum(x['passed'] for x in result['checks'])
    result['failCount']=len(result['failures'])
    (output/'K58_VISUAL_RESULT.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({k:result[k] for k in ('status','passCount','failCount')},ensure_ascii=False),flush=True)
    return 0 if result['status']=='PASS' else 1

if __name__=='__main__':
    raise SystemExit(main())
