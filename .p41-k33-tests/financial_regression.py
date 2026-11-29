#!/usr/bin/env python3
"""Run unchanged original K30 receipt/retention cases on the exact K33 Store.

Only owned empty browser profiles and explicitly synthetic fixtures are used.
The original financial assertions are imported after checking their release bytes.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import traceback

BASE = '0426f5b45d632e771e68f815b77f101f751324fe'
ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=ROOT)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    root = args.root.resolve()
    witnesses = {}
    for relative in ('.p41-k30-tests/k30_browser_store.py', '.p41-k30-tests/k30_fixture.py',
                     '.p41-k28-tests/k28_browser_store.py', '.p41-k28-tests/k28_fixture.py'):
        released = subprocess.check_output(['git', 'show', BASE + ':' + relative], cwd=root)
        actual = (root / relative).read_bytes()
        if actual != released:
            raise AssertionError('Original financial regression source changed: ' + relative)
        witnesses[relative] = hashlib.sha256(actual).hexdigest()
    sys.path.insert(0, str(root / '.p41-k30-tests'))
    from k30_browser_store import Report, Server, HTML, select_browser, run_receipts, run_retention
    from playwright.sync_api import sync_playwright
    report = Report(args.output.resolve())
    report.data.update(schema='p41-k33-original-financial-regression-v1',
                       preservedTestSources=witnesses,
                       source=hashlib.sha256((root / 'assets/js/erp-store.js').read_bytes()).hexdigest())
    try:
        server = Server((root / 'assets/js/erp-store.js').read_bytes(), root)
        server.resources['/fixture.html'] = (HTML.encode('utf-8'), 'text/html; charset=utf-8')
        with server, sync_playwright() as playwright:
            executable = select_browser()
            options = {'headless': True}
            if executable:
                options['executable_path'] = executable
            browser = playwright.chromium.launch(**options)
            try:
                for test in (run_receipts, run_retention):
                    test(browser, server, report)
            finally:
                browser.close()
        report.check('no external browser request', not report.data['externalRequests'])
        report.check('no uncaught browser exception', not report.data['pageErrors'])
        report.data['status'] = 'PASS'
    except Exception as error:
        report.data['status'] = 'FAIL'
        report.data['failures'].append({'message': str(error), 'traceback': traceback.format_exc()})
    finally:
        report.flush()
    print(json.dumps({'status': report.data['status'], 'checks': report.data['passCount'],
                      'output': str(report.output)}, ensure_ascii=False))
    return 0 if report.data['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
