#!/usr/bin/env python3
"""K44 U05/U06 copy verification against the accepted K43 calculations.

The actual index/app/Store run in a fresh synthetic loopback profile. No writers
are called after the seed. Baseline preserves the misleading-copy observations;
candidate must match its financial values and every employee form field value.
"""
import argparse
from copy import deepcopy
import hashlib
import json
import subprocess
from pathlib import Path
import sys
import traceback

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / '.p41-k35-tests'))
import interface_acceptance as app
sys.path.insert(0, str(ROOT / '.material-precision-tests'))
from ui_precision import ALL_STORAGE
from playwright.sync_api import sync_playwright

BASE = '22f1fce62e3169ac1e4565e0dd98d138307e5704'
BASE_BUILD = app.build_fixture
DEVICES = {'desktop': (1440, 1000), 'mobile': (390, 844), 'mobile-small': (360, 800)}
MONTHS = ('2026-08', '2026-09', '2026-10')


def fixture(base):
    data = BASE_BUILD(base)
    for i, row in enumerate(data['employees'][:2]):
        row['commissionBasis'] = 'taxIncluded' if i else 'preTax'
        row['note'] = 'SYN-K44 保留主檔設定 ' + row['commissionBasis']
    return data


class Report:
    def __init__(self, output, mode):
        self.output, self.mode = output, mode
        self.qa = output / 'screenshots'
        self.qa.mkdir(parents=True, exist_ok=True)
        self.data = {'schema': 'k44-scope-copy-ui-v1', 'status': 'RUNNING', 'mode': mode,
                     'acceptedBase': BASE, 'syntheticOnly': True, 'productionDataTouched': False,
                     'remoteAuthenticationTested': False, 'remoteSyncTested': False,
                     'checks': [], 'failures': [], 'pageErrors': [], 'externalRequests': [],
                     'observations': {}, 'storageEvidence': {}, 'businessCommits': 0}

    def check(self, name, condition, details=None):
        row = {'name': name, 'passed': bool(condition)}
        if details is not None:
            row['details'] = details
        self.data['checks'].append(row)
        if not condition:
            self.data['failures'].append(row)
            print('FAIL', name, flush=True)

    def save(self, name, value):
        (self.output / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')

    def flush(self):
        self.data['passCount'] = sum(row['passed'] for row in self.data['checks'])
        self.data['failCount'] = len(self.data['failures'])
        self.save('RESULT.json', self.data)


def snapshot(page):
    return {'storage': page.evaluate(ALL_STORAGE), 'public': app.finance.public(page)}


def month_values(page):
    return page.evaluate('''() => {
      const vm=KusheDashboard.getState();
      const keys=['month','bank','revenue','collected','outstandingAR','outstandingAP','cash',
        'structureTotal','structurePaid','structureOpen','collectionRate','recoveryRate',
        'payrollTotal','payrollPaid','payrollOpen','deltas'];
      return {values:Object.fromEntries(keys.map(key=>[key,vm[key]])),
        visibleKpis:[...document.querySelectorAll('#kpiGrid .kpi-value')].map(n=>n.textContent),
        structure:['structureTotal','structurePaid','structureOpen','collectionRate','recoveryRate']
          .map(id=>document.getElementById(id).textContent),
        payroll:[...document.querySelectorAll('#payrollSummary strong')].map(n=>n.textContent),
        trendCurrent:document.getElementById('trendCurrent').textContent};
    }''')


def form_values(page):
    return page.locator('#employeeForm').evaluate('''form => ({
      fields:[...form.elements].filter(n=>n.matches('input,select,textarea')).map(n=>({
        name:n.name,type:n.type,value:n.value,checked:!!n.checked,disabled:n.disabled,
        readOnly:!!n.readOnly,required:n.required,
        options:n.tagName==='SELECT'?[...n.options].map(o=>({value:o.value,selected:o.selected})):null
      })), submitted:[...new FormData(form)]
    })''')


def copy_check(report, device, code, label, condition, detail=None):
    report.check(code + ': ' + device + ' ' + label, condition, detail)


def run_profile(browser, server, report, device, styles, scripts, body, accepted):
    width, height = DEVICES[device]
    context = browser.new_context(viewport={'width': width, 'height': height}, service_workers='block')
    try:
        page = app.seed_and_install(context, server, report, device, styles, scripts, body)
        baseline = snapshot(page)
        page.evaluate("()=>{window.__k44CopyCommits=0;window.addEventListener('kushe:data-updated',()=>{__k44CopyCommits++})}")
        observations = {'months': {}, 'employeeForms': {}}
        header = page.locator('#todayLabel').inner_text()
        copy_check(report, device, 'U05', 'toolbar explicitly names the home month scope',
                   '首頁' in header and '月份' in header, header)
        copy_check(report, device, 'U05', 'month control names its scope for assistive tools',
                   page.locator('#dashboardMonth').get_attribute('aria-label') == '首頁統計月份')
        for month in MONTHS:
            page.locator('#dashboardMonth').select_option(month)
            page.wait_for_function('(month)=>KusheDashboard.getState().month===month', arg=month)
            expected = month_values(page)
            copy_check(report, device, 'U05', month + ' toolbar displays its selected month',
                       month in page.locator('#todayLabel').inner_text())
            observations['months'][month] = expected
            labels = page.locator('#kpiGrid .kpi-label').all_text_contents()
            copy_check(report, device, 'U05', month + ' monthly KPI captions show the selected month',
                       all(month in labels[i] and '本月' not in labels[i] for i in (1, 2, 5)), labels)
            headings = [page.locator('.trend-summary b').inner_text(),
                        page.locator('#dashboard .structure-panel h2').inner_text(),
                        page.locator('#dashboard .payroll-panel h2').inner_text()]
            copy_check(report, device, 'U05', month + ' trend summary, settlement and payroll name their month',
                       all(month in text and '本月' not in text for text in headings), headings)
            for mode, range_value in [('quarter', '4'), ('year', '3'), ('month', '12')]:
                page.locator('#periodMode').select_option(mode)
                report.check(device + ' ' + month + ' ' + mode + ' retains the existing trend range',
                             page.locator('#trendRange .is-active').get_attribute('data-range') == range_value)
                copy_check(report, device, 'U05', month + ' ' + mode + ' names a trend unit, not a monthly KPI period',
                           page.locator('#periodMode option:checked').inner_text() ==
                           {'month':'月趨勢', 'quarter':'季趨勢', 'year':'年趨勢'}[mode])
                report.check(device + ' ' + month + ' ' + mode + ' does not change monthly financial values',
                             month_values(page) == expected)
            if report.mode == 'candidate':
                report.check(device + ' ' + month + ' every derived and displayed financial value equals K43',
                             expected == accepted['observations'][device]['months'][month])
        page.screenshot(path=report.qa / (device + '-dashboard-month-scope.png'), full_page=True)
        geometry = app.geometry(page, '#dashboard')
        report.check(device + ' dashboard has no page overflow after explicit scope captions',
                     geometry['documentWidth'] <= width + 1 and not geometry['overflow'], geometry)

        # Changing the home month while another page is open must keep that page's
        # own filter and list unchanged. This exercises original event bindings.
        for module, field, app_id in [('billings', '#billingMonthFilter', '#billingsApp'),
                                      ('invoices', '#invoiceMonth', '#invoicesApp')]:
            app.navigate(page, device, module)
            page.locator(field).wait_for()
            page.locator(field).fill('2026-09')
            page.locator(field).dispatch_event('change')
            page.wait_for_timeout(180)
            original = page.locator(app_id).inner_text()
            page.locator('#dashboardMonth').select_option('2026-08')
            page.wait_for_timeout(100)
            report.check(device + ' home month leaves ' + module + ' filter and rows unchanged',
                         page.locator(field).input_value() == '2026-09' and
                         page.locator(app_id).inner_text() == original)

        app.navigate(page, device, 'employees')
        page.locator('#newEmployee').wait_for()
        employee_rows = page.evaluate('()=>KuSheERPStore.getState().employees.slice(0,2).map(r=>({id:r.id,basis:r.commissionBasis}))')
        for row in employee_rows:
            page.locator('[data-view-employee="' + row['id'] + '"]:visible').first.click()
            page.locator('[data-edit-from-detail]').wait_for()
            detail = page.locator('.employee-detail-drawer').inner_text()
            copy_check(report, device, 'U06', row['basis'] + ' detail explains current daily commission rule',
                       '當筆「本次抽成」比例' in detail and '未稅額' in detail)
            page.locator('[data-edit-from-detail]').click()
            page.locator('#employeeForm').wait_for()
            value = form_values(page)
            observations['employeeForms'][row['basis']] = value
            report.check(device + ' historical employee ' + row['basis'] + ' selected basis is retained',
                         page.locator('#employeeForm [name="commissionBasis"]').input_value() == row['basis'])
            text = page.locator('#employeeForm').inner_text()
            copy_check(report, device, 'U06', row['basis'] + ' editor describes actual daily rule and no historical recalculation',
                       '當筆「本次抽成」比例' in text and '未稅額' in text and '不會重算歷史' in text and
                       '只影響之後新增施工' not in text)
            if report.mode == 'candidate':
                report.check(device + ' historical employee ' + row['basis'] + ' all field and submitted values equal K43',
                             value == accepted['observations'][device]['employeeForms'][row['basis']])
            if row['basis'] == 'taxIncluded':
                page.screenshot(path=report.qa / (device + '-employee-existing-basis.png'), full_page=True)
                page.locator('#employeeForm [name="commissionBasis"]').locator('xpath=ancestor::label[1]').scroll_into_view_if_needed()
                page.screenshot(path=report.qa / (device + '-employee-existing-basis-help.png'), full_page=True)
            page.locator('#employeeForm [data-close-employee]').click()
            page.locator('#employeeForm').wait_for(state='hidden')
        page.locator('#newEmployee').click()
        page.locator('#employeeForm').wait_for()
        observations['employeeForms']['new'] = form_values(page)
        if report.mode == 'candidate':
            report.check(device + ' new employee field defaults and submitted values equal K43',
                         observations['employeeForms']['new'] == accepted['observations'][device]['employeeForms']['new'])
        page.locator('#employeeForm [data-close-employee]').click()
        page.locator('#employeeForm').wait_for(state='hidden')
        after = snapshot(page)
        report.save(device + '-storage.json', {'before': baseline, 'after': after, 'equal': baseline == after})
        report.data['storageEvidence'][device] = {'equal': baseline == after,
            'beforeDigest': app.digest(baseline), 'afterDigest': app.digest(after)}
        report.check(device + ' full Store, localStorage, sessionStorage and IndexedDB remain unchanged', after == baseline)
        commits = page.evaluate('()=>__k44CopyCommits')
        report.data['businessCommits'] += commits
        report.check(device + ' copy and scope checks cause zero business commits', commits == 0)
        report.data['observations'][device] = observations
    finally:
        context.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, default=ROOT)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--mode', choices=['baseline', 'candidate'], default='candidate')
    parser.add_argument('--baseline-report', type=Path)
    parser.add_argument('--browser', type=Path)
    args = parser.parse_args()
    report = Report(args.output.resolve(), args.mode)
    accepted = None
    try:
        if args.mode == 'candidate':
            if not args.baseline_report:
                raise ValueError('candidate requires --baseline-report from this exact K43 fixture run')
            baseline_bytes = args.baseline_report.read_bytes()
            report.data['baselineResultSha256'] = hashlib.sha256(baseline_bytes).hexdigest()
            accepted = json.loads(baseline_bytes)
            if accepted.get('status') != 'BASELINE_REPRODUCED' or accepted.get('acceptedBase') != BASE:
                raise ValueError('Baseline evidence missing, incomplete, or from another accepted release')
        app.ROOT = args.source.resolve()
        app.build_fixture = fixture
        styles, scripts, body = app.paths_and_dom()
        loaded = ['index.html', *styles, *scripts]
        report.data['sourceSha256'] = {p: hashlib.sha256((app.ROOT / p).read_bytes()).hexdigest()
                                      for p in loaded}
        # Verify the historical input against its immutable Git object, even when
        # --source points at an exported baseline with no .git directory.
        accepted_paths = list(accepted['sourceSha256']) if accepted else loaded
        accepted_hashes = {p: hashlib.sha256(subprocess.run(
            ['git', 'show', BASE + ':' + p], cwd=ROOT, check=True, capture_output=True).stdout).hexdigest()
            for p in accepted_paths}
        report.check('historical source hashes match the exact accepted K43 commit',
                     (accepted['sourceSha256'] if accepted else report.data['sourceSha256']) == accepted_hashes)
        if (accepted['sourceSha256'] if accepted else report.data['sourceSha256']) != accepted_hashes:
            raise ValueError('Historical source differs from the fixed K43 release')
        if args.mode == 'baseline':
            # --source may be a git archive with no .git metadata. The loaded
            # historical files above were individually verified against BASE.
            report.data['head'] = BASE
            report.data['headCommit'] = BASE
            report.data['headEvidence'] = 'loaded source hashes match the immutable accepted K43 Git objects'
        else:
            source_root = Path(subprocess.run(['git', 'rev-parse', '--show-toplevel'],
                cwd=app.ROOT, check=True, capture_output=True, text=True).stdout.strip()).resolve()
            if source_root != app.ROOT:
                raise ValueError('Candidate --source must be its actual Git checkout root')
            source_head = subprocess.run(['git', 'rev-parse', 'HEAD'], cwd=app.ROOT,
                check=True, capture_output=True, text=True).stdout.strip()
            report.data['head'] = source_head
            report.data['headCommit'] = source_head
            report.data['headEvidence'] = 'HEAD of the exact --source Git checkout; loaded files separately hashed'
            report.check('baseline report identifies the exact accepted K43 head',
                         accepted.get('head') == BASE and accepted.get('headCommit') == BASE)
            if accepted.get('head') != BASE or accepted.get('headCommit') != BASE:
                raise ValueError('Baseline report has no verified accepted K43 head')
        harness_paths = ['.p41-k35-tests/interface_acceptance.py', '.p41-k35-tests/interface_fixture.py',
                         '.p41-k30-tests/k30_browser_store.py', '.p41-k28-tests/k28_browser_store.py',
                         '.material-precision-tests/ui_precision.py']
        report.data['harnessSha256'] = {p: hashlib.sha256((ROOT / p).read_bytes()).hexdigest()
                                       for p in harness_paths}
        historical_harness = {p: hashlib.sha256(subprocess.run(
            ['git', 'show', BASE + ':' + p], cwd=ROOT, check=True, capture_output=True).stdout).hexdigest()
            for p in harness_paths}
        report.check('shared synthetic harness is byte-identical to K43', report.data['harnessSha256'] == historical_harness)
        if report.data['harnessSha256'] != historical_harness:
            raise ValueError('Shared harness changed during copy-only validation')
        with app.make_server(styles, scripts) as server, sync_playwright() as runtime:
            options = {'headless': True}
            if args.browser:
                options['executable_path'] = str(args.browser)
            browser = runtime.chromium.launch(**options)
            report.data['browserVersion'] = browser.version
            for device in DEVICES:
                try:
                    run_profile(browser, server, report, device, styles, scripts, body, accepted)
                except Exception as error:
                    report.data.setdefault('profileExceptions', []).append({'device': device, 'message': str(error),
                                                                          'traceback': traceback.format_exc()})
                    report.check(device + ' completes all scoped observations', False, str(error))
            browser.close()
        report.check('all requests remain within the owned loopback fixture', not report.data['externalRequests'])
        report.check('actual modules raise no uncaught page errors', not report.data['pageErrors'], report.data['pageErrors'])
        unexpected = [x for x in report.data['failures'] if not x['name'].startswith(('U05:', 'U06:'))]
        complete = (len(report.data['observations']) == len(DEVICES) and
                    all(x['equal'] for x in report.data['storageEvidence'].values()) and
                    not report.data.get('profileExceptions') and not report.data['pageErrors'] and
                    not report.data['externalRequests'] and report.data['businessCommits'] == 0)
        if args.mode == 'baseline':
            report.data['status'] = 'BASELINE_REPRODUCED' if complete and not unexpected and report.data['failures'] else 'FAIL'
        else:
            report.data['status'] = 'PASS' if complete and not report.data['failures'] else 'FAIL'
    except Exception as error:
        report.data['status'] = 'ERROR'
        report.data['exception'] = {'message': str(error), 'traceback': traceback.format_exc()}
    report.flush()
    print(json.dumps({key: report.data.get(key) for key in ('status', 'passCount', 'failCount', 'businessCommits')}), flush=True)
    return 0 if report.data['status'] in ('PASS', 'BASELINE_REPRODUCED') else 1


if __name__ == '__main__':
    raise SystemExit(main())
