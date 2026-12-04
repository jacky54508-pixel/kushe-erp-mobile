#!/usr/bin/env python3
"""G01 actual material/project forms; disposable synthetic loopback profiles only.

All submissions use the original buttons, native form validation and Store.
Expected precision failures remain FAIL and do not stop the other profiles.
This is not an authenticated, cloud, production-data or whole-app-router test.
"""
import argparse
import hashlib
import json
from html.parser import HTMLParser
from pathlib import Path
import subprocess
import sys
import traceback
from urllib.parse import urlsplit

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k28-tests'))
import k28_browser_store as base
from playwright.sync_api import sync_playwright

RELEASE = 'e9f27066efd6df27e4e48f485a8706ef08dd186c'
DATE = '2026-12-03'
VENDOR = 'SYN-G01-UI-VENDOR'
SCRIPTS = (
    'assets/js/display-sort.js',
    'assets/js/project-billing-defaults.js',
    'assets/js/kpi-navigation.js',
    'assets/js/materials.js',
    'assets/js/projects.js',
    'assets/js/list-actions-k40.js',
)
VIEWPORTS = {'desktop': {'width': 1440, 'height': 1000},
             'mobile': {'width': 390, 'height': 844}}
FLOWS = (
    {'name': 'two-decimal', 'purchase': '0.30', 'first': '0.10', 'second': '0.20',
     'available': '0.3', 'remaining': '0.2', 'unitPrice': '100', 'amount': 30,
     'firstAmount': 10, 'secondAmount': 20},
    {'name': 'three-decimal', 'purchase': '0.003', 'first': '0.001', 'second': '0.002',
     'available': '0.003', 'remaining': '0.002', 'unitPrice': '1000', 'amount': 3,
     'firstAmount': 1, 'secondAmount': 2},
)


class Styles(HTMLParser):
    def __init__(self):
        super().__init__()
        self.paths = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag != 'link' or attrs.get('rel') != 'stylesheet':
            return
        url = urlsplit(attrs.get('href', ''))
        if not url.scheme and not url.netloc and url.path.endswith('.css'):
            if not url.path.startswith('assets/css/') or '..' in Path(url.path).parts:
                raise ValueError('Unexpected local stylesheet: ' + url.path)
            self.paths.append(url.path)


class Report:
    def __init__(self, output):
        self.output = output
        (output / 'screenshots').mkdir(parents=True, exist_ok=True)
        self.data = {'schema': 'g01-material-ui-precision-v1', 'status': 'RUNNING',
                     'acceptedBase': RELEASE, 'syntheticOnly': True,
                     'productionDataTouched': False, 'realAuthenticationTested': False,
                     'remoteSyncTested': False, 'publishGate': 'BLOCKED',
                     'checks': [], 'cases': [], 'evidence': [], 'failures': [],
                     'externalRequests': [], 'pageErrors': [],
                     'fixtureBoundary': 'Original K28 synthetic owner/seed; minimal shell; actual Store, material/project modules and index local CSS. Only toast presentation is captured.'}

    def save(self, name, value):
        (self.output / name).write_text(json.dumps(value, ensure_ascii=False, indent=2,
                                                 allow_nan=False) + '\n', encoding='utf-8')

    def check(self, name, condition, detail=None):
        item = {'name': name, 'passed': bool(condition)}
        if detail is not None:
            item['detail'] = detail
        self.data['checks'].append(item)
        self.flush()
        return bool(condition)

    def require(self, name, condition, detail=None):
        if not self.check(name, condition, detail):
            raise RuntimeError(name)

    def flush(self):
        self.data['passCount'] = sum(item['passed'] for item in self.data['checks'])
        self.data['failCount'] = sum(not item['passed'] for item in self.data['checks'])
        self.save('RESULT.json', self.data)


ALL_STORAGE = r'''async () => {
  const out = {local:{},session:{},indexedDB:{}};
  for (const [name,storage] of [['local',localStorage],['session',sessionStorage]]) {
    for (const key of Object.keys(storage).sort()) out[name][key]=storage.getItem(key);
  }
  const databases=(await indexedDB.databases()).sort((a,b)=>a.name.localeCompare(b.name));
  for (const info of databases) {
    const db=await new Promise((resolve,reject)=>{
      const request=indexedDB.open(info.name);
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
      request.onupgradeneeded=()=>request.transaction.abort();
    });
    try {
      const stores={};
      for (const name of Array.from(db.objectStoreNames).sort()) {
        stores[name]=await new Promise((resolve,reject)=>{
          const tx=db.transaction(name,'readonly'),store=tx.objectStore(name);
          let keys,values;
          store.getAllKeys().onsuccess=event=>{keys=event.target.result};
          store.getAll().onsuccess=event=>{values=event.target.result};
          tx.oncomplete=()=>resolve(keys.map((key,index)=>({key,value:values[index]})));
          tx.onabort=()=>reject(tx.error);tx.onerror=()=>reject(tx.error);
        });
      }
      out.indexedDB[info.name]={version:db.version,stores};
    } finally {db.close()}
  }
  return out;
}'''


def snapshot(page):
    return {'memory': base.public(page), 'primaryAndMirrors': base.raw(page),
            'allOriginStorage': page.evaluate(ALL_STORAGE)}


def ui_state(page):
    return page.evaluate(r'''() => ({route:document.body.dataset.route,
      toasts:[...window.__g01Toasts],events:[...window.__g01Events],
      transaction:KuSheERPStore.getLastStoreTransactionResult(),
      forms:Array.from(document.querySelectorAll('#materialMasterForm,#materialUsageForm')).map(form=>({
        id:form.id,fields:Array.from(form.elements).filter(el=>el.name||el.id).map(el=>({
          name:el.name,id:el.id,value:el.value,disabled:el.disabled,
          valid:el.validity?.valid??true,validationMessage:el.validationMessage||'',
          step:el.getAttribute('step'),min:el.getAttribute('min')}))})),
      stockStatus:document.querySelector('#materialStockStatus')?.value??null,
      stockInvalid:document.querySelector('#materialStockStatus')?.classList.contains('is-invalid')??null
    })''')


def evidence(page, report, name, focus=None):
    if focus and page.locator(focus).count():
        page.locator(focus).scroll_into_view_if_needed()
    value = {'snapshot': snapshot(page), 'ui': ui_state(page)}
    report.save(name + '.json', value)
    page.screenshot(path=str(report.output / 'screenshots' / (name + '.png')), full_page=False)
    report.data['evidence'].append({'name': name, 'raw': name + '.json',
                                    'screenshot': 'screenshots/' + name + '.png'})
    return value


def prepare(browser, server, report, name, viewport, styles):
    context = browser.new_context(viewport=viewport, service_workers='block')
    try:
        base.restrict(context, server, report, name)
        page = base.open_page(context, server)
        data = base.fixture('partial')
        data['meta']['g01SyntheticUI'] = True
        data['vendors'].append({'id': VENDOR, 'name': '合成材料廠商（G01驗收）', 'status': '啟用'})
        report.require(name + ': fresh synthetic seed', page.evaluate('x=>__k28Seed(x)', data))
        page.add_script_tag(url=server.origin + '/assets/js/erp-store.js')
        loaded = base.call(page, 'load')
        report.require(name + ': actual Store loaded', loaded['ok'], loaded)
        normalized = base.call(page, 'saveCustomer',
                               {'name': base.CUSTOMER, 'note': 'SYN-G01 normalized fixture'}, base.CUSTOMER)
        report.require(name + ': actual setup commit', normalized['ok'], normalized)
        initial = snapshot(page)
        page.evaluate(r'''() => {
          if(location.hostname!=='127.0.0.1'||!__k28Seeded||!KuSheERPStore.getState().meta.g01SyntheticUI)
            throw Error('G01_OWNED_SYNTHETIC_PROFILE_REQUIRED');
          document.querySelector('#commissionsApp').remove();
          const viewport=document.createElement('meta');viewport.name='viewport';
          viewport.content='width=device-width,initial-scale=1';document.head.append(viewport);
          document.body.insertAdjacentHTML('beforeend',`<div class="app-shell" id="appShell">
            <aside class="sidebar"><div class="brand"><div class="brand-copy"><strong>合成資料驗收</strong><small>G01 庫存小數</small></div></div></aside>
            <div class="page-frame"><header class="topbar"><div class="welcome"><div><h1>庫存小數驗收</h1><p>合成資料・未連線正式 ERP</p></div></div></header>
              <main class="commissions-view app-view" id="materialsView" data-view="materials"><div id="materialsApp" aria-live="polite"></div></main>
              <main class="commissions-view app-view" id="projectsView" data-view="projects" hidden><div id="projectsApp" aria-live="polite"></div></main>
            </div></div>`);
          document.body.dataset.route='materials';window.__g01Toasts=[];window.__g01Events=[];
          window.KushePhase1={toast(message){__g01Toasts.push(String(message))}};
          window.addEventListener('kushe:data-updated',event=>__g01Events.push(event.detail));
        }''')
        for path in styles:
            page.add_style_tag(url=server.origin + '/' + path)
        for path in SCRIPTS:
            page.add_script_tag(url=server.origin + '/' + path)
        page.evaluate('()=>KusheMaterials.activate()')
        page.locator('#newMaterial').wait_for(state='visible')
        page.evaluate('()=>document.fonts.ready')
        report.check(name + ': UI mount preserves all origin storage and memory', snapshot(page) == initial)
        report.save(name + '-initial.json', initial)
        return context, page, initial
    except Exception:
        context.close()
        raise


def submit(page, form_id):
    form = page.locator('#' + form_id)
    before = page.evaluate('()=>__g01Toasts.length')
    valid = form.evaluate('(form)=>form.checkValidity()')
    form.locator('button[type=submit]').click()
    if valid:
        page.wait_for_function('''({id,before})=>{
          const form=document.getElementById(id);
          return __g01Toasts.length>before&&(!form||!form.querySelector('button[type=submit]').disabled);
        }''', arg={'id': form_id, 'before': before}, timeout=15000)
    else:
        page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>resolve()))')
    return {'nativeValid': valid, 'formClosed': not form.count(),
            'newToasts': page.evaluate('n=>__g01Toasts.slice(n)', before), 'ui': ui_state(page)}


def cancel(page, report, name, form_id):
    before = snapshot(page)
    page.locator('#' + form_id + ' footer [data-close-detail]').click()
    page.locator('#' + form_id).wait_for(state='detached')
    after = snapshot(page)
    report.save(name + '.json', {'before': before, 'after': after})
    report.check(name + ': original cancel changes no memory or origin storage', before == after)


def purchase(page, report, name, flow):
    page.locator('#newMaterial').click()
    form = page.locator('#materialMasterForm')
    form.locator('[name=materialName]').fill('合成小數材料 ' + name)
    form.locator('[name=code]').fill('SYN-' + name)
    form.locator('[name=vendor]').select_option(VENDOR)
    form.locator('[name=unit]').fill('桶')
    form.locator('[name=unitPrice]').fill(flow['unitPrice'])
    form.locator('[name=inventoryMode]').select_option('purchase')
    # This regression follows the individual receipt payable through stock usage.
    settlement = form.locator('[name=settlementMode]')
    if settlement.count():
        settlement.select_option('')
    form.locator('[name=purchaseDate]').fill(DATE)
    form.locator('[name=purchaseQuantity]').fill(flow['purchase'])
    form.locator('[name=note]').fill('SYN-G01 isolated UI only')
    report.check(name + ': displayed purchase amount',
                 page.locator('#newMaterialPurchaseTotal').input_value() == '$' + str(flow['amount']))
    before_purchase = evidence(page, report, name + '-purchase-before', '#newMaterialPurchaseTotal')['snapshot']
    outcome = submit(page, 'materialMasterForm')
    report.save(name + '-purchase-outcome.json', outcome)
    report.check(name + ': purchase passes original native validation', outcome['nativeValid'], outcome)
    report.check(name + ': original purchase handler commits', outcome['formClosed'], outcome)
    if outcome['formClosed']:
        page.wait_for_function('''code=>{
          const material=KuSheERPStore.getState().materials.find(row=>row.code===code);
          return material&&Array.from(document.querySelectorAll('#materialsApp [data-edit-material-master]'))
            .some(button=>button.dataset.editMaterialMaster===material.id);
        }''', arg='SYN-' + name)
    after = evidence(page, report, name + '-purchase-after')['snapshot']
    state = after['memory']
    materials = [row for row in state['materials'] if row.get('code') == 'SYN-' + name]
    if not outcome['formClosed'] or len(materials) != 1:
        raise RuntimeError('Original purchase form did not create one material; dependent usage cannot run')
    material = materials[0]
    receipts = [row for row in state['inventoryReceipts'] if row.get('material') == material['id']]
    report.check(name + ': purchase quantity is retained exactly', material['stock'] == float(flow['purchase']), material)
    report.check(name + ': exactly one purchase receipt', len(receipts) == 1, receipts)
    receipt = receipts[0] if receipts else {}
    report.check(name + ': original receipt quantity and stock endpoints are exact',
                 receipt.get('quantity') == float(flow['purchase']) and receipt.get('beforeStock') == 0
                 and receipt.get('afterStock') == float(flow['purchase']), receipt)
    payables = [row for row in state['payables'] if row.get('sourceId') == receipt.get('id')]
    report.check(name + ': one linked unpaid purchase payable', len(payables) == 1
                 and payables[0].get('amount') == flow['amount'] and payables[0].get('paid') == 0
                 and payables[0].get('status') == '未付款'
                 and payables[0].get('sourceType') == 'inventory-receipt'
                 and receipt.get('payableId') == payables[0].get('id'), payables)
    old_payables = before_purchase['memory']['payables']
    report.check(name + ': purchase adds exactly one payable and retains every prior payable',
                 len(state['payables']) == len(old_payables) + 1
                 and all(row in state['payables'] for row in old_payables))
    return material['id'], after


def project(page):
    page.evaluate('''async projectId=>{
      KusheMaterials.deactivate();document.body.dataset.route='projects';
      document.querySelector('#materialsView').hidden=true;document.querySelector('#projectsView').hidden=false;
      await KusheProjects.activate({projectId});
    }''', base.NEW_PROJECT)
    page.locator('[data-project-tab=costs]').click()
    page.locator('#addProjectMaterial').wait_for(state='visible')


def usage(page, material_id, quantity, price):
    page.locator('#addProjectMaterial').click()
    form = page.locator('#materialUsageForm')
    form.locator('[name=date]').fill(DATE)
    form.locator('[name=employee]').select_option(base.EMPLOYEE)
    form.locator('[name=material]').select_option(material_id)
    form.locator('[name=quantity]').fill(quantity)
    form.locator('[name=unitPrice]').fill(price)
    form.locator('[name=note]').fill('SYN-G01 actual project material form')


def financial_guard(report, name, initial, bought, current):
    state = current['memory']
    mutable = {'materials', 'materialUsages', 'inventoryReceipts', 'payables', 'audit', 'meta'}
    changed = [key for key in initial['memory'] if key not in mutable
               and state.get(key) != initial['memory'][key]]
    report.check(name + ': original banks and all unrelated financial collections exact', not changed, changed)
    report.check(name + ': usage creates no extra payable and changes no purchase receipt',
                 state['payables'] == bought['memory']['payables']
                 and state['inventoryReceipts'] == bought['memory']['inventoryReceipts'])
    report.check(name + ': public Store equals durable primary',
                 state == current['primaryAndMirrors']['idb']['main'])


def final_material_view(page, report, name, material_id, expected):
    before = snapshot(page)
    page.evaluate('''()=>{
      KusheProjects.deactivate();document.body.dataset.route='materials';
      document.querySelector('#projectsView').hidden=true;document.querySelector('#materialsView').hidden=false;
      KusheMaterials.activate();
    }''')
    page.wait_for_function('''id=>{
      const material=KuSheERPStore.getState().materials.find(row=>row.id===id);
      const edit=Array.from(document.querySelectorAll('.materials-desktop-table [data-edit-material-master]')).find(node=>node.dataset.editMaterialMaster===id);
      return edit?.closest('tr')?.cells[6]?.innerText===String(material.stock)+' '+material.unit;
    }''', arg=material_id)
    if page.viewport_size['width'] > 820:
        focus = '.materials-desktop-table tbody tr:first-child td:nth-child(7)'
    else:
        focus = '.material-mobile-card[data-material-id="' + material_id + '"]'
    final = evidence(page, report, name + '-final-stock', focus)
    stock_text = page.evaluate('''id=>{
      const visible=node=>node&&node.getClientRects().length>0;
      const card=Array.from(document.querySelectorAll('.material-mobile-card')).find(node=>node.dataset.materialId===id);
      if(visible(card))return Array.from(card.querySelectorAll('span')).find(node=>node.textContent==='目前庫存')?.parentElement.querySelector('strong')?.innerText;
      const edit=Array.from(document.querySelectorAll('.materials-desktop-table [data-edit-material-master]')).find(node=>node.dataset.editMaterialMaster===id);
      return edit?.closest('tr')?.cells[6]?.innerText;
    }''', material_id)
    report.save(name + '-visible-stock.json', {'actual': stock_text, 'expected': expected + ' 桶'})
    report.check(name + ': final actual material list quantity', stock_text == expected + ' 桶', stock_text)
    report.check(name + ': final read-only navigation leaves full raw state unchanged', final['snapshot'] == before)
    return final['snapshot']


def split_flow(page, report, name, initial, flow):
    page.locator('#newMaterial').click()
    page.locator('#materialMasterForm [name=materialName]').fill('SYN-G01 CANCEL ONLY')
    cancel(page, report, name + '-cancel-master', 'materialMasterForm')
    material_id, bought = purchase(page, report, name, flow)
    project(page)
    report.check(name + ': original project activation is read-only', snapshot(page) == bought)
    for label, quantity, available, remaining in [
        ('first', flow['first'], flow['available'], flow['remaining']),
        ('second', flow['second'], flow['remaining'], '0')]:
        usage(page, material_id, quantity, flow['unitPrice'])
        observed = evidence(page, report, name + '-' + label + '-before', '#materialStockStatus')
        expected_text = '目前可用 ' + available + ' 桶｜使用後 ' + remaining + ' 桶'
        report.check(name + ': ' + label + ' actual availability text is exact',
                     observed['ui']['stockStatus'] == expected_text, observed['ui']['stockStatus'])
        report.check(name + ': ' + label + ' legitimate usage is not marked insufficient',
                     observed['ui']['stockInvalid'] is False)
        if label == 'second':
            cancel(page, report, name + '-cancel-usage', 'materialUsageForm')
            usage(page, material_id, quantity, flow['unitPrice'])
        outcome = submit(page, 'materialUsageForm')
        report.save(name + '-' + label + '-outcome.json', outcome)
        report.check(name + ': ' + label + ' original native form accepts quantity', outcome['nativeValid'], outcome)
        report.check(name + ': ' + label + ' original usage handler commits', outcome['formClosed'], outcome)
        current = evidence(page, report, name + '-' + label + '-after',
                           '#materialStockStatus' if not outcome['formClosed'] else '#addProjectMaterial')['snapshot']
        material = next(row for row in current['memory']['materials'] if row['id'] == material_id)
        report.check(name + ': ' + label + ' saved stock is exact', material['stock'] == float(remaining), material['stock'])
        financial_guard(report, name + '-' + label, initial, bought, current)
        if not outcome['formClosed']:
            report.check(name + ': rejected usage changes no full raw state', current == observed['snapshot'])
            cancel(page, report, name + '-' + label + '-close-rejected', 'materialUsageForm')
    final = final_material_view(page, report, name, material_id, '0')
    rows = [row for row in final['memory']['materialUsages'] if row.get('material') == material_id]
    expected = sorted([(float(flow['first']), flow['firstAmount']), (float(flow['second']), flow['secondAmount'])])
    report.check(name + ': both actual usage records retain quantities and costs',
                 sorted((row.get('quantity'), row.get('amount')) for row in rows) == expected, rows)
    report.check(name + ': new usages are inventory cost only',
                 len(rows) == 2 and all(row.get('accountingMode') == 'inventory-cost-only'
                                        and not row.get('payableId') for row in rows), rows)
    financial_guard(report, name + '-final', initial, bought, final)


def overdraw_flow(page, report, name, initial):
    flow = FLOWS[0]
    material_id, bought = purchase(page, report, name, flow)
    project(page)
    usage(page, material_id, flow['purchase'], flow['unitPrice'])
    outcome = submit(page, 'materialUsageForm')
    report.save(name + '-exhaust-outcome.json', outcome)
    report.require(name + ': independent control exhausts through actual UI', outcome['formClosed'], outcome)
    exhausted = snapshot(page)
    stock = next(row['stock'] for row in exhausted['memory']['materials'] if row['id'] == material_id)
    report.require(name + ': control really has zero stock', stock == 0, stock)
    usage(page, material_id, '0.01', flow['unitPrice'])
    before = evidence(page, report, name + '-overdraw-before', '#materialStockStatus')
    report.check(name + ': actual UI marks true overdraw', before['ui']['stockInvalid'] is True
                 and '庫存不足' in (before['ui']['stockStatus'] or ''), before['ui']['stockStatus'])
    outcome = submit(page, 'materialUsageForm')
    report.save(name + '-overdraw-outcome.json', outcome)
    after = evidence(page, report, name + '-overdraw-after', '#materialStockStatus')['snapshot']
    report.check(name + ': true overdraw reaches Store and is rejected', outcome['nativeValid']
                 and not outcome['formClosed'] and any('庫存不足' in text for text in outcome['newToasts']), outcome)
    report.check(name + ': rejection preserves all raw storage and memory', after == before['snapshot'])
    if page.locator('#materialUsageForm').count():
        cancel(page, report, name + '-cancel-rejected', 'materialUsageForm')
    final = final_material_view(page, report, name, material_id, '0')
    financial_guard(report, name + '-final', initial, bought, final)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--browser', type=Path)
    args = parser.parse_args()
    report = Report(args.output.resolve())
    styles = Styles()
    styles.feed((ROOT / 'index.html').read_text(encoding='utf-8'))
    paths = ['assets/js/erp-store.js', 'index.html', *SCRIPTS, *styles.paths]
    report.data['sourceSha256'] = {path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest() for path in paths}
    report.data['stylesInIndexOrder'] = styles.paths
    report.data['testSha256'] = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    report.data['headCommit'] = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    try:
        with base.Server((ROOT / paths[0]).read_bytes(), ROOT, extra=[*SCRIPTS, *styles.paths]) as server, sync_playwright() as runtime:
            launch = {'headless': True}
            if args.browser:
                launch['executable_path'] = str(args.browser)
            browser = runtime.chromium.launch(**launch)
            try:
                for device, viewport in VIEWPORTS.items():
                    for kind, flow in [('split', item) for item in FLOWS] + [('overdraw', None)]:
                        name = device + '-' + (flow['name'] if flow else 'zero-stock-overdraw')
                        start = len(report.data['checks'])
                        context = page = None
                        error = None
                        try:
                            context, page, initial = prepare(browser, server, report, name, viewport, styles.paths)
                            if kind == 'split':
                                split_flow(page, report, name, initial, flow)
                            else:
                                overdraw_flow(page, report, name, initial)
                        except Exception as exc:
                            error = {'case': name, 'type': type(exc).__name__, 'message': str(exc),
                                     'traceback': traceback.format_exc()}
                            report.data['failures'].append(error)
                            report.check(name + ': complete original UI scenario', False, error)
                            if page:
                                try:
                                    evidence(page, report, name + '-interrupted')
                                except Exception as capture_error:
                                    error['captureError'] = str(capture_error)
                        finally:
                            if context:
                                context.close()
                            checks = report.data['checks'][start:]
                            report.data['cases'].append({'name': name, 'viewport': viewport,
                                'passed': not error and all(item['passed'] for item in checks),
                                'completed': error is None, 'checks': len(checks),
                                'failedChecks': [item['name'] for item in checks if not item['passed']]})
                            report.flush()
            finally:
                browser.close()
        report.check('all browser requests are exact owned loopback resources', not report.data['externalRequests'], report.data['externalRequests'])
        report.check('no uncaught page errors', not report.data['pageErrors'], report.data['pageErrors'])
    except Exception as exc:
        report.data['failures'].append({'type': type(exc).__name__, 'message': str(exc), 'traceback': traceback.format_exc()})
        report.check('browser execution completed', False)
    report.data['status'] = 'PASS' if not report.data['failures'] and not any(not item['passed'] for item in report.data['checks']) else 'FAIL'
    report.flush()
    print(json.dumps({key: report.data[key] for key in ('status', 'passCount', 'failCount', 'headCommit', 'cases')}, ensure_ascii=False, indent=2))
    return 0 if report.data['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
