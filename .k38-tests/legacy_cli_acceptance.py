#!/usr/bin/env python3
"""Run frozen P34/P33 CLI assertions with explicit synthetic device metadata.

The original test modules and HTML fixtures remain byte-identical. A browser
harness adds one trust metadata key after the original fixture has seeded its
clean context and before the original test calls Store.load or any writer.
No Store method, test assertion, expected outcome or fault is replaced.
"""
import argparse
from contextlib import contextmanager, redirect_stdout
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
from threading import Thread
import traceback
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit

sys.dont_write_bytecode = True
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BASE = '7f6c5fb19f6361f95e00f08e9fd111f74745cf76'
TRUST_KEY = 'kushe_erp_device_trust_v1'
P34_PATH = '/.p34-tests/store.html'
P33_PATH = '/.p33-4-tests/fixture.html'
EXPECTED_OLD = {
    '.p34-tests/test.py': '305e9519e9ac794ef8b13e2f9761b06294a883d989ee4ab1afe73594344523a8',
    '.p34-tests/store.html': 'e43b3a25760b5b1fd5898052edd9366e96afb9e3355cbfc818027fceede83e7c',
    '.p33-4-tests/regression.py': '7c2f2d7648abce96f7e4304f64e1921e058a3b28308163b3da9d6af22d5622fd',
    '.p33-4-tests/fixture.html': 'bc7579540713fa1addb0287f790ffbbaea4984f445119fa197a301a02b909535',
}
APP_FILES = ('assets/js/erp-store.js', 'assets/js/commission-history-audit.js')
P34_MODES = ['one', 'two', 'three', 'custom', 'zero-worker', 'invalid-one',
             'invalid-two', 'invalid-empty', 'invalid-over', 'invalid-precision', 'work']
P33_MODES = ['normal', 'stale', 'paid', 'receipt', 'duplicate', 'name-mismatch',
             'wrong-amount', 'partial', 'wrong-invoice', 'settled', 'not-owner']
SPECS = {
    'p34': {'port': 8784, 'script': '.p34-tests/test.py',
            'paths': [P34_PATH, P33_PATH, '/assets/js/erp-store.js', '/assets/js/commission-history-audit.js'],
            'marker': 'P34_50PCT_POOL_AND_READONLY_HISTORY_PASS'},
    'p33': {'port': 8774, 'script': '.p33-4-tests/regression.py',
            'paths': [P33_PATH, '/assets/js/erp-store.js'],
            'marker': 'P35_TARGETED_TRANSACTION_TESTS_PASS'},
}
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
    def __init__(self, suite, output):
        self.suite, self.output = suite, output
        output.mkdir(parents=True, exist_ok=True)
        self.data = {
            'schema': 'kushe-k38-frozen-legacy-cli-acceptance-v1', 'suite': suite,
            'status': 'RUNNING', 'baselineCommit': BASE,
            'headCommit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
            'historicalSourceSha256': hashes(EXPECTED_OLD), 'applicationSha256': hashes(APP_FILES),
            'originalTestEntry': SPECS[suite]['script']+'::main',
            'historicalFilesModified': False, 'originalAssertionsModified': False,
            'storeMethodsReplaced': False, 'productionDataAccessed': False,
            'checks': [], 'cases': [], 'adaptations': [], 'unadaptedOriginalContexts': [],
            'controlAdaptations': [], 'externalRequests': [], 'pageErrors': [],
            'failures': [], 'originalOutput': '', 'originalOutcomes': None,
        }

    def save(self, name, value):
        (self.output/name).write_text(json.dumps(value, ensure_ascii=False, indent=2)+'\n')

    def check(self, name, condition, details=None):
        self.data['checks'].append({'name': name, 'passed': bool(condition),
                                   **({'details': details} if details is not None else {})})
        if not condition:
            self.flush()
            raise AssertionError(name+(': '+str(details) if details is not None else ''))

    def case(self, name):
        self.data['cases'].append({'name': name, 'passed': True})
        self.flush()

    def flush(self):
        self.data['passCount'] = sum(x['passed'] for x in self.data['checks'])
        self.data['failCount'] = sum(not x['passed'] for x in self.data['checks'])
        self.save('RESULT.json', self.data)


@contextmanager
def server(spec):
    allowed = {path: (ROOT/path.lstrip('/')).read_bytes() for path in spec['paths']}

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

    http = ThreadingHTTPServer(('127.0.0.1', spec['port']), Handler)
    thread = Thread(target=http.serve_forever, daemon=True)
    thread.start()
    try:
        yield 'http://127.0.0.1:'+str(spec['port']), set(allowed) | {'/favicon.ico'}
    finally:
        http.shutdown(); http.server_close(); thread.join(timeout=3)


class PageProxy:
    def __init__(self, page, owner, context_number, trust):
        self.page, self.owner, self.context_number, self.trust = page, owner, context_number, trust

    def __getattr__(self, name):
        return getattr(self.page, name)

    def goto(self, url, **options):
        parsed = urlsplit(url)
        report, suite = self.owner.report, self.owner.report.suite
        report.check('navigation stays on exact owned fixture origin',
                     parsed.scheme+'://'+parsed.netloc == self.owner.origin
                     and parsed.path in (P34_PATH, P33_PATH)
                     and parsed.path in self.owner.allowed)
        response = self.page.goto(url, **options)
        self.page.wait_for_function('()=>Boolean(window.KuSheERPStore&&window.KusheAuthGate)')
        mode = parse_qs(parsed.query).get('mode', ['normal'])[0]
        principal = 'p34-test-user' if parsed.path == P34_PATH else 'p33-test-user'
        token = 'p34-synthetic' if parsed.path == P34_PATH else 'p33-4-synthetic'
        label = self.owner.phase+'-'+str(self.context_number)+'-'+('source' if parsed.path == P34_PATH else mode)
        report.check(label+': original synthetic identity, empty config and intact seed',
            self.page.evaluate('''expected=>KusheAuthGate.user().id===expected.principal
              &&KusheAuthGate.session().access_token===expected.token
              &&Object.keys(window.KUSHE_PHASE1_CONFIG).length===0
              &&localStorage.getItem('KuSheERP25_EMERGENCY')===JSON.stringify(seed)
              &&localStorage.getItem(expected.key)===null''',
              {'principal': principal, 'token': token, 'key': TRUST_KEY}))
        # P34's legacy normal/paid cases also need an authorized device so their
        # empty-approval rejection reaches the intended confirmation gate.
        adapt = self.trust and (suite == 'p34' or mode in ('normal', 'stale'))
        detail = {'context': self.context_number, 'path': parsed.path, 'mode': mode,
                  'principal': principal, 'phase': self.owner.phase}
        if not adapt:
            if self.owner.phase == 'original':
                report.data['unadaptedOriginalContexts'].append(detail)
            return response
        before = self.page.evaluate(RAW)
        memory = self.page.evaluate('()=>KuSheERPStore.getState()')
        record = {'schema': 'kushe-device-trust-v1', 'version': 1, 'mode': 'trusted',
                  'userId': principal, 'updatedAt': '2026-12-02T00:00:00.000Z'}
        encoded = json.dumps(record, ensure_ascii=False, separators=(',', ':'))
        self.page.evaluate('x=>localStorage.setItem(x.key,x.encoded)', {'key': TRUST_KEY, 'encoded': encoded})
        after = self.page.evaluate(RAW)
        expected = json.loads(json.dumps(before))
        expected['local'][TRUST_KEY] = encoded
        report.check(label+': exactly one non-business trust metadata key is added',
                     after == expected and memory == self.page.evaluate('()=>KuSheERPStore.getState()'))
        report.save(label+'-trust-precondition.json', {'context': detail, 'before': before, 'after': after})
        report.data['adaptations' if self.owner.phase == 'original' else 'controlAdaptations'].append(detail)
        return response


class ContextProxy:
    def __init__(self, context, owner, number, trust):
        self.context, self.owner, self.number, self.trust = context, owner, number, trust

    def __getattr__(self, name):
        return getattr(self.context, name)

    def new_page(self):
        return PageProxy(self.context.new_page(), self.owner, self.number, self.trust)


class BrowserProxy:
    def __init__(self, browser, report, origin, allowed, phase):
        self.browser, self.report, self.origin, self.allowed, self.phase = browser, report, origin, allowed, phase
        self.context_count, self.closed = 0, False

    def new_context(self, *, trust=True, **options):
        context = self.browser.new_context(**{**options, 'service_workers': 'block'})
        self.context_count += 1
        storage = context.storage_state()
        self.report.check(self.phase+' context '+str(self.context_count)+': fresh browser profile',
                          not storage['cookies'] and not storage['origins'])

        def route(request):
            parsed = urlsplit(request.request.url)
            if (request.request.method == 'GET' and parsed.scheme+'://'+parsed.netloc == self.origin
                    and parsed.path in self.allowed):
                request.continue_()
            else:
                self.report.data['externalRequests'].append({'method': request.request.method, 'url': request.request.url})
                request.abort()

        context.route('**/*', route)
        context.on('page', lambda page: page.on('pageerror', lambda error: self.report.data['pageErrors'].append(str(error))))
        return ContextProxy(context, self, self.context_count, trust)

    def close(self):
        if not self.closed:
            self.closed = True
            self.browser.close()


def rejection_control(browser, report, kind):
    missing = kind == 'missing-trust'
    path = P34_PATH if missing and report.suite == 'p34' else P33_PATH+'?mode=normal'
    context = browser.new_context(trust=not missing)
    page = context.new_page()
    try:
        page.goto(browser.origin+path)
        page.evaluate('async()=>{await KuSheERPStore.load()}')
        preview = page.evaluate('()=>KuSheERPStore.p33Oct07CommissionRepairPreview("p33-batch")') if path.startswith(P33_PATH) else None
        if preview is not None:
            report.check(kind+': original synthetic correction preview is allowed', preview['allowed'])
        if kind == 'stale-preview':
            page.evaluate('async()=>{await KuSheERPStore.saveCustomer({name:"SYN-K38-STALE-CONTROL"})}')
        before, memory = page.evaluate(RAW), page.evaluate('()=>KuSheERPStore.getState()')
        result = page.evaluate('''async args=>{
          try{
            if(args.customer)await KuSheERPStore.saveCustomer({name:'SYN-K38-MISSING-TRUST-CONTROL'});
            else await KuSheERPStore.p33Oct07CommissionRepair('p33-batch',args.approval);
            return {ok:true};
          }catch(error){return {ok:false,code:String(error.code||''),message:String(error.message||error),transactionStatus:String(error.transactionStatus||'')}}
        }''', {'customer': missing and report.suite == 'p34',
               'approval': {} if kind == 'confirmation' else {
                   'confirmed': True, 'baseline': preview['baseline'] if preview else '',
                   'phrase': 'P33-4|2026-10-07|宏觀展業|劉佳勳+柯智耀', 'reason': 'SYN K38 isolated original writer control'}})
        expected = {'missing-trust': 'EPHEMERAL_SESSION_NOT_READY',
                    'confirmation': 'P33_4_CONFIRMATION_REQUIRED', 'stale-preview': 'P33_4_STALE_PREVIEW'}[kind]
        report.check(kind+': actual Store reaches the exact intended rejection', not result['ok'] and result['code'] == expected, result)
        after = page.evaluate(RAW)
        report.check(kind+': complete raw storage and memory remain unchanged',
                     before == after and memory == page.evaluate('()=>KuSheERPStore.getState()'))
        report.save(kind+'-control.json', {'result': result, 'before': before, 'after': after})
        report.case(kind+'-actual-store-control')
    finally:
        context.close()


def run_original(report, origin, allowed):
    spec = importlib.util.spec_from_file_location('k38_frozen_'+report.suite, ROOT/SPECS[report.suite]['script'])
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    original_sync = module.sync_playwright

    class RuntimeContext:
        def __enter__(self):
            self.manager = sync_playwright()
            runtime = self.manager.__enter__()
            self.browsers = []
            owner = self

            class Chromium:
                @staticmethod
                def launch(**options):
                    browser = BrowserProxy(runtime.chromium.launch(**options), report, origin, allowed, 'original')
                    owner.browsers.append(browser)
                    return browser

            return SimpleNamespace(chromium=Chromium())

        def __exit__(self, *args):
            try:
                for browser in self.browsers:
                    browser.close()
            except BaseException:
                self.manager.__exit__(*args)
                raise
            return self.manager.__exit__(*args)

    output = io.StringIO()
    module.sync_playwright = RuntimeContext
    try:
        with redirect_stdout(output):
            module.main()
    finally:
        module.sync_playwright = original_sync
        report.data['originalOutput'] = output.getvalue()
        (report.output/'ORIGINAL_STDOUT.txt').write_text(output.getvalue())
    marker = SPECS[report.suite]['marker']
    report.check('original main reaches its unchanged PASS marker', output.getvalue().count(marker) == 1)
    outcomes = json.loads(output.getvalue().split(marker)[0].strip())
    report.data['originalOutcomes'] = outcomes
    adapted, unadapted = report.data['adaptations'], report.data['unadaptedOriginalContexts']
    if report.suite == 'p34':
        report.check('all eleven original pool cases complete',
                     [row['mode'] for row in outcomes['pool']] == P34_MODES
                     and all(row['result'] == 'PASS' for row in outcomes['pool']))
        report.check('both original legacy audit cases complete',
                     outcomes['legacy_preview']['mode'] == 'normal' and outcomes['paid_gate']['mode'] == 'paid')
        report.check('trust adaptation covers exactly eleven source and two confirmation-negative contexts',
                     len(adapted) == 13 and not unadapted
                     and sum(x['path'] == P34_PATH for x in adapted) == 11
                     and [(x['path'], x['mode']) for x in adapted if x['path'] == P33_PATH]
                     == [(P33_PATH, 'normal'), (P33_PATH, 'paid')])
    else:
        report.check('all eleven original targeted cases complete', [row['mode'] for row in outcomes] == P33_MODES)
        report.check('only normal and stale writers receive trust metadata',
                     [(x['path'], x['mode']) for x in adapted] == [(P33_PATH, 'normal'), (P33_PATH, 'stale')]
                     and [(x['path'], x['mode']) for x in unadapted] == [(P33_PATH, mode) for mode in P33_MODES[2:]])
    report.case('original-'+report.suite+'-main-and-all-assertions')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--suite', choices=tuple(SPECS), required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    report = Report(args.suite, args.output.resolve())
    try:
        report.check('original test and fixture hashes match published baseline', hashes(EXPECTED_OLD) == EXPECTED_OLD)
        with server(SPECS[args.suite]) as (origin, allowed):
            with sync_playwright() as runtime:
                browser = BrowserProxy(runtime.chromium.launch(headless=True), report, origin, allowed, 'control')
                try:
                    rejection_control(browser, report, 'missing-trust')
                    rejection_control(browser, report, 'confirmation')
                    if args.suite == 'p33':
                        rejection_control(browser, report, 'stale-preview')
                finally:
                    browser.close()
            run_original(report, origin, allowed)
        report.check('all test and fixture bytes remain unchanged after execution', hashes(EXPECTED_OLD) == EXPECTED_OLD)
        report.check('all exercised application bytes remain unchanged after execution',
                     hashes(APP_FILES) == report.data['applicationSha256'])
        report.check('all requests stayed inside owned loopback fixtures', not report.data['externalRequests'])
        report.check('no uncaught browser errors', not report.data['pageErrors'])
        report.data['status'] = 'PASS'
    except Exception:
        report.data['status'] = 'FAIL'
        report.data['failures'].append(traceback.format_exc())
    finally:
        report.flush()
    print(json.dumps({'status': report.data['status'], 'suite': args.suite,
                      'adapterChecksPassed': report.data['passCount'], 'adapterChecksFailed': report.data['failCount'],
                      'originalAssertionsModified': False, 'adaptedContexts': len(report.data['adaptations'])}, ensure_ascii=False))
    return 0 if report.data['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
