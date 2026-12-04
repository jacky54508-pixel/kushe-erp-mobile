#!/usr/bin/env python3
"""K44 controller with actual Store and CloudSync, controlled synthetic DOM.

This focused event-order probe supplements the actual-form UI suite. It never
starts cloud transport. Each case owns a fresh loopback profile and compares
all origin storage. No application writer or CloudSync handler is replaced.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import traceback

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k28-tests'))
import k28_browser_store as base
sys.path.insert(0, str(ROOT / '.material-precision-tests'))
from ui_precision import ALL_STORAGE
from playwright.sync_api import sync_playwright

GUARD = 'assets/js/form-dialog-guard-k44.js'
CLOUD = 'assets/js/cloud-sync.js'


def snapshot(page):
    return {'memory': base.public(page), 'allStorage': page.evaluate(ALL_STORAGE)}


def install(page, server):
    page.evaluate(r'''() => {
      const shell=document.createElement('main');shell.id='appShell';
      shell.innerHTML='<section id="k44ProbeRegion"><button id="k44ProbeOpen" type="button">開啟合成員工表單</button></section>';
      document.body.append(shell);window.__k44ProbeCommits=[];window.__k44ProbeDone=null;
      window.addEventListener('kushe:data-updated',e=>__k44ProbeCommits.push({...e.detail}));
      document.getElementById('k44ProbeOpen').onclick=()=>{
        const layer=document.createElement('div');layer.className='erp-detail-overlay';
        layer.innerHTML='<section role="dialog" aria-modal="true"><header><h2>合成員工表單</h2><button type="button" data-close-employee>關閉</button></header><form id="employeeForm" novalidate><label>姓名<input name="name" value=""></label><footer><button type="button" data-close-employee>取消</button><button type="submit">儲存</button></footer></form></section>';
        layer.querySelectorAll('[data-close-employee]').forEach(b=>b.onclick=()=>layer.remove());
        layer.onclick=e=>{if(e.target===layer)layer.remove()};
        layer.querySelector('form').onsubmit=async e=>{
          e.preventDefault();const button=layer.querySelector('[type="submit"]');button.disabled=true;
          const values={name:window.__k44ProbeReject?'':e.target.elements.name.value,status:'在職',dailyRate:2000,commissionRate:25,commissionBasis:'preTax'};
          try { const saved=await KuSheERPStore.saveEmployee(values);layer.remove();window.__k44ProbeDone={ok:true,id:saved?.id||saved}; }
          catch(error){button.disabled=false;window.__k44ProbeDone={ok:false,message:error.message};}
        };
        document.body.append(layer);
      };
    }''')
    # Same listener order as the candidate index, without any cloud startup.
    page.add_script_tag(url=server.origin + '/' + GUARD)
    page.add_script_tag(url=server.origin + '/' + CLOUD)


def run_case(browser, server, report, device, kind, viewport):
    name = device + '-' + kind
    context = browser.new_context(viewport=viewport, service_workers='block')
    try:
        page, _ = base.boot(context, server, report, name)
        install(page, server)
        page.wait_for_timeout(30)
        report.check(name + ' starts ready with real CloudSync', page.evaluate('()=>KusheCloudSync.editorReadiness().safe'))
        before = snapshot(page)
        page.locator('#k44ProbeOpen').click()
        page.locator('#employeeForm').wait_for(state='visible')
        page.wait_for_timeout(30)
        report.check(name + ' opening does not change shell authority lock', page.evaluate('()=>!document.querySelector("#appShell").inert'))
        report.check(name + ' presentation region is blocked behind the form', page.evaluate('()=>document.querySelector("#k44ProbeRegion").inert'))
        report.check(name + ' actual CloudSync rejects an open business editor', not page.evaluate('()=>KusheCloudSync.editorReadiness().safe'))

        decisions = {'accept': False, 'messages': []}
        def dialog_handler(dialog):
            decisions['messages'].append(dialog.message)
            dialog.accept() if decisions['accept'] else dialog.dismiss()
        page.on('dialog', dialog_handler)
        if kind in ('dirty-cancel', 'save-success', 'save-rejected'):
            page.locator('#employeeForm [name=name]').fill('SYN-K44 isolated employee')
        if kind == 'dirty-cancel':
            page.locator('#employeeForm footer [data-close-employee]').click()
            report.check(name + ' declining discard retains field and form',
                         page.locator('#employeeForm').count() == 1 and page.locator('[name=name]').input_value() == 'SYN-K44 isolated employee')
            report.check(name + ' declined close asks once', len(decisions['messages']) == 1)
            report.check(name + ' declined close does not release real sync editor', not page.evaluate('()=>KusheCloudSync.editorReadiness().safe'))
            report.check(name + ' declined close preserves all origin storage', snapshot(page) == before)
            decisions['accept'] = True
            page.locator('#employeeForm footer [data-close-employee]').click()
            page.locator('#employeeForm').wait_for(state='detached')
            page.wait_for_timeout(50)
            report.check(name + ' explicit discard preserves original dirty sync policy', not page.evaluate('()=>KusheCloudSync.editorReadiness().safe'))
        elif kind in ('save-success', 'save-rejected'):
            page.evaluate('reject=>window.__k44ProbeReject=reject', kind == 'save-rejected')
            page.locator('#employeeForm [type=submit]').click()
            page.wait_for_function('()=>window.__k44ProbeDone!==null')
            result = page.evaluate('()=>__k44ProbeDone')
            report.check(name + ' original save result is correct', result['ok'] == (kind == 'save-success'), result)
            report.check(name + ' saving never invokes a discard prompt', not decisions['messages'])
            if kind == 'save-success':
                page.locator('#employeeForm').wait_for(state='detached')
                page.wait_for_function('()=>KusheCloudSync.editorReadiness().safe')
                after = snapshot(page)
                old, new = before['memory'], after['memory']
                report.check(name + ' only one synthetic employee is added', len(new['employees']) == len(old['employees']) + 1)
                report.check(name + ' all original employees remain intact', all(row in new['employees'] for row in old['employees']))
                report.check(name + ' all unrelated financial collections are exact',
                             all(new.get(k) == v for k, v in old.items() if k not in ('employees', 'meta', 'audit')))
                report.check(name + ' durable verified commit is emitted once', page.evaluate('()=>__k44ProbeCommits.length') == 1)
                report.check(name + ' closing restores presentation region', not page.evaluate('()=>document.querySelector("#k44ProbeRegion").inert'))
                report.check(name + ' programmatic success close restores opener focus', page.evaluate('()=>document.activeElement.id==="k44ProbeOpen"'))
                report.save(name + '-storage.json', {'before': before, 'after': after, 'result': result})
            else:
                report.check(name + ' rejected save retains form and input', page.locator('#employeeForm').count() == 1 and page.locator('[name=name]').input_value() == 'SYN-K44 isolated employee')
                report.check(name + ' rejected save keeps real sync dirty', not page.evaluate('()=>KusheCloudSync.editorReadiness().safe'))
                decisions['accept'] = True
                page.locator('#employeeForm footer [data-close-employee]').click()
                page.locator('#employeeForm').wait_for(state='detached')
        else:
            if kind == 'shell-authority':
                # Model a separately owned authority lock; the UI controller must
                # neither write nor restore this field on its behalf.
                page.evaluate('()=>document.querySelector("#appShell").inert=true')
            page.locator('#employeeForm footer [data-close-employee]').click()
            page.locator('#employeeForm').wait_for(state='detached')
            page.wait_for_timeout(50)
            report.check(name + ' pristine close has no confirmation', not decisions['messages'])
            if kind == 'shell-authority':
                report.check(name + ' an independently acquired shell lock remains set', page.evaluate('()=>document.querySelector("#appShell").inert'))
            else:
                report.check(name + ' untouched editor becomes ready after closing', page.evaluate('()=>KusheCloudSync.editorReadiness().safe'))
        if kind != 'save-success':
            after = snapshot(page)
            report.save(name + '-storage.json', {'before': before, 'after': after, 'equal': before == after})
            report.check(name + ' cancel or reject preserves all persistent and in-memory data', before == after)
            report.check(name + ' cancel or reject emits no business commit', page.evaluate('()=>__k44ProbeCommits.length') == 0)
        report.case(name)
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    report = base.Report(args.output.resolve())
    report.data.update(schema='k44-real-cloud-editor-v1', syntheticOnly=True,
                       fixtureBoundary='Actual Store/CloudSync/controller with a controlled synthetic form; no cloud transport or production account',
                       headCommit=subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
                       sourceSha256={p: hashlib.sha256((ROOT / p).read_bytes()).hexdigest() for p in (GUARD, CLOUD, 'assets/js/erp-store.js')})
    try:
        with base.Server((ROOT / 'assets/js/erp-store.js').read_bytes(), ROOT, extra=[GUARD, CLOUD]) as server, sync_playwright() as runtime:
            browser = runtime.chromium.launch(headless=True)
            report.data['browserVersion'] = browser.version
            try:
                for device, viewport in (('desktop', {'width': 1440, 'height': 1000}), ('mobile', {'width': 390, 'height': 844})):
                    for kind in ('pristine-close', 'dirty-cancel', 'save-success', 'save-rejected', 'shell-authority'):
                        run_case(browser, server, report, device, kind, viewport)
            finally:
                browser.close()
        report.check('all ten controlled event-order cases complete', len(report.data['cases']) == 10)
        report.check('every request remains owned loopback', not report.data['externalRequests'])
        report.check('no page error in original Store/CloudSync/controller', not report.data['pageErrors'])
        report.data['status'] = 'PASS'
    except Exception:
        report.data['status'] = 'FAIL'
        report.data['exception'] = traceback.format_exc()
        print(report.data['exception'])
    report.flush()
    print(json.dumps({'status': report.data['status'], 'passed': report.data['passCount'], 'failed': report.data['failCount']}))
    return 0 if report.data['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
