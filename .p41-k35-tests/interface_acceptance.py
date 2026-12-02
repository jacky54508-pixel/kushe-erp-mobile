#!/usr/bin/env python3
"""Whole-interface browser acceptance with existing synthetic Store fixtures.

The real app DOM, modules, controls, navigation and Store are used on loopback.
Only auth/cloud contracts are the existing local synthetic fixture: no sign-in,
production profile, Supabase connection, credentials or user backup is used.
No business writer is invoked after the baseline; dialogs are opened/cancelled.
"""
import argparse
from contextlib import contextmanager
import hashlib
import json
import mimetypes
from pathlib import Path
import re
import sys
import traceback
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k30-tests'))
import k30_browser_store as finance
from interface_fixture import build_fixture, NEW_WORK, SYNTHETIC_APP_CONTRACT

MODULES = [
    ('dashboard', '首頁總覽', '#dashboard', '#trendRange [data-range="12"]'),
    ('projects', '客戶／案場', '#projectsView', '#newProject'),
    ('quotations', '報價單管理', '#quotationsView', '#addQuotation'),
    ('billings', '請款單管理', '#billingsView', '#billingFromWork'),
    ('unbilled-work', '待請款施工', '#unbilledWorkView', '#openBillingManagement'),
    ('receivables', '應收帳款', '#receivablesView', ':is(#receivableQuery,.mobile-filter-bar input[type="search"])'),
    ('payables', '應付帳款', '#payablesView', '#newPayable'),
    ('banks', '銀行帳戶', '#banksView', '[data-bank-view="reconciliation"]'),
    ('invoices', '發票管理', '#invoicesView', '#newInputInvoice'),
    ('materials', '材料管理', '#materialsView', '#newMaterial'),
    ('employees', '員工管理', '#employeesView', '#newEmployee'),
    ('commissions', '出勤／業績', '#commissionsView', '#addCommission'),
    ('payroll', '薪資管理', '#payrollView', '[data-salary-expand]'),
    ('reports', '統計報表', '#reportsView', '#reportsMonth'),
    ('settings', '系統設定', '#settingsView', '#settingsSave'),
]
EXCLUDED_INFRA = {'assets/js/auth-gate.js', 'assets/js/cloud-sync.js', 'assets/js/erp-store.js'}
VIEWPORTS = {'desktop':(1440,1000),'mobile':(390,844)}
K35_STYLES = ('assets/css/enterprise-shell-k35.css','assets/css/enterprise-modules-k35.css')
DATE_SCRIPT = """(() => {
 const NativeDate=Date, fixed=NativeDate.parse('2026-10-20T02:00:00.000Z'), started=NativeDate.now();
 const now=()=>fixed+NativeDate.now()-started;
 window.Date=class extends NativeDate {
   constructor(...args){super(...(args.length?args:[now()]));}
   static now(){return now();}
 };
})();"""


def digest(value):
    return hashlib.sha256(json.dumps(value,ensure_ascii=False,sort_keys=True,
                                    separators=(',',':')).encode()).hexdigest()


class Report:
    def __init__(self, output, baseline=False):
        self.output=output
        output.mkdir(parents=True,exist_ok=True)
        self.qa=output/'screenshots'
        self.qa.mkdir(exist_ok=True)
        self.data={'schema':'k35-whole-interface-v1','status':'RUNNING',
                   'mode':'baseline' if baseline else 'candidate',
                   'productionDataTouched':False,'externalRequests':[],
                   'pageErrors':[],'checks':[],'failures':[],'cases':[],
                   'fixture':'existing K30/K28 synthetic context and real Store',
                   'remoteAuthenticationTested':False,'remoteSyncTested':False}
        self.scenes=[]

    def check(self,name,condition,details=None):
        item={'name':name,'passed':bool(condition)}
        if details is not None:
            item['details']=details
        self.data['checks'].append(item)
        if not condition:
            self.data['failures'].append(item)
            print('FAIL',name,str(details)[:700] if details is not None else '',flush=True)

    def flush(self):
        self.data['passCount']=sum(c['passed'] for c in self.data['checks'])
        self.data['failCount']=sum(not c['passed'] for c in self.data['checks'])
        (self.output/'RESULT.json').write_text(json.dumps(self.data,ensure_ascii=False,indent=2)+'\n')
        (self.output/'preview-scenes.json').write_text(json.dumps(self.scenes,ensure_ascii=False,indent=2)+'\n')


def paths_and_dom():
    index=(ROOT/'index.html').read_text()
    styles=re.findall(r'href="(assets/css/[^"?]+)',index)
    scripts=re.findall(r'src="(assets/js/[^"?]+)',index)
    missing=[p for p in styles+scripts if not (ROOT/p).is_file()]
    if missing:
        raise RuntimeError('Missing exact source files: '+', '.join(missing))
    body=re.search(r'<body[^>]*>(.*?)</body>',index,re.S).group(1)
    body=re.sub(r'<script\b[^>]*>.*?</script>','',body,flags=re.S|re.I)
    body=re.sub(r'((?:src|href)="assets/[^"?]+)\?[^" ]+',r'\1',body)
    return styles,scripts,body


def make_server(styles,scripts):
    server=finance.Server((ROOT/'assets/js/erp-store.js').read_bytes(),ROOT,extra=styles+scripts)
    server.resources['/fixture.html']=(finance.HTML.encode(),'text/html; charset=utf-8')
    for path in (ROOT/'assets').rglob('*'):
        if path.is_file() and path.suffix.lower() in ('.png','.svg','.webp','.jpg','.jpeg','.woff','.woff2','.ttf'):
            relative='/' + path.relative_to(ROOT).as_posix()
            server.resources[relative]=(path.read_bytes(),mimetypes.guess_type(path.name)[0] or 'application/octet-stream')
    return server


def restrict(context,server,report,device):
    def route(request):
        parsed=urlsplit(request.request.url)
        allowed=request.request.method=='GET' and parsed.scheme+'://'+parsed.netloc==server.origin and parsed.path in server.resources
        if allowed:
            request.continue_()
        else:
            report.data['externalRequests'].append({'device':device,'method':request.request.method,'url':request.request.url})
            request.abort()
    context.route('**/*',route)
    context.on('page',lambda p:p.on('pageerror',lambda e:report.data['pageErrors'].append({'device':device,'error':str(e)})))


def seed_and_install(context,server,report,device,styles,scripts,body):
    restrict(context,server,report,device)
    context.add_init_script(DATE_SCRIPT)
    page=context.new_page()
    page.set_default_timeout(6000)
    page.goto(server.origin+'/fixture.html',wait_until='load')
    report.check(device+' fresh owned profile accepts synthetic seed only',
                 page.evaluate('x=>__k28Seed(x)',build_fixture(finance.fixture())) is True)
    page.add_script_tag(url=server.origin+'/assets/js/erp-store.js')
    result=finance.call(page,'load')
    if not result['ok']:
        raise RuntimeError('Store load failed: '+str(result))
    result=finance.call(page,'saveCustomer',{'name':'青禾建設（合成）','note':'SYN-K35 synthetic baseline'},'SYN-K30-CUSTOMER')
    if not result['ok']:
        raise RuntimeError('Synthetic normalization failed: '+str(result))
    result=finance.call(page,'saveDailyBatch',NEW_WORK)
    if not result['ok']:
        raise RuntimeError('Synthetic unbilled/payroll fixture failed: '+str(result))
    report.check(device+' real synthetic Store includes all ledger witnesses',
                 all(finance.public(page).get(k) for k in ('billings','receivables','receipts','banks',
                        'bankTransactions','employees','payroll','quotations','materials','payables','dailyLogs')))
    page.evaluate(SYNTHETIC_APP_CONTRACT)
    # K30's focused financial fixture sets body[data-route] before app.js exists.
    # The real index body has no route attribute at startup. Leaving it behind
    # causes setupNavigation() to bind the whole body as a [data-route] button,
    # so every bubbling click navigates again and closes dialogs/mobile menus.
    page.evaluate('html=>{delete document.body.dataset.route;document.body.innerHTML=html;let viewport=document.head.querySelector("meta[name=viewport]");if(!viewport){viewport=document.createElement("meta");viewport.name="viewport";document.head.append(viewport);}viewport.content="width=device-width,initial-scale=1,viewport-fit=cover";}',body)
    report.check(device+' authentic pre-boot body has no inherited fixture route',
                 page.evaluate('()=>!document.body.hasAttribute("data-route")') is True)
    page.evaluate(r'''() => {
      window.__k35Events=[];
      const describe=e=>e?{tag:e.tagName,id:e.id,text:(e.innerText||e.getAttribute?.('aria-label')||'').slice(0,70),onclick:typeof e.onclick}:null;
      for(const type of ['pointerdown','pointerup','click']){
        document.addEventListener(type,event=>{
          const entry={type,at:performance.now(),target:describe(event.target),
            targetControl:describe(event.target.closest?.('button,a,summary')),
            beforeClass:document.body.className,x:event.clientX,y:event.clientY};
          __k35Events.push(entry);if(__k35Events.length>50)__k35Events.shift();
          queueMicrotask(()=>{entry.afterClass=document.body.className;entry.defaultPrevented=event.defaultPrevented;entry.dialogs=document.querySelectorAll('[role=dialog]').length;});
        },true);
      }
    }''')
    for path in styles:
        page.add_style_tag(url=server.origin+'/'+path)
    page.add_style_tag(content='*,*::before,*::after{scroll-behavior:auto!important;animation:none!important;transition:none!important}')
    for path in scripts:
        if path not in EXCLUDED_INFRA:
            page.add_script_tag(url=server.origin+'/'+path)
    try:
        page.wait_for_function("()=>window.__k35Synthetic && document.querySelector('#appShell')?.hidden===false && document.querySelector('#kpiGrid')?.children.length>0",timeout=20000)
    except Exception:
        page.screenshot(path=report.qa/(device+'-bootstrap-failure.png'))
        report.data['bootstrapText']=page.locator('body').inner_text()[:3000]
        print('BOOTSTRAP',report.data['bootstrapText'],report.data['pageErrors'],flush=True)
        raise
    return page


def interaction_diagnostic(page,primary=''):
    return page.evaluate(r'''primary=>{
      const box=e=>{if(!e)return null;const r=e.getBoundingClientRect();return {id:e.id,tag:e.tagName,onclick:typeof e.onclick,disabled:e.disabled,hidden:e.hidden,connected:e.isConnected,expanded:e.getAttribute('aria-expanded'),rect:{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};};
      let target=null;try{target=document.querySelector(primary);}catch(_){}
      return {route:document.body.dataset.route,bodyClass:document.body.className,
        viewport:{innerWidth,innerHeight,screenWidth:screen.width,visualWidth:visualViewport?.width,scale:visualViewport?.scale},
        viewportMeta:[...document.querySelectorAll('meta[name=viewport]')].map(e=>({inHead:document.head.contains(e),content:e.content})),
        target:box(target),menu:box(document.querySelector('#mobileMenuButton')),
        sidebar:box(document.querySelector('#sidebar')),
        dialogs:[...document.querySelectorAll('[role=dialog]')].map(box),
        controlCounts:{cloudSync:document.querySelectorAll('#cloudSyncButton').length,
                       logout:document.querySelectorAll('#logoutButton').length},
        events:window.__k35Events||[]};
    }''',primary)


def geometry(page,selector):
    return page.locator(selector).evaluate(r'''view=>{
      const visible=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none';};
      const r=view.getBoundingClientRect();
      const wrappers=[...view.querySelectorAll('*')].filter(e=>visible(e)&&/(auto|scroll)/.test(getComputedStyle(e).overflowX));
      const overflow=[];
      for(const e of view.querySelectorAll('button,input,select,textarea,summary,h1,h2,.commission-panel,.panel')){
        if(!visible(e))continue;
        const b=e.getBoundingClientRect();
        const withinScroller=wrappers.some(w=>w!==e&&w.contains(e));
        if(!withinScroller&&(b.left < -1 || b.right > innerWidth+1))overflow.push({tag:e.tagName,id:e.id,text:(e.innerText||e.getAttribute('aria-label')||'').slice(0,80),left:b.left,right:b.right});
      }
      return {viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,
        view:{left:r.left,right:r.right,width:r.width},overflow:overflow.slice(0,20),
        horizontalScrollers:wrappers.filter(e=>e.scrollWidth>e.clientWidth+1).length};
    }''')


def assert_storage(page,baseline,report,label):
    current=finance.raw(page)
    report.check(label+' preserves durable business data and emergency mirrors',current==baseline,
                 None if current==baseline else {'before':digest(baseline),'after':digest(current)})
    report.check(label+' public state equals durable primary',finance.public(page)==current['idb']['main'])


def check_media_boundary(page,report):
    results=page.evaluate(r'''paths=>paths.map(path=>{
      const sheet=[...document.styleSheets].find(s=>s.href&&new URL(s.href).pathname==='/'+path);
      if(!sheet)return {path,loaded:false};
      const rules=[...sheet.cssRules];
      const media=rules.filter(r=>r.type===CSSRule.MEDIA_RULE).map(r=>r.media.mediaText);
      return {path,loaded:true,ruleCount:rules.length,media,screenOnly:media.length>0&&media.every(m=>/^screen(?:\s|$)/i.test(m))};
    })''',list(K35_STYLES))
    for result in results:
        report.check('candidate CSSOM loads nonempty screen-scoped '+result['path'],
                     result.get('loaded') and result.get('ruleCount',0)>0 and result.get('screenOnly'),result)
    snapshot=r'''()=>{
      const selectors=['#appShell','.sidebar','.topbar','.page-frame','#dashboard',
                       '#kpiGrid > *','.panel','.panel-header','button','input','select'];
      const properties=['display','position','width','height','margin','padding','color',
                        'backgroundColor','border','borderRadius','boxShadow','fontSize',
                        'fontWeight','lineHeight','gridTemplateColumns','overflow'];
      return selectors.flatMap(selector=>[...document.querySelectorAll(selector)].slice(0,3).map((e,i)=>{
        const style=getComputedStyle(e);
        return {selector,index:i,styles:Object.fromEntries(properties.map(p=>[p,style[p]]))};
      }));
    }'''
    page.emulate_media(media='print')
    enabled=page.evaluate(snapshot)
    page.evaluate(r'''paths=>{
      window.__k35PrintSheets=[...document.styleSheets].filter(s=>s.href&&paths.some(p=>new URL(s.href).pathname==='/'+p)).map(s=>[s,s.disabled]);
      __k35PrintSheets.forEach(([sheet])=>sheet.disabled=true);
    }''',list(K35_STYLES))
    disabled=page.evaluate(snapshot)
    page.evaluate('()=>__k35PrintSheets.forEach(([sheet,disabled])=>sheet.disabled=disabled)')
    page.emulate_media(media='screen')
    report.check('K35 screen-only CSS leaves representative print computed styles identical',enabled==disabled,
                 None if enabled==disabled else {'withCandidate':enabled,'withoutCandidate':disabled})


def navigate(page,device,module):
    if device.startswith('mobile'):
        menu=page.locator('#mobileMenuButton')
        if menu.get_attribute('aria-expanded')!='true':
            menu.click()
        page.wait_for_function("()=>document.querySelector('#mobileMenuButton')?.getAttribute('aria-expanded')==='true'",timeout=3000)
    page.locator('#mainNav a[data-module="'+module+'"]').click()
    page.wait_for_function('(module)=>document.body.dataset.route===module',arg=module)


def close_dialog(page,selector):
    close=page.locator(selector+ ' [data-close-detail]:visible, '+selector+' [data-close-employee]:visible, '+selector+' [data-cancel]:visible, '+selector+' .quotation-close:visible').first
    close.click()
    page.locator(selector).wait_for(state='hidden')


def check_dialog(page,report,device,module,trigger,form,close_selector=None):
    page.locator(trigger+':visible').first.click()
    page.locator(form).wait_for(state='visible')
    node=page.locator(form).evaluate_handle('e=>e.closest("[role=dialog],.commission-drawer,.erp-detail-card,.receipt-card")||e')
    g=node.evaluate('(e)=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,width:innerWidth,height:innerHeight}}')
    report.check(device+' '+module+' original dialog fits viewport',g['left']>=-1 and g['right']<=g['width']+1,g)
    report.check(device+' '+module+' original save control remains available',page.locator(form+' button[type="submit"]:visible').count()>0)
    page.screenshot(path=report.qa/(device+'-'+module+'-dialog.png'),full_page=False)
    if close_selector:
        page.locator(close_selector+':visible').first.click()
    else:
        close_dialog(page,form)
    page.locator(form).wait_for(state='hidden')


def read_only_interactions(page,report,device,module,view):
    if module=='projects':
        check_dialog(page,report,device,module,'#newProject','#projectMasterForm')
    elif module=='quotations':
        check_dialog(page,report,device,module,'#addQuotation','#quotationForm')
    elif module=='payables':
        check_dialog(page,report,device,module,'#newPayable','#newPayableForm')
    elif module=='materials':
        check_dialog(page,report,device,module,'#newMaterial','#materialMasterForm')
    elif module=='employees':
        check_dialog(page,report,device,module,'#newEmployee','#employeeForm')
    elif module=='banks':
        page.locator('[data-bank-view="reconciliation"]:visible').click()
        report.check(device+' banks real reconciliation filter opens',page.locator('[data-bank-reconciliation-filter="keyword"]:visible').count()==1)
        page.locator('[data-bank-view="ledger"]:visible').click()
    elif module=='receivables':
        group=page.locator('#receivablesApp .ar-k343-project-group').filter(has=page.locator('[data-ar-record="ar:SYN-K30-BILL-A-AR"]')).first
        if group.count() and not group.evaluate('e=>e.open'):
            group.locator(':scope > summary').click()
        record=page.locator('[data-ar-record="ar:SYN-K30-BILL-A-AR"]')
        if not record.evaluate('e=>e.open'):
            record.locator(':scope > summary').click()
        hero=record.locator('.ar-k3444-finance-hero')
        hero.wait_for(state='visible')
        report.check(device+' receivables K34.4.4 four original finance cards stay present',
                     hero.locator('dt').all_text_contents()==['本期未收','保留款待收','本期已沖銷','調整後請款金額'])
        record.scroll_into_view_if_needed()
        page.screenshot(path=report.qa/(device+'-receivables-expanded.png'))
        record.locator('.receivable-action-collect:visible').first.click()
        page.locator('#receiptEditorForm').wait_for(state='visible')
        report.check(device+' original collection editor still opens',page.locator('#receiptEditorForm input').count()>0)
        page.locator('.receipt-card [data-close-detail]:visible').first.click()
    elif module=='payroll':
        expand=page.locator(view+' [data-salary-expand]:visible').first
        expand.click()
        report.check(device+' payroll original disclosure expands',expand.get_attribute('aria-expanded')=='true')
        expand.click()
    search=page.locator(view+' input[type="search"]:visible').first
    if search.count():
        search.fill('SYN-K35-NO-RESULT')
        search.dispatch_event('input')
        search=page.locator(view+' input[type="search"]:visible').first
        report.check(device+' '+module+' original search accepts input',search.input_value()=='SYN-K35-NO-RESULT')
        search.fill('')
        search.dispatch_event('input')


def capture_scene(page,report,module,title):
    html=page.locator('#appShell').evaluate('e=>e.outerHTML')
    report.scenes.append({'module':module,'title':title,'html':html,'synthetic':True})


def prepare_overview(page,report,label,module,view):
    # Actionability trials may scroll the ERP's inner page frame. Reset only
    # ordinary overview scenes; expanded records and dialogs keep their focus.
    overview=page.evaluate(r'''async ({view,module})=>{
      const frame=document.querySelector('#appShell .page-frame');
      if(!frame)throw new Error('Original ERP page frame is missing');
      frame.scrollTop=0;
      frame.scrollLeft=0;
      window.scrollTo(0,0);
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const box=e=>{
        if(!e)return null;
        const r=e.getBoundingClientRect(),s=getComputedStyle(e);
        return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height,
          visible:r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'};
      };
      const heading=document.querySelector(view+' .commissions-heading h1');
      return {module,frame:{scrollTop:frame.scrollTop,scrollLeft:frame.scrollLeft},
        window:{scrollX,scrollY,width:innerWidth,height:innerHeight},
        topbar:box(document.querySelector('#appShell .topbar')),
        heading:heading?{...box(heading),text:heading.textContent.trim()}:null};
    }''',{'view':view,'module':module})
    frame,window,topbar,heading=(overview[key] for key in ('frame','window','topbar','heading'))
    at_top=all(abs(value)<=1 for value in (frame['scrollTop'],frame['scrollLeft'],window['scrollX'],window['scrollY']))
    toolbar_visible=bool(topbar and topbar['visible'] and topbar['top']>=-1 and topbar['bottom']<=window['height']+1)
    heading_clear=module=='dashboard' or bool(heading and heading['visible'] and toolbar_visible
        and heading['top']>=topbar['bottom']-1 and heading['bottom']<=window['height']+1)
    report.check(label+' overview starts at top with unobscured original heading',
                 at_top and toolbar_visible and heading_clear,overview)


def run_device(browser,server,report,device,styles,scripts,body):
    width,height=VIEWPORTS[device]
    with browser.new_context(viewport={'width':width,'height':height},
                             is_mobile=device.startswith('mobile'),has_touch=device.startswith('mobile'),
                             timezone_id='Asia/Taipei',locale='zh-TW',service_workers='block') as context:
        page=seed_and_install(context,server,report,device,styles,scripts,body)
        viewport=page.evaluate('()=>({width:innerWidth,height:innerHeight,visualWidth:visualViewport?.width})')
        report.check(device+' fixture uses the exact declared viewport',viewport['width']==width,viewport)
        if device=='desktop' and report.data['mode']=='candidate':
            check_media_boundary(page,report)
        baseline=finance.raw(page)
        report.data.setdefault('baselineDigests',{})[device]=digest(baseline)
        for module,title,view,primary in MODULES:
            label=device+' '+module
            print('RUN',label,flush=True)
            try:
                navigate(page,device,module)
                page.locator(view).wait_for(state='visible')
                report.check(label+' original module renders',len(page.locator(view).inner_text().strip())>30)
                report.check(label+' navigation highlights current route',page.locator('#mainNav a[data-module="'+module+'"]').get_attribute('aria-current') in ('page','true'))
                control=page.locator(view+' '+primary+':visible').first
                report.check(label+' original primary control visible',control.count()>0)
                if control.count() and control.is_enabled():
                    control.click(trial=True,timeout=4000)
                    report.check(label+' primary control receives pointer input',True)
                prepare_overview(page,report,label,module,view)
                g=geometry(page,view)
                report.check(label+' layout stays within viewport',g['documentWidth']<=width+1 and g['view']['left']>=-1 and g['view']['right']<=width+1 and not g['overflow'],g)
                page.screenshot(path=report.qa/(device+'-'+module+'.png'),full_page=False)
                if device=='desktop':
                    capture_scene(page,report,module,title)
                read_only_interactions(page,report,device,module,view)
                assert_storage(page,baseline,report,label)
                report.data['cases'].append({'device':device,'module':module,'complete':True})
            except Exception as error:
                report.check(label+' interaction completes',False,str(error))
                diagnostic=interaction_diagnostic(page,primary)
                report.data.setdefault('interactionDiagnostics',[]).append({'case':label,**diagnostic})
                print('DIAGNOSTIC',label,json.dumps(diagnostic,ensure_ascii=False),flush=True)
                page.screenshot(path=report.qa/(device+'-'+module+'-failure.png'),full_page=False)
                # A failed dialog must not hide following modules; use existing close controls only.
                close=page.locator('[data-close-detail]:visible,[data-close-employee]:visible,.quotation-close:visible,[data-cancel]:visible').first
                if close.count():
                    close.click()
            report.flush()
        assert_storage(page,baseline,report,device+' all module navigation and cancelled forms')


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--browser')
    parser.add_argument('--baseline',action='store_true')
    parser.add_argument('--devices',default='desktop,mobile')
    args=parser.parse_args()
    report=Report(args.output.resolve(),args.baseline)
    try:
        styles,scripts,body=paths_and_dom()
        if args.baseline:
            styles=[path for path in styles if path not in K35_STYLES]
        if not args.baseline:
            for p in K35_STYLES:
                report.check('candidate includes '+p,p in styles)
        with make_server(styles,scripts) as server, sync_playwright() as pw:
            browser=pw.chromium.launch(headless=True,executable_path=args.browser)
            try:
                for device in args.devices.split(','):
                    run_device(browser,server,report,device,styles,scripts,body)
            finally:
                browser.close()
        report.check('no external network request attempted',not report.data['externalRequests'],report.data['externalRequests'])
        report.check('no uncaught browser error',not report.data['pageErrors'],report.data['pageErrors'])
        report.check('all requested original modules exercised',len(report.data['cases'])==len(MODULES)*len(args.devices.split(',')))
        report.data['status']='PASS' if not report.data['failures'] else 'FAIL'
    except Exception as error:
        report.check('harness completes',False,str(error))
        report.data['status']='FAIL'
        traceback.print_exc()
    finally:
        report.flush()
        print(report.data['status'],report.data['passCount'],'PASS',report.data['failCount'],'FAIL',flush=True)
    return 0 if report.data['status']=='PASS' else 1


if __name__=='__main__':
    raise SystemExit(main())
