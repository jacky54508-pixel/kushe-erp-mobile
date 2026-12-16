#!/usr/bin/env python3
"""K68-02: actual read-only payment markup and workforce action template.
Uses fabricated records in isolated Chromium, never production auth or cloud.
"""
import json
import subprocess
import traceback
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[1]
EVIDENCE=Path('/tmp/k68-02-evidence')
EVIDENCE.mkdir(parents=True,exist_ok=True)

NODE=r"""
const fs=require('fs'),assert=require('node:assert/strict');
const a=require('./assets/js/payment-compact-k592.js');
const b=require('./assets/js/payment-review-k62.js');
const c=require('./assets/js/payment-priority-k63.js');
const keys=['confirmedPast','estimatedPast','soon','missing','review'];
const empty=Object.fromEntries(keys.map(k=>[k,[]]));
const A={month:27300000,soon:0,overdue:23310000,missing:13,review:4,
monthGroups:[],soonGroups:[],overdueGroups:[],missingGroups:[]};
const B={today:'2026-12-16',until:'2026-12-23',lists:empty,
totals:{confirmedPast:23310000,estimatedPast:85270500,soon:0,missing:101772900,review:0}};
const C={today:'2026-12-16',groups:empty,counts:{confirmedPast:2,estimatedPast:2,soon:0,missing:13,review:4},
totals:{confirmedPast:23310000,estimatedPast:85270500,soon:0,missing:101772900,review:null},totalKnown:112077900};
const source=fs.readFileSync('assets/js/commissions.js','utf8');
const start=source.indexOf('<div class="workforce-heading-actions k68-workforce-actions">');
const tail='</details>\n        </div>';
const end=source.indexOf(tail,start+1);
assert.ok(start>=0&&end>start,'Expected workforce header not found');
const fragment=source.slice(start,end+tail.length);
const render=role=>new Function('window','return '+String.fromCharCode(96)+fragment+String.fromCharCode(96))({
  KusheAuthGate:{companyContext:()=>({role})}
});
const owner=render('owner'),staff=render('staff');
for(const id of ['addCommission','manualCommission','openCommissionAgreements',
 'openCommissionAudit','openCommissionCorrectionReview'])assert.ok(owner.includes('id="'+id+'"'),id);
assert.equal(staff.includes('id="openCommissionCorrectionReview"'),false);
process.stdout.write(JSON.stringify({
  payment:[a.markup(A),b.markup(B),c.markup(C)].join('\n'),
  owner,staff
}));
"""

def check(name,condition,detail=None):
    assert condition,name+(': '+repr(detail)[:500] if detail is not None else '')

def run():
    font=subprocess.check_output(['fc-match','-f','%{family}\n',
        'Noto Sans TC:lang=zh-tw'],text=True).strip()
    check('Traditional Chinese font verified','Noto Sans CJK TC' in font,font)
    data=json.loads(subprocess.check_output(['node','-e',NODE],cwd=ROOT,text=True))
    results=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(headless=True)
        try:
            for name,width in [('desktop',1440),('tablet',780),
                               ('mobile',390),('narrow',320)]:
                page=browser.new_page(viewport={'width':width,'height':1000},
                    locale='zh-TW',timezone_id='Asia/Taipei',service_workers='block')
                try:
                    html=('<html lang="zh-Hant"><head><meta charset="utf-8">'
                         '<meta name="viewport" content="width=device-width,initial-scale=1"></head>'
                         '<body style="margin:0"><main id="projectsApp">'+data['payment']+'</main>'
                         '<section id="commissionsApp"><section class="workforce-heading">'+
                         data['owner']+'</section></section><button id="unrelated" type="button">外部按鈕</button>'
                         '</body></html>')
                    page.set_content(html)
                    for css in ['app.css','payment-compact-k592.css','payment-review-k62.css',
                         'payment-priority-k63.css','payment-board-k68.css',
                         'payment-workbench-k68.css','workforce-actions-k68.css']:
                        page.add_style_tag(path=str(ROOT/'assets/css'/css))
                    old_amounts=page.locator('.k592-card strong').all_text_contents()
                    old_reviews=page.locator('.k62-tile strong').all_text_contents()
                    unrelated=page.locator('#unrelated').evaluate(
                        '(e)=>[getComputedStyle(e).backgroundColor,getComputedStyle(e).borderRadius]')
                    page.evaluate("""()=>{
                      window.__k68Calls=[];
                      for(const tile of document.querySelectorAll('.k62-tile')){
                        tile.addEventListener('click',()=>{
                          window.__k68Calls.push(tile.dataset.k62Select);
                          for(const other of document.querySelectorAll('.k62-tile'))
                            other.setAttribute('aria-pressed',String(other===tile));
                          document.querySelector('[data-k62-details]').hidden=false;
                        });
                      }
                    }""")
                    page.add_script_tag(path=str(ROOT/'assets/js/payment-workbench-k68.js'))
                    check(name+' source workbench mounted',
                        page.evaluate("()=>window.KushePaymentWorkbenchK68.mount('#projectsApp')") is True)
                    check(name+' unchanged original K592 amounts',old_amounts==page.locator('.k592-card strong').all_text_contents())
                    check(name+' unchanged original K62 amounts',old_reviews==page.locator('.k62-tile strong').all_text_contents())
                    check(name+' original tiles retained',page.locator('.k62-tile').count()==5)
                    check(name+' five interactive worklist entries',page.locator('.k68-task-row').count()==5)
                    check(name+' originals visually hidden',
                        page.locator('.k62-grid').evaluate('(e)=>getComputedStyle(e).display')=='none')
                    check(name+' K63 hidden until expanded',not page.locator('.k63-panel').is_visible())
                    check(name+' core financial text remains',
                        'NT$273,000' in page.locator('#projectsApp').inner_text()
                        and 'NT$233,100' in page.locator('#projectsApp').inner_text()
                        and 'NT$852,705' in page.locator('#projectsApp').inner_text())
                    page.locator('[data-k68-task="confirmedPast"]').click()
                    check(name+' K62 click forwarded',page.evaluate('()=>window.__k68Calls')==['confirmedPast'])
                    check(name+' K62 original selection updated',
                        page.locator('[data-k62-select="confirmedPast"]').get_attribute('aria-pressed')=='true')
                    check(name+' source detail opened',
                        page.locator('[data-k62-details]').get_attribute('hidden') is None)
                    page.locator('.k68-advanced-toggle').click()
                    check(name+' K63 advanced available',page.locator('.k63-panel').is_visible())
                    page.locator('.k68-advanced-toggle').click()
                    check(name+' K63 advanced can collapse',not page.locator('.k63-panel').is_visible())
                    check(name+' safe repeated mount',
                        page.evaluate("()=>window.KushePaymentWorkbenchK68.mount('#projectsApp')") is True
                        and page.locator('.k68-task-row').count()==5)
                    check(name+' owner-only history button exists',
                        page.locator('#openCommissionCorrectionReview').count()==1)
                    check(name+' primary daily operation visible',
                        page.locator('#addCommission').is_visible())
                    check(name+' advanced actions default collapsed',
                        not page.locator('#manualCommission').is_visible())
                    page.locator('.k68-workforce-more summary').click()
                    check(name+' all owner actions retained',
                        all(page.locator('#'+x).is_visible() for x in
                            ['manualCommission','openCommissionAudit','openCommissionAgreements',
                            'openCommissionCorrectionReview']))
                    # K68-02B: check actual absolute menu/action bounds at all viewports.
                    # Document scrollWidth alone misses offscreen positioned descendants.
                    bounds=page.evaluate("""() => {
                      const rect=e=>{
                        const r=e.getBoundingClientRect();
                        return {left:r.left,right:r.right,top:r.top,bottom:r.bottom};
                      };
                      return {
                        viewport:window.innerWidth,
                        actions:rect(document.querySelector('.k68-workforce-actions')),
                        trigger:rect(document.querySelector('.k68-workforce-more summary')),
                        menu:rect(document.querySelector('.k68-workforce-menu')),
                        buttons:Array.from(document.querySelectorAll(
                            '.k68-workforce-menu button')).map(rect)
                      };
                    }""")
                    menu=bounds['menu']; parent=bounds['actions']
                    check(name+' expanded menu fully inside viewport',
                          all(r['left']>=-1 and r['right']<=width+1 for r in
                              [menu,*bounds['buttons']]),bounds)
                    check(name+' menu anchored within workforce action row',
                          menu['left']>=parent['left']-1 and
                          menu['right']<=parent['right']+1 and
                          menu['top']>=bounds['trigger']['bottom']-1,bounds)
                    page.locator('.k68-workforce-more summary').click()
                    check(name+' collapsed menu hides original advanced buttons',
                          not page.locator('#manualCommission').is_visible())
                    page.locator('.k68-workforce-more summary').click()
                    check(name+' external button style unchanged',
                        unrelated==page.locator('#unrelated').evaluate(
                         '(e)=>[getComputedStyle(e).backgroundColor,getComputedStyle(e).borderRadius]'))
                    check(name+' no horizontal overflow',
                        page.evaluate("""()=>{
                          return document.documentElement.scrollWidth <= window.innerWidth+2
                            && Array.from(document.querySelectorAll(
                              '#projectsApp > .k592-panel,#projectsApp > .k62-panel'))
                              .every(e=>e.scrollWidth<=e.clientWidth+2);
                        }"""))
                    page.locator('#projectsApp').screenshot(path=str(EVIDENCE/(name+'-payments.png')))
                    page.locator('#commissionsApp').screenshot(path=str(EVIDENCE/(name+'-workforce.png')))
                    results.append({'device':name,'width':width,'status':'PASS'})
                    print('PASS K68-02',name,'collection worklist and workforce entry',flush=True)
                except Exception:
                    page.screenshot(path=str(EVIDENCE/(name+'-FAIL.png')))
                    raise
                finally:
                    page.close()
        finally:
            browser.close()
    (EVIDENCE/'RESULT.json').write_text(json.dumps({
      'status':'PASS','syntheticOnly':True,'actualBusinessData':False,
      'remoteAccess':False,'bankOrStoreWrites':False,'font':font,
      'results':results},ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('PASS K68-02 four viewport workbench acceptance')

if __name__=='__main__':
    try:run()
    except Exception:
        print('FAIL K68-02',traceback.format_exc(),flush=True)
        raise
