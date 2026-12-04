#!/usr/bin/env python3
"""Real billing lists, untouched Store/handlers, owned synthetic profiles only."""
import argparse
import hashlib
import importlib
import json
from pathlib import Path
import subprocess
import sys
import traceback

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
BASE = '0ccaeea2eb6c4aa6f28a9f9c2fb6c673b93e9048'
WIDTHS = [1642, 1440, 1366, 1024, 821, 390, 360]
PROFILES = [str(w) for w in WIDTHS]+['1440-fallback']
TABLE = '#billingsApp > .billing-desktop-list > .commission-table-wrap > .billing-list-table'
LONG_CUSTOMER = '合成中央商務建築工程管理股份有限公司第三期整合規劃部門'
LONG_PROJECT = '合成中央商務住宅第三期東側公共設施外牆修繕－ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
LARGE = 'SYN-K43-LARGE'
COMPANION = 'SYN-K43-COMPANION'
ACTIONS = ['data-billing-detail', 'data-billing-discount-readonly', 'data-billing-edit',
           'data-billing-delete', 'data-bg-expand', 'data-bg-edit', 'data-bg-pdf',
           'data-bg-original-pdf', 'data-bg-discount', 'data-bg-history']


def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2)+'\n')


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True,
                                     separators=(',', ':')).encode()).hexdigest()


class Report:
    def __init__(self, output, mode):
        self.output = output
        self.qa = output/'screenshots'
        self.qa.mkdir(parents=True, exist_ok=True)
        self.data = {'schema': 'k43-billing-responsive-ui-v1', 'status': 'RUNNING',
                     'mode': mode, 'baseCommit': BASE, 'widths': WIDTHS, 'profiles': PROFILES, 'checks': [],
                     'cases': [], 'failures': [], 'externalRequests': [], 'pageErrors': [],
                     'storageEvidence': {}, 'signatures': {}, 'commits': 0,
                     'productionDataTouched': False, 'syntheticOnly': True,
                     'businessHandlersReplaced': False, 'originalTestsModified': False,
                     'realAuthenticationTested': False, 'remoteSyncTested': False}

    def check(self, name, condition, details=None, category='behavior'):
        item = {'name': name, 'passed': bool(condition), 'category': category}
        if details is not None:
            item['details'] = details
        self.data['checks'].append(item)
        if not condition:
            self.data['failures'].append(item)
            print('FAIL', name, flush=True)
        return bool(condition)

    def flush(self):
        self.data['passCount'] = sum(c['passed'] for c in self.data['checks'])
        self.data['failCount'] = sum(not c['passed'] for c in self.data['checks'])
        dump(self.output/'RESULT.json', self.data)


SIGNATURE = r'''(root,args)=>{
 const text=e=>(e.textContent||'').replace(/\s+/g,' ').trim();
 const controls=e=>[...e.querySelectorAll('button')].map(b=>({
   hooks:args.actions.filter(a=>b.hasAttribute(a)).map(a=>[a,b.getAttribute(a)]),
   text:text(b),disabled:b.disabled,handler:String(b.onclick)
 })).filter(x=>x.hooks.length);
 const row=r=>({id:r.dataset.bgGroup||r.querySelector('[data-billing-detail]')?.dataset.billingDetail,
   cells:[...r.cells].map(text),actions:controls(r),
   selections:[...r.querySelectorAll('[data-billing-bundle-select]')].map(e=>({
     id:e.dataset.billingBundleSelect,checked:e.checked,disabled:e.disabled}))});
 const table=root.querySelector('.billing-desktop-list > .commission-table-wrap > .billing-list-table');
 return {
   headers:[...table.tHead.rows[0].cells].map(text),
   rows:[...table.tBodies[0].children].filter(r=>r.cells.length===13).map(row),
   nested:[...root.querySelectorAll('.bg-source-table > tbody > tr')].filter(r=>r.cells.length===4).map(row),
   mobile:[...root.querySelectorAll('.mobile-billings > .mobile-billing-card')].map(c=>({
     id:c.querySelector('[data-billing-detail]')?.dataset.billingDetail,text:text(c),actions:controls(c),
     selections:[...c.querySelectorAll('[data-billing-bundle-select]')].map(e=>({
       id:e.dataset.billingBundleSelect,checked:e.checked,disabled:e.disabled}))})),
   mobileGroups:[...root.querySelectorAll('.mobile-billings > .bg-group-mobile')].map(c=>({
     id:c.dataset.bgGroup,text:text(c),actions:controls(c)}))
 };
}'''

GEOMETRY = r'''root=>{
 const box=e=>{const b=e.getBoundingClientRect();return {
   left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height};};
 const exposed=e=>{
   if(!e||!e.getClientRects().length)return false;
   const b=box(e),s=getComputedStyle(e);
   if(!b.width||!b.height||s.display==='none'||s.visibility==='hidden')return false;
   for(let p=e;p&&p!==root;p=p.parentElement){
     if(p.hidden||getComputedStyle(p).display==='none')return false;
     if(p.tagName==='DETAILS'&&!p.open&&!p.querySelector(':scope > summary')?.contains(e))return false;
   }return true;
 };
 const textNodes=cell=>{
   const out=[],walker=document.createTreeWalker(cell,NodeFilter.SHOW_TEXT);let n;
   while(n=walker.nextNode()){
     if(!n.textContent.trim()||!exposed(n.parentElement))continue;
     const range=document.createRange();range.selectNodeContents(n);
     const rects=[...range.getClientRects()].filter(r=>r.width>.1&&r.height>.1);
     let left=box(cell).left,right=box(cell).right,ellipsis=false;
     for(let e=n.parentElement;e&&cell.contains(e);e=e.parentElement){
       const s=getComputedStyle(e),b=box(e);
       if(/^(hidden|clip|auto|scroll)$/.test(s.overflowX)){left=Math.max(left,b.left);right=Math.min(right,b.right);}
       if(s.textOverflow==='ellipsis')ellipsis=true;
       if(e===cell)break;
     }
     out.push({text:n.textContent.trim(),fontSize:parseFloat(getComputedStyle(n.parentElement).fontSize),
       lines:[...new Set(rects.map(r=>Math.round(r.top*2)/2))].length,
       complete:rects.length>0&&!ellipsis&&rects.every(r=>r.left>=left-1.25&&r.right<=right+1.25),
       rects:rects.map(r=>({left:r.left,right:r.right,top:r.top,bottom:r.bottom})),left,right});
   }return out;
 };
 const table=root.querySelector('.billing-desktop-list > .commission-table-wrap > .billing-list-table'),
   wrapper=table.parentElement, desktop=exposed(table);
 const rows=desktop?[...table.tBodies[0].children].filter(r=>exposed(r)&&r.cells.length===13):[];
 const measured=rows.map(r=>{
   const cells=[...r.cells].map((c,i)=>({index:i,box:box(c),visible:exposed(c),
     fontSize:parseFloat(getComputedStyle(c).fontSize),text:textNodes(c),
     label:getComputedStyle(c,'::before').content,labelFont:parseFloat(getComputedStyle(c,'::before').fontSize)}));
   const overlap=[];
   for(let i=0;i<cells.length;i++)for(let j=i+1;j<cells.length;j++){
     const a=cells[i].box,b=cells[j].box;
     if(Math.min(a.right,b.right)-Math.max(a.left,b.left)>1.25&&
        Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1.25)overlap.push([i,j]);
   }
   return {id:r.dataset.bgGroup||r.querySelector('[data-billing-detail]')?.dataset.billingDetail,
     box:box(r),cells,overlap,scrollWidth:r.scrollWidth,clientWidth:r.clientWidth};
 });
 const nested=[...root.querySelectorAll('.bg-source-table')].filter(exposed).map(t=>({
   box:box(t),scrollWidth:t.scrollWidth,clientWidth:t.clientWidth,
   cells:[...t.querySelectorAll('tbody > tr > td')].filter(exposed).map(c=>({box:box(c),text:textNodes(c)}))}));
 const mobile=[...root.querySelectorAll('.mobile-billing-card,.bg-group-mobile')].filter(exposed).map(c=>({
   box:box(c),scrollWidth:c.scrollWidth,clientWidth:c.clientWidth,text:textNodes(c)}));
 const activeScrolls=[...root.querySelectorAll('*')].filter(exposed)
  .filter(e=>/^(auto|scroll)$/.test(getComputedStyle(e).overflowX)&&e.scrollWidth>e.clientWidth+1)
  .map(e=>({className:e.className,clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,box:box(e)}));
 const sidebar=document.querySelector('#sidebar');
 return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,
   sidebar:sidebar?{visible:exposed(sidebar),box:box(sidebar)}:null,
   desktop,table:{box:box(table),scrollWidth:table.scrollWidth,clientWidth:table.clientWidth},
   wrapper:{box:box(wrapper),scrollWidth:wrapper.scrollWidth,clientWidth:wrapper.clientWidth},
   rows:measured,nested,mobile,activeScrolls};
}'''


def capture(page):
    return page.locator('#billingsApp').evaluate(SIGNATURE, {'actions': ACTIONS})


def measure(page, report, label):
    g = page.locator('#billingsApp').evaluate(GEOMETRY)
    dump(report.output/(label+'-geometry.json'), g)
    report.check(label+' document fits viewport', g['documentWidth'] <= g['viewport']+1, category='layout')
    if g['desktop']:
        report.check(label+' populated visible thirteen-column rows', bool(g['rows']))
        if g['viewport'] >= 1366:
            report.check(label+' actual available width includes the expanded sidebar',
                         g['sidebar']['visible'] and g['sidebar']['box']['width'] > 100 and
                         g['wrapper']['box']['left'] >= g['sidebar']['box']['right']-1)
        report.check(label+' entire billing table needs no horizontal scroll',
                     g['table']['scrollWidth'] <= g['table']['clientWidth']+1 and
                     g['wrapper']['scrollWidth'] <= g['wrapper']['clientWidth']+1,
                     {'table': g['table'], 'wrapper': g['wrapper']}, category='layout')
        report.check(label+' every original cell remains visible without overlap',
                     all(len(r['cells']) == 13 and all(c['visible'] for c in r['cells']) and not r['overlap']
                         for r in g['rows']), category='layout')
        report.check(label+' names invoices statuses and controls have complete visible text',
                     all(t['complete'] for r in g['rows'] for c in r['cells'] for t in c['text']),
                     category='layout')
        report.check(label+' all five financial values are readable and unbroken',
                     all(c['fontSize'] >= 13 and c['text'] and
                         all(t['complete'] and t['lines'] == 1 for t in c['text'])
                         for r in g['rows'] for c in r['cells'][5:10]), category='layout')
        report.check(label+' no cell extends horizontally outside its row or panel',
                     all(c['box']['left'] >= g['wrapper']['box']['left']-1.25 and
                         c['box']['right'] <= g['wrapper']['box']['right']+1.25
                         for r in g['rows'] for c in r['cells']), category='layout')
        report.check(label+' typography is not reduced below twelve pixels',
                     all(c['fontSize'] >= 12 and
                         (c['label'] in ('none', 'normal', '""') or c['labelFont'] >= 12)
                         for r in g['rows'] for c in r['cells']), category='layout')
    else:
        report.check(label+' existing mobile records remain visible', bool(g['mobile']))
        report.check(label+' existing mobile cards need no horizontal scroll',
                     all(c['scrollWidth'] <= c['clientWidth']+1 and c['box']['left'] >= -1 and
                         c['box']['right'] <= g['viewport']+1 for c in g['mobile']), category='layout')
    if g['nested']:
        report.check(label+' expanded original tables fit without horizontal scrolling',
                     all(t['scrollWidth'] <= t['clientWidth']+1 and
                         all(x['complete'] for c in t['cells'] for x in c['text'])
                         for t in g['nested']), category='layout')
    return g


def screenshot(page, report, label):
    selector = (TABLE+' > tbody > tr:visible') if page.locator(TABLE).is_visible() else '#billingsApp .mobile-billings > :visible'
    anchor = page.locator(selector).first
    anchor.evaluate('''row=>{
      for(let p=row.parentElement;p;p=p.parentElement)if(/^(auto|scroll)$/.test(getComputedStyle(p).overflowX))p.scrollLeft=0;
      row.scrollIntoView({block:'start',inline:'nearest',behavior:'instant'});
      const desired=(document.querySelector('.topbar')?.getBoundingClientRect().bottom||0)+12;
      const delta=row.getBoundingClientRect().top-desired,frame=row.closest('.page-frame');
      if(frame)frame.scrollTop+=delta;else window.scrollBy(0,delta);
    }''')
    page.screenshot(path=report.qa/(label+'.png'))


def close_view(page):
    layer = page.locator('.erp-detail-overlay').last
    layer.wait_for(state='visible')
    layer.locator('[data-close-detail]:visible').last.click()
    layer.wait_for(state='hidden')


def menu_interaction(page, report, label, fallback=False):
    menu = page.locator('#billingsApp details[data-k40-row-menu]:visible').first
    if not menu.count():
        report.check(label+' mobile uses unchanged existing primary actions',
                     page.locator('#billingsApp .mobile-billing-card [data-billing-detail]:visible').count() > 0)
        return
    trigger = menu.locator('summary')
    trigger.click()
    panel = menu.locator('.k40-row-menu-panel')
    panel.wait_for(state='visible')
    geom = panel.evaluate('''p=>{
      const b=p.getBoundingClientRect();
      return {left:b.left,right:b.right,top:b.top,bottom:b.bottom,viewport:[innerWidth,innerHeight],
        apiAvailable:typeof HTMLElement.prototype.showPopover==='function',activePopover:p.matches(':popover-open'),
        buttons:[...p.querySelectorAll('button:enabled')].map(e=>{
          const r=e.getBoundingClientRect(),hit=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);
          return {name:e.textContent.trim(),reachable:hit===e||e.contains(hit),handler:typeof e.onclick};
        })};
    }''')
    report.check(label+' more menu and every original action are reachable',
                 geom['left'] >= -1 and geom['right'] <= geom['viewport'][0]+1 and
                 geom['top'] >= -1 and geom['bottom'] <= geom['viewport'][1]+1 and
                 bool(geom['buttons']) and all(b['reachable'] for b in geom['buttons']), geom)
    report.check(label+' expected native or fallback menu path is exercised',
                 (not geom['apiAvailable'] and not geom['activePopover']) if fallback else
                 (geom['apiAvailable'] and geom['activePopover']))
    for button in panel.locator('button:enabled').all():
        button.click(trial=True)
    screenshot_path = report.qa/(label+'-menu.png')
    page.screenshot(path=screenshot_path)
    page.keyboard.press('Escape')
    page.wait_for_function('(e)=>!e.open', arg=menu.element_handle())
    report.check(label+' Escape closes menu and restores trigger focus',
                 menu.evaluate("e=>!e.open&&document.activeElement===e.querySelector('summary')"))


def run_width(args, app, runtime, server, report, width, assets, baseline, all_storage, fallback=False):
    label = str(width)+('-fallback' if fallback else '')
    case = {'profile': label, 'width': width, 'fallback': fallback, 'complete': False, 'referenceCaptureComplete': False}
    report.data['cases'].append(case)
    with runtime.new_context(viewport={'width': width, 'height': 960 if width > 820 else 844},
                             is_mobile=width <= 820, has_touch=width <= 820,
                             locale='zh-TW', timezone_id='Asia/Taipei', service_workers='block') as context:
        if fallback:
            context.add_init_script("Object.defineProperty(HTMLElement.prototype,'showPopover',{value:undefined,configurable:true});Object.defineProperty(HTMLElement.prototype,'hidePopover',{value:undefined,configurable:true});")
        page = None
        before = None
        try:
            page = app.seed_and_install(context, server, report, label, *assets)
            # The immutable K35 harness adds scripts after document load. Deliver
            # the late DOM-ready event before the snapshot so the unchanged
            # table-scroll and recovery scripts install their actual UI listeners.
            page.evaluate("()=>document.dispatchEvent(new Event('DOMContentLoaded'))")
            group = page.evaluate(app.finance.GROUP_SETUP)
            report.check(label+' genuine Store-created external group is valid before snapshot',
                         group['canGroup'] and len(group['document']['sourceIds']) == 2)
            page.evaluate('()=>{window.__k43RestoreInputs();delete window.__k43RestoreInputs}')
            page.wait_for_timeout(100)
            before = {'storage': page.evaluate(all_storage), 'public': app.finance.public(page)}
            dump(report.output/(label+'-before.json'), before)
            page.evaluate("()=>{window.__k43Commits=0;window.addEventListener('kushe:data-updated',()=>window.__k43Commits++)}")
            app.navigate(page, 'mobile' if page.locator('#mobileMenuButton').is_visible() else 'desktop', 'billings')
            page.locator('#billingMonthFilter').fill('')
            page.locator('#billingMonthFilter').dispatch_event('change')
            page.wait_for_function("()=>document.querySelector('#billingsApp [data-bg-mode]')")
            group_sig = capture(page)
            report.data['signatures'][label] = {'grouped': group_sig}
            report.check(label+' group retains all thirteen native header labels',
                         group_sig['headers'] == ['選取', '請款單號', '日期', '客戶', '案場',
                          '請款金額', '保留款', '應收金額', '已沖銷', '未沖銷', '發票', '狀態', '操作'])
            report.check(label+' group and ungrouped financial witnesses both rendered',
                         any(r['id'] == group['document']['id'] for r in group_sig['rows']) and
                         any(r['id'] == LARGE for r in group_sig['rows']))
            if baseline:
                report.check(label+' grouped texts fields and original action identities equal K42',
                             group_sig == baseline['signatures'][label]['grouped'])
            measure(page, report, label+'-grouped')
            screenshot(page, report, label+'-grouped')
            expand = page.locator('#billingsApp [data-bg-expand]:visible').first
            report.check(label+' group begins collapsed',
                         expand.get_attribute('aria-expanded') == 'false' and
                         not page.locator('#billingsApp .bg-group-details-row:visible').count())
            expand.click()
            report.check(label+' group expands using existing handler', expand.get_attribute('aria-expanded') == 'true')
            expanded = capture(page)
            report.data['signatures'][label]['expanded'] = expanded
            report.check(label+' both original rows remain separate in their existing four-cell table',
                         len(expanded['nested']) == 2 and all(len(r['cells']) == 4 for r in expanded['nested']))
            if baseline:
                report.check(label+' expanded original fields and handlers equal K42',
                             expanded == baseline['signatures'][label]['expanded'])
            measure(page, report, label+'-expanded')
            screenshot(page, report, label+'-expanded')
            expand.click()
            report.check(label+' group collapse remains effective and hidden details stay hidden',
                         expand.get_attribute('aria-expanded') == 'false' and
                         not page.locator('#billingsApp .bg-group-details-row:visible').count())

            page.locator('#billingsApp [data-bg-mode]:visible').click()
            page.wait_for_function("()=>!document.querySelector('#billingsApp .bg-inline-row')")
            raw_sig = capture(page)
            report.data['signatures'][label]['original'] = raw_sig
            expected_ids = {r['id'] for r in before['public']['billings']}
            observed_ids = {r['id'] for r in raw_sig['rows']}
            report.check(label+' original mode retains every exact document without duplicates',
                         observed_ids == expected_ids and len(raw_sig['rows']) == len(expected_ids))
            report.check(label+' original mode retains thirteen cells for every row',
                         all(len(r['cells']) == 13 and r['actions'] for r in raw_sig['rows']))
            if baseline:
                report.check(label+' every original field action handler and mobile text equals K42',
                             raw_sig == baseline['signatures'][label]['original'])
            case['referenceCaptureComplete'] = True
            measure(page, report, label+'-original')
            screenshot(page, report, label+'-original')
            page.evaluate('()=>window.KusheTableScroll.refresh()')
            page.wait_for_timeout(50)
            report.check(label+' floating horizontal bar disappears when the list fits',
                         page.locator('.erp-global-hscroll').count() == 1 and
                         not page.locator('.erp-global-hscroll.is-visible').count(), category='layout')

            for bid in ['SYN-K30-BILL-C', COMPANION]:
                page.locator('#billingsApp [data-billing-bundle-select="'+bid+'"]:visible').check()
            selected = page.locator('#billingsApp .billing-document-selection').inner_text()
            report.check(label+' same-customer original selection enables existing combined action',
                         '已選 2 張' in selected and not page.locator('#exportBillingBundle').is_disabled())
            page.locator('#clearBillingBundleSelection').click()
            report.check(label+' clear selection restores no selected original',
                         not page.locator('#billingsApp [data-billing-bundle-select]:checked').count())
            before_view = capture(page)
            view = page.locator('#billingsApp [data-billing-detail="SYN-K30-BILL-C"]:visible').first
            view.click()
            dialog = page.locator('.erp-detail-overlay').last
            report.check(label+' original view opens exact selected bill', 'SYN-K30-NO-C' in dialog.inner_text())
            close_view(page)
            report.check(label+' closing view preserves original list', before_view == capture(page))
            menu_interaction(page, report, label, fallback)
            page.locator('#billingsApp [data-bg-mode]:visible').click()
            page.wait_for_function("()=>!!document.querySelector('#billingsApp .bg-inline-row')")
            report.check(label+' switching back restores exact grouped contents', capture(page) == group_sig)
            case['complete'] = True
        except Exception as error:
            case['error'] = str(error)
            case['exception'] = traceback.format_exc()
            report.check(label+' scoped workflow completes without exception', False, str(error))
            if page:
                page.screenshot(path=report.qa/(label+'-failure.png'))
        finally:
            if page and before is not None:
                after = {'storage': page.evaluate(all_storage), 'public': app.finance.public(page)}
                dump(report.output/(label+'-after.json'), after)
                equal = before == after
                commits = page.evaluate('()=>window.__k43Commits')
                report.data['commits'] += commits
                report.data['storageEvidence'][label] = {'before': digest(before), 'after': digest(after),
                                                        'equal': equal, 'commits': commits}
                report.check(label+' complete IndexedDB local session and public snapshots remain equal', equal)
                report.check(label+' no business commit after synthetic baseline', commits == 0)
                case['storageUnchanged'] = equal
            report.flush()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, default=ROOT)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--mode', choices=['baseline', 'candidate'], default='candidate')
    parser.add_argument('--baseline-result', type=Path)
    args = parser.parse_args()
    source = args.source.resolve()
    report = Report(args.output.resolve(), args.mode)
    try:
        sys.path.insert(0, str(source/'.p41-k35-tests'))
        app = importlib.import_module('interface_acceptance')
        sys.path.insert(0, str(source/'.k39-layout-check'))
        layout = importlib.import_module('layout_fixture')
        sys.path.insert(0, str(source/'.material-precision-tests'))
        precision = importlib.import_module('ui_precision')
        from k30_fixture import output_invoice
        if app.ROOT.resolve() != source:
            raise RuntimeError('Wrong immutable fixture source')
        original_builder = app.build_fixture

        def build_fixture(base):
            data = original_builder(base)
            data['meta']['k43Synthetic'] = True
            data['customers'].append({'id': 'SYN-K43-CUSTOMER-LONG', 'name': LONG_CUSTOMER, 'status': '啟用'})
            data['projects'].append({'id': 'SYN-K43-PROJECT-LONG', 'name': LONG_PROJECT,
                'customer': 'SYN-K43-CUSTOMER-LONG', 'customerName': LONG_CUSTOMER, 'status': '進行中'})
            layout.clone_pair(data, LARGE, 'SYN-K43-LONG-DOCUMENT-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
                              'SYN-K43-PROJECT-LONG', '2026-10-19', 1234567890, 123456789, 111111111)
            bill = next(r for r in data['billings'] if r['id'] == LARGE)
            ar = next(r for r in data['receivables'] if r['id'] == LARGE+'-AR')
            for record in [bill, ar]:
                record.update(customer='SYN-K43-CUSTOMER-LONG', customerName=LONG_CUSTOMER,
                    invoiceStatus='invoiced', invoiceNo='SYN-K43-INVOICE-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
                    invoiceDate='2026-10-19', hasInvoice=True)
            data['invoices'].append(output_invoice(bill))
            layout.clone_pair(data, COMPANION, 'SYN-K43-202610-002', 'SYN-K30-PROJECT-C',
                              '2026-10-18', 5000, 250)
            return data

        app.build_fixture = build_fixture
        app.DATE_SCRIPT += r'''
        (()=>{const Clock=Date,random=Math.random;let seed=43042026;
          window.Date=class extends Clock{constructor(...args){super(...(args.length?args:[1792461600000]));}static now(){return 1792461600000;}};
          Math.random=()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
          window.__k43RestoreInputs=()=>{window.Date=Clock;Math.random=random;};
        })();'''
        baseline = json.loads(args.baseline_result.read_text()) if args.baseline_result else None
        if args.mode == 'candidate':
            if not baseline or baseline.get('status') != 'BASELINE_REPRODUCED':
                raise RuntimeError('Candidate requires genuine K42 baseline defect reproduction')
            if (baseline.get('headCommit') != BASE or len(baseline['cases']) != len(PROFILES) or
                not all(c['complete'] and c['referenceCaptureComplete'] and c['storageUnchanged'] for c in baseline['cases']) or
                baseline['externalRequests'] or baseline['pageErrors'] or baseline['commits']):
                raise RuntimeError('Baseline source/reference/isolation incomplete')
            report.data['baselineResultSha256'] = hashlib.sha256(args.baseline_result.read_bytes()).hexdigest()
        assets = app.paths_and_dom()
        report.data['sourceSha256'] = {p: hashlib.sha256((source/p).read_bytes()).hexdigest()
            for p in ['index.html', *assets[0], *assets[1]]}
        report.data['harnessSha256'] = {p: hashlib.sha256((source/p).read_bytes()).hexdigest() for p in [
            '.p41-k35-tests/interface_acceptance.py', '.p41-k35-tests/interface_fixture.py',
            '.p41-k30-tests/k30_browser_store.py', '.p41-k30-tests/k30_fixture.py',
            '.k39-layout-check/layout_fixture.py', '.material-precision-tests/ui_precision.py']}
        report.data['testSha256'] = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
        report.data['headCommit'] = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=source, text=True).strip()
        from playwright.sync_api import sync_playwright
        with app.make_server(assets[0], assets[1]) as server, sync_playwright() as playwright:
            browser = playwright.chromium.launch()
            report.data['browserVersion'] = browser.version
            for width in WIDTHS:
                run_width(args, app, browser, server, report, width, assets, baseline, precision.ALL_STORAGE)
            run_width(args, app, browser, server, report, 1440, assets, baseline, precision.ALL_STORAGE, fallback=True)
            browser.close()
        report.check('all seven width profiles and the fallback menu profile completed',
                     {c['profile'] for c in report.data['cases']} == set(PROFILES) and
                     all(c['complete'] and c['referenceCaptureComplete'] for c in report.data['cases']))
        report.check('all requests remain owned loopback resources', not report.data['externalRequests'])
        report.check('no uncaught application page error', not report.data['pageErrors'])
        failures = report.data['failures']
        if args.mode == 'baseline':
            report.data['status'] = ('BASELINE_REPRODUCED' if failures and
                all(f['category'] == 'layout' for f in failures) else 'FAIL')
        else:
            report.data['status'] = 'PASS' if not failures else 'FAIL'
    except Exception as error:
        report.data['status'] = 'ERROR'
        report.data['exception'] = {'message': str(error), 'traceback': traceback.format_exc()}
    report.flush()
    print(json.dumps({k: report.data[k] for k in ['status', 'passCount', 'failCount']}, ensure_ascii=False))
    return 0 if report.data['status'] in ('PASS', 'BASELINE_REPRODUCED') else 1


if __name__ == '__main__':
    raise SystemExit(main())
