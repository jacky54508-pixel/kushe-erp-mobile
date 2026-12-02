#!/usr/bin/env python3
"""One-time visual check of the K38.1 AR clipping fix in an owned fake profile.

Uses the existing K35 real-app bootstrap and its synthetic K30/K28 records.
Only a stylesheet is changed after the baseline; no financial writer is called.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import traceback

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k35-tests'))
import interface_acceptance as ui

BASE = '41770c5eda1243b52d3086238f273b2ee4963cf0'
CSS = 'assets/css/receivable-detail-k342.css'
RECORDS = {'retention': 'SYN-K30-BILL-A-AR', 'no-retention': 'SYN-K30-HISTORY-AR'}
WIDTHS = (1641, 1366, 1024, 390)

MEASURE = r'''record => {
  const visible=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'&&e.getClientRects().length>0;};
  const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width};};
  const clipping=e=>{
    let left=0,right=innerWidth;
    for(let p=e.parentElement;p;p=p.parentElement){
      if(/^(hidden|clip|auto|scroll)$/.test(getComputedStyle(p).overflowX)){
        const r=p.getBoundingClientRect();left=Math.max(left,r.left+p.clientLeft);right=Math.min(right,r.left+p.clientLeft+p.clientWidth);
      }
    }
    const r=e.getBoundingClientRect();return {left,right,outside:r.left<left-1||r.right>right+1,excess:Math.max(0,r.right-right)};
  };
  const cards=[...record.querySelectorAll('.ar-k342-ledger.is-summary .receivable-detail-summary tr')].filter(visible).map(e=>({text:e.innerText,rect:rect(e),clip:clipping(e)}));
  const wrappers=[...record.querySelectorAll('.ar-k342-ledger > .receipt-history-scroll')].filter(visible).map(e=>({rect:rect(e),clip:clipping(e),clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,overflowX:getComputedStyle(e).overflowX}));
  const controls=[...record.querySelectorAll('button,summary,.ar-k342-metric')].filter(visible).filter(e=>!e.closest('.receipt-history-scroll')).map(e=>({text:e.innerText,rect:rect(e)}));
  return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,record:rect(record),cards,wrappers,
    clippedCards:cards.filter(x=>x.clip.outside),clippedWrappers:wrappers.filter(x=>x.clip.outside),
    outsideControls:controls.filter(x=>x.rect.left < -1||x.rect.right>innerWidth+1),
    visibleAmounts:[...record.querySelectorAll('.ar-k342-metric dd')].filter(visible).map(e=>e.textContent)};
}'''

SEMANTICS = r'''record => ({
  text:record.textContent,
  buttons:[...record.querySelectorAll('button')].map(e=>({text:e.textContent,disabled:e.disabled,type:e.type,attributes:[...e.attributes].map(a=>[a.name,a.value])})),
  summaries:[...record.querySelectorAll('summary')].map(e=>e.textContent),
  amounts:[...record.querySelectorAll('.ar-k342-metric dd,.receivable-detail-summary td')].map(e=>e.textContent)
})'''


def sha(value):
    return hashlib.sha256(value).hexdigest()


def dump(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


def state(page):
    return {'durable': ui.finance.raw(page), 'public': ui.finance.public(page)}


def open_record(page, arid):
    record = page.locator('[data-ar-record="ar:' + arid + '"]')
    record.wait_for(state='attached')
    ancestors = record.locator('xpath=ancestor::details').all()
    ancestors.sort(key=lambda x: x.evaluate('(e)=>{let n=0;while(e.parentElement){n++;e=e.parentElement;}return n;}'))
    for parent in ancestors:
        if not parent.evaluate('e=>e.open'):
            parent.locator(':scope > summary').click()
    if not record.evaluate('e=>e.open'):
        record.locator(':scope > summary').click()
    record.locator('.ar-k3444-finance-hero').wait_for(state='visible')
    return record


def screenshot(record, report, name, mobile):
    target = record if mobile else record.locator('.ar-k342-ledger.is-summary')
    target.scroll_into_view_if_needed()
    filename = name + '.png'
    target.screenshot(path=report.qa / filename)
    return 'screenshots/' + filename


def check_width(browser, server, report, width, styles, scripts, body, baseline_css, candidate_css):
    mobile = width == 390
    name = ('mobile-' if mobile else 'desktop-') + str(width)
    server.resources['/' + CSS] = (baseline_css, 'text/css; charset=utf-8')
    with browser.new_context(viewport={'width': width, 'height': 1000 if not mobile else 844},
                             is_mobile=mobile, has_touch=mobile, service_workers='block') as context:
        page = ui.seed_and_install(context, server, report, name, styles, scripts, body)
        nav_device = 'mobile' if page.locator('#mobileMenuButton').is_visible() else 'desktop'
        ui.navigate(page, nav_device, 'receivables')
        if mobile:
            page.locator('.mobile-filter-views:visible').get_by_role('button', name='全部', exact=True).click()
        else:
            page.locator('[data-receivable-view="all"]:visible').first.click()
        records = {label: open_record(page, arid) for label, arid in RECORDS.items()}
        if not mobile:
            for record in records.values():
                for ledger in record.locator('.ar-k342-ledger.is-history').all():
                    if not ledger.evaluate('e=>e.open'):
                        ledger.locator(':scope > summary').click()
        else:
            for record in records.values():
                history = record.locator('.ar-mobile .ar-k342-mobile-history')
                if history.count() and not history.first.evaluate('e=>e.open'):
                    history.first.locator(':scope > summary').click()
        before = state(page)
        dump(report.output / (name + '-storage-before.json'), before)
        semantics = {label: record.evaluate(SEMANTICS) for label, record in records.items()}
        page.evaluate('''() => {window.__k381Buttons=[...document.querySelectorAll('#receivablesApp button')].map(e=>[e,e.onclick,e.disabled]);}''')
        measurements = {label: {'before': record.evaluate(MEASURE)} for label, record in records.items()}
        for label, record in records.items():
            if width == 1641 or mobile:
                measurements[label]['beforeScreenshot'] = screenshot(record, report, name + '-' + label + '-before', mobile)
            if not mobile:
                report.check(name + ' ' + label + ' reproduces baseline summary clipping',
                             bool(measurements[label]['before']['clippedCards']), measurements[label]['before'])
        # Replace the real stylesheet in its existing cascade position, keeping
        # the exact same DOM, handlers, application objects and synthetic state.
        server.resources['/' + CSS] = (candidate_css, 'text/css; charset=utf-8')
        page.evaluate('''path => new Promise((resolve,reject) => {
          const link=[...document.querySelectorAll('link[rel=stylesheet]')].find(e=>new URL(e.href).pathname==='/'+path);
          if(!link){reject(Error('Expected real stylesheet missing'));return;}
          link.onload=()=>resolve(true);link.onerror=()=>reject(Error('Candidate stylesheet failed to load'));
          link.href='/'+path+'?k381-layout-candidate=1';
        })''', CSS)
        page.evaluate('() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
        for label, record in records.items():
            result = record.evaluate(MEASURE)
            measurements[label]['after'] = result
            report.check(name + ' ' + label + ' preserves labels, displayed amounts and controls',
                         record.evaluate(SEMANTICS) == semantics[label])
            report.check(name + ' ' + label + ' fits viewport without page overflow',
                         result['documentWidth'] <= width + 1 and not result['outsideControls'], result)
            if not mobile:
                report.check(name + ' ' + label + ' summary and history wrappers stay inside clipping ancestors',
                             bool(result['cards']) and not result['clippedCards'] and not result['clippedWrappers'], result)
            else:
                report.check(name + ' ' + label + ' retains four mobile balance cards', len(result['visibleAmounts']) == 4)
            if width == 1641 or mobile:
                measurements[label]['afterScreenshot'] = screenshot(record, report, name + '-' + label + '-after', mobile)
        report.check(name + ' preserves the original button nodes and handlers', page.evaluate('''() =>
          __k381Buttons.every(([e,handler,disabled])=>e.isConnected&&e.onclick===handler&&e.disabled===disabled)'''))
        if width == 1024:
            scroll = records['retention'].locator('.ar-k342-ledger.is-history .receipt-history-scroll').first
            # The original synthetic history fits at this width. Verify normal
            # right-edge access, then create an explicit temporary wide-table
            # layout condition without changing any content or Store records.
            result = scroll.evaluate('''e=>{
              const table=e.querySelector('table'),last=table.querySelector('tbody tr:last-child td:last-child');
              const style=table.getAttribute('style'),original=e.scrollLeft;
              const marker='data-k381-width-stress',oldMarker=table.getAttribute(marker),rule=document.createElement('style');
              const measure=()=>{e.scrollLeft=e.scrollWidth;const r=e.getBoundingClientRect(),c=last.getBoundingClientRect();
                return {clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,moved:e.scrollLeft,
                  overflow:getComputedStyle(e).overflowX,lastColumnVisible:c.left>=r.left-1&&c.right<=r.left+e.clientLeft+e.clientWidth+1};};
              const normal=measure();let wide;
              try{
                table.setAttribute(marker,'true');
                rule.textContent='table['+marker+'="true"]{min-width:'+(e.clientWidth+240)+'px!important}';
                document.head.append(rule);wide=measure();
              } finally {
                rule.remove();
                if(oldMarker===null)table.removeAttribute(marker);else table.setAttribute(marker,oldMarker);
                e.scrollLeft=original;
              }
              return {normal,syntheticWidthStress:wide,originalStyle:style,restoredStyleValue:table.getAttribute('style'),
                restoredStyle:table.getAttribute('style')===style,restoredScroll:e.scrollLeft===original,
                removedStress:!rule.isConnected&&table.getAttribute(marker)===oldMarker};
            }''')
            report.check(name + ' normal receipt history keeps its last column reachable',
                         result['normal']['lastColumnVisible'] and result['normal']['overflow'] == 'auto', result['normal'])
            wide = result['syntheticWidthStress']
            report.check(name + ' explicit synthetic wide history retains internal horizontal scrolling',
                         wide['scrollWidth'] > wide['clientWidth'] and wide['moved'] > 0
                         and wide['overflow'] == 'auto' and wide['lastColumnVisible'], wide)
            report.check(name + ' width stress restores original DOM style, scroll and text',
                         result['restoredStyle'] and result['restoredScroll'] and result['removedStress']
                         and records['retention'].evaluate(SEMANTICS) == semantics['retention'], result)
            measurements['historyScroll'] = result
        after = state(page)
        dump(report.output / (name + '-storage-after.json'), after)
        report.check(name + ' all readonly layout checks preserve raw fixture storage and public state', before == after)
        report.data['viewports'].append({'name': name, 'width': width, 'measurements': measurements,
                                        'rawStorageEqual': before == after,
                                        'beforeDigest': ui.digest(before), 'afterDigest': ui.digest(after)})
        report.flush()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    report = ui.Report(args.output.resolve())
    baseline_css = subprocess.check_output(['git', 'show', BASE + ':' + CSS], cwd=ROOT)
    candidate_css = (ROOT / CSS).read_bytes()
    head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    report.data.update(schema='k381-ar-clipping-visual-check-v1', headCommit=head, baselineCommit=BASE,
                       baselineCssSha256=sha(baseline_css), candidateCssSha256=sha(candidate_css),
                       viewports=[], fixture='unchanged K35 real index DOM with existing synthetic K30/K28 seed',
                       limitation='Synthetic isolated layout verification; no production login or user data.')
    try:
        report.check('candidate stylesheet differs from released baseline', baseline_css != candidate_css)
        styles, scripts, body = ui.paths_and_dom()
        with ui.make_server(styles, scripts) as server, sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                for width in WIDTHS:
                    check_width(browser, server, report, width, styles, scripts, body, baseline_css, candidate_css)
            finally:
                browser.close()
        report.check('no external requests or application errors', not report.data['externalRequests'] and not report.data['pageErrors'])
        report.data['status'] = 'PASS' if not report.data['failures'] else 'FAIL'
    except Exception:
        report.data['status'] = 'FAIL'
        report.data['exception'] = traceback.format_exc()
        print(report.data['exception'], flush=True)
    finally:
        report.flush()
    print(json.dumps({'status': report.data['status'], 'headCommit': head,
                      'checks': report.data['passCount'], 'failures': report.data['failCount']}, ensure_ascii=False))
    return 0 if report.data['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
