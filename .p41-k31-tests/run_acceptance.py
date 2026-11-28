#!/usr/bin/env python3
"""Focused K31 print gate plus unchanged PDF/quotation regression suites."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--root', type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--node-only', action='store_true')
    args = parser.parse_args()
    root, output = args.root.resolve(), args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    tests = [('projection', ['node', '.p41-k31-tests/probe_print_projection.cjs', '--root', str(root), '--python', sys.executable, '--output', str(output / 'projection' / 'RESULT.json')])]
    if not args.node_only:
        tests += [
            ('adjusted-pdf', [sys.executable, '.p41-k31-tests/browser_print.py', '--root', str(root), '--output', str(output / 'adjusted-pdf')]),
            ('original-pdf-regression', [sys.executable, '.p41-k31-tests/legacy_print_resources.py', '--suite', 'k29-pdf', '--root', str(root), '--output', str(output / 'original-pdf-regression')]),
            ('quotation-route-regression', [sys.executable, '.p41-k31-tests/legacy_print_resources.py', '--suite', 'k27-quote', '--root', str(root), '--output', str(output / 'quotation-route-regression')]),
        ]
    results = []
    env = {**os.environ, 'PYTHONDONTWRITEBYTECODE': '1', 'PYTHONUTF8': '1'}
    for name, command in tests:
        print('RUN ' + name, flush=True)
        started = time.monotonic()
        try:
            result = subprocess.run(command, cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, encoding='utf-8', errors='replace', timeout=600)
            log, code = result.stdout, result.returncode
        except subprocess.TimeoutExpired as error:
            log = error.stdout or ''
            if isinstance(log, bytes):
                log = log.decode('utf-8', errors='replace')
            log += '\nTIMEOUT after 600 seconds\n'
            code = 124
        (output / (name + '.log')).write_text(log, encoding='utf-8')
        item = {'name': name, 'passed': code == 0, 'exitCode': code,
            'seconds': round(time.monotonic() - started, 2), 'command': command}
        results.append(item)
        print(json.dumps(item), flush=True)
        if code:
            print('\n'.join(log.splitlines()[-30:]), flush=True)
    report = {'schema': 'k31-adjusted-print-suite-v1', 'status': 'PASS' if all(row['passed'] for row in results) else 'FAIL',
        'headCommit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip(),
        'productionDataTouched': False, 'databaseChanged': False, 'tests': results}
    (output / 'SUITE_RESULT.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'status': report['status'], 'passedSuites': sum(row['passed'] for row in results), 'totalSuites': len(results)}))
    return 0 if report['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
