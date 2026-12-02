#!/usr/bin/env python3
"""Run frozen P35/P36 assertions with one explicit synthetic device precondition.

P35's original success fixture authenticates a synthetic principal but predates
the device trust requirement. Only that durable success scenario receives an
explicit trusted-device record. The original app, fixtures and assertions are
unchanged. A separate original-UI control proves the untrusted fixture rejects
without changing business storage. P36 needs no trust adaptation.
"""
import argparse
from contextlib import contextmanager, redirect_stdout
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import io
import json
from pathlib import Path
import sys
from threading import Thread
import traceback
from urllib.parse import urlsplit

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
from playwright.sync_api import sync_playwright

BASE = 'b76d4b04fbc308ee934cc5f1948403ca90c789c4'
TRUST_KEY = 'kushe_erp_device_trust_v1'
P35_PATH = '/.p33-4-tests/fixture.html'
P36_PATH = '/.p36-tests/navigation.html'
MODES = ['paid', 'receipt', 'wrong-invoice', 'duplicate', 'name-mismatch',
         'wrong-amount', 'partial', 'settled', 'not-owner']
OLD_FILES = ['.p35-tests/test_ui.py', '.p33-4-tests/fixture.html',
             '.p36-tests/test_permissions.py', '.p36-tests/navigation.html',
             '.p41-k35-tests/legacy_regression.py']
APP_FILES = ['assets/js/erp-store.js', 'assets/js/p35-historical-correction-ui.js',
             'assets/js/app.js']

RAW = r'''async()=>{
  const result={local:{},session:{},databases:{}};
  for(const [name,storage] of [['local',localStorage],['session',sessionStorage]])
    for(const key of Object.keys(storage).sort())result[name][key]=storage.getItem(key);
  for(const entry of await indexedDB.databases()){
    const db=await new Promise((resolve,reject)=>{const r=indexedDB.open(entry.name);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.onupgradeneeded=()=>r.transaction.abort()});
    const stores={};
    try{for(const name of Array.from(db.objectStoreNames)){
      stores[name]=await new Promise((resolve,reject)=>{const tx=db.transaction(name,'readonly'),store=tx.objectStore(name),keys=store.getAllKeys(),values=store.getAll();tx.oncomplete=()=>resolve(keys.result.map((key,index)=>({key,value:values.result[index]})));tx.onabort=()=>reject(tx.error)});
    }}finally{db.close()}
    result.databases[entry.name]={version:entry.version,stores};
  }
  return result;
}'''


def hashes(paths):
    return {name: hashlib.sha256((ROOT/name).read_bytes()).hexdigest() for name in paths}


class Report:
    def __init__(self, output):
        self.output = output
        output.mkdir(parents=True, exist_ok=True)
        self.data = {'schema': 'k38-frozen-legacy-permission-acceptance-v1',
            'status': 'RUNNING', 'baselineCommit': BASE, 'productionDataTouched': False,
            'realAuthenticationTested': False, 'historicalTestFilesModified': False,
            'originalAssertionsModified': False, 'adaptation': {
                'scenario': 'P35 test_success / normal synthetic fixture only',
                'key': TRUST_KEY, 'principal': 'p33-test-user',
                'businessDataChangedByAdapter': False,
                'p36TrustAdaptation': False},
            'historicalSourceSha256': hashes(OLD_FILES), 'applicationSha256': hashes(APP_FILES),
            'checks': [], 'cases': [], 'externalRequests': [], 'pageErrors': [],
            'failures': [], 'originalP35Outcomes': [], 'originalP36Output': ''}

    def check(self, name, condition, details=None):
        self.data['checks'].append({'name': name, 'passed': bool(condition), **({'details': details} if details is not None else {})})
        if not condition:
            self.flush()
            raise AssertionError(name + (': '+str(details) if details is not None else ''))

    def save(self, name, value):
        (self.output/name).write_text(json.dumps(value, ensure_ascii=False, indent=2)+'\n')

    def case(self, name):
        self.data['cases'].append({'name': name, 'passed': True})
        self.flush()

    def flush(self):
        self.data['passCount'] = sum(x['passed'] for x in self.data['checks'])
        self.data['failCount'] = sum(not x['passed'] for x in self.data['checks'])
        self.save('RESULT.json', self.data)


@contextmanager
def server(port, paths):
    allowed = {path: (ROOT/path.lstrip('/')).read_bytes() for path in paths}
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            path = urlsplit(self.path).path
            if path == '/favicon.ico':
                self.send_response(204); self.end_headers(); return
            if path not in allowed:
                self.send_error(404); return
            raw = allowed[path]
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8' if path.endswith('.html') else 'text/javascript; charset=utf-8')
            self.send_header('Content-Length', str(len(raw)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers(); self.wfile.write(raw)
        def log_message(self, *_args):
            pass
    http = ThreadingHTTPServer(('127.0.0.1', port), Handler)
    thread = Thread(target=http.serve_forever, daemon=True)
    thread.start()
    try:
        yield 'http://127.0.0.1:'+str(port), set(paths) | {'/favicon.ico'}
    finally:
        http.shutdown(); http.server_close(); thread.join(timeout=3)


class BrowserProxy:
    def __init__(self, browser, report, origin, allowed, suite):
        self.browser, self.report = browser, report
        self.origin, self.allowed, self.suite = origin, allowed, suite
        self.context_count = 0

    def new_context(self, **options):
        context = self.browser.new_context(**{**options, 'service_workers': 'block'})
        self.context_count += 1
        name = self.suite+' fresh context '+str(self.context_count)
        storage = context.storage_state()
        self.report.check(name+': no inherited cookies or local storage',
                          not storage['cookies'] and not storage['origins'])
        def route(request):
            parsed = urlsplit(request.request.url)
            origin = parsed.scheme+'://'+parsed.netloc
            if request.request.method == 'GET' and origin == self.origin and parsed.path in self.allowed:
                request.continue_()
            else:
                self.report.data['externalRequests'].append({'suite': self.suite, 'method': request.request.method, 'url': request.request.url})
                request.abort()
        context.route('**/*', route)
        context.on('page', lambda page: page.on('pageerror', lambda error: self.report.data['pageErrors'].append({'suite': self.suite, 'message': str(error)})))
        return context

    def new_page(self, **options):
        return self.new_context(**options).new_page()

    def close(self):
        if self.suite == 'P36':
            pages = [page for context in self.browser.contexts for page in context.pages if page.url.startswith(self.origin)]
            for page in pages:
                final = page.evaluate('()=>({state:window.__p36,route:document.body.dataset.route,appHidden:document.querySelector("#appShell").hidden,loginVisible:!document.querySelector("#loginView").hidden})')
                self.report.check('P36 original final state retains zero Store commits',
                                  final['state']['commits'] == 0 and final['state']['loadCount'] == 1
                                  and final['appHidden'] and final['loginVisible'], final)
                self.report.save('p36-final-observation.json', final)
        self.browser.close()


def module_at(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT/relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def untrusted_control(browser, original_begin, report):
    name = 'original-p35-untrusted-fixture-refuses-durable-write'
    context, page = original_begin(browser, 'normal')
    try:
        before, memory = page.evaluate(RAW), page.evaluate('()=>KuSheERPStore.getState()')
        report.check(name+': original fixture authenticates synthetic user without trust',
            page.evaluate('(key)=>KusheAuthGate.user().id==="p33-test-user"&&KusheAuthGate.session().access_token==="p33-4-synthetic"&&localStorage.getItem(key)===null', TRUST_KEY))
        page.locator('[data-p35-open]').click()
        page.locator('[data-p35-phrase]').fill('確認更正')
        page.locator('[data-p35-reason]').fill('SYN K38 missing trusted metadata control')
        page.locator('[data-p35-scope]').check()
        with page.expect_download():
            page.locator('[data-p35-download]').click()
        page.locator('[data-p35-backup-confirm]').check()
        page.locator('[data-p35-submit]').click()
        page.wait_for_function('()=>document.querySelector("[data-p35-feedback]")?.textContent.includes("未寫入本機資料")')
        after = page.evaluate(RAW)
        feedback = page.locator('[data-p35-feedback]').inner_text()
        report.check(name+': real UI displays the new device guard refusal',
                          '公司信任' in feedback and '未寫入本機資料' in feedback and '已提交' not in feedback)
        report.check(name+': rejection preserves exact memory and all raw business stores',
                          before == after and memory == page.evaluate('()=>KuSheERPStore.getState()'))
        report.save('p35-untrusted-rejection.json', {'feedback': feedback, 'before': before, 'after': after})
        report.case(name)
    finally:
        context.close()


def run_p35(report):
    module = module_at('k38_original_p35', '.p35-tests/test_ui.py')
    original_begin = module.begin
    with server(8795, [P35_PATH, '/assets/js/erp-store.js', '/assets/js/p35-historical-correction-ui.js']) as (origin, allowed):
        with sync_playwright() as runtime:
            browser = BrowserProxy(runtime.chromium.launch(headless=True), report, origin, allowed, 'P35')
            try:
                untrusted_control(browser, original_begin, report)
                def adapted_begin(original_browser, mode):
                    context, page = original_begin(original_browser, mode)
                    if mode != 'normal':
                        report.check('P35 '+mode+': original blocked fixture receives no trust adaptation',
                                     page.evaluate('(key)=>localStorage.getItem(key)', TRUST_KEY) is None)
                        return context, page
                    before = page.evaluate(RAW)
                    memory = page.evaluate('()=>KuSheERPStore.getState()')
                    report.check('P35 success adaptation is limited to exact original synthetic fixture',
                        page.url == origin+P35_PATH+'?mode=normal'
                        and page.evaluate('()=>KusheAuthGate.user().id==="p33-test-user"&&KusheAuthGate.session().access_token==="p33-4-synthetic"&&KusheAuthGate.companyContext().role==="owner"')
                        and TRUST_KEY not in before['local'])
                    record = {'schema': 'kushe-device-trust-v1', 'version': 1, 'mode': 'trusted',
                              'userId': 'p33-test-user', 'updatedAt': '2026-12-02T00:00:00.000Z'}
                    encoded = json.dumps(record, ensure_ascii=False, separators=(',', ':'))
                    page.evaluate('x=>localStorage.setItem(x.key,x.encoded)', {'key': TRUST_KEY, 'encoded': encoded})
                    after = page.evaluate(RAW)
                    expected = json.loads(json.dumps(before))
                    expected['local'][TRUST_KEY] = encoded
                    report.check('P35 explicit trust adaptation changes exactly one non-business metadata key',
                                 after == expected and memory == page.evaluate('()=>KuSheERPStore.getState()'))
                    report.save('p35-trust-precondition.json', {'record': record, 'before': before, 'after': after})
                    return context, page
                module.begin = adapted_begin
                outcomes = [module.test_success(browser)]
                report.case('unchanged-P35-test_success-with-explicit-synthetic-trust')
                for mode in MODES:
                    outcomes.append(module.test_block(browser, mode))
                    report.case('unchanged-P35-test_block-'+mode)
                report.data['originalP35Outcomes'] = outcomes
                report.check('all ten original P35 scenarios complete unchanged', len(outcomes) == 10)
            finally:
                module.begin = original_begin
                browser.close()


def run_p36(report):
    module = module_at('k38_original_p36', '.p36-tests/test_permissions.py')
    with server(8796, [P36_PATH, '/assets/js/app.js']) as (origin, allowed):
        class RuntimeContext:
            def __enter__(self):
                self.context = sync_playwright()
                runtime = self.context.__enter__()
                class Chromium:
                    @staticmethod
                    def launch(**options):
                        return BrowserProxy(runtime.chromium.launch(**options), report, origin, allowed, 'P36')
                class Runtime:
                    chromium = Chromium()
                return Runtime()
            def __exit__(self, *args):
                return self.context.__exit__(*args)
        module.sync_playwright = RuntimeContext
        captured = io.StringIO()
        with redirect_stdout(captured):
            module.main()
        report.data['originalP36Output'] = captured.getvalue()
        report.check('original P36 permission assertions reach success',
                     'P36 PERMISSION REVALIDATION PASS' in captured.getvalue())
        report.case('unchanged-P36-permission-context-recovery-and-denial')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    report = Report(args.output.resolve())
    try:
        run_p35(report)
        run_p36(report)
        report.check('all historical test and fixture files remain byte-identical',
                     hashes(OLD_FILES) == report.data['historicalSourceSha256'])
        report.check('no application source was modified by this adapter',
                     hashes(APP_FILES) == report.data['applicationSha256'])
        report.check('all network requests stayed inside owned loopback fixtures', not report.data['externalRequests'])
        report.check('no uncaught browser errors', not report.data['pageErrors'])
        report.data['status'] = 'PASS'
    except Exception:
        report.data['status'] = 'FAIL'
        report.data['failures'].append(traceback.format_exc())
    finally:
        report.flush()
    print(json.dumps({'status': report.data['status'], 'adapterChecks': report.data['passCount'],
                      'failures': report.data['failCount'], 'originalP35Scenarios': len(report.data['originalP35Outcomes']),
                      'originalP36Passed': 'P36 PERMISSION REVALIDATION PASS' in report.data['originalP36Output']}, ensure_ascii=False))
    return 0 if report.data['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
