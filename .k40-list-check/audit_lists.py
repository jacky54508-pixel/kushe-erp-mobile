#!/usr/bin/env python3
"""Real list/menu acceptance using owned fixtures and blocked remote requests.

The baseline and candidate run in separate processes/profiles. Existing business
handlers are observed, not replaced. Confirmations are dismissed; forms cancel.
"""
import argparse
import hashlib
import importlib
import json
from pathlib import Path
import sys
import traceback

from playwright.sync_api import sync_playwright
from list_fixture import extend_fixture, EXPECTED_ACTIONS, QUOTE_IDS, QUOTE_NUMBERS

MODULES = [
    ('quotations', '#quotationsView', '.quotation-desktop-list tbody tr'),
    ('billings', '#billingsView', '.billing-list-table tbody tr'),
    ('materials', '#materialsView', '.materials-desktop-table tbody tr'),
    ('employees', '#employeesView', '.employee-table tbody tr'),
    ('commissions', '#commissionsView', '.daily-work-table tbody tr'),
]
ACTION_ATTRIBUTES = [
    'data-quote-view', 'data-quote-edit', 'data-quote-delete',
    'data-quote-unconfirm', 'data-quote-revise',
    'data-billing-detail', 'data-billing-discount-readonly',
    'data-billing-edit', 'data-billing-delete',
    'data-inventory-receive', 'data-inventory-opening',
    'data-edit-material-master', 'data-delete-material-master',
    'data-view-employee', 'data-edit-employee', 'data-status-employee',
    'data-delete-employee', 'data-daily-view', 'data-daily-edit',
    'data-daily-delete', 'data-daily-unbilled', 'data-view-commission-agreement',
]
QUOTE_FIELDS = ['number', 'date', 'customer', 'project', 'pricing',
                'amount', 'tax', 'total', 'dueDate', 'status']


def dump(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2)+'\n')


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True,
                                    separators=(',', ':')).encode()).hexdigest()


def snapshot(ui, page):
    return {'durable': ui.finance.raw(page), 'public': ui.finance.public(page),
            'webStorage': page.evaluate('''()=>Object.fromEntries(
                ['localStorage','sessionStorage'].map(k=>[k,Object.fromEntries(
                Object.keys(window[k]).sort().map(n=>[n,window[k].getItem(n)]))]))''')}


ROW_SIGNATURES = r'''(view,args)=>{
  const text=e=>(e?.textContent||'').replace(/\s+/g,' ').trim();
  const actions=row=>[...row.querySelectorAll('button')].flatMap(b=>
    args.actions.filter(a=>b.hasAttribute(a)).map(a=>({action:a,id:b.getAttribute(a),
      text:text(b),disabled:b.disabled,handler:String(b.onclick)})))
    .sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return [...view.querySelectorAll(args.rows)].filter(r=>r.querySelector('td:not([colspan])')).map(row=>{
    const cells=[...row.children].filter(e=>e.tagName==='TD'),last=cells.at(-1),ops=actions(last);
    let fields;
    if(args.module==='quotations'){
      const modern=row.querySelector('[data-quote-field]');
      fields=Object.fromEntries(args.fields.map((key,i)=>[key,text(modern?
        row.querySelector(`[data-quote-field="${key}"]`):cells[i])]));
    }else fields=cells.slice(0,-1).map(text);
    const selection=[...row.querySelectorAll('input[type=checkbox]')].map(e=>({
      id:e.getAttribute('data-billing-bundle-select'),checked:e.checked,disabled:e.disabled}));
    return {id:row.dataset.quotationId||row.dataset.dailyBatch||ops[0]?.id,
      fields,actions:ops,selection,
      persistentActionStatus:[...last.querySelectorAll('.commission-status')].map(text)};
  });
}'''

MOBILE_QUOTES = r'''view=>{
 const text=e=>(e?.textContent||'').replace(/\s+/g,' ').trim();
 return [...view.querySelectorAll('.mobile-quotations .mobile-record-card')].map(card=>({
   id:card.querySelector('[data-quote-view]')?.dataset.quoteView,
   title:text(card.querySelector('.mobile-record-card__title')),
   amount:text(card.querySelector('.mobile-record-card__amount')),
   badges:text(card.querySelector('.mobile-quote-badges')),
   meta:[...card.querySelectorAll('.mobile-meta-row')].map(text),
   actions:[...card.querySelectorAll('button')].flatMap(b=>[...b.attributes]
     .filter(a=>a.name.startsWith('data-quote-')).map(a=>({action:a.name,id:a.value,
       text:text(b),disabled:b.disabled,handler:String(b.onclick)})))
     .sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))
 }));
}'''

ROW_GEOMETRY = r'''(view,args)=>{
 const box=e=>{const b=e.getBoundingClientRect();return {left:b.left,right:b.right,
   top:b.top,bottom:b.bottom,width:b.width,height:b.height};};
 const textBounds=e=>{const r=document.createRange();r.selectNodeContents(e);
   const rects=[...r.getClientRects()].filter(x=>x.width>.1&&x.height>.1);
   const s=getComputedStyle(e),b=box(e),left=b.left+parseFloat(s.paddingLeft||0),
   right=b.right-parseFloat(s.paddingRight||0),top=b.top+parseFloat(s.paddingTop||0),
   bottom=b.bottom-parseFloat(s.paddingBottom||0);
   const tops=[...new Set(rects.map(x=>Math.round(x.top*2)/2))];
   return {text:e.textContent.trim(),box:b,rects:rects.map(x=>({left:x.left,right:x.right,
     top:x.top,bottom:x.bottom})),lines:tops.length,complete:rects.every(x=>
       x.left>=left-1&&x.right<=right+1&&x.top>=top-1&&x.bottom<=bottom+1)};};
 const rows=[...view.querySelectorAll(args.rows)].filter(e=>e.getBoundingClientRect().width>0);
 const money=[...view.querySelectorAll('[data-quote-field="amount"],[data-quote-field="tax"],[data-quote-field="total"]')]
   .filter(e=>e.getBoundingClientRect().width>0).map(textBounds);
 const names=[...view.querySelectorAll('[data-quote-field="number"],[data-quote-field="customer"],[data-quote-field="project"]')]
   .filter(e=>e.getBoundingClientRect().width>0).map(textBounds);
 const rowBoxes=rows.map(e=>({id:e.dataset.quotationId||e.dataset.dailyBatch,
   box:box(e),scrollWidth:e.scrollWidth,clientWidth:e.clientWidth}));
 const actionRows=[...view.querySelectorAll('.k40-row-actions')]
   .filter(e=>e.getBoundingClientRect().width>0).flatMap(e=>{
     const primary=e.querySelector(':scope > button'),summary=e.querySelector(':scope > details[data-k40-row-menu] > summary');
     if(!primary||!summary)return [];
     const a=box(primary),b=box(summary);
     return [{primary:primary.textContent.trim(),summary:summary.textContent.trim(),
       primaryBox:a,summaryBox:b,centerDelta:Math.abs((a.top+a.bottom-b.top-b.bottom)/2),
       orderedWithoutOverlap:b.left>=a.right-1}];
   });
 return {documentWidth:document.documentElement.scrollWidth,viewport:innerWidth,
   money,names,rows:rowBoxes,actionRows,tableVisible:rows.length>0};
}'''

MENU_GEOMETRY = r'''menu=>{
 const panel=menu.querySelector('.k40-row-menu-panel'),trigger=menu.querySelector('summary');
 const box=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,
 top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
 const p=box(panel),buttons=[...panel.querySelectorAll('button')].filter(b=>!b.disabled).map(b=>{
   const r=box(b),hit=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);
   return {text:b.textContent.trim(),box:r,reachable:!!hit&&(hit===b||b.contains(hit)),
     handler:String(b.onclick)};});
 return {open:menu.open,panel:p,trigger:box(trigger),inViewport:p.left>=-1&&p.right<=innerWidth+1&&
   p.top>=-1&&p.bottom<=innerHeight+1,buttons,parentPreserved:panel.parentElement===menu,
   apiAvailable:typeof HTMLElement.prototype.showPopover==='function',
   popover:panel.hasAttribute('popover'),activePopover:panel.matches(':popover-open'),
   expanded:trigger.getAttribute('aria-expanded'),summaryName:trigger.getAttribute('aria-label')||trigger.textContent.trim()};
}'''


def capture(page, view, module, rows):
    return page.locator(view).evaluate(ROW_SIGNATURES,
        {'rows': rows, 'module': module, 'actions': ACTION_ATTRIBUTES, 'fields': QUOTE_FIELDS})


def complete_reference(values,module):
    """Require every field and every captured original action/handler identity."""
    if not values or len({v.get('id') for v in values})!=len(values):return False
    counts={'billings':12,'materials':8,'employees':9,'commissions':8}
    for row in values:
        if not row.get('id') or not row.get('actions'):return False
        fields=row.get('fields')
        if module=='quotations':
            if not isinstance(fields,dict) or set(fields)!=set(QUOTE_FIELDS):return False
            texts=fields.values()
        else:
            if not isinstance(fields,list) or len(fields)!=counts[module]:return False
            texts=fields
        if not all(isinstance(v,str) for v in texts):return False
        if not all(set(a)=={'action','id','text','disabled','handler'} and
                   all(isinstance(a[k],str) for k in ['action','id','text','handler'])
                   and isinstance(a['disabled'],bool) for a in row['actions']):return False
    if module=='quotations':
        rows={v['id']:v for v in values}
        return all(qid in rows and sorted(a['action'].replace('data-quote-','')
                   for a in rows[qid]['actions'])==expected
                   for qid,expected in EXPECTED_ACTIONS.items())
    return True


def cleanup_existing_controls(page):
    """Failure recovery only, using actual original footer/backdrop controls."""
    layer=page.locator('#quotationLayer')
    if not layer.count() or not layer.is_visible():return {'needed':False,'closed':True}
    attempts=[]
    for selector in ['footer [data-cancel]','footer .quotation-close',
                     '.quotation-close','.commission-drawer-backdrop']:
        for button in layer.locator(selector+':visible').all():
            try:
                button.click(trial=True,timeout=500)
                button.click(timeout=1200)
                layer.wait_for(state='hidden',timeout=1500)
                return {'needed':True,'closed':True,'control':selector,'priorAttempts':attempts}
            except Exception as error:
                attempts.append({'control':selector,'error':str(error)})
    return {'needed':True,'closed':False,'attempts':attempts,
            'recovery':'The owned context closes; the next baseline module opens an independent profile.'}


def screenshot_list(page,report,label,view,rows,module):
    """Normal scrolling only, after interactions/overlays have finished."""
    if page.locator('#quotationLayer:visible').count():
        return {'captured':False,'reason':'Existing failed drawer remains open; failure screenshot preserved.'}
    desktop=page.locator(view+' '+rows+':visible').first
    mobile_selectors={'quotations':'.mobile-quotations .mobile-record-card',
       'billings':'.mobile-billing-card','materials':'.material-mobile-card',
       'employees':'.employee-mobile-card','commissions':'.daily-mobile-card'}
    anchor=desktop if desktop.count() else page.locator(view+' '+mobile_selectors[module]+':visible').first
    if not anchor.count():raise RuntimeError('No real row/card to show in list screenshot')
    result=anchor.evaluate('''row=>{
      const target=row.closest('table')?.querySelector('thead')||row;
      for(let p=row.parentElement;p;p=p.parentElement){
        if(p.scrollWidth>p.clientWidth+1&&/(auto|scroll)/.test(getComputedStyle(p).overflowX))p.scrollLeft=0;
      }
      target.scrollIntoView({block:'start',inline:'nearest',behavior:'instant'});
      const topbar=document.querySelector('.topbar'),bar=topbar?.getBoundingClientRect();
      const desired=(bar&&bar.width>0?Math.max(0,bar.bottom):0)+12;
      const delta=target.getBoundingClientRect().top-desired;
      const frame=target.closest('.page-frame');
      if(frame)frame.scrollTop+=delta;else window.scrollBy(0,delta);
      return {method:'Original scroll containers; no CSS or DOM mutation',desiredTop:desired};
    }''')
    page.screenshot(path=report.qa/(label+'-list.png'))
    result.update(captured=True,screenshot='screenshots/'+label+'-list.png',
        firstRow=anchor.bounding_box())
    dump(report.output/(label+'-list-position.json'),result)
    return result


def inspect_geometry(page, report, measure, label, view, rows, candidate):
    measured = page.locator(view).evaluate(measure)
    detail = page.locator(view).evaluate(ROW_GEOMETRY, {'rows': rows})
    dump(report.output/(label+'-measurement.json'), {'general': measured, 'rows': detail})
    report.check(label+' document fits viewport', measured['documentWidth']<=page.viewport_size['width']+1)
    report.check(label+' controls not cut by ancestors', not measured['clipped'], measured['clipped'])
    if candidate and detail['money']:
        report.check(label+' signed financial amounts complete and single-line',
                     all(v['complete'] and v['lines']==1 for v in detail['money']), detail['money'])
    if candidate and detail['names']:
        report.check(label+' long identity fields remain complete with natural wrapping',
                     all(v['complete'] for v in detail['names']), detail['names'])
    if candidate and detail['actionRows']:
        report.check(label+' primary and more controls share a horizontal baseline',
                     all(v['centerDelta']<=1.1 and v['orderedWithoutOverlap']
                         for v in detail['actionRows']),detail['actionRows'])
    normal_ids={QUOTE_IDS[key] for key in ('draft','confirmed','used','void','last')}
    normal_rows=[r for r in detail['rows'] if r['id'] in normal_ids]
    if candidate and label.endswith('-quotations') and detail['tableVisible']:
        report.check(label+' controlled normal quote rows stay compact without fixed heights',
                     len(normal_rows)==len(normal_ids) and
                     all(0<r['box']['height']<=110 for r in normal_rows),normal_rows)
    page.screenshot(path=report.qa/(label+'.png'))
    return detail


def menu_interactions(page, report, label, view, module):
    menus=page.locator(view+' details[data-k40-row-menu]:visible')
    count=menus.count()
    report.check(label+' no empty additional-action menus',page.locator(view).evaluate(
        '''v=>[...v.querySelectorAll('[data-k40-row-menu]')].every(m=>
        m.querySelector('.k40-row-menu-panel button'))'''))
    if not count:
        return {'visibleMenus':0,'reason':'Original mobile cards or no secondary actions at this width.'}
    observations=[]
    for index,position in [(0,'first'),(count-1,'last')]:
        menu=menus.nth(index);trigger=menu.locator('summary')
        menu.evaluate('e=>window.__k40MenuProbe.start(e)')
        trigger.scroll_into_view_if_needed()
        page.evaluate("()=>window.__k40MenuProbe.mark('after-scroll-into-view')")
        trigger.focus()
        page.evaluate("()=>window.__k40MenuProbe.mark('after-focus-before-Enter')")
        trigger.press('Enter')
        menu.locator('.k40-row-menu-panel').wait_for(state='visible')
        page.wait_for_timeout(50)
        state=menu.evaluate(MENU_GEOMETRY);observations.append({'position':position,**state})
        page.evaluate("()=>window.__k40MenuProbe.mark('original-50ms-gate-snapshot')")
        report.check(label+' '+position+' menu opens by Enter',state['open'])
        expected_path=(not state['apiAvailable'] and not state['activePopover']) if report.data['fallback'] else (
            state['apiAvailable'] and state['popover'] and state['activePopover'])
        report.check(label+' '+position+' actual native/fallback route is exercised',expected_path,
                     {'forcedFallback':report.data['fallback'],'apiAvailable':state['apiAvailable'],
                      'popover':state['popover'],'activePopover':state['activePopover']})
        report.check(label+' '+position+' menu stays within viewport and top layer',
            state['inViewport'] and state['parentPreserved'] and bool(state['buttons']) and
            all(v['reachable'] for v in state['buttons']),state)
        # Preserve the existing 50ms gates above. Only the diagnostic recording
        # continues to 100ms; there is no wait inserted before opening the menu.
        page.wait_for_function('()=>window.__k40MenuProbe.read().finished',timeout=1200)
        probe=page.evaluate('()=>window.__k40MenuProbe.read()')
        dump(report.output/(label+'-'+position+'-opening-probe.json'),probe)
        for button in menu.locator('.k40-row-menu-panel button:enabled').all():
            button.click(trial=True,timeout=4000)
        page.screenshot(path=report.qa/(label+'-'+position+'-menu.png'))
        page.keyboard.press('Escape')
        page.wait_for_function('(m)=>!m.open',arg=menu.element_handle())
        report.check(label+' '+position+' Escape restores trigger focus',trigger.evaluate('e=>document.activeElement===e'))
        trigger.press('Space')
        menu.locator('.k40-row-menu-panel').wait_for(state='visible')
        page.mouse.click(page.viewport_size['width']-3,3)
        page.wait_for_function('(m)=>!m.open',arg=menu.element_handle())
        report.check(label+' '+position+' outside click closes menu',not menu.get_attribute('open'))
    # Switch two actual menus: an earlier row must not remain open.
    if count>1:
        first,last=menus.first,menus.last
        first.locator('summary').scroll_into_view_if_needed();first.locator('summary').click()
        last.locator('summary').scroll_into_view_if_needed();last.locator('summary').click()
        report.check(label+' at most one additional-action menu is open',
                     page.locator(view+' details[data-k40-row-menu][open]').count()==1)
        page.keyboard.press('Escape')
    # A real wheel scroll should dismiss an open menu; no synthetic event dispatch.
    menus.first.locator('summary').scroll_into_view_if_needed();menus.first.locator('summary').click()
    scroll_expression='''()=>({x:scrollX,y:scrollY,nodes:[...document.querySelectorAll('*')]
      .map((e,index)=>({index,left:e.scrollLeft,top:e.scrollTop}))})'''
    scroll_before=page.evaluate(scroll_expression)
    page.mouse.move(page.viewport_size['width']/2,page.viewport_size['height']-30)
    page.mouse.wheel(0,260);page.wait_for_timeout(180)
    scroll_after=page.evaluate(scroll_expression)
    moved=scroll_before['x']!=scroll_after['x'] or scroll_before['y']!=scroll_after['y'] or any(
        a['left']!=b['left'] or a['top']!=b['top']
        for a,b in zip(scroll_before['nodes'],scroll_after['nodes']) if a['index']==b['index'])
    scroll_witness={'case':label,'actualPositionChanged':moved,
       'menuClosed':page.locator(view+' details[data-k40-row-menu][open]').count()==0}
    report.data.setdefault('scrollWitnesses',[]).append(scroll_witness)
    if moved:
        report.check(label+' actual page scrolling dismisses menu',scroll_witness['menuClosed'],scroll_witness)
    else:
        scroll_witness['notApplicableReason']='Wheel produced no page/container displacement; short list is not a scroll-close witness.'
        page.keyboard.press('Escape')
    for hidden_selector in (view,'#appShell'):
        menu=page.locator(view+' details[data-k40-row-menu]:visible').first
        menu.locator('summary').scroll_into_view_if_needed();menu.locator('summary').click()
        handle=menu.element_handle()
        hidden_node=page.locator(hidden_selector)
        previous=hidden_node.get_attribute('hidden')
        try:
            hidden_node.evaluate('e=>{e.hidden=true}')
            page.wait_for_function('(m)=>!m.open',arg=handle)
            report.check(label+' hiding '+hidden_selector+' closes floating menu',
                         handle.evaluate('e=>!e.open&&!e.querySelector(".k40-row-menu-panel").hasAttribute("popover")'))
        finally:
            hidden_node.evaluate('(e,value)=>{if(value===null)e.removeAttribute("hidden");else e.setAttribute("hidden",value)}',previous)
        report.check(label+' controlled visibility restored '+hidden_selector,
                     hidden_node.get_attribute('hidden')==previous)
    dump(report.output/(label+'-menus.json'),observations)
    return {'visibleMenus':count,'reviewedPositions':['first','last'],'observations':observations}


def find_quote_row(page, qid):
    selector=f'[data-quote-view="{qid}"]'
    buttons=page.locator('#quotationsView '+selector+':visible')
    button=buttons.first
    return button.locator('xpath=ancestor::*[self::tr or contains(concat(" ",normalize-space(@class)," ")," mobile-record-card ")][1]')


def expose_button(row, attribute, qid):
    button=row.locator(f'[{attribute}="{qid}"]').first
    if not button.is_visible():
        details=button.locator('xpath=ancestor::details[1]')
        details.locator('summary').scroll_into_view_if_needed()
        details.locator('summary').click()
        button.wait_for(state='visible')
    button.scroll_into_view_if_needed()
    return button


def quote_cancelled_actions(page, report, ui, label, before):
    outcomes=[]
    for key in ('draft','sent','confirmed','used','void'):
        qid=QUOTE_IDS[key]
        for action in EXPECTED_ACTIONS[qid]:
            row=find_quote_row(page,qid)
            button=expose_button(row,'data-quote-'+action,qid)
            if action in ('delete','unconfirm','revise'):
                messages=[]
                def dismiss(dialog):
                    messages.append({'type':dialog.type,'message':dialog.message});dialog.dismiss()
                page.once('dialog',dismiss)
                button.click()
                report.check(label+' '+key+' '+action+' retains original confirmation',
                    len(messages)==1 and messages[0]['type']=='confirm',messages)
                if action!='delete' and messages:
                    report.check(label+' '+key+' '+action+' confirmation uses selected record',
                                 QUOTE_NUMBERS[key] in messages[0]['message'])
            else:
                button.click()
                layer=page.locator('#quotationLayer')
                layer.wait_for(state='visible')
                if action=='view':
                    report.check(label+' '+key+' view shows selected record',
                                 QUOTE_NUMBERS[key] in layer.inner_text())
                else:
                    report.check(label+' '+key+' edit opens existing form',
                                 layer.locator('#quotationForm').count()==1)
                layer.locator('.quotation-close:visible,[data-cancel]:visible').first.click()
                layer.wait_for(state='hidden')
            after=snapshot(ui,page)
            report.check(label+' '+key+' '+action+' changes no stored data',before==after)
            outcomes.append({'id':qid,'action':action,'cancelledOrReadOnly':True,'storageEqual':before==after})
    dump(report.output/(label+'-actions.json'),outcomes)


def run_width(args, ui, k39, browser, server, report, width, assets, baseline, selected_modules=None):
    suffix='-fallback' if args.fallback else ''
    name=str(width)+suffix
    selected_modules=selected_modules or MODULES
    profile=name+('-baseline-'+selected_modules[0][0] if args.mode=='baseline' else '')
    styles,scripts,body=assets
    with browser.new_context(viewport={'width':width,'height':900 if width>820 else 844},
            is_mobile=width<=820,has_touch=width<=820,locale='zh-TW',timezone_id='Asia/Taipei',
            service_workers='block') as context:
        context.add_init_script(path=str(Path(__file__).with_name('menu_probe.js')))
        if args.fallback:
            context.add_init_script("Object.defineProperty(HTMLElement.prototype,'showPopover',{value:undefined,configurable:true});Object.defineProperty(HTMLElement.prototype,'hidePopover',{value:undefined,configurable:true});")
        page=ui.seed_and_install(context,server,report,profile,styles,scripts,body)
        page.evaluate('''()=>{window.__k40RestoreIdInputs();delete window.__k40RestoreIdInputs}''')
        before=snapshot(ui,page);dump(report.output/(profile+'-storage-before.json'),before)
        report.data.setdefault('storageEvidence',{})[profile]={'before':digest(before)}
        signatures={};case_count=0
        for module,view,rows in selected_modules:
            label=name+'-'+module
            case={'width':width,'module':module,'complete':False,
                  'referenceCaptureComplete':False,'interactionComplete':False,
                  'storageProfile':profile,'storageUnchanged':False}
            try:
                ui.navigate(page,'mobile' if page.locator('#mobileMenuButton').is_visible() else 'desktop',module)
                page.locator(view).wait_for(state='visible')
                ui.prepare_overview(page,report,label,module,view)
                values=capture(page,view,module,rows)
                report.check(label+' populated original real list',bool(values))
                signatures[module]={'desktop':values}
                case['referenceCaptureComplete']=complete_reference(values,module)
                report.check(label+' complete field/action/handler reference captured',case['referenceCaptureComplete'])
                if module=='quotations':
                    signatures[module]['mobile']=page.locator(view).evaluate(MOBILE_QUOTES)
                    by_id={v['id']:v for v in values}
                    report.check(label+' all declared quote states present',set(EXPECTED_ACTIONS)<=set(by_id))
                    for qid,expected in EXPECTED_ACTIONS.items():
                        observed=sorted(x['action'].replace('data-quote-','') for x in by_id.get(qid,{}).get('actions',[]))
                        report.check(label+' original allowed action states '+qid,observed==expected,observed)
                if baseline:
                    expected=baseline['signatures'].get(name,baseline['signatures'].get(str(width),{}))[module]
                    report.check(label+' every original field and action identity retained',signatures[module]==expected,
                        None if signatures[module]==expected else {'baseline':expected,'candidate':signatures[module]})
                geometry=inspect_geometry(page,report,k39.MEASURE,label,view,rows,args.mode=='candidate')
                case['visibleRows']=len(geometry['rows'])
                if args.mode=='candidate':
                    case['menus']=menu_interactions(page,report,label,view,module)
                if module=='quotations':
                    quote_cancelled_actions(page,report,ui,label,before)
                    query=page.locator('#quoteQuery');query.fill('SYN-K40-NO-MATCH-ISOLATED-EMPTY')
                    page.wait_for_function("()=>document.querySelector('.quotation-desktop-list tbody tr td[colspan]')")
                    empty=capture(page,view,module,rows)
                    report.check(label+' empty filter shows no stale record actions',not empty and
                        page.locator('#quotationsApp [data-quote-view]').count()==0)
                    page.screenshot(path=report.qa/(label+'-empty.png'))
                    page.locator('#quoteQuery').fill('')
                    page.wait_for_function('id=>!!document.querySelector(`[data-quote-view="${id}"]`)',arg=QUOTE_IDS['draft'])
                after=snapshot(ui,page)
                report.check(label+' raw durable and all web storage unchanged',before==after)
                case['complete']=True;case['interactionComplete']=True;case_count+=1
            except Exception as error:
                case['error']=str(error);report.check(label+' completes',False,str(error))
                case['exception']=traceback.format_exc()
                try:
                    diagnostic={'exception':case['exception'],
                      'originalInteractionDiagnostic':ui.interaction_diagnostic(page),
                      'menuProbe':page.evaluate('()=>window.__k40MenuProbe?.read()||null')}
                    dump(report.output/(label+'-failure-diagnostic.json'),diagnostic)
                except Exception as diagnostic_error:
                    case['diagnosticError']=str(diagnostic_error)
                page.screenshot(path=report.qa/(label+'-failure.png'))
                try:
                    case['failureCleanup']=cleanup_existing_controls(page)
                except Exception as cleanup_error:
                    case['failureCleanup']={'closed':False,'error':str(cleanup_error)}
            after=snapshot(ui,page)
            case['storageUnchanged']=before==after
            report.check(label+' data remains unchanged even after an observed UI failure',before==after)
            try:
                case['listScreenshot']=screenshot_list(page,report,label,view,rows,module)
            except Exception as screenshot_error:
                case['listScreenshot']={'captured':False,'error':str(screenshot_error)}
                report.check(label+' post-interaction list screenshot captured',False,str(screenshot_error))
            if args.mode=='baseline':
                dump(report.output/(profile+'-storage-after.json'),after)
            report.data['cases'].append(case);report.flush()
        after=snapshot(ui,page);dump(report.output/(profile+'-storage-after.json'),after)
        report.data['storageEvidence'][profile].update(after=digest(after),equal=before==after)
        report.data.setdefault('signatures',{}).setdefault(name,{}).update(signatures)
        report.check(profile+' all scoped list interactions complete',case_count==len(selected_modules))
        report.check(profile+' full read-only session data preservation',before==after)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,default=Path(__file__).resolve().parents[1])
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--widths',default='1440,1024,768,390,320')
    parser.add_argument('--mode',choices=('baseline','candidate'),default='candidate')
    parser.add_argument('--baseline-result',type=Path)
    parser.add_argument('--fallback',action='store_true')
    args=parser.parse_args();args.source=args.source.resolve()
    sys.dont_write_bytecode=True
    sys.path.insert(0,str(args.source/'.p41-k35-tests'))
    ui=importlib.import_module('interface_acceptance')
    sys.path.insert(0,str(args.source/'.k39-layout-check'))
    k39=importlib.import_module('audit_layout')
    if ui.ROOT.resolve()!=args.source:raise RuntimeError('Wrong source used by the fixture')
    original=ui.build_fixture;ui.build_fixture=lambda base:extend_fixture(original(base))
    # The unchanged K35 fixture calls the real saveDailyBatch during setup.
    # Give its uid() identical inputs in both isolated profiles, then restore
    # the environment before the read-only baseline. No Store method is mocked.
    ui.DATE_SCRIPT += r'''
    (()=>{
      const clock=Date.now,random=Math.random;let seed=40402026;
      Date.now=()=>1760925600000;
      Math.random=()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
      window.__k40RestoreIdInputs=()=>{Date.now=clock;Math.random=random;};
    })();
    '''
    report=ui.Report(args.output.resolve(),baseline=args.mode=='baseline')
    report.data.update(schema='kushe-k40-list-acceptance-v1',mode=args.mode,
       source=str(args.source),widths=[int(v) for v in args.widths.split(',')],fallback=args.fallback,
       businessHandlersReplaced=False,originalTestsModified=False,productionDataTouched=False,
       deterministicIdInputsDuringSyntheticSetupOnly=True,
       limitations=['Owned synthetic profiles only; remote requests blocked.',
       'Existing actions are opened/cancelled; no business write is accepted.',
       'Baseline/candidate field and handler identity are compared independently of CSS.'])
    try:
        baseline=json.loads(args.baseline_result.read_text()) if args.baseline_result else None
        if args.mode=='candidate' and baseline is None:raise RuntimeError('Candidate requires a completed original baseline RESULT.json')
        if baseline and (baseline.get('exception') or len(baseline.get('cases',[]))!=5*len(baseline['widths']) or
                         not all(c.get('referenceCaptureComplete') and c.get('storageUnchanged') for c in baseline['cases']) or
                         baseline['externalRequests'] or baseline['pageErrors'] or
                         not all(s['equal'] for s in baseline.get('storageEvidence',{}).values())):
            raise RuntimeError('Original reference capture or data isolation incomplete; comparison would be vacuous')
        assets=ui.paths_and_dom()
        report.data['sourceAssets']={p:hashlib.sha256((args.source/p).read_bytes()).hexdigest()
                                    for p in ['index.html']+assets[0]+assets[1]}
        if baseline:report.data['baselineResultSha256']=hashlib.sha256(args.baseline_result.read_bytes()).hexdigest()
        with ui.make_server(assets[0],assets[1]) as server,sync_playwright() as p:
            browser=p.chromium.launch();report.data['browserVersion']=browser.version
            for width in report.data['widths']:
                if args.mode=='baseline':
                    for module in MODULES:
                        run_width(args,ui,k39,browser,server,report,width,assets,baseline,[module])
                else:
                    run_width(args,ui,k39,browser,server,report,width,assets,baseline)
            browser.close()
        report.check('No outside-loopback requests attempted',not report.data['externalRequests'],report.data['externalRequests'])
        report.check('No browser page errors',not report.data['pageErrors'],report.data['pageErrors'])
        if args.mode=='candidate' and any(w>=621 for w in report.data['widths']):
            report.check('At least one real scrolling menu witness executed',
                         any(w['actualPositionChanged'] for w in report.data.get('scrollWitnesses',[])))
        report.check('All declared module/width cases complete',len(report.data['cases'])==5*len(report.data['widths']) and all(c['complete'] for c in report.data['cases']))
    except Exception as error:
        report.check('List audit runtime completes',False,str(error));report.data['exception']=traceback.format_exc()
    report.data['status']='PASS' if not report.data['failures'] else 'FAIL';report.flush()
    print(json.dumps({k:report.data[k] for k in ('status','passCount','failCount')},ensure_ascii=False),flush=True)
    return 0 if report.data['status']=='PASS' else 1


if __name__=='__main__':raise SystemExit(main())
