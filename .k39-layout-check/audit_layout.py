#!/usr/bin/env python3
"""K39 screen-layout audit on the real application with owned synthetic data.

Only this new helper is added. Existing acceptance helpers are imported unchanged
from --source. No user profile, credentials, production URL, or database is used.
Every non-loopback request is aborted by the inherited K35 network boundary.
"""
import argparse
import hashlib
import importlib
import json
from pathlib import Path
import sys
import traceback

from playwright.sync_api import sync_playwright
from layout_fixture import extend_fixture, LARGE_AR, LONG_PROJECT


def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True,
                                     separators=(',', ':')).encode()).hexdigest()


MEASURE = r'''view => {
  const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'&&e.getClientRects().length>0;};
  const box=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
  const label=e=>(e.innerText||e.getAttribute('aria-label')||e.getAttribute('placeholder')||e.name||'').trim().slice(0,100);
  const describe=e=>({tag:e.tagName,id:e.id,classes:e.className,text:label(e),rect:box(e)});
  const style=e=>{const s=getComputedStyle(e);return {fontSize:s.fontSize,lineHeight:s.lineHeight,fontWeight:s.fontWeight,letterSpacing:s.letterSpacing,fontVariantNumeric:s.fontVariantNumeric,textAlign:s.textAlign,overflowX:s.overflowX,whiteSpace:s.whiteSpace};};
  const scrolls=[...view.querySelectorAll('*')].filter(e=>visible(e)&&/^(auto|scroll)$/.test(getComputedStyle(e).overflowX));
  const withinScroller=e=>scrolls.some(w=>w!==e&&w.contains(e)&&w.scrollWidth>w.clientWidth+1);
  const fixedContainingBlock=e=>{
    for(let p=e.parentElement;p;p=p.parentElement){
      const s=getComputedStyle(p);
      if(s.transform!=='none'||s.perspective!=='none'||s.filter!=='none'||
         (s.backdropFilter&&s.backdropFilter!=='none')||/(layout|paint|strict|content)/.test(s.contain)||
         /(?:^|,|\s)(transform|perspective|filter)(?:,|\s|$)/.test(s.willChange)||s.contentVisibility==='auto')return p;
    }
    return null;
  };
  const clipping=e=>{
    let left=0,right=innerWidth,scrollAncestor=false;
    // Fixed descendants escape ordinary overflow ancestors up to their actual
    // fixed-position containing block (or the viewport). Internal drawer/form
    // scroll/clip ancestors below that boundary must still be measured.
    let p=getComputedStyle(e).position==='fixed'?fixedContainingBlock(e):e.parentElement;
    const fixedEscapes=[];
    while(p){
      const s=getComputedStyle(p),r=p.getBoundingClientRect();
      if(/^(auto|scroll)$/.test(s.overflowX)&&p.scrollWidth>p.clientWidth+1)scrollAncestor=true;
      if(/^(hidden|clip|auto|scroll)$/.test(s.overflowX)){left=Math.max(left,r.left+p.clientLeft);right=Math.min(right,r.left+p.clientLeft+p.clientWidth);}
      if(s.position==='fixed'){
        const containingBlock=fixedContainingBlock(p);
        fixedEscapes.push({id:p.id,classes:p.className,containingBlock:containingBlock?{id:containingBlock.id,classes:containingBlock.className}:null});
        p=containingBlock;
      }else p=p.parentElement;
    }
    const r=e.getBoundingClientRect();return {left,right,scrollAncestor,fixedEscapes,outside:r.left<left-1||r.right>right+1};
  };
  const elements=[...view.querySelectorAll('button,input:not([type=hidden]),select,textarea,summary,h1,h2,h3,.commission-panel,.panel,.kpi-card,.ar-k342-metric,.receipt-history-scroll,.receivable-detail-summary tr')].filter(visible);
  const clipped=elements.filter(e=>{const c=clipping(e);return c.outside&&!c.scrollAncestor;}).map(e=>({...describe(e),clip:clipping(e)}));
  const controls=[...view.querySelectorAll('button,input:not([type=hidden]),select,textarea')].filter(visible).map(e=>({...describe(e),style:style(e),disabled:e.disabled,insideHorizontalScroller:withinScroller(e)}));
  const headers=[...view.querySelectorAll('.commissions-heading,.panel-header,.commission-panel-head,.commission-panel-header,.ar-list-heading')].filter(visible).map(e=>({...describe(e),style:style(e),children:[...e.children].filter(visible).map(c=>({...describe(c),style:style(c)}))}));
  const labels=[...view.querySelectorAll('label')].filter(visible).filter(e=>e.querySelector('input:not([type=checkbox]):not([type=radio]),select,textarea')).map(e=>{const c=e.querySelector('input:not([type=checkbox]):not([type=radio]),select,textarea');return {...describe(e),style:style(e),control:visible(c)?{...describe(c),style:style(c)}:null};});
  const numbers=[...view.querySelectorAll('td,dd,strong,b,.num,.kpi-value,.ar-amount')].filter(visible).filter(e=>e.children.length===0&&/\d/.test(e.textContent)&&/^\s*[+$−\-\d,.%\s]+\s*$/.test(e.textContent)).map(e=>({...describe(e),style:style(e)}));
  const internalScrollers=scrolls.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>({tag:e.tagName,classes:e.className,rect:box(e),clientWidth:e.clientWidth,scrollWidth:e.scrollWidth}));
  const leaves=[...view.querySelectorAll('th,td,p,label,span,small,button,a,dt,dd')].filter(visible).filter(e=>e.children.length===0&&e.textContent.trim());
  const smallText=leaves.filter(e=>parseFloat(getComputedStyle(e).fontSize)<12).map(e=>({...describe(e),style:style(e)}));
  const reallyExposed=e=>{
    if(!visible(e))return false;
    for(let p=e.parentElement;p;p=p.parentElement){
      if(p.tagName==='DETAILS'&&!p.open&&!p.querySelector(':scope > summary')?.contains(e))return false;
    }
    return true;
  };
  // These are existing semantic financial-value hooks, never positional table
  // columns. A currency value must remain one readable number; its caption may
  // wrap freely. Range rects distinguish wrapping from a correctly tall box.
  const moneySelector='.kpi-value,[data-kpi] > strong,.commission-kpis > article > strong,'+
    '.material-usage-kpis > article > strong,.ar-k342-metric > dd,.ar-money > strong,'+
    '.ar-k343-project-amount > strong,.payable-vendor-due > strong,.bank-current-balance-amount';
  const historyAmounts=[...view.querySelectorAll('.ar-k342-ledger.is-history .receipt-detail-table td.num')]
    .map(td=>td.querySelector(':scope > b,:scope > strong')||td);
  const unbrokenText=(e,role)=>{
      const range=document.createRange();range.selectNodeContents(e);
      const rects=[...range.getClientRects()].filter(r=>r.width>0&&r.height>0),lines=[];
      for(const r of rects){if(!lines.some(top=>Math.abs(top-r.top)<1))lines.push(r.top);}
      const r=e.getBoundingClientRect();
      return {...describe(e),style:style(e),role,lineCount:lines.length,textRects:rects.map(x=>({left:x.left,right:x.right,top:x.top,bottom:x.bottom})),
        clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,
        fits:lines.length===1&&(e.clientWidth===0||e.scrollWidth<=e.clientWidth+1)&&
          rects.every(x=>x.left>=r.left-1&&x.right<=r.right+1)};
  };
  const moneyValues=[...new Set([...view.querySelectorAll(moneySelector),...historyAmounts])].filter(reallyExposed)
    .filter(e=>/^\s*[-+−]?\$\s*[\d,]+(?:\.\d+)?\s*$/.test(e.textContent))
    .map(e=>unbrokenText(e,e.closest('.ar-k342-ledger.is-history')?'ar-history':'primary-financial-value'));
  const historyDates=[...view.querySelectorAll('.ar-k342-ledger.is-history .receipt-detail-table td')]
    .filter(e=>e.children.length===0&&/^\d{4}-\d{2}-\d{2}$/.test(e.textContent.trim()));
  const historyActions=[...view.querySelectorAll('.ar-k342-ledger.is-history .receipt-detail-table button:is([data-edit-receipt],[data-delete-receipt],[data-edit-retention-receipt],[data-delete-retention-receipt])')];
  const historyCriticalText=[...historyDates,...historyActions].filter(reallyExposed)
    .map(e=>unbrokenText(e,e.tagName==='BUTTON'?'history-action':'history-ISO-date'));
  const fixedBoundaryWitnesses=elements.filter(e=>clipping(e).fixedEscapes.length).slice(0,12).map(e=>{
    const r=e.getBoundingClientRect(),x=Math.max(0,Math.min(innerWidth-1,r.left+Math.min(5,r.width/2))),y=r.top+Math.min(5,r.height/2);
    const hit=y>=0&&y<innerHeight?document.elementFromPoint(x,y):null;
    return {...describe(e),clip:clipping(e),hitTest:{x,y,visibleAtSample:!!hit&&(hit===e||e.contains(hit)),hitTag:hit?.tagName,hitClasses:hit?.className}};
  });
  return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,view:box(view),clipped,controls,headers,labels,numbers,internalScrollers,smallText,fixedBoundaryWitnesses,moneyValues,historyCriticalText,
    syntheticTextCount:(view.innerText.match(/合成|SYN-/g)||[]).length,visibleTextLength:view.innerText.trim().length,
    visibleRows:[...view.querySelectorAll('tbody tr')].filter(visible).length,
    visibleCards:[...view.querySelectorAll('.kpi-card,[data-ar-record],.unbilled-card,.material-card,.payroll-row,.payable-vendor-group')].filter(visible).length};
}'''


def witness(page, view, module):
    """Data witnesses prevent a blank-but-fitting view from passing."""
    return page.locator(view).evaluate(r'''(e,module)=>{
      const t=e.innerText,visible=x=>x.getClientRects().length>0&&getComputedStyle(x).visibility!=='hidden';
      const result={textLength:t.trim().length,synthetic:(t.match(/合成|SYN-/g)||[]).length,
        rows:[...e.querySelectorAll('tbody tr')].filter(visible).length,
        kpis:[...e.querySelectorAll('.kpi-card')].filter(visible).length,
        values:[...e.querySelectorAll('input,select,textarea')].filter(visible).map(x=>x.value).filter(Boolean)};
      result.populated=result.textLength>40&&(result.synthetic>0||result.rows>0||
        (module==='dashboard'&&result.kpis>0&&(/\$[1-9]/.test(t)))||
        (module==='settings'&&result.values.some(v=>/合成|介面驗收/.test(v)))||
        (module==='reports'&&/\$[1-9]/.test(t)&&result.textLength>250));
      return result;
    }''', module)


def snapshot(ui, page):
    return {'durable': ui.finance.raw(page), 'public': ui.finance.public(page),
            'webStorage':page.evaluate('''()=>Object.fromEntries(['localStorage','sessionStorage'].map(name=>[name,
              Object.fromEntries(Object.keys(window[name]).sort().map(k=>[k,window[name].getItem(k)]))]))''')}


def stylesheet_guard(page, report, styles):
    paths=[p for p in styles if p.endswith('-k39.css')]
    if not paths:
        return
    info=page.evaluate(r'''paths=>paths.map(path=>{
      const sheet=[...document.styleSheets].find(s=>s.href&&new URL(s.href).pathname==='/'+path);
      const rules=sheet?[...sheet.cssRules]:[];
      return {path,loaded:!!sheet,ruleCount:rules.length,allTopLevelScreen:rules.length>0&&rules.every(r=>r.type===CSSRule.MEDIA_RULE&&/^screen(?:\s|$)/.test(r.media.mediaText))};
    })''', paths)
    for item in info:
        report.check('K39 stylesheet is screen scoped '+item['path'],item['loaded'] and item['allTopLevelScreen'],item)
    report.data['k39Stylesheets']=info
    style_snapshot=r'''()=>{
      const props=['display','position','width','height','margin','padding','color','backgroundColor','fontSize','lineHeight','fontWeight','gridTemplateColumns','letterSpacing','fontVariantNumeric'];
      return [...document.querySelectorAll('#appShell,.topbar,.page-frame,.kpi-card,.panel-header,button,input,select,textarea')].slice(0,140).map(e=>{const s=getComputedStyle(e);return Object.fromEntries(props.map(p=>[p,s[p]]));});
    }'''
    page.emulate_media(media='print')
    enabled=page.evaluate(style_snapshot)
    page.evaluate('''paths=>{window.__k39PrintSheets=[...document.styleSheets].filter(s=>s.href&&paths.some(p=>new URL(s.href).pathname==='/'+p)).map(s=>[s,s.disabled]);__k39PrintSheets.forEach(([s])=>s.disabled=true);}''',paths)
    disabled=page.evaluate(style_snapshot)
    page.evaluate('()=>{__k39PrintSheets.forEach(([s,disabled])=>s.disabled=disabled);delete window.__k39PrintSheets;}')
    page.emulate_media(media='screen')
    report.check('K39 leaves sampled print computed styles unchanged',enabled==disabled)


def inspect_node(page, report, label, node, width, candidate):
    measured=node.evaluate(MEASURE)
    dump(report.output/(label+'-measurement.json'),measured)
    report.check(label+' fits horizontal viewport and clipping ancestors',
                 measured['view']['left']>=-1 and measured['view']['right']<=width+1 and not measured['clipped'],
                 {'view':measured['view'],'clipped':measured['clipped'],'internalHorizontalScrollers':measured['internalScrollers']})
    if measured['moneyValues']:
        report.check(label+' semantic currency values remain single-line and uncut',
                     all(value['fits'] for value in measured['moneyValues']),
                     [value for value in measured['moneyValues'] if not value['fits']])
    if measured['historyCriticalText']:
        report.check(label+' history dates and action labels remain single-line and uncut',
                     all(value['fits'] for value in measured['historyCriticalText']),
                     [value for value in measured['historyCriticalText'] if not value['fits']])
    # These are the shared form grids changed by K39. Small metadata/icons and
    # dense spreadsheet fields have separate inventory, not a false blanket gate.
    fields=node.evaluate(r'''root=>[...root.querySelectorAll(':is(.project-form-grid,.project-setting-grid,.quotation-form-grid,.employee-form-grid,.receipt-form-grid) :is(input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]),select)')].filter(e=>e.getClientRects().length>0).map(e=>({id:e.id,name:e.name,fontSize:parseFloat(getComputedStyle(e).fontSize),height:e.getBoundingClientRect().height}))''')
    if candidate and fields:
        report.check(label+' shared form fields readable',all(f['fontSize']>=(16 if width<=820 else 14)-.1 for f in fields),fields)
        report.check(label+' shared form fields have usable height',all(f['height']>=(44 if width<=820 else 40)-1 for f in fields),fields)
    page.screenshot(path=report.qa/(label+'.png'),full_page=False)
    return measured


def inspect_dialog(page, report, width, label, form, candidate):
    form_node=page.locator(form)
    form_node.wait_for(state='visible')
    dialog=form_node.locator('xpath=ancestor-or-self::*[@role="dialog"]').first
    if not dialog.count():
        raise AssertionError('Expected the original dialog role for '+form)
    inspect_node(page,report,label,dialog,width,candidate)
    buttons=form_node.locator('button[type="submit"]:visible')
    report.check(label+' original submit control exists',buttons.count()>0)
    for button in buttons.all():
        if button.is_enabled():
            button.click(trial=True,timeout=4000)
            report.check(label+' submit reachable without submitting',True)
    close=dialog.locator('[data-close-detail]:visible,[data-close-employee]:visible,[data-cancel]:visible,.quotation-close:visible').first
    report.check(label+' original close control exists',close.count()>0)
    close.click()
    form_node.wait_for(state='hidden')


def open_record(page, arid):
    record=page.locator('[data-ar-record="ar:'+arid+'"]')
    record.wait_for(state='attached')
    ancestors=record.locator('xpath=ancestor::details').all()
    ancestors.sort(key=lambda x:x.evaluate('(e)=>{let n=0;while(e.parentElement){n++;e=e.parentElement;}return n;}'))
    for ancestor in ancestors:
        if not ancestor.evaluate('e=>e.open'):
            ancestor.locator(':scope > summary').click()
    if not record.evaluate('e=>e.open'):
        record.locator(':scope > summary').click()
    record.locator('.ar-k3444-finance-hero').wait_for(state='visible')
    return record


def all_receivables(page):
    mobile=page.locator('.mobile-filter-views:visible')
    if mobile.count():
        mobile.get_by_role('button',name='全部',exact=True).click()
    else:
        page.locator('[data-receivable-view="all"]:visible').first.click()


AR_ALIGNMENT=r'''list=>{
  const visible=e=>!!e&&e.getClientRects().length>0;
  const rect=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,fontSize:s.fontSize,numeric:s.fontVariantNumeric,letterSpacing:s.letterSpacing,text:e.textContent};};
  const heading=list.querySelector(':scope > .ar-columns');
  const rows=[...list.querySelectorAll(':scope > .ar-record > .ar-record-summary,:scope > .ar-k3442-hierarchy > .ar-k343-project-summary')].filter(visible).map(e=>{
    const group=e.classList.contains('ar-k343-project-summary'),money=e.querySelectorAll(group?'.ar-k343-project-amount > strong':'.ar-money > strong'),status=e.querySelector(group?'.ar-k343-project-status > strong':'.ar-status > strong');
    return {kind:group?'project-group':'single',open:e.parentElement.open,rect:rect(e),gross:rect(money[0]),due:rect(money[1]),status:rect(status),doubleStatus:!!e.querySelector('.ar-k3444-retention-chip')};
  });
  return {heading:visible(heading)?[...heading.children].map(rect):null,rows};
}'''


def ar_alignment(page,report,width,label,candidate):
    group=page.locator('#receivablesApp .ar-list > .ar-k3442-hierarchy').first
    report.check(label+' genuine synthetic project group exists',group.count()>0)
    for state in ('closed','open'):
        if group.count() and group.evaluate('e=>e.open')!=(state=='open'):
            group.locator(':scope > summary').click()
        data=page.locator('#receivablesApp .ar-list').evaluate(AR_ALIGNMENT)
        dump(report.output/(label+'-'+state+'-alignment.json'),data)
        kinds={r['kind'] for r in data['rows']}
        report.check(label+' '+state+' has real single and group witnesses',kinds=={'single','project-group'},data)
        if width>620 and data['heading']:
            anchors=[data['heading'][1]['right'],data['heading'][2]['right'],data['heading'][3]['left']]
            delta=[{'kind':r['kind'],'gross':r['gross']['right']-anchors[0],'due':r['due']['right']-anchors[1],'status':r['status']['left']-anchors[2]} for r in data['rows']]
            report.check(label+' '+state+' amount and status columns align with headings',
                         all(abs(r[k])<=1.1 for r in delta for k in ('gross','due','status')),delta)
        if candidate:
            report.check(label+' '+state+' amounts use stable numeric typography',
                         all('tabular-nums' in r[k]['numeric'] and r[k]['letterSpacing'] in ('normal','0px') for r in data['rows'] for k in ('gross','due')),data['rows'])
        summary=group.locator(':scope > summary') if group.count() else page.locator('#receivablesApp .ar-list')
        summary.scroll_into_view_if_needed()
        page.screenshot(path=report.qa/(label+'-'+state+'.png'))


def stress_history(page,report,label,record):
    scroll=record.locator('.ar-k342-ledger.is-history .receipt-history-scroll:visible').first
    report.check(label+' original history scroller is present',scroll.count()>0)
    if not scroll.count():
        return
    result=scroll.evaluate(r'''e=>{
      const table=e.querySelector('table'),last=table?.querySelector('tbody tr:last-child td:last-child');
      if(!table||!last)return {ready:false};
      const marker='data-k39-width-stress',oldMarker=table.getAttribute(marker),inline=table.getAttribute('style'),oldScroll=e.scrollLeft;
      const rule=document.createElement('style'),wide=e.clientWidth+240;
      table.setAttribute(marker,'owned-synthetic');rule.textContent='['+marker+'="owned-synthetic"]{width:'+wide+'px!important;min-width:'+wide+'px!important}';document.head.append(rule);
      e.scrollLeft=e.scrollWidth;const viewport=e.getBoundingClientRect(),cell=last.getBoundingClientRect();
      const measured={ready:true,clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,moved:e.scrollLeft,lastRight:cell.right,clipRight:viewport.left+e.clientLeft+e.clientWidth,lastAccessible:cell.right<=viewport.left+e.clientLeft+e.clientWidth+1&&cell.right>viewport.left};
      rule.remove();if(oldMarker===null)table.removeAttribute(marker);else table.setAttribute(marker,oldMarker);e.scrollLeft=oldScroll;
      return {...measured,styleRestored:table.getAttribute('style')===inline,markerRestored:table.getAttribute(marker)===oldMarker,scrollRestored:Math.abs(e.scrollLeft-oldScroll)<1,ruleRemoved:!rule.isConnected};
    }''')
    report.check(label+' wide history remains scrollable to its final cell',
                 result.get('ready') and result['scrollWidth']>=result['clientWidth']+238 and result['moved']>0 and result['lastAccessible'],result)
    report.check(label+' temporary stress styling is completely restored',
                 all(result.get(k) for k in ('styleRestored','markerRestored','scrollRestored','ruleRemoved')),result)


def ar_details(page,report,width,label,candidate,boundary=False):
    all_receivables(page)
    ar_alignment(page,report,width,label,candidate)
    cases={'retention':'SYN-K30-BILL-A-AR','no-retention':'SYN-K30-HISTORY-AR'}
    if boundary:
        cases['large-paid-current-retention']=LARGE_AR
    for kind,arid in cases.items():
        record=open_record(page,arid)
        for ledger in record.locator('.ar-k342-ledger.is-history:visible').all():
            if not ledger.evaluate('e=>e.open'):
                ledger.locator(':scope > summary').click()
        for history in record.locator('.ar-k342-mobile-history:visible').all():
            if not history.evaluate('e=>e.open'):
                history.locator(':scope > summary').click()
        hero=record.locator('.ar-k3444-finance-hero')
        labels=hero.locator('.ar-k342-metric dt').all_text_contents()
        amounts=hero.locator('.ar-k342-metric dd').all_text_contents()
        report.check(label+' '+kind+' four original balance labels',labels==['本期未收','保留款待收','本期已沖銷','調整後請款金額'],labels)
        if kind=='retention':
            report.check(label+' original financial values remain intact',amounts==['$60,000','$5,000','$40,000','$105,000'],amounts)
        elif kind=='no-retention':
            report.check(label+' settled historical values remain intact',amounts==['$0','$0','$10,080','$10,080'],amounts)
        else:
            report.check(label+' ten-digit source retains separate paid-current and retention values',amounts==['$0','$123,456,789','$1,111,111,101','$1,234,567,890'],amounts)
            summary=record.locator(':scope > summary')
            report.check(label+' pending retention is visible beside current-period settlement',
                         '本期已沖銷' in summary.inner_text() and '保留款待收' in summary.inner_text(),summary.inner_text())
        hero.scroll_into_view_if_needed()
        inspect_node(page,report,label+'-'+kind,record,width,candidate)
        if boundary and kind=='large-paid-current-retention':
            history=record.locator('.ar-k342-ledger.is-history:visible').filter(has=page.locator('.receipt-detail-table')).first
            if history.count():
                history.scroll_into_view_if_needed()
                page.screenshot(path=report.qa/(label+'-large-history-start.png'))
                scroll=history.locator('.receipt-history-scroll').first
                original_scroll=scroll.evaluate('e=>e.scrollLeft')
                last=scroll.evaluate(r'''e=>{e.scrollLeft=e.scrollWidth;const r=e.getBoundingClientRect(),c=e.querySelector('tbody tr:last-child td:last-child').getBoundingClientRect();return {clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,moved:e.scrollLeft,lastRight:c.right,clipRight:r.left+e.clientLeft+e.clientWidth,accessible:c.right<=r.left+e.clientLeft+e.clientWidth+1&&c.right>r.left};}''')
                report.check(label+' large actual history final column remains reachable',last['accessible'],last)
                page.screenshot(path=report.qa/(label+'-large-history-end.png'))
                scroll.evaluate('(e,x)=>e.scrollLeft=x',original_scroll)
            else:
                mobile_history=record.locator('.ar-k342-mobile-history:visible').first
                mobile_history.scroll_into_view_if_needed()
                page.screenshot(path=report.qa/(label+'-large-mobile-history.png'))
        if width==1024 and kind=='retention':
            stress_history(page,report,label,record)
        if kind=='retention' and not boundary:
            record.locator('.receivable-action-collect:visible').first.click()
            inspect_dialog(page,report,width,label+'-receipt-editor','#receiptEditorForm',candidate)


def daily_details(page,report,width,label,candidate,boundary=False):
    page.locator('#addCommission:visible').click()
    form=page.locator('#dailyWorkForm')
    form.wait_for(state='visible')
    employee=form.locator('input[name="dailyEmployees"]'+('[value="SYN-K30-EMPLOYEE"]' if boundary else '')).first
    if not employee.is_checked():
        employee.check()
    details=form.locator('.daily-pay-details')
    if not details.evaluate('e=>e.open'):
        details.locator(':scope > summary').click()
    row=form.locator('.daily-commission-rate-row').first
    row.wait_for(state='visible')
    input_box=row.locator('input[name="dailyCommissionRate"]')
    input_box.click(trial=True)
    shape=row.evaluate(r'''e=>{const r=e.getBoundingClientRect(),l=e.querySelector('label').getBoundingClientRect(),i=e.querySelector('input').getBoundingClientRect();return {children:e.children.length,row:{left:r.left,right:r.right,width:r.width},label:{left:l.left,right:l.right,width:l.width},input:{left:i.left,right:i.right,width:i.width},columns:getComputedStyle(e).gridTemplateColumns};}''')
    report.check(label+' commission input reachable and inside row',shape['input']['left']>=shape['row']['left']-1 and shape['input']['right']<=shape['row']['right']+1,shape)
    if candidate:
        report.check(label+' current two-child commission row has no unused final track',
                     shape['children']==2 and abs(shape['label']['right']-shape['row']['right'])<=17 and
                     (width>820 or shape['label']['width']>=shape['row']['width']-34),shape)
    details.scroll_into_view_if_needed()
    inspect_dialog(page,report,width,label+'-daily-drawer','#dailyWorkForm',candidate)


def module_details(page,report,width,name,module,view,candidate):
    label=name+'-'+module
    forms={'projects':('#newProject','#projectMasterForm'),
           'quotations':('#addQuotation','#quotationForm'),
           'payables':('#newPayable','#newPayableForm'),
           'materials':('#newMaterial','#materialMasterForm'),
           'employees':('#newEmployee','#employeeForm'),
           'invoices':('#newInputInvoice','#inputInvoiceForm')}
    if module in forms:
        trigger,form=forms[module]
        page.locator(trigger+':visible').first.click()
        inspect_dialog(page,report,width,label+'-editor',form,candidate)
    elif module=='commissions':
        daily_details(page,report,width,label,candidate)
    elif module=='receivables':
        ar_details(page,report,width,label,candidate)
    elif module=='banks':
        page.locator('[data-bank-view="reconciliation"]:visible').click()
        page.locator('[data-bank-reconciliation-filter="keyword"]:visible').wait_for()
        inspect_node(page,report,label+'-reconciliation',page.locator(view),width,candidate)
        page.locator('[data-bank-view="ledger"]:visible').click()
    elif module=='payroll':
        expand=page.locator(view+' [data-salary-expand]:visible').first
        expand.click()
        report.check(label+' real payroll disclosure expands',expand.get_attribute('aria-expanded')=='true')
        inspect_node(page,report,label+'-expanded',page.locator(view),width,candidate)
        expand.click()
    elif module=='billings':
        page.locator('[data-billing-detail]:visible').first.click()
        dialog=page.locator('.erp-detail-card[role="dialog"]:visible').last
        dialog.wait_for(state='visible')
        inspect_node(page,report,label+'-detail',dialog,width,candidate)
        dialog.locator('[data-close-detail]:visible').first.click()
        dialog.wait_for(state='hidden')


def material_filter_check(page,report,width,label,candidate):
    filters=page.locator('#materialsApp .material-usage-filters')
    filters.scroll_into_view_if_needed()
    data=inspect_node(page,report,label,filters,width,candidate)
    expected=['materialUsageMonth','materialUsageEmployee','materialUsageProject',
              'materialUsageMaterial','materialUsageQuery','materialUsageClear']
    controls=[next((item for item in data['controls'] if item['id']==id),None) for id in expected]
    report.check(label+' all six original material filters are present',all(controls),controls)
    for id in expected:
        control=page.locator('#'+id+':visible')
        control.click(trial=True)
    report.check(label+' all original material filters are reachable',True)
    if candidate and width in (1200,1101):
        positions=[item['rect']['bottom'] for item in controls if item]
        rows=[]
        for bottom in sorted(positions):
            if not rows or abs(bottom-rows[-1][0])>2:
                rows.append([bottom])
            else:
                rows[-1].append(bottom)
        report.check(label+' filter controls form two aligned rows',
                     len(rows)==2 and all(len(row)==3 for row in rows),positions)


def boundary_text_check(page,report,label,record):
    result=record.evaluate(r'''root=>{
      const selectors=[':scope > summary .ar-identity > strong',':scope > summary .ar-reference',
        '.ar-k342-hero-identity h3','.ar-k342-metric dd'];
      const entries=selectors.flatMap(selector=>[...root.querySelectorAll(selector)]).filter(e=>e.getClientRects().length>0).map(e=>{
        const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {tag:e.tagName,classes:e.className,text:e.textContent,
          clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,left:r.left,right:r.right,fontSize:s.fontSize,
          overflowWrap:s.overflowWrap,whiteSpace:s.whiteSpace,
          fits:(e.clientWidth===0||e.scrollWidth<=e.clientWidth+1)&&r.left>=-1&&r.right<=innerWidth+1};
      });return {entries};
    }''')
    report.check(label+' long identity and large money remain within their text boxes',
                 len(result['entries'])>=5 and all(r['fits'] for r in result['entries']),result)


def run_boundaries(ui,browser,server,report,width,styles,scripts,body,args,original_fixture):
    """Small additional scenes; they do not inflate the 15-module coverage count."""
    ui.build_fixture=lambda base:extend_fixture(original_fixture(base),boundary=True)
    name='boundary-'+str(width)
    try:
        with browser.new_context(viewport={'width':width,'height':900 if width>768 else 844},
                                 is_mobile=width<=768,has_touch=width<=768,
                                 timezone_id='Asia/Taipei',locale='zh-TW',service_workers='block') as context:
            page=ui.seed_and_install(context,server,report,name,styles,scripts,body)
            before=snapshot(ui,page)
            dump(report.output/(name+'-storage-before.json'),before)
            cases=[]
            modules=('materials',) if width in (1200,1101) else ('projects','materials','receivables','commissions')
            for module in modules:
                case={'name':name+'-'+module,'width':width,'module':module,'complete':False}
                print('RUN',case['name'],flush=True)
                try:
                    ui.navigate(page,'mobile' if page.locator('#mobileMenuButton').is_visible() else 'desktop',module)
                    if module=='projects':
                        # The extra synthetic project has no start/creation
                        # date. The real page defaults to the
                        # current year, so expose it with the existing read-only
                        # filter; do not alter dates or bypass module controls.
                        page.locator('#projectYearFilter:visible').select_option('')
                        button=page.locator('[data-project-detail="SYN-K39-LONG-PROJECT"]:visible').first
                        button.click()
                        heading=page.locator('#projectsApp .project-detail-head')
                        heading.wait_for(state='visible')
                        report.check(name+' actual project detail contains the synthetic long name',LONG_PROJECT in heading.inner_text())
                        inspect_node(page,report,case['name'],page.locator('#projectsView'),width,args.mode=='candidate')
                    elif module=='materials':
                        material_filter_check(page,report,width,case['name']+'-filters',args.mode=='candidate')
                        ledger=page.locator('#materialsApp .material-usage-ledger')
                        report.check(name+' material ledger contains real synthetic usage',
                                     '合成補料長備註' in ledger.inner_text(),ledger.inner_text()[:300])
                        inspect_node(page,report,case['name']+'-usage',ledger,width,args.mode=='candidate')
                    elif module=='receivables':
                        ar_details(page,report,width,case['name'],args.mode=='candidate',boundary=True)
                        record=page.locator('[data-ar-record="ar:'+LARGE_AR+'"]')
                        boundary_text_check(page,report,case['name'],record)
                    elif module=='commissions':
                        daily_details(page,report,width,case['name'],args.mode=='candidate',boundary=True)
                    report.check(case['name']+' preserves all storage and public data',snapshot(ui,page)==before)
                    case['complete']=True
                except Exception as error:
                    report.check(case['name']+' completes',False,str(error))
                    case['error']=str(error)
                    page.screenshot(path=report.qa/(case['name']+'-failure.png'))
                    close=page.locator('[data-close-detail]:visible,[data-close-employee]:visible,.quotation-close:visible,[data-cancel]:visible').first
                    if close.count():
                        close.click()
                cases.append(case)
                report.flush()
            after=snapshot(ui,page)
            dump(report.output/(name+'-storage-after.json'),after)
            report.data.setdefault('storageEvidence',{})[name]={'before':digest(before),'after':digest(after),'equal':before==after}
            report.check(name+' all boundary interactions preserve storage',before==after)
            report.data.setdefault('supplementalCases',[]).extend(cases)
    finally:
        ui.build_fixture=lambda base:extend_fixture(original_fixture(base))


def run_width(ui, browser, server, report, width, styles, scripts, body, args):
    name=('mobile-' if width<=768 else 'desktop-')+str(width)
    with browser.new_context(viewport={'width':width,'height':900 if width>768 else 844},
                             is_mobile=width<=768,has_touch=width<=768,
                             timezone_id='Asia/Taipei',locale='zh-TW',service_workers='block') as context:
        page=ui.seed_and_install(context,server,report,name,styles,scripts,body)
        report.check(name+' exact viewport',page.evaluate('innerWidth')==width)
        before=snapshot(ui,page)
        dump(report.output/(name+'-storage-before.json'),before)
        report.data.setdefault('storageEvidence',{})[name]={'before':digest(before)}
        if args.mode=='candidate':
            stylesheet_guard(page,report,styles)
        for module,title,view,primary in ui.MODULES:
            label=name+' '+module
            print('RUN',label,flush=True)
            case={'width':width,'module':module,'title':title,'complete':False}
            try:
                nav='mobile' if page.locator('#mobileMenuButton').is_visible() else 'desktop'
                ui.navigate(page,nav,module)
                page.locator(view).wait_for(state='visible')
                w=witness(page,view,module)
                case['witness']=w
                report.check(label+' populated real module',w['populated'],w)
                control=page.locator(view+' '+primary+':visible').first
                report.check(label+' primary control present',control.count()>0)
                if control.count() and control.is_enabled():
                    control.click(trial=True,timeout=4000)
                    report.check(label+' primary control reachable',True)
                ui.prepare_overview(page,report,label,module,view)
                measured=page.locator(view).evaluate(MEASURE)
                case['measurementFile']=name+'-'+module+'-measurement.json'
                dump(report.output/case['measurementFile'],measured)
                report.check(label+' viewport and ancestor clipping',measured['documentWidth']<=width+1 and not measured['clipped'],
                             {'documentWidth':measured['documentWidth'],'clipped':measured['clipped'],'internalHorizontalScrollerCount':len(measured['internalScrollers'])})
                if measured['moneyValues']:
                    report.check(label+' semantic currency values remain single-line and uncut',
                                 all(value['fits'] for value in measured['moneyValues']),
                                 [value for value in measured['moneyValues'] if not value['fits']])
                image=name+'-'+module+'.png'
                page.screenshot(path=report.qa/image,full_page=False)
                case['screenshot']='screenshots/'+image
                if args.details:
                    module_details(page,report,width,name,module,view,args.mode=='candidate')
                after=snapshot(ui,page)
                report.check(label+' all durable mirrors and public data unchanged',after==before,
                             None if after==before else {'before':digest(before),'after':digest(after)})
                case['complete']=True
            except Exception as error:
                report.check(label+' completes',False,str(error))
                case['error']=str(error)
                page.screenshot(path=report.qa/(name+'-'+module+'-failure.png'))
                close=page.locator('[data-close-detail]:visible,[data-close-employee]:visible,.quotation-close:visible,[data-cancel]:visible').first
                if close.count():
                    close.click()
            report.data['cases'].append(case)
            report.flush()
        after=snapshot(ui,page)
        dump(report.output/(name+'-storage-after.json'),after)
        report.data['storageEvidence'][name].update(after=digest(after),equal=before==after)
        report.check(name+' full navigation storage equality',before==after)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,default=Path(__file__).resolve().parents[1])
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--mode',choices=('baseline','candidate'),default='candidate')
    parser.add_argument('--widths',default='1440,1024,768,390,320')
    parser.add_argument('--browser-executable',default=None)
    parser.add_argument('--details',action='store_true')
    parser.add_argument('--edges',action='store_true',help='Add long-name/large-amount scenes and material 1200/1101px breakpoint probes.')
    args=parser.parse_args()
    args.source=args.source.resolve()
    sys.dont_write_bytecode=True
    sys.path.insert(0,str(args.source/'.p41-k35-tests'))
    ui=importlib.import_module('interface_acceptance')
    if ui.ROOT.resolve()!=args.source:
        raise RuntimeError('Fixture import did not resolve the requested exact source')
    original_fixture=ui.build_fixture
    ui.build_fixture=lambda base:extend_fixture(original_fixture(base))
    report=ui.Report(args.output.resolve(),baseline=args.mode=='baseline')
    report.data.update(schema='k39-layout-audit-v1',source=str(args.source),
        mode=args.mode,widths=[int(v) for v in args.widths.split(',')],
        applicationJavascriptModified=False,originalTestsModified=False,
        scope='15 real modules, declared viewports, AR single/group/detail alignment, original controls and optional cancelled dialogs',
        syntheticFixtureAdditions='One invoice-free companion billing, seeded before storage baseline, produces a genuine project group.',
        limitations=['Synthetic data only; no production authentication or cloud sync tested.',
                     'Geometry is measured, while aesthetic consistency also requires screenshot review.',
                     'Normal internal horizontal table scrolling is reported separately from clipping.'])
    try:
        styles,scripts,body=ui.paths_and_dom()
        report.data['sourceAssets']={path:hashlib.sha256((args.source/path).read_bytes()).hexdigest() for path in ['index.html']+styles+scripts}
        with ui.make_server(styles,scripts) as server,sync_playwright() as p:
            browser=p.chromium.launch(**({'executable_path':args.browser_executable} if args.browser_executable else {}))
            report.data['browserVersion']=browser.version
            for width in report.data['widths']:
                run_width(ui,browser,server,report,width,styles,scripts,body,args)
                if args.edges:
                    run_boundaries(ui,browser,server,report,width,styles,scripts,body,args,original_fixture)
            if args.edges and 1440 in report.data['widths']:
                for width in (1200,1101):
                    run_boundaries(ui,browser,server,report,width,styles,scripts,body,args,original_fixture)
            browser.close()
        report.check('No non-loopback requests attempted',not report.data['externalRequests'],report.data['externalRequests'])
        report.check('No browser page errors',not report.data['pageErrors'],report.data['pageErrors'])
        report.check('Every declared real-module case completed',
                     len(report.data['cases'])==15*len(report.data['widths']) and all(c['complete'] for c in report.data['cases']))
        if args.edges:
            expected=4*len(report.data['widths'])+(2 if 1440 in report.data['widths'] else 0)
            report.check('Every declared supplemental boundary case completed',
                         len(report.data.get('supplementalCases',[]))==expected and all(c['complete'] for c in report.data['supplementalCases']))
    except Exception as error:
        report.check('Audit runtime completes',False,str(error))
        report.data['exception']=traceback.format_exc()
    report.data['status']='PASS' if not report.data['failures'] else 'FAIL'
    report.flush()
    print(json.dumps({k:report.data[k] for k in ('status','passCount','failCount')},ensure_ascii=False),flush=True)
    return 0 if report.data['status']=='PASS' else 1


if __name__=='__main__':
    raise SystemExit(main())
