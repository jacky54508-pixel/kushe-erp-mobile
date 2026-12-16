#!/usr/bin/env python3
"""K68-01A: render actual K59.2/K62/K63 markup with invented records only.
Visual tests run in disposable Chromium: no auth, cloud, Store or business writers.
"""
import json
import subprocess
import traceback
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
EVIDENCE=Path('/tmp/k68-01a-evidence')
EVIDENCE.mkdir(parents=True,exist_ok=True)
CASES=[]
NODE=r"""
const a=require('./assets/js/payment-compact-k592.js');
const b=require('./assets/js/payment-review-k62.js');
const c=require('./assets/js/payment-priority-k63.js');
const keys=['confirmedPast','estimatedPast','soon','missing','review'];
const empty=Object.fromEntries(keys.map(k=>[k,[]]));
const A={month:27300000,soon:0,overdue:23310000,missing:13,review:4,
  monthGroups:[],soonGroups:[],overdueGroups:[],missingGroups:[]};
const B={today:'2026-12-16',until:'2026-12-23',lists:empty,
  totals:{confirmedPast:23310000,estimatedPast:85270500,soon:0,missing:101772900,review:0}};
const C={today:'2026-12-16',groups:empty,
  counts:{confirmedPast:2,estimatedPast:2,soon:0,missing:13,review:4},
  totals:{confirmedPast:23310000,estimatedPast:85270500,soon:0,missing:101772900,review:null},
  totalKnown:112077900};
process.stdout.write([a.markup(A),b.markup(B),c.markup(C)].join('\n'));
"""

def check(name,good,details=None):
    assert good,name+(': '+repr(details)[:600] if details is not None else '')

def main():
    # Fail closed unless Linux fontconfig resolves actual Traditional Chinese glyphs.
    # A fallback Latin-only font renders tofu squares despite all UI metrics passing.
    font_match=subprocess.check_output(
      ['fc-match','-f','%{family}\n','Noto Sans TC:lang=zh-tw'],
      text=True).strip()
    check('CJK TC fontconfig fallback', 'Noto Sans CJK TC' in font_match, font_match)
    font_inventory=subprocess.check_output(
      ['fc-list',':lang=zh','family'],text=True)
    check('Actual CJK TC font file installed',
          'Noto Sans CJK TC' in font_inventory)
    print('PASS K68-01C verified installed Traditional Chinese Noto Sans CJK TC',flush=True)
    markup=subprocess.check_output(['node','-e',NODE],cwd=ROOT,text=True)
    for token in ['class="k592-panel','class="k62-panel','class="k63-panel',
                  'data-k592-ar','data-k62-ar','data-k63-ar']:
        check('original-markup-'+token,token in markup)
    html=('<html lang="zh-Hant"><head><meta charset="UTF-8">'
      '<meta name="viewport" content="width=device-width,initial-scale=1"></head>'
      '<body style="margin:0"><button id="untouched" type="button">External button</button>'
      '<main id="projectsApp" style="width:100%;max-width:100%">'+markup+'</main></body></html>')
    with sync_playwright() as p:
        browser=p.chromium.launch(headless=True)
        try:
            for label,width,expected in [('desktop',1440,5),('tablet',780,3),
                                         ('mobile',390,2),('narrow',320,1)]:
                page=browser.new_page(viewport={'width':width,'height':940},
                                       locale='zh-TW',timezone_id='Asia/Taipei',
                                       service_workers='block')
                page.set_content(html)
                for filename in ['app.css','payment-compact-k592.css',
                                 'payment-review-k62.css','payment-priority-k63.css']:
                    page.add_style_tag(path=str(ROOT/'assets/css'/filename))
                original_text=page.locator('#projectsApp').inner_text()
                unrelated=page.locator('#untouched').evaluate(
                  '(e)=>[getComputedStyle(e).backgroundColor,getComputedStyle(e).borderRadius]')
                page.add_style_tag(path=str(ROOT/'assets/css/payment-board-k68.css'))
                check(label+' visible text preserved',original_text==page.locator('#projectsApp').inner_text())
                check(label+' original module and action count',
                      all(page.locator(selector).count()==count for selector,count in [
                        ('#projectsApp>.k592-panel',1),('#projectsApp>.k62-panel',1),
                        ('#projectsApp>.k63-panel',1),('.k592-card',4),('.k62-tile',5),
                        ('.k63-tile',5),('[data-k592-original]',1),
                        ('[data-k592-ar]',1),('[data-k62-ar]',1),('[data-k63-ar]',1)]))
                check(label+' originally collapsed detail stays hidden',
                      all(page.locator(selector).evaluate('(e)=>getComputedStyle(e).display')=='none'
                        for selector in ('[data-k592-details]','[data-k62-details]','[data-k63-detail]')))
                check(label+' unrelated button untouched',
                    unrelated==page.locator('#untouched').evaluate(
                     '(e)=>[getComputedStyle(e).backgroundColor,getComputedStyle(e).borderRadius]'))
                for selector in ['.k592-panel > footer > button','.k62-panel > footer > button',
                                 '.k63-panel > footer > button']:
                    style=page.locator(selector).first.evaluate("""(e)=>{
                      const s=getComputedStyle(e);
                      return {minHeight:parseFloat(s.minHeight),radius:parseFloat(s.borderTopLeftRadius),
                        display:s.display,border:s.borderTopStyle}
                    }""")
                    check(label+' styled action '+selector,
                         style['minHeight']>=40 and style['radius']>=9
                         and style['display'] in ('flex','inline-flex') and style['border']=='solid',style)
                columns=page.locator('.k62-grid').evaluate(
                     "(e)=>getComputedStyle(e).gridTemplateColumns.trim().split(/\\s+/).length")
                check(label+' responsive columns',columns==expected,{'found':columns,'expected':expected})
                check(label+' no horizontal overflow',
                      page.evaluate("""()=>[...document.querySelectorAll(
                        '#projectsApp>.k592-panel,#projectsApp>.k62-panel,#projectsApp>.k63-panel')]
                        .every(e=>e.scrollWidth<=e.clientWidth+2)
                        && document.documentElement.scrollWidth<=window.innerWidth+2"""))
                check(label+' original CJK labels exist',
                  '工程款收款管理' in original_text and '收款待核對與到期提醒' in original_text)
                check(label+' numerical labels unchanged',
                  'NT$273,000' in original_text and 'NT$233,100' in original_text
                  and 'NT$852,705' in original_text and '13 張' in original_text)
                page.locator('#projectsApp').screenshot(path=str(EVIDENCE/(label+'.png')))
                CASES.append({'width':width,'device':label,'k62Columns':columns,'result':'PASS'})
                print('PASS K68-01A',label,'K592/K62/K63 CSS only',flush=True)
                page.close()
        finally:browser.close()
    (EVIDENCE/'RESULT.json').write_text(json.dumps({
       'schema':'k68-01c-cjk-verified-payment-presentation-v1','syntheticOnly':True,
       'fontFamilyVerified':font_match,
       'realDataTouched':False,'remoteConnected':False,'businessJsUnchanged':True,
       'cases':CASES,'status':'PASS'
    },ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print('PASS K68-01A four viewport UI regression checks')

if __name__=='__main__':
    try:main()
    except Exception:
        print('FAIL K68-01A',traceback.format_exc(),flush=True)
        raise
